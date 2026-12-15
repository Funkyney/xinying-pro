import type { OfficialMcpProject, PlatformCatalogSnapshot, PlatformProject, PlatformWorkspace } from "../../src/shared/contracts";

export const workspaceAuthorizationScope = "a".repeat(64);
export const otherWorkspaceAuthorizationScope = "b".repeat(64);

export const migrationWorkspace = (id: string, kind: PlatformWorkspace["kind"], sortOrder: number): PlatformWorkspace => ({
  id, kind, name: kind === "personal" ? "个人空间" : "同名团队", description: "组织", available: true,
  isCurrent: false, sortOrder, lastSeenAt: "before",
});

export const migrationProject = (id: string, workspaceId: string, remoteId: string): PlatformProject => ({
  id, workspaceId, remoteId, name: id, shortId: id,
  homeUrl: remoteId ? `https://blueaivideo.com/home?projectId=${remoteId}` : "",
  available: true, isCurrent: false, sortOrder: 0, lastSeenAt: "before",
});

/** Actual old website projection shape: owner metadata was not persisted. */
export function legacyWebsiteWorkspaceCatalog(stale = false): PlatformCatalogSnapshot {
  return { workspaces: [migrationWorkspace("legacy-personal-hash", "personal", 0), migrationWorkspace("legacy-team-hash", "team", 1)],
    projects: [migrationProject("legacy-private", "legacy-personal-hash", "old-private"), migrationProject("legacy-team", "legacy-team-hash", "old-team"),
      ...(stale ? [migrationProject("missing-cached-project", "legacy-team-hash", "")] : [])],
    currentWorkspaceId: "", currentProjectId: "", customerOptions: [], creationTypeOptions: [], syncedAt: "before" };
}

export const migrationDirectoryItem = (projectId: string, teamId = ""): OfficialMcpProject => ({
  contextRef: `ref-${projectId}`, projectId, projectName: projectId, groupId: "official-group", groupName: "组织",
  teamId, teamName: teamId ? "同名团队" : "", spaceType: teamId ? "TEAM" : "PRIVATE",
});

export const migrationDirectoryItems = (): OfficialMcpProject[] => [
  migrationDirectoryItem("new-private"), migrationDirectoryItem("new-team", "official-team"),
  migrationDirectoryItem("old-private"), migrationDirectoryItem("old-team", "official-team"),
];

/** Four raw old/new containers; two aliases of each exact official project.
 * No owner metadata yet: only a fresh complete official read may verify them. */
export function splitWorkspaceProjectAliasesCatalog(): PlatformCatalogSnapshot {
  const catalog = legacyWebsiteWorkspaceCatalog();
  catalog.workspaces.push(migrationWorkspace("official-private:official-group", "personal", 2), migrationWorkspace("official-team", "team", 3));
  catalog.projects.push({ ...migrationProject("official-private-project", "official-private:official-group", "old-private"), sortOrder: 2 },
    { ...migrationProject("official-team-project", "official-team", "old-team"), sortOrder: 3 });
  return catalog;
}
