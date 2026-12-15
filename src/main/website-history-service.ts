import type { XinyingService } from "../core/service";
import { AppError } from "../core/errors";
import { OfficialHistoryBindings } from "../core/official-history-bindings";
import type { ConversationHistoryPage, PlatformConversation, WebsiteConversationDirectory, WebsiteHistoryStatus } from "../shared/contracts";
import { generationTargetIdentity } from "../shared/generation-receipt-target";
import { parseWebsiteGenerationHistory } from "./official-mcp/conversation-history";
import type { OfficialMcpService } from "./official-mcp/service";
import type { WebsiteHistoryQuery } from "./website-history-bridge";
import { editableWebsiteHistory } from "./website-history-draft";

const object = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);
const id = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{1,512}$/.test(v);
const count = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) >= 0;
const invalid = () => new AppError("WEBSITE_HISTORY_INVALID", "官网历史的项目、会话或分页数据无法核实；未把部分数据当作完整目录");
const timestamp = (v: unknown) => typeof v === "string" && Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : "";
const rethrowScopeError = (error: unknown) => {
  if (error instanceof AppError && ["WEBSITE_HISTORY_LOGIN_REQUIRED", "WEBSITE_HISTORY_ACCOUNT_CHANGED", "WEBSITE_HISTORY_TARGET_CHANGED"].includes(error.code)) throw error;
};

/** Explicit read-side integration. No adapter, clicks, upload, write endpoint,
 * switch_context or generation dependency. Cache partitions are website UID +
 * exact project; failures never become a cached empty-success result. */
export class WebsiteHistoryService {
  private readonly directories = new Map<string, { at: number; value: WebsiteConversationDirectory }>();
  private readonly pending = new Map<string, Promise<WebsiteConversationDirectory>>();
  constructor(private readonly core: XinyingService, private readonly read: (query: WebsiteHistoryQuery) => Promise<unknown>,
    private readonly official?: Pick<OfficialMcpService, "websiteHistoryReuseScope">) {}

  /** Independent of project directory availability and MCP authorization. No cached login claim. */
  async status(): Promise<WebsiteHistoryStatus> {
    let state: WebsiteHistoryStatus["state"];
    try { await this.user(); state = "authenticated"; }
    catch (cause) {
      state = cause instanceof AppError && cause.code === "WEBSITE_HISTORY_LOGIN_REQUIRED" ? "login-required" : "unknown";
    }
    return { state, checkedAt: new Date().toISOString() };
  }

  private scope(projectId: string) {
    if (!id(projectId)) throw invalid();
    const catalog = this.core.getPlatformCatalog(), project = catalog.projects.find(p => p.id === projectId && p.available);
    const workspace = catalog.workspaces.find(w => w.id === project?.workspaceId && w.available);
    if (!project || !workspace || !id(project.remoteId)) throw new AppError("WEBSITE_HISTORY_PROJECT_REQUIRED", "请先同步并选择官网项目，未按名称猜测项目");
    const stamp = JSON.stringify([project, workspace]);
    return { project, teamId: workspace.kind === "personal" ? "" : project.remoteTeamId, stamp, assertCurrent: () => {
      const current = this.core.getPlatformCatalog();
      if (JSON.stringify([current.projects.find(p => p.id === projectId), current.workspaces.find(w => w.id === workspace.id)]) !== stamp) throw new AppError("WEBSITE_HISTORY_TARGET_CHANGED", "项目目录已变化，请刷新；未采用旧目录结果");
    } };
  }
  private async user(): Promise<string> {
    const result = await this.read({ kind: "account" });
    if (!object(result) || typeof result.uid !== "string" || !/^[1-9]\d{0,19}$/.test(result.uid)) throw new AppError("WEBSITE_HISTORY_LOGIN_REQUIRED", "请先登录官网历史通道；MCP 授权不受影响");
    return result.uid;
  }
  private async unchanged(uid: string, assertCurrent: () => void) {
    assertCurrent();
    if (await this.user() !== uid) throw new AppError("WEBSITE_HISTORY_ACCOUNT_CHANGED", "官网历史账号已变化，未采用之前账号的数据或覆盖草稿");
    assertCurrent();
  }
  async conversations(projectId: string, force = false): Promise<WebsiteConversationDirectory> {
    if (typeof force !== "boolean") throw invalid();
    const scope = this.scope(projectId), uid = await this.user(); scope.assertCurrent();
    const key = JSON.stringify([uid, projectId, scope.stamp]), cached = this.directories.get(key);
    if (!force && cached && Date.now() >= cached.at && Date.now() - cached.at < 60_000) return structuredClone(cached.value);
    let pending = this.pending.get(key);
    if (!pending) {
      if (this.pending.size >= 4) throw new AppError("WEBSITE_HISTORY_BUSY", "已有官网对话查询进行中，请等待完成");
      pending = this.readDirectory(projectId, scope, uid, key).finally(() => this.pending.delete(key));
      this.pending.set(key, pending);
    }
    const value = await pending; scope.assertCurrent(); return structuredClone(value);
  }
  private async readDirectory(projectId: string, scope: ReturnType<WebsiteHistoryService["scope"]>, uid: string, cacheKey: string): Promise<WebsiteConversationDirectory> {
    const rows = new Map<string, PlatformConversation>();
    const branchRows = new Map<string, PlatformConversation>();
    const add = (values: unknown) => {
      if (!Array.isArray(values) || values.length > 1000) throw invalid();
      const pageIds = new Set<string>();
      for (const row of values) {
        if (!object(row) || !id(row.avp_session_id) || pageIds.has(row.avp_session_id)
          || row.project_id != null && row.project_id !== scope.project.remoteId) throw invalid();
        pageIds.add(row.avp_session_id);
        const title = row.session_title ?? row.title ?? row.name ?? "未命名对话";
        if (typeof title !== "string" || title.length > 4096 || branchRows.size >= 20_000) throw invalid();
        branchRows.set(row.avp_session_id, { id: row.avp_session_id, projectId, title: title.trim() || "未命名对话",
          updatedAt: timestamp(row.updated_at ?? row.update_time ?? row.created_at), isCurrent: false,
          isPinned: row.is_pinned === true || row.is_pinned === 1, pinnedAt: timestamp(row.pinned_at) });
      }
      scope.assertCurrent();
    };
    let sidebarOk = false, legacyOk = false;
    try {
      // Old local workspace IDs can be hashes. Never send those as team_id.
      let teamId = scope.teamId;
      if (teamId === undefined) {
        const metadata = await this.read({ kind: "project", projectId: scope.project.remoteId }); scope.assertCurrent();
        if (!object(metadata) || metadata.projectId !== scope.project.remoteId || metadata.teamId !== "" && !id(metadata.teamId)) throw invalid();
        teamId = metadata.teamId;
      }
      if (teamId === undefined || teamId !== "" && !id(teamId)) throw invalid();
      const overview = await this.read({ kind: "overview", projectId: scope.project.remoteId, teamId }); scope.assertCurrent();
      if (!object(overview) || !object(overview.projects) || !Array.isArray(overview.projects.groups)
        || overview.runtime_groups != null && !Array.isArray(overview.runtime_groups)) throw invalid();
      // The deployed website omits runtime_groups when there are none.
      const groups = [...overview.projects.groups, ...(overview.runtime_groups ?? [])];
      if (groups.length > 500) throw invalid();
      if (overview.projects.independent != null) {
        add(overview.projects.independent);
        // Newer independent-space pagination must not be silently called full.
        if ((overview.projects.independent_total !== undefined
          && (!count(overview.projects.independent_total) || overview.projects.independent_total !== overview.projects.independent.length))
          || (overview.projects.has_more !== undefined && overview.projects.has_more !== false)) throw invalid();
      }
      const seenGroups = new Set<string>();
      const readGroup = async (key: string, first: any[], total: number, hasMore: boolean, next: number) => {
        if (seenGroups.has(key) || !count(total) || total > 20_000 || !count(next)) throw invalid();
        if (typeof hasMore !== "boolean" || first.length > total || hasMore !== (first.length < total)
          || hasMore && next < first.length) throw invalid();
        seenGroups.add(key); add(first); let offset = next, loaded = first.length;
        const seen = new Set(first.map(v => v.avp_session_id));
        for (let page = 0; hasMore; page++) {
          if (page >= 1000) throw invalid();
          const data = await this.read({ kind: "group", projectId: scope.project.remoteId, groupKey: key, offset }); scope.assertCurrent();
          if (!object(data) || !Array.isArray(data.items) || typeof data.has_more !== "boolean" || data.total !== total || !data.items.length) throw invalid();
          if (data.items.some((r: any) => !object(r) || seen.has(r.avp_session_id))) throw invalid();
          const nextOffset = data.next_offset ?? offset + data.items.length;
          if (!count(nextOffset) || nextOffset <= offset) throw invalid();
          data.items.forEach((r: any) => seen.add(r.avp_session_id)); add(data.items);
          offset = nextOffset; loaded += data.items.length; hasMore = data.has_more;
          if (loaded > total || hasMore !== (loaded < total)) throw invalid();
        }
        if (loaded !== total) throw invalid();
      };
      for (const group of groups) {
        if (!object(group) || typeof group.key !== "string" || !group.key || !Array.isArray(group.sessions) || !count(group.session_count)) throw invalid();
        await readGroup(group.key, group.sessions, group.session_count, group.sessions.length < group.session_count, group.sessions.length);
      }
      if (object(overview.outside_sessions)) {
        const outside = overview.outside_sessions;
        if (!Array.isArray(outside.items) || typeof outside.has_more !== "boolean") throw invalid();
        await readGroup("space:outside", outside.items, outside.total, outside.has_more, outside.next_offset ?? outside.items.length);
      } else throw invalid();
      sidebarOk = true;
      branchRows.forEach((row, key) => rows.set(key, row));
    } catch (error) { scope.assertCurrent(); rethrowScopeError(error); }
    // The generation-only list is still used by the official legacy generation
    // page. Union it with the new sidebar, never mistake Skill-only chats for all.
    try {
      branchRows.clear();
      let total: number | undefined, loaded = 0; const seen = new Set<string>();
      for (let page = 1; page <= 500; page++) {
        const data = await this.read({ kind: "sessions", projectId: scope.project.remoteId, page }); scope.assertCurrent();
        if (!object(data) || !Array.isArray(data.sessions) || !count(data.total) || total !== undefined && data.total !== total) throw invalid();
        total = data.total;
        if (data.sessions.some((r: any) => !object(r) || seen.has(r.avp_session_id))) throw invalid();
        data.sessions.forEach((r: any) => seen.add(r.avp_session_id)); add(data.sessions); loaded += data.sessions.length;
        if (loaded === total) { legacyOk = true; branchRows.forEach((row, key) => { if (!rows.has(key)) rows.set(key, row); }); break; }
        if (!data.sessions.length || loaded > total) throw invalid();
      }
    } catch (error) { scope.assertCurrent(); rethrowScopeError(error); }
    await this.unchanged(uid, scope.assertCurrent);
    if (!sidebarOk && !legacyOk) throw invalid();
    const value: WebsiteConversationDirectory = { items: [...rows.values()].sort((a, b) => Number(!!b.isPinned) - Number(!!a.isPinned) || (b.pinnedAt || "").localeCompare(a.pinnedAt || "") || b.updatedAt.localeCompare(a.updatedAt)),
      checkedAt: new Date().toISOString(), complete: sidebarOk && legacyOk,
      warning: sidebarOk && legacyOk ? "" : "部分官网目录未能完整读取，当前列表可能不全；不代表没有历史，也不代表需要重新登录。可刷新重试，不会影响 MCP 生成。" };
    // Never pin a failed new-directory read behind a cached empty legacy list.
    if (value.complete) this.directories.set(cacheKey, { at: Date.now(), value });
    while (this.directories.size > 20) this.directories.delete(this.directories.keys().next().value!);
    return value;
  }
  private async loadPage(projectId: string, sessionId: string, beforeEventId?: string, eventId?: string) {
    const scope = this.scope(projectId), uid = await this.user(); scope.assertCurrent();
    if (!id(sessionId)) throw invalid();
    const directory = await this.conversations(projectId);
    if (!directory.items.some(item => item.id === sessionId)) throw new AppError("WEBSITE_HISTORY_SESSION_UNVERIFIED", "此对话不在所选项目的官网目录中，请刷新对话；不会猜测或新建");
    const data = await this.read({ kind: "history", projectId: scope.project.remoteId, sessionId, beforeEventId, eventId });
    const page = editableWebsiteHistory(parseWebsiteGenerationHistory({ code: 0, data }, { project_id: scope.project.remoteId, avp_session_id: sessionId }, beforeEventId));
    await this.unchanged(uid, scope.assertCurrent);
    return { page, uid, scope };
  }
  async page(projectId: string, sessionId: string, beforeEventId?: string): Promise<ConversationHistoryPage> {
    return (await this.loadPage(projectId, sessionId, beforeEventId)).page;
  }
  async reuse(localProjectId: string, sessionId: string, eventId: string, requireOriginalSession?: true) {
    if (requireOriginalSession !== undefined && requireOriginalSession !== true) throw invalid();
    if (!/^[1-9]\d*$/.test(eventId) || !Number.isSafeInteger(Number(eventId))) throw invalid();
    const project = structuredClone(this.core.getProject(localProjectId)), snapshot = JSON.stringify(project);
    const { page, uid, scope } = await this.loadPage(project.platformProjectId, sessionId, undefined, eventId);
    const entry = page.entries.find(item => item.eventId === eventId);
    if (!entry || entry.editUnavailableReason || entry.editWarnings?.length) throw new AppError("WEBSITE_HISTORY_REUSE_UNAVAILABLE", entry?.editUnavailableReason || (entry?.editWarnings?.length ? "旧记录缺少部分开关，请从官网历史重新编辑并确认本次草稿设置" : "官网未返回选中的原记录，未回填其他记录"));
    if (!this.official) throw new AppError("OFFICIAL_MCP_REQUIRED", "复用需要连接 MCP 生成通道；仍可浏览历史");
    const access = await this.official.websiteHistoryReuseScope(localProjectId, uid); scope.assertCurrent(); access.assertCurrent();
    await this.unchanged(uid, scope.assertCurrent); access.assertCurrent();
    if (JSON.stringify(this.core.getProject(localProjectId)) !== snapshot || access.target.projectId !== entry.source.remoteProjectId
      || generationTargetIdentity(project.platformUrl)?.projectId !== entry.source.remoteProjectId) throw new AppError("WEBSITE_HISTORY_TARGET_CHANGED", "原记录与当前 MCP 项目不一致，未跨项目复用或改变生成目标");
    if (requireOriginalSession && access.target.sessionId !== sessionId) throw new AppError("WEBSITE_HISTORY_ORIGINAL_SESSION_REQUIRED", "当前 MCP 绑定不是这条官网原会话；请先绑定原会话，未回填到其他对话或另建会话");
    return this.core.database.transaction(() => {
      access.assertCurrent();
      const source = new OfficialHistoryBindings(this.core.database).register(localProjectId, access.actor, {
        ...entry.source, reuseTarget: { remoteProjectId: access.target.projectId, sessionId: access.target.sessionId },
      });
      return this.core.updateProject(localProjectId, { ...entry.settings, historySource: source });
    });
  }

  /** Copy is a local editing operation, not consent to switch/create an MCP
   * context. Untouched projects get a sealed draft with NO execution target. */
  async copy(projectId: string, sessionId: string, eventId: string, localProjectId?: string, acceptDefaults?: true) {
    if (!/^[1-9]\d*$/.test(eventId) || !Number.isSafeInteger(Number(eventId))
      || localProjectId !== undefined && !id(localProjectId) || acceptDefaults !== undefined && acceptDefaults !== true) throw invalid();
    const local = localProjectId ? structuredClone(this.core.getProject(localProjectId)) : null;
    if (local && local.platformProjectId !== projectId) throw invalid();
    const snapshot = JSON.stringify(local);
    const { page, uid, scope } = await this.loadPage(projectId, sessionId, undefined, eventId);
    const entry = page.entries.find(item => item.eventId === eventId);
    if (!entry || entry.editUnavailableReason) throw new AppError("WEBSITE_HISTORY_REUSE_UNAVAILABLE", entry?.editUnavailableReason || "官网未返回所选记录，未回填其他记录");
    if (entry.editWarnings?.length && !acceptDefaults) throw new AppError("WEBSITE_HISTORY_DEFAULTS_CONFIRMATION_REQUIRED", "旧记录缺少部分开关，请先确认本次草稿设置；原记录未改变");
    if (!this.official) throw new AppError("OFFICIAL_MCP_REQUIRED", "请先连接 MCP 以核对历史账号；无需先绑定生成会话");
    // null verifies the MCP actor/context only. It deliberately neither selects
    // this project's historical session nor requires it to be MCP-addressable.
    const access = await this.official.websiteHistoryReuseScope(null, uid);
    const assertCurrent = () => {
      scope.assertCurrent(); access.assertCurrent();
      if (local && JSON.stringify(this.core.getProject(local.id)) !== snapshot) throw new AppError("WEBSITE_HISTORY_TARGET_CHANGED", "草稿已变化，未覆盖当前内容");
    };
    await this.unchanged(uid, assertCurrent); assertCurrent();
    const target = local && generationTargetIdentity(local.platformUrl);
    const bound = target && target.projectId === entry.source.remoteProjectId
      && target.projectId === access.target.projectId && target.sessionId === access.target.sessionId;
    return this.core.database.transaction(() => {
      assertCurrent();
      const draft = local ?? this.core.createProject({ ...entry.settings, name: `${scope.project.name} · 历史重新编辑`,
        platformProjectId: projectId, platformWorkspaceId: scope.project.workspaceId,
        platformUrl: `https://blueaivideo.com/agentlab?tab=generation&projectId=${encodeURIComponent(scope.project.remoteId)}` });
      const source = new OfficialHistoryBindings(this.core.database).register(draft.id, access.actor, { ...entry.source,
        ...(bound ? { reuseTarget: { remoteProjectId: target.projectId, sessionId: target.sessionId } } : { needsTargetSelection: true as const }) });
      return this.core.updateProject(draft.id, { ...entry.settings, inspiration: {}, imageBackground: entry.settings.imageBackground ?? "default", imageOutputFormat: entry.settings.imageOutputFormat ?? "default", historySource: source });
    });
  }
}
