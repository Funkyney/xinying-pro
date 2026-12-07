// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WebsiteHistoryBrowser } from "../src/renderer/components/WebsiteHistoryBrowser";
import type { ConversationHistoryPage, Project, XinyingApi } from "../src/shared/contracts";

let root: Root, host: HTMLDivElement;
let conversations: ReturnType<typeof vi.fn>, page: ReturnType<typeof vi.fn>, reuse: ReturnType<typeof vi.fn>, open: ReturnType<typeof vi.fn>;
let before: ReturnType<typeof vi.fn>, reused: ReturnType<typeof vi.fn>, close: ReturnType<typeof vi.fn>, busy: ReturnType<typeof vi.fn>;
let status: ReturnType<typeof vi.fn>, loginListeners: Set<() => void>;
const directory = () => ({ items: [{ id: "old", projectId: "catalog", title: "官网旧广告", updatedAt: "", isCurrent: false }], complete: true, checkedAt: "", warning: "" });
const history = (): ConversationHistoryPage => ({ sessionId: "old", entries: [{ eventId: "100", prompt: "原始导演提示词", createdAt: "", status: "completed", outputUrl: "https://media.example/a.mp4", previewUrl: "https://media.example/a.jpg",
  editUnavailableReason: "", settings: { modelName: "Seedance 2.5 全能参考" }, source: { sessionId: "old", remoteProjectId: "remote", eventId: "100", prompt: "原始导演提示词", materials: [] } }], beforeEventId: "100", hasMore: true });
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === text)!;
const render = (localProjectId: string | undefined = "local") => act(() => root.render(createElement(WebsiteHistoryBrowser, { projectId: "catalog", projectName: "广告", localProjectId, beforeReuse: before, onReused: reused, onClose: close, onBusyChange: busy })));
const settle = () => act(async () => { await Promise.resolve(); });
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); localStorage.clear();
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  conversations = vi.fn().mockResolvedValue(directory()); page = vi.fn().mockResolvedValue(history());
  reuse = vi.fn().mockResolvedValue({ id: "local", prompt: "回填后的原稿", platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=mcp" } as Project);
  open = vi.fn().mockResolvedValue(undefined); before = vi.fn().mockResolvedValue(undefined); reused = vi.fn(); close = vi.fn(); busy = vi.fn();
  status = vi.fn().mockResolvedValue({ state: "unknown", checkedAt: "" }); loginListeners = new Set();
  window.xinying = { websiteHistory: { conversations, page, copy: reuse, status }, session: { openLogin: open,
    onLoginCompleted: (listener: () => void) => { loginListeners.add(listener); return () => { loginListeners.delete(listener); }; } } } as unknown as XinyingApi;
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value: function (this: HTMLDialogElement) { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value: function (this: HTMLDialogElement) { this.open = false; } });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(); vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {}); vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("shows a portal history browser and reads the exact project without opening or switching MCP", async () => {
  render(); await settle();
  expect(conversations).toHaveBeenCalledExactlyOnceWith("catalog", false); expect(page).toHaveBeenCalledExactlyOnceWith("catalog", "old", undefined);
  const dialog = document.querySelector<HTMLDialogElement>(".website-history-browser")!;
  expect(dialog.open).toBe(true); expect(host.contains(dialog)).toBe(false);
  expect(dialog.textContent).toContain("原始导演提示词"); expect(dialog.textContent).toContain("只读浏览，不切换 MCP");
  expect(dialog.textContent).toContain("官网已登录 · 各项目共用"); expect(button("登录官网历史")).toBeUndefined();
  expect(reuse).not.toHaveBeenCalled(); expect(before).not.toHaveBeenCalled(); expect(open).not.toHaveBeenCalled();
});
it("saves once and reuses only IDs on explicit re-edit, with no automatic generation", async () => {
  render(); await settle();
  await act(async () => { button("重新编辑").click(); button("重新编辑").click(); });
  expect(before).toHaveBeenCalledOnce(); expect(reuse).toHaveBeenCalledExactlyOnceWith("catalog", "old", "100", "local", undefined);
  expect(before.mock.invocationCallOrder[0]).toBeLessThan(reuse.mock.invocationCallOrder[0]);
  expect(reused).toHaveBeenCalledWith(await reuse.mock.results[0].value); expect(close).toHaveBeenCalledOnce(); expect(busy.mock.calls).toEqual([[true], [false]]);
});
it("allows re-edit and older pagination before this project's first MCP binding", async () => {
  render(""); await settle();
  expect(button("重新编辑").disabled).toBe(false); expect(button("加载更早记录").disabled).toBe(false);
  await act(async () => button("加载更早记录").click()); expect(page).toHaveBeenLastCalledWith("catalog", "old", "100");
  act(() => document.querySelector<HTMLButtonElement>(".conversation-history-cover")!.click());
  expect(document.querySelector<HTMLDialogElement>(".history-result-viewer")!.open).toBe(true);
  expect(reuse).not.toHaveBeenCalled();
  act(() => document.querySelector<HTMLButtonElement>('[aria-label="关闭预览"]')?.click());
  await act(async () => button("重新编辑").click());
  expect(reuse).toHaveBeenCalledExactlyOnceWith("catalog", "old", "100", undefined, undefined);
  expect(open).not.toHaveBeenCalled();
});
it("leaves the modal and draft in place on a fresh re-edit verification failure", async () => {
  reuse.mockRejectedValue(Error("账号不一致")); render(); await settle();
  await act(async () => button("重新编辑").click());
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("账号不一致"); expect(close).not.toHaveBeenCalled(); expect(reused).not.toHaveBeenCalled(); expect(button("重新编辑").disabled).toBe(false);
});
it("never dispatches stale re-edit after leaving while draft saving is pending", async () => {
  let finish!: () => void; before.mockReturnValue(new Promise<void>(resolve => { finish = resolve; }));
  render(); await settle(); act(() => button("重新编辑").click());
  act(() => root.render(null)); await act(async () => finish());
  expect(reuse).not.toHaveBeenCalled(); expect(reused).not.toHaveBeenCalled(); expect(busy.mock.calls).toEqual([[true], [false]]);
});
it("saves the draft before explicit website login, without using or reconnecting MCP OAuth", async () => {
  conversations.mockRejectedValue(Error("请先登录官网历史通道"));
  render(); await settle(); await act(async () => button("登录官网历史").click());
  expect(before.mock.invocationCallOrder[0]).toBeLessThan(open.mock.invocationCallOrder[0]);
  expect(open).toHaveBeenCalledOnce(); expect(close).toHaveBeenCalledOnce(); expect(reuse).not.toHaveBeenCalled();
});
it("reports a partial directory honestly and offers an explicit forced refresh", async () => {
  conversations.mockResolvedValue({ ...directory(), complete: false, warning: "部分目录未读取" }); render(); await settle();
  expect(document.querySelector(".website-history-browser")!.textContent).toContain("（部分）");
  expect(document.querySelector('.website-history-browser > .project-conversation-notice[role="status"]')?.textContent).toContain("部分目录未读取");
  await act(async () => button("刷新官网对话").click()); expect(conversations).toHaveBeenLastCalledWith("catalog", true);
});
it("does not call an empty partial directory an empty project or ask a logged-in user to re-login", async () => {
  conversations.mockResolvedValue({ ...directory(), items: [], complete: false, warning: "目录读取未完成" }); render(); await settle();
  const text = document.querySelector(".website-history-browser")!.textContent!;
  expect(text).toContain("目录未完整读取，暂不能确认"); expect(text).toContain("官网已登录 · 各项目共用");
  expect(text).not.toContain("没有匹配的官网对话"); expect(open).not.toHaveBeenCalled();
});
it("does not keep stale conversation/history rows or a logged-in badge after refresh fails", async () => {
  render(); await settle(); conversations.mockRejectedValue(Error("官网登录已过期"));
  await act(async () => button("刷新官网对话").click());
  expect(document.querySelector(".website-history-browser")!.textContent).not.toContain("原始导演提示词");
  expect(document.querySelector(".website-history-browser")!.textContent).not.toContain("官网已登录");
  expect(button("登录官网历史")).toBeDefined(); expect(open).not.toHaveBeenCalled();
});

it("keeps an independently verified logged-in badge if history reading fails, and does not ask for login", async () => {
  conversations.mockRejectedValue(Error("目录暂时不可用")); status.mockResolvedValue({ state: "authenticated", checkedAt: "" });
  render(); await settle();
  expect(document.querySelector(".website-history-toolbar")?.textContent).toContain("官网已登录");
  expect(button("登录官网历史")).toBeUndefined();
  expect(document.querySelector(".website-history-read-notice")?.textContent).toContain("历史记录暂时读取失败");
  expect(document.querySelector('[role="alert"]')).toBeNull(); expect(open).not.toHaveBeenCalled();
});
it("automatically refreshes the open history browser on login completion without creating or reusing a task", async () => {
  conversations.mockRejectedValueOnce(Error("先登录")); status.mockResolvedValue({ state: "login-required", checkedAt: "" });
  render(); await settle();
  expect(document.querySelector(".website-history-toolbar")?.textContent).toContain("官网历史未登录");
  await act(async () => { for (const listener of loginListeners) listener(); });
  expect(conversations).toHaveBeenLastCalledWith("catalog", true);
  expect(document.querySelector(".website-history-toolbar")?.textContent).toContain("官网已登录");
  expect(reuse).not.toHaveBeenCalled(); expect(open).not.toHaveBeenCalled(); expect(before).not.toHaveBeenCalled();
  act(() => root.render(null)); expect(loginListeners.size).toBe(0);
});

it("opens the requested history, not the first row, without binding that old session", async () => {
  conversations.mockResolvedValue({ ...directory(), items: [...directory().items, { ...directory().items[0], id: "chosen", title: "所选旧会话" }] });
  page.mockImplementation(async (_project: string, session: string) => ({ ...history(), sessionId: session, entries: [] }));
  act(() => root.render(createElement(WebsiteHistoryBrowser, { projectId: "catalog", projectName: "广告", onReused: reused, onClose: close,
    initialSessionId: "chosen", generationSessionId: "mcp-target" })));
  await settle(); expect(page).toHaveBeenCalledExactlyOnceWith("catalog", "chosen", undefined);
  expect(reuse).not.toHaveBeenCalled(); expect(close).not.toHaveBeenCalled();
  expect(button("在此会话继续创作")).toBeUndefined();
  expect(document.querySelector(".website-history-continuation")?.textContent).toContain("MCP 对话 mcp-target");
});
it("does not silently select a different row if the requested session vanished", async () => {
  act(() => root.render(createElement(WebsiteHistoryBrowser, { projectId: "catalog", projectName: "广告", onReused: reused, onClose: close, initialSessionId: "missing" })));
  await settle(); expect(page).not.toHaveBeenCalled();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("未自动打开其他对话");
});
it("copies an old website record into the selected MCP target without requiring an old-session binding", async () => {
  act(() => root.render(createElement(WebsiteHistoryBrowser, { projectId: "catalog", projectName: "广告", localProjectId: "local", onReused: reused, onClose: close,
    generationSessionId: "other" })));
  await settle(); expect(button("重新编辑").disabled).toBe(false);
  await act(async () => button("重新编辑").click());
  expect(reuse).toHaveBeenCalledExactlyOnceWith("catalog", "old", "100", "local", undefined);
  expect(reused).toHaveBeenCalledOnce(); expect(close).toHaveBeenCalledOnce();
});
it.each(["target", "local-draft"])("does not dispatch reuse if the %s changes while saving", async change => {
  let finish!: () => void; before.mockReturnValue(new Promise<void>(resolve => { finish = resolve; }));
  const props = { projectId: "catalog", projectName: "广告", localProjectId: "local", beforeReuse: before, onReused: reused, onClose: close, generationSessionId: "mcp-a" };
  act(() => root.render(createElement(WebsiteHistoryBrowser, props))); await settle();
  act(() => button("重新编辑").click());
  act(() => root.render(createElement(WebsiteHistoryBrowser, { ...props, ...(change === "target" ? { generationSessionId: "mcp-b" } : { localProjectId: "different-local" }) })));
  await act(async () => finish());
  expect(reuse).not.toHaveBeenCalled(); expect(reused).not.toHaveBeenCalled(); expect(close).not.toHaveBeenCalled();
});
