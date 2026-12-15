// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PlatformProjectsPage } from "../src/renderer/App";
import { ResultLibraryProjectPicker } from "../src/renderer/components/ResultLibraryProjectPicker";
import { resultLibraryProjects, officialProjectResultRows } from "../src/shared/result-library-scope";
import type { DashboardSnapshot, PlatformResult, Project, XinyingApi } from "../src/shared/contracts";
import { workspaceAliasesCatalog } from "./fixtures/platform-workspace-aliases";
import { officialProjectCatalog } from "../src/main/official-mcp/project-directory";
import { legacyWebsiteWorkspaceCatalog, migrationDirectoryItem, migrationDirectoryItems, migrationProject, migrationWorkspace, splitWorkspaceProjectAliasesCatalog, workspaceAuthorizationScope } from "./fixtures/platform-workspace-migration";

let host: HTMLDivElement, root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value: function (this: HTMLDialogElement) { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value: function (this: HTMLDialogElement) { this.open = false; } });
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("renders personal + one team tab, all 126 projects and one current marker with either historic alias selected", async () => {
  const catalog = workspaceAliasesCatalog(), before = structuredClone(catalog);
  const select = vi.fn(async () => ({ id: "existing-draft" }) as Project), opened = vi.fn();
  window.xinying = { platformProjects: { select } } as unknown as XinyingApi;
  const snapshot = { platformCatalog: catalog, projects: [] } as unknown as DashboardSnapshot;
  const run = vi.fn(async (action: () => Promise<unknown>) => { await action(); });
  act(() => root.render(createElement(PlatformProjectsPage, { snapshot, run, onOpened: opened })));
  expect(host.querySelectorAll(".workspace-tabs button")).toHaveLength(2);
  expect(host.querySelectorAll(".workspace-tabs button.active em")).toHaveLength(1);
  expect(host.querySelectorAll(".platform-project-card")).toHaveLength(126);
  expect(host.querySelector(".library-count")?.textContent).toBe("126 个项目");
  const team = host.querySelectorAll<HTMLButtonElement>(".workspace-tabs button")[1];
  act(() => team.click());
  expect(host.querySelectorAll(".platform-project-card")).toHaveLength(126);
  const mcp = [...host.querySelectorAll(".platform-project-card")].find(card => card.querySelector("strong")?.textContent === "项目 mcp-0")!;
  await act(async () => mcp.querySelector<HTMLButtonElement>("button")!.click());
  expect(select).toHaveBeenCalledExactlyOnceWith("mcp-0"); expect(opened).toHaveBeenCalledWith({ id: "existing-draft" });
  expect(catalog).toEqual(before);
});

it("uses one result-library team heading without widening original cache/target scopes", () => {
  const catalog = workspaceAliasesCatalog(1, 1);
  const drafts = catalog.projects.map(entry => ({ id: `draft-${entry.id}`, name: entry.name, platformProjectId: entry.id,
    platformWorkspaceId: entry.workspaceId, platformUrl: `https://blueaivideo.com/agentlab?projectId=${entry.remoteId}&sessionId=kept` }) as Project);
  const scopes = resultLibraryProjects(drafts, catalog);
  act(() => root.render(createElement(ResultLibraryProjectPicker, { projects: scopes, value: "mcp-0", onChange: vi.fn() })));
  expect(host.querySelectorAll("optgroup")).toHaveLength(1); expect(host.querySelectorAll("option")).toHaveLength(2);
  const selected = scopes.find(scope => scope.id === "mcp-0")!;
  expect(selected.workspaceId).toBe("official-team"); expect(selected.displayWorkspaceId).toBe("legacy-hashed-team");
  const base = { id: "cached", projectId: "draft-mcp-0", platformProjectId: "mcp-0", source: "personal",
    parameters: { platformWorkspaceId: "official-team" }, createdAt: "now", lastSeenAt: "now" } as PlatformResult;
  expect(officialProjectResultRows([base], selected).map(row => row.id)).toEqual(["cached"]);
  expect(officialProjectResultRows([{ ...base, parameters: { platformWorkspaceId: "legacy-hashed-team" } }], selected)).toEqual([]);
});

it("hides unavailable independent space aliases while retaining their cached catalog and project records", () => {
  const catalog = workspaceAliasesCatalog(1, 1);
  catalog.workspaces.push({ ...catalog.workspaces[0], id: "old-private-cache", available: false });
  catalog.projects.push({ ...catalog.projects[0], id: "old-only-project", workspaceId: "old-private-cache", available: false });
  catalog.currentWorkspaceId = "old-private-cache";
  const before = structuredClone(catalog), snapshot = { platformCatalog: catalog, projects: [] } as unknown as DashboardSnapshot;
  const select = vi.fn(), create = vi.fn();
  window.xinying = { platformProjects: { select, create } } as unknown as XinyingApi;
  act(() => root.render(createElement(PlatformProjectsPage, { snapshot, run: async action => { await action(); }, onOpened: vi.fn() })));
  expect(host.querySelectorAll(".workspace-tabs button")).toHaveLength(2);
  expect(host.querySelectorAll(".workspace-tabs button.active")).toHaveLength(1);
  expect(host.textContent).not.toContain("项目 old-only-project");
  expect(select).not.toHaveBeenCalled(); expect(create).not.toHaveBeenCalled();
  expect(catalog).toEqual(before);
});

it("creates into an available raw workspace even when the visible group representative is a retained unavailable alias", async () => {
  const catalog = workspaceAliasesCatalog(1, 1);
  catalog.workspaces[1].available = false; catalog.currentWorkspaceId = "legacy-hashed-team";
  catalog.officialDirectory = { checkedAt: "synthetic", complete: true };
  const before = structuredClone(catalog), opened = vi.fn(), create = vi.fn(async () => ({ id: "created-draft" }) as Project);
  window.xinying = { platformProjects: { create } } as unknown as XinyingApi;
  const snapshot = { platformCatalog: catalog, projects: [] } as unknown as DashboardSnapshot;
  act(() => root.render(createElement(PlatformProjectsPage, { snapshot, run: async action => { await action(); }, onOpened: opened })));
  act(() => [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "在当前空间新建项目")!.click());
  const input = host.querySelector<HTMLInputElement>('[placeholder="例如：秋季汽车广告"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Synthetic local fixture");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const submit = [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "确认创建")!;
  expect(submit.disabled).toBe(false);
  await act(async () => submit.click());
  expect(create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ workspaceId: "official-team", name: "Synthetic local fixture" }));
  expect(opened).toHaveBeenCalledExactlyOnceWith({ id: "created-draft" });
  expect(catalog).toEqual(before);
});

it("disables create and shows the sync entry when only unavailable history remains", () => {
  const catalog = workspaceAliasesCatalog(1, 1);
  catalog.workspaces.forEach(workspace => { workspace.available = false; });
  const snapshot = { platformCatalog: catalog, projects: [] } as unknown as DashboardSnapshot;
  act(() => root.render(createElement(PlatformProjectsPage, { snapshot, run: async action => { await action(); }, onOpened: vi.fn() })));
  expect(host.querySelectorAll(".workspace-tabs button")).toHaveLength(0);
  expect([...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "在当前空间新建项目")?.disabled).toBe(true);
  expect(host.textContent).toContain("尚未同步心影空间");
});

it("reduces four old/new space entries to two verified tabs after directory projection, retaining and selecting every original project", async () => {
  const previous = legacyWebsiteWorkspaceCatalog(true);
  previous.workspaces.push(migrationWorkspace("official-private:official-group", "personal", 2), migrationWorkspace("official-team", "team", 3));
  previous.projects.push(migrationProject("new-private", "official-private:official-group", "new-private"), migrationProject("new-team", "official-team", "new-team"));
  const before = structuredClone(previous), select = vi.fn(async () => ({ id: "existing-draft" }) as Project), opened = vi.fn();
  window.xinying = { platformProjects: { select } } as unknown as XinyingApi;
  const run = async (action: () => Promise<unknown>) => { await action(); };
  const snapshot = (catalog: typeof previous) => ({ platformCatalog: catalog, projects: [] }) as unknown as DashboardSnapshot;
  act(() => root.render(createElement(PlatformProjectsPage, { snapshot: snapshot(previous), run, onOpened: opened })));
  // Ambiguous names alone are never enough to merge or rebind spaces.
  expect(host.querySelectorAll(".workspace-tabs button")).toHaveLength(4);
  const next = officialProjectCatalog(migrationDirectoryItems(), previous, [], "new-team", "after", workspaceAuthorizationScope);
  act(() => root.render(createElement(PlatformProjectsPage, { snapshot: snapshot(next), run, onOpened: opened })));
  expect(host.querySelectorAll(".workspace-tabs button")).toHaveLength(2);
  const tabs = [...host.querySelectorAll<HTMLButtonElement>(".workspace-tabs button")];
  act(() => tabs[1].click());
  expect([...host.querySelectorAll(".platform-project-card strong")].map(node => node.textContent).sort()).toEqual(["new-team", "old-team"]);
  const newProject = [...host.querySelectorAll(".platform-project-card")].find(card => card.querySelector("strong")?.textContent === "new-team")!;
  await act(async () => newProject.querySelector<HTMLButtonElement>("button")!.click());
  expect(select).toHaveBeenCalledExactlyOnceWith("new-team");
  act(() => tabs[0].click());
  expect([...host.querySelectorAll(".platform-project-card strong")].map(node => node.textContent).sort()).toEqual(["new-private", "old-private"]);
  expect(previous).toEqual(before);
  expect(next.projects.map(project => [project.id, project.workspaceId])).toEqual(previous.projects.map(project => [project.id, project.workspaceId]));
});

it("shows one verified project row for duplicate catalog aliases and keeps the nonrepresentative draft's bound-session label", async () => {
  const previous = splitWorkspaceProjectAliasesCatalog();
  const catalog = officialProjectCatalog([migrationDirectoryItem("old-private"), migrationDirectoryItem("old-team", "official-team")], previous, [], "old-team", "after", workspaceAuthorizationScope);
  const local = { id: "kept-local", platformProjectId: "official-team-project", platformWorkspaceId: "official-team",
    platformUrl: "https://blueaivideo.com/agentlab?projectId=old-team&sessionId=kept-session" } as Project;
  const before = structuredClone({ catalog, local }), select = vi.fn(async () => local);
  window.xinying = { platformProjects: { select } } as unknown as XinyingApi;
  const snapshot = { platformCatalog: catalog, projects: [local], generationProjectId: local.id } as unknown as DashboardSnapshot;
  act(() => root.render(createElement(PlatformProjectsPage, { snapshot, run: async action => { await action(); }, onOpened: vi.fn() })));
  expect(host.querySelectorAll(".workspace-tabs button")).toHaveLength(2);
  expect(host.querySelectorAll(".platform-project-card")).toHaveLength(1);
  expect(host.querySelector(".platform-project-card small")?.textContent).toContain("已绑定对话 · kept-ses");
  await act(async () => host.querySelector<HTMLButtonElement>(".platform-project-card button")!.click());
  expect(select).toHaveBeenCalledExactlyOnceWith("legacy-team");
  expect({ catalog, local }).toEqual(before);
});
