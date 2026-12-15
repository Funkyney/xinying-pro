import { createHash } from "node:crypto";
import { z } from "zod";
import type { XinyingService } from "../../core/service";
import type { AiConversation, AiGenerationConversationInput, AiGenerationTarget, AiGenerationTargetState, AiGenerationTargetRebindInput } from "../../shared/ai-contracts";
import type { AiGenerationPlanService } from "./generation-plan";
import type { OfficialMcpProject, OfficialMcpProjectPage, PlatformConversation, Project } from "../../shared/contracts";
import { redactAiError } from "./security";
import { AiStore } from "./store";
import { establishedOfficialWorkspace } from "../../shared/platform-workspace-groups";
import { platformProjectGroups } from "../../shared/platform-project-groups";
import { generationRequestIdentity } from "../../shared/generation-receipt-target";

export const aiGenerationConversationSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("select"), sessionId: z.string().trim().min(1).max(512), expectedRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1) }).strict(),
  z.object({ action: z.literal("new"), requestId: z.string().uuid(), expectedRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1) }).strict(),
]);
export interface AiGenerationTargetGateway {
  cachedConversations?(project: Project): PlatformConversation[];
  conversations(project: Project): Promise<PlatformConversation[]>;
  /** Resolve/create remotely, but DO NOT mutate the shared local Project. */
  open(project: Project, sessionId?: string): Promise<AiGenerationTarget>;
  directory?: {
    projects(query: string, page: number): Promise<OfficialMcpProjectPage>;
    /** Only a fresh, authenticated choice observed by the official service. */
    selection(contextRef: string): OfficialMcpProject;
    /** Opaque local authorization scope; never a token or official user ID. */
    accountScope?(): string | undefined;
  };
}
export function projectGenerationTarget(project: Pick<Project, "id" | "name" | "platformUrl" | "platformProjectId" | "platformWorkspaceId">): AiGenerationTarget {
  let url: URL;
  try { url = new URL(project.platformUrl); } catch { throw new Error("项目尚未绑定心影，请先选择项目与对话"); }
  const remoteProjectId = url.searchParams.get("projectId") ?? "";
  if (url.protocol !== "https:" || !["blueaivideo.com", "www.blueaivideo.com"].includes(url.hostname) || url.port || url.username || url.password || !remoteProjectId || !project.platformProjectId || !project.platformWorkspaceId) throw new Error("心影项目绑定无效，请先重新选择项目与对话");
  return { localProjectId: project.id, name: project.name, workspaceId: project.platformWorkspaceId, catalogProjectId: project.platformProjectId,
    remoteProjectId, sessionId: url.searchParams.get("sessionId") ?? "", platformUrl: project.platformUrl };
}
const maybeTarget = (project: Parameters<typeof projectGenerationTarget>[0]): AiGenerationTarget | null => { try { return projectGenerationTarget(project); } catch { return null; } };
export const sameGenerationTarget = (a: AiGenerationTarget | null, b: AiGenerationTarget | null): boolean =>
  a === null || b === null ? a === b : a.localProjectId === b.localProjectId && a.workspaceId === b.workspaceId && a.catalogProjectId === b.catalogProjectId && a.remoteProjectId === b.remoteProjectId && a.sessionId === b.sessionId && a.platformUrl === b.platformUrl;

/** Migrate lazily. Existing proposals, not a subsequently switched workbench,
 * are authoritative for an old AI conversation's already-selected target. */
export function pinnedGenerationConversation(store: AiStore, core: XinyingService, id: string): AiConversation {
  const conversation = store.getConversation(id);
  if (conversation.generationTarget !== undefined) return conversation;
  let target: AiGenerationTarget | null = store.generationPlan(id)?.target ?? null;
  if (!target && conversation.projectId) {
    try { target = maybeTarget(core.getProject(conversation.projectId)); } catch { /* Deleted project remains visibly unbound. */ }
  }
  return store.update(id, { generationTarget: target, targetRevision: conversation.targetRevision ?? 0 });
}

/** Human-only target changes. No model tool can select projects or sessions. */
export class AiGenerationTargetService {
  private gateway?: AiGenerationTargetGateway;
  private operation: Promise<AiGenerationTargetState> | null = null;
  private sharedOperation: Promise<unknown> | null = null;
  private readonly reads = new Set<Promise<unknown>>();
  private closing = false;
  constructor(private readonly store: AiStore, private readonly core: XinyingService, private readonly assertIdle: () => void = () => undefined) {
    store.database.migrateSchema("ai-generation-target", () => store.database.db.exec(`CREATE TABLE IF NOT EXISTS ai_generation_target_requests (
      request_id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, project_id TEXT NOT NULL,
      revision INTEGER NOT NULL, status TEXT NOT NULL, message TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS ai_generation_target_requests_project ON ai_generation_target_requests(project_id, status);
      CREATE INDEX IF NOT EXISTS idx_jobs_ai_target_pending ON jobs(project_id, status);`));
    store.database.db.prepare("UPDATE ai_generation_target_requests SET status = 'unknown', message = 'APP 已重启，新建会话的回执待核对；请先刷新并选择已有会话，不自动重复新建' WHERE status = 'running'").run();
  }
  configure(gateway: AiGenerationTargetGateway): void { this.gateway = gateway; }
  isBusy(): boolean { return Boolean(this.operation || this.sharedOperation); }
  /** Serialize human project/session selection against AI tools and submits. */
  async sharedSelection<T>(action: () => Promise<T>): Promise<T> {
    if (this.closing || this.isBusy()) throw Error("正在切换生成目标，请等待回执");
    this.assertIdle();
    if (this.store.database.db.prepare("SELECT 1 FROM jobs WHERE status IN ('queued','submitting') LIMIT 1").get()
      || this.store.database.db.prepare("SELECT 1 FROM ai_generation_target_requests WHERE status='running' LIMIT 1").get()
      || this.store.database.db.prepare("SELECT 1 FROM ai_generation_submissions WHERE status='running' LIMIT 1").get()) throw Error("正在提交任务，请等待提交回执后再切换项目；无需等待成片");
    const operation = Promise.resolve().then(action); this.sharedOperation = operation;
    try {
      const result = await operation;
      const selected = this.core.currentGenerationProject();
      // A successful human selection of a verified existing context settles
      // only old session-creation intents. Never retry or alter paid jobs.
      if (selected && maybeTarget(selected)?.sessionId) this.store.database.db.prepare("UPDATE ai_generation_target_requests SET status='resolved', message='已通过共享项目选择核实当前 MCP 会话，未重复新建' WHERE project_id=? AND status='unknown'").run(selected.id);
      return result;
    } finally { if (this.sharedOperation === operation) this.sharedOperation = null; }
  }
  followCurrent(id: string, input: Omit<AiGenerationTargetRebindInput, "target">, plans: AiGenerationPlanService): AiGenerationTargetState {
    const project = this.core.currentGenerationProject();
    if (!project) return this.state(id);
    return this.rebindCurrent(id, { ...input, target: projectGenerationTarget(project) }, plans, true);
  }
  state(id: string, selectedProjectId?: string): AiGenerationTargetState {
    const conversation = pinnedGenerationConversation(this.store, this.core, id);
    let workbenchTarget: AiGenerationTarget | null = null;
    if (conversation.projectId) { try { workbenchTarget = maybeTarget(this.core.getProject(conversation.projectId)); } catch { /* Show deleted binding. */ } }
    const pending = conversation.projectId ? this.store.database.db.prepare("SELECT request_id, message FROM ai_generation_target_requests WHERE project_id = ? AND status IN ('running', 'unknown') ORDER BY rowid DESC LIMIT 1").get(conversation.projectId) as { request_id: string; message: string } | undefined : undefined;
    let cachedConversations: PlatformConversation[] = [];
    if (conversation.projectId && workbenchTarget) cachedConversations = (this.gateway?.cachedConversations?.(this.core.getProject(conversation.projectId)) ?? []).filter(item => item.projectId === workbenchTarget.catalogProjectId && item.id);
    let selectedTarget: AiGenerationTarget | null = null;
    if (selectedProjectId) { try { selectedTarget = maybeTarget(this.core.getProject(selectedProjectId)); } catch { /* Deleted selection is unavailable. */ } }
    return { conversation, target: conversation.generationTarget ?? null, workbenchTarget,
      ...(selectedProjectId ? { selectedTarget } : {}),
      matchesWorkbench: sameGenerationTarget(conversation.generationTarget ?? null, workbenchTarget), revision: conversation.targetRevision ?? 0,
      // A selector must not hydrate every project's large prompt/media state.
      projects: (this.store.database.db.prepare("SELECT id, name, platform_url AS platformUrl, platform_project_id AS platformProjectId, platform_workspace_id AS platformWorkspaceId FROM projects ORDER BY updated_at DESC").all() as Array<Parameters<typeof projectGenerationTarget>[0]>)
        .map(project => ({ id: project.id, name: project.name, bound: Boolean(maybeTarget(project)) })),
      pendingCreation: pending ? { requestId: pending.request_id, message: pending.message } : null, cachedConversations,
      officialDirectoryAvailable: Boolean(this.gateway?.directory) };
  }
  /** Explicit human adoption of an already-bound local MCP target. No remote
   * context switch, task mutation, upload, retry or new session. Old batches
   * retain their immutable target even if their receipts remain unresolved. */
  rebindCurrent(id: string, input: AiGenerationTargetRebindInput, plans: AiGenerationPlanService, sharedFollow = false): AiGenerationTargetState {
    if (this.closing || this.isBusy() || this.reads.size) throw Error("项目会话仍在处理中，请稍后绑定");
    this.assertIdle();
    const state = this.state(id), previous = this.store.generationPlan(id);
    if (state.revision !== input.expectedRevision || (previous?.revision ?? 0) !== input.expectedPlanRevision) throw Error("对话绑定或方案已变化，请刷新后再绑定；原内容保留");
    const project = this.core.getProject(input.target.localProjectId), target = projectGenerationTarget(project);
    if ((!target.sessionId && !sharedFollow) || !sameGenerationTarget(target, input.target)) throw Error("所选 MCP 项目或会话已变化，请重新选择；未改绑");
    if (this.store.database.db.prepare("SELECT 1 FROM ai_generation_target_requests WHERE project_id = ? AND status IN ('running', 'unknown') LIMIT 1").get(project.id)) throw Error("此项目有新建会话回执待核对，请先核对后再绑定");
    for (const projectId of new Set([state.conversation.projectId, project.id].filter(Boolean))) {
      if (this.store.pendingSubmissions(projectId!).some(item => item.status === "running") || this.store.database.db.prepare("SELECT 1 FROM jobs WHERE project_id = ? AND status IN ('queued', 'submitting') LIMIT 1").get(projectId)) throw Error("项目正在提交，请等待提交回执后再绑定；无需等待成片");
    }
    if (sameGenerationTarget(state.target, target) && !input.plan && (!previous || previous.targetRevision === state.revision)) return { ...this.state(id, project.id), generationPlan: previous };
    return this.store.database.transaction(() => {
      this.store.update(id, { projectId: project.id, generationTarget: target, targetRevision: state.revision + 1 });
      // Revalidate every source, model and project-scoped portrait before
      // committing. A failure rolls back BOTH binding and proposal, retaining
      // the original chat, permissions, pending batches and recovery drafts.
      const proposal = input.plan ?? (previous ? { prompt: previous.manifest.prompt, count: previous.manifest.count,
        materials: previous.manifest.materials, settings: previous.manifest.settings } : undefined);
      let generationPlan: ReturnType<AiGenerationPlanService["save"]> | null = null;
      try {
        generationPlan = proposal ? this.store.database.transaction(() => plans.save(id, proposal, input.expectedPlanRevision)) : null;
      } catch (error) {
        if (!sharedFollow) throw error;
        // Following the global selection must not lock the entire chat when
        // an old source has disappeared or a portrait belongs to another
        // project. Keep the original proposal/recovery edits verbatim. Its
        // old targetRevision prevents submission until it is repaired/saved.
        return { ...this.state(id, project.id), planSyncError: redactAiError(error, [this.store.settings().apiKey]) };
      }
      return { ...this.state(id, project.id), generationPlan };
    });
  }
  private available(id: string, revision: number, projectId?: string | null, owned = false, localAdoption?: AiGenerationTarget): AiGenerationTargetState {
    if (this.closing) throw new Error("APP 正在退出，未切换目标");
    if ((this.operation && !owned) || this.sharedOperation) throw new Error("正在处理项目会话，请等待回执；不会重复新建");
    if (this.reads.size && !owned) throw new Error("正在读取会话或项目，请等待查询结束再切换目标");
    this.assertIdle();
    const state = this.state(id);
    if (state.revision !== revision) throw new Error("生成目标已变化，请重新查看后选择");
    if (localAdoption && (!sameGenerationTarget(localAdoption, state.workbenchTarget) || state.pendingCreation)) throw new Error("工作台会话已变化，未采用旧绑定");
    for (const value of new Set([state.conversation.projectId, projectId].filter(Boolean))) {
      if (this.store.pendingSubmissions(value!).length) throw new Error("此项目有执行中或回执待核对的提交，不能切换生成目标，请先核对原任务");
      const jobs = this.store.database.db.prepare("SELECT status, json_extract(parameters_json, '$.platformUrl') AS platformUrl FROM jobs WHERE project_id = ? AND status IN ('queued', 'submitting', 'needs-login', 'needs-human')").all(value!) as Array<{ status: string; platformUrl: unknown }>;
      if (jobs.some(job => {
        // Only adopting the already-current workbench binding is local-only.
        // Old paused jobs in a provably different remote target must not require
        // cancelling/replaying them. Active, same-session or ambiguous jobs
        // still block. Actual remote context switches keep the strict guard.
        if (!localAdoption || value !== localAdoption.localProjectId || job.status === "queued" || job.status === "submitting") return true;
        try {
          if (typeof job.platformUrl !== "string") return true;
          const url = new URL(job.platformUrl); const session = url.searchParams.get("sessionId"), remote = url.searchParams.get("projectId");
          return url.protocol !== "https:" || !["blueaivideo.com", "www.blueaivideo.com"].includes(url.hostname) || Boolean(url.port || url.username || url.password)
            || url.searchParams.getAll("projectId").length !== 1 || url.searchParams.getAll("sessionId").length !== 1
            || !remote?.trim() || remote !== remote.trim() || !session?.trim() || session !== session.trim()
            || (remote === localAdoption.remoteProjectId && session === localAdoption.sessionId);
        } catch { return true; }
      })) throw new Error("项目仍有待处理任务，请先处理原任务再切换会话");
    }
    return state;
  }
  selectProject(id: string, projectId: string | null, revision: number): AiGenerationTargetState {
    const state = this.available(id, revision, projectId);
    const project = projectId ? this.core.getProject(projectId) : null;
    if (state.conversation.projectId === projectId) return state; // Not implicit permission to adopt a different session.
    this.store.update(id, { projectId, generationTarget: project ? maybeTarget(project) : null, targetRevision: revision + 1 });
    return this.state(id);
  }
  projects(id: string, query = "", page = 1): Promise<OfficialMcpProjectPage> {
    if (this.closing) return Promise.reject(new Error("APP 正在退出，未查询项目"));
    if (this.operation) return Promise.reject(new Error("正在处理项目会话，请等待回执再查询"));
    if (typeof query !== "string" || query.length > 200 || !Number.isSafeInteger(page) || page < 1 || page > 10000) return Promise.reject(new Error("项目搜索条件或页码无效"));
    const directory = this.gateway?.directory;
    if (!directory) return Promise.reject(new Error("官方项目目录尚未就绪，请先连接官方心影"));
    const before = this.state(id);
    const done = Promise.resolve().then(() => directory.projects(query.trim(), page)).then(result => {
      if (this.closing) throw new Error("APP 正在退出，未返回旧项目列表");
      const current = this.state(id);
      if (current.revision !== before.revision || current.conversation.projectId !== before.conversation.projectId) throw new Error("生成目标已变化，未使用旧项目列表");
      return result;
    }).finally(() => this.reads.delete(done));
    this.reads.add(done); return done;
  }
  /** Human-only, synchronous local import. Never switch remote context, adopt
   * a guessed session, change the global catalog selection, or create a task. */
  selectOfficialProject(id: string, contextRef: string, revision: number): AiGenerationTargetState {
    this.available(id, revision);
    if (typeof contextRef !== "string" || !contextRef || contextRef.length > 8192 || /[\r\n]/.test(contextRef)) throw new Error("官方项目选择无效，请重新查询");
    const directory = this.gateway?.directory;
    if (!directory) throw new Error("官方项目目录尚未就绪，请先连接官方心影");
    const choice = directory.selection(contextRef);
    if (choice.contextRef !== contextRef || !choice.projectId?.trim() || !choice.projectName?.trim() || (!choice.teamId && !choice.groupId)) throw new Error("官方目录缺少项目或所属空间标识，未猜测绑定");
    const locals = (this.store.database.db.prepare("SELECT id, name, platform_url AS platformUrl, platform_project_id AS platformProjectId, platform_workspace_id AS platformWorkspaceId FROM projects").all() as Array<Parameters<typeof projectGenerationTarget>[0]>).filter(project => {
      try { const url = new URL(project.platformUrl); return url.protocol === "https:" && ["blueaivideo.com", "www.blueaivideo.com"].includes(url.hostname) && !url.port && !url.username && !url.password && url.searchParams.get("projectId") === choice.projectId; } catch { return false; }
    });
    if (locals.length > 1) throw new Error("此官方项目有多个本地草稿，请从本地项目中明确选择，不自动合并");
    const local = locals[0], localTarget = local ? maybeTarget(local) : null;
    if (local && !localTarget) throw new Error("对应本地项目的官网绑定不完整，请先核对原绑定，未覆盖草稿");
    if (local) this.available(id, revision, local.id);
    const catalog = this.core.getPlatformCatalog();
    const matches = catalog.projects.filter(project => project.remoteId === choice.projectId || generationRequestIdentity(project.homeUrl)?.projectId === choice.projectId);
    const group = matches.length ? platformProjectGroups(catalog).find(item => matches.every(project => item.projectIds.includes(project.id))) : undefined;
    if (matches.length > 1 && !group || matches.some(item => item.remoteId && item.remoteId !== choice.projectId
      || item.homeUrl && generationRequestIdentity(item.homeUrl)?.projectId !== choice.projectId)) throw new Error("官方项目在本地目录中存在多个或冲突标识，请先核对目录");
    const original = localTarget ? catalog.projects.find(item => item.id === localTarget.catalogProjectId) : group?.entries.find(item => item.id === group.id) ?? matches[0];
    if (localTarget && ((matches[0] && matches[0].id !== localTarget.catalogProjectId && !group?.projectIds.includes(localTarget.catalogProjectId)) || (original && (original.workspaceId !== localTarget.workspaceId || (original.remoteId && original.remoteId !== choice.projectId))))) throw new Error("本地草稿与目录的项目或空间标识冲突，未重写原绑定，请先核对目录");
    if (localTarget && original?.homeUrl) {
      let home: URL; try { home = new URL(original.homeUrl); } catch { throw new Error("原目录项目网址无效，未覆盖原绑定"); }
      if (home.searchParams.get("projectId") && home.searchParams.get("projectId") !== choice.projectId) throw new Error("原目录项目网址与所选项目冲突，未覆盖原绑定");
    }
    const accountScope = directory.accountScope?.();
    const stamp = new Date().toISOString(), workspaceId = localTarget?.workspaceId
      || establishedOfficialWorkspace(catalog, choice.teamId, choice.groupId, accountScope) || choice.teamId || `official-private:${accountScope ? `${accountScope}:` : ""}${choice.groupId}`;
    if (original?.remoteTeamId && original.remoteTeamId !== choice.teamId || original?.remoteGroupId && original.remoteGroupId !== choice.groupId) throw new Error("官方项目所属团队或组织与原目录冲突，未覆盖原绑定");
    const project = original ? { ...original, remoteId: choice.projectId, remoteTeamId: choice.teamId, remoteGroupId: choice.groupId, available: true, lastSeenAt: stamp } : { id: localTarget?.catalogProjectId || choice.projectId, workspaceId, name: choice.projectName, shortId: choice.projectId.slice(0, 8), remoteId: choice.projectId, remoteTeamId: choice.teamId, remoteGroupId: choice.groupId,
      homeUrl: `https://blueaivideo.com/home?projectId=${encodeURIComponent(choice.projectId)}`, available: true, isCurrent: false, sortOrder: catalog.projects.length, lastSeenAt: stamp };
    if (!original && catalog.projects.some(item => item.id === project.id)) throw new Error("官方项目编号与本地目录冲突，未覆盖原项目");
    const existingWorkspace = catalog.workspaces.find(item => item.id === project.workspaceId);
    if (original && !existingWorkspace && !localTarget) throw new Error("原目录缺少项目空间，未猜测所属空间");
    const identity = existingWorkspace?.officialIdentity;
    if (identity && (identity.teamId !== choice.teamId || identity.groupId && identity.groupId !== choice.groupId
      || !choice.teamId && identity.accountScope && identity.accountScope !== accountScope)) {
      throw new Error("原空间的官方团队、组织或授权作用域与当前选择冲突，请先同步官方目录核实；未覆盖原绑定");
    }
    const workspace = existingWorkspace ? { ...existingWorkspace, available: true, lastSeenAt: stamp } : { id: workspaceId, name: choice.teamName || "个人空间", kind: choice.teamId ? "team" as const : "personal" as const,
      description: choice.groupName, available: true, isCurrent: false, sortOrder: catalog.workspaces.length, lastSeenAt: stamp,
      officialIdentity: { teamId: choice.teamId, groupId: choice.groupId, ...(accountScope ? { accountScope } : {}) } };
    const url = new URL("https://blueaivideo.com/avpAgent"); url.searchParams.set("projectId", choice.projectId);
    return this.store.database.transaction(() => {
      this.core.syncPlatformCatalog({ ...catalog, workspaces: existingWorkspace ? catalog.workspaces.map(item => item.id === workspace.id ? workspace : item) : [...catalog.workspaces, workspace],
        projects: original ? catalog.projects.map(item => item.id === project.id ? project : item) : [...catalog.projects, project], syncedAt: stamp });
      // Official-created local drafts may predate the catalog. Repair only
      // their missing catalog references; never overwrite their draft/session
      // or silently adopt a newer workbench session for the same AI target.
      if (local) return this.selectProject(id, local.id, revision);
      const created = this.core.createProject({ name: choice.projectName, platformUrl: url.toString(), platformProjectId: project.id, platformWorkspaceId: workspace.id });
      this.store.update(id, { projectId: created.id, generationTarget: projectGenerationTarget(created), targetRevision: revision + 1 });
      return this.state(id);
    });
  }
  private localAdoption(id: string, input?: AiGenerationConversationInput): AiGenerationTarget | undefined {
    const state = this.state(id);
    return input?.action === "select" && input.sessionId === state.workbenchTarget?.sessionId && !state.pendingCreation ? state.workbenchTarget : undefined;
  }
  confirmationToken(id: string, revision: number, input?: AiGenerationConversationInput): string {
    if (input && input.expectedRevision !== revision) throw new Error("生成目标版本不一致，未切换会话");
    const state = this.available(id, revision, undefined, false, this.localAdoption(id, input));
    if (!state.conversation.projectId) throw new Error("请先选择项目");
    return createHash("sha256").update(JSON.stringify({ revision, target: state.target, selection: input ?? null, project: this.projectVersion(this.core.getProject(state.conversation.projectId)) })).digest("hex");
  }
  conversations(id: string): Promise<PlatformConversation[]> {
    if (this.closing) return Promise.reject(new Error("APP 正在退出，未查询会话"));
    if (this.operation) return Promise.reject(new Error("正在切换或新建会话，请等待回执再刷新"));
    const done = this.readConversations(id).finally(() => this.reads.delete(done));
    this.reads.add(done); return done;
  }
  private async readConversations(id: string): Promise<PlatformConversation[]> {
    const state = this.state(id);
    if (!state.conversation.projectId) return [];
    const project = this.core.getProject(state.conversation.projectId); const target = projectGenerationTarget(project);
    const rows = new Map<string, PlatformConversation>();
    for (const item of state.cachedConversations ?? []) rows.set(item.id, item);
    for (const binding of [state.target, target]) if (binding?.sessionId && binding.remoteProjectId === target.remoteProjectId) rows.set(binding.sessionId, {
      id: binding.sessionId, projectId: target.catalogProjectId, title: binding.sessionId === state.target?.sessionId ? "此 AI 对话已绑定的心影会话" : "工作台当前会话", updatedAt: "", isCurrent: binding.sessionId === state.target?.sessionId,
    });
    if (this.gateway) {
      const loaded = await this.gateway.conversations(project);
      if (this.closing) throw new Error("APP 正在退出，未返回旧会话列表");
      const current = this.state(id);
      if (current.revision !== state.revision || current.conversation.projectId !== project.id) throw new Error("生成目标已变化，未使用旧项目的会话列表");
      for (const item of loaded) if (item.projectId === target.catalogProjectId && item.id) rows.set(item.id, item);
    }
    return [...rows.values()];
  }
  selectConversation(id: string, value: AiGenerationConversationInput, expectedToken?: string): Promise<AiGenerationTargetState> {
    const input = aiGenerationConversationSchema.parse(value);
    if (input.action === "new") {
      const previous = this.store.database.db.prepare("SELECT conversation_id, revision FROM ai_generation_target_requests WHERE request_id = ?").get(input.requestId) as { conversation_id: string; revision: number } | undefined;
      if (previous) {
        if (previous.conversation_id !== id || previous.revision !== input.expectedRevision) throw new Error("新建请求编号已用于其他操作，不会重复执行");
        return Promise.resolve(this.state(id));
      }
    }
    const adoption = this.localAdoption(id, input);
    const before = this.available(id, input.expectedRevision, undefined, false, adoption);
    if (expectedToken !== undefined && this.confirmationToken(id, input.expectedRevision, input) !== expectedToken) throw new Error("确认期间工作台或生成目标已变化，未切换会话，请重新查看");
    if (adoption) {
      // Human-confirmed pinning, not a remote selection: no gateway, no shared
      // Project update/history reset, no job changes, no old plan approval.
      if (!sameGenerationTarget(before.target, adoption)) this.store.update(id, { generationTarget: adoption, targetRevision: input.expectedRevision + 1 });
      return Promise.resolve(this.state(id));
    }
    if (!before.conversation.projectId || !this.gateway) throw new Error("请先选择已绑定心影的项目；会话通道尚未就绪");
    const project = this.core.getProject(before.conversation.projectId); const currentTarget = projectGenerationTarget(project);
    if (input.action === "new" && before.pendingCreation) throw new Error("有新建会话的回执待核对；先刷新并选择已有会话，不重复新建");
    if (input.action === "select" && !before.pendingCreation && input.sessionId === currentTarget.sessionId && sameGenerationTarget(before.target, currentTarget)) return Promise.resolve(before);
    const fingerprint = this.projectVersion(project);
    if (input.action === "new") this.store.database.db.prepare("INSERT INTO ai_generation_target_requests (request_id, conversation_id, project_id, revision, status, message) VALUES (?, ?, ?, ?, 'running', '正在新建会话，请等待回执')").run(input.requestId, id, project.id, input.expectedRevision);
    const done = Promise.resolve().then(async () => {
      try {
        const target = await this.gateway!.open(project, input.action === "select" ? input.sessionId : undefined);
        this.available(id, input.expectedRevision, project.id, true);
        if (this.projectVersion(this.core.getProject(project.id)) !== fingerprint) throw new Error("等待期间工作台或项目已变化，未覆盖当前内容；请刷新会话核对");
        const validated = projectGenerationTarget({ ...project, platformUrl: target.platformUrl, platformWorkspaceId: target.workspaceId, platformProjectId: target.catalogProjectId });
        if (target.localProjectId !== project.id || !sameGenerationTarget(validated, target) || target.remoteProjectId !== currentTarget.remoteProjectId || target.catalogProjectId !== currentTarget.catalogProjectId || target.workspaceId !== currentTarget.workspaceId || !target.sessionId || (input.action === "select" && target.sessionId !== input.sessionId) || (input.action === "new" && [currentTarget.sessionId, before.target?.sessionId].includes(target.sessionId))) throw new Error("心影未确认所选项目及会话编号，未更改本地绑定");
        this.store.database.transaction(() => {
          this.core.updateProject(project.id, { platformUrl: target.platformUrl, historySource: null });
          this.store.update(id, { generationTarget: target, targetRevision: input.expectedRevision + 1 });
          this.store.database.db.prepare("UPDATE ai_generation_target_requests SET status = 'resolved', message = '已由用户明确选择目标，未重新创建未知会话' WHERE project_id = ? AND status IN ('running', 'unknown')").run(project.id);
          if (input.action === "new") this.store.database.db.prepare("UPDATE ai_generation_target_requests SET status = 'completed', message = '已确认新会话，未生成' WHERE request_id = ?").run(input.requestId);
        });
        return this.state(id);
      } catch (error) {
        if (input.action === "new") this.store.database.db.prepare("UPDATE ai_generation_target_requests SET status = 'unknown', message = ? WHERE request_id = ?").run(`新建会话回执待核对：${redactAiError(error, [this.store.settings().apiKey])}；先刷新并选择已有会话，不自动重建`, input.requestId);
        throw error;
      }
    }).finally(() => { if (this.operation === done) this.operation = null; });
    this.operation = done;
    return done;
  }
  private projectVersion(project: Project): string { return createHash("sha256").update(JSON.stringify({ project, references: this.core.listReferences(project.id) })).digest("hex"); }
  async shutdown(): Promise<void> { this.closing = true; await Promise.all([this.sharedOperation?.catch(() => undefined), this.operation?.catch(() => undefined), ...[...this.reads].map(value => value.catch(() => undefined))]); }
}
