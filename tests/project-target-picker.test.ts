// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectTargetPicker } from "../src/renderer/components/ProjectTargetPicker";
import type { PlatformCatalogSnapshot, PlatformProject, Project, XinyingApi } from "../src/shared/contracts";
import { workspaceAliasesCatalog } from "./fixtures/platform-workspace-aliases";
import { officialProjectCatalog } from "../src/main/official-mcp/project-directory";
import { migrationDirectoryItem, splitWorkspaceProjectAliasesCatalog, workspaceAuthorizationScope } from "./fixtures/platform-workspace-migration";

const catalogProject = (id: string, workspaceId = "team-a"): PlatformProject => ({ id, workspaceId, name: `项目 ${id}`, shortId: id, remoteId: `remote-${id}`,
  homeUrl: `https://blueaivideo.com/home?projectId=remote-${id}`, available: true, isCurrent: id === "a", sortOrder: 0, lastSeenAt: "" });
const catalog: PlatformCatalogSnapshot = {
  workspaces: ["team-a", "team-b"].map(id => ({ id, name: id, kind: "team", description: "", available: true, isCurrent: id === "team-a", sortOrder: 0, lastSeenAt: "" })),
  projects: [catalogProject("a"), catalogProject("b"), catalogProject("c", "team-b")], currentWorkspaceId: "team-a", currentProjectId: "a",
  customerOptions: [], creationTypeOptions: [], syncedAt: "",
};
const localProject = (id: string, platformProjectId: string): Project => ({ id, name: `草稿 ${id}`, platformProjectId, platformWorkspaceId: platformProjectId === "c" ? "team-b" : "team-a",
  platformUrl: `https://blueaivideo.com/avpAgent?projectId=remote-${platformProjectId}&sessionId=${platformProjectId}-session` }) as Project;
let host: HTMLDivElement, root: Root, open: ReturnType<typeof vi.fn>, selectProject: ReturnType<typeof vi.fn>, opened: ReturnType<typeof vi.fn>, before: ReturnType<typeof vi.fn>, close: ReturnType<typeof vi.fn>;
const a = localProject("local-a", "a"), b = localProject("local-b", "b");
const button = (label: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
const item = (text: string, within = ".project-target-picker") => [...document.querySelectorAll<HTMLButtonElement>(`${within} .project-conversation-item`)].find(node => node.textContent?.includes(text))!;
function render(overrides: Partial<Parameters<typeof ProjectTargetPicker>[0]> = {}) {
  act(() => root.render(createElement(ProjectTargetPicker, { catalog, projects: [a, b], selectedProject: a, beforeBind: before, onOpened: opened, onClose: close, ...overrides })));
}
async function settle() { await act(async () => { await Promise.resolve(); }); }
function deferred<T>() { let resolve!: (value: T) => void; let reject!: (cause: unknown) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
function change(selector: string, value: string) {
  const input = document.querySelector<HTMLInputElement | HTMLSelectElement>(selector)!;
  Object.getOwnPropertyDescriptor(input instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLSelectElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event(input instanceof HTMLInputElement ? "input" : "change", { bubbles: true }));
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  before = vi.fn().mockResolvedValue(undefined); opened = vi.fn().mockResolvedValue(undefined); close = vi.fn();
  open = vi.fn().mockImplementation(async (id, session, local) => ({ ...localProject(local || `new-local-${id}`, id), platformUrl: `https://blueaivideo.com/avpAgent?projectId=remote-${id}&sessionId=${session || "explicit-new-session"}` }));
  selectProject = vi.fn(async (id, local) => localProject(local ?? (id === "b" ? b.id : `new-local-${id}`), id));
  window.xinying = { platformProjects: { open, select: selectProject, conversations: vi.fn(async id => [{ id: `${id}-session`, projectId: id, title: `对话 ${id}`, updatedAt: "", isCurrent: false }]) },
    officialMcp: { boundConversation: vi.fn().mockResolvedValue(null) }, websiteHistory: { conversations: vi.fn().mockResolvedValue({ items: [], complete: true, checkedAt: "", warning: "" }) },
    session: { onLoginCompleted: vi.fn(() => () => {}) } } as unknown as XinyingApi;
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value: function (this: HTMLDialogElement) { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value: function (this: HTMLDialogElement) { this.open = false; } });
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("topbar exact project and conversation selection", () => {
  it("deduplicates verified project aliases but browses and retries the selected draft through its unchanged original catalog ID", async () => {
    const directory = officialProjectCatalog([migrationDirectoryItem("old-private"), migrationDirectoryItem("old-team", "official-team")],
      splitWorkspaceProjectAliasesCatalog(), [], "old-team", "after", workspaceAuthorizationScope);
    const selected = { ...a, platformProjectId: "official-team-project", platformWorkspaceId: "official-team",
      platformUrl: "https://blueaivideo.com/agentlab?projectId=old-team&sessionId=kept-session" };
    const beforeCatalog = structuredClone(directory), beforeSelected = structuredClone(selected);
    selectProject.mockResolvedValue(selected); opened.mockRejectedValueOnce(Error("Synthetic UI handoff failed"));
    render({ catalog: directory, projects: [selected], selectedProject: selected }); await settle();
    expect(document.querySelectorAll(".project-target-projects .project-conversation-item")).toHaveLength(1);
    expect(window.xinying.officialMcp.boundConversation).toHaveBeenCalledWith("official-team-project", selected.id);
    expect(window.xinying.platformProjects.conversations).toHaveBeenCalledWith("official-team-project");
    const row = document.querySelector<HTMLButtonElement>(".project-target-projects .project-conversation-item")!;
    expect(row.getAttribute("aria-current")).toBe("true");
    await act(async () => row.click());
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("Synthetic UI handoff failed");
    await act(async () => row.click());
    expect(selectProject).toHaveBeenCalledExactlyOnceWith("legacy-team", selected.id);
    expect(opened).toHaveBeenCalledTimes(2); expect(open).not.toHaveBeenCalled();
    expect(directory).toEqual(beforeCatalog); expect(selected).toEqual(beforeSelected);
  });

  it("uses the same available space groups as the project page when a retained cached selection becomes unavailable", async () => {
    const directory = workspaceAliasesCatalog(1, 1);
    directory.workspaces.push({ ...directory.workspaces[0], id: "old-private-cache", available: false });
    directory.currentWorkspaceId = "old-private-cache";
    const beforeCatalog = structuredClone(directory);
    render({ catalog: directory, selectedProject: null, projects: [] }); await settle();
    const spaces = document.querySelector<HTMLSelectElement>('[aria-label="选择心影空间"]')!;
    expect(spaces.options).toHaveLength(2);
    expect(spaces.value).toBe("personal");
    expect(selectProject).not.toHaveBeenCalled(); expect(open).not.toHaveBeenCalled();
    act(() => change('[aria-label="选择心影空间"]', "legacy-hashed-team")); await settle();
    expect(document.querySelectorAll(".project-target-projects .project-conversation-item")).toHaveLength(2);
    expect(directory).toEqual(beforeCatalog);
  });

  it("keeps every alias project browsable when the display representative is unavailable", async () => {
    const directory = workspaceAliasesCatalog(1, 1);
    directory.workspaces[1].available = false; directory.currentWorkspaceId = "legacy-hashed-team";
    render({ catalog: directory, selectedProject: null, projects: [] }); await settle();
    const spaces = document.querySelector<HTMLSelectElement>('[aria-label="选择心影空间"]')!;
    expect(spaces.value).toBe("legacy-hashed-team");
    expect(document.querySelectorAll(".project-target-projects .project-conversation-item")).toHaveLength(2);
    await act(async () => item("项目 mcp-0", ".project-target-projects").click());
    expect(selectProject).toHaveBeenCalledExactlyOnceWith("mcp-0", undefined);
    expect(open).not.toHaveBeenCalled();
  });

  it("shows one merged team option and every project while dispatching the original selected project ID", async () => {
    const directory = workspaceAliasesCatalog();
    const selected = { ...a, platformWorkspaceId: "official-team", platformProjectId: "mcp-0" };
    const beforeCatalog = structuredClone(directory), beforeSelected = structuredClone(selected);
    render({ catalog: directory, projects: [selected], selectedProject: selected }); await settle();
    const spaces = document.querySelector<HTMLSelectElement>('[aria-label="选择心影空间"]')!;
    expect(spaces.options).toHaveLength(2); expect(spaces.value).toBe("legacy-hashed-team");
    expect(document.querySelectorAll(".project-target-projects .project-conversation-item")).toHaveLength(126);
    await act(async () => item("项目 mcp-0", ".project-target-projects").click());
    expect(selectProject).toHaveBeenCalledExactlyOnceWith("mcp-0", selected.id);
    expect(open).not.toHaveBeenCalled(); expect(directory).toEqual(beforeCatalog); expect(selected).toEqual(beforeSelected);
  });

  it("opens without binding; one project click selects the shared target without creating", async () => {
    render(); await settle();
    expect(document.querySelector<HTMLDialogElement>(".project-target-picker")!.open).toBe(true);
    expect(item("对话 a")).toBeTruthy(); expect(open).not.toHaveBeenCalled(); expect(before).not.toHaveBeenCalled();
    act(() => item("项目 b", ".project-target-projects").click()); await settle();
    expect(item("对话 b")).toBeTruthy(); expect(item("对话 a")).toBeUndefined();
    expect(selectProject).toHaveBeenCalledExactlyOnceWith("b", undefined);
    expect(open).not.toHaveBeenCalled(); expect(opened).toHaveBeenCalledExactlyOnceWith(b);
  });

  it("saves first and binds the exact project, conversation and local draft", async () => {
    const saved = deferred<unknown>(); before.mockReturnValue(saved.promise);
    render(); await settle(); act(() => item("项目 b", ".project-target-projects").click()); await settle();
    expect(before).toHaveBeenCalledTimes(1); expect(open).not.toHaveBeenCalled(); expect(opened).not.toHaveBeenCalled();
    await act(async () => saved.resolve(undefined));
    expect(selectProject).toHaveBeenCalledExactlyOnceWith("b", undefined); expect(open).not.toHaveBeenCalled();
    expect(opened).toHaveBeenCalledExactlyOnceWith(b); expect(before.mock.invocationCallOrder[0]).toBeLessThan(selectProject.mock.invocationCallOrder[0]);
  });

  it.each(["save", "verify"])("does not report a selection if %s fails", async stage => {
    if (stage === "save") before.mockRejectedValue(Error("草稿未保存")); else selectProject.mockRejectedValue(Error("官方未确认原会话"));
    render(); await settle(); await act(async () => item("项目 a", ".project-target-projects").click());
    expect(selectProject).toHaveBeenCalledTimes(stage === "save" ? 0 : 1); expect(opened).not.toHaveBeenCalled(); expect(close).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(stage === "save" ? "草稿未保存" : "官方未确认原会话");
    expect(button("关闭项目与对话选择").disabled).toBe(false);
  });

  it("locks project, workspace, close and Escape while an exact selection is pending", async () => {
    const pending = deferred<Project>(); selectProject.mockReturnValue(pending.promise);
    render(); await settle(); act(() => { item("项目 a", ".project-target-projects").click(); item("项目 a", ".project-target-projects").click(); }); await settle();
    expect(selectProject).toHaveBeenCalledTimes(1); expect(opened).not.toHaveBeenCalled();
    expect(button("关闭项目与对话选择").disabled).toBe(true);
    expect(item("项目 b", ".project-target-projects").disabled).toBe(true);
    expect(document.querySelector<HTMLSelectElement>('[aria-label="选择心影空间"]')!.disabled).toBe(true);
    act(() => { button("关闭项目与对话选择").click(); document.querySelector("dialog")!.dispatchEvent(new Event("cancel", { cancelable: true })); });
    expect(close).not.toHaveBeenCalled();
    await act(async () => pending.resolve(a)); expect(opened).toHaveBeenCalledExactlyOnceWith(a);
    expect(button("关闭项目与对话选择").disabled).toBe(false);
  });

  it("leaves multiple-draft resolution to the host without deleting or merging drafts", async () => {
    const b2 = localProject("local-b-2", "b"); render({ projects: [a, b, b2] }); await settle();
    act(() => item("项目 b", ".project-target-projects").click()); await settle();
    expect(document.querySelector<HTMLSelectElement>('[aria-label="选择本地草稿"]')!.value).toBe("");
    expect(item("对话 b")).toBeUndefined(); expect(open).not.toHaveBeenCalled();
    expect(selectProject).toHaveBeenCalledExactlyOnceWith("b", undefined); expect(opened).toHaveBeenCalledWith(b);
  });

  it("filters locally and clears project selection when changing workspace", async () => {
    render(); await settle(); act(() => change('[aria-label="搜索心影项目"]', "项目 b"));
    expect(item("项目 a", ".project-target-projects")).toBeUndefined(); expect(item("项目 b", ".project-target-projects")).toBeTruthy();
    act(() => change('[aria-label="选择心影空间"]', "team-b")); await settle();
    expect(item("项目 c", ".project-target-projects")).toBeTruthy(); expect(item("对话 a")).toBeUndefined();
    expect(document.querySelector<HTMLInputElement>('[aria-label="搜索心影项目"]')!.value).toBe("");
    act(() => item("项目 c", ".project-target-projects").click()); await settle();
    expect(selectProject).toHaveBeenCalledExactlyOnceWith("c", undefined); expect(open).not.toHaveBeenCalled();
  });

  it("restores focus to the trigger and does not dispatch on close", async () => {
    const trigger = document.createElement("button"); document.body.append(trigger); trigger.focus();
    try {
      render(); await settle(); act(() => button("关闭项目与对话选择").click()); expect(close).toHaveBeenCalledTimes(1);
      act(() => root.render(null)); expect(document.activeElement).toBe(trigger);
      expect(open).not.toHaveBeenCalled(); expect(before).not.toHaveBeenCalled();
    } finally { trigger.remove(); }
  });

  it("allows native Escape to cancel a read-only directory refresh just like its close button", async () => {
    const pending = deferred<unknown>(), sync = vi.fn().mockReturnValue(pending.promise);
    render({ onSyncCatalog: sync }); await settle();
    act(() => button("同步心影项目目录").click()); await settle();
    expect(button("同步心影项目目录").disabled).toBe(true);
    expect(button("关闭项目与对话选择").disabled).toBe(false);
    const cancel = new Event("cancel", { cancelable: true });
    act(() => document.querySelector("dialog")!.dispatchEvent(cancel));
    expect(cancel.defaultPrevented).toBe(true); expect(close).toHaveBeenCalledOnce();
    expect(sync).toHaveBeenCalledOnce(); expect(selectProject).not.toHaveBeenCalled(); expect(open).not.toHaveBeenCalled(); expect(before).not.toHaveBeenCalled();
    await act(async () => pending.resolve(undefined));
  });

  it("returns focus to a collapsed parent menu summary rather than its hidden trigger", async () => {
    const parent = document.createElement("details"), summary = document.createElement("summary"), trigger = document.createElement("button");
    summary.textContent = "更多"; trigger.textContent = "选择项目"; parent.open = true; parent.append(summary, trigger); document.body.append(parent); trigger.focus();
    try {
      render(); await settle(); parent.open = false;
      act(() => root.render(null));
      expect(document.activeElement).toBe(summary);
      expect(open).not.toHaveBeenCalled(); expect(before).not.toHaveBeenCalled();
    } finally { parent.remove(); }
  });

  it("ignores an already dispatched selection if its dialog unmounts", async () => {
    const pending = deferred<Project>(); selectProject.mockReturnValue(pending.promise);
    render(); await settle(); act(() => item("项目 a", ".project-target-projects").click()); await settle();
    act(() => root.render(null)); await act(async () => pending.resolve(a));
    expect(opened).not.toHaveBeenCalled(); expect(close).not.toHaveBeenCalled();
  });
  it("retries a failed UI handoff locally without resending a confirmed project switch", async () => {
    opened.mockRejectedValueOnce(Error("界面未刷新")); render(); await settle();
    await act(async () => item("项目 b", ".project-target-projects").click());
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("界面未刷新");
    await act(async () => item("项目 b", ".project-target-projects").click());
    expect(selectProject).toHaveBeenCalledTimes(1); expect(opened).toHaveBeenCalledTimes(2); expect(before).toHaveBeenCalledTimes(1);
  });
});
