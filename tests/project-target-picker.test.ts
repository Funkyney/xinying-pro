// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectTargetPicker } from "../src/renderer/components/ProjectTargetPicker";
import type { PlatformCatalogSnapshot, PlatformProject, Project, XinyingApi } from "../src/shared/contracts";

const catalogProject = (id: string, workspaceId = "team-a"): PlatformProject => ({ id, workspaceId, name: `项目 ${id}`, shortId: id, remoteId: `remote-${id}`,
  homeUrl: `https://blueaivideo.com/home?projectId=remote-${id}`, available: true, isCurrent: id === "a", sortOrder: 0, lastSeenAt: "" });
const catalog: PlatformCatalogSnapshot = {
  workspaces: ["team-a", "team-b"].map(id => ({ id, name: id, kind: "team", description: "", available: true, isCurrent: id === "team-a", sortOrder: 0, lastSeenAt: "" })),
  projects: [catalogProject("a"), catalogProject("b"), catalogProject("c", "team-b")], currentWorkspaceId: "team-a", currentProjectId: "a",
  customerOptions: [], creationTypeOptions: [], syncedAt: "",
};
const localProject = (id: string, platformProjectId: string): Project => ({ id, name: `草稿 ${id}`, platformProjectId, platformWorkspaceId: platformProjectId === "c" ? "team-b" : "team-a",
  platformUrl: `https://blueaivideo.com/avpAgent?projectId=remote-${platformProjectId}&sessionId=${platformProjectId}-session` }) as Project;
let host: HTMLDivElement, root: Root, open: ReturnType<typeof vi.fn>, opened: ReturnType<typeof vi.fn>, before: ReturnType<typeof vi.fn>, close: ReturnType<typeof vi.fn>;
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
  window.xinying = { platformProjects: { open, conversations: vi.fn(async id => [{ id: `${id}-session`, projectId: id, title: `对话 ${id}`, updatedAt: "", isCurrent: false }]) },
    officialMcp: { boundConversation: vi.fn().mockResolvedValue(null) }, websiteHistory: { conversations: vi.fn().mockResolvedValue({ items: [], complete: true, checkedAt: "", warning: "" }) },
    session: { onLoginCompleted: vi.fn(() => () => {}) } } as unknown as XinyingApi;
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value: function (this: HTMLDialogElement) { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value: function (this: HTMLDialogElement) { this.open = false; } });
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("topbar exact project and conversation selection", () => {
  it("opens the current project's conversations without binding or creating", async () => {
    render(); await settle();
    expect(document.querySelector<HTMLDialogElement>(".project-target-picker")!.open).toBe(true);
    expect(item("对话 a")).toBeTruthy(); expect(open).not.toHaveBeenCalled(); expect(before).not.toHaveBeenCalled();
    act(() => item("项目 b", ".project-target-projects").click()); await settle();
    expect(item("对话 b")).toBeTruthy(); expect(item("对话 a")).toBeUndefined();
    expect(open).not.toHaveBeenCalled(); expect(opened).not.toHaveBeenCalled();
  });

  it("saves first and binds the exact project, conversation and local draft", async () => {
    const saved = deferred<unknown>(); before.mockReturnValue(saved.promise);
    render(); await settle(); act(() => item("项目 b", ".project-target-projects").click()); await settle();
    act(() => item("对话 b").click()); await settle();
    expect(before).toHaveBeenCalledTimes(1); expect(open).not.toHaveBeenCalled(); expect(opened).not.toHaveBeenCalled();
    await act(async () => saved.resolve(undefined));
    expect(open).toHaveBeenCalledExactlyOnceWith("b", "b-session", "local-b");
    expect(opened).toHaveBeenCalledExactlyOnceWith(b); expect(before.mock.invocationCallOrder[0]).toBeLessThan(open.mock.invocationCallOrder[0]);
  });

  it.each(["save", "verify"])("does not report a selection if %s fails", async stage => {
    if (stage === "save") before.mockRejectedValue(Error("草稿未保存")); else open.mockRejectedValue(Error("官方未确认原会话"));
    render(); await settle(); await act(async () => item("对话 a").click());
    expect(open).toHaveBeenCalledTimes(stage === "save" ? 0 : 1); expect(opened).not.toHaveBeenCalled(); expect(close).not.toHaveBeenCalled();
    expect(document.querySelector(stage === "save" ? '[role="alert"]' : '[aria-label="MCP 会话切换提示"]')?.textContent).toContain(stage === "save" ? "草稿未保存" : "官方未确认原会话");
    expect(button("关闭项目与对话选择").disabled).toBe(false);
  });

  it("locks project, workspace, close and Escape while an exact selection is pending", async () => {
    const pending = deferred<Project>(); open.mockReturnValue(pending.promise);
    render(); await settle(); act(() => { item("对话 a").click(); item("对话 a").click(); }); await settle();
    expect(open).toHaveBeenCalledTimes(1); expect(opened).not.toHaveBeenCalled();
    expect(button("关闭项目与对话选择").disabled).toBe(true);
    expect(item("项目 b", ".project-target-projects").disabled).toBe(true);
    expect(document.querySelector<HTMLSelectElement>('[aria-label="选择心影空间"]')!.disabled).toBe(true);
    act(() => { button("关闭项目与对话选择").click(); document.querySelector("dialog")!.dispatchEvent(new Event("cancel", { cancelable: true })); });
    expect(close).not.toHaveBeenCalled();
    await act(async () => pending.resolve(a)); expect(opened).toHaveBeenCalledExactlyOnceWith(a);
    expect(button("关闭项目与对话选择").disabled).toBe(false);
  });

  it("never arbitrarily chooses between multiple local drafts", async () => {
    const b2 = localProject("local-b-2", "b"); render({ projects: [a, b, b2] }); await settle();
    act(() => item("项目 b", ".project-target-projects").click()); await settle();
    expect(document.querySelector<HTMLSelectElement>('[aria-label="选择本地草稿"]')!.value).toBe("");
    expect(item("对话 b")).toBeUndefined(); expect(open).not.toHaveBeenCalled();
    act(() => change('[aria-label="选择本地草稿"]', "local-b-2")); await settle();
    await act(async () => item("对话 b").click());
    expect(open).toHaveBeenCalledExactlyOnceWith("b", "b-session", "local-b-2");
  });

  it("filters locally and clears project selection when changing workspace", async () => {
    render(); await settle(); act(() => change('[aria-label="搜索心影项目"]', "项目 b"));
    expect(item("项目 a", ".project-target-projects")).toBeUndefined(); expect(item("项目 b", ".project-target-projects")).toBeTruthy();
    act(() => change('[aria-label="选择心影空间"]', "team-b")); await settle();
    expect(item("项目 c", ".project-target-projects")).toBeTruthy(); expect(item("对话 a")).toBeUndefined();
    expect(document.querySelector<HTMLInputElement>('[aria-label="搜索心影项目"]')!.value).toBe("");
    act(() => item("项目 c", ".project-target-projects").click()); await settle();
    await act(async () => item("对话 c").click());
    expect(open).toHaveBeenCalledExactlyOnceWith("c", "c-session", undefined);
  });

  it("restores focus to the trigger and does not dispatch on close", async () => {
    const trigger = document.createElement("button"); document.body.append(trigger); trigger.focus();
    try {
      render(); await settle(); act(() => button("关闭项目与对话选择").click()); expect(close).toHaveBeenCalledTimes(1);
      act(() => root.render(null)); expect(document.activeElement).toBe(trigger);
      expect(open).not.toHaveBeenCalled(); expect(before).not.toHaveBeenCalled();
    } finally { trigger.remove(); }
  });

  it("ignores an already dispatched selection if its dialog unmounts", async () => {
    const pending = deferred<Project>(); open.mockReturnValue(pending.promise);
    render(); await settle(); act(() => item("对话 a").click()); await settle();
    act(() => root.render(null)); await act(async () => pending.resolve(a));
    expect(opened).not.toHaveBeenCalled(); expect(close).not.toHaveBeenCalled();
  });
});
