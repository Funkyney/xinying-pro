import type { PlatformCatalogSnapshot, PlatformProject } from "../../src/shared/contracts";

export function workspaceAliasesCatalog(legacyCount = 119, officialCount = 7): PlatformCatalogSnapshot {
  const workspace = (id: string, sortOrder: number) => ({ id, name: "同一个团队", kind: "team" as const, description: "组织",
    available: true, isCurrent: id === "official-team", sortOrder, lastSeenAt: "2026-12-10T02:18:37.926Z" });
  const project = (id: string, workspaceId: string, index: number): PlatformProject => ({ id, workspaceId, remoteId: `remote-${id}`,
    remoteTeamId: "official-team", remoteGroupId: "official-group", name: `项目 ${id}`, shortId: id, sortOrder: index,
    homeUrl: `https://blueaivideo.com/home?projectId=remote-${id}`, available: true, isCurrent: id === "mcp-0", lastSeenAt: "now" });
  return { workspaces: [{ ...workspace("personal", 0), name: "个人空间", kind: "personal", isCurrent: false },
    workspace("legacy-hashed-team", 1), workspace("official-team", 2)],
    projects: [...Array.from({ length: legacyCount }, (_, index) => project(`legacy-${index}`, "legacy-hashed-team", index)),
      ...Array.from({ length: officialCount }, (_, index) => project(`mcp-${index}`, "official-team", legacyCount + index))],
    currentWorkspaceId: "official-team", currentProjectId: "mcp-0", customerOptions: [], creationTypeOptions: [], syncedAt: "now" };
}
