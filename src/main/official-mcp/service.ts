import crypto from "node:crypto";
import fs from "node:fs";
import type { XinyingService } from "../../core/service";
import { AppError } from "../../core/errors";
import type { Job, OfficialMcpCapabilityCatalog, OfficialMcpCapabilityContract, OfficialMcpContextMismatch, OfficialMcpContractInspection, OfficialMcpProject, OfficialMcpProjectPage, OfficialMcpStatus, PlatformConversation, Project, ReferenceAsset } from "../../shared/contracts";
import type { AdapterOutcome } from "../playwright-adapter";
import { OfficialOAuth } from "./oauth";
import { OfficialMcpTransport, type JsonObject } from "./transport";
import { OfficialRuntime } from "./runtime";
import { officialJobRequestRouteFailure, officialJobRouteFailure, planOfficialJob, type OfficialContext } from "./plan";
import { OfficialSubmissionReconciler } from "./reconciliation";
import { parseOfficialTaskResult } from "./results";
import type { OfficialSubmissionCandidatePage } from "../../shared/generation-reconciliation";
import { officialRequestProperties, preflightOfficialRequest, validateOfficialRequest } from "./request-contract";
import { inspectOfficialCreateContract } from "./contract-inspection";
import { inspectOfficialModelContract, officialModelCategory } from "./model-inspection";
import { parseOfficialContextResponse } from "./context-response";
import { officialCreateIds, officialReturnedIdEvidence, verifyOfficialCreateReceipt, verifyOfficialTaskDetailReceipt } from "./create-receipt";
import { officialReceiptContextSession } from "../../shared/official-receipt";
import { generationRequestIdentity, generationTargetIdentity } from "../../shared/generation-receipt-target";
import { inspectOfficialCapabilityContract, officialCapabilityCodes } from "./capability-inspection";
import { officialMaterialDetailContractFailure, resolveOfficialUploadedMaterial } from "./uploaded-material";
import { officialCreatePlanningContract } from "./documented-history";

type Transport = Pick<OfficialMcpTransport, "callTool" | "reset">;
type OAuth = Pick<OfficialOAuth, "store" | "connecting" | "connect" | "disconnect" | "accessToken">;
type Runtime = Pick<OfficialRuntime, "available" | "install" | "upload"> & Partial<Pick<OfficialRuntime, "drain">>;
const CONTEXT_KEY = "official_mcp_context_v1", ENABLED_KEY = "official_mcp_enabled_v1";
const modelInspectionStamp = (value: Project) => JSON.stringify([value.modelName, value.mode, value.platformUrl]);

async function assertUploadSnapshot(reference: ReferenceAsset): Promise<void> {
  try {
    const stat = await fs.promises.lstat(reference.filePath);
    if (!stat.isFile() || stat.size !== reference.fileSize) throw new Error("Snapshot is not the approved file");
    const hash = crypto.createHash("sha256");
    for await (const chunk of fs.createReadStream(reference.filePath)) hash.update(chunk);
    if (hash.digest("hex") !== reference.sha256) throw new Error("Snapshot digest changed");
  } catch {
    // Never expose a local path or treat unreadable/replaced bytes as a safe
    // upload. A post-upload failure must leave its pending receipt intact.
    throw new AppError("REFERENCE_CHANGED", "素材快照发生变化或无法校验，官方通道已停止提交；未自动重复上传或生成");
  }
}

function collectObjects(value: unknown, match: (value: JsonObject) => boolean): JsonObject[] {
  if (!value || typeof value !== "object") return [];
  if (Array.isArray(value)) return value.flatMap(item => collectObjects(item, match));
  const object = value as JsonObject;
  return [...(match(object) ? [object] : []), ...Object.values(object).filter(item => item && typeof item === "object").flatMap(item => collectObjects(item, match))];
}

export class OfficialMcpService {
  private readonly transport: Transport;
  private readonly docs = new Map<string, { at: number; data: JsonObject }>();
  private readonly modelCache = new Map<string, { at: number; models: JsonObject[] }>();
  private contractInspection: OfficialMcpContractInspection | undefined;
  private modelInspectionSource: string | undefined;
  private contextMismatch: OfficialMcpContextMismatch | undefined;
  private busy = false;
  private accountLabel = "";
  private lastRoute = "尚未使用官方通道";
  private directoryRevision = 0;
  private recoveryRevision = 0;
  private readonly directoryChoices = new Map<string, { project: OfficialMcpProject; at: number }>();
  private readonly capabilityChoices = new Map<string, { apiCode: string; at: number; stamp: string }>();
  private readonly reconciler: OfficialSubmissionReconciler;

  constructor(private readonly service: XinyingService, private readonly oauth: OAuth, private readonly runtime: Runtime = new OfficialRuntime(service.paths.dataDir), transport?: Transport,
    private readonly assertSubmissionAllowed: (job: Job) => void = () => undefined) {
    this.transport = transport ?? new OfficialMcpTransport(() => oauth.accessToken());
    this.reconciler = new OfficialSubmissionReconciler(service);
  }

  private read<T>(key: string, fallback: T): T {
    const row = this.service.database.db.prepare("SELECT value_json FROM settings WHERE key = ?").get(key) as { value_json: string } | undefined;
    try { return row ? JSON.parse(row.value_json) as T : fallback; } catch { return fallback; }
  }
  /** Only an absent row is a cache miss. A corrupt confirmed-upload record is
   * an unknown identity, never permission to create the same asset again. */
  private confirmedUploadId(key: string): number | null {
    const row = this.service.database.db.prepare("SELECT value_json FROM settings WHERE key = ?").get(key) as { value_json: string } | undefined;
    if (!row) return null;
    const invalid = () => new AppError("OFFICIAL_UPLOAD_CACHE_INVALID", "原官方素材缓存编号无效，未猜测素材身份或重新上传");
    let id: unknown;
    try { id = JSON.parse(row.value_json); } catch { throw invalid(); }
    if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) throw invalid();
    return id;
  }
  private write(key: string, value: unknown): void {
    this.service.database.db.prepare(`INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`).run(key, JSON.stringify(value), new Date().toISOString());
  }

  async status(): Promise<OfficialMcpStatus> {
    const context = this.read<OfficialContext | null>(CONTEXT_KEY, null);
    const connected = Boolean(this.oauth.store.read());
    if (this.contractInspection?.model) {
      let current: string | undefined;
      try { current = modelInspectionStamp(this.service.getProject(this.contractInspection.model.localProjectId)); } catch { /* Deleted draft. */ }
      if (current !== this.modelInspectionSource) delete this.contractInspection.model;
    }
    return { connected, connecting: this.oauth.connecting, enabled: this.read(ENABLED_KEY, true),
      secureStorageAvailable: this.oauth.store.available(), runtimeAvailable: await this.runtime.available(), busy: this.busy,
      accountLabel: this.accountLabel, projectName: context?.project_name ?? "", remoteProjectId: context?.project_id ?? "", sessionId: context?.avp_session_id ?? "", lastRoute: this.lastRoute,
      ...(connected && !this.oauth.connecting && this.contextMismatch && context?.project_id === this.contextMismatch.expected.projectId
        && context?.avp_session_id === this.contextMismatch.expected.sessionId && (context?.mode ?? null) === this.contextMismatch.expected.mode
        ? { contextMismatch: structuredClone(this.contextMismatch) } : {}),
      ...(connected && !this.oauth.connecting && context?.mode === "capability" && this.contractInspection
        && Date.now() >= Date.parse(this.contractInspection.checkedAt) && Date.now() - Date.parse(this.contractInspection.checkedAt) < 10 * 60_000
        && context?.project_id === this.contractInspection.projectId && context?.avp_session_id === this.contractInspection.sessionId
        ? { contractInspection: structuredClone(this.contractInspection) } : {}) };
  }

  private remoteId(project: Project): string {
    try {
      const url = new URL(project.platformUrl);
      return url.protocol === "https:" && ["blueaivideo.com", "www.blueaivideo.com"].includes(url.hostname) ? url.searchParams.get("projectId") ?? "" : "";
    } catch { return ""; }
  }

  /** Local, read-only projection of the exact context already confirmed by MCP. */
  boundConversation(projectId: string, localProjectId?: string): PlatformConversation | null {
    if (!this.oauth.store.read() || this.oauth.connecting) return null;
    const context = this.read<OfficialContext | null>(CONTEXT_KEY, null);
    if (!context?.context_ref || !context.project_id || !context.avp_session_id) return null;
    const catalog = this.service.getPlatformCatalog().projects.find(project => project.id === projectId);
    const local = localProjectId ? this.service.getProject(localProjectId) : undefined;
    if (local && local.platformProjectId !== projectId) return null;
    if (local && this.remoteId(local) !== context.project_id) return null;
    const localMatches = this.service.listProjects().filter(project => project.platformProjectId === projectId && this.remoteId(project) === context.project_id);
    const remoteId = catalog?.remoteId || (local ? this.remoteId(local) : localMatches.length ? context.project_id : "");
    if (remoteId !== context.project_id) return null;
    return { id: context.avp_session_id, projectId, title: "官方 MCP 对话", updatedAt: "", isCurrent: false, source: "official-mcp" };
  }

  /** Selecting the saved MCP session only changes a local binding, never creates/switches a remote context. */
  useBoundConversation(projectId: string, conversationId?: string, localProjectId?: string): Project | null {
    if (!conversationId || this.boundConversation(projectId, localProjectId)?.id !== conversationId) return null;
    if (this.busy) throw new AppError("OFFICIAL_BUSY", "官方通道正在处理任务，请稍后切换对话");
    const context = this.read<OfficialContext | null>(CONTEXT_KEY, null);
    if (!context) return null;
    const matches = localProjectId ? [this.service.getProject(localProjectId)] : this.service.listProjects().filter(project => this.remoteId(project) === context.project_id);
    if (matches.length > 1) throw new AppError("OFFICIAL_LOCAL_PROJECT_AMBIGUOUS", "该项目有多个本地草稿，请从生成工作台选择具体草稿后使用官方 MCP 对话");
    const local = matches[0];
    const target = new URL(local?.platformUrl ?? "https://blueaivideo.com/avpAgent");
    target.searchParams.set("projectId", context.project_id); target.searchParams.set("sessionId", conversationId);
    if (local) return this.service.updateProject(local.id, { platformUrl: target.toString(), historySource: null });
    const catalog = this.service.getPlatformCatalog();
    const project = catalog.projects.find(item => item.id === projectId && item.remoteId === context.project_id);
    const workspace = catalog.workspaces.find(item => item.id === project?.workspaceId);
    if (!project || !workspace) throw new AppError("OFFICIAL_PROJECT_REQUIRED", "未找到这条官方对话所属的项目，请先选择正确的项目");
    return this.service.bindPlatformProject({ project, workspace, generationUrl: target.toString() });
  }

  async connect(): Promise<OfficialMcpStatus> {
    if (this.busy) throw new AppError("OFFICIAL_BUSY", "官方通道正在处理任务，请稍后连接");
    this.recoveryRevision++; this.capabilityChoices.clear();
    this.directoryRevision++; this.directoryChoices.clear(); this.contractInspection = undefined; this.contextMismatch = undefined;
    this.docs.clear(); this.modelCache.clear(); this.transport.reset(); this.reconciler.clear();
    this.busy = true;
    try {
      await this.oauth.connect();
      // Until OAuth succeeds the old authorization may still be intact. A
      // cancelled/failed attempt must not erase its binding. Once credentials
      // are replaced, never send the old opaque reference under a potentially
      // different identity, or silently retain it as an active target.
      this.write(CONTEXT_KEY, null); this.accountLabel = "";
      await this.context();
    }
    finally { this.busy = false; }
    return this.status();
  }
  async disconnect(): Promise<OfficialMcpStatus> {
    if (this.busy && !this.oauth.connecting) throw new AppError("OFFICIAL_BUSY", "官方通道正在处理任务，请等请求回执返回后断开");
    this.recoveryRevision++; this.capabilityChoices.clear();
    this.directoryRevision++; this.directoryChoices.clear(); this.contractInspection = undefined; this.contextMismatch = undefined;
    this.oauth.disconnect(); this.transport.reset(); this.docs.clear(); this.modelCache.clear(); this.reconciler.clear(); this.accountLabel = ""; this.write(CONTEXT_KEY, null);
    return this.status();
  }
  async configure(enabled: boolean): Promise<OfficialMcpStatus> {
    if (this.busy) throw new AppError("OFFICIAL_BUSY", "请等当前官方通道操作结束后再修改设置");
    this.write(ENABLED_KEY, enabled); return this.status();
  }
  async installRuntime(): Promise<OfficialMcpStatus> {
    if (this.busy) throw new AppError("OFFICIAL_BUSY", "官方通道正在处理任务，请稍后安装");
    this.busy = true;
    try { await this.runtime.install(); } finally { this.busy = false; }
    return this.status();
  }
  async drain(): Promise<void> { await this.runtime.drain?.(); }
  private capabilityStamp(context: OfficialContext | null): string {
    return JSON.stringify([context?.context_ref, context?.project_id, context?.avp_session_id, context?.mode, this.oauth.store.read()?.clientId, this.recoveryRevision]);
  }
  private assertCapabilityScope(stamp: string): void {
    if (!this.oauth.store.read() || this.oauth.connecting || this.capabilityStamp(this.read(CONTEXT_KEY, null)) !== stamp) {
      throw new AppError("OFFICIAL_CAPABILITY_INSPECTION_CHANGED", "原官方连接或会话已变化；未采用迟到文档、切换工作区或调用业务接口");
    }
  }
  private capabilityOriginal(): OfficialContext {
    const original = this.read<OfficialContext | null>(CONTEXT_KEY, null);
    if (!original) throw new AppError("OFFICIAL_CONTEXT_LOST", "没有可核对的原官方会话；未初始化默认工作区或新建会话");
    if (original.mode !== "capability") throw new AppError("OFFICIAL_CONTEXT_MODE", "原官方会话不是通用能力模式；未切换模式或新建会话");
    return original;
  }
  private async capabilityContext(stamp: string): Promise<OfficialContext> {
    this.assertCapabilityScope(stamp);
    const context = await this.verifyContext(this.capabilityOriginal());
    this.assertCapabilityScope(stamp);
    if (!context || this.capabilityStamp(context) !== stamp) throw new AppError("OFFICIAL_CONTEXT_MISMATCH", "原官方会话不一致，未查询其他工作区的能力或文档");
    return context;
  }
  /** Explicit reads under Pro's OWN original context, never initialize, switch,
   * lease, scan files or execute an API. Status reads do not trigger discovery. */
  async capabilities(): Promise<OfficialMcpCapabilityCatalog> {
    if (this.busy) throw new AppError("OFFICIAL_BUSY", "官方通道正在处理任务，请稍后核对能力目录");
    if (!this.oauth.store.read() || this.oauth.connecting) throw new AppError("OFFICIAL_AUTH_REQUIRED", "请先连接官方心影，再查询能力元数据");
    this.busy = true; this.capabilityChoices.clear();
    try {
      const stamp = this.capabilityStamp(this.capabilityOriginal());
      const context = await this.capabilityContext(stamp);
      const codes = officialCapabilityCodes(await this.transport.callTool("blue_list_apis", { context_ref: context.context_ref }));
      this.assertCapabilityScope(stamp);
      const at = Date.now();
      const items = codes.map(apiCode => {
        const selectionId = crypto.randomUUID(); this.capabilityChoices.set(selectionId, { apiCode, at, stamp });
        return { selectionId, apiCode };
      });
      return { checkedAt: new Date(at).toISOString(), expiresAt: new Date(at + 10 * 60_000).toISOString(), projectId: context.project_id, sessionId: context.avp_session_id, items };
    } finally { this.busy = false; }
  }
  async inspectCapability(selectionId: string): Promise<OfficialMcpCapabilityContract> {
    if (typeof selectionId !== "string" || !/^[a-f0-9-]{36}$/.test(selectionId)) throw new AppError("OFFICIAL_CAPABILITY_SELECTION_EXPIRED", "请先读取当前官方能力目录，再选择其中的接口");
    if (this.busy) throw new AppError("OFFICIAL_BUSY", "官方通道正在处理任务，请稍后核对接口字段");
    const choice = this.capabilityChoices.get(selectionId);
    if (!choice) throw new AppError("OFFICIAL_CAPABILITY_SELECTION_EXPIRED", "请先读取当前官方能力目录，再选择其中的接口");
    const assertCurrent = () => {
      if (this.capabilityChoices.get(selectionId) !== choice || Date.now() < choice.at || Date.now() - choice.at >= 10 * 60_000) {
        throw new AppError("OFFICIAL_CAPABILITY_SELECTION_EXPIRED", "能力目录选择已失效；请重新读取，未猜测接口或调用业务能力");
      }
      this.assertCapabilityScope(choice.stamp);
    };
    assertCurrent(); this.busy = true;
    try {
      const context = await this.capabilityContext(choice.stamp); assertCurrent();
      const document = await this.apiDocs(choice.apiCode, context, true); assertCurrent();
      return { checkedAt: new Date().toISOString(), projectId: context.project_id, sessionId: context.avp_session_id, ...inspectOfficialCapabilityContract(document, choice.apiCode) };
    } finally { this.busy = false; }
  }
  async test(projectId?: string): Promise<OfficialMcpStatus> {
    if (this.busy) throw new AppError("OFFICIAL_BUSY", "官方通道正在处理任务，请稍后测试");
    this.contractInspection = undefined;
    if (projectId !== undefined && (typeof projectId !== "string" || !projectId.trim() || projectId.length > 128)) throw new AppError("OFFICIAL_PROJECT_REQUIRED", "请选择有效的本地草稿后检查模型契约");
    const project = projectId === undefined ? undefined : this.service.getProject(projectId);
    const snapshot = project ? modelInspectionStamp(project) : undefined;
    if (!this.oauth.store.read() || this.oauth.connecting) throw new AppError("OFFICIAL_AUTH_REQUIRED", "请先连接官方心影，再检查接口字段");
    this.busy = true;
    try {
      const context = await this.context();
      if (!context) throw new AppError("OFFICIAL_CONTEXT_LOST", "授权已保存，但尚无已绑定的官方会话；无需重复授权。未新建、恢复或切换项目，尚未检查生成接口");
      if (context.mode !== "capability") throw new AppError("OFFICIAL_CONTEXT_MODE", "当前官方会话不是通用能力模式，未更改现有会话模式");
      // Explicit check refreshes documents. An optional, same-target local
      // draft also queries the read-only model catalog, NEVER create/lease/upload.
      const inspection = inspectOfficialCreateContract(await this.apiDocs("t2v_session_task_create", context, true), context);
      if (project) {
        const target = generationTargetIdentity(project.platformUrl);
        if (!target || target.projectId !== context.project_id || target.sessionId !== context.avp_session_id) {
          inspection.model = { localProjectId: project.id, modelName: project.modelName, mode: project.mode, modelVariant: null, features: [],
            unavailableReason: "当前本地草稿与官方项目/会话不一致，仅检查生成接口声明；未切换项目或查询模型" };
        } else {
          inspection.model = inspectOfficialModelContract(project, await this.models(context, officialModelCategory(project.mode), true));
        }
        if (modelInspectionStamp(this.service.getProject(project.id)) !== snapshot) throw new AppError("OFFICIAL_INSPECTION_CHANGED", "检查期间本地草稿的模型或目标已变化，请重新检查；未覆盖草稿或生成");
      }
      this.modelInspectionSource = snapshot;
      this.contractInspection = inspection;
    } finally { this.busy = false; }
    return this.status();
  }

  /** Main-process-only, explicit recovery consent. No context_ref is exposed
   * to the renderer; the closure freezes the exact original binding. Merely
   * preparing a confirmation never performs a remote operation. */
  prepareContextRecovery(): { projectName: string; projectId: string; sessionId: string; restore: () => Promise<OfficialMcpStatus> } {
    if (this.busy) throw new AppError("OFFICIAL_BUSY", "官方通道正在处理任务，请稍后恢复原对话");
    if (!this.oauth.store.read() || this.oauth.connecting) throw new AppError("OFFICIAL_AUTH_REQUIRED", "请先连接原官方账号，再恢复原对话");
    const stored = this.read<OfficialContext | null>(CONTEXT_KEY, null);
    const original = parseOfficialContextResponse({ active_context: stored });
    if (!original || original.mode !== "capability") throw new AppError("OFFICIAL_CONTEXT_LOST", "没有可恢复的原通用能力对话，未选择默认工作区或新建对话");
    // Freeze the same stored representation that assertUnchanged reads. The
    // parser deliberately reorders/whitelists fields for remote use; comparing
    // that projection with legacy storage falsely invalidates fresh consent.
    const snapshot = JSON.stringify(stored), revision = this.recoveryRevision, preparedAt = Date.now();
    let used = false;
    const assertUnchanged = () => {
      if (!this.oauth.store.read() || this.oauth.connecting) throw new AppError("OFFICIAL_AUTH_REQUIRED", "原官方连接已变化，本次恢复未继续");
      if (JSON.stringify(this.read(CONTEXT_KEY, null)) !== snapshot) throw new AppError("OFFICIAL_CONTEXT_RECOVERY_CHANGED", "原官方绑定已变化，请重新确认；未覆盖新的项目或对话");
    };
    return { projectName: original.project_name || original.project_id, projectId: original.project_id, sessionId: original.avp_session_id,
      restore: async () => {
        if (used) throw new AppError("OFFICIAL_CONTEXT_RECOVERY_CHANGED", "本次恢复确认已使用，请重新确认；未自动重试");
        used = true;
        if (this.busy) throw new AppError("OFFICIAL_BUSY", "官方通道正在处理任务，请稍后恢复原对话");
        assertUnchanged();
        if (this.recoveryRevision !== revision || Date.now() < preparedAt || Date.now() - preparedAt >= 10 * 60_000) throw new AppError("OFFICIAL_CONTEXT_RECOVERY_CHANGED", "原官方连接或恢复确认已变化，请重新确认；未自动重试");
        this.recoveryRevision++; this.busy = true;
        this.contractInspection = undefined; this.contextMismatch = undefined; this.docs.clear(); this.modelCache.clear();
        const assertOriginal = (current: OfficialContext | null): OfficialContext => {
          if (!current || current.project_id !== original.project_id || current.avp_session_id !== original.avp_session_id || current.mode !== "capability") {
            this.noteContextMismatch(original, current, "restore");
            throw new AppError("OFFICIAL_CONTEXT_MISMATCH", "官方未确认原项目和原对话；远端状态可能已变化，本地原绑定保留，未新建或自动重试");
          }
          return current;
        };
        try {
          // Omitting new_session is deliberate: recovery must never request a
          // new conversation or fall back to the OAuth default workspace.
          const selected = await this.transport.callTool("switch_context", { context_ref: original.context_ref, mode: "capability" });
          assertUnchanged();
          const selectedContext = assertOriginal(parseOfficialContextResponse(selected));
          const confirmed = assertOriginal(await this.verifyContext(selectedContext, "restore"));
          assertUnchanged();
          // A renewed opaque reference is saved only after independent exact
          // project/session readback. Workbench URLs and drafts are untouched.
          this.rememberContext(confirmed);
          this.lastRoute = "已恢复原官方对话；未新建、上传或生成，请另行检查接口";
        } finally { this.busy = false; }
        return this.status();
      } };
  }

  /** Explicit local rebinding to an already returned same-project session.
   * Both remote operations are reads. Never switch/new-session, synthesize an
   * opaque ref, or accept whichever session the server happens to return. */
  prepareContextAdoption(projectId: string, sessionId: string): { projectName: string; projectId: string; previousSessionId: string; sessionId: string; adopt: () => Promise<OfficialMcpStatus> } {
    if (this.busy) throw new AppError("OFFICIAL_BUSY", "官方通道正在处理任务，请稍后核对会话");
    if (!this.oauth.store.read() || this.oauth.connecting) throw new AppError("OFFICIAL_AUTH_REQUIRED", "请先连接原官方账号，再核对会话");
    const stored = this.read<OfficialContext | null>(CONTEXT_KEY, null);
    const original = parseOfficialContextResponse({ active_context: stored });
    if (!original || original.mode !== "capability") throw new AppError("OFFICIAL_CONTEXT_LOST", "没有已保存的原通用能力会话，未使用默认工作区");
    const requested = parseOfficialContextResponse({ active_context: { ...original, project_id: projectId, avp_session_id: sessionId } })!;
    if (requested.project_id !== original.project_id || requested.avp_session_id === original.avp_session_id) {
      throw new AppError("OFFICIAL_CONTEXT_ADOPTION_TARGET", "只能明确采用同一项目内的另一条官方会话，未切换项目或新建");
    }
    const snapshot = JSON.stringify(stored), revision = this.recoveryRevision, preparedAt = Date.now();
    let used = false;
    const assertUnchanged = () => {
      if (!this.oauth.store.read() || this.oauth.connecting) throw new AppError("OFFICIAL_AUTH_REQUIRED", "原官方连接已变化，本次核对未继续");
      if (JSON.stringify(this.read(CONTEXT_KEY, null)) !== snapshot) throw new AppError("OFFICIAL_CONTEXT_RECOVERY_CHANGED", "原官方绑定已变化，未覆盖新的项目或对话");
    };
    return { projectName: original.project_name || original.project_id, projectId: original.project_id,
      previousSessionId: original.avp_session_id, sessionId: requested.avp_session_id,
      adopt: async () => {
        if (used) throw new AppError("OFFICIAL_CONTEXT_RECOVERY_CHANGED", "本次会话确认已使用，请重新确认；未自动重试");
        used = true;
        if (this.busy) throw new AppError("OFFICIAL_BUSY", "官方通道正在处理任务，请稍后核对会话");
        assertUnchanged();
        if (this.recoveryRevision !== revision || Date.now() < preparedAt || Date.now() - preparedAt >= 10 * 60_000) throw new AppError("OFFICIAL_CONTEXT_RECOVERY_CHANGED", "原官方连接或会话确认已变化，请重新确认；未自动重试");
        this.recoveryRevision++; this.busy = true;
        this.contractInspection = undefined; this.contextMismatch = undefined; this.docs.clear(); this.modelCache.clear();
        const assertTarget = (current: OfficialContext | null): OfficialContext => {
          if (!current || current.project_id !== requested.project_id || current.avp_session_id !== requested.avp_session_id || current.mode !== "capability") {
            this.noteContextMismatch(original, current, "adopt");
            throw new AppError("OFFICIAL_CONTEXT_MISMATCH", "官方未确认已批准的同项目会话；原绑定保留，未切换、新建或自动重试");
          }
          return current;
        };
        try {
          const observed = await this.transport.callTool("get_current_context", { context_ref: original.context_ref });
          assertUnchanged();
          const selected = assertTarget(parseOfficialContextResponse(observed));
          const readback = await this.transport.callTool("get_current_context", { context_ref: selected.context_ref });
          assertUnchanged();
          const confirmed = assertTarget(parseOfficialContextResponse(readback));
          this.rememberContext(confirmed);
          this.lastRoute = "已核对并采用指定的同项目官方会话；原草稿和生成方案未改动，未新建、上传或生成";
        } finally { this.busy = false; }
        return this.status();
      } };
  }

  private async context(): Promise<OfficialContext | null> {
    const remembered = this.read<OfficialContext | null>(CONTEXT_KEY, null);
    const current = await this.verifyContext(remembered);
    if (current) this.rememberContext(current);
    return current;
  }

  /** Read back one exact binding. Missing envelopes are protocol errors, not
   * evidence of expiration and not permission to restore/switch a context. */
  private async verifyContext(expected: OfficialContext | null, stage: OfficialMcpContextMismatch["stage"] = "check"): Promise<OfficialContext | null> {
    this.contextMismatch = undefined;
    const result = await this.transport.callTool("get_current_context", expected?.context_ref ? { context_ref: expected.context_ref } : {});
    const current = parseOfficialContextResponse(result);
    if (!current) {
      if (expected) {
        this.noteContextMismatch(expected, null, stage);
        throw new AppError("OFFICIAL_CONTEXT_LOST", "官方未返回已绑定的活动会话；请核对项目和对话，未新建或回落到默认工作区");
      }
      return null;
    }
    if (expected && (expected.project_id !== current.project_id || expected.avp_session_id !== current.avp_session_id)) {
      this.noteContextMismatch(expected, current, stage);
      throw new AppError("OFFICIAL_CONTEXT_MISMATCH", "官方未返回原工作区/对话，未改用默认项目");
    }
    this.accountLabel = typeof result.user?.name === "string" && result.user.name.length <= 512 ? result.user.name : "";
    return current;
  }

  private noteContextMismatch(expected: OfficialContext, actual: OfficialContext | null, stage: OfficialMcpContextMismatch["stage"]): void {
    // A legacy local value may not have been parsed. Do not let diagnostics
    // echo malformed storage, references or arbitrary upstream payloads.
    let verified: OfficialContext | null;
    try { verified = parseOfficialContextResponse({ active_context: expected }); } catch { return; }
    if (!verified) return;
    const identity = (value: OfficialContext) => ({ projectId: value.project_id, sessionId: value.avp_session_id, mode: value.mode ?? null });
    const differences: OfficialMcpContextMismatch["differences"] = [];
    if (!actual) differences.push("missing");
    else {
      if (verified.project_id !== actual.project_id) differences.push("project");
      if (verified.avp_session_id !== actual.avp_session_id) differences.push("session");
      if (verified.mode !== actual.mode) differences.push("mode");
    }
    this.contextMismatch = { checkedAt: new Date().toISOString(), stage, expected: identity(verified), actual: actual ? identity(actual) : null, differences };
  }

  private rememberContext(current: OfficialContext): void {
    this.contextMismatch = undefined;
    const previous = this.read<OfficialContext | null>(CONTEXT_KEY, null);
    if (previous?.context_ref !== current.context_ref) { this.docs.clear(); this.modelCache.clear(); this.contractInspection = undefined; this.capabilityChoices.clear(); }
    this.write(CONTEXT_KEY, current);
  }

  /** Read-only catalog discovery: never switch workspace or create a conversation. */
  async projects(query = "", page = 1): Promise<OfficialMcpProjectPage> {
    if (typeof query !== "string" || query.length > 200 || !Number.isSafeInteger(page) || page < 1 || page > 10000) throw new AppError("OFFICIAL_DIRECTORY_INPUT", "项目搜索条件或页码无效");
    if (!this.oauth.store.read() || this.oauth.connecting) throw new AppError("OFFICIAL_AUTH_REQUIRED", "请先连接官方心影，再读取官方项目");
    if (this.busy) throw new AppError("OFFICIAL_BUSY", "官方通道正在处理任务，请稍后查询项目");
    const revision = this.directoryRevision, pageSize = 25;
    const result = await this.transport.callTool("browse_contexts", { query: query.trim(), page, page_size: pageSize });
    if (revision !== this.directoryRevision || !this.oauth.store.read()) throw new AppError("OFFICIAL_AUTH_REQUIRED", "连接已变化，请重新查询项目");
    if (!Array.isArray(result.items) || !Number.isSafeInteger(result.total) || result.total < 0 || typeof result.has_more !== "boolean" || result.page !== page) throw new AppError("OFFICIAL_DIRECTORY_INVALID", "官方项目目录格式不兼容，未使用不完整的目录");
    const items: OfficialMcpProject[] = result.items.map((item: JsonObject) => {
      if (!item || typeof item.context_ref !== "string" || !item.context_ref || typeof item.project_id !== "string" || !item.project_id || typeof item.project_name !== "string" || !item.project_name) throw new AppError("OFFICIAL_DIRECTORY_INVALID", "官方目录缺少项目标识，未显示无法确认的项目");
      const str = (key: string) => typeof item[key] === "string" ? item[key] : "";
      return { contextRef: item.context_ref, projectId: item.project_id, projectName: item.project_name,
        groupId: str("group_id"), groupName: str("group_name"), teamId: str("team_id"), teamName: str("team_name"), spaceType: str("space_type") };
    });
    for (const item of items) {
      const previous = this.directoryChoices.get(item.contextRef)?.project;
      if (previous && (previous.projectId !== item.projectId || previous.teamId !== item.teamId || previous.groupId !== item.groupId)) throw new AppError("OFFICIAL_DIRECTORY_INVALID", "官方项目标识发生冲突，请重新连接后查询");
      this.directoryChoices.set(item.contextRef, { project: item, at: Date.now() });
    }
    while (this.directoryChoices.size > 500) this.directoryChoices.delete(this.directoryChoices.keys().next().value!);
    return { items, total: result.total, page, pageSize, hasMore: result.has_more };
  }

  directorySelection(contextRef: string): OfficialMcpProject {
    const entry = typeof contextRef === "string" ? this.directoryChoices.get(contextRef) : undefined;
    if (!this.oauth.store.read() || !entry || Date.now() - entry.at > 10 * 60_000) throw new AppError("OFFICIAL_DIRECTORY_EXPIRED", "请先搜索并选择官方项目；目录选择已失效时请刷新");
    return { ...entry.project };
  }

  async createDirectoryConversation(contextRef: string): Promise<OfficialMcpStatus> {
    const choice = this.directorySelection(contextRef);
    const matches = this.service.listProjects().filter(project => {
      try { return new URL(project.platformUrl).searchParams.get("projectId") === choice.projectId; } catch { return false; }
    });
    if (matches.length > 1) throw new AppError("OFFICIAL_LOCAL_PROJECT_AMBIGUOUS", "该官方项目对应多个本地草稿，请在“本地已绑定”中选择具体草稿后新建对话，避免改动错误的提示词");
    await this.bindNewConversation(matches[0] ?? null, choice); return this.status();
  }

  /** Only called by an explicit UI action that confirms the target project and a new conversation. */
  async createConversation(projectId: string): Promise<OfficialMcpStatus> {
    await this.bindNewConversation(this.service.getProject(projectId)); return this.status();
  }

  /** AI target selection owns its final compare-and-swap of the shared local
   * workbench. Creating remotely must not overwrite a project during an await. */
  async resolveNewConversation(projectId: string): Promise<string> {
    return this.bindNewConversation(this.service.getProject(projectId), undefined, false);
  }

  private async bindNewConversation(project: Project | null, choice?: OfficialMcpProject, commit = true): Promise<string> {
    if (this.busy) throw new AppError("OFFICIAL_BUSY", "官方通道正在处理任务，不能同时更换对话");
    this.busy = true;
    try {
      const target = new URL(project?.platformUrl ?? "https://blueaivideo.com/avpAgent");
      if (choice) target.searchParams.set("projectId", choice.projectId);
      const remoteId = target.searchParams.get("projectId");
      if (!remoteId || target.protocol !== "https:" || !["blueaivideo.com", "www.blueaivideo.com"].includes(target.hostname)) throw new AppError("OFFICIAL_PROJECT_REQUIRED", "请先在心影Pro中选择一个官网项目");
      // This entry point is reached only after explicit confirmation of a NEW
      // conversation in the selected project. A fresh directory choice does
      // not depend on whether the old, unrelated conversation is still active.
      let current: OfficialContext | null = null;
      if (!choice) {
        try { current = await this.context(); }
        catch (error) {
          // Only an explicit null active_context may lead to same-target
          // directory discovery. Auth/permission/protocol failures still stop.
          if (!(error instanceof AppError) || error.code !== "OFFICIAL_CONTEXT_LOST") throw error;
        }
      }
      let contextRef = choice?.contextRef ?? (current?.project_id === remoteId ? current.context_ref : "");
      if (!contextRef) {
        const contexts = await this.transport.callTool("browse_contexts", { query: remoteId, page: 1, page_size: 200 });
        const candidates = [...new Map(collectObjects(contexts, item => typeof item.context_ref === "string" && (item.project_id === remoteId || item.project?.project_id === remoteId || item.project?.id === remoteId)).map(item => [item.context_ref, item])).values()];
        if (candidates.length !== 1) throw new AppError("OFFICIAL_PROJECT_UNAVAILABLE", "官方 MCP 目录无法唯一确认所选项目，未更换到其他项目");
        contextRef = candidates[0].context_ref;
      }
      let switched: JsonObject;
      try {
        switched = await this.transport.callTool("switch_context", { context_ref: contextRef, mode: "capability", new_session: true });
      } catch (error) {
        // A rejection/interruption is not proof that no remote conversation
        // was created. Keep the original code and redacted evidence; do not
        // auto-repeat, reset OAuth, or change any local binding on this path.
        if (error instanceof AppError) throw new AppError(error.code, `${error.message}。新会话创建和绑定尚未确认，请先核对官网对话，不要连续新建；本地原绑定保留，本次未上传或生成。`, error.details);
        throw error;
      }
      const context = parseOfficialContextResponse(switched);
      if (!context || context.project_id !== remoteId || context.mode !== "capability") throw new AppError("OFFICIAL_CONTEXT_MISMATCH", "官方未确认目标项目和新对话，未修改本地绑定");
      const confirmed = await this.verifyContext(context);
      if (!confirmed || confirmed.mode !== "capability") throw new AppError("OFFICIAL_CONTEXT_MISMATCH", "官方对话回读不一致，未修改本地绑定");
      // Do not save the switch response before independent readback succeeds.
      this.rememberContext(confirmed); this.docs.clear(); this.modelCache.clear(); this.contractInspection = undefined;
      // This is explicitly a new conversation; existing remote records are not removed.
      target.searchParams.set("sessionId", context.avp_session_id);
      if (commit && project) this.service.updateProject(project.id, { platformUrl: target.toString(), historySource: null });
      else if (commit && choice) this.service.createProject({ name: choice.projectName, platformUrl: target.toString(),
        platformWorkspaceId: choice.teamId || `official-private:${choice.groupId}`, platformProjectId: choice.projectId });
      this.lastRoute = commit ? "已绑定官方新对话；旧对话仍可从项目对话列表选择" : "官方已确认新会话，等待客户端核对本地绑定";
      return target.toString();
    } finally { this.busy = false; }
  }

  private async apiDocs(code: string, context: OfficialContext, refresh = false): Promise<JsonObject> {
    const key = `${context.context_ref}:${code}`;
    const cached = this.docs.get(key);
    if (!refresh && cached && Date.now() >= cached.at && Date.now() - cached.at < 10 * 60_000) return cached.data;
    const result = await this.transport.callTool("blue_query_api_docs", { api_code: code, context_ref: context.context_ref });
    const data = result.data;
    if (data?.api_code !== code || !data.request_schema) throw new AppError("OFFICIAL_DOCS_UNAVAILABLE", "官方未返回可验证的接口契约");
    this.docs.set(key, { at: Date.now(), data });
    while (this.docs.size > 128) this.docs.delete(this.docs.keys().next().value!);
    return data;
  }
  private async api(code: string, body: JsonObject, context: OfficialContext, beforeDispatch?: () => void): Promise<JsonObject> {
    await this.apiDocs(code, context);
    beforeDispatch?.();
    return this.transport.callTool("blue_exec_api", { api_code: code, body, context_ref: context.context_ref });
  }

  private async models(context: OfficialContext, category: string, refresh = false): Promise<JsonObject[]> {
    const doc = await this.apiDocs("model_list", context, refresh);
    if (!doc.request_schema.properties?.select_tag_list) throw new AppError("OFFICIAL_MODELS_UNAVAILABLE", "官方模型目录查询契约不兼容");
    const cached = this.modelCache.get(category);
    if (!refresh && cached && Date.now() >= cached.at && Date.now() - cached.at < 10 * 60_000) return cached.models;
    const result = await this.api("model_list", { select_tag_list: [category] }, context);
    const models = collectObjects(result.data, item => Boolean(item.model_name && item.model_variant && item.agent_schema));
    this.modelCache.set(category, { at: Date.now(), models });
    return models;
  }

  private patch(jobId: string, parameters: JsonObject, patch: Partial<Job> = {}): Job {
    return this.service.recordJobExecutionState(jobId, parameters, patch);
  }
  private decline(job: Job, reason: string): null {
    this.lastRoute = reason;
    if (job.parameters.mode === "image-generation") throw new AppError("OFFICIAL_IMAGE_ROUTE_UNAVAILABLE", `${reason}；图片任务未改走视频网页表单，未上传或提交`);
    if (job.parameters.executionEngine === "official-mcp") throw new AppError("OFFICIAL_ROUTE_UNAVAILABLE", `${reason}；该任务已锁定官方通道，未自动换网页重提`);
    this.patch(job.id, { executionEngine: "web", executionRouteReason: reason });
    this.service.addJobEvent(job.id, "info", "OFFICIAL_PREFLIGHT_WEB_FALLBACK", reason);
    return null;
  }

  async submitIfSupported(job: Job): Promise<AdapterOutcome | null> {
    const receipt = job.parameters.officialReceipt as JsonObject | undefined;
    if (receipt) return this.receiptOutcome(receipt);
    if (job.parameters.officialAttempt || job.platformTaskId?.startsWith("official-pending:")) throw new AppError("OFFICIAL_SUBMISSION_UNKNOWN", "该任务已向官方发出提交，但回执未确认；请先核对官网，未自动重提或换通道");
    if (job.parameters.officialUploadPending) throw new AppError("OFFICIAL_UPLOAD_UNKNOWN", "上次官方上传的素材内容或回执未确认，请先核对素材库；未自动重复上传");
    // Reject ambiguous legacy snapshots before even choosing a route. A web
    // fallback must not turn duplicate IDs or an invalid URL into a new target.
    // Keep paid/pending checkpoints above this gate: never replay those jobs.
    if (!generationRequestIdentity(job.parameters.platformUrl)) throw new AppError("OFFICIAL_TARGET_INVALID", "任务的心影项目或对话链接无效或有歧义，已停止；未切换会话、上传或提交");
    if (job.parameters.executionEngine === "web") return job.parameters.mode === "image-generation" ? this.decline(job, "图片任务不能使用视频网页兼容通道") : null;
    if (!this.read(ENABLED_KEY, true) || !this.oauth.store.read()) return this.decline(job, "官方通道未启用或未连接，本次使用网页通道");
    if (this.busy) throw new AppError("OFFICIAL_BUSY", "官方通道正在处理其他操作，请稍后恢复原任务");
    this.busy = true;
    try {
      const context = await this.context();
      if (!context) return this.decline(job, "尚未绑定官方 MCP 对话，本次保留官网所选对话，使用网页通道");
      if (job.parameters.reuseSourceOfficialActor && job.parameters.reuseSourceOfficialActor !== crypto.createHash("sha256").update(this.oauth.store.read()!.clientId).digest("hex")) {
        return this.decline(job, "图片重新编辑须使用原官方连接身份，未换账号复用素材或提交");
      }
      if (context.mode !== "capability") return this.decline(job, "官方会话不是通用能力模式，未更改现有会话模式");
      const routeFailure = officialJobRouteFailure(job, context);
      if (routeFailure) return this.decline(job, routeFailure);
      if (job.parameters.reuseFromPlatformTaskId) return this.decline(job, "显式重新编辑任务继续由网页复用原生成记录");
      const createDoc = await this.apiDocs("t2v_session_task_create", context);
      const planningContract = officialCreatePlanningContract(createDoc);
      if (!planningContract) return this.decline(job, "官方生成接口参数声明无法安全解析，未猜测嵌套字段或采用分支默认值");
      const requestProperties = planningContract.properties;
      const requestRouteFailure = officialJobRequestRouteFailure(job, requestProperties);
      if (requestRouteFailure) return this.decline(job, requestRouteFailure);
      let models: JsonObject[];
      try { models = await this.models(context, officialModelCategory(job.parameters.mode)); }
      catch (error) {
        if (error instanceof AppError && error.code === "OFFICIAL_MODELS_UNAVAILABLE") return this.decline(job, error.message);
        throw error;
      }
      const personFree = new Set(job.references.filter(reference => {
        const row = this.service.database.db.prepare("SELECT contains_person FROM media_analysis_cache WHERE sha256 = ? AND mime_type = ?").get(reference.sha256, reference.mimeType) as { contains_person: number } | undefined;
        return row?.contains_person === 0;
      }).map(reference => reference.sha256));
      const plan = planOfficialJob(job, context, models, requestProperties, personFree);
      if (!plan.supported) return this.decline(job, plan.reason);
      // The planner can identify an existing reviewed portrait, but its
      // portrait_id/thumbnail filename is NOT verified source_asset_id + CDN
      // metadata. Keep the existing web selection until that official mapping
      // is established; do not send a history-incomplete placeholder or upload
      // other materials first. No review/authorization setting is changed.
      if (plan.materials.some(item => item.value?.portrait_id)) return this.decline(job, "官方角色素材的源资产编号和地址尚未核实，保留原角色和顺序，使用网页兼容提交");
      const preflightFailure = preflightOfficialRequest(createDoc.request_schema, plan.body, plan.materials);
      if (preflightFailure) return this.decline(job, preflightFailure);
      if (plan.materials.some(item => item.reference)) {
        const detailDoc = await this.apiDocs("material_detail", context);
        for (const item of plan.materials) if (item.reference) {
          const detailFailure = officialMaterialDetailContractFailure(detailDoc, undefined, item.reference.mimeType);
          if (detailFailure) return this.decline(job, detailFailure);
        }
      }
      const credential = this.oauth.store.read()!;
      const actor = crypto.createHash("sha256").update(credential.clientId).digest("hex");
      const uploadKey = (sha256: string) => `official_upload:${actor}:${context.project_id}:${sha256}`;
      // A confirmed same-actor/project/content upload is an official asset, not
      // a request to run the local uploader again. Snapshot only its numeric ID
      // for this attempt; CDN/playback metadata is still read and verified below.
      const materialIds = new Map<string, number | null>();
      for (const item of plan.materials) if (item.reference) {
        const key = uploadKey(item.reference.sha256);
        if (materialIds.has(key)) continue;
        materialIds.set(key, this.confirmedUploadId(key));
      }
      if ([...materialIds.values()].some(id => id === null) && !await this.runtime.available()) return this.decline(job, "官方上传组件未安装，本次在提交前使用网页通道");
      // Pin the channel before any upload or task creation. Resume never changes it.
      this.patch(job.id, { executionEngine: "official-mcp" }, { progressLabel: "官方通道：正在准备有序素材和参数" });
      this.service.addJobEvent(job.id, "info", "OFFICIAL_ROUTE_SELECTED", "已通过官方接口能力检查，本次不操作网页表单");
      if (planningContract.supplementedFields.length) this.service.addJobEvent(job.id, "info", "OFFICIAL_DOCUMENTED_HISTORY_FIELD", "按官方 TEXT2VIDEO 补充约定同步原始 prompt/text；完整请求仍受原接口契约校验，未补入审核、联网或格式参数");
      const body = { ...plan.body };
      let lease: JsonObject | undefined;
      let uploaded = false;
      // Only this attempt caches verified metadata. Re-read on resume/new take:
      // signed URLs/playback data can change, whereas a confirmed upload ID is
      // durable and must never be discarded because this read fails.
      const materialDetails = new Map<string, JsonObject>();
      for (const item of plan.materials) {
        this.requireSubmitting(job.id);
        let value = item.value;
        if (item.reference) {
          const reference = item.reference;
          const cacheKey = uploadKey(reference.sha256);
          let materialId = materialIds.get(cacheKey) ?? null;
          if (materialId === null) {
            await this.apiDocs("material_upload_proxy", context);
            if (!lease) lease = await this.transport.callTool("create_runtime_lease", { context_ref: context.context_ref });
            // Prepare the lease before checking bytes, not after. The native
            // runtime reads this path asynchronously; verify again before
            // associating its receipt with the approved content digest.
            await assertUploadSnapshot(reference);
            this.requireSubmitting(job.id);
            this.patch(job.id, { officialUploadPending: { sha256: reference.sha256, projectId: context.project_id } }, { progressLabel: `官方通道：正在上传 ${reference.name}` });
            materialId = await this.runtime.upload(reference.filePath, lease);
            this.patch(job.id, { officialUploadPending: { sha256: reference.sha256, projectId: context.project_id, returnedMaterialId: materialId } });
            await assertUploadSnapshot(reference);
            uploaded = true;
            this.write(cacheKey, materialId); materialIds.set(cacheKey, materialId); this.patch(job.id, { officialUploadPending: null });
          } else await assertUploadSnapshot(reference);
          this.requireSubmitting(job.id);
          const detailKey = `${materialId}:${reference.mimeType}`;
          value = materialDetails.get(detailKey);
          if (!value) {
            const detailDoc = await this.apiDocs("material_detail", context);
            const detailFailure = officialMaterialDetailContractFailure(detailDoc, materialId, reference.mimeType);
            if (detailFailure) throw new AppError("OFFICIAL_MATERIAL_DETAIL_INVALID", detailFailure);
            this.requireSubmitting(job.id);
            this.patch(job.id, {}, { progressLabel: `官方通道：正在核对 ${reference.name} 的素材地址和播放信息` });
            let detail: JsonObject;
            try {
              detail = await this.transport.callTool("blue_exec_api", { api_code: "material_detail", body: { material_id: materialId }, context_ref: context.context_ref });
            } catch (error) {
              // Keep structured authorization/review/limit rejections distinct.
              // Do not label a failed metadata read as an unknown paid submit.
              if (error instanceof AppError && ["OFFICIAL_AUTH_REQUIRED", "OFFICIAL_MCP_REJECTED", "OFFICIAL_MCP_CONNECTION_CHANGED"].includes(error.code)) throw error;
              throw new AppError("OFFICIAL_MATERIAL_DETAIL_UNAVAILABLE", "官方素材已上传或复用，但详情查询暂未完成；原上传编号保留，恢复时只重新核对详情，未重复上传或提交生成");
            }
            this.requireSubmitting(job.id);
            value = resolveOfficialUploadedMaterial(detailDoc, detail, materialId, reference.mimeType);
            materialDetails.set(detailKey, value);
          }
          await assertUploadSnapshot(reference);
          this.requireSubmitting(job.id);
        }
        (body[item.slot] ??= []).push(value);
      }
      this.requireSubmitting(job.id);
      // Uploads may outlive the cached contract. Re-read it before recording a
      // dispatch intent, then send the exact validated body without another
      // document fetch/default application in between. A known local rejection
      // must not leave a false "sent, receipt unknown" paid checkpoint.
      const finalDoc = await this.apiDocs("t2v_session_task_create", context, uploaded);
      const finalContract = officialCreatePlanningContract(finalDoc), finalProperties = finalContract?.properties;
      if (!finalProperties) throw new AppError("OFFICIAL_REQUEST_CONTRACT_CHANGED", "官方参数声明在准备期间无法安全解析；本次未发送生成请求，已确认上传记录仍保留");
      const finalPlan = planOfficialJob(job, context, models, finalProperties, personFree);
      if (!finalPlan.supported || JSON.stringify(finalPlan.body) !== JSON.stringify(plan.body)) {
        const reason = finalPlan.supported ? "官方参数入口在准备期间发生变化，未修改已冻结请求" : finalPlan.reason;
        throw new AppError("OFFICIAL_REQUEST_CONTRACT_CHANGED", `${reason}；本次未发送生成请求，已确认上传记录仍保留`);
      }
      const contractFailure = validateOfficialRequest(finalDoc.request_schema, body);
      if (contractFailure) throw new AppError("OFFICIAL_REQUEST_CONTRACT_CHANGED", `${contractFailure}；本次未发送生成请求，已确认上传记录仍保留`);
      this.requireSubmitting(job.id);
      // Persist before dispatch. Even a lost HTTP response must not cause another paid request.
      const digest = crypto.createHash("sha256").update(JSON.stringify({ project: context.project_id, session: context.avp_session_id, body })).digest("hex");
      const attempt = { state: "sending", requestDigest: digest, projectId: context.project_id, sessionId: context.avp_session_id, contextRef: context.context_ref, body, actor, sentAt: new Date().toISOString() };
      this.patch(job.id, { officialAttempt: attempt },
        { platformTaskId: `official-pending:${job.id}`, progressLabel: "官方通道：已发送提交，正在等待正式任务回执" });
      const result = await this.transport.callTool("blue_exec_api", { api_code: "t2v_session_task_create", body, context_ref: context.context_ref });
      const returnedIdEvidence = officialReturnedIdEvidence(result);
      const evidencedAttempt = Object.keys(returnedIdEvidence).length ? { ...attempt, returnedIdEvidence } : attempt;
      if (evidencedAttempt !== attempt) this.patch(job.id, { officialAttempt: evidencedAttempt });
      const returnedIds = officialCreateIds(result), returnedAttempt = { ...evidencedAttempt, returnedIds };
      // Preserve formal IDs before any optional readback. Neither a conflicting
      // returned session nor a failed read may turn into another paid request.
      this.patch(job.id, { officialAttempt: returnedAttempt });
      const current = () => {
        this.requireSubmitting(job.id);
        const latest = this.service.getJob(job.id);
        if (JSON.stringify(latest.parameters.officialAttempt) !== JSON.stringify(returnedAttempt)) throw new AppError("OFFICIAL_SUBMISSION_UNKNOWN", "回执核对期间原提交已变化，未覆盖原任务或重新生成");
      };
      let accepted;
      try { accepted = verifyOfficialCreateReceipt(result, context, returnedIds, current); }
      catch (error) {
        // A future refresh may read the known task, but must not erase an
        // explicit contradictory create response and turn it into acceptance.
        if (JSON.stringify(this.service.getJob(job.id).parameters.officialAttempt) === JSON.stringify(returnedAttempt)) {
          this.patch(job.id, { officialAttempt: { ...returnedAttempt, receiptRejected: true } });
        }
        throw error;
      }
      current();
      this.patch(job.id, { officialReceipt: accepted, officialAttempt: { ...returnedAttempt, state: "accepted" } });
      this.lastRoute = "官方接口已确认接收生成任务";
      return this.receiptOutcome(accepted);
    } finally { this.busy = false; }
  }

  private requireSubmitting(jobId: string): void {
    const job = this.service.getJob(jobId);
    if (job.status !== "submitting") throw new AppError("OFFICIAL_JOB_CANCELLED", "本地任务已停止，未继续上传或向官方提交生成");
    this.assertSubmissionAllowed(job);
  }

  private receiptOutcome(receipt: JsonObject): Extract<AdapterOutcome, { status: "running" }> {
    if (!officialReceiptContextSession(receipt)) throw new AppError("OFFICIAL_RECEIPT_INVALID", "本地官方回执不完整，请核对官网任务，未自动重提");
    return { status: "running", platformTaskId: `official:${receipt.taskId}`, platformExecutionId: String(receipt.taskId),
      // A context session is not a verified website task location. Do not
      // produce an invented conversation deep link for task-ID-only receipts.
      ...(receipt.sessionId ? { generationUrl: `https://blueaivideo.com/avpAgent?projectId=${encodeURIComponent(receipt.projectId)}&sessionId=${encodeURIComponent(receipt.sessionId)}` } : {}),
      progressLabel: "官方心影已接收，排队/生成中", message: "官方接口已返回正式任务回执；自动提交完成，未等待媒体生成或下载" };
  }

  /** Read-only repair for receipts older clients misclassified. No upload,
   * CREATE, task-list search, identity adoption or workbench context change. */
  async recoverKnownReceipt(jobId: string, guard: () => void = () => undefined): Promise<Job | null> {
    guard();
    const job = this.service.getJob(jobId), attempt = job.parameters.officialAttempt as JsonObject | undefined;
    if (job.parameters.officialReceipt) return job;
    const evidence = attempt?.returnedIdEvidence as JsonObject | undefined;
    if (!attempt || !evidence || !Number.isSafeInteger(evidence.taskId) || evidence.taskId <= 0) return null;
    const fail = (message: string): never => { throw new AppError("OFFICIAL_SUBMISSION_UNKNOWN", `${message}；只读核对已停止，未重提生成`); };
    if (this.busy) throw new AppError("OFFICIAL_BUSY", "官方通道忙，请稍后核对原任务");
    if (job.kind !== "generation" || job.parameters.executionEngine !== "official-mcp" || attempt.state !== "sending"
      || !["needs-human", "needs-login", "failed"].includes(job.status) || job.platformTaskId !== `official-pending:${job.id}`
      || attempt.receiptRejected || evidence.rejected || evidence.invalidEventIds
      || evidence.legacyAvpEventId !== undefined && evidence.eventId !== undefined && evidence.legacyAvpEventId !== evidence.eventId) fail("原提交仍在执行、已停止或返回了矛盾证据");
    const ids = officialCreateIds({ data: { id: evidence.eventId ?? evidence.legacyAvpEventId, avp_event_id: evidence.avpEventId, data: { base_task_id: evidence.taskId } } });
    if (attempt.returnedIds && ["taskId", "eventId", "avpEventId"].some(key => attempt.returnedIds[key] !== ids[key as keyof typeof ids])) fail("已保存的原任务编号冲突");
    if (!attempt.body || typeof attempt.body !== "object" || Array.isArray(attempt.body)
      || typeof attempt.contextRef !== "string" || !attempt.contextRef || attempt.contextRef.length > 8192 || /[\r\n]/.test(attempt.contextRef)) fail("原提交的请求或上下文缺失");
    const context: OfficialContext = { context_ref: attempt.contextRef, project_id: attempt.projectId, avp_session_id: attempt.sessionId };
    const target = generationTargetIdentity(job.parameters.platformUrl);
    const digest = crypto.createHash("sha256").update(JSON.stringify({ project: context.project_id, session: context.avp_session_id, body: attempt.body })).digest("hex");
    if (!target || target.projectId !== context.project_id || target.sessionId !== context.avp_session_id || attempt.requestDigest !== digest) fail("原项目、上下文或冻结请求不一致");
    const credential = this.oauth.store.read();
    if (!credential || this.oauth.connecting || !this.read(ENABLED_KEY, true)) throw new AppError("OFFICIAL_AUTH_REQUIRED", "请先恢复原官方连接，再只读核对原任务");
    const actor = crypto.createHash("sha256").update(credential.clientId).digest("hex");
    if (attempt.actor !== actor) throw new AppError("OFFICIAL_RESULT_IDENTITY_MISMATCH", "原提交身份不一致，未换身份认领任务");
    const fingerprint = JSON.stringify(attempt);
    const current = () => {
      guard();
      const latest = this.service.getJob(jobId), login = this.oauth.store.read();
      if (latest.status !== job.status || latest.platformTaskId !== job.platformTaskId || latest.parameters.officialReceipt
        || JSON.stringify(latest.parameters.officialAttempt) !== fingerprint || !login || this.oauth.connecting
        || crypto.createHash("sha256").update(login.clientId).digest("hex") !== actor || !this.read(ENABLED_KEY, true)) fail("核对期间原任务或连接已变化");
      const duplicate = this.service.database.db.prepare("SELECT id FROM jobs WHERE id <> ? AND (platform_task_id = ? OR (json_extract(parameters_json, '$.officialReceipt.taskId') = ? AND json_extract(parameters_json, '$.officialReceipt.projectId') = ?)) LIMIT 1")
        .get(jobId, `official:${ids.taskId}`, ids.taskId, context.project_id);
      if (duplicate) fail("此官方任务已关联其他本地条目");
    };
    this.busy = true;
    try {
      current();
      const selected = parseOfficialContextResponse(await this.transport.callTool("get_current_context", { context_ref: context.context_ref }));
      current();
      if (!selected || selected.context_ref !== context.context_ref || selected.project_id !== context.project_id
        || selected.avp_session_id !== context.avp_session_id || selected.mode !== "capability") fail("官方未确认原提交上下文");
      const document = await this.apiDocs("task_detail", context), body = { project_id: context.project_id, task_ids: [ids.taskId] };
      current();
      const properties = officialRequestProperties(document.request_schema);
      if (document.operation !== "query" || !properties || !Object.keys(body).every(key => Object.hasOwn(properties, key))
        || validateOfficialRequest(document.request_schema, body)) fail("官方原任务详情契约不兼容");
      const detail = await this.transport.callTool("blue_exec_api", { api_code: "task_detail", body, context_ref: context.context_ref });
      const accepted = verifyOfficialTaskDetailReceipt(detail, context, ids, attempt.body, current);
      current();
      return this.service.database.transaction(() => {
        current();
        const restored = this.patch(jobId, { officialReceipt: accepted, officialAttempt: { ...attempt, returnedIds: ids, state: "accepted", recoveredAt: new Date().toISOString() } }, {
          status: "running", platformTaskId: `official:${ids.taskId}`, platformExecutionId: String(ids.taskId), automationStage: "submitted",
          recoveryState: "none", nextRetryAt: null, errorCode: null, errorMessage: null, requiresHumanReason: null,
          progressLabel: "已按原任务编号找回官方回执，未重新生成", lastCheckedAt: new Date().toISOString(),
        });
        this.service.addJobEvent(jobId, "info", "OFFICIAL_KNOWN_RECEIPT_RECOVERED", "按原 CREATE 已返回的任务编号只读找回回执；Pro 保存创作记录，不要求官网对话卡片，没有上传或重复扣费", { taskId: ids.taskId });
        return restored;
      });
    } finally { this.busy = false; }
  }

  private async withReconciliation<T>(operation: (context: OfficialContext, actor: string) => Promise<T>): Promise<T> {
    if (this.busy) throw new AppError("OFFICIAL_BUSY", "官方通道仍有请求在执行，请等待原请求结束；不会重复查询或提交");
    if (!this.oauth.store.read() || this.oauth.connecting) throw new AppError("OFFICIAL_AUTH_REQUIRED", "请先恢复原官方账号的连接，再核对原任务");
    this.busy = true;
    try {
      const context = await this.context(), credential = this.oauth.store.read();
      if (!context || !credential) throw new AppError("OFFICIAL_CONTEXT_LOST", "缺少原官方会话，未改用默认项目");
      const doc = await this.apiDocs("t2v_session_task_query", context);
      if (doc.operation !== "query" || !["project_id", "avp_session_id", "event_id", "check_event_ids"].every(key => doc.request_schema.properties?.[key])) throw new AppError("OFFICIAL_RECONCILE_UNSUPPORTED", "官方原会话查询契约不兼容，未猜测参数或重提");
      const actor = crypto.createHash("sha256").update(credential.clientId).digest("hex");
      return await operation(context, actor);
    } finally { this.busy = false; }
  }
  submissionCandidates(jobId: string, cursor?: number, guard: () => void = () => undefined): Promise<OfficialSubmissionCandidatePage> {
    return this.withReconciliation((context, actor) => this.reconciler.list(jobId, cursor, context, actor, (code, body, scope) => this.api(code, body, scope), guard));
  }
  receiptSelection(jobId: string, selectionId: string) { return this.reconciler.describe(jobId, selectionId); }
  bindSubmissionReceipt(jobId: string, selectionId: string, guard: () => void = () => undefined): Promise<Job> {
    return this.withReconciliation((context, actor) => this.reconciler.bind(jobId, selectionId, context, actor, (code, body, scope) => this.api(code, body, scope), guard));
  }

  /** Use only a context reference actually captured at submission, never one
   * reconstructed from a project/session or discovered for background reads.
   * Legacy receipts may use the already selected matching context only. */
  private resultScope(job: Job): { context: OfficialContext; actor: string } {
    const receipt = job.parameters.officialReceipt as JsonObject | undefined;
    if (!receipt) throw new AppError("OFFICIAL_RECEIPT_INVALID", "缺少官方任务回执，无法安全查询");
    this.receiptOutcome(receipt);
    const contextSession = officialReceiptContextSession(receipt)!;
    const credential = this.oauth.store.read(), attempt = job.parameters.officialAttempt as JsonObject | undefined;
    if (!credential || this.oauth.connecting) throw new AppError("OFFICIAL_AUTH_REQUIRED", "请先恢复原官方连接，再查询任务结果");
    const actor = crypto.createHash("sha256").update(credential.clientId).digest("hex");
    if (job.kind !== "generation" || job.status !== "running" || job.parameters.executionEngine !== "official-mcp" || attempt?.state !== "accepted" || attempt.actor !== actor) throw new AppError("OFFICIAL_RESULT_IDENTITY_MISMATCH", "原任务未正式接收或原连接身份不可核对，未换身份查询结果");
    if (job.platformTaskId !== `official:${receipt.taskId}` || job.platformExecutionId != null && job.platformExecutionId !== String(receipt.taskId)) throw new AppError("OFFICIAL_TASK_MISMATCH", "本地任务编号与正式官方回执不一致，未关联其他任务结果");
    if (attempt.projectId !== receipt.projectId || attempt.sessionId !== contextSession) throw new AppError("OFFICIAL_CONTEXT_MISMATCH", "原任务回执与提交意图的项目或上下文不一致");
    const target = generationTargetIdentity(job.parameters.platformUrl);
    if (!target || target.projectId !== receipt.projectId || target.sessionId !== contextSession) throw new AppError("OFFICIAL_CONTEXT_MISMATCH", "原任务快照与正式回执的项目或上下文无效或不一致");
    let contextRef = attempt.contextRef;
    if (contextRef === undefined) {
      const current = this.read<OfficialContext | null>(CONTEXT_KEY, null);
      if (!current || current.project_id !== receipt.projectId || current.avp_session_id !== contextSession) throw new AppError("OFFICIAL_CONTEXT_MISMATCH", "旧任务未保存原官方上下文，请在原项目和会话刷新；未猜测上下文或切换工作区");
      contextRef = current.context_ref;
    }
    if (typeof contextRef !== "string" || !contextRef || contextRef.length > 8192 || /[\r\n]/.test(contextRef)) throw new AppError("OFFICIAL_CONTEXT_LOST", "原任务保存的官方上下文无效，未使用默认项目");
    return { context: { context_ref: contextRef, project_id: receipt.projectId, avp_session_id: contextSession }, actor };
  }

  /** Local gate only. A different active workbench context is harmless: reads
   * remain pinned to the accepted task and cannot switch the selected context. */
  canInspectInBackground(job: Job): boolean {
    if (this.busy || this.oauth.connecting || !this.read(ENABLED_KEY, true) || job.kind !== "generation" || job.status !== "running") return false;
    try { this.resultScope(job); return true; } catch { return false; }
  }

  /** Read-only refresh; never browser submission or a context switch. */
  async inspect(job: Job): Promise<AdapterOutcome> {
    const scope = this.resultScope(job), receipt = job.parameters.officialReceipt as JsonObject;
    const running = this.receiptOutcome(receipt);
    if (this.busy) throw new AppError("OFFICIAL_BUSY", "官方通道忙，请稍后刷新状态");
    const fingerprint = JSON.stringify([job.parameters.officialReceipt, job.parameters.officialAttempt]);
    const guard = () => {
      const current = this.service.getJob(job.id), latest = this.resultScope(current);
      if (fingerprint !== JSON.stringify([current.parameters.officialReceipt, current.parameters.officialAttempt]) || latest.actor !== scope.actor || latest.context.context_ref !== scope.context.context_ref) throw new AppError("OFFICIAL_RESULT_CHANGED", "查询期间原任务或连接已变化，未使用迟到结果");
    };
    this.busy = true;
    try {
      guard();
      const selected = await this.transport.callTool("get_current_context", { context_ref: scope.context.context_ref });
      guard();
      const context = parseOfficialContextResponse(selected);
      if (!context || context.context_ref !== scope.context.context_ref || context.project_id !== receipt.projectId || context.avp_session_id !== scope.context.avp_session_id || context.mode !== "capability") throw new AppError("OFFICIAL_CONTEXT_MISMATCH", "官方未确认原任务的项目和上下文，未切换或使用默认工作区");
      // Deliberately do not write CONTEXT_KEY, accountLabel, or local drafts.
      const doc = await this.apiDocs("task_detail", context);
      guard();
      if (doc.operation !== "query" || !doc.request_schema.properties?.task_ids || !doc.request_schema.properties?.project_id) throw new AppError("OFFICIAL_RESULT_QUERY_UNSUPPORTED", "官方生成任务详情契约不可验证，未猜测结果字段");
      const result = await this.api("task_detail", { task_ids: [receipt.taskId], project_id: receipt.projectId }, context, guard);
      guard();
      const parsed = parseOfficialTaskResult(job, receipt, result, running);
      if (parsed.outputs) this.patch(job.id, { officialOutputs: parsed.outputs });
      return parsed.outcome;
    } finally { this.busy = false; }
  }
}
