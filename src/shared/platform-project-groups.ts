import type { PlatformCatalogSnapshot, PlatformProject } from "./contracts";
import { generationRequestIdentity } from "./generation-receipt-target";

/** Read/display projection only. The original directory IDs, workspace IDs,
 * local targets and immutable generation snapshots are never rewritten. */
export interface PlatformProjectGroup extends PlatformProject {
  projectIds: string[];
  entries: PlatformProject[];
}

const identityText = (value: unknown, empty = false): value is string => typeof value === "string"
  && (empty || value.length > 0) && value.length <= 512 && value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value);

function officialOwner(catalog: PlatformCatalogSnapshot, project: PlatformProject): string | null {
  const workspace = catalog.workspaces.find(value => value.id === project.workspaceId), owner = workspace?.officialIdentity;
  if (!workspace || !owner || !identityText(project.remoteId)
    || generationRequestIdentity(project.homeUrl)?.projectId !== project.remoteId
    || !identityText(project.remoteTeamId, true) || !identityText(project.remoteGroupId, Boolean(project.remoteTeamId))
    || owner.teamId !== project.remoteTeamId || owner.groupId !== project.remoteGroupId
    || (workspace.kind === "team") !== Boolean(owner.teamId)
    || !owner.teamId && !/^[a-f0-9]{64}$/.test(owner.accountScope || "")) return null;
  if (catalog.projects.some(entry => entry.workspaceId === workspace.id
    && (entry.remoteTeamId !== undefined && entry.remoteTeamId !== owner.teamId
      || entry.remoteGroupId && entry.remoteGroupId !== owner.groupId))) return null;
  return JSON.stringify([project.remoteId, owner.teamId, owner.groupId, owner.teamId ? "" : owner.accountScope]);
}

/** A group exists only when EVERY catalog entry claiming that remote project
 * agrees. An incomplete/conflicting third alias must not be silently excluded
 * while the remaining two are mistaken for a verified unique destination. */
export function platformProjectGroups(catalog: PlatformCatalogSnapshot): PlatformProjectGroup[] {
  const claims = new Map<string, PlatformProject[]>(), owners = new Map<PlatformProject, string | null>();
  for (const project of catalog.projects) {
    owners.set(project, officialOwner(catalog, project));
    const remote = generationRequestIdentity(project.homeUrl)?.projectId;
    for (const id of new Set([project.remoteId, remote].filter((value): value is string => identityText(value)))) {
      const entries = claims.get(id) ?? []; entries.push(project); claims.set(id, entries);
    }
  }
  const verified = new Map<string, string>();
  for (const [remoteId, entries] of claims) {
    const owner = owners.get(entries[0]);
    if (owner && entries.every(entry => entry.remoteId === remoteId && owners.get(entry) === owner)) verified.set(remoteId, owner);
  }
  const grouped = new Map<string, PlatformProject[]>();
  for (const project of catalog.projects) {
    const key = verified.get(project.remoteId) || JSON.stringify(["raw", project.id]);
    const entries = grouped.get(key) ?? []; entries.push(project); grouped.set(key, entries);
  }
  const rank = (a: PlatformProject, b: PlatformProject) => Number(b.available) - Number(a.available)
    || a.sortOrder - b.sortOrder || a.id.localeCompare(b.id);
  return [...grouped.values()].map(entries => {
    const ordered = [...entries].sort(rank), primary = ordered[0];
    const label = [...ordered].sort((a, b) => Number(b.available) - Number(a.available)
      || b.lastSeenAt.localeCompare(a.lastSeenAt) || rank(a, b))[0];
    return { ...primary, name: label.name, shortId: label.shortId,
      available: entries.some(entry => entry.available), isCurrent: entries.some(entry => entry.isCurrent),
      lastSeenAt: label.lastSeenAt, projectIds: ordered.map(entry => entry.id), entries: ordered };
  }).sort(rank);
}
