import { AppError } from "../../core/errors";
import type { OfficialMcpProject, OfficialMcpProjectPage, PlatformCatalogSnapshot, Project } from "../../shared/contracts";
import { generationRequestIdentity } from "../../shared/generation-receipt-target";

const object = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown, limit: number, empty = false): value is string => typeof value === "string"
  && (empty || value.length > 0) && value.length <= limit && value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value);
const invalid = () => new AppError("OFFICIAL_DIRECTORY_INVALID", "官方项目目录或分页无法核实，未保存不完整目录或更改项目绑定");

// Display labels are not identity fields. Official project names can contain
// surrounding spaces; normalize those only, checking the ORIGINAL input so
// trim cannot conceal control characters or an oversized response field.
function displayName(value: unknown, optional = false): string {
  if (optional && (value === undefined || value === null)) return "";
  if (typeof value !== "string" || value.length > 512 || /[\u0000-\u001f\u007f]/.test(value)) throw invalid();
  const normalized = value.trim();
  if (!optional && !normalized) throw invalid();
  return normalized;
}

/** The live project_list response is an array, and has been observed ignoring
 * project_id. Consume ONLY the requested exact ID, never its first record. */
export function exactOfficialProjectMetadata(result: unknown, projectId: string): Record<string, unknown> {
  if (!object(result) || result.code !== 0 || !Array.isArray(result.data)) throw invalid();
  const matches = result.data.filter(value => object(value) && value.project_id === projectId);
  if (matches.length !== 1) throw invalid();
  const value = matches[0] as Record<string, unknown>;
  for (const key of ["project_id", "project_name", "app_domain", "group_id", "team_id"]) {
    if (!text(value[key], 512, key === "team_id")) throw invalid();
  }
  return Object.fromEntries(["project_id", "project_name", "app_domain", "group_id", "team_id", "client_id", "client_name"]
    .filter(key => text(value[key], 512, true)).map(key => [key, value[key]]));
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
  if (!object(result) || !Array.isArray(result.items) || result.items.length > pageSize
    || !Number.isSafeInteger(result.total) || Number(result.total) < 0 || Number(result.total) > 100_000
    || result.page !== page || typeof result.has_more !== "boolean"
    || result.page_size !== undefined && result.page_size !== pageSize) throw invalid();
  const seen = new Set<string>(), projects = new Set<string>();
  const items = result.items.map(value => {
    if (!object(value) || !text(value.context_ref, 8192) || !text(value.project_id, 512) || !/^[A-Za-z0-9_-]+$/.test(value.project_id)) throw invalid();
    const optional = (key: string, limit = 512) => {
      if (value[key] === undefined || value[key] === null) return "";
      if (!text(value[key], limit, true)) throw invalid();
      return value[key] as string;
    };
    const item: OfficialMcpProject = { contextRef: value.context_ref, projectId: value.project_id, projectName: displayName(value.project_name),
      groupId: optional("group_id"), groupName: displayName(value.group_name, true), teamId: optional("team_id"), teamName: displayName(value.team_name, true), spaceType: optional("space_type", 64) };
    if (seen.has(item.contextRef) || projects.has(item.projectId)) throw invalid();
    seen.add(item.contextRef); projects.add(item.projectId);
    return item;
  });
  if (Number(result.total) < (page - 1) * pageSize + items.length || result.has_more && !items.length
    || result.has_more && page * pageSize >= Number(result.total)) throw invalid();
  return { items, total: Number(result.total), page, pageSize, hasMore: result.has_more };
}

/** A full directory read can add/refresh catalog metadata, never rewrite local
 * draft IDs, URLs, materials or selected conversations. Missing entries stay
 * cached but unavailable, not deleted or treated as a different workspace. */
export function officialProjectCatalog(items: OfficialMcpProject[], previous: PlatformCatalogSnapshot, locals: Project[],
  currentRemoteId: string, checkedAt: string): PlatformCatalogSnapshot {
  const workspaces = previous.workspaces.map(item => ({ ...item, available: false, isCurrent: false }));
  const projects = previous.projects.map(item => ({ ...item, available: false, isCurrent: false }));
  const seen = new Set<string>();
  const workspaceOwners = new Map<string, string>();
  for (const [index, item] of items.entries()) {
    if (seen.has(item.projectId)) throw invalid(); seen.add(item.projectId);
    const matches = previous.projects.filter(old => old.remoteId === item.projectId
      || generationRequestIdentity(old.homeUrl)?.projectId === item.projectId);
    const bound = locals.filter(local => generationRequestIdentity(local.platformUrl)?.projectId === item.projectId);
    const localIds = new Set(bound.map(local => local.platformProjectId).filter(Boolean));
    const localWorkspaceIds = new Set(bound.map(local => local.platformWorkspaceId).filter(id => id && id !== "legacy"));
    if (matches.length > 1 || localIds.size > 1 || localWorkspaceIds.size > 1) throw invalid();
    const old = matches[0] ?? previous.projects.find(value => localIds.has(value.id));
    const projectId = old?.id || [...localIds][0] || item.projectId;
    if (old && localIds.size && !localIds.has(old.id) || old?.remoteId && old.remoteId !== item.projectId
      || projects.some(value => value.id === projectId && value.id !== old?.id)) throw invalid();
    const workspaceId = old?.workspaceId || [...localWorkspaceIds][0] || item.teamId || `official-private:${item.groupId}`;
    if (!item.teamId && !item.groupId || old && localWorkspaceIds.size && !localWorkspaceIds.has(old.workspaceId)) throw invalid();
    const owner = JSON.stringify([item.groupId, item.teamId]);
    if (workspaceOwners.has(workspaceId) && workspaceOwners.get(workspaceId) !== owner) throw invalid();
    workspaceOwners.set(workspaceId, owner);
    const workspace = workspaces.find(value => value.id === workspaceId);
    const kind = item.teamId ? "team" as const : "personal" as const;
    if (workspace?.available && workspace.kind !== kind) throw invalid();
    const nextWorkspace = { id: workspaceId, name: item.teamName || (kind === "personal" ? "个人空间" : item.teamId), kind,
      description: item.groupName, available: true, isCurrent: false, sortOrder: workspace?.sortOrder ?? workspaces.length, lastSeenAt: checkedAt };
    if (workspace) Object.assign(workspace, nextWorkspace); else workspaces.push(nextWorkspace);
    const next = { id: projectId, workspaceId, name: item.projectName, shortId: old?.shortId || item.projectId.slice(0, 8), remoteId: item.projectId, remoteTeamId: item.teamId,
      homeUrl: `https://blueaivideo.com/home?projectId=${encodeURIComponent(item.projectId)}`, available: true,
      isCurrent: false, sortOrder: old?.sortOrder ?? previous.projects.length + index, lastSeenAt: checkedAt };
    const existing = projects.find(value => value.id === projectId);
    if (existing) Object.assign(existing, next); else projects.push(next);
  }
  // Reflect an already-confirmed MCP binding; directory reads never select one.
  const current = projects.find(item => item.available && item.remoteId === currentRemoteId);
  if (current) current.isCurrent = true;
  for (const workspace of workspaces) workspace.isCurrent = workspace.id === current?.workspaceId;
  return { ...previous, workspaces, projects, currentProjectId: current?.id ?? "", currentWorkspaceId: current?.workspaceId ?? "", syncedAt: checkedAt,
    officialDirectory: { checkedAt, complete: true } };
}
