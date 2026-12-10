import type { PlatformCatalogSnapshot, PlatformWorkspace } from "./contracts";
import { generationRequestIdentity } from "./generation-receipt-target";

/** A display group only. Historic workspace IDs remain valid storage/target
 * identities; grouping must never rewrite jobs, plans, portraits or receipts. */
export interface PlatformWorkspaceGroup extends PlatformWorkspace { workspaceIds: string[] }

function teamEvidence(catalog: PlatformCatalogSnapshot, workspace: PlatformWorkspace): { teamId: string; groupIds: string[] } | null {
  if (workspace.kind !== "team") return null;
  const projects = catalog.projects.filter(project => project.workspaceId === workspace.id);
  if (!projects.length || projects.some(project => !project.remoteTeamId || !project.remoteId
    || generationRequestIdentity(project.homeUrl)?.projectId !== project.remoteId)) return null;
  const teams = new Set(projects.map(project => project.remoteTeamId!));
  const groupIds = [...new Set(projects.map(project => project.remoteGroupId).filter((id): id is string => Boolean(id)))];
  return teams.size === 1 && groupIds.length <= 1 ? { teamId: [...teams][0], groupIds } : null;
}

/** Exact official team IDs, not labels, identify a shared team. Conflicting or
 * incomplete evidence stays separate, including identically named teams. */
export function platformWorkspaceGroups(catalog: PlatformCatalogSnapshot): PlatformWorkspaceGroup[] {
  const evidence = new Map(catalog.workspaces.map(workspace => [workspace.id, teamEvidence(catalog, workspace)]));
  const groupIdsByTeam = new Map<string, Set<string>>();
  for (const value of evidence.values()) if (value) {
    const groups = groupIdsByTeam.get(value.teamId) ?? new Set<string>();
    value.groupIds.forEach(id => groups.add(id)); groupIdsByTeam.set(value.teamId, groups);
  }
  const grouped = new Map<string, PlatformWorkspace[]>();
  for (const workspace of catalog.workspaces) {
    const value = evidence.get(workspace.id);
    const key = value && groupIdsByTeam.get(value.teamId)!.size <= 1 ? JSON.stringify(["team", value.teamId]) : JSON.stringify(["local", workspace.id]);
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

/** Prevent new official projects from inventing a second workspace alias when
 * the exact team already has an established catalog identity. */
export function establishedOfficialTeamWorkspace(catalog: PlatformCatalogSnapshot, teamId: string, groupId: string): string | undefined {
  if (!teamId) return undefined;
  if (catalog.projects.some(project => project.remoteTeamId === teamId && project.remoteGroupId && project.remoteGroupId !== groupId)) return undefined;
  const matches = platformWorkspaceGroups(catalog).filter(workspace => {
    const value = teamEvidence(catalog, workspace);
    if (!value || value.teamId !== teamId) return false;
    const groups = new Set(catalog.projects.filter(project => workspace.workspaceIds.includes(project.workspaceId))
      .map(project => project.remoteGroupId).filter(Boolean));
    return groups.size === 0 || groups.size === 1 && groups.has(groupId);
  });
  return matches.length === 1 ? matches[0].id : undefined;
}
