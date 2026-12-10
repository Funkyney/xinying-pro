// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PlatformProjectsPage } from "../src/renderer/App";
import { ResultLibraryProjectPicker } from "../src/renderer/components/ResultLibraryProjectPicker";
import { resultLibraryProjects, officialProjectResultRows } from "../src/shared/result-library-scope";
import type { DashboardSnapshot, PlatformResult, Project, XinyingApi } from "../src/shared/contracts";
import { workspaceAliasesCatalog } from "./fixtures/platform-workspace-aliases";

let host: HTMLDivElement, root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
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
