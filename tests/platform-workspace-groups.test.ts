import { describe, expect, it } from "vitest";
import { establishedOfficialTeamWorkspace, platformWorkspaceGroups } from "../src/shared/platform-workspace-groups";
import { workspaceAliasesCatalog } from "./fixtures/platform-workspace-aliases";

describe("exact official workspace alias grouping", () => {
  it("shows one team containing all 119 + 7 projects without modifying any storage identities", () => {
    const catalog = workspaceAliasesCatalog(), before = structuredClone(catalog);
    const groups = platformWorkspaceGroups(catalog);
    expect(groups).toHaveLength(2);
    expect(groups[1]).toMatchObject({ id: "legacy-hashed-team", name: "同一个团队", isCurrent: true,
      workspaceIds: ["legacy-hashed-team", "official-team"] });
    expect(catalog.projects.filter(project => groups[1].workspaceIds.includes(project.workspaceId))).toHaveLength(126);
    expect(catalog).toEqual(before);
  });
  it("uses a stable representative irrespective of directory order or current selection", () => {
    const catalog = workspaceAliasesCatalog();
    const initial = platformWorkspaceGroups(catalog);
    catalog.workspaces.reverse(); catalog.projects.reverse();
    catalog.workspaces.forEach(workspace => { workspace.isCurrent = workspace.id === "legacy-hashed-team"; });
    expect(platformWorkspaceGroups(catalog)).toEqual(initial);
  });
  it.each(["different-team", "different-group", "missing-team", "invalid-url", "mixed-owner", "no-projects", "personal"])("never merges merely by matching labels: %s", conflict => {
    const catalog = workspaceAliasesCatalog(2, 2), mcp = catalog.projects.filter(project => project.workspaceId === "official-team");
    if (conflict === "different-team") mcp.forEach(project => { project.remoteTeamId = "another-team"; });
    if (conflict === "different-group") mcp.forEach(project => { project.remoteGroupId = "another-group"; });
    if (conflict === "missing-team") delete mcp[0].remoteTeamId;
    if (conflict === "invalid-url") mcp[0].homeUrl = "https://blueaivideo.com/home?projectId=foreign";
    if (conflict === "mixed-owner") mcp[0].remoteTeamId = "another-team";
    if (conflict === "no-projects") catalog.projects = catalog.projects.filter(project => project.workspaceId !== "official-team");
    if (conflict === "personal") catalog.workspaces[2].kind = "personal";
    expect(platformWorkspaceGroups(catalog)).toHaveLength(3);
  });
  it("groups already verified legacy team metadata without requiring a new remote sync", () => {
    const catalog = workspaceAliasesCatalog(2, 2);
    catalog.projects.forEach(project => { delete project.remoteGroupId; });
    expect(platformWorkspaceGroups(catalog)).toHaveLength(2);
    expect(establishedOfficialTeamWorkspace(catalog, "official-team", "official-group")).toBe("legacy-hashed-team");
  });
  it("keeps projects in an unavailable historic alias visible with the available group", () => {
    const catalog = workspaceAliasesCatalog(2, 2);
    catalog.workspaces[1].available = false;
    expect(platformWorkspaceGroups(catalog)[1]).toMatchObject({ available: true, isCurrent: true, workspaceIds: ["legacy-hashed-team", "official-team"] });
  });
  it("reuses only a unique established exact team and organization for new projects", () => {
    const catalog = workspaceAliasesCatalog(2, 2);
    expect(establishedOfficialTeamWorkspace(catalog, "official-team", "official-group")).toBe("legacy-hashed-team");
    expect(establishedOfficialTeamWorkspace(catalog, "official-team", "foreign")).toBeUndefined();
    expect(establishedOfficialTeamWorkspace(catalog, "foreign", "official-group")).toBeUndefined();
    expect(establishedOfficialTeamWorkspace(catalog, "", "official-group")).toBeUndefined();
    catalog.projects[0].remoteGroupId = "foreign";
    expect(establishedOfficialTeamWorkspace(catalog, "official-team", "official-group")).toBeUndefined();
  });
});
