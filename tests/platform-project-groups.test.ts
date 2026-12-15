import { describe, expect, it } from "vitest";
import { officialProjectCatalog } from "../src/main/official-mcp/project-directory";
import { platformProjectGroups } from "../src/shared/platform-project-groups";
import { migrationDirectoryItem, migrationProject, otherWorkspaceAuthorizationScope, splitWorkspaceProjectAliasesCatalog,
  workspaceAuthorizationScope } from "./fixtures/platform-workspace-migration";

const verifiedCatalog = () => officialProjectCatalog([migrationDirectoryItem("old-private"), migrationDirectoryItem("old-team", "official-team")],
  splitWorkspaceProjectAliasesCatalog(), [], "old-team", "after", workspaceAuthorizationScope);

describe("verified project-alias read projections", () => {
  it("projects four raw aliases into two official projects without rewriting any identity", () => {
    const catalog = verifiedCatalog(), before = structuredClone(catalog);
    const groups = platformProjectGroups(catalog);
    expect(groups).toHaveLength(2);
    expect(groups[0].projectIds).toEqual(["legacy-private", "official-private-project"]);
    expect(groups[1].projectIds).toEqual(["legacy-team", "official-team-project"]);
    expect(groups[1].entries.map(project => [project.id, project.workspaceId])).toEqual([
      ["legacy-team", "legacy-team-hash"], ["official-team-project", "official-team"],
    ]);
    expect(groups[1].isCurrent).toBe(true);
    expect(catalog).toEqual(before);
  });
  it("keeps stable representatives when array order and current markers change", () => {
    const catalog = verifiedCatalog(), first = platformProjectGroups(catalog).map(group => [group.id, group.workspaceId, group.projectIds]);
    catalog.projects.reverse(); catalog.workspaces.reverse();
    catalog.projects.forEach(project => { project.isCurrent = project.id === "official-team-project"; });
    expect(platformProjectGroups(catalog).map(group => [group.id, group.workspaceId, group.projectIds])).toEqual(first);
  });
  it("selects an available raw representative and aggregates a nonrepresentative current marker", () => {
    const catalog = verifiedCatalog();
    catalog.projects.find(project => project.id === "legacy-team")!.available = false;
    catalog.projects.forEach(project => { project.isCurrent = project.id === "legacy-team"; });
    expect(platformProjectGroups(catalog).find(group => group.remoteId === "old-team"))
      .toMatchObject({ id: "official-team-project", workspaceId: "official-team", available: true, isCurrent: true });
  });
  it.each(["missing-project-team", "missing-project-group", "missing-workspace-owner", "project-url-conflict", "project-team-conflict",
    "project-group-conflict", "workspace-team-conflict", "workspace-group-conflict"])("keeps a conflicting or incomplete team alias separate: %s", conflict => {
    const catalog = verifiedCatalog(), alias = catalog.projects.find(project => project.id === "official-team-project")!;
    const workspace = catalog.workspaces.find(workspace => workspace.id === alias.workspaceId)!;
    if (conflict === "missing-project-team") delete alias.remoteTeamId;
    if (conflict === "missing-project-group") delete alias.remoteGroupId;
    if (conflict === "missing-workspace-owner") delete workspace.officialIdentity;
    if (conflict === "project-url-conflict") alias.homeUrl = "https://blueaivideo.com/home?projectId=foreign";
    if (conflict === "project-team-conflict") alias.remoteTeamId = "foreign-team";
    if (conflict === "project-group-conflict") alias.remoteGroupId = "foreign-group";
    if (conflict === "workspace-team-conflict") workspace.officialIdentity!.teamId = "foreign-team";
    if (conflict === "workspace-group-conflict") workspace.officialIdentity!.groupId = "foreign-group";
    const groups = platformProjectGroups(catalog).filter(group => group.remoteId === "old-team");
    expect(groups).toHaveLength(2);
    groups.forEach(group => { expect(group.projectIds).toEqual([group.id]); expect(group.entries).toHaveLength(1); });
  });
  it.each(["missing-scope", "different-scope", "different-group"])("keeps identically named private spaces separate: %s", conflict => {
    const catalog = verifiedCatalog(), workspace = catalog.workspaces.find(workspace => workspace.id === "official-private:official-group")!;
    if (conflict === "missing-scope") delete workspace.officialIdentity!.accountScope;
    if (conflict === "different-scope") workspace.officialIdentity!.accountScope = otherWorkspaceAuthorizationScope;
    if (conflict === "different-group") {
      workspace.officialIdentity!.groupId = "foreign";
      catalog.projects.find(project => project.id === "official-private-project")!.remoteGroupId = "foreign";
    }
    expect(platformProjectGroups(catalog).filter(group => group.remoteId === "old-private")).toHaveLength(2);
  });
  it.each(["missing-url", "missing-remote", "contradictory-remote", "contradictory-url"])("does not ignore a third partial candidate while grouping two aliases: %s", conflict => {
    const catalog = verifiedCatalog();
    const third = { ...catalog.projects.find(project => project.id === "legacy-team")!, id: "third", sortOrder: 9 };
    if (conflict === "missing-url") third.homeUrl = "";
    if (conflict === "missing-remote") third.remoteId = "";
    if (conflict === "contradictory-remote") third.remoteId = "foreign";
    if (conflict === "contradictory-url") third.homeUrl = "https://blueaivideo.com/home?projectId=foreign";
    catalog.projects.push(third);
    const groups = platformProjectGroups(catalog);
    expect(groups.filter(group => group.projectIds.includes("legacy-team") || group.projectIds.includes("official-team-project"))).toHaveLength(2);
    expect(groups.every(group => !group.projectIds.includes("third") || group.projectIds.length === 1)).toBe(true);
  });
  it("does not group same-label but different official project IDs", () => {
    const catalog = verifiedCatalog();
    const newProject = { ...migrationProject("another", "official-team", "another-remote"), name: "old-team", remoteTeamId: "official-team", remoteGroupId: "official-group" };
    catalog.projects.push(newProject);
    expect(platformProjectGroups(catalog)).toHaveLength(3);
  });
  it.each(["team", "group"])("rejects an alias container with another project's explicit conflicting %s, but not unknown cache", conflict => {
    const catalog = verifiedCatalog();
    const cached = { ...migrationProject("historic-cache", "legacy-team-hash", ""), available: false };
    catalog.projects.push(cached);
    expect(platformProjectGroups(catalog).filter(group => group.remoteId === "old-team")).toHaveLength(1);
    if (conflict === "team") cached.remoteTeamId = "foreign-team";
    else cached.remoteGroupId = "foreign-group";
    expect(platformProjectGroups(catalog).filter(group => group.remoteId === "old-team")).toHaveLength(2);
  });
});
