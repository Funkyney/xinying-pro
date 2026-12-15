import type { PlatformCatalogSnapshot, PlatformWorkspace } from "./contracts";
import { generationRequestIdentity } from "./generation-receipt-target";

/** A display group only. Historic workspace IDs remain valid storage/target
 * identities; grouping must never rewrite jobs, plans, portraits or receipts. */
export interface PlatformWorkspaceGroup extends PlatformWorkspace { workspaceIds: string[] }

type WorkspaceEvidence = { teamId: string; groupId: string; accountScope?: string };
const identityText = (value: unknown, empty = false): value is string => typeof value === "string"
  && (empty || value.length > 0) && value.length <= 512 && value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value);

function workspaceEvidence(catalog: PlatformCatalogSnapshot, workspace: PlatformWorkspace): WorkspaceEvidence | null {
  const projects = catalog.projects.filter(project => project.workspaceId === workspace.id);
  const declared = workspace.officialIdentity;
  const claims: Array<{ teamId: string; groupId: string }> = [];
  if (declared !== undefined) {
    if (!declared || !identityText(declared.teamId, true) || !identityText(declared.groupId, workspace.kind === "team")
      || (workspace.kind === "team") !== Boolean(declared.teamId)
      || declared.accountScope !== undefined && !/^[a-f0-9]{64}$/.test(declared.accountScope)) return null;
    claims.push(declared);
  }
  for (const project of projects) {
    if (project.remoteTeamId === undefined && project.remoteGroupId === undefined) {
      // A complete directory keeps missing historic projects as unavailable.
      // Such unverified rows cannot negate an independently verified owner,
      // but an unresolved active project still prevents alias grouping.
      if (project.available) return null;
      continue;
    }
    if (!identityText(project.remoteTeamId, true) || (workspace.kind === "team") !== Boolean(project.remoteTeamId)
      || project.remoteGroupId !== undefined && !identityText(project.remoteGroupId, true)
      || !project.remoteId || generationRequestIdentity(project.homeUrl)?.projectId !== project.remoteId
      || workspace.kind === "personal" && !project.remoteGroupId) return null;
    claims.push({ teamId: project.remoteTeamId, groupId: project.remoteGroupId || "" });
  }
  const teams = new Set(claims.map(claim => claim.teamId));
  const groups = new Set(claims.map(claim => claim.groupId).filter(Boolean));
  if (!claims.length || teams.size !== 1 || groups.size > 1) return null;
  if (workspace.kind === "personal" && (!declared?.accountScope || groups.size !== 1)) return null;
  return { teamId: [...teams][0], groupId: [...groups][0] || "", accountScope: declared?.accountScope };
}

/** Exact official team IDs, not labels, identify a shared team. Conflicting or
 * incomplete evidence stays separate, including identically named teams.
 * Private aliases require the same organization + verified authorization scope. */
export function platformWorkspaceGroups(catalog: PlatformCatalogSnapshot): PlatformWorkspaceGroup[] {
  const evidence = new Map(catalog.workspaces.map(workspace => [workspace.id, workspaceEvidence(catalog, workspace)]));
  const groupIdsByTeam = new Map<string, Set<string>>();
  for (const value of evidence.values()) if (value?.teamId) {
    const groups = groupIdsByTeam.get(value.teamId) ?? new Set<string>();
    if (value.groupId) groups.add(value.groupId); groupIdsByTeam.set(value.teamId, groups);
  }
  const grouped = new Map<string, PlatformWorkspace[]>();
  for (const workspace of catalog.workspaces) {
    const value = evidence.get(workspace.id);
    const groups = value?.teamId ? groupIdsByTeam.get(value.teamId)! : new Set<string>();
    const key = !value ? JSON.stringify(["local", workspace.id]) : !value.teamId
      ? JSON.stringify(["personal", value.accountScope, value.groupId])
      : groups.size <= 1 ? JSON.stringify(["team", value.teamId]) : JSON.stringify(["local", workspace.id]);
    const members = grouped.get(key) ?? []; members.push(workspace); grouped.set(key, members);
  }
  const rank = (a: PlatformWorkspace, b: PlatformWorkspace) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id);
  return [...grouped.values()].map(members => {
    const ordered = [...members].sort(rank), primary = ordered[0];
    const label = [...ordered].sort((a, b) => Number(b.available) - Number(a.available) || b.lastSeenAt.localeCompare(a.lastSeenAt) || rank(a, b))[0];
    return { ...primary, name: label.name, description: label.description,
      available: members.some(workspace => workspace.available), isCurrent: members.some(workspace => workspace.isCurrent),
      lastSeenAt: label.lastSeenAt, workspaceIds: ordered.map(workspace => workspace.id) };
  }).sort(rank);
}

/** Reuse a unique verified official container, not a same-name local alias.
 * Private spaces additionally require the current connection's opaque scope. */
export function establishedOfficialWorkspace(catalog: PlatformCatalogSnapshot, teamId: string, groupId: string, accountScope?: string): string | undefined {
  if (!identityText(teamId, true) || !identityText(groupId, Boolean(teamId)) || !teamId && !/^[a-f0-9]{64}$/.test(accountScope || "")) return undefined;
  if (teamId && (catalog.projects.some(project => project.remoteTeamId === teamId && project.remoteGroupId && project.remoteGroupId !== groupId)
    || catalog.workspaces.some(workspace => workspace.officialIdentity?.teamId === teamId
      && workspace.officialIdentity.groupId && workspace.officialIdentity.groupId !== groupId))) return undefined;
  const matches = platformWorkspaceGroups(catalog).filter(workspace => {
    const value = workspaceEvidence(catalog, workspace);
    if (!value || value.teamId !== teamId || value.groupId && value.groupId !== groupId
      || !teamId && value.accountScope !== accountScope) return false;
    const groups = new Set(catalog.projects.filter(project => workspace.workspaceIds.includes(project.workspaceId))
      .map(project => project.remoteGroupId).filter(Boolean));
    return groups.size === 0 || groups.size === 1 && groups.has(groupId);
  });
  return matches.length === 1 ? matches[0].id : undefined;
}

export function establishedOfficialTeamWorkspace(catalog: PlatformCatalogSnapshot, teamId: string, groupId: string): string | undefined {
  return teamId ? establishedOfficialWorkspace(catalog, teamId, groupId) : undefined;
}
