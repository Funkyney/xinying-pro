import { AppError } from "../../core/errors";
import type { OfficialMcpProject, OfficialMcpProjectPage, PlatformCatalogSnapshot, Project } from "../../shared/contracts";
import { generationRequestIdentity } from "../../shared/generation-receipt-target";
import { establishedOfficialWorkspace } from "../../shared/platform-workspace-groups";
import type { OfficialPortraitRegistrationOwner } from "./portrait-review";

const object = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown, limit: number, empty = false): value is string => typeof value === "string"
  && (empty || value.length > 0) && value.length <= limit && value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value);
type DirectoryDiagnostic = { stage?: "page" | "catalog"; page?: number; requestedPageSize?: number; returnedPageSize?: number; index?: number; field?: string };
const invalid = (reason = "METADATA_INVALID", description = "官方项目资料无法核实", diagnostic: DirectoryDiagnostic = {}) => new AppError(
  "OFFICIAL_DIRECTORY_INVALID", `目录同步未完成：${description}（DIR_${reason}）。原目录和会话绑定保留`,
  { reason, ...diagnostic });

// Display labels are not identity fields. Official project names can contain
// surrounding spaces; normalize those only, checking the ORIGINAL input so
// trim cannot conceal control characters or an oversized response field.
function displayName(value: unknown, optional = false, diagnostic: DirectoryDiagnostic = {}): string {
  if (optional && (value === undefined || value === null)) return "";
  // A display label may contain user-entered tabs/newlines. They carry no
  // identity: render them as spaces, never reject an entire team directory.
  // All other controls and oversized ORIGINAL values remain invalid.
  if (typeof value !== "string" || value.length > 512 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) throw invalid("DISPLAY_NAME", "官方目录中的显示名称无效", diagnostic);
  const normalized = value.replace(/[\t\r\n]+/g, " ").trim();
  if (!optional && !normalized) throw invalid("DISPLAY_NAME", "官方目录中有空的项目名称", diagnostic);
  return normalized;
}

/** The live project_list response is an array, and has been observed ignoring
 * project_id. Consume ONLY the requested exact ID, never its first record. */
export function exactOfficialProjectMetadata(result: unknown, projectId: string): Record<string, unknown> {
  if (!object(result) || result.code !== 0 && result.code !== "0" || !Array.isArray(result.data)) throw invalid();
  const matches = result.data.filter(value => object(value) && value.project_id === projectId);
  if (matches.length !== 1) throw invalid();
  const value = matches[0] as Record<string, unknown>;
  const projectName = displayName(value.project_name, false, { field: "project_name" });
  for (const key of ["project_id", "app_domain", "group_id", "team_id"]) {
    if (!text(value[key], 512, key === "team_id")) throw invalid();
  }
  return { ...Object.fromEntries(["project_id", "app_domain", "group_id", "team_id", "client_id", "client_name"]
    .filter(key => text(value[key], 512, true)).map(key => [key, value[key]])), project_name: projectName };
}

/** Portrait registration consumes project/team identity, not the unrelated
 * project-creation template. Never make display names or app_domain a gate to
 * sending a video for review; never infer a team from a name or another row. */
type OwnershipFailure = "RESPONSE_SHAPE" | "PROJECT_ID" | "PROJECT_MISSING" | "PROJECT_AMBIGUOUS" | "TEAM_ID" | "PERSONAL_OWNER" | "OWNER_CONFLICT"
  | "DIRECTORY_INCOMPLETE" | "DIRECTORY_DUPLICATE" | "DIRECTORY_OWNER";
function ownershipInvalid(reason: OwnershipFailure, matchCount?: number) {
  const descriptions = { RESPONSE_SHAPE: "官方项目资料响应格式不兼容", PROJECT_ID: "当前项目编号无效",
    PROJECT_MISSING: "官方回执中未找到当前项目", PROJECT_AMBIGUOUS: "官方回执中当前项目编号重复", TEAM_ID: "官方回执未提供有效的项目所属团队",
    PERSONAL_OWNER: "尚未核实当前账号的个人空间及项目归属", OWNER_CONFLICT: "官方回读与已绑定空间的归属不一致",
    DIRECTORY_INCOMPLETE: "官方项目目录分页未完整核实", DIRECTORY_DUPLICATE: "官方项目目录存在重复身份",
    DIRECTORY_OWNER: "官方项目目录未明确当前项目的空间归属" };
  return new AppError("OFFICIAL_PROJECT_METADATA_INVALID", descriptions[reason],
    { stage: "project-ownership", reason, ...(reason === "TEAM_ID" ? { field: "team_id" } : {}), ...(matchCount === undefined ? {} : { matchCount }) });
}
function exactProjectOwnershipRecord(result: unknown, projectId: string): Record<string, unknown> {
  if (!text(projectId, 512)) throw ownershipInvalid("PROJECT_ID");
  // Match the transport's two explicitly supported success-code encodings;
  // do not coerce arbitrary values (null/false/empty strings) into success.
  if (!object(result) || result.code !== 0 && result.code !== "0" || !Array.isArray(result.data)
    || result.success === false || result.status === "error" || result.status === "fail") throw ownershipInvalid("RESPONSE_SHAPE");
  const matches = result.data.filter(value => object(value) && value.project_id === projectId);
  if (matches.length !== 1) throw ownershipInvalid(matches.length ? "PROJECT_AMBIGUOUS" : "PROJECT_MISSING", matches.length);
  return matches[0] as Record<string, unknown>;
}
export function exactOfficialProjectTeam(result: unknown, projectId: string): string {
  const team = exactProjectOwnershipRecord(result, projectId).team_id;
  if (!text(team, 512)) throw ownershipInvalid("TEAM_ID");
  return team;
}

/** Explicit empty/null team is not by itself proof of personal ownership.
 * Require the exact, previously verified personal project/space and the same
 * connection scope, then corroborate its organization with this fresh read.
 * A complete listing of unrelated projects is not an additional prerequisite. */
export function exactOfficialPortraitOwner(result: unknown, projectId: string, selection: {
  project: Pick<Project, "platformWorkspaceId" | "platformProjectId">;
  catalog: PlatformCatalogSnapshot;
  accountScope: string;
}): OfficialPortraitRegistrationOwner {
  const row = exactProjectOwnershipRecord(result, projectId), team = row.team_id;
  const workspaces = selection.catalog.workspaces.filter(value => value.id === selection.project.platformWorkspaceId);
  if (workspaces.length > 1) throw ownershipInvalid("OWNER_CONFLICT");
  const workspace = workspaces[0];
  const identity = workspace?.officialIdentity;
  if (text(team, 512)) {
    if (workspace?.kind === "personal" || identity && (workspace?.kind !== "team" || identity.teamId !== team)) throw ownershipInvalid("OWNER_CONFLICT");
    return { ownerType: "team", teamId: team };
  }
  if (team !== "" && team !== null) throw ownershipInvalid("TEAM_ID");
  const entries = selection.catalog.projects.filter(value => value.id === selection.project.platformProjectId);
  if (entries.length !== 1) throw ownershipInvalid("PERSONAL_OWNER");
  const entry = entries[0];
  const urlId = generationRequestIdentity(entry?.homeUrl)?.projectId;
  if (!workspace?.available || workspace.kind !== "personal" || !identity || identity.teamId !== ""
    || !text(identity.groupId, 512) || !/^[a-f0-9]{64}$/.test(selection.accountScope) || identity.accountScope !== selection.accountScope
    || !entry?.available || entry.workspaceId !== workspace.id || entry.remoteId !== projectId && urlId !== projectId
    || entry.remoteId && entry.remoteId !== projectId
    || entry.remoteTeamId !== "" || entry.remoteGroupId !== identity.groupId
    || entry.homeUrl && generationRequestIdentity(entry.homeUrl)?.projectId !== projectId) throw ownershipInvalid("PERSONAL_OWNER");
  if (!text(row.group_id, 512) || row.group_id !== identity.groupId) throw ownershipInvalid("OWNER_CONFLICT");
  return { ownerType: "user" };
}

export function officialCustomerId(result: unknown, choice: OfficialMcpProject, name: string): string {
  if (!object(result) || result.code !== 0 || !Array.isArray(result.data)) throw invalid();
  const ids = new Set(result.data.filter(value => object(value) && value.team_id === choice.teamId && value.group_id === choice.groupId && value.client_name === name)
    .map(value => value.client_id));
  if (ids.size !== 1 || !text([...ids][0], 512)) throw new AppError("OFFICIAL_PROJECT_CUSTOMER_UNVERIFIED", "官方未在所选空间唯一确认该客户编号，未按相似名称猜测或创建项目");
  return [...ids][0] as string;
}

/** browse_contexts is a workspace catalog, NOT a website session index. Keep
 * only declared identity/display fields; never recursively search metadata. */
export function parseOfficialProjectDirectory(result: unknown, page: number, pageSize: number): OfficialMcpProjectPage {
  const diagnostic: DirectoryDiagnostic = { stage: "page", page, requestedPageSize: pageSize };
  if (!object(result) || !Array.isArray(result.items)) throw invalid("PAGE_SHAPE", "官方目录分页格式不兼容", diagnostic);
  // Servers may explicitly clamp a requested page size. Use the returned
  // size for offsets and future requests; do not mistake it for missing data.
  const actualSize = result.page_size === undefined ? pageSize : result.page_size;
  if (!Number.isSafeInteger(actualSize) || Number(actualSize) < 1 || Number(actualSize) > pageSize) throw invalid("PAGE_SIZE", "官方返回的分页大小无效", diagnostic);
  diagnostic.returnedPageSize = Number(actualSize);
  if (result.items.length > Number(actualSize)) throw invalid("PAGE_LENGTH", "官方返回的项目数超过分页大小", diagnostic);
  if (!Number.isSafeInteger(result.total) || Number(result.total) < 0 || Number(result.total) > 100_000) throw invalid("TOTAL", "官方目录总数无效", diagnostic);
  if (result.page !== page || typeof result.has_more !== "boolean") throw invalid("PAGE_POSITION", "官方返回的页码或后续页标识不一致", diagnostic);
  const seen = new Set<string>(), projects = new Set<string>();
  const items = result.items.map((value, index) => {
    const row = { ...diagnostic, index };
    if (!object(value)) throw invalid("PROJECT_SHAPE", "官方目录中有无效的项目条目", row);
    if (!text(value.context_ref, 8192)) throw invalid("CONTEXT_REF", "官方目录中的项目引用无效", { ...row, field: "context_ref" });
    if (!text(value.project_id, 512) || !/^[A-Za-z0-9_-]+$/.test(value.project_id)) throw invalid("PROJECT_ID", "官方目录中的项目编号无效", { ...row, field: "project_id" });
    const optional = (key: string, limit = 512) => {
      if (value[key] === undefined || value[key] === null) return "";
      if (!text(value[key], limit, true)) throw invalid("IDENTITY_FIELD", "官方目录中的空间标识无效", { ...row, field: key });
      return value[key] as string;
    };
    const item: OfficialMcpProject = { contextRef: value.context_ref, projectId: value.project_id, projectName: displayName(value.project_name, false, { ...row, field: "project_name" }),
      groupId: optional("group_id"), groupName: displayName(value.group_name, true, { ...row, field: "group_name" }), teamId: optional("team_id"), teamName: displayName(value.team_name, true, { ...row, field: "team_name" }), spaceType: optional("space_type", 64) };
    if (seen.has(item.contextRef) || projects.has(item.projectId)) throw invalid("DUPLICATE_PROJECT", "官方目录分页内存在重复项目", row);
    seen.add(item.contextRef); projects.add(item.projectId);
    return item;
  });
  if (Number(result.total) < (page - 1) * Number(actualSize) + items.length || result.has_more && !items.length
    || result.has_more && page * Number(actualSize) >= Number(result.total)
    || result.has_more && items.length !== Number(actualSize)) throw invalid("PAGE_COUNTS", "官方目录分页数量不一致", diagnostic);
  return { items, total: Number(result.total), page, pageSize: Number(actualSize), hasMore: result.has_more };
}

/** Fresh browse_contexts evidence is independent of the deprecated project_list
 * filter. Keep its RAW owner fields: the general directory parser intentionally
 * normalizes missing/null/empty optional identities for display, whereas a
 * portrait registration must distinguish an explicit private owner from a
 * missing field. The caller owns the unchanged connection/query scope across
 * these reads; this pure helper neither fetches, caches nor selects a context. */
export function exactOfficialPortraitDirectoryOwner(pages: readonly {
  result: unknown; page: number; requestedPageSize: number;
}[], projectId: string, selection: {
  project: Pick<Project, "platformWorkspaceId" | "platformProjectId">;
  catalog: PlatformCatalogSnapshot;
  accountScope: string;
}): OfficialPortraitRegistrationOwner {
  if (!text(projectId, 512) || !/^[A-Za-z0-9_-]+$/.test(projectId)) throw ownershipInvalid("PROJECT_ID");
  if (!Array.isArray(pages) || !pages.length || pages.length > 500) throw ownershipInvalid("DIRECTORY_INCOMPLETE");
  const seenContexts = new Set<string>(), seenProjects = new Set<string>();
  const matches: Record<string, unknown>[] = [];
  let total: number | undefined, effectivePageSize: number | undefined, received = 0;
  for (let index = 0; index < pages.length; index++) {
    const input = pages[index];
    if (!object(input) || input.page !== index + 1 || typeof input.requestedPageSize !== "number" || !Number.isSafeInteger(input.requestedPageSize)
      || input.requestedPageSize < 1 || input.requestedPageSize > 200
      || effectivePageSize !== undefined && input.requestedPageSize !== effectivePageSize) throw ownershipInvalid("DIRECTORY_INCOMPLETE");
    const parsed = parseOfficialProjectDirectory(input.result, input.page, input.requestedPageSize);
    if (effectivePageSize !== undefined && parsed.pageSize !== effectivePageSize
      || total !== undefined && parsed.total !== total
      || parsed.hasMore !== (index < pages.length - 1)) throw ownershipInvalid("DIRECTORY_INCOMPLETE");
    effectivePageSize = parsed.pageSize; total = parsed.total;
    for (let rowIndex = 0; rowIndex < parsed.items.length; rowIndex++) {
      const item = parsed.items[rowIndex];
      if (seenContexts.has(item.contextRef) || seenProjects.has(item.projectId)) throw ownershipInvalid("DIRECTORY_DUPLICATE");
      seenContexts.add(item.contextRef); seenProjects.add(item.projectId); received++;
      if (item.projectId === projectId) matches.push((input.result as { items: Record<string, unknown>[] }).items[rowIndex]);
    }
  }
  if (received !== total) throw ownershipInvalid("DIRECTORY_INCOMPLETE");
  if (matches.length !== 1) throw ownershipInvalid(matches.length ? "PROJECT_AMBIGUOUS" : "PROJECT_MISSING", matches.length);
  const row = matches[0];
  if (!Object.hasOwn(row, "space_type") || row.space_type !== "PRIVATE" && row.space_type !== "TEAM"
    || !Object.hasOwn(row, "team_id") || !Object.hasOwn(row, "group_id") || !text(row.group_id, 512)) throw ownershipInvalid("DIRECTORY_OWNER");
  const privateOwner = row.space_type === "PRIVATE";
  if (privateOwner ? row.team_id !== "" && row.team_id !== null : !text(row.team_id, 512)) throw ownershipInvalid("DIRECTORY_OWNER");
  const teamId = privateOwner ? "" : row.team_id as string, groupId = row.group_id;
  if (!object(selection) || !object(selection.project) || !object(selection.catalog)
    || !Array.isArray(selection.catalog.workspaces) || !Array.isArray(selection.catalog.projects)
    || typeof selection.accountScope !== "string" || !/^[a-f0-9]{64}$/.test(selection.accountScope)
    || !text(selection.project.platformWorkspaceId, 512) || !text(selection.project.platformProjectId, 512)) throw ownershipInvalid("OWNER_CONFLICT");
  const workspaces = selection.catalog.workspaces.filter(value => object(value) && value.id === selection.project.platformWorkspaceId);
  const entries = selection.catalog.projects.filter(value => object(value) && value.id === selection.project.platformProjectId);
  if (workspaces.length !== 1 || entries.length !== 1) throw ownershipInvalid("OWNER_CONFLICT");
  const workspace = workspaces[0], entry = entries[0], identity = workspace.officialIdentity;
  const urlId = generationRequestIdentity(entry.homeUrl)?.projectId;
  if (!workspace.available || workspace.kind !== (privateOwner ? "personal" : "team") || !object(identity)
    || identity.accountScope !== selection.accountScope || identity.teamId !== teamId || identity.groupId !== groupId
    || !entry.available || entry.workspaceId !== workspace.id || entry.remoteTeamId !== teamId || entry.remoteGroupId !== groupId
    || entry.remoteId !== projectId && urlId !== projectId || entry.remoteId && entry.remoteId !== projectId
    || entry.homeUrl && urlId !== projectId) throw ownershipInvalid("OWNER_CONFLICT");
  return privateOwner ? { ownerType: "user" } : { ownerType: "team", teamId };
}

/** A full directory read can add/refresh catalog metadata, never rewrite local
 * draft IDs, URLs, materials or selected conversations. Missing entries stay
 * cached but unavailable, not deleted or treated as a different workspace. */
export function officialProjectCatalog(items: OfficialMcpProject[], previous: PlatformCatalogSnapshot, locals: Project[],
  currentRemoteId: string, checkedAt: string, accountScope?: string): PlatformCatalogSnapshot {
  const workspaces = previous.workspaces.map(item => ({ ...item, available: false, isCurrent: false }));
  const projects = previous.projects.map(item => ({ ...item, available: false, isCurrent: false }));
  const seen = new Set<string>();
  const workspaceOwners = new Map<string, string>();
  const scope = /^[a-f0-9]{64}$/.test(accountScope || "") ? accountScope : undefined;
  const assertOwner = (workspaceId: string, item: OfficialMcpProject, diagnostic: DirectoryDiagnostic, reverifyScope = false) => {
    const workspace = workspaces.find(value => value.id === workspaceId), identity = workspace?.officialIdentity;
    if (workspace && (workspace.kind === "team") !== Boolean(item.teamId)
      || identity && (identity.teamId !== item.teamId || identity.groupId && identity.groupId !== item.groupId
        || !item.teamId && identity.accountScope && identity.accountScope !== scope && !reverifyScope)
      || previous.projects.some(project => project.workspaceId === workspaceId
        && (project.remoteTeamId !== undefined && project.remoteTeamId !== item.teamId
          || project.remoteGroupId && project.remoteGroupId !== item.groupId))) {
      throw invalid("WORKSPACE_OWNER", "旧空间的官方团队、组织或授权作用域与本次目录冲突", diagnostic);
    }
  };
  const identityFor = (item: OfficialMcpProject) => ({ teamId: item.teamId, groupId: item.groupId, ...(scope ? { accountScope: scope } : {}) });
  const exactOldProject = (project: PlatformCatalogSnapshot["projects"][number], remoteId: string) => {
    const urlId = generationRequestIdentity(project.homeUrl)?.projectId;
    // Old website projections could omit either field. One exact official
    // locator suffices only when the other is absent, never contradictory.
    return (project.remoteId === remoteId || urlId === remoteId)
      && (!project.remoteId || project.remoteId === remoteId) && (!project.homeUrl || urlId === remoteId);
  };
  const refreshWorkspace = (workspaceId: string, item: OfficialMcpProject, diagnostic: DirectoryDiagnostic) => {
    if (!item.teamId && !item.groupId) throw invalid("WORKSPACE_MISSING", "官方项目缺少所属空间标识", diagnostic);
    const owner = JSON.stringify([item.groupId, item.teamId]);
    if (workspaceOwners.has(workspaceId) && workspaceOwners.get(workspaceId) !== owner) throw invalid("WORKSPACE_OWNER", "同一本地空间对应不同官方团队或组织", diagnostic);
    workspaceOwners.set(workspaceId, owner);
    assertOwner(workspaceId, item, diagnostic);
    const workspace = workspaces.find(value => value.id === workspaceId);
    const kind = item.teamId ? "team" as const : "personal" as const;
    const nextWorkspace = { id: workspaceId, name: item.teamName || (kind === "personal" ? "个人空间" : item.teamId), kind,
      description: item.groupName, available: true, isCurrent: false, sortOrder: workspace?.sortOrder ?? workspaces.length,
      lastSeenAt: checkedAt, officialIdentity: identityFor(item) };
    if (workspace) Object.assign(workspace, nextWorkspace); else workspaces.push(nextWorkspace);
  };
  // Verify old containers BEFORE allocating any new project. Otherwise a new
  // item preceding its old exact-project anchor invents a second workspace ID.
  // Names and ID spelling never prove an owner. Each exact locator must agree
  // with a project actually present in this complete official read.
  for (const [index, item] of items.entries()) {
    const anchors = previous.projects.filter(project => exactOldProject(project, item.projectId));
    for (const anchor of anchors) {
      const workspace = workspaces.find(value => value.id === anchor.workspaceId);
      if (!workspace) continue;
      // OAuth reauthorization may rotate the connection scope. A freshly read
      // exact project anchor can reverify that container, never its namesake.
      assertOwner(workspace.id, item, { stage: "catalog", index }, true);
      workspace.officialIdentity = identityFor(item);
    }
  }
  for (const [index, item] of items.entries()) {
    const diagnostic: DirectoryDiagnostic = { stage: "catalog", index };
    if (seen.has(item.projectId)) throw invalid("REMOTE_DUPLICATE", "官方目录存在重复项目编号", diagnostic); seen.add(item.projectId);
    const matches = previous.projects.filter(old => old.remoteId === item.projectId
      || generationRequestIdentity(old.homeUrl)?.projectId === item.projectId);
    const bound = locals.filter(local => generationRequestIdentity(local.platformUrl)?.projectId === item.projectId);
    const rawLocalIds = new Set(bound.map(local => local.platformProjectId).filter(Boolean));
    // Legacy drafts created before catalog sync defaulted to platformWorkspaceId
    // "legacy" and platformProjectId <remote projectId>. Treat that fallback id as
    // compatible with an established catalog binding for the same remote project.
    const nonLegacyLocalIds = new Set(bound
      .filter(local => !(local.platformWorkspaceId === "legacy" && local.platformProjectId === item.projectId))
      .map(local => local.platformProjectId)
      .filter(Boolean));
    const localIds = nonLegacyLocalIds.size > 0 ? nonLegacyLocalIds : rawLocalIds;
    const localWorkspaceIds = new Set(bound.map(local => local.platformWorkspaceId).filter(id => id && id !== "legacy"));
    if (matches.length > 1) {
      // A website hash and a later official ID can both name the SAME project.
      // Refresh every proven raw alias in place, never choose one to overwrite
      // drafts, pinned AI targets, plans, receipts, authorizations or results.
      if (!item.teamId && !scope || new Set(matches.map(project => project.id)).size !== matches.length || matches.some(project => !exactOldProject(project, item.projectId)
        || !workspaces.some(workspace => workspace.id === project.workspaceId))) {
        throw invalid("CATALOG_ALIASES", "同一官方项目的旧目录条目缺少一致的精确身份，需要核对映射", diagnostic);
      }
      for (const local of bound) {
        if (local.platformWorkspaceId === "legacy" && local.platformProjectId === item.projectId) continue;
        const alias = matches.find(project => project.id === local.platformProjectId);
        if (!alias) throw invalid("DRAFT_ALIASES", "本地草稿未对应已核实的旧目录条目，需要核对映射", diagnostic);
        if (alias.workspaceId !== local.platformWorkspaceId) throw invalid("WORKSPACE_MAPPING", "本地草稿与其旧目录条目的空间映射冲突", diagnostic);
      }
      for (const alias of matches) {
        refreshWorkspace(alias.workspaceId, item, diagnostic);
        Object.assign(projects.find(project => project.id === alias.id)!, { ...alias, name: item.projectName,
          remoteId: item.projectId, homeUrl: `https://blueaivideo.com/home?projectId=${encodeURIComponent(item.projectId)}`,
          remoteTeamId: item.teamId, remoteGroupId: item.groupId, available: true, isCurrent: false, lastSeenAt: checkedAt });
      }
      continue;
    }
    if (localIds.size > 1 || localWorkspaceIds.size > 1) throw invalid("DRAFT_ALIASES", "同一官方项目的本地草稿存在不同目录绑定，需要核对映射", diagnostic);
    const old = matches[0] ?? previous.projects.find(value => localIds.has(value.id));
    const projectId = old?.id || [...localIds][0] || item.projectId;
    // Old installations could assign a second internal alias to a draft of
    // the SAME official project. Only reconcile an unclaimed alias when both
    // independently recorded remote identities and the workspace agree.
    const aliasesSameProject = old && matches.length === 1 && bound.length > 0
      && old.remoteId === item.projectId && generationRequestIdentity(old.homeUrl)?.projectId === item.projectId
      && (!old.remoteTeamId || old.remoteTeamId === item.teamId)
      && localWorkspaceIds.size === 1 && localWorkspaceIds.has(old.workspaceId)
      && [...localIds].every(id => id === old.id || !previous.projects.some(value => value.id === id));
    if (old && localIds.size && !localIds.has(old.id) && !aliasesSameProject || old?.remoteId && old.remoteId !== item.projectId
      || old?.homeUrl && generationRequestIdentity(old.homeUrl)?.projectId !== item.projectId
      || projects.some(value => value.id === projectId && value.id !== old?.id)) throw invalid("PROJECT_MAPPING", "本地项目编号与官方项目映射冲突", diagnostic);
    const workspaceId = old?.workspaceId || [...localWorkspaceIds][0]
      || establishedOfficialWorkspace({ ...previous, workspaces, projects }, item.teamId, item.groupId, scope)
      || item.teamId || `official-private:${scope ? `${scope}:` : ""}${item.groupId}`;
    if (old && localWorkspaceIds.size && !localWorkspaceIds.has(old.workspaceId)) throw invalid("WORKSPACE_MAPPING", "本地草稿与旧目录的空间映射冲突", diagnostic);
    refreshWorkspace(workspaceId, item, diagnostic);
    const next = { id: projectId, workspaceId, name: item.projectName, shortId: old?.shortId || item.projectId.slice(0, 8), remoteId: item.projectId, remoteTeamId: item.teamId, remoteGroupId: item.groupId,
      homeUrl: `https://blueaivideo.com/home?projectId=${encodeURIComponent(item.projectId)}`, available: true,
      isCurrent: false, sortOrder: old?.sortOrder ?? previous.projects.length + index, lastSeenAt: checkedAt };
    const existing = projects.find(value => value.id === projectId);
    if (existing) Object.assign(existing, next); else projects.push(next);
  }
  // Reflect an already-confirmed MCP binding; directory reads never select one.
  const current = projects.find(item => item.id === previous.currentProjectId && item.available && item.remoteId === currentRemoteId)
    ?? projects.find(item => item.available && item.remoteId === currentRemoteId);
  if (current) current.isCurrent = true;
  for (const workspace of workspaces) workspace.isCurrent = workspace.id === current?.workspaceId;
  return { ...previous, workspaces, projects, currentProjectId: current?.id ?? "", currentWorkspaceId: current?.workspaceId ?? "", syncedAt: checkedAt,
    officialDirectory: { checkedAt, complete: true } };
}
