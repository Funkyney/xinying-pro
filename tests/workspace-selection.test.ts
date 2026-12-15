import { expect, it } from "vitest";
import { availableWorkspaceId, platformWorkspaceSelection, projectGroupLocalDrafts } from "../src/renderer/workspace-selection";
import { platformWorkspaceGroups } from "../src/shared/platform-workspace-groups";
import { workspaceAliasesCatalog } from "./fixtures/platform-workspace-aliases";
import { platformProjectGroups } from "../src/shared/platform-project-groups";
import type { Project } from "../src/shared/contracts";

it("resolves an unavailable display representative to an available original workspace without changing catalog identities", () => {
  const catalog = workspaceAliasesCatalog(2, 2);
  catalog.workspaces[1].available = false;
  catalog.currentWorkspaceId = "legacy-hashed-team";
  const before = structuredClone(catalog), selection = platformWorkspaceSelection(catalog, "legacy-hashed-team");
  expect(selection.workspace?.id).toBe("legacy-hashed-team");
  expect(selection.workspaceId).toBe("official-team");
  expect(selection.workspace?.workspaceIds).toEqual(["legacy-hashed-team", "official-team"]);
  expect(catalog).toEqual(before);
});

it("preserves the requested available raw alias rather than replacing it with the display representative", () => {
  const catalog = workspaceAliasesCatalog(1, 1), selection = platformWorkspaceSelection(catalog, "official-team");
  expect(selection.workspace?.id).toBe("legacy-hashed-team");
  expect(selection.workspaceId).toBe("official-team");
});

it("does not expose unavailable independent history groups as selectable spaces", () => {
  const catalog = workspaceAliasesCatalog(1, 1);
  catalog.workspaces.push({ ...catalog.workspaces[0], id: "old-private-cache", available: false });
  const before = structuredClone(catalog), selection = platformWorkspaceSelection(catalog, "old-private-cache");
  expect(selection.workspaces.map(item => item.id)).toEqual(["personal", "legacy-hashed-team"]);
  expect(selection.workspace?.id).toBe("legacy-hashed-team");
  expect(selection.workspaceId).toBe("official-team");
  expect(catalog).toEqual(before);
});

it("falls back to an available space when the saved selection is missing, without performing a binding", () => {
  const catalog = workspaceAliasesCatalog(1, 1);
  catalog.currentWorkspaceId = "missing-current";
  const result = platformWorkspaceSelection(catalog, "removed-workspace");
  expect(result.workspaceId).toBe("personal");
  expect(result.workspace?.id).toBe("personal");
});

it("never resolves a raw write target from another group", () => {
  const catalog = workspaceAliasesCatalog(1, 1), personal = platformWorkspaceGroups(catalog)[0];
  expect(availableWorkspaceId(catalog, personal, "official-team")).toBe("personal");
  expect(availableWorkspaceId(catalog, undefined, "official-team")).toBe("");
});

it("returns no write target when every cached space is unavailable", () => {
  const catalog = workspaceAliasesCatalog(1, 1);
  catalog.workspaces.forEach(workspace => { workspace.available = false; });
  expect(platformWorkspaceSelection(catalog, "official-team")).toEqual({ workspaces: [], workspace: undefined, workspaceId: "" });
});

it("matches a display project's drafts only through their exact original catalog/workspace pair", () => {
  const catalog = workspaceAliasesCatalog(1, 1), group = platformProjectGroups(catalog).find(item => item.id === "mcp-0")!;
  const matching = { id: "kept", platformProjectId: "mcp-0", platformWorkspaceId: "official-team" } as Project;
  const foreign = { ...matching, id: "foreign", platformWorkspaceId: "legacy-hashed-team" };
  expect(projectGroupLocalDrafts(group, [foreign, matching])).toEqual([matching]);
});
