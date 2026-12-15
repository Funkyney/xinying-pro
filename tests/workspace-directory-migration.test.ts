import { describe, expect, it } from "vitest";
import { officialProjectCatalog } from "../src/main/official-mcp/project-directory";
import { establishedOfficialWorkspace, platformWorkspaceGroups } from "../src/shared/platform-workspace-groups";
import { platformProjectGroups } from "../src/shared/platform-project-groups";
import type { Project } from "../src/shared/contracts";
import { legacyWebsiteWorkspaceCatalog, migrationDirectoryItem, migrationDirectoryItems, migrationProject, migrationWorkspace,
  otherWorkspaceAuthorizationScope, splitWorkspaceProjectAliasesCatalog, workspaceAuthorizationScope } from "./fixtures/platform-workspace-migration";

describe("old website to official workspace directory migration", () => {
  it("verifies old/new duplicate project aliases in place while retaining a nonrepresentative local draft binding", () => {
    const previous = splitWorkspaceProjectAliasesCatalog();
    previous.currentProjectId = "official-team-project"; previous.currentWorkspaceId = "official-team";
    const locals = [{ id: "local-draft", platformProjectId: "official-team-project", platformWorkspaceId: "official-team",
      platformUrl: "https://blueaivideo.com/avpAgent?projectId=old-team&sessionId=kept", prompt: "保留原稿" }] as Project[];
    const before = structuredClone({ previous, locals });
    const items = [migrationDirectoryItem("old-private"), migrationDirectoryItem("old-team", "official-team")];
    const result = officialProjectCatalog(items, previous, locals, "old-team", "after", workspaceAuthorizationScope);
    expect(result.projects.map(project => [project.id, project.workspaceId])).toEqual(previous.projects.map(project => [project.id, project.workspaceId]));
    expect(result.projects.filter(project => project.available)).toHaveLength(4);
    expect(result.currentProjectId).toBe("official-team-project"); expect(result.currentWorkspaceId).toBe("official-team");
    expect(platformWorkspaceGroups(result)).toHaveLength(2); expect(platformProjectGroups(result)).toHaveLength(2);
    expect({ previous, locals }).toEqual(before);
    const again = officialProjectCatalog([...items].reverse(), result, locals, "old-team", "again", workspaceAuthorizationScope);
    expect(again.projects.map(project => [project.id, project.workspaceId])).toEqual(result.projects.map(project => [project.id, project.workspaceId]));
    expect(platformProjectGroups(again).map(group => group.projectIds)).toEqual(platformProjectGroups(result).map(group => group.projectIds));
  });
  it.each(["missing-remote", "missing-url"])("fills a duplicate alias's %s from an exact noncontradictory official locator", missing => {
    const previous = splitWorkspaceProjectAliasesCatalog(), alias = previous.projects.find(project => project.id === "official-team-project")!;
    if (missing === "missing-remote") alias.remoteId = "";
    if (missing === "missing-url") alias.homeUrl = "";
    const locals = [{ id: "local-draft", platformProjectId: alias.id, platformWorkspaceId: alias.workspaceId,
      platformUrl: "https://blueaivideo.com/avpAgent?projectId=old-team&sessionId=kept" }] as Project[];
    const before = structuredClone({ previous, locals });
    const result = officialProjectCatalog([migrationDirectoryItem("old-team", "official-team")], previous, locals, "old-team", "after", workspaceAuthorizationScope);
    expect(result.projects.find(project => project.id === alias.id)).toMatchObject({ id: alias.id, workspaceId: alias.workspaceId,
      remoteId: "old-team", homeUrl: "https://blueaivideo.com/home?projectId=old-team" });
    expect(platformProjectGroups(result).find(group => group.remoteId === "old-team")?.projectIds).toEqual(["legacy-team", "official-team-project"]);
    expect({ previous, locals }).toEqual(before);
  });
  it.each(["contradictory-url", "foreign-remote", "invalid-url"])("does not adopt a duplicate catalog alias with %s", conflict => {
    const previous = splitWorkspaceProjectAliasesCatalog(), alias = previous.projects.find(project => project.id === "official-team-project")!;
    if (conflict === "contradictory-url") alias.homeUrl = "https://blueaivideo.com/home?projectId=foreign";
    if (conflict === "foreign-remote") alias.remoteId = "foreign";
    if (conflict === "invalid-url") alias.homeUrl = "https://foreign.invalid/home?projectId=old-team";
    const before = structuredClone(previous);
    expect(() => officialProjectCatalog([migrationDirectoryItem("old-team", "official-team")], previous, [], "", "after", workspaceAuthorizationScope))
      .toThrow("DIR_CATALOG_ALIASES");
    expect(previous).toEqual(before);
  });
  it("does not infer an unlocated old catalog row from its label or overwrite a draft bound to it", () => {
    const previous = splitWorkspaceProjectAliasesCatalog(), alias = previous.projects.find(project => project.id === "official-team-project")!;
    alias.remoteId = ""; alias.homeUrl = ""; alias.name = "old-team";
    const locals = [{ platformProjectId: alias.id, platformWorkspaceId: alias.workspaceId,
      platformUrl: "https://blueaivideo.com/avpAgent?projectId=old-team&sessionId=kept" }] as Project[];
    const before = structuredClone({ previous, locals });
    expect(() => officialProjectCatalog([migrationDirectoryItem("old-team", "official-team")], previous, locals, "", "after", workspaceAuthorizationScope))
      .toThrow("DIR_PROJECT_MAPPING");
    expect({ previous, locals }).toEqual(before);
  });
  it("does not repair a local workspace mismatch merely because its raw alias belongs to the same remote project", () => {
    const previous = splitWorkspaceProjectAliasesCatalog();
    const locals = [{ platformProjectId: "official-team-project", platformWorkspaceId: "legacy-team-hash",
      platformUrl: "https://blueaivideo.com/avpAgent?projectId=old-team&sessionId=kept" }] as Project[];
    expect(() => officialProjectCatalog([migrationDirectoryItem("old-team", "official-team")], previous, locals, "", "after", workspaceAuthorizationScope))
      .toThrow("DIR_WORKSPACE_MAPPING");
  });
  it.each([false, true])("reuses exact old personal/team containers before new items, stale unknown cache=%s", stale => {
    const previous = legacyWebsiteWorkspaceCatalog(stale), before = structuredClone(previous);
    const result = officialProjectCatalog(migrationDirectoryItems(), previous, [], "new-team", "after", workspaceAuthorizationScope);
    expect(result.workspaces.map(workspace => workspace.id)).toEqual(["legacy-personal-hash", "legacy-team-hash"]);
    expect(result.projects.find(project => project.remoteId === "new-private")?.workspaceId).toBe("legacy-personal-hash");
    expect(result.projects.find(project => project.remoteId === "new-team")?.workspaceId).toBe("legacy-team-hash");
    expect(result.workspaces[0].officialIdentity).toEqual({ teamId: "", groupId: "official-group", accountScope: workspaceAuthorizationScope });
    expect(platformWorkspaceGroups(result)).toHaveLength(2);
    if (stale) expect(result.projects.find(project => project.id === "missing-cached-project")).toMatchObject({ available: false, workspaceId: "legacy-team-hash" });
    expect(previous).toEqual(before);
  });

  it("does not allocate new aliases when official item order changes or the directory is refreshed", () => {
    const previous = legacyWebsiteWorkspaceCatalog(true), items = migrationDirectoryItems();
    const first = officialProjectCatalog(items, previous, [], "", "after", workspaceAuthorizationScope);
    const reverse = officialProjectCatalog([...items].reverse(), previous, [], "", "after", workspaceAuthorizationScope);
    const again = officialProjectCatalog(items, first, [], "", "again", workspaceAuthorizationScope);
    for (const catalog of [first, reverse, again]) {
      expect(catalog.workspaces.map(workspace => workspace.id)).toEqual(["legacy-personal-hash", "legacy-team-hash"]);
      expect(catalog.projects.filter(project => project.available).map(project => project.workspaceId).sort())
        .toEqual(["legacy-personal-hash", "legacy-personal-hash", "legacy-team-hash", "legacy-team-hash"]);
    }
  });

  it("groups previously split aliases only after current exact project anchors verify their owners", () => {
    const previous = legacyWebsiteWorkspaceCatalog(true);
    previous.workspaces.push(migrationWorkspace("official-private:official-group", "personal", 2), migrationWorkspace("official-team", "team", 3));
    previous.projects.push(migrationProject("new-private", "official-private:official-group", "new-private"), migrationProject("new-team", "official-team", "new-team"));
    const before = structuredClone(previous);
    expect(platformWorkspaceGroups(previous)).toHaveLength(4);
    const result = officialProjectCatalog(migrationDirectoryItems(), previous, [], "new-team", "after", workspaceAuthorizationScope);
    const groups = platformWorkspaceGroups(result);
    expect(result.workspaces).toHaveLength(4);
    expect(groups).toHaveLength(2);
    expect(groups[0].workspaceIds).toEqual(["legacy-personal-hash", "official-private:official-group"]);
    expect(groups[1].workspaceIds).toEqual(["legacy-team-hash", "official-team"]);
    expect(result.projects.map(project => [project.id, project.workspaceId])).toEqual(previous.projects.map(project => [project.id, project.workspaceId]));
    expect(previous).toEqual(before);
  });

  it("retains unproved same-name personal containers without adopting their IDs", () => {
    const previous = legacyWebsiteWorkspaceCatalog();
    const result = officialProjectCatalog([migrationDirectoryItem("unrelated-private")], previous, [], "", "after", workspaceAuthorizationScope);
    expect(result.workspaces.find(workspace => workspace.id === "legacy-personal-hash")).toMatchObject({ available: false });
    expect(result.projects.find(project => project.remoteId === "unrelated-private")?.workspaceId)
      .toBe(`official-private:${workspaceAuthorizationScope}:official-group`);
    expect(platformWorkspaceGroups(result).filter(workspace => workspace.available)).toHaveLength(1);
  });

  it.each(["workspace-team", "workspace-group", "project-team", "project-group"])("fails closed on an explicitly conflicting %s", conflict => {
    const previous = legacyWebsiteWorkspaceCatalog();
    const workspace = previous.workspaces[1];
    if (conflict === "workspace-team") workspace.officialIdentity = { teamId: "foreign-team", groupId: "official-group" };
    if (conflict === "workspace-group") workspace.officialIdentity = { teamId: "official-team", groupId: "foreign-group" };
    if (conflict === "project-team") previous.projects[1].remoteTeamId = "foreign-team";
    if (conflict === "project-group") previous.projects[1].remoteGroupId = "foreign-group";
    const before = structuredClone(previous);
    expect(() => officialProjectCatalog(migrationDirectoryItems(), previous, [], "", "after", workspaceAuthorizationScope)).toThrow("DIR_WORKSPACE_OWNER");
    expect(previous).toEqual(before);
  });

  it("reverifies a rotated OAuth scope only through the same freshly read exact private project", () => {
    const previous = officialProjectCatalog(migrationDirectoryItems(), legacyWebsiteWorkspaceCatalog(), [], "", "before", workspaceAuthorizationScope);
    const before = structuredClone(previous);
    const result = officialProjectCatalog(migrationDirectoryItems(), previous, [], "", "after", otherWorkspaceAuthorizationScope);
    expect(result.workspaces).toHaveLength(2);
    expect(result.workspaces[0]).toMatchObject({ id: "legacy-personal-hash", officialIdentity: { teamId: "", groupId: "official-group", accountScope: otherWorkspaceAuthorizationScope } });
    expect(result.projects.map(project => [project.id, project.workspaceId])).toEqual(previous.projects.map(project => [project.id, project.workspaceId]));
    expect(previous).toEqual(before);
  });

  it("does not adopt the prior authorization's private container just because the organization matches", () => {
    const previous = legacyWebsiteWorkspaceCatalog();
    const first = officialProjectCatalog(migrationDirectoryItems(), previous, [], "", "after", workspaceAuthorizationScope);
    const result = officialProjectCatalog([migrationDirectoryItem("another-private")], first, [], "", "next", otherWorkspaceAuthorizationScope);
    expect(result.projects.find(project => project.remoteId === "another-private")?.workspaceId)
      .toBe(`official-private:${otherWorkspaceAuthorizationScope}:official-group`);
    expect(result.workspaces.find(workspace => workspace.id === "legacy-personal-hash")?.officialIdentity?.accountScope).toBe(workspaceAuthorizationScope);
    expect(establishedOfficialWorkspace(result, "", "official-group", workspaceAuthorizationScope)).toBe("legacy-personal-hash");
    expect(establishedOfficialWorkspace(result, "", "official-group", otherWorkspaceAuthorizationScope))
      .toBe(`official-private:${otherWorkspaceAuthorizationScope}:official-group`);
  });
});

describe("verified private and historical workspace display aliases", () => {
  const aliases = () => {
    const catalog = legacyWebsiteWorkspaceCatalog();
    catalog.workspaces = [migrationWorkspace("private-one", "personal", 0), migrationWorkspace("private-two", "personal", 1)];
    catalog.workspaces.forEach(workspace => { workspace.officialIdentity = { teamId: "", groupId: "official-group", accountScope: workspaceAuthorizationScope }; });
    catalog.projects = [migrationProject("one", "private-one", "one"), migrationProject("two", "private-two", "two")];
    catalog.projects.forEach(project => { project.remoteTeamId = ""; project.remoteGroupId = "official-group"; });
    return catalog;
  };
  it("groups same authorization and exact organization without changing either raw workspace", () => {
    const catalog = aliases(), before = structuredClone(catalog);
    expect(platformWorkspaceGroups(catalog)[0].workspaceIds).toEqual(["private-one", "private-two"]);
    expect(establishedOfficialWorkspace(catalog, "", "official-group", workspaceAuthorizationScope)).toBe("private-one");
    expect(establishedOfficialWorkspace(catalog, "", "foreign", workspaceAuthorizationScope)).toBeUndefined();
    expect(establishedOfficialWorkspace(catalog, "", "official-group")).toBeUndefined();
    expect(catalog).toEqual(before);
  });
  it.each(["scope", "missing-scope", "organization", "opposite-project-owner", "invalid-project-url"])("does not group matching private labels with %s", conflict => {
    const catalog = aliases(), identity = catalog.workspaces[1].officialIdentity!;
    if (conflict === "scope") identity.accountScope = otherWorkspaceAuthorizationScope;
    if (conflict === "missing-scope") delete identity.accountScope;
    if (conflict === "organization") { identity.groupId = "another-group"; catalog.projects[1].remoteGroupId = "another-group"; }
    if (conflict === "opposite-project-owner") catalog.projects[1].remoteTeamId = "foreign-team";
    if (conflict === "invalid-project-url") catalog.projects[1].homeUrl = "https://blueaivideo.com/home?projectId=foreign";
    expect(platformWorkspaceGroups(catalog)).toHaveLength(2);
  });
  it("ignores only undeclared unavailable cache, never an explicit opposite team owner", () => {
    const catalog = legacyWebsiteWorkspaceCatalog();
    catalog.workspaces = [migrationWorkspace("old-team", "team", 0), migrationWorkspace("new-team", "team", 1)];
    catalog.workspaces.forEach(workspace => { workspace.officialIdentity = { teamId: "official-team", groupId: "official-group" }; });
    catalog.projects = [migrationProject("one", "old-team", "one"), migrationProject("two", "new-team", "two")];
    catalog.projects.forEach(project => { project.remoteTeamId = "official-team"; project.remoteGroupId = "official-group"; });
    catalog.projects.push({ ...migrationProject("unverified-cache", "old-team", ""), available: false });
    expect(platformWorkspaceGroups(catalog)).toHaveLength(1);
    catalog.projects.at(-1)!.remoteTeamId = "foreign-team";
    expect(platformWorkspaceGroups(catalog)).toHaveLength(2);
  });
});
