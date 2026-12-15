import type { PlatformCatalogSnapshot, Project } from "../shared/contracts";
import { platformWorkspaceGroups, type PlatformWorkspaceGroup } from "../shared/platform-workspace-groups";
import type { PlatformProjectGroup } from "../shared/platform-project-groups";

/** Keep every draft attached to its original (catalog ID, workspace ID) pair,
 * even when a verified display row represents several historic aliases. */
export function projectGroupLocalDrafts(group: PlatformProjectGroup, projects: readonly Project[]): Project[] {
  return projects.filter(project => group.entries.some(entry => entry.id === project.platformProjectId && entry.workspaceId === project.platformWorkspaceId));
}

/** Display aliases never grant access or become a write target. Resolve a
 * usable raw catalog ID before opening the official create-project flow. */
export function availableWorkspaceId(catalog: PlatformCatalogSnapshot, group: PlatformWorkspaceGroup | undefined, preferredId?: string): string {
  if (!group) return "";
  const usable = (id: string | undefined): id is string => Boolean(id && group.workspaceIds.includes(id)
    && catalog.workspaces.some(workspace => workspace.id === id && workspace.available));
  return usable(preferredId) ? preferredId : usable(catalog.currentWorkspaceId) ? catalog.currentWorkspaceId
    : group.workspaceIds.find(id => usable(id)) ?? "";
}

/** Both project entry points show the same available groups. Retained,
 * unavailable history stays in the catalog rather than appearing as a new
 * selectable space; this projection never changes a project binding. */
export function platformWorkspaceSelection(catalog: PlatformCatalogSnapshot, preferredId?: string) {
  const workspaces = platformWorkspaceGroups(catalog).filter(workspace => workspace.available);
  const workspace = workspaces.find(item => item.workspaceIds.includes(preferredId ?? ""))
    ?? workspaces.find(item => item.workspaceIds.includes(catalog.currentWorkspaceId)) ?? workspaces[0];
  return { workspaces, workspace, workspaceId: availableWorkspaceId(catalog, workspace, preferredId) };
}
