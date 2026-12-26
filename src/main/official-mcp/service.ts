import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { XinyingService } from "../../core/service";
import { AppError } from "../../core/errors";
import type { ConversationHistoryPage, ConversationHistorySource, GenerationCapabilities, Job, OfficialMcpCapabilityCatalog, OfficialMcpCapabilityContract, OfficialMcpContextMismatch, OfficialMcpContractInspection, OfficialMcpProject, OfficialMcpProjectPage, OfficialMcpStatus, PlatformCatalogSnapshot, PlatformConversation, PlatformPortrait, PlatformPortraitDeleteProgress, PlatformPortraitDeleteResult, PlatformProjectCreateInput, PlatformResult, PlatformResultSource, Project, ProjectMode, ReferenceAsset, SessionState } from "../../shared/contracts";
import type { ExecutionOutcome as AdapterOutcome } from "../execution-outcome";
import { OfficialOAuth } from "./oauth";
import { OfficialMcpTransport, officialToolWasNotDispatched, type JsonObject } from "./transport";
import { OfficialRuntime } from "./runtime";
import { officialJobRequestRouteFailure, officialJobRouteFailure, planOfficialJob, type OfficialContext, type OfficialMaterial } from "./plan";
import { OfficialSubmissionReconciler } from "./reconciliation";
import { parseOfficialTaskResult } from "./results";
import type { OfficialSubmissionCandidatePage } from "../../shared/generation-reconciliation";
import { officialRequestProperties, preflightOfficialRequest, validateOfficialRequest } from "./request-contract";
import { inspectOfficialCreateContract } from "./contract-inspection";
import { inspectOfficialModelContract, officialModelCategory } from "./model-inspection";
import { officialImageUploadIssue, officialMaterialUploadFailure } from "./material-contract";
import { assertNativeImageConstraints, officialImageConstraints } from "./image-constraints";
import { assertPreparedPortraitUpload, preparePortraitImageUpload, type PreparedPortraitImage } from "./portrait-image-upload";
import { applyPortraitVideoRange, preparePortraitVideo } from "./portrait-video";
import { inspectOfficialOptionTransmission } from "./option-transmission";
import { parseOfficialContextResponse } from "./context-response";
import { officialCreateIds, officialInputMismatches, officialReturnedIdEvidence, verifyOfficialCreateReceipt, verifyOfficialTaskDetailReceipt } from "./create-receipt";
import { inspectOfficialCreateResponse, officialCreateResponseHint, type OfficialCreateResponseInspection } from "../../shared/official-create-response-inspection";
import type { OfficialReceiptInspection } from "../../shared/official-receipt-inspection";
import { officialReceiptContextSession } from "../../shared/official-receipt";
import { generationRequestIdentity, generationTargetIdentity } from "../../shared/generation-receipt-target";
import { establishedOfficialTeamWorkspace, establishedOfficialWorkspace, platformWorkspaceGroups } from "../../shared/platform-workspace-groups";
import { platformProjectGroups } from "../../shared/platform-project-groups";
import { inspectOfficialCapabilityContract, officialCapabilityCodes } from "./capability-inspection";
import { officialMaterialDetailContractFailure, resolveOfficialMaterialDetail, resolveOfficialUploadedMaterial } from "./uploaded-material";
import { officialCreatePlanningContract } from "./documented-history";
import { requiredVerifiedOptionReadback, verifiedOptionReadbackFailure } from "./verified-generation-options";
import { readOfficialMaterialLibrary } from "./material-library";
import { inspectOfficialMaterialPageProtocol } from "./material-list-protocol";
import { readOfficialSessionMaterialMembership } from "./session-material-membership";
import { findOfficialProjectMaterial } from "./project-material-membership";
import { OfficialHistoryBindings } from "../../core/official-history-bindings";
import { localOfficialHistoryEntry, parseOfficialCreationSnapshot, parseOfficialHistoryPage } from "./conversation-history";
import { ResultHistoryEdits, type ResultHistoryEvidence } from "./result-history-edit";
import { officialHistoryDetailTargets, supplementOfficialHistoryDetails } from "./history-task-detail";
import { exactOfficialProjectMetadata, exactOfficialPortraitOwner, exactOfficialPortraitDirectoryOwner, officialCustomerId, officialProjectCatalog, parseOfficialProjectDirectory } from "./project-directory";
import { OfficialConversations } from "./conversations";
import { platformPortraitRows, readOfficialPortraits, readOfficialPublicPortraitPage, type OfficialPortraitRecord } from "./portrait-library";
import type { PublicPortraitPage, PublicPortraitPageInput } from "../../shared/contracts";
import { officialPortraitRegistration, officialPortraitReviewOwner, parseOfficialPortraitCreate, parseOfficialPortraitQuery, type OfficialPortraitReviewItem, type OfficialPortraitRegistrationOwner } from "./portrait-review";
import { retryOfficialRead } from "./read-retry";
import { officialPhaseTimer } from "./phase-timing";
import { officialDedicatedPortraitImageVariant, officialOmniImageContentReadback, officialPortraitAssetValue, officialOrderedMaterialReadbackFailure } from "./portrait-generation";
import { readOfficialToolCatalog } from "./tool-catalog";
import type { OfficialMcpToolCatalog } from "../../shared/contracts";
import { planDraftUpgrade, validateDraftUpgradeInput } from "./draft-upgrade";
import type { DraftUpgradeInput } from "../../shared/draft-upgrade";
import { isKling45DraftVariant } from "../../shared/draft-upgrade";
import type { OfficialRuntimeSetup } from "../../shared/contracts";
import type { GenerationModelCatalogSnapshot } from "../../shared/generation-model-catalog";
import { GenerationModelCatalog, type GenerationModelCatalogScope } from "./generation-model-catalog";
import { inspectGenerationModelCatalog } from "./generation-model-adapter";
import { exactActiveGenerationModel, mergeOfficialGenerationCatalog } from "./generation-catalog-source";
import { selectGenerationProtocol, parseActiveGenerationReceipt, inspectActiveGenerationReceipt, verifyActiveGenerationTaskReceipt, readActiveGenerationTaskResult } from "./generation-protocol";
import { XINYING_MODEL_PROFILES, modelProfile } from "../../shared/model-profiles";
import { officialSeedancePortraitScope } from "../../shared/generation-reference-policy";
import { assertNativeMaterialConstraints, fromVerifiedOfficialCloudMaterialDetail, type NativeMaterialMetadata } from "./native-material-constraints";
import { imageUpscaleDimensionFailure } from "./image-upscale";
import { isExactOfficialResolutionCaseVariant } from "../../shared/official-resolution";
import { isOfficialResolutionReverificationCandidate, officialResolutionReverificationBindingDigest,
  verifiedOfficialResolutionReverification, type OfficialResolutionReverification } from "../../shared/official-resolution-reverification";

type Transport = Pick<OfficialMcpTransport, "callTool" | "reset"> & Partial<Pick<OfficialMcpTransport, "listTools">>;
type OAuth = Pick<OfficialOAuth, "store" | "connecting" | "connect" | "disconnect" | "accessToken">;
type Runtime = Pick<OfficialRuntime, "available" | "install" | "upload"> & Partial<Pick<OfficialRuntime, "drain">>;
const CONTEXT_KEY = "official_mcp_context_v1", ENABLED_KEY = "official_mcp_enabled_v1";
const modelInspectionStamp = (value: Project) => JSON.stringify([value.modelName, value.mode, value.platformUrl]);
const receiptReverificationHash = (text: string) => crypto.createHash("sha256").update(text).digest("hex");

function collectObjects(value: unknown, match: (value: JsonObject) => boolean): JsonObject[] {
  if (!value || typeof value !== "object") return [];
  if (Array.isArray(value)) return value.flatMap(item => collectObjects(item, match));
  const object = value as JsonObject;
  return [...(match(object) ? [object] : []), ...Object.values(object).filter(item => item && typeof item === "object").flatMap(item => collectObjects(item, match))];
}

function createIdsWithResponseHint(result: JsonObject, inspection: OfficialCreateResponseInspection): ReturnType<typeof officialCreateIds> {
  try { return officialCreateIds(result); }
  catch (error) {
    if (error instanceof AppError && error.code === "OFFICIAL_SUBMISSION_UNKNOWN") {
      throw new AppError(error.code, `${error.message}。${officialCreateResponseHint(inspection)}`, error.details);
    }
    throw error;
  }
}

export class OfficialMcpService {
  private readonly transport: Transport;
  private readonly docs = new Map<string, { at: number; data: JsonObject }>();
  private readonly modelCache = new Map<string, { at: number; models: JsonObject[] }>();
  private contractInspection: OfficialMcpContractInspection | undefined;
  private modelInspectionSource: string | undefined;
  private contextMismatch: OfficialMcpContextMismatch | undefined;
  private busy = false;
  private runtimePreparing: Promise<void> | null = null;
  private runtimeSetup: OfficialRuntimeSetup | undefined;
  private accountLabel = "";
  private verifiedUserId = "";
  private lastRoute = "尚未使用官方通道";
  private directoryRevision = 0;
  private recoveryRevision = 0;
  private readonly directoryChoices = new Map<string, { project: OfficialMcpProject; at: number }>();
  private readonly capabilityChoices = new Map<string, { apiCode: string; at: number; stamp: string }>();
  private readonly pendingResultReads = new Map<string, Promise<PlatformResult[]>>();
  private resultLibraryFeedback: { stamp: string; platformUrl: string; platformProjectId: string; platformWorkspaceId: string;
    value: NonNullable<OfficialMcpStatus["resultLibrarySync"]> } | undefined;
  private readonly pendingHistoryReads = new Map<string, Promise<ConversationHistoryPage>>();
  private readonly pendingModelReads = new Map<string, Promise<GenerationCapabilities>>();
  private readonly reconciler: OfficialSubmissionReconciler;
  private readonly resultHistoryEdits: ResultHistoryEdits;
  private readonly generationModels: GenerationModelCatalog;
  private readonly draftUpgradeChoices = new Map<string, { input: DraftUpgradeInput; stamp: string; projectStamp: string; key: string; prompt: string; parameters: JsonObject; at: number }>();

  constructor(private readonly service: XinyingService, private readonly oauth: OAuth, private readonly runtime: Runtime = new OfficialRuntime(service.paths.dataDir), transport?: Transport,
    private readonly assertSubmissionAllowed: (job: Job) => void = () => undefined) {
    this.transport = transport ?? new OfficialMcpTransport(() => oauth.accessToken());
    this.reconciler = new OfficialSubmissionReconciler(service);
    this.resultHistoryEdits = new ResultHistoryEdits(service, result => this.readResultHistoryEvidence(result));
    this.generationModels = new GenerationModelCatalog({ scope: () => this.generationModelScope(), busy: () => this.busy || Boolean(this.service.nextQueuedJob()),
      read: key => this.read(key, null), write: (key, value) => this.write(key, value), scan: scope => this.scanGenerationModels(scope) });
  }

  /** Local admission hint only, not a receipt or authorization check. Workers
   * must not start Runtime/status probes merely to wait behind an active read.
   * Each operation still owns and verifies its own synchronous busy gate. */
  isBusy(): boolean { return this.busy; }

  /** Cooperative read lease: finish one bounded request, then yield to queued
   * generation. Never hold channel ownership across an entire library/history. */
  private async backgroundRead<T>(kind: "LIBRARY" | "HISTORY", assertCurrent: () => void, action: () => Promise<T>): Promise<T> {
    for (let attempt = 0; this.busy || this.service.nextQueuedJob(); attempt++) {
      assertCurrent();
      if (attempt >= 120) throw new AppError(`OFFICIAL_${kind}_WAIT_TIMEOUT`, "官方通道正在优先处理生成，后台读取等待已结束；原缓存保留，请稍后重试");
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    assertCurrent(); this.busy = true;
    try { const result = await action(); assertCurrent(); return result; }
    finally { this.busy = false; }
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
    if (key === CONTEXT_KEY || key === ENABLED_KEY) this.generationModels?.status();
  }

  generationModelStatus(): GenerationModelCatalogSnapshot { return this.generationModels.status(); }
  refreshGenerationModels(input: { automatic?: boolean } = {}): Promise<GenerationModelCatalogSnapshot> { return this.generationModels.refresh(input); }
  configureGenerationModels(input: { autoCheck: boolean }): GenerationModelCatalogSnapshot { return this.generationModels.configure(input); }
  private generationModelScope(): GenerationModelCatalogScope | null {
    const credential = this.oauth.store.read(), context = this.read<OfficialContext | null>(CONTEXT_KEY, null);
    if (!credential || this.oauth.connecting || this.read(ENABLED_KEY, true) !== true || !context?.project_id || !context.avp_session_id || context.mode !== "capability") return null;
    return { key: crypto.createHash("sha256").update(JSON.stringify([credential.clientId, context.project_id, context.avp_session_id, context.mode])).digest("hex"), target: { projectId: context.project_id, sessionId: context.avp_session_id } };
  }
  private async scanGenerationModels(scope: GenerationModelCatalogScope) {
    const stamp = this.capabilityStamp(this.capabilityOriginal());
    const current = () => { this.assertCapabilityScope(stamp); if (this.generationModelScope()?.key !== scope.key) throw new AppError("OFFICIAL_CATALOG_SCOPE_CHANGED", "模型目录目标已变化，未采用旧查询"); };
    const read = async <T,>(action: () => Promise<T>): Promise<T> => {
      current();
      if (this.busy || this.service.nextQueuedJob()) throw new AppError("OFFICIAL_BUSY", "生成优先，模型目录保留，未排队抢占通道");
      this.busy = true;
      try { const result = await action(); current(); return result; } finally { this.busy = false; }
    };
    const context = await read(() => this.capabilityContext(stamp));
    const document = await read(() => this.apiDocs("t2v_session_task_create", context, true));
    const models: JsonObject[] = [];
    // An explicit user model scan is a complete discovery, including digital
    // humans and processing entries. Unsupported workflows stay visible with
    // their actual reason rather than disappearing from the directory.
    models.push(...await read(() => this.models(context, "全部", true, true)));
    const catalogDocument = await read(() => this.apiDocs("model_catalog_list", context, true));
    const query = { category: "generation", detail: true, project_id: context.project_id };
    if (catalogDocument.operation !== "query" || validateOfficialRequest(catalogDocument.request_schema, query)) {
      throw new AppError("OFFICIAL_MODELS_UNAVAILABLE", "官方统一模型目录查询契约不兼容，保留原目录和选择");
    }
    const catalog = await read(() => this.api("model_catalog_list", query, context, current));
    current();
    return inspectGenerationModelCatalog(mergeOfficialGenerationCatalog(models, catalog), document);
  }
  /** Called only after checking the uploaded snapshot's bytes. Confirmation
   * and clearing its pending receipt must commit together, including wake hints.
   * A returned-but-unverified receipt remains durable and is never replayed. */
  private confirmUpload(jobId: string, reference: ReferenceAsset, context: OfficialContext, materialId: number, assertCurrent: () => void): void {
    this.service.database.transaction(() => {
      assertCurrent();
      const pending = this.service.getJob(jobId).parameters.officialUploadPending as JsonObject | undefined;
      if (!Number.isSafeInteger(materialId) || materialId <= 0 || !pending || typeof pending !== "object" || Array.isArray(pending)
        || Object.keys(pending).length !== 3 || pending.sha256 !== reference.sha256 || pending.projectId !== context.project_id || pending.returnedMaterialId !== materialId) {
        throw new AppError("OFFICIAL_UPLOAD_UNKNOWN", "原上传回执与本次素材不一致，未确认缓存、重新上传或提交生成");
      }
      const actor = crypto.createHash("sha256").update(this.oauth.store.read()!.clientId).digest("hex");
      const key = `official_upload:${actor}:${context.project_id}:${reference.sha256}`, existing = this.confirmedUploadId(key);
      if (existing !== null && existing !== materialId) throw new AppError("OFFICIAL_UPLOAD_CACHE_INVALID", "原官方素材缓存与返回编号冲突，未覆盖缓存、重新上传或提交生成");
      this.write(key, materialId);
      this.patch(jobId, { officialUploadPending: null });
    });
  }
  private async preparePortraitUpload(job: Job, reference: ReferenceAsset, guard: () => void): Promise<PreparedPortraitImage> {
    const prepared = await preparePortraitImageUpload(reference, path.join(this.service.paths.jobSnapshotsDir, job.id), guard);
    if (prepared.copy) {
      const prior = this.service.getJob(job.id).parameters.officialImageUploadCopies;
      if (prior !== undefined && (!Array.isArray(prior) || prior.length > 100)) throw new AppError("REFERENCE_CHANGED", "原上传副本记录无法核验，未重新上传");
      const copies = (prior ?? []) as JsonObject[], existing = copies.find(copy => copy?.referenceId === reference.id);
      if (existing && JSON.stringify(existing) !== JSON.stringify(prepared.copy)) throw new AppError("REFERENCE_CHANGED", "原人像上传副本发生变化，未替换缓存或重新上传");
      if (!existing) {
        guard(); this.patch(job.id, { officialImageUploadCopies: [...copies, prepared.copy] });
        this.service.addJobEvent(job.id, "info", "OFFICIAL_IMAGE_UPLOAD_RESIZED", `参考图片 ${prepared.copy.sourceWidth} × ${prepared.copy.sourceHeight} 超出人像审核尺寸，已制作 ${prepared.copy.width} × ${prepared.copy.height} 等比上传副本；原图、顺序和审核设置不变`, { ...prepared.copy });
      }
    }
    return prepared;
  }
  private creationIntent(key: string, states: string[]): JsonObject | null {
    const row = this.service.database.db.prepare("SELECT value_json FROM settings WHERE key=?").get(key) as { value_json: string } | undefined;
    if (!row) return null;
    try {
      const value = JSON.parse(row.value_json);
      if (value && typeof value === "object" && !Array.isArray(value) && states.includes(value.state)) return value;
    } catch { /* A corrupt sent intent is not permission to repeat a create. */ }
    throw new AppError("OFFICIAL_PROJECT_CREATE_UNKNOWN", "原创建意图记录损坏，无法排除已经创建；未自动重试，请先核对原请求");
  }

  async status(): Promise<OfficialMcpStatus> {
    const context = this.read<OfficialContext | null>(CONTEXT_KEY, null);
    const connected = Boolean(this.oauth.store.read());
    if (this.contractInspection?.model) {
      let current: string | undefined;
      try { current = modelInspectionStamp(this.service.getProject(this.contractInspection.model.localProjectId)); } catch { /* Deleted draft. */ }
      if (current !== this.modelInspectionSource) delete this.contractInspection.model;
    }
    let resultLibrarySync: OfficialMcpStatus["resultLibrarySync"];
    if (connected && !this.oauth.connecting && context?.mode === "capability" && this.resultLibraryFeedback) {
      try {
        const feedback = this.resultLibraryFeedback, project = this.service.getProject(feedback.value.projectId);
        if (feedback.stamp === this.capabilityStamp(context) && project.platformUrl === feedback.platformUrl
          && project.platformProjectId === feedback.platformProjectId && project.platformWorkspaceId === feedback.platformWorkspaceId)
          resultLibrarySync = { ...feedback.value };
      } catch { /* A deleted/rebound project cannot keep a stale sync notice. */ }
    }
    return { connected, connecting: this.oauth.connecting, enabled: this.read(ENABLED_KEY, true),
      secureStorageAvailable: this.oauth.store.available(), runtimeAvailable: this.runtimeSetup ? this.runtimeSetup.phase === "ready" : await this.runtime.available(), busy: this.busy,
      ...(this.runtimeSetup ? { runtimeSetup: { ...this.runtimeSetup } } : {}),
      ...(resultLibrarySync ? { resultLibrarySync } : {}),
      accountLabel: this.accountLabel, projectName: context?.project_name ?? "", remoteProjectId: context?.project_id ?? "", sessionId: context?.avp_session_id ?? "", lastRoute: this.lastRoute,
      ...(connected && !this.oauth.connecting && this.contextMismatch && context?.project_id === this.contextMismatch.expected.projectId
        && context?.avp_session_id === this.contextMismatch.expected.sessionId && (context?.mode ?? null) === this.contextMismatch.expected.mode
        ? { contextMismatch: structuredClone(this.contextMismatch) } : {}),
      ...(connected && !this.oauth.connecting && context?.mode === "capability" && this.contractInspection
        && Date.now() >= Date.parse(this.contractInspection.checkedAt) && Date.now() - Date.parse(this.contractInspection.checkedAt) < 10 * 60_000
        && context?.project_id === this.contractInspection.projectId && context?.avp_session_id === this.contractInspection.sessionId
        ? { contractInspection: structuredClone(this.contractInspection) } : {}) };
  }

  /** Cheap, local authorization projection. Dashboard refresh must not start
   * Runtime, inspect a browser session or imply a fresh remote health check. */
  clientSessionState(): SessionState {
    const base = { source: "official-mcp" as const, url: "", checkedAt: new Date().toISOString() };
    if (this.oauth.connecting) return { ...base, status: "needs-human", reason: "官方 OAuth 授权进行中，请完成浏览器授权" };
    if (!this.oauth.store.read()) return { ...base, status: "logged-out", reason: "尚未保存官方 MCP 授权，请在连接设置中连接心影" };
    if (this.read(ENABLED_KEY, true) !== true) return { ...base, status: "unknown", reason: "官方 MCP 通道已停用，授权保留；未改走网页" };
    let context: OfficialContext | null;
    try { context = parseOfficialContextResponse({ active_context: this.read(CONTEXT_KEY, null) }); }
    catch { return { ...base, status: "needs-human", reason: "本机保存的官方会话无法核实，请在连接设置中核对；未重新授权或切换项目" }; }
    if (!context || context.mode !== "capability") return { ...base, status: "needs-human", reason: "官方授权已保存，请在连接设置中绑定通用能力会话，无需重复扫码" };
    if (this.contextMismatch) return { ...base, status: "needs-human", reason: "官方返回的会话与原绑定不一致，请在连接设置中核对；未切换会话" };
    return { ...base, status: "logged-in", ...(this.accountLabel ? { accountLabel: this.accountLabel } : {}),
      reason: "官方 MCP 授权和会话已保存在本机；这不是实时联网检测，提交前仍核对授权、目标和能力" };
  }

  /** Read only the official model category for the requested mode. Model
   * metadata is a declaration, NOT proof its CREATE transport supports it. */
  async generationCapabilities(mode: ProjectMode = "reference-to-video"): Promise<GenerationCapabilities> {
    if (!["text-to-video", "image-to-video", "reference-to-video", "first-last-frame", "image-generation"].includes(mode)) throw new AppError("OFFICIAL_MODEL_MODE", "生成模式无效，未查询其他模型");
    if (!this.oauth.store.read() || this.oauth.connecting) throw new AppError("OFFICIAL_AUTH_REQUIRED", "请先连接官方心影，再读取模型选项");
    const stamp = this.capabilityStamp(this.capabilityOriginal());
    const key = JSON.stringify([stamp, mode]), existing = this.pendingModelReads.get(key);
    if (existing) return existing;
    if (this.pendingModelReads.size >= 4) throw new AppError("OFFICIAL_MODEL_QUEUE_FULL", "已有模型选项查询等待处理，请等待本次完成；不会修改参数或重复提交生成");
    const pending = this.readModelOptionsWhenIdle(mode, stamp);
    this.pendingModelReads.set(key, pending);
    try { return await pending; }
    finally { if (this.pendingModelReads.get(key) === pending) this.pendingModelReads.delete(key); }
  }

  /** Read-only quick-image-edit preflight. Uses the actual planner, not a
   * catalog boolean. No runtime lease, upload, CREATE or binding mutation. */
  async inspectImageEdit(job: Job): Promise<void> {
    if (job.parameters.mode !== "image-generation" || job.references.length !== 1) throw new AppError("IMAGE_EDIT_INVALID", "快捷改图必须只引用当前一张原图");
    if (!this.read(ENABLED_KEY, true) || !this.oauth.store.read() || this.oauth.connecting) throw new AppError("OFFICIAL_AUTH_REQUIRED", "请先连接官方 MCP；未上传或生成");
    if (this.busy) throw new AppError("OFFICIAL_BUSY", "官方通道正在处理任务，请稍后再试；未上传或生成");
    const stamp = this.capabilityStamp(this.capabilityOriginal());
    this.busy = true;
    try {
      const context = await this.capabilityContext(stamp);
      const fail = (reason: string | null | undefined) => { if (reason) throw new AppError("OFFICIAL_IMAGE_EDIT_UNAVAILABLE", reason); };
      fail(officialJobRouteFailure(job, context));
      const actor = crypto.createHash("sha256").update(this.oauth.store.read()!.clientId).digest("hex");
      if (job.parameters.reuseSourceOfficialActor !== actor) fail("改图须使用原官方连接身份；未切换账号或生成");
      const document = await this.apiDocs("t2v_session_task_create", context);
      const contract = officialCreatePlanningContract(document);
      if (!contract) throw new AppError("OFFICIAL_IMAGE_EDIT_UNAVAILABLE", "官方生成契约无法安全解析；未上传或生成");
      fail(officialJobRequestRouteFailure(job, contract.properties));
      const models = await this.models(context, officialModelCategory("image-generation"));
      const plan = planOfficialJob(job, context, models, contract.properties, new Set());
      if (!plan.supported) throw new AppError("OFFICIAL_IMAGE_EDIT_UNAVAILABLE", plan.reason);
      await assertNativeImageConstraints(plan.materials.flatMap(item => item.reference ? [item.reference] : []), models.find(model => model.model_variant === plan.body.model_variant), () => this.assertCapabilityScope(stamp), job.parameters.resolution as string | undefined);
      fail(preflightOfficialRequest(document.request_schema, plan.body, plan.materials));
      const detail = await this.materialDetailDocument(context, undefined, job.references[0].mimeType, () => this.assertCapabilityScope(stamp));
      for (const item of plan.materials) if (item.reference) fail(officialMaterialDetailContractFailure(detail, undefined, item.reference.mimeType));
      this.assertCapabilityScope(stamp);
    } finally { this.busy = false; }
  }

  /** Workbench, AI, MCP and CLI share this read. Waiting must not seize an
   * active upload/CREATE, switch its context or turn a failed read into an
   * empty catalog. Only identical in-flight modes are coalesced. */
  private async readModelOptionsWhenIdle(mode: ProjectMode, stamp: string): Promise<GenerationCapabilities> {
    for (let attempt = 0; this.busy; attempt++) {
      this.assertCapabilityScope(stamp);
      if (attempt >= 120) throw new AppError("OFFICIAL_MODEL_WAIT_TIMEOUT", "官方通道仍在上传、审核或同步，模型选项等待已结束；已选参数保留，请稍后再同步");
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    this.assertCapabilityScope(stamp);
    this.busy = true;
    try {
      const context = await this.capabilityContext(stamp);
      const models = await this.models(context, officialModelCategory(mode));
      this.assertCapabilityScope(stamp);
      // Directory support is not evidence of a usable CREATE field. Read the
      // cached official contract too; a failed read remains unconfirmed rather
      // than changing settings or hiding the successfully read model catalog.
      let createDocument: JsonObject | null = null;
      try { createDocument = await this.apiDocs("t2v_session_task_create", context); }
      catch { this.assertCapabilityScope(stamp); }
      this.assertCapabilityScope(stamp);
      const names = [...new Set(models.map(item => item.model_name).filter((name): name is string => typeof name === "string" && !!name.trim() && name.length <= 256))];
      return { source: "official-mcp", mode, checkedAt: new Date().toISOString(), inspirations: {}, models: names.map(name => {
        const inspected = inspectOfficialModelContract({ id: "model-options", modelName: name, mode }, models);
        const supports = (field: string) => inspected.features.find(item => item.field === field)?.supported === true;
        return { name, ...(inspected.modelVariant ? { modelVariant: inspected.modelVariant } : {}),
          ...(inspected.unavailableReason ? { unavailableReason: inspected.unavailableReason } : {}),
          ...(mode === "image-generation" ? { localReferenceIssue: officialImageUploadIssue(models, name, inspected.modelVariant ?? undefined) } : {}),
          ...(mode === "image-generation" ? { imageConstraints: officialImageConstraints(models.find(model => model.model_variant === inspected.modelVariant)) } : {}),
          autoPortraitAudit: supports("auto_portrait_audit"), promptOptimizer: supports("prompt_optimizer"),
          draftMode: supports("is_draft"), smartBalance: supports("enhance_video_hd"), inspiration: false,
          optionTransmission: inspectOfficialOptionTransmission(name, mode, models, createDocument) };
      }) };
    } finally { this.busy = false; }
  }

  private remoteId(project: Project): string {
    return generationRequestIdentity(project.platformUrl)?.projectId ?? "";
  }

  /** Alias equivalence is read-side directory evidence, never a draft/receipt
   * migration. Keep a selected draft's original catalog and workspace IDs. */
  private matchesCatalogProject(catalog: PlatformCatalogSnapshot, projectId: string, local: Project): boolean {
    if (local.platformProjectId === projectId) {
      const raw = catalog.projects.find(item => item.id === projectId);
      return !raw || raw.workspaceId === local.platformWorkspaceId;
    }
    const group = platformProjectGroups(catalog).find(item => item.projectIds.includes(projectId));
    const raw = group?.entries.find(item => item.id === local.platformProjectId && item.workspaceId === local.platformWorkspaceId);
    return Boolean(raw && raw.remoteId === this.remoteId(local));
  }

  private hasUnambiguousCatalogIdentity(catalog: PlatformCatalogSnapshot, remoteId: string): boolean {
    const claims = catalog.projects.filter(item => item.remoteId === remoteId || generationRequestIdentity(item.homeUrl)?.projectId === remoteId);
    return claims.length < 2 || platformProjectGroups(catalog).some(group => claims.every(item => group.projectIds.includes(item.id)));
  }

  /** Local, read-only projection of the exact context already confirmed by MCP. */
  boundConversation(projectId: string, localProjectId?: string): PlatformConversation | null {
    if (!this.oauth.store.read() || this.oauth.connecting) return null;
    const context = this.read<OfficialContext | null>(CONTEXT_KEY, null);
    if (!context?.context_ref || !context.project_id || !context.avp_session_id) return null;
    const snapshot = this.service.getPlatformCatalog(), catalog = snapshot.projects.find(project => project.id === projectId);
    if (catalog?.remoteId && !this.hasUnambiguousCatalogIdentity(snapshot, catalog.remoteId)) return null;
    const local = localProjectId ? this.service.getProject(localProjectId) : undefined;
    if (local && !this.matchesCatalogProject(snapshot, projectId, local)) return null;
    if (local && this.remoteId(local) !== context.project_id) return null;
    const localMatches = this.service.listProjects().filter(project => this.matchesCatalogProject(snapshot, projectId, project) && this.remoteId(project) === context.project_id);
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
    if (local) return this.service.database.transaction(() => this.service.updateProject(local.id, {
      platformUrl: target.toString(), historySource: this.historyForTarget(local, context),
    }));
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
    if (this.busy && !this.runtimePreparing) throw new AppError("OFFICIAL_BUSY", "官方通道正在处理任务，请稍后准备上传组件");
    await this.prepareRuntime();
    return this.status();
  }
  /** Startup owns one local-only setup attempt, independently of OAuth and
   * business operations. Never acquire a lease, switch context or generate.
   * Status remains responsive during a download; failure needs explicit retry. */
  prepareRuntime(): Promise<void> {
    if (this.runtimePreparing) return this.runtimePreparing;
    this.runtimeSetup = { phase: "checking" };
    this.runtimePreparing = (async () => {
      if (!await this.runtime.available()) await this.runtime.install(progress => { this.runtimeSetup = { ...progress }; });
      this.runtimeSetup = { phase: "ready" };
    })().catch(error => {
      const code = error instanceof AppError ? error.code : "";
      const message = code === "OFFICIAL_RUNTIME_DISK_FULL" ? "磁盘空间不足，请腾出至少 4 GiB 后重试"
        : code === "OFFICIAL_RUNTIME_UNSUPPORTED" ? "当前系统架构暂无匹配的官方上传组件"
        : code === "OFFICIAL_RUNTIME_INSTALL_BUSY" ? "另一项组件安装尚未结束，请稍后重试"
        : code === "OFFICIAL_RUNTIME_INVALID" ? "上传组件未通过完整性或运行校验，原文件已保留；请联系管理员检查组件"
        : "上传组件准备失败，请检查网络后重试；现有授权与数据不受影响";
      this.runtimeSetup = { phase: "failed", message };
      throw new AppError("OFFICIAL_RUNTIME_SETUP_FAILED", message);
    }).finally(() => { this.runtimePreparing = null; });
    return this.runtimePreparing;
  }
  async drain(): Promise<void> { await this.runtimePreparing?.catch(() => undefined); await this.runtime.drain?.(); }
  private async uploadRuntimeAvailable(): Promise<boolean> {
    // A user may submit during first-run setup. Wait for that same bounded
    // attempt, never fail a valid task just because its download is in flight.
    if (this.runtimePreparing) await this.runtimePreparing.catch(() => undefined);
    return this.runtime.available();
  }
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
  /** Explicit native protocol discovery can reveal tools outside the business
   * API catalog. Merely discovering a name/schema never enables its execution. */
  async toolCatalog(): Promise<OfficialMcpToolCatalog> {
    if (this.busy) throw new AppError("OFFICIAL_BUSY", "官方通道正在处理任务，请稍后核对 MCP 工具目录");
    if (!this.oauth.store.read() || this.oauth.connecting) throw new AppError("OFFICIAL_AUTH_REQUIRED", "请先连接官方心影，再查询 MCP 工具元数据");
    const stamp = this.capabilityStamp(this.capabilityOriginal());
    if (!this.transport.listTools) throw new AppError("OFFICIAL_TOOL_DISCOVERY_UNAVAILABLE", "当前连接组件尚无 MCP 工具目录查询入口；不是官方缺少能力，未改走其他身份或网页");
    this.busy = true;
    try {
      const context = await this.capabilityContext(stamp);
      const items = await readOfficialToolCatalog(cursor => cursor === undefined ? this.transport.listTools!() : this.transport.listTools!(cursor), () => this.assertCapabilityScope(stamp));
      this.assertCapabilityScope(stamp);
      return { checkedAt: new Date().toISOString(), projectId: context.project_id, sessionId: context.avp_session_id, items };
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
    this.verifiedUserId = (typeof result.user?.uid === "number" && Number.isSafeInteger(result.user.uid) && result.user.uid > 0
      || typeof result.user?.uid === "string" && /^[1-9]\d{0,19}$/.test(result.user.uid)) ? String(result.user.uid) : "";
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
    this.conversationRegistry()?.remember(current);
  }

  private conversationRegistry(): OfficialConversations | null {
    const credential = this.oauth.store.read();
    return typeof credential?.clientId === "string" && credential.clientId
      ? new OfficialConversations(this.service.database, crypto.createHash("sha256").update(credential.clientId).digest("hex")) : null;
  }

  /** Locally retained, server-verified contexts only. A complete website chat
   * index mapping has not yet been verified; never scrape it here. */
  knownConversations(projectId: string, localProjectId?: string): PlatformConversation[] {
    if (!this.oauth.store.read() || this.oauth.connecting) throw new AppError("OFFICIAL_AUTH_REQUIRED", "请先连接官方心影再读取已核实会话；未改走网页");
    const target = this.catalogTarget(projectId, localProjectId);
    const current = this.read<OfficialContext | null>(CONTEXT_KEY, null);
    const rows: PlatformConversation[] = (this.conversationRegistry()?.list(target.remoteId) ?? []).map(({ context, checkedAt }) => ({
      id: context.avp_session_id, projectId, title: `官方 MCP 对话 · ${context.avp_session_id.slice(0, 8)}`, updatedAt: checkedAt,
      isCurrent: current?.project_id === context.project_id && current.avp_session_id === context.avp_session_id, source: "official-mcp" as const,
    }));
    const bound = this.boundConversation(projectId, localProjectId);
    if (bound && !rows.some(item => item.id === bound.id)) rows.unshift({ ...bound, isCurrent: true });
    return rows;
  }

  /** Website history is a READ source, never an alternate execution context.
   * Verify Pro's own MCP actor only when explicitly preparing a reuse, without
   * selecting the website session or putting website reads on submit's path. */
  async websiteHistoryReuseScope(localProjectId: string | null, websiteUserId: string) {
    if (this.busy) throw new AppError("OFFICIAL_BUSY", "MCP 正在处理任务，请稍后复用；官网历史仍可独立浏览");
    const project = localProjectId ? structuredClone(this.service.getProject(localProjectId)) : null;
    const original = this.capabilityOriginal(), stamp = this.capabilityStamp(original);
    const target = project ? generationTargetIdentity(project.platformUrl) : { projectId: original.project_id, sessionId: original.avp_session_id };
    if (!target || target.projectId !== original.project_id || target.sessionId !== original.avp_session_id) throw new AppError("OFFICIAL_CONTEXT_MISMATCH", "请先绑定这个项目的 MCP 生成会话；浏览官网历史不会自动切换生成目标");
    const assertCurrent = () => {
      this.assertCapabilityScope(stamp);
      if (project && JSON.stringify(this.service.getProject(project.id)) !== JSON.stringify(project)) throw new AppError("WEBSITE_HISTORY_TARGET_CHANGED", "读取期间草稿或生成目标已变化，未覆盖当前内容");
    };
    this.busy = true;
    try {
      await this.capabilityContext(stamp); assertCurrent();
      if (!this.verifiedUserId || this.verifiedUserId !== websiteUserId) throw new AppError("WEBSITE_HISTORY_ACCOUNT_MISMATCH", "官网历史登录账号与 MCP 账号不一致或身份未确认；未复用素材或切换账号");
      const actor = crypto.createHash("sha256").update(this.oauth.store.read()!.clientId).digest("hex");
      return { actor, target, assertCurrent };
    } finally { this.busy = false; }
  }

  private catalogTarget(projectId: string, localProjectId?: string): { remoteId: string; local?: Project } {
    if (typeof projectId !== "string" || !projectId || projectId.length > 512) throw new AppError("OFFICIAL_PROJECT_REQUIRED", "请选择已核实的心影项目");
    const snapshot = this.service.getPlatformCatalog(), catalog = snapshot.projects.find(item => item.id === projectId);
    const locals = localProjectId ? [this.service.getProject(localProjectId)] : this.service.listProjects().filter(item => this.matchesCatalogProject(snapshot, projectId, item));
    if (locals.some(item => !this.matchesCatalogProject(snapshot, projectId, item)) || new Set(locals.map(item => this.remoteId(item))).size > 1) {
      throw new AppError("OFFICIAL_LOCAL_PROJECT_AMBIGUOUS", "本地项目与所选目录不一致，未改动草稿或会话");
    }
    const remoteId = catalog?.remoteId || (catalog && generationRequestIdentity(catalog.homeUrl)?.projectId) || (locals[0] && this.remoteId(locals[0]));
    if (!remoteId || locals.some(item => this.remoteId(item) !== remoteId)) throw new AppError("OFFICIAL_PROJECT_REQUIRED", "未核实所选项目的官方编号，未打开网页或新建会话");
    if (!this.hasUnambiguousCatalogIdentity(snapshot, remoteId)) throw new AppError("OFFICIAL_DIRECTORY_CHANGED", "所选项目的目录别名尚未由官方完整核实，原草稿和会话保留，请先同步目录");
    if (locals.length > 1 && !localProjectId) return { remoteId };
    return { remoteId, local: locals[0] };
  }

  /** Explicit user sync: complete every returned page before one atomic local
   * catalog update. No context switch, browser, or local draft mutation. */
  async syncProjectCatalog(): Promise<PlatformCatalogSnapshot> {
    if (!this.oauth.store.read() || this.oauth.connecting) throw new AppError("OFFICIAL_AUTH_REQUIRED", "请先连接官方心影再同步空间与项目");
    if (this.busy) throw new AppError("OFFICIAL_BUSY", "官方通道正在处理任务，请稍后同步目录");
    this.busy = true;
    const original = this.read<OfficialContext | null>(CONTEXT_KEY, null), stamp = this.capabilityStamp(original), revision = this.directoryRevision;
    const previous = this.service.getPlatformCatalog(), snapshot = JSON.stringify(previous);
    const assertCurrent = () => {
      this.assertCapabilityScope(stamp);
      if (revision !== this.directoryRevision || JSON.stringify(this.service.getPlatformCatalog()) !== snapshot) throw new AppError("OFFICIAL_DIRECTORY_CHANGED", "同步期间连接或本地目录已变化，未保存迟到目录");
    };
    try {
      const items: OfficialMcpProject[] = [], seen = new Set<string>();
      let total: number | undefined, pageSize = 200;
      for (let page = 1; page <= 500; page++) {
        assertCurrent();
        const result = await this.transport.callTool("browse_contexts", { query: "", page, page_size: pageSize });
        assertCurrent();
        const parsed = parseOfficialProjectDirectory(result, page, pageSize);
        if (page > 1 && parsed.pageSize !== pageSize) throw new AppError("OFFICIAL_DIRECTORY_CHANGED", "官方目录在同步期间改变分页大小，请重新同步；原目录和会话绑定保留（DIR_PAGE_SIZE_CHANGED）");
        pageSize = parsed.pageSize;
        if (total !== undefined && total !== parsed.total) throw new AppError("OFFICIAL_DIRECTORY_CHANGED", "官方目录在分页期间发生变化，请重新同步；未保存部分结果");
        total = parsed.total;
        for (const item of parsed.items) {
          if (seen.has(item.contextRef) || items.some(value => value.projectId === item.projectId)) throw new AppError("OFFICIAL_DIRECTORY_INVALID", "官方目录分页存在重复项目，未猜测遗漏或覆盖目录");
          seen.add(item.contextRef); items.push(item);
        }
        if (parsed.hasMore) continue;
        if (items.length !== total) throw new AppError("OFFICIAL_DIRECTORY_INVALID", "官方目录分页数量不完整，未保存部分结果");
        const catalog = officialProjectCatalog(items, previous, this.service.listProjects(), original?.project_id ?? "", new Date().toISOString(), this.directoryAccountScope());
        assertCurrent();
        const saved = this.service.reconcileOfficialCatalog(catalog);
        for (const item of items) this.directoryChoices.set(item.contextRef, { project: item, at: Date.now() });
        while (this.directoryChoices.size > 500) this.directoryChoices.delete(this.directoryChoices.keys().next().value!);
        return saved;
      }
      throw new AppError("OFFICIAL_DIRECTORY_INVALID", "官方目录超过本次同步上限，未保存部分结果，请使用官方项目搜索");
    } finally { this.busy = false; }
  }

  /** An explicit selection of a remembered server-issued session is a resume,
   * not just a read of whichever session is active. Never synthesize a ref or
   * use a workspace-only ref as an arbitrary website-session resolver. */
  private async verifySelectedConversation(remoteId: string, sessionId: string, assertCurrent: () => void): Promise<OfficialContext> {
    const stored = this.read<OfficialContext | null>(CONTEXT_KEY, null);
    const expected = stored?.project_id === remoteId && stored.avp_session_id === sessionId ? stored
      : this.conversationRegistry()?.lookup(remoteId, sessionId);
    if (expected) {
      let selected = expected;
      if (stored?.project_id === remoteId && stored.avp_session_id !== sessionId) {
        assertCurrent();
        // This is the user's exact saved-session selection, not recovery after
        // a rejected read. The official ref is passed unchanged. Omitting
        // new_session is essential: selection must never request rotation.
        const result = await this.transport.callTool("switch_context", { context_ref: expected.context_ref, mode: "capability" });
        assertCurrent();
        const resumed = parseOfficialContextResponse(result);
        if (!resumed || resumed.project_id !== remoteId || resumed.avp_session_id !== sessionId || resumed.mode !== "capability") {
          this.noteContextMismatch(expected, resumed, "restore");
          throw new AppError("OFFICIAL_CONTEXT_MISMATCH", "官方未续接所选的精确项目和会话，远端切换结果待核对；本地原绑定保留，未另建或改投其他会话");
        }
        selected = resumed;
      }
      // Official switch_context documents cross-workspace rotation/archive.
      // Selecting an EXISTING session is not consent to that side effect. For
      // another project (or a missing active binding), only accept an exact
      // read using its previously issued ref; never switch/create to probe it.
      // Use a renewed ref only after the switch response independently names
      // the requested identity, then require a separate exact readback.
      const confirmed = await this.verifyContext(selected); assertCurrent();
      if (!confirmed || confirmed.mode !== "capability") throw new AppError("OFFICIAL_CONTEXT_MISMATCH", "官方未确认所选项目、会话及能力模式，原绑定保留");
      return confirmed;
    }
    // A fresh workspace reference may resolve an existing server-side session
    // not yet remembered by this installation. This is a READ, not a switch:
    // accept it only if the server independently returns the EXACT requested
    // session. Never append a website ID to the workspace ref, adopt its default
    // session, or use switch_context (which may archive/create sessions).
    const directory = parseOfficialProjectDirectory(await this.transport.callTool("browse_contexts", { query: remoteId, page: 1, page_size: 200 }), 1, 200);
    assertCurrent();
    const choices = directory.items.filter(item => item.projectId === remoteId);
    if (directory.hasMore || directory.items.length !== directory.total || choices.length !== 1) throw new AppError("OFFICIAL_CONVERSATION_UNVERIFIED", "官方目录未完整且唯一确认所选项目；原生成目标保留，未新建对话");
    const result = await this.transport.callTool("get_current_context", { context_ref: choices[0].contextRef }); assertCurrent();
    const confirmed = parseOfficialContextResponse(result);
    if (!confirmed || confirmed.project_id !== remoteId || confirmed.avp_session_id !== sessionId || confirmed.mode !== "capability") {
      throw new AppError("OFFICIAL_CONVERSATION_UNVERIFIED", "官方 MCP 未返回所选旧对话的精确绑定，仍可查看历史；原生成目标保留，未另建或改投其他对话");
    }
    return confirmed;
  }

  async resolveConversation(projectId: string, sessionId: string): Promise<string> {
    return (await this.selectLocalConversation(projectId, sessionId, false)).url;
  }

  private historyForTarget(project: Project, context: OfficialContext) {
    if (!project.historySource) return null;
    const actor = crypto.createHash("sha256").update(this.oauth.store.read()!.clientId).digest("hex");
    return new OfficialHistoryBindings(this.service.database).retarget(project.id, project.historySource, actor,
      { remoteProjectId: context.project_id, sessionId: context.avp_session_id });
  }

  private async selectLocalConversation(projectId: string, sessionId: string, updateLocal: boolean): Promise<{ url: string; project?: Project }> {
    if (!this.oauth.store.read() || this.oauth.connecting) throw new AppError("OFFICIAL_AUTH_REQUIRED", "请先连接官方心影再选择会话");
    if (this.busy) throw new AppError("OFFICIAL_BUSY", "官方通道正在处理任务，请稍后选择会话");
    const project = structuredClone(this.service.getProject(projectId)), target = generationRequestIdentity(project.platformUrl);
    if (!target || typeof sessionId !== "string" || !/^[A-Za-z0-9_-]{1,512}$/.test(sessionId)) throw new AppError("OFFICIAL_CONVERSATION_UNVERIFIED", "项目或会话编号无效，未选择其他会话");
    const stored = this.read<OfficialContext | null>(CONTEXT_KEY, null);
    const stamp = this.capabilityStamp(stored);
    const assertCurrent = () => {
      this.assertCapabilityScope(stamp);
      if (JSON.stringify(this.service.getProject(projectId)) !== JSON.stringify(project)) throw new AppError("OFFICIAL_DIRECTORY_CHANGED", "等待期间工作台已变化，未覆盖当前草稿或会话");
    };
    this.busy = true;
    try {
      const confirmed = await this.verifySelectedConversation(target.projectId, sessionId, assertCurrent); assertCurrent();
      const url = new URL(project.platformUrl); url.searchParams.set("sessionId", sessionId);
      return this.service.database.transaction(() => {
        assertCurrent(); this.rememberContext(confirmed);
        return { url: url.toString(), ...(updateLocal ? { project: this.service.updateProject(projectId, {
          platformUrl: url.toString(), historySource: this.historyForTarget(project, confirmed),
        }) } : {}) };
      });
    } finally { this.busy = false; }
  }

  /** A project click selects, it NEVER rotates/creates an MCP session. Reuse
   * only a saved verified context or the server's exact project readback. */
  async selectPlatformProject(projectId: string, localProjectId?: string): Promise<Project> {
    if (!this.oauth.store.read() || this.oauth.connecting) throw new AppError("OFFICIAL_AUTH_REQUIRED", "请先连接官方心影再选择项目");
    if (this.busy) throw new AppError("OFFICIAL_BUSY", "官方通道正在处理任务，请稍后选择项目");
    const catalog = this.service.getPlatformCatalog();
    const entry = catalog.projects.find(item => item.id === projectId && item.available);
    const workspace = catalog.workspaces.find(item => item.id === entry?.workspaceId && item.available);
    if (!entry || !workspace) throw new AppError("OFFICIAL_PROJECT_REQUIRED", "请先同步并选择可用项目");
    const candidates = this.service.listProjects().filter(item => this.matchesCatalogProject(catalog, projectId, item));
    if (!localProjectId && !candidates.length && this.service.listProjects().some(item => this.remoteId(item) === entry.remoteId)) {
      throw new AppError("OFFICIAL_LOCAL_PROJECT_AMBIGUOUS", "已有本地草稿与所选目录的空间或别名尚未核实，请同步目录并明确选择原草稿；未创建或覆盖草稿");
    }
    const current = this.service.currentGenerationProject();
    const preferred = localProjectId ?? candidates.find(item => item.id === current?.id)?.id ?? candidates[0]?.id;
    const target = this.catalogTarget(projectId, preferred), local = target.local;
    const snapshot = JSON.stringify(catalog), localSnapshot = JSON.stringify(local);
    const stored = this.read<OfficialContext | null>(CONTEXT_KEY, null), stamp = this.capabilityStamp(stored);
    const assertCurrent = () => {
      this.assertCapabilityScope(stamp);
      if (JSON.stringify(this.service.getPlatformCatalog()) !== snapshot
        || JSON.stringify(local ? this.service.getProject(local.id) : undefined) !== localSnapshot
        || !local && this.service.listProjects().some(item => this.matchesCatalogProject(catalog, projectId, item))) throw new AppError("OFFICIAL_DIRECTORY_CHANGED", "选择期间项目或草稿已变化，原目标保留，请重新选择");
    };
    this.busy = true;
    try {
      const remembered = this.conversationRegistry()?.list(target.remoteId) ?? [];
      const localSession = local && generationRequestIdentity(local.platformUrl)?.sessionId;
      const known = stored?.project_id === target.remoteId ? stored
        : remembered.find(item => item.context.avp_session_id === localSession)?.context ?? remembered[0]?.context;
      let confirmed: OfficialContext | null = null;
      if (known) confirmed = await this.verifySelectedConversation(target.remoteId, known.avp_session_id, assertCurrent);
      else {
        const page = parseOfficialProjectDirectory(await this.transport.callTool("browse_contexts", { query: target.remoteId, page: 1, page_size: 200 }), 1, 200);
        assertCurrent();
        const matches = page.items.filter(item => item.projectId === target.remoteId);
        if (page.hasMore || page.items.length !== page.total || matches.length !== 1) throw new AppError("OFFICIAL_PROJECT_UNAVAILABLE", "官方未唯一确认此项目，原目标保留");
        const readback = parseOfficialContextResponse(await this.transport.callTool("get_current_context", { context_ref: matches[0].contextRef }));
        assertCurrent();
        if (readback && (readback.project_id !== target.remoteId || readback.mode !== "capability")) throw new AppError("OFFICIAL_CONTEXT_MISMATCH", "官方返回了其他项目或模式，原目标保留");
        confirmed = readback;
      }
      assertCurrent();
      const url = new URL("https://blueaivideo.com/avpAgent"); url.searchParams.set("projectId", target.remoteId);
      if (confirmed) url.searchParams.set("sessionId", confirmed.avp_session_id);
      return this.service.database.transaction(() => {
        assertCurrent();
        if (confirmed) this.rememberContext(confirmed);
        const project = local ? this.service.updateProject(local.id, { platformUrl: url.toString(),
          historySource: confirmed ? this.historyForTarget(local, confirmed) : local.historySource })
          : this.service.bindPlatformProject({ project: entry, workspace, generationUrl: url.toString() });
        this.service.syncPlatformCatalog({ ...catalog, projects: catalog.projects.map(item => ({ ...item, isCurrent: item.id === entry.id })),
          workspaces: catalog.workspaces.map(item => ({ ...item, isCurrent: item.id === workspace.id })), currentProjectId: entry.id, currentWorkspaceId: workspace.id });
        return this.service.selectGenerationProject(project.id);
      });
    } finally { this.busy = false; }
  }

  async openPlatformConversation(projectId: string, sessionId?: string, localProjectId?: string): Promise<Project> {
    const target = this.catalogTarget(projectId, localProjectId);
    if (!target.local && this.service.listProjects().filter(item => this.matchesCatalogProject(this.service.getPlatformCatalog(), projectId, item)).length > 1) {
      throw new AppError("OFFICIAL_LOCAL_PROJECT_AMBIGUOUS", "该项目有多个本地草稿，请先明确选择具体草稿");
    }
    if (sessionId !== undefined) {
      if (typeof sessionId !== "string" || !/^[A-Za-z0-9_-]{1,512}$/.test(sessionId)) throw new AppError("OFFICIAL_CONVERSATION_UNVERIFIED", "会话编号无效，未选择其他会话");
      if (!target.local) return this.bindRememberedConversation(projectId, target.remoteId, sessionId);
      return (await this.selectLocalConversation(target.local.id, sessionId, true)).project!;
    }
    if (target.local) { await this.createConversation(target.local.id); return this.service.getProject(target.local.id); }
    // A directory entry is required for an unbound project. Lookup is exact
    // and read-only; only the explicit new-conversation action may create.
    const catalogSnapshot = JSON.stringify(this.service.getPlatformCatalog());
    const assertUnbound = () => {
      if (JSON.stringify(this.service.getPlatformCatalog()) !== catalogSnapshot || this.service.listProjects().some(item => item.platformProjectId === projectId || this.remoteId(item) === target.remoteId)) {
        throw new AppError("OFFICIAL_DIRECTORY_CHANGED", "等待期间项目目录或本地草稿已变化，未覆盖新绑定；如新建请求已发出，请先核对会话");
      }
    };
    const page = await this.projects(target.remoteId, 1); assertUnbound();
    const matches = page.items.filter(item => item.projectId === target.remoteId);
    if (matches.length !== 1) throw new AppError("OFFICIAL_PROJECT_UNAVAILABLE", "官方目录未唯一确认所选项目，未新建或选择其他项目");
    const catalog = this.service.getPlatformCatalog();
    const entry = catalog.projects.find(item => item.id === projectId)!;
    const workspace = catalog.workspaces.find(item => item.id === entry.workspaceId);
    if (!workspace) throw new AppError("OFFICIAL_PROJECT_REQUIRED", "所选项目缺少已核实空间，未新建");
    await this.bindNewConversation(null, matches[0], false);
    assertUnbound();
    const context = this.capabilityOriginal(), url = new URL("https://blueaivideo.com/avpAgent");
    url.searchParams.set("projectId", context.project_id); url.searchParams.set("sessionId", context.avp_session_id);
    return this.service.bindPlatformProject({ project: entry, workspace, generationUrl: url.toString() });
  }

  /** An exact server-verified session can be selected before this project has
   * a local draft. A website ID alone is never sufficient to commit binding. */
  private async bindRememberedConversation(projectId: string, remoteId: string, sessionId: string): Promise<Project> {
    if (!this.oauth.store.read() || this.oauth.connecting) throw new AppError("OFFICIAL_AUTH_REQUIRED", "请先连接官方心影再选择会话");
    if (this.busy) throw new AppError("OFFICIAL_BUSY", "官方通道正在处理任务，请稍后选择会话");
    const stamp = this.capabilityStamp(this.read<OfficialContext | null>(CONTEXT_KEY, null));
    const catalog = this.service.getPlatformCatalog(), snapshot = JSON.stringify(catalog);
    const entry = catalog.projects.find(item => item.id === projectId && item.remoteId === remoteId);
    const workspace = catalog.workspaces.find(item => item.id === entry?.workspaceId);
    if (!entry?.available || !workspace?.available) throw new AppError("OFFICIAL_PROJECT_REQUIRED", "请先选择有效官网项目及空间");
    const assertCurrent = () => {
      this.assertCapabilityScope(stamp);
      if (JSON.stringify(this.service.getPlatformCatalog()) !== snapshot || this.service.listProjects().some(item => item.platformProjectId === projectId || this.remoteId(item) === remoteId)) {
        throw new AppError("OFFICIAL_DIRECTORY_CHANGED", "核对期间项目目录或草稿绑定已变化，未覆盖新绑定");
      }
    };
    this.busy = true;
    try {
      const confirmed = await this.verifySelectedConversation(remoteId, sessionId, assertCurrent); assertCurrent();
      const url = new URL("https://blueaivideo.com/avpAgent");
      url.searchParams.set("projectId", remoteId); url.searchParams.set("sessionId", sessionId);
      return this.service.database.transaction(() => {
        assertCurrent(); this.rememberContext(confirmed);
        return this.service.bindPlatformProject({ project: entry, workspace, generationUrl: url.toString() });
      });
    } finally { this.busy = false; }
  }

  /** Human OAuth project creation. Display labels never stand in for remote
   * customer IDs; the SA-only creation_type is not silently sent or ignored. */
  async createPlatformProject(input: PlatformProjectCreateInput): Promise<Project> {
    if (!input || typeof input.name !== "string" || !input.name.trim() || input.name.trim().length > 200 || /[\u0000-\u001f\u007f]/.test(input.name)
      || typeof input.workspaceId !== "string" || typeof input.customer !== "string" || input.customer.length > 512 || typeof input.creationType !== "string"
      || input.requestId !== undefined && (typeof input.requestId !== "string" || !/^[a-f0-9-]{36}$/i.test(input.requestId))) throw new AppError("OFFICIAL_PROJECT_INPUT", "项目创建参数无效，未创建项目");
    if (input.creationType.trim()) throw new AppError("OFFICIAL_PROJECT_CREATION_TYPE_UNSUPPORTED", "官方当前仅为服务账号公开 creation_type，个人 OAuth 不接受自定义视频创作类型；未忽略所选类型或改走网页");
    if (!this.oauth.store.read() || this.oauth.connecting) throw new AppError("OFFICIAL_AUTH_REQUIRED", "请先连接官方心影再创建项目");
    if (this.busy) throw new AppError("OFFICIAL_BUSY", "官方通道正在处理任务，请稍后创建项目");
    const catalog = this.service.getPlatformCatalog(), workspace = catalog.workspaces.find(value => value.id === input.workspaceId && value.available);
    const anchors = catalog.projects.filter(value => value.workspaceId === input.workspaceId && value.available && value.remoteId);
    if (!workspace || !anchors.length || !catalog.officialDirectory?.complete) throw new AppError("OFFICIAL_PROJECT_WORKSPACE_UNVERIFIED", "请先通过官方 MCP 同步所选空间的项目目录，再创建项目；空空间的身份映射尚待官方核实");
    const original = this.capabilityOriginal(), stamp = this.capabilityStamp(original), catalogStamp = JSON.stringify(catalog);
    const assertCurrent = () => {
      this.assertCapabilityScope(stamp);
      if (JSON.stringify(this.service.getPlatformCatalog()) !== catalogStamp) throw new AppError("OFFICIAL_DIRECTORY_CHANGED", "创建期间目录已变化，未采用其他空间或自动重建项目");
    };
    const actor = crypto.createHash("sha256").update(this.oauth.store.read()!.clientId).digest("hex");
    const fingerprint = crypto.createHash("sha256").update(JSON.stringify([actor, input.workspaceId, input.name.trim(), input.customer.trim(), ""])).digest("hex");
    const key = `official_project_create_v1:${input.requestId || fingerprint}`;
    const prior = this.creationIntent(key, ["sending", "project-confirmed", "binding", "completed"]);
    if (prior) {
      if (prior.fingerprint !== fingerprint) throw new AppError("OFFICIAL_PROJECT_REQUEST_CONFLICT", "此创建请求编号已用于其他参数，未创建项目");
      if (prior.state === "completed" && typeof prior.localProjectId === "string") return this.service.getProject(prior.localProjectId);
      throw new AppError("OFFICIAL_PROJECT_CREATE_UNKNOWN", "此前创建请求已经发出；请先同步目录核对已创建项目，未重复创建或新建未知会话");
    }
    this.busy = true;
    let createdId = "";
    try {
      const context = await this.capabilityContext(stamp); assertCurrent();
      const anchor = anchors.find(value => value.remoteId === context.project_id) ?? anchors[0];
      const directory = parseOfficialProjectDirectory(await this.transport.callTool("browse_contexts", { query: anchor.remoteId, page: 1, page_size: 200 }), 1, 200);
      assertCurrent();
      const choices = directory.items.filter(value => value.projectId === anchor.remoteId);
      if (choices.length !== 1) throw new AppError("OFFICIAL_PROJECT_WORKSPACE_UNVERIFIED", "官方目录未唯一确认所选空间，未创建项目");
      const choice = choices[0];
      if ((workspace.kind === "team") !== Boolean(choice.teamId)) throw new AppError("OFFICIAL_PROJECT_WORKSPACE_UNVERIFIED", "官方空间类型与本地目录不一致，未创建项目");
      const [listDocument, createDocument] = await Promise.all([this.apiDocs("project_list", context), this.apiDocs("project_create", context)]); assertCurrent();
      if (listDocument.operation !== "query" || createDocument.operation !== "create") throw new AppError("OFFICIAL_PROJECT_CONTRACT", "官方项目查询或创建契约不兼容，未创建项目");
      const lookup = { project_id: anchor.remoteId, ...(choice.teamId ? { team_id: choice.teamId } : {}), group_id: choice.groupId };
      if (validateOfficialRequest(listDocument.request_schema, lookup)) throw new AppError("OFFICIAL_PROJECT_CONTRACT", "官方项目查询参数未通过完整契约校验");
      const metadata = await this.api("project_list", lookup, context, assertCurrent); assertCurrent();
      const template = exactOfficialProjectMetadata(metadata, anchor.remoteId);
      if (template.team_id !== choice.teamId || template.group_id !== choice.groupId) throw new AppError("OFFICIAL_PROJECT_WORKSPACE_UNVERIFIED", "官方项目的团队或组织与所选空间冲突，未创建项目");
      const body = { project_name: input.name.trim(), app_domain: template.app_domain, group_id: choice.groupId,
        ...(choice.teamId ? { team_id: choice.teamId } : {}), ...(input.customer.trim() ? { client_id: officialCustomerId(metadata, choice, input.customer.trim()) } : {}) };
      if (validateOfficialRequest(createDocument.request_schema, body)) throw new AppError("OFFICIAL_PROJECT_CONTRACT", "官方项目创建参数未通过完整契约校验，未创建项目");
      assertCurrent();
      this.write(key, { state: "sending", fingerprint, workspaceId: input.workspaceId });
      const response = await this.api("project_create", body, context, assertCurrent);
      const value = response?.data;
      if (response.code !== 0 || !value || typeof value !== "object" || Array.isArray(value) || typeof value.project_id !== "string" || !/^[A-Za-z0-9_-]{1,512}$/.test(value.project_id)) {
        throw new AppError("OFFICIAL_PROJECT_CREATE_UNKNOWN", "官方创建回执缺少唯一项目编号；可能已经创建，未自动重试或采用相似名称项目");
      }
      createdId = value.project_id;
      this.write(key, { state: "project-confirmed", fingerprint, projectId: createdId, workspaceId: input.workspaceId });
      assertCurrent();
      const exact = await this.api("project_list", { ...lookup, project_id: createdId }, context, assertCurrent); assertCurrent();
      const confirmed = exactOfficialProjectMetadata(exact, createdId);
      if (confirmed.project_name !== body.project_name || confirmed.app_domain !== body.app_domain || confirmed.group_id !== choice.groupId || confirmed.team_id !== choice.teamId
        || body.client_id !== undefined && confirmed.client_id !== body.client_id) throw new AppError("OFFICIAL_PROJECT_CREATE_UNKNOWN", "新项目独立回读与原名称或空间不一致；项目可能已创建，未继续绑定或重建");
      const page = parseOfficialProjectDirectory(await this.transport.callTool("browse_contexts", { query: createdId, page: 1, page_size: 200 }), 1, 200); assertCurrent();
      const selected = page.items.filter(item => item.projectId === createdId && item.teamId === choice.teamId && item.groupId === choice.groupId);
      if (selected.length !== 1) throw new AppError("OFFICIAL_PROJECT_CREATE_UNKNOWN", "项目已创建，但官方目录尚未唯一确认新项目；请稍后同步目录，不要重复创建");
      const projectEntry = { ...anchor, id: createdId, remoteId: createdId, name: body.project_name, shortId: createdId.slice(0, 8), isCurrent: false,
        homeUrl: `https://blueaivideo.com/home?projectId=${encodeURIComponent(createdId)}`, sortOrder: catalog.projects.length, lastSeenAt: new Date().toISOString() };
      this.service.syncPlatformCatalog({ ...catalog, projects: [...catalog.projects, projectEntry], syncedAt: new Date().toISOString() });
      this.directoryChoices.set(selected[0].contextRef, { project: selected[0], at: Date.now() });
      this.write(key, { state: "binding", fingerprint, projectId: createdId, workspaceId: input.workspaceId });
      // Release only our lock so the existing single, verified new-session
      // path can run. No event-loop gap occurs before it takes the lock.
      this.busy = false;
      const platformUrl = await this.bindNewConversation(null, selected[0], false);
      const local = this.service.bindPlatformProject({ project: projectEntry, workspace, generationUrl: platformUrl });
      this.write(key, { state: "completed", fingerprint, projectId: createdId, localProjectId: local.id });
      return this.service.getProject(local.id);
    } catch (error) {
      if (createdId && error instanceof AppError) throw new AppError(error.code, `${error.message}。官方项目编号：${createdId}；创建已获得回执，不会重复创建。`, error.details);
      throw error;
    } finally { this.busy = false; }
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
    if (!this.oauth.store.read() || !entry || Date.now() < entry.at || Date.now() - entry.at > 10 * 60_000) throw new AppError("OFFICIAL_DIRECTORY_EXPIRED", "请先搜索并选择官方项目；目录选择已失效时请刷新");
    return { ...entry.project };
  }

  /** Local authorization boundary only, not an official user ID or credential. */
  directoryAccountScope(): string | undefined {
    const credential = this.oauth.store.read();
    return credential && !this.oauth.connecting ? crypto.createHash("sha256").update(credential.clientId).digest("hex") : undefined;
  }

  /** Main-process-only native consent preparation. Freeze the ORIGINAL actor,
   * binding, exact directory choice and local draft/materials before the modal,
   * not after its async response. Preparing never performs remote IO. */
  prepareConversationCreation(kind: "local" | "directory", selection: string): {
    currentProjectName: string; projectName: string; projectId: string; targetLabel: string; create: () => Promise<OfficialMcpStatus>;
  } {
    if ((kind !== "local" && kind !== "directory") || typeof selection !== "string" || !selection || selection.length > 8192) {
      throw new AppError("OFFICIAL_PROJECT_REQUIRED", "请选择有效的官方项目，未准备新建会话");
    }
    if (this.busy) throw new AppError("OFFICIAL_BUSY", "官方通道正在处理任务，请稍后新建会话");
    const actor = this.oauth.store.read()?.clientId;
    if (!actor || this.oauth.connecting) throw new AppError("OFFICIAL_AUTH_REQUIRED", "请先连接官方心影再新建会话");
    const choice = kind === "directory" ? this.directorySelection(selection) : undefined;
    const local = kind === "local" ? this.service.getProject(selection) : undefined;
    const projectId = choice?.projectId ?? (local && this.remoteId(local));
    if (!projectId) throw new AppError("OFFICIAL_PROJECT_REQUIRED", "未核实所选项目的官方编号，未准备新建会话");
    const localSnapshot = () => {
      const projects = kind === "local" ? [this.service.getProject(selection)]
        : this.service.listProjects().filter(project => this.remoteId(project) === projectId).sort((a, b) => a.id.localeCompare(b.id));
      if (projects.length > 1) throw new AppError("OFFICIAL_LOCAL_PROJECT_AMBIGUOUS", "该官方项目对应多个本地草稿，请选择具体草稿后新建对话");
      return JSON.stringify(projects.map(project => ({ project, references: this.service.listReferences(project.id) })));
    };
    const original = this.read<OfficialContext | null>(CONTEXT_KEY, null), binding = JSON.stringify(original);
    const draft = localSnapshot(), revision = this.recoveryRevision, directoryRevision = this.directoryRevision, preparedAt = Date.now();
    let used = false;
    const changed = () => new AppError("OFFICIAL_CONVERSATION_CONFIRMATION_CHANGED", "原新建会话确认、连接、项目或素材已变化，请重新确认；未新建、上传或生成");
    return { currentProjectName: original?.project_name || original?.project_id || "尚未选择官方工作区",
      projectName: local?.name ?? choice!.projectName, projectId,
      targetLabel: choice ? [choice.groupName, choice.teamName, choice.projectName].filter(Boolean).join(" / ") : local!.name,
      create: async () => {
        if (used) throw changed();
        used = true;
        if (this.busy) throw new AppError("OFFICIAL_BUSY", "官方通道正在处理任务，本次新建确认未继续");
        if (this.oauth.connecting || this.oauth.store.read()?.clientId !== actor || this.recoveryRevision !== revision || this.directoryRevision !== directoryRevision
          || JSON.stringify(this.read(CONTEXT_KEY, null)) !== binding || Date.now() < preparedAt || Date.now() - preparedAt >= 10 * 60_000) throw changed();
        try {
          if (localSnapshot() !== draft || choice && JSON.stringify(this.directorySelection(selection)) !== JSON.stringify(choice)) throw changed();
        } catch { throw changed(); }
        // No await between the final comparison and the existing executor's
        // own snapshot/intent lock. Its unknown-result ledger is not bypassed.
        return kind === "local" ? this.createConversation(selection) : this.createDirectoryConversation(selection);
      } };
  }

  async createDirectoryConversation(contextRef: string): Promise<OfficialMcpStatus> {
    const choice = this.directorySelection(contextRef);
    const matches = this.service.listProjects().filter(project => this.remoteId(project) === choice.projectId);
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
    if (!this.oauth.store.read() || this.oauth.connecting) throw new AppError("OFFICIAL_AUTH_REQUIRED", "请先连接官方心影再新建会话");
    const credential = this.oauth.store.read()!.clientId, revision = this.recoveryRevision, directoryRevision = this.directoryRevision;
    const accountScope = crypto.createHash("sha256").update(credential).digest("hex");
    const catalog = this.service.getPlatformCatalog(), catalogStamp = JSON.stringify(catalog);
    const catalogMatches = !project && choice ? catalog.projects.filter(entry => entry.remoteId === choice.projectId
      || generationRequestIdentity(entry.homeUrl)?.projectId === choice.projectId) : [];
    const catalogGroup = catalogMatches.length ? platformProjectGroups(catalog).find(group => catalogMatches.every(entry => group.projectIds.includes(entry.id))) : undefined;
    if (catalogMatches.length > 1 && !catalogGroup || catalogMatches.some(entry => entry.remoteId && entry.remoteId !== choice!.projectId
      || entry.remoteTeamId && entry.remoteTeamId !== choice!.teamId
      || entry.remoteGroupId && entry.remoteGroupId !== choice!.groupId)) throw new AppError("OFFICIAL_DIRECTORY_CHANGED", "所选项目的目录映射冲突，未新建会话");
    const canonical = catalogGroup ?? catalogMatches[0];
    // Validate provenance before creating anything remotely, not only after
    // the new context returns. A corrupt/foreign draft cannot create a session.
    if (project?.historySource) new OfficialHistoryBindings(this.service.database).assert(project.id, project.historySource,
      crypto.createHash("sha256").update(credential).digest("hex"));
    const projectStamp = project ? JSON.stringify({ project: this.service.getProject(project.id), references: this.service.listReferences(project.id) }) : null;
    const assertCurrent = () => {
      if (!project && JSON.stringify(this.service.getPlatformCatalog()) !== catalogStamp) throw new AppError("OFFICIAL_DIRECTORY_CHANGED", "新建期间目录映射已变化，未覆盖本地绑定；请先核对原请求");
      if (!this.oauth.store.read() || this.oauth.connecting || this.oauth.store.read()!.clientId !== credential || this.recoveryRevision !== revision || this.directoryRevision !== directoryRevision) {
        throw new AppError("OFFICIAL_DIRECTORY_CHANGED", "原官方连接已变化，未采用迟到的新会话或重复创建");
      }
      if (project && projectStamp !== JSON.stringify({ project: this.service.getProject(project.id), references: this.service.listReferences(project.id) })) {
        throw new AppError("OFFICIAL_DIRECTORY_CHANGED", "等待期间草稿或素材已变化，未覆盖当前草稿；如创建已发出，请先核对会话，不要重复新建");
      }
    };
    this.busy = true;
    try {
      const target = new URL(project?.platformUrl ?? "https://blueaivideo.com/avpAgent");
      if (choice) target.searchParams.set("projectId", choice.projectId);
      const remoteId = generationRequestIdentity(target.toString())?.projectId;
      if (!remoteId) throw new AppError("OFFICIAL_PROJECT_REQUIRED", "请先在心影Pro中选择一个唯一有效的官网项目");
      const intentKey = `official_new_conversation_v1:${crypto.createHash("sha256").update(JSON.stringify([credential, remoteId])).digest("hex")}`;
      const intent = this.creationIntent(intentKey, ["sending", "unverified", "confirmed"]);
      if (intent && intent.state !== "confirmed") throw new AppError("OFFICIAL_CONVERSATION_CREATE_UNKNOWN", "原新建会话的回执仍待核对，未再次新建；请先核对官方当前会话并选择已确认的会话");
      // This entry point is reached only after explicit confirmation of a NEW
      // conversation in the selected project. A fresh directory choice does
      // not depend on whether the old, unrelated conversation is still active.
      let current: OfficialContext | null = null;
      if (!choice) {
        try { current = await this.context(); assertCurrent(); }
        catch (error) {
          // Only an explicit null active_context may lead to same-target
          // directory discovery. Auth/permission/protocol failures still stop.
          if (!(error instanceof AppError) || error.code !== "OFFICIAL_CONTEXT_LOST") throw error;
        }
      }
      let contextRef = choice?.contextRef ?? (current?.project_id === remoteId ? current.context_ref : "");
      if (!contextRef) {
        const contexts = await this.transport.callTool("browse_contexts", { query: remoteId, page: 1, page_size: 200 });
        assertCurrent();
        const candidates = [...new Map(collectObjects(contexts, item => typeof item.context_ref === "string" && (item.project_id === remoteId || item.project?.project_id === remoteId || item.project?.id === remoteId)).map(item => [item.context_ref, item])).values()];
        if (candidates.length !== 1) throw new AppError("OFFICIAL_PROJECT_UNAVAILABLE", "官方 MCP 目录无法唯一确认所选项目，未更换到其他项目");
        contextRef = candidates[0].context_ref;
      }
      let switched: JsonObject;
      try {
        assertCurrent();
        this.write(intentKey, { state: "sending", projectId: remoteId, previousSessionId: current?.avp_session_id ?? target.searchParams.get("sessionId") });
        switched = await this.transport.callTool("switch_context", { context_ref: contextRef, mode: "capability", new_session: true });
      } catch (error) {
        // A rejection/interruption is not proof that no remote conversation
        // was created. Keep the original code and redacted evidence; do not
        // auto-repeat, reset OAuth, or change any local binding on this path.
        if (error instanceof AppError) throw new AppError(error.code, `${error.message}。新会话创建和绑定尚未确认，请先核对官网对话，不要连续新建；本地原绑定保留，本次未上传或生成。`, error.details);
        throw error;
      }
      assertCurrent();
      const context = parseOfficialContextResponse(switched);
      if (!context || context.project_id !== remoteId || context.mode !== "capability") throw new AppError("OFFICIAL_CONTEXT_MISMATCH", "官方未确认目标项目和新对话，未修改本地绑定");
      if (context.avp_session_id === (current?.project_id === remoteId ? current.avp_session_id : target.searchParams.get("sessionId"))) {
        throw new AppError("OFFICIAL_CONTEXT_MISMATCH", "官方仍返回原会话编号，未将其冒充新会话或修改本地绑定");
      }
      this.write(intentKey, { state: "unverified", projectId: remoteId, returnedSessionId: context.avp_session_id });
      const confirmed = await this.verifyContext(context);
      assertCurrent();
      if (!confirmed || confirmed.mode !== "capability") throw new AppError("OFFICIAL_CONTEXT_MISMATCH", "官方对话回读不一致，未修改本地绑定");
      // Do not save the switch response before independent readback succeeds.
      // This is explicitly a new conversation; existing remote records are not removed.
      target.searchParams.set("sessionId", context.avp_session_id);
      this.service.database.transaction(() => {
        this.rememberContext(confirmed);
        if (commit && project) this.service.updateProject(project.id, { platformUrl: target.toString(), historySource: this.historyForTarget(project, confirmed) });
        else if (commit && choice) this.service.createProject({ name: choice.projectName, platformUrl: target.toString(),
          platformWorkspaceId: canonical?.workspaceId || establishedOfficialWorkspace(catalog, choice.teamId, choice.groupId, accountScope)
            || choice.teamId || `official-private:${accountScope}:${choice.groupId}`, platformProjectId: canonical?.id || choice.projectId });
        this.write(intentKey, { state: "confirmed", projectId: remoteId, returnedSessionId: confirmed.avp_session_id });
      });
      this.docs.clear(); this.modelCache.clear(); this.contractInspection = undefined;
      this.lastRoute = commit ? "已绑定官方新对话；旧会话记录保留，再次选择时核对官方可用性" : "官方已确认新会话，等待客户端核对本地绑定";
      return target.toString();
    } finally { this.busy = false; }
  }

  private async apiDocs(code: string, context: OfficialContext, refresh = false): Promise<JsonObject> {
    const key = `${context.context_ref}:${code}`;
    const cached = this.docs.get(key);
    if (!refresh && cached && Date.now() >= cached.at && Date.now() - cached.at < 10 * 60_000) return cached.data;
    const result = await retryOfficialRead(() => this.transport.callTool("blue_query_api_docs", { api_code: code, context_ref: context.context_ref }));
    const data = result.data;
    if (data?.api_code !== code || !data.request_schema) throw new AppError("OFFICIAL_DOCS_UNAVAILABLE", "官方未返回可验证的接口契约");
    this.docs.set(key, { at: Date.now(), data });
    while (this.docs.size > 128) this.docs.delete(this.docs.keys().next().value!);
    return data;
  }

  /** Recover only stale/incompatible DECLARATIONS, in the identical scope.
   * Never replay a detail response with contradictory identity, an upload,
   * portrait registration or generation. Callers still reject an incompatible
   * refreshed document before issuing any business write. */
  private async materialDetailDocument(context: OfficialContext, materialId: number | undefined,
    mimeType: string, assertCurrent: () => void): Promise<JsonObject> {
    assertCurrent();
    const document = await this.apiDocs("material_detail", context);
    assertCurrent();
    if (!officialMaterialDetailContractFailure(document, materialId, mimeType)) return document;
    const fresh = await this.apiDocs("material_detail", context, true);
    assertCurrent();
    return fresh;
  }
  /** Read-side contract recovery only. A stale declaration may be refreshed
   * once in the SAME scope; unchanged/unsupported declarations still fail.
   * Never replay an upload, review, CREATE or a wrong-identity response. */
  private async withFreshReadDocument<T>(code: string, context: OfficialContext, assertCurrent: () => void,
    read: <V>(action: () => Promise<V>) => Promise<V>, action: (document: JsonObject) => Promise<T>): Promise<T> {
    const document = await read(() => this.apiDocs(code, context));
    try { return await action(document); }
    catch (error) {
      const reason = error instanceof AppError && error.details && typeof error.details === "object" ? (error.details as JsonObject).reason : undefined;
      const stale = error instanceof AppError && (code === "t2v_session_task_query" ? error.code === "OFFICIAL_SESSION_MATERIAL_CONTRACT"
        : code === "material_list" && (["OFFICIAL_LIBRARY_CONTRACT_CHANGED", "RESULT_HISTORY_CONTRACT"].includes(error.code)
          || error.code === "OFFICIAL_LIBRARY_INVALID" && ["素材接口契约已变化", "分页字段不完整"].includes(reason)));
      if (!stale) throw error;
      assertCurrent();
      const fresh = await read(() => this.apiDocs(code, context, true));
      assertCurrent();
      if (JSON.stringify(document) === JSON.stringify(fresh)) throw error;
      return action(fresh);
    }
  }
  private portraitLibraryScope(projectId: string, sharedSpaceRead = false) {
    if (!this.oauth.store.read() || this.oauth.connecting) throw new AppError("OFFICIAL_AUTH_REQUIRED", "请先连接官方心影，再处理人像库");
    if (this.busy) throw new AppError("OFFICIAL_BUSY", "官方通道正在处理任务，请稍后处理人像库");
    const project = structuredClone(this.service.getProject(projectId)), original = this.capabilityOriginal(), stamp = this.capabilityStamp(original);
    const target = generationRequestIdentity(project.platformUrl);
    const sameProject = target?.projectId === original.project_id;
    const sameTeam = () => {
      const catalog = this.service.getPlatformCatalog();
      const selected = catalog.projects.find(item => item.id === project.platformProjectId && item.remoteId === target?.projectId && item.workspaceId === project.platformWorkspaceId);
      const bound = platformProjectGroups(catalog).filter(item => item.remoteId === original.project_id);
      if (!selected?.remoteTeamId || bound.length !== 1 || bound[0].remoteTeamId !== selected.remoteTeamId) return false;
      const established = establishedOfficialTeamWorkspace(catalog, selected.remoteTeamId, selected.remoteGroupId || bound[0].remoteGroupId || "");
      return platformWorkspaceGroups(catalog).some(workspace => workspace.kind === "team" && workspace.id === established
        && workspace.workspaceIds.includes(selected.workspaceId) && workspace.workspaceIds.includes(bound[0].workspaceId));
    };
    const exactSession = sameProject && target?.sessionId === original.avp_session_id;
    if (!project.platformWorkspaceId || !target || !(sharedSpaceRead ? sameProject || sameTeam() : exactSession)) throw new AppError("OFFICIAL_CONTEXT_MISMATCH",
      sharedSpaceRead ? "此空间尚无已核实的同团队 MCP 授权，请先为该项目选择或新建 MCP 会话；未切换或新建会话" : "所选人像库项目与官方绑定不一致，未切换或通过网页处理");
    const assertCurrent = () => {
      this.assertCapabilityScope(stamp);
      if (sharedSpaceRead && !sameProject && !sameTeam()) throw new AppError("OFFICIAL_PORTRAITS_TARGET_CHANGED", "人像库所属团队目录已变化，未写入迟到人像状态");
      const current = this.service.getProject(projectId);
      if (current.platformUrl !== project.platformUrl || current.platformWorkspaceId !== project.platformWorkspaceId || current.platformProjectId !== project.platformProjectId) throw new AppError("OFFICIAL_PORTRAITS_TARGET_CHANGED", "处理期间项目或会话已变化，未写入迟到人像状态");
    };
    return { project, stamp, assertCurrent };
  }
  async syncPortraits(projectId: string): Promise<PlatformPortrait[]> {
    const { project, stamp, assertCurrent } = this.portraitLibraryScope(projectId, true);
    this.busy = true;
    try {
      const context = await this.capabilityContext(stamp); assertCurrent();
      const document = await this.apiDocs("portrait_list", context); assertCurrent();
      const rows = await readOfficialPortraits({ projectId: context.project_id, document, assertCurrent,
        ownerTypes: ["team", "user"],
        query: body => this.api("portrait_list", body, context, assertCurrent) });
      assertCurrent();
      // The live catalog can omit registered videos. Even a fully paged list
      // is not evidence those exact authorizations have been deleted. Keep
      // old rows; dispatch and explicit deletion independently recheck them.
      return this.service.syncPlatformPortraits(platformPortraitRows(rows, project.platformWorkspaceId), project.platformWorkspaceId, false, { linkLocalByName: false });
    } finally { this.busy = false; }
  }
  async publicPortraitPage(projectId: string, input: PublicPortraitPageInput = {}): Promise<PublicPortraitPage> {
    if (!input || typeof input !== "object" || Array.isArray(input)
      || Object.keys(input).some(key => !["afterPortraitId", "keyword"].includes(key)))
      throw new AppError("OFFICIAL_PORTRAITS_INVALID", "公共人像查询参数无效");
    const { project, stamp, assertCurrent } = this.portraitLibraryScope(projectId, true);
    this.busy = true;
    try {
      const context = await this.capabilityContext(stamp); assertCurrent();
      const document = await this.apiDocs("portrait_list", context); assertCurrent();
      const page = await readOfficialPublicPortraitPage({ projectId: context.project_id, document, assertCurrent, ...input,
        query: body => this.api("portrait_list", body, context, assertCurrent) });
      assertCurrent();
      const rows = platformPortraitRows(page.records, project.platformWorkspaceId);
      const known = this.service.listPlatformPortraits(project.platformWorkspaceId);
      const offset = input.afterPortraitId ? (known.find(row => row.officialPortraitId === input.afterPortraitId && row.ownerType === "public")?.sortOrder ?? -1) + 1 : 0;
      rows.forEach(row => { row.sortOrder += offset; });
      const saved = this.service.syncPlatformPortraits(rows, project.platformWorkspaceId, false, { linkLocalByName: false });
      const ids = new Set(rows.map(row => row.officialPortraitId));
      return { portraits: saved.filter(row => ids.has(row.officialPortraitId)), total: page.total, hasMore: page.moreAfter,
        nextCursor: page.moreAfter ? page.records.at(-1)!.id : null };
    } finally { this.busy = false; }
  }
  /** Explicit user deletion, exact official ID preflight and independent
   * absence readback. A generic success envelope alone never removes a row. */
  async deletePortraits(projectId: string, ids: string[], onProgress?: (progress: PlatformPortraitDeleteProgress) => void): Promise<PlatformPortraitDeleteResult> {
    const { project, stamp, assertCurrent } = this.portraitLibraryScope(projectId);
    const requested = this.service.validatePlatformPortraitDeletion(ids, project.platformWorkspaceId);
    if (requested.some(item => !/^portrait-[\w-]+$/.test(item.officialPortraitId ?? ""))
      || new Set(requested.map(item => item.officialPortraitId)).size !== requested.length) throw new AppError("OFFICIAL_PORTRAIT_ID_REQUIRED", "删除需要唯一的官方 portrait_id，请先同步人像库；未按名称或缩略图删除");
    const result: PlatformPortraitDeleteResult = { requestedIds: requested.map(item => item.id), deletedIds: [], alreadyAbsentIds: [] };
    const progress = (status: PlatformPortraitDeleteProgress["status"], item: PlatformPortrait | null, message: string) => onProgress?.({
      status, requestedIds: result.requestedIds, deletedIds: [...result.deletedIds], currentId: item?.id ?? null,
      currentName: item?.displayName ?? null, current: result.deletedIds.length, total: requested.length, message,
    });
    this.busy = true;
    try {
      const context = await this.capabilityContext(stamp); assertCurrent();
      const document = await this.apiDocs("portrait_list", context); assertCurrent();
      const find = async (item: PlatformPortrait) => {
        const listed = (await readOfficialPortraits({ projectId: context.project_id, document, assertCurrent,
          aroundId: item.officialPortraitId!, query: body => this.api("portrait_list", body, context, assertCurrent) })).find(row => row.id === item.officialPortraitId);
        if (listed) return listed;
        const registered = await this.registeredPortraitRecord(context, item.officialPortraitId!, item.mediaKind, assertCurrent);
        if (registered.record) return registered.record;
        if (registered.known && !registered.absent || !registered.known && item.mediaKind === "video") throw new AppError("OFFICIAL_PORTRAIT_DELETE_UNVERIFIED", "官方列表未包含此视频人像，且原审核尚未确认删除；未隐藏本地记录或虚报删除成功");
        return undefined;
      };
      const actor = crypto.createHash("sha256").update(this.oauth.store.read()!.clientId).digest("hex");
      const intentKey = (item: PlatformPortrait) => `official_portrait_delete_v1:${crypto.createHash("sha256").update(JSON.stringify([actor, context.project_id, item.officialPortraitId])).digest("hex")}`;
      const pending: PlatformPortrait[] = [];
      const markAbsent = (item: PlatformPortrait, already = false) => {
        assertCurrent(); this.service.markPlatformPortraitsDeleted([item.id], project.platformWorkspaceId);
        result.deletedIds.push(item.id); if (already) result.alreadyAbsentIds.push(item.id);
        this.write(intentKey(item), { state: "confirmed", portraitId: item.officialPortraitId });
        progress("deleted", item, `官方已确认人像不存在：${item.displayName}`);
      };
      for (const item of requested) {
        progress("deleting", item, `正在核对官方人像：${item.displayName}`);
        const row = await find(item);
        if (!row) { markAbsent(item, true); continue; }
        if (!row.canDelete || row.owner !== item.ownerType) throw new AppError("OFFICIAL_PORTRAIT_DELETE_FORBIDDEN", "官方人像仍在处理、属于公共库或归属不一致，未发送删除");
        // A previous interrupted deletion must not be repeated under a smaller
        // selection or after restart. Only confirmed absence resolves it.
        if (this.service.database.db.prepare("SELECT 1 FROM settings WHERE key=?").get(intentKey(item))) throw new AppError("OFFICIAL_PORTRAIT_DELETE_UNKNOWN", "此前此人像已发送删除，但官方仍返回该编号；未自动重复删除，请核对原删除请求");
        pending.push(item);
      }
      if (!pending.length) { progress("completed", null, "所选人像已由官方确认不存在，本地过期记录已清理"); return result; }
      const metadataDoc = await this.apiDocs("project_list", context); assertCurrent();
      const metadataBody = { project_id: context.project_id };
      if (validateOfficialRequest(metadataDoc.request_schema, metadataBody)) throw new AppError("OFFICIAL_PORTRAITS_CONTRACT", "官方项目归属查询声明不兼容，未猜测团队");
      const metadata = exactOfficialProjectMetadata(await this.api("project_list", metadataBody, context, assertCurrent), context.project_id); assertCurrent();
      const team = metadata.team_id;
      if (pending.some(item => item.ownerType === "team") && (typeof team !== "string" || !team.trim())) throw new AppError("OFFICIAL_PORTRAIT_TEAM_REQUIRED", "未核实人像所属团队，未发送删除");
      const deleteDoc = await this.apiDocs("portrait_delete", context); assertCurrent();
      // The current API derives team ownership from the authenticated context
      // and forbids team_id. Keep the independent ownership checks above;
      // transmit the verified team only when the original declaration has it.
      const deleteProperties = officialRequestProperties(deleteDoc.request_schema);
      const body = { portrait_ids: pending.map(item => item.officialPortraitId!),
        ...(deleteProperties?.team_id && typeof team === "string" && team ? { team_id: team } : {}) };
      if (deleteDoc.operation !== "delete" || validateOfficialRequest(deleteDoc.request_schema, body)) throw new AppError("OFFICIAL_PORTRAITS_CONTRACT", "官方删除声明不兼容，未猜测参数");
      assertCurrent();
      this.service.database.db.transaction(() => pending.forEach(item => this.write(intentKey(item), { state: "sending", portraitId: item.officialPortraitId })))();
      let confirmedResponse = false;
      try { const reply = await this.api("portrait_delete", body, context, assertCurrent); assertCurrent(); confirmedResponse = reply.code === 0 && reply.status !== "fail"; }
      catch { /* Unknown write: read back, never replay or infer success. */ }
      for (const item of pending) {
        const row = await find(item);
        if (!row) markAbsent(item);
        else if (!result.failed) result.failed = { id: item.id, displayName: item.displayName,
          message: confirmedResponse ? "官方回报成功但仍返回此人像，未删除本地记录；请稍后核对" : "删除回执未确认且官方仍返回此人像，未重复发送或隐藏记录" };
      }
      progress(result.failed ? "failed" : "completed", null, result.failed ? result.failed.message : `官方已核实删除 ${result.deletedIds.length} 项`);
      return result;
    } finally { this.busy = false; }
  }
  /** Explicit official library sync. All pages must succeed before committing;
   * a filtered read is never evidence that old/local records were deleted. */
  async syncResults(projectId: string, source: PlatformResultSource = "personal"): Promise<PlatformResult[]> {
    if (!["personal", "project"].includes(source)) throw new AppError("OFFICIAL_LIBRARY_INPUT", "无效的结果库来源");
    if (!this.oauth.store.read() || this.oauth.connecting) throw new AppError("OFFICIAL_AUTH_REQUIRED", "请先连接官方心影，再同步结果库");
    const project = structuredClone(this.service.getProject(projectId));
    const original = this.capabilityOriginal(), stamp = this.capabilityStamp(original);
    const target = generationTargetIdentity(project.platformUrl);
    if (!target || target.projectId !== original.project_id || target.sessionId !== original.avp_session_id) {
      throw new AppError("OFFICIAL_CONTEXT_MISMATCH", "所选项目或对话与已绑定官方 MCP 不一致；未切换或通过网页同步");
    }
    const assertCurrent = () => {
      this.assertCapabilityScope(stamp);
      const current = this.service.getProject(projectId);
      if (current.platformUrl !== project.platformUrl || current.platformProjectId !== project.platformProjectId
        || current.platformWorkspaceId !== project.platformWorkspaceId) throw new AppError("OFFICIAL_LIBRARY_TARGET_CHANGED", "同步期间所选项目或对话已变化；未写入迟到结果");
    };
    const key = JSON.stringify([stamp, project.id, project.platformUrl, project.platformProjectId, project.platformWorkspaceId, source]);
    const existing = this.pendingResultReads.get(key);
    if (existing) return existing;
    if (this.pendingResultReads.size >= 4) throw new AppError("OFFICIAL_LIBRARY_QUEUE_FULL", "已有结果库同步等待处理，请等待本次完成；原缓存保留");
    const pending = this.readResultsWhenIdle(project, source, stamp, assertCurrent);
    this.pendingResultReads.set(key, pending);
    try { return await pending; }
    finally { if (this.pendingResultReads.get(key) === pending) this.pendingResultReads.delete(key); }
  }
  prepareResultHistoryEdit(resultId: string) { return this.resultHistoryEdits.prepare(resultId); }
  copyResultHistoryEdit(selectionId: string, acceptDefaults?: true) { return this.resultHistoryEdits.copy(selectionId, acceptDefaults); }

  /** An on-demand material read, not a submission dependency or a context
   * switch. Re-prove membership in this project before trusting a detail API
   * whose request has only material_id and no project selector. */
  private async readResultHistoryEvidence(result: PlatformResult): Promise<ResultHistoryEvidence> {
    if (!this.oauth.store.read() || this.oauth.connecting) throw new AppError("OFFICIAL_AUTH_REQUIRED", "请先连接官方心影，再读取原生成信息");
    const material = result.officialMaterial, original = this.capabilityOriginal(), stamp = this.capabilityStamp(original);
    const project = structuredClone(this.service.getProject(result.projectId)), target = generationRequestIdentity(project.platformUrl);
    if (!material || !Number.isSafeInteger(material.materialId) || material.materialId <= 0
      || material.remoteProjectId !== original.project_id || target?.projectId !== material.remoteProjectId)
      throw new AppError("OFFICIAL_CONTEXT_MISMATCH", "请先选择该素材所属项目的 MCP 连接；未切换项目或读取其他项目");
    const assertCurrent = () => {
      this.assertCapabilityScope(stamp);
      const current = this.service.getProject(project.id);
      if (current.platformUrl !== project.platformUrl || current.platformProjectId !== project.platformProjectId || current.platformWorkspaceId !== project.platformWorkspaceId)
        throw new AppError("RESULT_HISTORY_CHANGED", "读取期间项目或绑定已变化，请重新打开；原草稿保留");
    };
    const read = <T>(action: () => Promise<T>) => this.backgroundRead("HISTORY", assertCurrent, action);
    const context = await read(() => this.capabilityContext(stamp));
    const member = await this.withFreshReadDocument("material_list", context, assertCurrent, read,
      document => findOfficialProjectMaterial({ document, projectId: context.project_id, materialId: material.materialId,
        mediaKind: result.mediaKind, assertCurrent,
        query: body => read(() => this.api("material_list", body, context, assertCurrent)) }));
    const detailDoc = await read(() => this.materialDetailDocument(context, material.materialId, `${result.mediaKind}/x-official-material`, assertCurrent));
    const failure = officialMaterialDetailContractFailure(detailDoc, material.materialId, `${result.mediaKind}/x-official-material`);
    if (failure) throw new AppError("RESULT_HISTORY_CONTRACT", failure);
    const detail = await read(() => this.api("material_detail", { material_id: material.materialId }, context, assertCurrent));
    const data = resolveOfficialMaterialDetail(detailDoc, detail, material.materialId, `${result.mediaKind}/x-official-material`);
    if (data.is_ai_generated !== true || member.is_ai_generated === false)
      throw new AppError("RESULT_HISTORY_NOT_GENERATED", "这是上传素材，没有可还原的原生成方案；可将它添加为参考素材创作");
    const actor = crypto.createHash("sha256").update(this.oauth.store.read()!.clientId).digest("hex");
    const p = data.task_create_parmas;
    if (p != null) {
      if (typeof p !== "object" || Array.isArray(p) || p.project_id != null && p.project_id !== context.project_id
        || p.avp_session_id != null && (typeof p.avp_session_id !== "string" || !/^[A-Za-z0-9_-]{1,512}$/.test(p.avp_session_id)))
        throw new AppError("RESULT_HISTORY_INVALID", "原生成参数的项目或会话信息不完整，未猜测原参数");
      const models = !p.model_name && p.model_variant ? await read(() => this.models(context, officialModelCategory(result.mediaKind === "image" ? "image-generation" : "reference-to-video"))) : [];
      const { materials, ...creation } = parseOfficialCreationSnapshot(p, result.mediaKind, models);
      const entry = { ...creation, eventId: "", mediaKind: result.mediaKind, status: "completed" as const, createdAt: result.createdAt,
        previewUrl: result.previewUrl, outputUrl: data.cdn_url,
        source: { remoteProjectId: context.project_id, sessionId: p.avp_session_id ?? "", eventId: "", resultMaterialId: material.materialId, prompt: creation.prompt, materials } };
      assertCurrent(); return { entry, actor, assertCurrent };
    }
    // Paid MCP tasks may have no website AvpEvent. An EXACT original URL and
    // accepted actor-scoped local request can recover them; names, previews,
    // prompts and stripped/synthesized CDN URLs are never matching keys.
    const local = this.service.listJobs(true).filter(job => job.kind === "generation" && Boolean(data.cdn_url) && (job.outputUrl === data.cdn_url
      || Array.isArray(job.parameters.officialOutputs) && job.parameters.officialOutputs.some(output => output?.url === data.cdn_url && output.mediaKind === result.mediaKind)))
      .flatMap(job => {
        const session = officialReceiptContextSession(job.parameters.officialReceipt);
        if (!session) return [];
        const found = localOfficialHistoryEntry(job, { ...context, avp_session_id: session }, actor,
          hash => this.confirmedUploadId(`official_upload:${actor}:${context.project_id}:${hash}`),
          (hash, mime) => (this.service.database.db.prepare("SELECT contains_person FROM media_analysis_cache WHERE sha256=? AND mime_type=?").get(hash, mime) as { contains_person: number } | undefined)?.contains_person === 0);
        return found && found.entry.mediaKind === result.mediaKind ? [found] : [];
      });
    if (local.length !== 1) throw new AppError("RESULT_HISTORY_SNAPSHOT_MISSING", "官方未返回这项素材的原生成参数，本机也没有唯一对应的原任务快照；未用当前工作台参数代替");
    const evidence = local[0]; evidence.entry.source.resultMaterialId = material.materialId;
    assertCurrent(); return { entry: evidence.entry, actor, personFreeIds: evidence.personFreeIds, assertCurrent };
  }
  /** A read may wait briefly behind an upload/review/CREATE, but must never
   * seize its busy flag, rebind a context or keep a stale selection alive.
   * Equivalent clicks share the same read and one atomic cache commit. */
  private async readResultsWhenIdle(project: Project, source: PlatformResultSource, stamp: string, assertCurrent: () => void): Promise<PlatformResult[]> {
      const read = <T>(action: () => Promise<T>) => this.backgroundRead("LIBRARY", assertCurrent, action);
      const context = await read(() => this.capabilityContext(stamp));
      let localOnly = false;
      let expectedSessionMaterials: number | undefined;
      if (this.resultLibraryFeedback?.value.projectId === project.id && this.resultLibraryFeedback.value.source === source) this.resultLibraryFeedback = undefined;
      const remote = await this.withFreshReadDocument("material_list", context, assertCurrent, read, async document => {
        let sessionMaterials;
        if (source === "personal" && inspectOfficialMaterialPageProtocol(document)) {
          try { sessionMaterials = await this.withFreshReadDocument("t2v_session_task_query", context, assertCurrent, read,
            historyDocument => readOfficialSessionMaterialMembership({ document: historyDocument, context, assertCurrent,
              query: body => read(() => this.api("t2v_session_task_query", body, context, assertCurrent)) })); }
          catch (error) {
            const failure = error instanceof AppError ? (error.details as JsonObject | undefined)?.officialFailure : undefined;
            // The gateway can explicitly require CREATE before this deprecated
            // history query. Never perform paid work to unlock a read, and never
            // substitute the whole project for the missing conversation filter.
            if (!(error instanceof AppError) || error.code !== "OFFICIAL_MCP_REJECTED"
              || failure?.stage !== "blue_exec_api" || failure?.reason !== "dependency" || failure?.serverCode !== "API_DEPENDENCY_UNMET") throw error;
            assertCurrent(); localOnly = true; return [];
          }
          expectedSessionMaterials = sessionMaterials.size;
        }
        return readOfficialMaterialLibrary({ project, context, source, document, sessionMaterials,
          previous: this.service.listResults(project.id), assertCurrent,
          query: body => read(() => this.api("material_list", body, context, assertCurrent)) });
      });
      assertCurrent();
      const results = this.service.syncPlatformResults(project.id, remote, source, { authoritative: false, exactOriginalUrls: true });
      const missing = expectedSessionMaterials === undefined ? 0 : Math.max(0, expectedSessionMaterials - remote.length);
      this.resultLibraryFeedback = { stamp, platformUrl: project.platformUrl, platformProjectId: project.platformProjectId,
        platformWorkspaceId: project.platformWorkspaceId, value: { projectId: project.id, source, state: localOnly ? "local-only" : missing ? "partial" : "complete",
          message: localOnly ? "本机已确认结果已刷新；官方当前会话不允许读取远端历史，可在全员项目素材库查看，原缓存保留。"
            : missing ? `已刷新 ${remote.length} 项可读取的对话素材；另有 ${missing} 项未在项目素材库返回，原结果和标记保留。`
            : source === "personal" ? "当前对话生成素材已同步，其他对话的已有结果保留。" : "项目全员图片与视频已同步。" } };
      return results;
  }
  /** Local accepted receipts remain readable when either remote history channel
   * is unavailable. This does not verify a live binding or acquire busy/network
   * ownership; submitting a reused draft still performs the normal preflight. */
  localConversationHistory(projectId: string, sessionId: string): ConversationHistoryPage {
    if (!this.oauth.store.read() || this.oauth.connecting) throw new AppError("OFFICIAL_AUTH_REQUIRED", "请先连接官方心影再读取本地生成记录");
    const project = this.service.getProject(projectId), context = this.capabilityOriginal();
    const target = generationTargetIdentity(project.platformUrl);
    if (!target || target.projectId !== context.project_id || target.sessionId !== sessionId || sessionId !== context.avp_session_id)
      throw new AppError("OFFICIAL_CONTEXT_MISMATCH", "所选项目或对话与官方绑定不一致；未切换会话或读取其他项目");
    const actor = crypto.createHash("sha256").update(this.oauth.store.read()!.clientId).digest("hex");
    const local = this.localHistoryEntries(project, context, actor), registry = new OfficialHistoryBindings(this.service.database);
    this.service.database.db.transaction(() => {
      for (const item of local) if (!item.entry.editUnavailableReason)
        item.entry.source = registry.register(project.id, actor, item.entry.source, item.personFreeIds);
    })();
    return { sessionId, entries: local.map(item => item.entry).sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || "")), hasMore: false, beforeEventId: null };
  }
  private localHistoryEntries(project: Project, context: OfficialContext, actor: string) {
    return this.service.listJobs(true).filter(job => job.kind === "generation" && job.projectId === project.id).flatMap(job => {
      const item = localOfficialHistoryEntry(job, context, actor, hash => this.confirmedUploadId(`official_upload:${actor}:${context.project_id}:${hash}`),
        (hash, mime) => (this.service.database.db.prepare("SELECT contains_person FROM media_analysis_cache WHERE sha256=? AND mime_type=?").get(hash, mime) as { contains_person: number } | undefined)?.contains_person === 0);
      return item ? [item] : [];
    });
  }
  /** Read only the selected official conversation and Pro's own accepted jobs.
   * New MCP tasks need not appear in the website's event stream. */
  async conversationHistory(projectId: string, sessionId: string, beforeEventId?: string): Promise<ConversationHistoryPage> {
    if (!this.oauth.store.read() || this.oauth.connecting) throw new AppError("OFFICIAL_AUTH_REQUIRED", "请先连接官方心影再读取生成记录");
    const project = structuredClone(this.service.getProject(projectId)), original = this.capabilityOriginal(), stamp = this.capabilityStamp(original);
    const target = generationTargetIdentity(project.platformUrl);
    if (!target || target.projectId !== original.project_id || target.sessionId !== sessionId || sessionId !== original.avp_session_id) throw new AppError("OFFICIAL_CONTEXT_MISMATCH", "所选项目或对话与官方绑定不一致；未切换会话或读取其他项目");
    if (beforeEventId !== undefined && (!/^[1-9]\d*$/.test(beforeEventId) || !Number.isSafeInteger(Number(beforeEventId)))) throw new AppError("OFFICIAL_HISTORY_CURSOR", "历史记录游标无效，未查询");
    const assertCurrent = () => {
      this.assertCapabilityScope(stamp);
      const current = this.service.getProject(projectId);
      if (current.platformUrl !== project.platformUrl || current.platformProjectId !== project.platformProjectId || current.platformWorkspaceId !== project.platformWorkspaceId) throw new AppError("OFFICIAL_HISTORY_TARGET_CHANGED", "读取期间所选项目或会话已变化，未采用迟到记录");
    };
    const key = JSON.stringify([stamp, project.id, project.platformUrl, project.platformProjectId, project.platformWorkspaceId, sessionId, beforeEventId ?? null]);
    const existing = this.pendingHistoryReads.get(key);
    if (existing) return existing;
    if (this.pendingHistoryReads.size >= 4) throw new AppError("OFFICIAL_HISTORY_QUEUE_FULL", "已有生成记录查询等待处理，请等待本次完成；不会重复查询或切换会话");
    const pending = this.readConversationHistoryWhenIdle(project, beforeEventId, stamp, assertCurrent);
    this.pendingHistoryReads.set(key, pending);
    try { return await pending; }
    finally { if (this.pendingHistoryReads.get(key) === pending) this.pendingHistoryReads.delete(key); }
  }
  /** Expanding history during upload or library sync is an ordinary read, not
   * a reason to fail, take over the active operation, or change its context.
   * Matching requests share one response; failures are never cached as empty. */
  private async readConversationHistoryWhenIdle(project: Project, beforeEventId: string | undefined, stamp: string,
    assertCurrent: () => void): Promise<ConversationHistoryPage> {
      const read = <T>(action: () => Promise<T>) => this.backgroundRead("HISTORY", assertCurrent, action);
      const context = await read(() => this.capabilityContext(stamp));
      const actor = crypto.createHash("sha256").update(this.oauth.store.read()!.clientId).digest("hex");
      const local = this.localHistoryEntries(project, context, actor);
      const document = await read(() => this.apiDocs("t2v_session_task_query", context));
      const body: JsonObject = { project_id: context.project_id, avp_session_id: context.avp_session_id, ...(beforeEventId ? { event_id: Number(beforeEventId) } : {}) };
      if (validateOfficialRequest(document.request_schema, body)) throw new AppError("OFFICIAL_HISTORY_CONTRACT", "官方记录查询契约已变化，未猜测参数");
      let response = await read(() => this.api("t2v_session_task_query", body, context, assertCurrent));
      let page = parseOfficialHistoryPage(document, response, context, beforeEventId);
      const categories = new Set<string>();
      for (const record of response.data?.grouped_records ?? []) if (record?.task_create_parmas?.model_variant && !record.task_create_parmas.model_name) categories.add(record.txt2img_result ? "image-generation" : "reference-to-video");
      const models: JsonObject[] = [];
      for (const category of categories) { models.push(...await read(() => this.models(context, officialModelCategory(category)))); }
      if (models.length) page = parseOfficialHistoryPage(document, response, context, beforeEventId, models);
      const detailTargets = officialHistoryDetailTargets(response, page).filter(id => !local.some(item => item.entry.officialTaskId === id));
      if (detailTargets.length) {
        const detailDocument = await read(() => this.apiDocs("task_detail", context));
        const issues = new Map<string, string>();
        // Bounded read batches, not one request per card or a new CREATE.
        for (let offset = 0; offset < detailTargets.length; offset += 50) {
          const ids = detailTargets.slice(offset, offset + 50), detailBody = { project_id: context.project_id, task_ids: ids };
          if (detailDocument.operation !== "query" || validateOfficialRequest(detailDocument.request_schema, detailBody))
            throw new AppError("OFFICIAL_HISTORY_DETAIL_CONTRACT", "官方原参数查询契约已变化，未猜测或改走网页");
          const details = await read(() => this.api("task_detail", detailBody, context, assertCurrent));
          const supplemented = supplementOfficialHistoryDetails(detailDocument, response, details, ids, context);
          response = supplemented.response; supplemented.issues.forEach((message, id) => issues.set(id, message));
        }
        page = parseOfficialHistoryPage(document, response, context, beforeEventId, models);
        page.entries.forEach(entry => { if (issues.has(entry.eventId)) entry.editUnavailableReason = issues.get(entry.eventId)!; });
      }
      const localTasks = new Set(local.map(item => item.entry.officialTaskId)), localEvents = new Set(local.map(item => item.entry.eventId).filter(Boolean));
      const entries = page.entries.filter(entry => !localEvents.has(entry.eventId) && (!entry.officialTaskId || !localTasks.has(entry.officialTaskId)));
      const registry = new OfficialHistoryBindings(this.service.database);
      assertCurrent();
      this.service.database.db.transaction(() => {
        entries.forEach(entry => { if (!entry.editUnavailableReason) entry.source = registry.register(project.id, actor, entry.source); });
        if (!beforeEventId) for (const item of local) {
          if (!item.entry.editUnavailableReason) item.entry.source = registry.register(project.id, actor, item.entry.source, item.personFreeIds);
          entries.push(item.entry);
        }
      })();
      return { ...page, entries: entries.sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || "") || Number(b.eventId || 0) - Number(a.eventId || 0)) };
  }
  private async api(code: string, body: JsonObject, context: OfficialContext, beforeDispatch?: () => void): Promise<JsonObject> {
    const document = await this.apiDocs(code, context);
    beforeDispatch?.();
    const dispatch = () => this.transport.callTool("blue_exec_api", { api_code: code, body, context_ref: context.context_ref });
    return document.operation === "query" ? retryOfficialRead(dispatch, beforeDispatch) : dispatch();
  }

  private async models(context: OfficialContext, category: string, refresh = false, includeIncomplete = false): Promise<JsonObject[]> {
    const stamp = this.capabilityStamp(context), cacheKey = JSON.stringify([stamp, category]);
    const doc = await this.apiDocs("model_list", context, refresh);
    this.assertCapabilityScope(stamp);
    const body = { select_tag_list: [category] };
    if (doc.operation !== "query" || !doc.request_schema.properties?.select_tag_list || validateOfficialRequest(doc.request_schema, body)) throw new AppError("OFFICIAL_MODELS_UNAVAILABLE", "官方模型目录查询契约不兼容；未执行非查询或猜测必填参数");
    const cached = this.modelCache.get(cacheKey);
    if (!refresh && cached && Date.now() >= cached.at && Date.now() - cached.at < 10 * 60_000) return cached.models;
    const result = await this.api("model_list", body, context, () => this.assertCapabilityScope(stamp));
    this.assertCapabilityScope(stamp);
    const records = collectObjects(result.data, item => typeof item.model_name === "string" && Boolean(item.model_name.trim()));
    const models = records.filter(item => item.model_variant && item.agent_schema);
    this.modelCache.set(cacheKey, { at: Date.now(), models });
    while (this.modelCache.size > 32) this.modelCache.delete(this.modelCache.keys().next().value!);
    return includeIncomplete ? records : models;
  }

  /** Standalone image/video authorization uses official registration, never
   * a browser form. Every job owns its immutable bytes and creation intent. */
  async submitPortraitReview(job: Job): Promise<AdapterOutcome> {
    if (job.parameters.officialPortraitReceipt) return (await this.inspectPortraitReviews([job])).get(job.id)!;
    if (job.parameters.officialPortraitAttempt) throw new AppError("OFFICIAL_PORTRAIT_SUBMISSION_UNKNOWN", "此前人像注册已发送但回执未完整确认；原意图保留，未重复上传或注册");
    if (job.parameters.officialUploadPending) throw new AppError("OFFICIAL_UPLOAD_UNKNOWN", "此前人像上传回执待核验，未重复上传或注册");
    if (job.kind !== "portrait-review" || !job.projectId || job.references.length !== 1
      || !["image", "video"].includes(job.references[0].mimeType.split("/")[0])) throw new AppError("OFFICIAL_PORTRAIT_SNAPSHOT_REQUIRED", "旧人像审核任务没有独立的完整素材快照；原记录保留，未操作网页或猜测原素材");
    if (!this.oauth.store.read() || this.oauth.connecting || !this.read(ENABLED_KEY, true)) throw new AppError("OFFICIAL_AUTH_REQUIRED", "请先恢复官方 MCP 连接，再提交人像审核");
    if (this.busy) throw new AppError("OFFICIAL_BUSY", "官方通道正在处理其他操作，人像审核尚未提交");
    this.busy = true;
    const timing = officialPhaseTimer(value => this.service.addJobEvent(job.id, "info", "OFFICIAL_PHASE_TIMING", "官方独立审核客户端分段耗时（不代表审核已完成）", { ...value }));
    timing.start("portrait-preflight");
    try {
      const original = this.capabilityOriginal(), stamp = this.capabilityStamp(original), target = generationTargetIdentity(job.parameters.platformUrl);
      if (!target || target.projectId !== original.project_id || target.sessionId !== original.avp_session_id) throw new AppError("OFFICIAL_CONTEXT_MISMATCH", "审核快照与原官方项目或会话不一致，未切换目标或上传");
      let assertReapplication: (() => void) | undefined, assertOwnership: (() => void) | undefined;
      const assertCurrent = () => { this.requireSubmitting(job.id); this.assertCapabilityScope(stamp); assertReapplication?.(); assertOwnership?.(); };
      const reference = job.references[0];
      // Both the portrait-library and AI-director entry points reach this same
      // preflight. Invalid videos stop BEFORE discovery, lease or upload.
      const video = await preparePortraitVideo(reference, assertCurrent); assertCurrent();
      const context = await this.capabilityContext(stamp); assertCurrent();
      const actor = crypto.createHash("sha256").update(this.oauth.store.read()!.clientId).digest("hex");
      const reapplication = JSON.stringify(job.parameters.officialPortraitReapplication);
      const reuseOnlyMaterialId = this.service.assertPortraitReapplication(job, actor, context.project_id, context.avp_session_id);
      assertReapplication = () => {
        const current = this.service.getJob(job.id);
        if (JSON.stringify(current.parameters.officialPortraitReapplication) !== reapplication) throw new AppError("PORTRAIT_REAPPLICATION_INVALID", "本次重新申请记录已变化，未继续提交");
        this.service.assertPortraitReapplication(current, actor, context.project_id, context.avp_session_id);
      };
      const createDoc = await this.apiDocs("portrait_create", context), queryDoc = await this.apiDocs("portrait_query", context); assertCurrent();
      if (createDoc.operation !== "create" || !createDoc.response_schema || !officialRequestProperties(createDoc.request_schema)?.owner_type || queryDoc.operation !== "query"
        || validateOfficialRequest(queryDoc.request_schema, { task_ids: [1] })) throw new AppError("OFFICIAL_PORTRAIT_CONTRACT", "官方审核声明无法安全解析，未上传或注册");
      const projectDoc = await this.apiDocs("project_list", context); assertCurrent();
      const projectBody = { project_id: context.project_id };
      if (projectDoc.operation !== "query" || validateOfficialRequest(projectDoc.request_schema, projectBody)) throw new AppError("OFFICIAL_PORTRAIT_CONTRACT", "官方项目归属声明不兼容，未猜测团队");
      const projectResult = await this.api("project_list", projectBody, context, assertCurrent); assertCurrent();
      const selection = { platformWorkspaceId: String(job.parameters.platformWorkspaceId || ""), platformProjectId: String(job.parameters.platformProjectId || "") };
      let resolveOwner = () => exactOfficialPortraitOwner(projectResult, context.project_id, {
        project: selection, catalog: this.service.getPlatformCatalog(), accountScope: actor });
      let owner: OfficialPortraitRegistrationOwner;
      try {
        try { owner = resolveOwner(); }
        catch (error) {
          // The deprecated project_list has been observed returning only team
          // projects even for an exact personal project_id. A missing row is
          // not proof of absence. Use the native, fresh exact-ID directory;
          // never infer ownership from cache or ignore a conflicting row.
          if (!(error instanceof AppError) || error.code !== "OFFICIAL_PROJECT_METADATA_INVALID"
            || (error.details as JsonObject | undefined)?.reason !== "PROJECT_MISSING") throw error;
          const pages: Array<{ result: unknown; page: number; requestedPageSize: number }> = [];
          let requestedPageSize = 200, complete = false;
          for (let page = 1; page <= 500; page++) {
            assertCurrent();
            const result = await this.transport.callTool("browse_contexts", { query: context.project_id, page, page_size: requestedPageSize });
            assertCurrent();
            const parsed = parseOfficialProjectDirectory(result, page, requestedPageSize);
            pages.push({ result, page, requestedPageSize }); requestedPageSize = parsed.pageSize;
            if (!parsed.hasMore) { complete = true; break; }
          }
          if (!complete) throw new AppError("OFFICIAL_PROJECT_METADATA_INVALID", "官方项目归属搜索超过本次完整核验上限", { stage: "project-ownership", reason: "DIRECTORY_LIMIT" });
          resolveOwner = () => exactOfficialPortraitDirectoryOwner(pages, context.project_id, {
            project: selection, catalog: this.service.getPlatformCatalog(), accountScope: actor });
          owner = resolveOwner();
        }
      }
      catch (error) {
        if (!(error instanceof AppError) || !["OFFICIAL_PROJECT_METADATA_INVALID", "OFFICIAL_DIRECTORY_INVALID", "OFFICIAL_DIRECTORY_CHANGED"].includes(error.code)) throw error;
        throw new AppError("OFFICIAL_PORTRAIT_PROJECT_UNVERIFIED", `送审前检查未完成：${error.message}；尚未上传或提交审核，请刷新项目资料后重试`, error.details);
      }
      const frozenOwner = JSON.stringify(owner);
      assertOwnership = () => {
        try { if (JSON.stringify(resolveOwner()) === frozenOwner) return; } catch { /* A changed proof cannot license further writes. */ }
        throw new AppError("OFFICIAL_CONTEXT_MISMATCH", "送审项目的个人或团队归属已变化，已停止后续上传或注册；原任务与已产生的回执保留");
      };
      assertCurrent();
      const body = officialPortraitRegistration(job, 1, owner); body.project_id = context.project_id;
      applyPortraitVideoRange(createDoc, body, video);
      if (validateOfficialRequest(createDoc.request_schema, body)) throw new AppError("OFFICIAL_PORTRAIT_CONTRACT", "官方注册声明与审核设置不兼容，未上传或猜测参数");
      const detailDoc = await this.materialDetailDocument(context, undefined, reference.mimeType, assertCurrent); assertCurrent();
      if (officialMaterialDetailContractFailure(detailDoc, undefined, reference.mimeType)) throw new AppError("OFFICIAL_MATERIAL_DETAIL_INVALID", "官方素材详情声明不兼容，未上传审核素材");
      const prepared = await this.preparePortraitUpload(job, reference, assertCurrent), uploadReference = prepared.upload;
      const cacheKey = `official_upload:${actor}:${context.project_id}:${uploadReference.sha256}`;
      let materialId = this.confirmedUploadId(cacheKey);
      if (reuseOnlyMaterialId !== undefined && materialId !== reuseOnlyMaterialId) throw new AppError("PORTRAIT_REAPPLICATION_INVALID", "已确认原视频编号无法复用，未重新上传或注册");
      if (materialId === null && !await this.uploadRuntimeAvailable()) throw new AppError("OFFICIAL_RUNTIME_REQUIRED", "官方上传组件尚未就绪，请在设置中重试准备组件");
      assertCurrent(); await assertPreparedPortraitUpload(reference, prepared); assertCurrent();
      this.patch(job.id, { executionEngine: "official-mcp" });
      timing.start("portrait-materials");
      if (materialId === null) {
        await this.apiDocs("material_upload_proxy", context); assertCurrent();
        const lease = await this.transport.callTool("create_runtime_lease", { context_ref: context.context_ref }); assertCurrent();
        await assertPreparedPortraitUpload(reference, prepared); assertCurrent();
        this.patch(job.id, { officialUploadPending: { sha256: uploadReference.sha256, projectId: context.project_id } }, { progressLabel: "官方审核：正在上传独立素材快照" });
        materialId = await this.runtime.upload(uploadReference.filePath, lease);
        this.patch(job.id, { officialUploadPending: { sha256: uploadReference.sha256, projectId: context.project_id, returnedMaterialId: materialId } });
        await assertPreparedPortraitUpload(reference, prepared); assertCurrent();
        this.confirmUpload(job.id, uploadReference, context, materialId, assertCurrent);
      }
      const detail = await this.api("material_detail", { material_id: materialId }, context, assertCurrent); assertCurrent();
      resolveOfficialUploadedMaterial(detailDoc, detail, materialId, reference.mimeType);
      await assertPreparedPortraitUpload(reference, prepared); assertCurrent();
      body.items[0].material_id = materialId;
      const finalDoc = await this.apiDocs("portrait_create", context); assertCurrent();
      applyPortraitVideoRange(finalDoc, body, video);
      if (finalDoc.operation !== "create" || !finalDoc.response_schema || !officialRequestProperties(finalDoc.request_schema)?.owner_type
        || validateOfficialRequest(finalDoc.request_schema, body)) throw new AppError("OFFICIAL_PORTRAIT_CONTRACT", "官方注册参数核验失败，已确认素材编号保留，未发送注册");
      const attempt = { state: "sending", actor, context, materialId, kind: reference.mimeType.split("/")[0], body,
        sha256: reference.sha256, sentAt: new Date().toISOString() };
      timing.start("portrait-register");
      this.patch(job.id, { officialPortraitAttempt: attempt }, { platformTaskId: `official-portrait-pending:${job.id}`, progressLabel: "官方审核：已发送注册，正在等待正式审核编号" });
      const response = await this.dispatchJobCreate(job.id, "portrait_create", body, context, "officialPortraitAttempt", attempt); assertCurrent();
      // Keep only non-secret identity evidence even when later validation fails.
      const returned = { code: response.code, status: response.status, data: { project_id: response.data?.project_id,
        items: Array.isArray(response.data?.items) ? response.data.items.map((item: JsonObject) => ({ portrait_id: item?.portrait_id, base_task_id: item?.base_task_id, liveness_status: item?.liveness_status, application_scope: item?.application_scope })) : null } };
      this.patch(job.id, { officialPortraitAttempt: { ...attempt, returned } });
      const items = parseOfficialPortraitCreate(finalDoc, response, body); assertCurrent();
      this.patch(job.id, { officialPortraitReceipt: { actor, context, materialId, kind: attempt.kind, items, sha256: reference.sha256,
        ownerType: owner.ownerType, ...(owner.ownerType === "team" ? { teamId: owner.teamId } : {}) },
        officialPortraitAttempt: { ...attempt, returned, state: "accepted" } });
      timing.finish();
      return { status: "running", platformTaskId: `official-portrait:${items.map(item => item.taskId).join(",")}`,
        progressLabel: "官方已接收，正在审核虚拟人像", message: "官方 MCP 已返回独立审核编号；审核通过后自动关联，不需网页表单" };
    } finally { try { timing.finish("interrupted"); } finally { this.busy = false; } }
  }

  /** Bounded read-only worker tick. It never resumes a write or adopts a name
   * match, old browser task or another actor's authorization. */
  async inspectPortraitReviews(jobs: Job[]): Promise<Map<string, AdapterOutcome>> {
    if (this.busy) throw new AppError("OFFICIAL_BUSY", "官方通道忙，稍后继续读取原审核编号");
    if (!jobs.length || jobs.length > 50) throw new AppError("OFFICIAL_PORTRAIT_QUERY_INVALID", "本次审核查询数量无效");
    if (!this.oauth.store.read() || this.oauth.connecting || !this.read(ENABLED_KEY, true)) throw new AppError("OFFICIAL_AUTH_REQUIRED", "请恢复原官方 MCP 连接，再查询已有审核编号");
    this.busy = true;
    try {
      const actor = crypto.createHash("sha256").update(this.oauth.store.read()!.clientId).digest("hex"), original = this.capabilityOriginal(), stamp = this.capabilityStamp(original);
      const context = await this.capabilityContext(stamp), document = await this.apiDocs("portrait_query", context), outcomes = new Map<string, AdapterOutcome>();
      if (document.operation !== "query") throw new AppError("OFFICIAL_PORTRAIT_CONTRACT", "官方审核查询声明变化，未猜测接口");
      for (const originalJob of jobs) {
        const job = this.service.getJob(originalJob.id), receipt = job.parameters.officialPortraitReceipt as JsonObject | undefined;
        if (job.kind !== "portrait-review" || !receipt || receipt.actor !== actor || job.parameters.executionEngine !== "official-mcp"
          || this.capabilityStamp(receipt.context) !== this.capabilityStamp(context) || !Array.isArray(receipt.items) || !receipt.items.length || receipt.items.length > 2
          || !Number.isSafeInteger(receipt.materialId) || receipt.materialId <= 0
          || !receipt.context || !["capability"].includes(receipt.context.mode) || !job.parameters.portraitReviewSnapshot
          || job.references.length !== 1 || !/^[a-f0-9]{64}$/.test(receipt.sha256) || receipt.sha256 !== job.references[0].sha256
          || receipt.kind !== job.references[0].mimeType.split("/")[0]) throw new AppError("OFFICIAL_PORTRAIT_CONTEXT_INVALID", "原审核身份、会话或素材快照不一致；未通过网页查询或重新注册");
        const items = receipt.items as OfficialPortraitReviewItem[];
        if (items.some(item => !Number.isSafeInteger(item.taskId) || item.taskId <= 0 || !/^portrait-[\w-]+$/.test(item.portraitId)
          || !["seedance", "seedance_overseas"].includes(item.scope)) || new Set(items.map(item => item.taskId)).size !== items.length
          || new Set(items.map(item => item.portraitId)).size !== items.length || new Set(items.map(item => item.scope)).size !== items.length) throw new AppError("OFFICIAL_PORTRAIT_RECEIPT_INVALID", "原审核编号损坏，未猜测或重新注册");
        if (Object.hasOwn(receipt, "ownerType")) {
          // New receipts bind both sides of the accepted registration. Freeze
          // only after checking their initial agreement, not an already mixed
          // actor/material/project pair. Legacy team queries remain unchanged.
          const attempt = job.parameters.officialPortraitAttempt as JsonObject | undefined;
          const target = generationTargetIdentity(job.parameters.platformUrl);
          if (!attempt || typeof attempt !== "object" || Array.isArray(attempt) || attempt.state !== "accepted"
            || attempt.actor !== receipt.actor || attempt.materialId !== receipt.materialId || attempt.sha256 !== receipt.sha256 || attempt.kind !== receipt.kind
            || this.capabilityStamp(attempt.context) !== this.capabilityStamp(receipt.context)
            || !target || target.projectId !== receipt.context.project_id || target.sessionId !== receipt.context.avp_session_id
            || attempt.body?.project_id !== receipt.context.project_id || attempt.body?.agreement_confirmed !== true
            || !Array.isArray(attempt.body?.items) || attempt.body.items.length !== 1 || attempt.body.items[0]?.material_id !== receipt.materialId) {
            throw new AppError("OFFICIAL_PORTRAIT_RECEIPT_INVALID", "原审核回执与已接受的注册意图不一致；未采用审核结果或重新注册");
          }
        }
        const expectedOwner = officialPortraitReviewOwner(job);
        const frozen = JSON.stringify([job.parameters.officialPortraitReceipt, job.parameters.officialPortraitAttempt]);
        const assertCurrent = () => {
          this.assertCapabilityScope(stamp); const current = this.service.getJob(job.id);
          if (!["submitting", "running"].includes(current.status)
            || JSON.stringify([current.parameters.officialPortraitReceipt, current.parameters.officialPortraitAttempt]) !== frozen) throw new AppError("OFFICIAL_JOB_CANCELLED", "原审核任务已停止或变化，未关联迟到结果");
        };
        const body = { task_ids: items.map(item => item.taskId) };
        if (validateOfficialRequest(document.request_schema, body)) throw new AppError("OFFICIAL_PORTRAIT_CONTRACT", "官方审核查询参数不兼容，未猜测字段");
        assertCurrent(); const response = await this.api("portrait_query", body, context, assertCurrent); assertCurrent();
        const result = parseOfficialPortraitQuery(response, items, receipt.materialId, receipt.kind, expectedOwner);
        const taskId = `official-portrait:${items.map(item => item.taskId).join(",")}`;
        if (result.state === "failed") outcomes.set(job.id, { status: "failed", code: "OFFICIAL_PORTRAIT_REVIEW_REJECTED", platformTaskId: taskId, message: `${result.failureReason ?? "官方人像审核未通过"}；原审核编号保留，未重新注册或跳过审核` });
        else if (result.state === "running") outcomes.set(job.id, { status: "running", platformTaskId: taskId, message: "官方人像仍在审核；仅查询原编号，未重复注册" });
        else {
          const rows = platformPortraitRows(result.records, String(job.parameters.platformWorkspaceId || context.project_id));
          assertCurrent(); this.service.syncPlatformPortraits(rows, rows[0].workspaceId, false, { linkLocalByName: false });
          const snapshot = job.parameters.portraitReviewSnapshot as JsonObject;
          const desired = snapshot.applicationScope === "overseas" || job.parameters.modelName === "Seedance 2.5 全能参考(海外版)" ? "seedance_overseas" : "seedance";
          const selected = result.records.findIndex(row => row.applicationScope === desired);
          outcomes.set(job.id, { status: "completed", platformTaskId: taskId, platformPortrait: rows[selected >= 0 ? selected : 0],
            message: "官方人像审核已通过，素材编号及应用范围已核实并自动关联" });
        }
      }
      return outcomes;
    } finally { this.busy = false; }
  }

  private patch(jobId: string, parameters: JsonObject, patch: Partial<Job> = {}): Job {
    return this.service.recordJobExecutionState(jobId, parameters, patch);
  }
  /** The durable intent must precede the possible network write. Only the
   * transport's process-local proof can distinguish token/initialization failure
   * from a possibly delivered write. Never clear a checkpoint from an HTTP
   * status, upstream claim, serialized flag, cancellation or response timeout. */
  private async dispatchJobCreate(jobId: string, apiCode: "portrait_create" | "t2v_session_task_create" | "generation_submit", body: JsonObject,
    context: OfficialContext, field: "officialPortraitAttempt" | "officialAttempt", attempt: JsonObject): Promise<JsonObject> {
    try { return await this.transport.callTool("blue_exec_api", { api_code: apiCode, body, context_ref: context.context_ref }); }
    catch (error) {
      if (officialToolWasNotDispatched(error)) this.service.database.transaction(() => {
        const current = this.service.getJob(jobId);
        const pendingId = `${field === "officialAttempt" ? "official-pending" : "official-portrait-pending"}:${jobId}`;
        if (current.status !== "submitting" || current.platformTaskId !== pendingId
          || current.parameters.officialReceipt || current.parameters.officialPortraitReceipt
          || JSON.stringify(current.parameters[field]) !== JSON.stringify(attempt)) return;
        this.patch(jobId, { [field]: null }, { platformTaskId: null,
          progressLabel: "官方业务请求尚未发出；原任务和已确认素材保留，未自动重试" });
        this.service.addJobEvent(jobId, "warning", "OFFICIAL_CREATE_NOT_DISPATCHED", "官方传输确认本次业务请求尚未发出；保留原任务及已确认上传，处理连接后可显式恢复原任务", { apiCode });
      });
      throw error;
    }
  }
  private decline(job: Job, reason: string): never {
    this.lastRoute = reason;
    this.service.addJobEvent(job.id, "warning", "OFFICIAL_PREFLIGHT_BLOCKED", reason);
    const code = job.parameters.mode === "image-generation" ? "OFFICIAL_IMAGE_ROUTE_UNAVAILABLE" : "OFFICIAL_ROUTE_UNAVAILABLE";
    throw new AppError(code, `${reason}；仅允许官方 MCP 通道，未改走网页、上传或提交生成`);
  }

  /** Fresh exact registration query, anchored in an immutable local receipt.
   * No name lookup, task-ID guessing, cache-only approval or new registration. */
  private async registeredPortraitRecord(context: OfficialContext, id: string, kind: string, assertCurrent: () => void): Promise<{ known: boolean; absent: boolean; record?: OfficialPortraitRecord }> {
    const actor = crypto.createHash("sha256").update(this.oauth.store.read()!.clientId).digest("hex");
    const candidates = this.service.listJobs().filter(job => {
      const receipt = job.parameters.officialPortraitReceipt as JsonObject | undefined, attempt = job.parameters.officialPortraitAttempt as JsonObject | undefined;
      return job.kind === "portrait-review" && job.status === "completed" && job.parameters.executionEngine === "official-mcp"
        && receipt?.actor === actor && receipt.context?.project_id === context.project_id && receipt.context.mode === "capability" && receipt.kind === kind
        && /^[a-f0-9]{64}$/.test(receipt.sha256) && job.references.length === 1 && job.references[0].sha256 === receipt.sha256
        && job.references[0].mimeType.split("/")[0] === receipt.kind && attempt?.state === "accepted" && attempt.actor === actor
        && attempt.materialId === receipt.materialId && attempt.sha256 === receipt.sha256 && attempt.kind === receipt.kind
        && attempt.body?.project_id === context.project_id && attempt.body?.agreement_confirmed === true
        && attempt.body?.items?.length === 1 && attempt.body.items[0].material_id === receipt.materialId
        && Array.isArray(receipt.items) && receipt.items.some((entry: JsonObject) => entry.portraitId === id);
    });
    if (candidates.length > 1) throw new AppError("OFFICIAL_PORTRAIT_BINDING_INVALID", "同一人像对应多个本地审核来源，未任意选择或重新授权");
    if (!candidates.length) return { known: false, absent: false };
    const job = candidates[0], receipt = job.parameters.officialPortraitReceipt as JsonObject, expectedOwner = officialPortraitReviewOwner(job);
    const fingerprint = JSON.stringify([job.parameters.officialPortraitReceipt, job.parameters.officialPortraitAttempt]);
    const guard = () => { assertCurrent(); const current = this.service.getJob(job.id);
      if (current.status !== "completed" || fingerprint !== JSON.stringify([current.parameters.officialPortraitReceipt, current.parameters.officialPortraitAttempt])) throw new AppError("OFFICIAL_PORTRAIT_BINDING_CHANGED", "查询期间原审核来源已变化，未采用迟到授权"); };
    const queryDoc = await this.apiDocs("portrait_query", context); guard();
    const body = { task_ids: receipt.items.map((entry: OfficialPortraitReviewItem) => entry.taskId) };
    if (queryDoc.operation !== "query" || validateOfficialRequest(queryDoc.request_schema, body)) throw new AppError("OFFICIAL_PORTRAIT_CONTRACT", "官方审核查询声明不兼容，未猜测接口或重复授权");
    const response = await this.api("portrait_query", body, context, guard); guard();
    const query = parseOfficialPortraitQuery(response, receipt.items, receipt.materialId, receipt.kind, expectedOwner);
    return { known: true, absent: query.absentIds.includes(id), record: query.records.find(row => row.id === id) };
  }

  /** A cached selection or successful old generation is not continuing consent.
   * Re-read exact IDs in the current project; never substitute a same-name row.
   * Scope mappings are limited to the variants actually verified in this client. */
  private async verifyGenerationPortraits(context: OfficialContext, modelVariant: string, materials: OfficialMaterial[], assertCurrent: () => void): Promise<Map<string, JsonObject>> {
    const selected = materials.filter(item => item.value?.portrait_id);
    const values = new Map<string, JsonObject>();
    if (!selected.length) return values;
    const scope = officialSeedancePortraitScope(modelVariant);
    const dedicatedImageAsset = officialDedicatedPortraitImageVariant(modelVariant);
    if (!scope && !dedicatedImageAsset) throw new AppError("OFFICIAL_PORTRAIT_SCOPE_UNVERIFIED", "尚未核实所选模型对应的人像授权范围；未上传或提交生成，也未将人像改为普通素材");
    const document = await this.apiDocs("portrait_list", context); assertCurrent();
    const verified = new Map<string, string>();
    for (const item of selected) {
      const id = item.value!.portrait_id;
      if (!["image", "video"].includes(item.kind ?? "")) throw new AppError("OFFICIAL_PORTRAIT_BINDING_INVALID", "所选官方人像的媒体类型不明确，未提交生成");
      if (dedicatedImageAsset && item.kind !== "image") throw new AppError("OFFICIAL_PORTRAIT_BINDING_INVALID", "当前型号仅核实了完整图片角色资产协议，不能将视频人像改装为图片或普通素材");
      if (verified.has(id)) {
        if (verified.get(id) !== item.kind) throw new AppError("OFFICIAL_PORTRAIT_BINDING_INVALID", "同一官方人像编号对应了不同媒体类型，未提交生成");
        continue;
      }
      const records = await readOfficialPortraits({ projectId: context.project_id, document, aroundId: id, assertCurrent,
        query: body => this.api("portrait_list", body, context, assertCurrent) });
      let record = records.find(row => row.id === id);
      if (!record && scope) record = (await this.registeredPortraitRecord(context, id, item.kind!, assertCurrent)).record;
      if (!record?.active || record.kind !== item.kind || scope && record.applicationScope !== scope) {
        throw new AppError("OFFICIAL_PORTRAIT_NOT_ACTIVE", "所选人像已不可用、仍在审核、媒体类型不符或不属于当前模型授权范围；原方案保留，未自动重新授权或提交生成");
      }
      verified.set(id, item.kind!);
      values.set(id, officialPortraitAssetValue(record, item.kind!));
    }
    return values;
  }

  /** Read-only preview. No Runtime, uploads, mode switch or CREATE before the
   * native, cancel-default confirmation. The opaque choice never leaves main. */
  async prepareDraftUpgrade(input: DraftUpgradeInput): Promise<{ existingJob?: Job; selectionId?: string; detail: string }> {
    validateDraftUpgradeInput(input);
    const project = this.service.getProject(input.projectId), context = this.capabilityOriginal();
    const stamp = this.capabilityStamp(context), target = generationTargetIdentity(project.platformUrl);
    if (!target || target.projectId !== context.project_id || target.sessionId !== context.avp_session_id
      || !this.read(ENABLED_KEY, true)) throw new AppError("OFFICIAL_CONTEXT_MISMATCH", "请先选择并绑定样片所属项目的 MCP 对话；未切换项目或新建会话");
    this.assertCapabilityScope(stamp);
    const actor = crypto.createHash("sha256").update(this.oauth.store.read()!.clientId).digest("hex");
    const key = `draft-upgrade:${crypto.createHash("sha256").update(JSON.stringify([actor, context.project_id, input.taskId, input.resolution])).digest("hex")}`;
    const previous = this.service.generationBatchForRequest(key);
    if (previous) return { existingJob: previous.jobs[0], detail: "此样片的该分辨率已有升级任务，返回原任务，不重复扣费。" };
    if (this.busy) throw new AppError("OFFICIAL_BUSY", "官方通道正在处理其他操作，请稍后升级样片");
    const projectStamp = JSON.stringify(project);
    const guard = () => { this.assertCapabilityScope(stamp); if (JSON.stringify(this.service.getProject(input.projectId)) !== projectStamp) throw new AppError("DRAFT_UPGRADE_CHANGED", "确认期间项目或绑定已变化，未升级样片"); };
    this.busy = true;
    try {
      const verified = await this.capabilityContext(stamp); guard();
      const source = this.service.listJobs(true).find(job => (job.parameters.officialReceipt as JsonObject | undefined)?.taskId === input.taskId
        && (job.parameters.officialReceipt as JsonObject).projectId === verified.project_id
        && (job.parameters.officialAttempt as JsonObject | undefined)?.actor === actor);
      const frozenVariant = (source?.parameters.officialReceipt as JsonObject | undefined)?.modelVariant
        ?? (source?.parameters.officialAttempt as JsonObject | undefined)?.body?.model;
      let queryApiCode: "task_detail" | "task_status_query" = frozenVariant === "kling-v4-5-preview:img2video" ? "task_status_query" : "task_detail";
      const query = { project_id: verified.project_id, task_ids: [input.taskId] };
      const readDetail = async (apiCode: typeof queryApiCode) => {
        const detailDocument = await this.apiDocs(apiCode, verified); guard();
        if (detailDocument.operation !== "query" || validateOfficialRequest(detailDocument.request_schema, query)) throw new AppError("DRAFT_UPGRADE_CONTRACT", "官方样片详情契约不可验证");
        const value = await this.api(apiCode, query, verified, guard); guard(); return value;
      };
      let detail = await readDetail(queryApiCode);
      // An external library entry has no local protocol receipt. Discover only
      // the exact model ID in its read-only task snapshot, then re-read through
      // the active query contract before planning Kling's upgrade. Names and
      // the currently selected workspace model never choose this route.
      const row = Array.isArray(detail.data) && detail.data.length === 1 ? detail.data[0] : undefined;
      const discoveredVariant = row?.input_params?.model ?? row?.input_params?.model_variant
        ?? (row?.result?.model === "kling-v4-5-preview" && row?.input_params?.inner_task_type === "img2video" ? "kling-v4-5-preview:img2video" : row?.result?.model);
      if (queryApiCode === "task_detail" && discoveredVariant === "kling-v4-5-preview:img2video") {
        queryApiCode = "task_status_query"; detail = await readDetail(queryApiCode);
      }
      const apiCode = queryApiCode === "task_status_query" ? "generation_submit" : "t2v_session_task_create";
      const document = await this.apiDocs(apiCode, verified), models = await this.models(verified, queryApiCode === "task_status_query" ? "全部" : "参考生视频"); guard();
      const plan = planDraftUpgrade(input, verified, detail, models, document);
      const prompt = source?.promptSnapshot ?? `样片升级至 ${input.resolution.toUpperCase()} · 原任务 ${input.taskId}（继承原样片内容）`;
      const parameters = { executionEngine: "official-mcp", mode: "reference-to-video", modelName: plan.modelName,
        resolution: input.resolution, aspectRatio: plan.aspectRatio, duration: plan.duration,
        draftMode: false, platformUrl: project.platformUrl, platformWorkspaceId: project.platformWorkspaceId,
        platformProjectId: project.platformProjectId, materialOrder: [], portraitIds: [], platformPortraits: [],
        draftUpgrade: { sourceTaskId: input.taskId, engineId: plan.engineId, modelVariant: plan.modelVariant, apiCode: plan.apiCode, queryApiCode: plan.queryApiCode,
          resolution: input.resolution, remoteProjectId: verified.project_id, actor } };
      const selectionId = crypto.randomUUID();
      this.draftUpgradeChoices.set(selectionId, { input: structuredClone(input), stamp, projectStamp, key, prompt, parameters, at: Date.now() });
      while (this.draftUpgradeChoices.size > 20) this.draftUpgradeChoices.delete(this.draftUpgradeChoices.keys().next().value!);
      return { selectionId, detail: `${project.name}\n原样片任务：${input.taskId}\n升级分辨率：${input.resolution.toUpperCase()}\n继承原样片内容、素材和时长，不重新上传，不重新编写提示词。\n升级可能扣费；完成后作为独立高清结果保留，原样片不会覆盖。` };
    } finally { this.busy = false; }
  }

  enqueueDraftUpgrade(selectionId: string): Job {
    const choice = this.draftUpgradeChoices.get(selectionId);
    this.draftUpgradeChoices.delete(selectionId);
    if (!choice || Date.now() < choice.at || Date.now() - choice.at > 5 * 60_000) throw new AppError("DRAFT_UPGRADE_CHANGED", "样片升级确认已失效，请重新选择");
    this.assertCapabilityScope(choice.stamp);
    if (!this.read(ENABLED_KEY, true) || JSON.stringify(this.service.getProject(choice.input.projectId)) !== choice.projectStamp) throw new AppError("DRAFT_UPGRADE_CHANGED", "确认期间项目或绑定已变化，未创建升级任务");
    return this.service.enqueueDraftUpgrade(choice.input.projectId, choice.key, choice.prompt, choice.parameters);
  }

  private async submitDraftUpgrade(job: Job): Promise<AdapterOutcome> {
    if (!this.read(ENABLED_KEY, true)) throw new AppError("OFFICIAL_AUTH_REQUIRED", "官方 MCP 未启用，未提交样片升级");
    const original = this.capabilityOriginal(), stamp = this.capabilityStamp(original);
    this.assertCapabilityScope(stamp);
    if (this.busy) throw new AppError("OFFICIAL_BUSY", "官方通道忙，请等待原样片升级任务");
    const frozen = JSON.stringify(job.parameters.draftUpgrade), source = job.parameters.draftUpgrade as JsonObject;
    const target = generationTargetIdentity(job.parameters.platformUrl);
    if (!target || target.projectId !== original.project_id || target.sessionId !== original.avp_session_id
      || source.remoteProjectId !== original.project_id
      || source.actor !== crypto.createHash("sha256").update(this.oauth.store.read()!.clientId).digest("hex")) throw new AppError("OFFICIAL_CONTEXT_MISMATCH", "样片升级的原身份或绑定已变化，未切换会话或提交");
    const input = { projectId: job.projectId!, taskId: source.sourceTaskId, resolution: source.resolution } as DraftUpgradeInput;
    validateDraftUpgradeInput(input);
    const guard = () => { this.requireSubmitting(job.id); this.assertCapabilityScope(stamp); if (JSON.stringify(this.service.getJob(job.id).parameters.draftUpgrade) !== frozen) throw new AppError("DRAFT_UPGRADE_CHANGED", "原样片升级快照已变化，未继续提交"); };
    this.busy = true;
    try {
      const context = await this.capabilityContext(stamp); guard();
      // A missing route belongs to a frozen legacy upgrade. Never migrate an
      // old queued/unknown task merely because the live default has changed.
      const apiCode = source.apiCode ?? "t2v_session_task_create";
      const queryApiCode = source.queryApiCode ?? "task_detail";
      if (!(apiCode === "generation_submit" && queryApiCode === "task_status_query"
        || apiCode === "t2v_session_task_create" && queryApiCode === "task_detail")) throw new AppError("DRAFT_UPGRADE_CHANGED", "原样片升级通道快照无效，未迁移或提交");
      const query = { project_id: context.project_id, task_ids: [input.taskId] }, detailDoc = await this.apiDocs(queryApiCode, context);
      if (detailDoc.operation !== "query" || validateOfficialRequest(detailDoc.request_schema, query)) throw new AppError("DRAFT_UPGRADE_CONTRACT", "官方原样片查询契约已变化");
      const detail = await this.api(queryApiCode, query, context, guard); guard();
      const doc = await this.apiDocs(apiCode, context), models = await this.models(context, apiCode === "generation_submit" ? "全部" : "参考生视频"); guard();
      const plan = planDraftUpgrade(input, context, detail, models, doc);
      if (plan.engineId !== source.engineId || plan.modelVariant !== source.modelVariant || plan.apiCode !== apiCode || plan.queryApiCode !== queryApiCode) throw new AppError("DRAFT_UPGRADE_CHANGED", "原样片模型、通道或底层任务编号与确认时不同，未提交");
      const body = plan.body, attempt: JsonObject = { state: "sending", projectId: context.project_id, sessionId: context.avp_session_id,
        contextRef: context.context_ref, body, apiCode: plan.apiCode, queryApiCode: plan.queryApiCode, modelVariant: plan.modelVariant,
        actor: source.actor, sentAt: new Date().toISOString(), requiredReadback: plan.requiredReadback,
        requestDigest: crypto.createHash("sha256").update(JSON.stringify({ project: context.project_id, session: context.avp_session_id,
          ...(plan.apiCode === "generation_submit" ? { apiCode: plan.apiCode } : {}), body })).digest("hex") };
      guard();
      this.patch(job.id, { officialAttempt: attempt }, { platformTaskId: `official-pending:${job.id}`, progressLabel: `已提交样片升级至 ${source.resolution.toUpperCase()}，等待官方回执` });
      const result = await this.dispatchJobCreate(job.id, plan.apiCode, body, context, "officialAttempt", attempt);
      if (plan.apiCode === "generation_submit") {
        const expected = { body, modelVariant: plan.modelVariant, context };
        const activeResponseInspection = inspectActiveGenerationReceipt(result, expected);
        this.patch(job.id, { officialAttempt: { ...attempt, activeResponseInspection } });
        const accepted = parseActiveGenerationReceipt(result, expected);
        const returnedIds = { taskId: accepted.taskId, ...(accepted.eventId !== undefined ? { eventId: accepted.eventId } : {}) };
        guard();
        this.patch(job.id, { officialReceipt: accepted, officialAttempt: { ...attempt, activeResponseInspection, returnedIds, state: "accepted" } }, {
          status: "running", platformTaskId: `official:${accepted.taskId}`, platformExecutionId: String(accepted.taskId),
          automationStage: "submitted", recoveryState: "none", nextRetryAt: null, lastRecoveryCode: null, errorCode: null, errorMessage: null,
          requiresHumanReason: null, progressLabel: "原可灵样片正在转为 1080P 正式片", lastCheckedAt: new Date().toISOString() });
        this.service.addJobEvent(job.id, "info", "DRAFT_UPGRADE_ACCEPTED", "官方已接收可灵样片转正式片任务，不代表高清文件已完成", { sourceTaskId: source.sourceTaskId, resolution: source.resolution, apiCode: plan.apiCode });
        return { ...this.receiptOutcome(accepted), progressLabel: "原可灵样片正在转为 1080P 正式片" };
      }
      const responseInspection = inspectOfficialCreateResponse(result);
      const evidenced = { ...attempt, returnedIdEvidence: officialReturnedIdEvidence(result), responseInspection };
      this.patch(job.id, { officialAttempt: evidenced });
      const ids = createIdsWithResponseHint(result, responseInspection), returned = { ...evidenced, returnedIds: ids };
      this.patch(job.id, { officialAttempt: returned });
      guard();
      const failure = verifiedOptionReadbackFailure(plan.requiredReadback, result, "create");
      if (failure) {
        if (failure === "contradictory") this.patch(job.id, { officialAttempt: { ...returned, receiptRejected: true } });
        throw new AppError("OFFICIAL_OPTION_READBACK_PENDING", "官方已返回升级任务号，但原样片关联或目标分辨率尚未确认；原回执保留，未重新提交扣费");
      }
      let accepted;
      try { accepted = verifyOfficialCreateReceipt(result, context, ids, guard, body); }
      catch (error) { this.patch(job.id, { officialAttempt: { ...returned, receiptRejected: true,
        inputMismatches: officialInputMismatches(result.data?.data?.task_data?.input_params, body) } }); throw error; }
      guard();
      this.patch(job.id, { officialReceipt: accepted, officialAttempt: { ...returned, state: "accepted" } }, {
        status: "running", platformTaskId: `official:${accepted.taskId}`, platformExecutionId: String(accepted.taskId),
        automationStage: "submitted", recoveryState: "none", nextRetryAt: null, lastRecoveryCode: null, errorCode: null, errorMessage: null,
        requiresHumanReason: null, progressLabel: `原样片正在升级至 ${source.resolution.toUpperCase()}`, lastCheckedAt: new Date().toISOString() });
      this.service.addJobEvent(job.id, "info", "DRAFT_UPGRADE_ACCEPTED", "官方已确认原样片关联与目标分辨率，不代表高清文件已完成", { sourceTaskId: source.sourceTaskId, resolution: source.resolution });
      return { ...this.receiptOutcome(accepted), progressLabel: `原样片正在升级至 ${source.resolution.toUpperCase()}` };
    } finally { this.busy = false; }
  }

  async submitIfSupported(job: Job): Promise<AdapterOutcome> {
    const receipt = job.parameters.officialReceipt as JsonObject | undefined;
    if (receipt) {
      if ((job.parameters.officialAttempt as JsonObject | undefined)?.receiptRejected && !verifiedOfficialResolutionReverification(job, receiptReverificationHash)) {
        throw new AppError("OFFICIAL_SUBMISSION_UNKNOWN", "原回执曾被拒绝且缺少完整独立核实证明，未将它当作已接收或重新提交");
      }
      return this.receiptOutcome(receipt);
    }
    if (job.parameters.officialAttempt || job.platformTaskId?.startsWith("official-pending:")) throw new AppError("OFFICIAL_SUBMISSION_UNKNOWN", "该任务已向官方发出提交，但回执未确认；请先核对官网，未自动重提或换通道");
    if (job.parameters.officialUploadPending) throw new AppError("OFFICIAL_UPLOAD_UNKNOWN", "上次官方上传的素材内容或回执未确认，请先核对素材库；未自动重复上传");
    if (job.parameters.draftUpgrade) return this.submitDraftUpgrade(job);
    // Reject ambiguous legacy snapshots before even choosing a route. A web
    // fallback must not turn duplicate IDs or an invalid URL into a new target.
    // Keep paid/pending checkpoints above this gate: never replay those jobs.
    if (!generationRequestIdentity(job.parameters.platformUrl)) throw new AppError("OFFICIAL_TARGET_INVALID", "任务的心影项目或对话链接无效或有歧义，已停止；未切换会话、上传或提交");
    // Preserve old jobs and their receipts, but never migrate a frozen legacy
    // web request implicitly or replay an already-paid webpage submission.
    if (job.parameters.executionEngine === "web" || job.platformTaskId?.startsWith("chat:") || job.platformTaskId?.startsWith("pending-chat:")) return this.decline(job, "该任务属于旧网页提交快照，不能自动改为新的官方请求；请保留原任务核对状态");
    if (!this.read(ENABLED_KEY, true) || !this.oauth.store.read()) return this.decline(job, "官方 MCP 通道未启用或未连接，请在心影Pro连接官方服务");
    if (this.busy) throw new AppError("OFFICIAL_BUSY", "官方通道正在处理其他操作，请稍后恢复原任务");
    this.busy = true;
    const timing = officialPhaseTimer(value => this.service.addJobEvent(job.id, "info", "OFFICIAL_PHASE_TIMING", "官方生成客户端分段耗时（不包含模型排队和渲染）", { ...value }));
    timing.start("generation-preflight");
    try {
      const context = await this.context();
      if (!context) return this.decline(job, "尚未绑定官方 MCP 对话，原项目和对话保持不变");
      if (job.parameters.reuseSourceOfficialActor && job.parameters.reuseSourceOfficialActor !== crypto.createHash("sha256").update(this.oauth.store.read()!.clientId).digest("hex")) {
        return this.decline(job, "图片重新编辑须使用原官方连接身份，未换账号复用素材或提交");
      }
      if (context.mode !== "capability") return this.decline(job, "官方会话不是通用能力模式，未更改现有会话模式");
      const routeFailure = officialJobRouteFailure(job, context);
      if (routeFailure) return this.decline(job, routeFailure);
      const actor = crypto.createHash("sha256").update(this.oauth.store.read()!.clientId).digest("hex");
      const historySource = job.parameters.conversationHistorySource as ConversationHistorySource | undefined;
      const historyBinding = historySource ? new OfficialHistoryBindings(this.service.database).assert(job.projectId ?? "", historySource, actor) : undefined;
      const personFreeMaterialIds = new Set(historyBinding?.personFreeMaterialIds ?? []);
      const submissionStamp = this.capabilityStamp(context);
      const assertCurrent = () => { this.requireSubmitting(job.id); this.assertCapabilityScope(submissionStamp); };
      if (job.parameters.reuseFromPlatformTaskId) return this.decline(job, "旧网页重新编辑快照尚未转换为可验证的官方素材请求，未重提生成");
      const dynamicModel = !XINYING_MODEL_PROFILES.some(profile => profile.name === job.parameters.modelName);
      const createDoc = await this.apiDocs("t2v_session_task_create", context, dynamicModel);
      const planningContract = officialCreatePlanningContract(createDoc);
      if (!planningContract) return this.decline(job, "官方生成接口参数声明无法安全解析，未猜测嵌套字段或采用分支默认值");
      const requestProperties = planningContract.properties;
      const requestRouteFailure = officialJobRequestRouteFailure(job, requestProperties);
      if (requestRouteFailure) return this.decline(job, requestRouteFailure);
      let models: JsonObject[];
      try {
        models = await this.models(context, modelProfile(typeof job.parameters.modelName === "string" ? job.parameters.modelName : undefined)?.catalogCategory ?? officialModelCategory(job.parameters.mode), dynamicModel);
        // Queued jobs keep their original target even if the active renderer's
        // scoped registry has since changed. Find the exact NAME in that job's
        // current official declarations, never choose a different model.
        if (!models.some(model => model.model_name === job.parameters.modelName)) models = await this.models(context, "全部", dynamicModel);
      }
      catch (error) {
        if (error instanceof AppError && error.code === "OFFICIAL_MODELS_UNAVAILABLE") return this.decline(job, error.message);
        throw error;
      }
      // A scoped catalog profile is only a discovery hint. Re-read this exact
      // ID and its active submission contract in the original context before
      // choosing a paid protocol; never derive it from the display name.
      let activeSubmitDocument: JsonObject | undefined;
      const selectedProfile = modelProfile(typeof job.parameters.modelName === "string" ? job.parameters.modelName : undefined);
      if (selectedProfile?.officialApiCode === "generation_submit" && selectedProfile.officialModelVariant) {
        const catalogDocument = await this.apiDocs("model_catalog_list", context);
        const query = { id: selectedProfile.officialModelVariant, detail: true, project_id: context.project_id };
        if (catalogDocument.operation !== "query" || validateOfficialRequest(catalogDocument.request_schema, query)) {
          return this.decline(job, "官方当前型号的统一目录契约不兼容；未采用缓存资料提交");
        }
        const catalog = await this.api("model_catalog_list", query, context, assertCurrent); assertCurrent();
        const selected = models.filter(model => model.model_variant === selectedProfile.officialModelVariant && model.model_name === job.parameters.modelName);
        if (selected.length !== 1) return this.decline(job, "官方当前型号不能唯一确认；未更换模型");
        const verified = exactActiveGenerationModel(selected[0], catalog);
        models = models.map(model => model === selected[0] ? verified : model);
        activeSubmitDocument = await this.apiDocs("generation_submit", context, true); assertCurrent();
      }
      if (dynamicModel) {
        // Running jobs own their frozen target: validate THIS context's actual
        // schemas, never grant execution from another active scope's registry.
        const discovered = inspectGenerationModelCatalog(models.filter(model => model.model_name === job.parameters.modelName), createDoc)[0];
        if (discovered?.status !== "compatible" || !discovered.modes.includes(job.parameters.mode as ProjectMode)) return this.decline(job, discovered?.reason ?? "新模型尚未通过当前任务原目标的完整契约适配；未替换模型或上传");
      }
      const personFree = new Set(job.references.filter(reference => {
        const row = this.service.database.db.prepare("SELECT contains_person FROM media_analysis_cache WHERE sha256 = ? AND mime_type = ?").get(reference.sha256, reference.mimeType) as { contains_person: number } | undefined;
        return row?.contains_person === 0;
      }).map(reference => reference.sha256));
      const plan = planOfficialJob(job, context, models, requestProperties, personFree, personFreeMaterialIds);
      if (!plan.supported) return this.decline(job, plan.reason);
      if (job.parameters.mode === "image-generation") await assertNativeImageConstraints(
        plan.materials.flatMap(item => item.reference ? [item.reference] : []), models.find(model => model.model_variant === plan.body.model_variant), assertCurrent, job.parameters.resolution as string | undefined);
      // Portrait IDs are an explicitly documented alternative to ordinary
      // material IDs. Validate their exact slot against the original schema;
      // never infer source_asset_id from a thumbnail filename.
      const portraitValues = await this.verifyGenerationPortraits(context, plan.body.model_variant, plan.materials, assertCurrent);
      const resolvedMaterials = plan.materials.map(item => {
        const asset = portraitValues.get(item.value?.portrait_id);
        return asset ? { ...item, value: asset } : item;
      });
      const requiresLegacyAssetReadback = resolvedMaterials.some(item => item.value?.source_asset_id);
      const submissionProtocol = activeSubmitDocument && !requiresLegacyAssetReadback ? selectGenerationProtocol({ legacyBody: plan.body,
        modelVariant: plan.body.model_variant, activeSubmitDocument, context, materials: resolvedMaterials })
        : { apiCode: "t2v_session_task_create" as const, queryApiCode: "task_detail" as const, body: plan.body, modelVariant: plan.body.model_variant,
          ...(requiresLegacyAssetReadback ? { reason: "所选正式人像资产沿用已验证的完整资产回显协议；未迁移或删掉审核/素材绑定控制" } : {}) };
      const preflightFailure = preflightOfficialRequest(createDoc.request_schema, plan.body, resolvedMaterials);
      if (preflightFailure) return this.decline(job, preflightFailure);
      if (plan.materials.some(item => item.reference)) {
        const first = plan.materials.find(item => item.reference)!.reference!;
        const detailDoc = await this.materialDetailDocument(context, undefined, first.mimeType, assertCurrent);
        for (const item of plan.materials) if (item.reference) {
          const detailFailure = officialMaterialDetailContractFailure(detailDoc, undefined, item.reference.mimeType);
          if (detailFailure) return this.decline(job, detailFailure);
        }
      }
      assertCurrent();
      // Verify EVERY reused cloud material before uploading new local files.
      // Identity is re-read per attempt; a history snapshot is not proof that
      // the remote material still exists or has the requested media kind.
      const materialMetadata = new Map<OfficialMaterial, NativeMaterialMetadata>();
      for (const item of plan.materials) if (item.value?.material_id !== undefined) {
        const mime = `${item.kind}/x-official-material`;
        const document = await this.materialDetailDocument(context, item.value.material_id, mime, assertCurrent); assertCurrent();
        const failure = officialMaterialDetailContractFailure(document, item.value.material_id, mime);
        if (failure) return this.decline(job, failure);
        const detail = await this.api("material_detail", { material_id: item.value.material_id }, context, assertCurrent); assertCurrent();
        resolveOfficialMaterialDetail(document, detail, item.value.material_id, mime);
        if (dynamicModel && item.kind) materialMetadata.set(item, fromVerifiedOfficialCloudMaterialDetail(document, detail, item.value.material_id, item.kind));
      }
      for (const item of plan.materials) if (item.value?.material_id !== undefined) {
        const metadata = materialMetadata.get(item);
        const failure = imageUpscaleDimensionFailure(models.find(model => model.model_variant === plan.body.model_variant),
          job.parameters.resolution as string | undefined, metadata?.width, metadata?.height);
        if (failure) throw new AppError("OFFICIAL_MATERIAL_CONSTRAINT", `${failure}；原素材保留，未上传或提交高清处理`);
      }
      if (dynamicModel) {
        const report = await assertNativeMaterialConstraints(resolvedMaterials, models.find(model => model.model_variant === plan.body.model_variant), assertCurrent, undefined, materialMetadata, { apiCode: submissionProtocol.apiCode });
        if (report.deferredCloudChecks.length) this.service.addJobEvent(job.id, "info", "OFFICIAL_CLOUD_SPEC_SERVER_VALIDATION",
          "官方已入库素材的编号、媒体类型及已返回规格已核对；当前详情接口不提供字节数／帧率，这两项由官方提交时校验，未伪造数值或宣称本地已验证",
          { materials: report.deferredCloudChecks });
        if (report.deferredAssetChecks.length) this.service.addJobEvent(job.id, "info", "OFFICIAL_PORTRAIT_ASSET_PROTOCOL",
          "已按当前项目核对正式人像资产编号、状态、媒体类型及适用范围；使用官方完整资产协议，资产未公开的规格由服务端校验，未冒充普通上传文件",
          { materials: report.deferredAssetChecks });
      }
      const uploadKey = (sha256: string) => `official_upload:${actor}:${context.project_id}:${sha256}`;
      // Check every local audited image before the first upload. Native image
      // models do not inherit Seedance's portrait-library dimension policy.
      const preparedUploads = new Map<string, PreparedPortraitImage>();
      for (const item of plan.materials) if (item.reference) {
        const prepared = item.kind === "image" && job.parameters.mode !== "image-generation" && plan.body.auto_portrait_audit === true
          ? await this.preparePortraitUpload(job, item.reference, assertCurrent) : { upload: item.reference };
        if (prepared.copy) {
          const selectedModel = models.find(model => model.model_variant === plan.body.model_variant);
          const validation = selectedModel?.function_list?.find((fn: JsonObject) => typeof fn.inner_task_type === "string"
            && selectedModel.model_variant.endsWith(`:${fn.inner_task_type}`))?.inputConfig?.imageValidation;
          const issue = officialMaterialUploadFailure(prepared.upload, validation);
          if (issue) throw new AppError("OFFICIAL_PORTRAIT_IMAGE_INVALID", `${issue}；人像上传副本未上传，原图保留`);
        }
        preparedUploads.set(item.reference.id, prepared);
      }
      // A confirmed same-actor/project/content upload is an official asset, not
      // a request to run the local uploader again. Snapshot only its numeric ID
      // for this attempt; exact identity/type is still read and verified below.
      const materialIds = new Map<string, number | null>();
      for (const item of plan.materials) if (item.reference) {
        const key = uploadKey(preparedUploads.get(item.reference.id)!.upload.sha256);
        if (materialIds.has(key)) continue;
        materialIds.set(key, this.confirmedUploadId(key));
      }
      if ([...materialIds.values()].some(id => id === null) && !await this.uploadRuntimeAvailable()) return this.decline(job, "官方上传组件尚未就绪，请在心影Pro设置中重试准备组件");
      // Pin the channel before any upload or task creation. Resume never changes it.
      this.patch(job.id, { executionEngine: "official-mcp" }, { progressLabel: "官方通道：正在准备有序素材和参数" });
      this.service.addJobEvent(job.id, "info", "OFFICIAL_ROUTE_SELECTED", "已通过官方接口能力检查，本次不操作网页表单");
      if (submissionProtocol.reason) this.service.addJobEvent(job.id, "info", "OFFICIAL_PROTOCOL_PRESERVED", submissionProtocol.reason);
      this.service.addJobEvent(job.id, "info", "OFFICIAL_PROMPT_CONTRACT", "按官方实时单字段契约发送原始 prompt，不补入 text/input 别名或未经验证的参数");
      const requiredReadback = requiredVerifiedOptionReadback(plan.body, requestProperties);
      if (Object.keys(requiredReadback).length) this.service.addJobEvent(job.id, "info", "OFFICIAL_VERIFIED_OPTION", "采用官方目录声明且经真实 MCP 回显验证的选项；保留原接口完整校验，并要求本次正式回执再次确认", { fields: Object.keys(requiredReadback) });
      const body = { ...plan.body };
      const historyMaterials: JsonObject[] = [];
      let lease: JsonObject | undefined;
      let uploaded = false;
      // Only this attempt caches verified identity/type. Re-read on resume/new
      // take; a failed detail read must never discard a confirmed upload ID.
      const materialDetails = new Map<string, JsonObject>();
      timing.start("generation-materials");
      for (const item of plan.materials) {
        assertCurrent();
        let value = portraitValues.get(item.value?.portrait_id) ?? item.value;
        let remoteData: JsonObject | undefined;
        if (item.reference) {
          const reference = item.reference;
          const prepared = preparedUploads.get(reference.id)!, uploadReference = prepared.upload;
          const cacheKey = uploadKey(uploadReference.sha256);
          let materialId = materialIds.get(cacheKey) ?? null;
          if (materialId === null) {
            await this.apiDocs("material_upload_proxy", context);
            if (!lease) lease = await this.transport.callTool("create_runtime_lease", { context_ref: context.context_ref });
            // Prepare the lease before checking bytes, not after. The native
            // runtime reads this path asynchronously; verify again before
            // associating its receipt with the approved content digest.
            await assertPreparedPortraitUpload(reference, prepared);
            this.requireSubmitting(job.id);
            this.patch(job.id, { officialUploadPending: { sha256: uploadReference.sha256, projectId: context.project_id } }, { progressLabel: `官方通道：正在上传 ${reference.name}` });
            materialId = await this.runtime.upload(uploadReference.filePath, lease);
            this.patch(job.id, { officialUploadPending: { sha256: uploadReference.sha256, projectId: context.project_id, returnedMaterialId: materialId } });
            await assertPreparedPortraitUpload(reference, prepared);
            this.confirmUpload(job.id, uploadReference, context, materialId, assertCurrent);
            uploaded = true;
            materialIds.set(cacheKey, materialId);
          } else await assertPreparedPortraitUpload(reference, prepared);
          this.requireSubmitting(job.id);
          const detailKey = `${materialId}:${reference.mimeType}`;
          value = materialDetails.get(detailKey);
          if (!value) {
            const detailDoc = await this.materialDetailDocument(context, materialId, reference.mimeType, assertCurrent);
            const detailFailure = officialMaterialDetailContractFailure(detailDoc, materialId, reference.mimeType);
            if (detailFailure) throw new AppError("OFFICIAL_MATERIAL_DETAIL_INVALID", detailFailure);
            this.requireSubmitting(job.id);
            this.patch(job.id, {}, { progressLabel: `官方通道：正在核对 ${reference.name} 的素材编号和媒体类型` });
            let detail: JsonObject;
            try {
              detail = await this.api("material_detail", { material_id: materialId }, context, assertCurrent);
            } catch (error) {
              // Keep structured authorization/review/limit rejections distinct.
              // Do not label a failed metadata read as an unknown paid submit.
              if (error instanceof AppError && ["OFFICIAL_AUTH_REQUIRED", "OFFICIAL_MCP_REJECTED", "OFFICIAL_MCP_CONNECTION_CHANGED"].includes(error.code)) throw error;
              throw new AppError("OFFICIAL_MATERIAL_DETAIL_UNAVAILABLE", "官方素材已上传或复用，但详情查询暂未完成；原上传编号保留，恢复时只重新核对详情，未重复上传或提交生成");
            }
            this.requireSubmitting(job.id);
            remoteData = resolveOfficialMaterialDetail(detailDoc, detail, materialId, reference.mimeType);
            value = { material_id: materialId };
            materialDetails.set(detailKey, value);
          }
          await assertPreparedPortraitUpload(reference, prepared);
          this.requireSubmitting(job.id);
        }
        (body[item.slot] ??= []).push(value);
        const cloud = historySource?.materials.find(material => `history:${material.key}` === item.sourceKey);
        const portrait = (job.parameters.platformPortraits as JsonObject[] | undefined)?.find(p => `portrait:${p.id}` === item.sourceKey);
        const https = (v: unknown) => { try { const u = new URL(String(v)); return u.protocol === "https:" && !u.username && !u.password ? String(v) : null; } catch { return null; } };
        historyMaterials.push({ key: item.sourceKey, slot: item.slot, kind: item.kind,
          name: item.reference?.name ?? cloud?.name ?? portrait?.displayName ?? "参考素材",
          ...(value?.material_id ? { materialId: value.material_id, personFree: item.reference ? personFree.has(item.reference.sha256) : personFreeMaterialIds.has(value.material_id) } : { portraitId: item.value?.portrait_id, sourceAssetId: value?.source_asset_id }),
          previewUrl: https(cloud?.previewUrl ?? portrait?.previewUrl ?? remoteData?.post_cdn_url ?? (item.kind === "image" ? remoteData?.cdn_url : null)),
          originalUrl: item.kind === "image" ? https(cloud?.originalUrl ?? remoteData?.cdn_url) : null });
      }
      assertCurrent();
      // Uploads may outlive the cached contract. Re-read it before recording a
      // dispatch intent, then send the exact validated body without another
      // document fetch/default application in between. A known local rejection
      // must not leave a false "sent, receipt unknown" paid checkpoint.
      const finalDoc = await this.apiDocs("t2v_session_task_create", context, uploaded);
      const finalContract = officialCreatePlanningContract(finalDoc), finalProperties = finalContract?.properties;
      if (!finalProperties) throw new AppError("OFFICIAL_REQUEST_CONTRACT_CHANGED", "官方参数声明在准备期间无法安全解析；本次未发送生成请求，已确认上传记录仍保留");
      const finalPlan = planOfficialJob(job, context, models, finalProperties, personFree, personFreeMaterialIds);
      if (!finalPlan.supported || JSON.stringify(finalPlan.body) !== JSON.stringify(plan.body)) {
        const reason = finalPlan.supported ? "官方参数入口在准备期间发生变化，未修改已冻结请求" : finalPlan.reason;
        throw new AppError("OFFICIAL_REQUEST_CONTRACT_CHANGED", `${reason}；本次未发送生成请求，已确认上传记录仍保留`);
      }
      const contractFailure = validateOfficialRequest(finalDoc.request_schema, body);
      if (contractFailure) throw new AppError("OFFICIAL_REQUEST_CONTRACT_CHANGED", `${contractFailure}；本次未发送生成请求，已确认上传记录仍保留`);
      let dispatchBody = body;
      if (submissionProtocol.apiCode === "generation_submit") {
        const activeDocument = await this.apiDocs("generation_submit", context, uploaded); assertCurrent();
        const finalProtocol = selectGenerationProtocol({ legacyBody: body, modelVariant: plan.body.model_variant, activeSubmitDocument: activeDocument, context });
        if (finalProtocol.apiCode !== submissionProtocol.apiCode || validateOfficialRequest(activeDocument.request_schema, finalProtocol.body)) {
          throw new AppError("OFFICIAL_REQUEST_CONTRACT_CHANGED", "官方统一提交契约在准备期间发生变化；保留已确认素材，未换通道或发送生成");
        }
        dispatchBody = finalProtocol.body;
      }
      // Local uploads/metadata checks may outlive an authorization. Repeat the
      // exact read at the paid boundary, not just when the draft was selected.
      if (portraitValues.size) {
        const latest = await this.verifyGenerationPortraits(context, plan.body.model_variant, plan.materials, assertCurrent);
        if (JSON.stringify([...latest]) !== JSON.stringify([...portraitValues])) throw new AppError("OFFICIAL_PORTRAIT_BINDING_CHANGED", "准备期间官方人像资产发生变化；原素材保留，未提交或重新授权");
      }
      assertCurrent();
      // Persist before dispatch. Even a lost HTTP response must not cause another paid request.
      const digest = crypto.createHash("sha256").update(JSON.stringify({ project: context.project_id, session: context.avp_session_id,
        ...(submissionProtocol.apiCode === "generation_submit" ? { apiCode: submissionProtocol.apiCode } : {}), body: dispatchBody })).digest("hex");
      const attempt = { state: "sending", apiCode: submissionProtocol.apiCode, modelVariant: plan.body.model_variant,
        requestDigest: digest, projectId: context.project_id, sessionId: context.avp_session_id, contextRef: context.context_ref, body: dispatchBody, actor, historyMaterials, sentAt: new Date().toISOString(),
        ...(Object.keys(requiredReadback).length ? { requiredReadback } : {}) };
      timing.start("generation-submit");
      this.patch(job.id, { officialAttempt: attempt },
        { platformTaskId: `official-pending:${job.id}`, progressLabel: "官方通道：已发送提交，正在等待正式任务回执" });
      const result = await this.dispatchJobCreate(job.id, submissionProtocol.apiCode, dispatchBody, context, "officialAttempt", attempt);
      const active = submissionProtocol.apiCode === "generation_submit";
      const expected = { body: dispatchBody, modelVariant: plan.body.model_variant, context };
      const activeResponseInspection = active ? inspectActiveGenerationReceipt(result, expected) : undefined;
      const returnedIdEvidence = active ? {} : officialReturnedIdEvidence(result);
      const responseInspection = active ? undefined : inspectOfficialCreateResponse(result);
      const evidencedAttempt = { ...attempt, ...(Object.keys(returnedIdEvidence).length ? { returnedIdEvidence } : {}),
        ...(activeResponseInspection ? { activeResponseInspection } : {}), ...(responseInspection ? { responseInspection } : {}) };
      this.patch(job.id, { officialAttempt: evidencedAttempt });
      const activeReceipt = active ? parseActiveGenerationReceipt(result, expected) : undefined;
      const returnedIds = activeReceipt ? { taskId: activeReceipt.taskId, ...(activeReceipt.eventId !== undefined ? { eventId: activeReceipt.eventId } : {}) }
        : createIdsWithResponseHint(result, responseInspection!);
      const returnedAttempt = { ...evidencedAttempt, returnedIds,
        ...(activeReceipt ? { returnedIdEvidence: { apiCode: "generation_submit", taskId: activeReceipt.taskId,
          ...(activeReceipt.eventId !== undefined ? { eventId: activeReceipt.eventId } : {}) } } : {}) };
      // Preserve formal IDs before any optional readback. Neither a conflicting
      // returned session nor a failed read may turn into another paid request.
      this.patch(job.id, { officialAttempt: returnedAttempt });
      const current = () => {
        this.requireSubmitting(job.id);
        const latest = this.service.getJob(job.id);
        if (JSON.stringify(latest.parameters.officialAttempt) !== JSON.stringify(returnedAttempt)) throw new AppError("OFFICIAL_SUBMISSION_UNKNOWN", "回执核对期间原提交已变化，未覆盖原任务或重新生成");
      };
      let accepted;
      try {
        // Inspect all evidence before classifying a missing echo. Otherwise a
        // missing audit field could hide a known contradictory material order
        // and incorrectly permit later recovery as if it were only incomplete.
        const readbackFailures = [verifiedOptionReadbackFailure(requiredReadback, result, "create"), officialOrderedMaterialReadbackFailure(body, result, "create")];
        const readbackFailure = readbackFailures.includes("contradictory") ? "contradictory" : readbackFailures.includes("missing") ? "missing" : null;
        if (readbackFailure === "contradictory") throw new AppError("OFFICIAL_OPTION_READBACK_MISMATCH",
          "官方回显的联网、审核、均衡、格式或素材顺序与原提交矛盾；原任务编号保留，未宣称设置生效或重新生成");
        accepted = activeReceipt ?? verifyOfficialCreateReceipt(result, context, returnedIds, current, body);
        if (readbackFailure === "missing") throw new AppError("OFFICIAL_OPTION_READBACK_PENDING",
          "官方已返回原任务编号，但尚未确认所选联网、审核、均衡、格式或有序人像资产；原回执保留，只能按该编号查询确认，不会重提扣费");
      }
      catch (error) {
        // A future refresh may read the known task, but must not erase an
        // explicit contradictory create response and turn it into acceptance.
        if (!(error instanceof AppError && error.code === "OFFICIAL_OPTION_READBACK_PENDING")
          && JSON.stringify(this.service.getJob(job.id).parameters.officialAttempt) === JSON.stringify(returnedAttempt)) {
          this.patch(job.id, { officialAttempt: { ...returnedAttempt, receiptRejected: true,
            inputMismatches: officialInputMismatches(result.data?.data?.task_data?.input_params, body) } });
        }
        throw error;
      }
      current();
      // Receipt and observable acceptance are one SQLite commit. A process
      // exit before the worker resumes must not strand an already-paid task in
      // submitting or require the user to submit/recover it again.
      if (officialOmniImageContentReadback(body, result, "create")) this.service.addJobEvent(job.id, "info", "OFFICIAL_OMNI_IMAGE_CONTENT_READBACK",
        "官方规范化参考图片 URL 与本轮核实角色图片的内容地址、数量和顺序一致；角色资产编号来自官方素材库核对，未宣称 CREATE 回显了资产编号");
      this.patch(job.id, { officialReceipt: accepted, officialAttempt: { ...returnedAttempt, state: "accepted" } }, {
        status: "running", platformTaskId: `official:${accepted.taskId}`, platformExecutionId: String(accepted.taskId),
        automationStage: "submitted", recoveryState: "none", nextRetryAt: null, lastRecoveryCode: null,
        errorCode: null, errorMessage: null, requiresHumanReason: null,
        progressLabel: "官方心影已接收，排队/生成中", lastCheckedAt: new Date().toISOString(),
      });
      timing.finish();
      this.lastRoute = "官方接口已确认接收生成任务";
      return this.receiptOutcome(accepted);
    } finally { try { timing.finish("interrupted"); } finally { this.busy = false; } }
  }

  private requireSubmitting(jobId: string): void {
    const job = this.service.getJob(jobId);
    if (job.status !== "submitting") throw new AppError("OFFICIAL_JOB_CANCELLED", "本地任务已停止，未继续上传或向官方提交生成");
    this.service.videoAuthorizations.assertAllowed(job);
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
    return this.readKnownReceipt(jobId, false, guard);
  }

  /** Explicit exact-ID inspection. A narrowly eligible historical resolution
   * case rejection may obtain a NEW independent, complete task-detail proof.
   * This never erases or claims to disprove contradictory CREATE evidence. */
  async inspectRejectedReceipt(jobId: string, guard: () => void = () => undefined): Promise<Job | null> {
    return this.readKnownReceipt(jobId, true, guard);
  }

  /** Missing normalized fields are NOT confirmation in this exceptional path.
   * Every frozen content input must be explicitly present and match. Target,
   * model, ordered media and advanced settings are independently rechecked. */
  private independentlyReverifiedResolutionReceipt(job: Job, detail: JsonObject, context: OfficialContext,
    ids: ReturnType<typeof officialCreateIds>, readbackBody: JsonObject, current: () => void): JsonObject | null {
    if (!isOfficialResolutionReverificationCandidate(job, receiptReverificationHash)) return null;
    const attempt = job.parameters.officialAttempt as JsonObject, body = attempt.body;
    const row = Array.isArray(detail.data) && detail.data.length === 1 ? detail.data[0] : undefined;
    const input = row?.input_params;
    if (!row || typeof row !== "object" || Array.isArray(row) || !Object.hasOwn(row, "project_id") || row.project_id !== context.project_id
      || !input || typeof input !== "object" || Array.isArray(input)
      || !Object.hasOwn(input, "model_variant") || input.model_variant !== body.model_variant
      || !Object.hasOwn(input, "resolution") || !isExactOfficialResolutionCaseVariant(body.resolution, input.resolution)) return null;
    if ([detail, row, input].some(value => ["model", "model_variant"].some(key => Object.hasOwn(value, key) && value[key] !== body.model_variant)
      || Object.hasOwn(value, "avp_session_id") && value.avp_session_id !== context.avp_session_id)) return null;
    const keys = Object.keys(body).filter(key => !["project_id", "avp_session_id"].includes(key)).sort();
    if (keys.some(key => !Object.hasOwn(input, key)) || officialInputMismatches(input, body).length
      || verifiedOptionReadbackFailure(attempt.requiredReadback ?? {}, detail, "task-detail") !== null
      || officialOrderedMaterialReadbackFailure(readbackBody, detail, "task-detail") !== null) return null;
    let accepted;
    try { accepted = verifyOfficialTaskDetailReceipt(detail, context, ids, body, current); }
    catch (error) {
      if (!(error instanceof AppError && error.code === "OFFICIAL_SUBMISSION_UNKNOWN")) throw error;
      current(); return null;
    }
    current();
    const bindingDigest = officialResolutionReverificationBindingDigest(job, receiptReverificationHash);
    if (!bindingDigest) return null;
    const proof: OfficialResolutionReverification = { version: 1, kind: "independent-resolution-case-task-detail", queryApiCode: "task_detail",
      originalErrorCode: "OFFICIAL_SUBMISSION_UNKNOWN", checkedAt: new Date().toISOString(), taskId: ids.taskId,
      projectId: context.project_id, contextSessionId: context.avp_session_id, modelVariant: body.model_variant, actor: attempt.actor,
      requestDigest: attempt.requestDigest, bindingDigest, detailDigest: receiptReverificationHash(JSON.stringify(detail)),
      sentResolution: body.resolution, returnedResolution: input.resolution, verifiedInputKeys: keys };
    const receipt = { ...accepted, resolutionReverification: proof };
    const verifiedJob = { ...job, parameters: { ...job.parameters, officialReceipt: receipt,
      officialAttempt: { ...attempt, state: "accepted" } } };
    return verifiedOfficialResolutionReverification(verifiedJob, receiptReverificationHash) ? receipt : null;
  }

  /** Restore only an in-memory Omni content-readback proof after restart.
   * The durable request/digest is never rewritten. An original portrait ID is
   * mandatory; neither an asset filename, URL nor a name can discover it. */
  private async reverifiedOmniReadbackBody(context: OfficialContext, attempt: JsonObject, assertCurrent: () => void): Promise<JsonObject> {
    const body = attempt.body;
    if (body?.model_variant !== "omnihuman-2.0:img2video" || !Array.isArray(body.image)
      || !body.image.some((item: JsonObject) => item?.source_asset_id)) return body;
    const original = body.image[0];
    const history = Array.isArray(attempt.historyMaterials) ? attempt.historyMaterials.filter((item: JsonObject) => item?.slot === "image") : [];
    if (body.image.length !== 1 || !original || typeof original !== "object" || Array.isArray(original)
      || Object.keys(original).length !== 2 || typeof original.source_asset_id !== "string" || typeof original.thumbnail_url !== "string"
      || history.length !== 1 || history[0].kind !== "image" || typeof history[0].portraitId !== "string"
      || !/^portrait-[\w-]+$/.test(history[0].portraitId) || history[0].sourceAssetId !== original.source_asset_id) {
      throw new AppError("OFFICIAL_SUBMISSION_UNKNOWN", "原 OmniHuman 角色来源编号或冻结资产记录不完整，未按名称或图片地址猜测来源；原任务保留，未重新提交");
    }
    assertCurrent();
    const values = await this.verifyGenerationPortraits(context, body.model_variant,
      [{ slot: "image", kind: "image", value: { portrait_id: history[0].portraitId } }], assertCurrent);
    assertCurrent();
    const verified = values.get(history[0].portraitId);
    if (!verified || verified.source_asset_id !== original.source_asset_id || verified.thumbnail_url !== original.thumbnail_url) {
      throw new AppError("OFFICIAL_PORTRAIT_BINDING_CHANGED", "原 OmniHuman 角色资产与当前官方记录不一致，未用新图片解释旧任务；原回执保留，未上传或重新提交");
    }
    return { ...body, image: [verified] };
  }

  private async readKnownReceipt(jobId: string, diagnostic: boolean, guard: () => void): Promise<Job | null> {
    guard();
    const job = this.service.getJob(jobId), attempt = job.parameters.officialAttempt as JsonObject | undefined;
    if (job.parameters.officialReceipt) return job;
    const evidence = attempt?.returnedIdEvidence as JsonObject | undefined;
    if (!attempt || !evidence || !Number.isSafeInteger(evidence.taskId) || evidence.taskId <= 0) return null;
    const fail = (message: string): never => { throw new AppError("OFFICIAL_SUBMISSION_UNKNOWN", `${message}；只读核对已停止，未重提生成`); };
    const active = attempt.apiCode === "generation_submit";
    if (attempt.apiCode !== undefined && !["generation_submit", "t2v_session_task_create"].includes(attempt.apiCode)
      || active && evidence.apiCode !== "generation_submit" || !active && evidence.apiCode === "generation_submit") fail("原提交协议与回执证据不一致");
    if (this.busy) throw new AppError("OFFICIAL_BUSY", "官方通道忙，请稍后核对原任务");
    if (job.kind !== "generation" || job.parameters.executionEngine !== "official-mcp" || attempt.state !== "sending"
      || !["needs-human", "needs-login", "failed"].includes(job.status) || job.platformTaskId !== `official-pending:${job.id}`
      || (diagnostic ? attempt.receiptRejected !== true : attempt.receiptRejected) || evidence.rejected || evidence.invalidEventIds
      || evidence.legacyAvpEventId !== undefined && evidence.eventId !== undefined && evidence.legacyAvpEventId !== evidence.eventId) fail("原提交仍在执行、已停止或返回了矛盾证据");
    if (active && (evidence.avpEventId !== undefined || evidence.legacyAvpEventId !== undefined
      || evidence.eventId !== undefined && (!Number.isSafeInteger(evidence.eventId) || evidence.eventId <= 0))) fail("新协议原事件编号无效");
    const ids = active ? { taskId: evidence.taskId, ...(evidence.eventId !== undefined ? { eventId: evidence.eventId } : {}) }
      : officialCreateIds({ data: { id: evidence.eventId ?? evidence.legacyAvpEventId, avp_event_id: evidence.avpEventId, data: { base_task_id: evidence.taskId } } });
    if (attempt.returnedIds && ["taskId", "eventId", "avpEventId"].some(key => attempt.returnedIds[key] !== ids[key as keyof typeof ids])) fail("已保存的原任务编号冲突");
    if (!attempt.body || typeof attempt.body !== "object" || Array.isArray(attempt.body)
      || typeof attempt.contextRef !== "string" || !attempt.contextRef || attempt.contextRef.length > 8192 || /[\r\n]/.test(attempt.contextRef)) fail("原提交的请求或上下文缺失");
    const context: OfficialContext = { context_ref: attempt.contextRef, project_id: attempt.projectId, avp_session_id: attempt.sessionId };
    const target = generationTargetIdentity(job.parameters.platformUrl);
    const digest = crypto.createHash("sha256").update(JSON.stringify({ project: context.project_id, session: context.avp_session_id,
      ...(active ? { apiCode: "generation_submit" } : {}), body: attempt.body })).digest("hex");
    if (!target || target.projectId !== context.project_id || target.sessionId !== context.avp_session_id || attempt.requestDigest !== digest) fail("原项目、上下文或冻结请求不一致");
    const credential = this.oauth.store.read();
    if (!credential || this.oauth.connecting || !this.read(ENABLED_KEY, true)) throw new AppError("OFFICIAL_AUTH_REQUIRED", "请先恢复原官方连接，再只读核对原任务");
    const actor = crypto.createHash("sha256").update(credential.clientId).digest("hex");
    if (attempt.actor !== actor) throw new AppError("OFFICIAL_RESULT_IDENTITY_MISMATCH", "原提交身份不一致，未换身份认领任务");
    const fingerprint = JSON.stringify(attempt);
    const reverifyResolution = diagnostic && isOfficialResolutionReverificationCandidate(job, receiptReverificationHash);
    const reverifyBinding = reverifyResolution ? officialResolutionReverificationBindingDigest(job, receiptReverificationHash) : null;
    const current = () => {
      guard();
      const latest = this.service.getJob(jobId), login = this.oauth.store.read();
      if (latest.status !== job.status || latest.platformTaskId !== job.platformTaskId || latest.parameters.officialReceipt
        || JSON.stringify(latest.parameters.officialAttempt) !== fingerprint || !login || this.oauth.connecting
        || crypto.createHash("sha256").update(login.clientId).digest("hex") !== actor || !this.read(ENABLED_KEY, true)) fail("核对期间原任务或连接已变化");
      if (reverifyResolution && (!isOfficialResolutionReverificationCandidate(latest, receiptReverificationHash)
        || officialResolutionReverificationBindingDigest(latest, receiptReverificationHash) !== reverifyBinding)) fail("独立核实期间原请求、素材、目标或核实资格已变化");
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
      const readbackBody = active || diagnostic && !reverifyResolution ? attempt.body : await this.reverifiedOmniReadbackBody(context, attempt, current);
      const queryApiCode = active ? "task_status_query" : "task_detail";
      const document = await this.apiDocs(queryApiCode, context), body = { project_id: context.project_id, task_ids: [ids.taskId] };
      current();
      const properties = officialRequestProperties(document.request_schema);
      if (document.operation !== "query" || !properties || !Object.keys(body).every(key => Object.hasOwn(properties, key))
        || validateOfficialRequest(document.request_schema, body)) fail("官方原任务详情契约不兼容");
      let detail = await this.transport.callTool("blue_exec_api", { api_code: queryApiCode, body, context_ref: context.context_ref });
      current();
      if (active) detail = readActiveGenerationTaskResult(detail, { body: diagnostic
        ? { project_id: context.project_id, avp_session_id: context.avp_session_id, model: attempt.modelVariant } : attempt.body,
      modelVariant: attempt.modelVariant, context, ids }).result;
      if (diagnostic) {
        // Empty expected input validates exact task/state/project/event only;
        // contradictory input is then reported, not interpreted as acceptance.
        if (active) verifyActiveGenerationTaskReceipt(detail, { body: { project_id: context.project_id,
          avp_session_id: context.avp_session_id, model: attempt.modelVariant }, modelVariant: attempt.modelVariant, context, ids });
        else verifyOfficialTaskDetailReceipt(detail, context, ids, {}, current);
        const inspection: OfficialReceiptInspection = { taskId: ids.taskId, status: String(detail.data[0].status).toUpperCase(),
          checkedAt: new Date().toISOString(), receiptStillRejected: true,
          mismatches: officialInputMismatches(detail.data[0].input_params, attempt.body),
          optionMismatch: verifiedOptionReadbackFailure(attempt.requiredReadback ?? {}, detail, "task-detail") === "contradictory",
          materialMismatch: officialOrderedMaterialReadbackFailure(attempt.body, detail, "task-detail") === "contradictory" };
        const independentlyVerified = reverifyResolution
          ? this.independentlyReverifiedResolutionReceipt(job, detail, context, ids, readbackBody, current) : null;
        if (independentlyVerified) {
          current();
          return this.service.database.transaction(() => {
            current();
            const restored = this.patch(jobId, { officialReceipt: independentlyVerified,
              officialAttempt: { ...attempt, state: "accepted", independentlyReverifiedAt: independentlyVerified.resolutionReverification.checkedAt } }, {
              status: "running", platformTaskId: `official:${ids.taskId}`, platformExecutionId: String(ids.taskId), automationStage: "submitted",
              recoveryState: "none", nextRetryAt: null, lastRecoveryCode: null, errorCode: null, errorMessage: null, requiresHumanReason: null,
              progressLabel: "已完整独立核实原任务；历史校验记录保留，未重新生成", lastCheckedAt: independentlyVerified.resolutionReverification.checkedAt,
            });
            this.service.addJobEvent(jobId, "info", "OFFICIAL_RESOLUTION_RECEIPT_REVERIFIED",
              "按原任务编号完整独立核实项目、模型、全部已发送输入及素材和选项；原创建回执的拒绝记录仍保留，未重新上传、授权或提交生成", { taskId: ids.taskId });
            return restored;
          });
        }
        current();
        return this.patch(jobId, { officialReceiptInspection: inspection }, { lastCheckedAt: inspection.checkedAt });
      }
      const accepted = active ? verifyActiveGenerationTaskReceipt(detail, { body: attempt.body, modelVariant: attempt.modelVariant, context, ids })
        : verifyOfficialTaskDetailReceipt(detail, context, ids, attempt.body, current);
      if (verifiedOptionReadbackFailure(attempt.requiredReadback ?? {}, detail, "task-detail")
        || officialOrderedMaterialReadbackFailure(readbackBody, detail, "task-detail")) fail("原任务详情尚未唯一确认所选联网、审核、均衡、格式或素材顺序，原任务号保留");
      current();
      return this.service.database.transaction(() => {
        current();
        const restored = this.patch(jobId, { officialReceipt: accepted, officialAttempt: { ...attempt, returnedIds: ids, state: "accepted", recoveredAt: new Date().toISOString() } }, {
          status: "running", platformTaskId: `official:${ids.taskId}`, platformExecutionId: String(ids.taskId), automationStage: "submitted",
          recoveryState: "none", nextRetryAt: null, errorCode: null, errorMessage: null, requiresHumanReason: null,
          progressLabel: "已按原任务编号找回官方回执，未重新生成", lastCheckedAt: new Date().toISOString(),
        });
        this.service.addJobEvent(jobId, "info", "OFFICIAL_KNOWN_RECEIPT_RECOVERED", "按原 CREATE 已返回的任务编号只读找回回执；Pro 保存创作记录，不要求官网对话卡片，没有上传或重复扣费", { taskId: ids.taskId });
        if (officialOmniImageContentReadback(readbackBody, detail, "task-detail")) this.service.addJobEvent(jobId, "info", "OFFICIAL_OMNI_IMAGE_CONTENT_READBACK",
          "按原角色来源编号只读核实资产后，官方参考图片 URL 与原冻结图片内容及顺序一致；未宣称任务详情回显了资产编号，未修改原请求或重新生成");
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
    if (attempt?.receiptRejected && !verifiedOfficialResolutionReverification(job, receiptReverificationHash)) {
      throw new AppError("OFFICIAL_SUBMISSION_UNKNOWN", "原任务拒绝记录缺少完整独立核实证明，未把后来的结果当作原任务产物");
    }
    if (!credential || this.oauth.connecting) throw new AppError("OFFICIAL_AUTH_REQUIRED", "请先恢复原官方连接，再查询任务结果");
    const actor = crypto.createHash("sha256").update(credential.clientId).digest("hex");
    if (job.kind !== "generation" || job.status !== "running" || job.parameters.executionEngine !== "official-mcp" || attempt?.state !== "accepted" || attempt.actor !== actor) throw new AppError("OFFICIAL_RESULT_IDENTITY_MISMATCH", "原任务未正式接收或原连接身份不可核对，未换身份查询结果");
    if (job.platformTaskId !== `official:${receipt.taskId}` || job.platformExecutionId != null && job.platformExecutionId !== String(receipt.taskId)) throw new AppError("OFFICIAL_TASK_MISMATCH", "本地任务编号与正式官方回执不一致，未关联其他任务结果");
    if (attempt.projectId !== receipt.projectId || attempt.sessionId !== contextSession) throw new AppError("OFFICIAL_CONTEXT_MISMATCH", "原任务回执与提交意图的项目或上下文不一致");
    if ((attempt.apiCode === "generation_submit") !== (receipt.apiCode === "generation_submit")) throw new AppError("OFFICIAL_TASK_MISMATCH", "原回执与冻结提交协议不一致，未更换查询通道");
    if (attempt.apiCode === "generation_submit") {
      const requestDigest = crypto.createHash("sha256").update(JSON.stringify({ project: receipt.projectId, session: contextSession,
        apiCode: "generation_submit", body: attempt.body })).digest("hex");
      if (attempt.requestDigest !== requestDigest || attempt.body?.model !== attempt.modelVariant || receipt.modelVariant !== attempt.modelVariant
        || attempt.returnedIds?.taskId !== receipt.taskId) throw new AppError("OFFICIAL_TASK_MISMATCH", "新接口原模型、请求摘要或任务编号与正式回执不一致，未查询其他结果");
    }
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
      const attempt = job.parameters.officialAttempt as JsonObject, active = attempt.apiCode === "generation_submit";
      const queryApiCode = active ? "task_status_query" : "task_detail";
      const doc = await this.apiDocs(queryApiCode, context);
      guard();
      if (doc.operation !== "query" || !doc.request_schema.properties?.task_ids || !doc.request_schema.properties?.project_id) throw new AppError("OFFICIAL_RESULT_QUERY_UNSUPPORTED", "官方生成任务详情契约不可验证，未猜测结果字段");
      let result = await this.api(queryApiCode, { task_ids: [receipt.taskId], project_id: receipt.projectId }, context, guard);
      guard();
      if (active) result = readActiveGenerationTaskResult(result, { body: attempt.body, modelVariant: attempt.modelVariant, context,
        ids: { taskId: receipt.taskId, ...(receipt.eventId !== undefined ? { eventId: receipt.eventId } : {}) } }).result;
      if (job.parameters.draftUpgrade) {
        if (!active && verifiedOptionReadbackFailure(attempt.requiredReadback ?? {}, result, "task-detail")) throw new AppError("DRAFT_UPGRADE_RESULT_MISMATCH", "升级任务尚未确认原样片关联与目标分辨率，未将普通结果标为高清升级完成");
        if (active) {
          const source = job.parameters.draftUpgrade as JsonObject, input = result.data?.[0]?.input_params;
          const fields = { is_final_from_draft: true, original_task_id: source.sourceTaskId, resolution: "1080p" };
          if (!isKling45DraftVariant(attempt.modelVariant) || source.resolution !== "1080p" || !input || typeof input !== "object"
            || Object.entries(fields).some(([key, value]) => input[key] !== value
              && !(key === "resolution" && isExactOfficialResolutionCaseVariant(value, input[key]))) || input.is_draft === true) {
            if (result.data?.[0]?.status === "FAIL") return parseOfficialTaskResult(job, receipt, result, running).outcome;
            if (result.data?.[0]?.status !== "SUCCESS") return { ...running, progressLabel: "官方样片转正处理中，等待原样片关联核实" };
            throw new AppError("DRAFT_UPGRADE_RESULT_MISMATCH", "官方尚未确认原可灵样片关联及1080P正式片参数，未把其他视频标为升级结果");
          }
        }
      }
      const parsed = parseOfficialTaskResult(job, receipt, result, running);
      if (parsed.outputs) this.patch(job.id, { officialOutputs: parsed.outputs });
      return parsed.outcome;
    } finally { this.busy = false; }
  }
}
