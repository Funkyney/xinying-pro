// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectConversations } from "../src/renderer/components/ProjectConversations";
import type { PlatformConversation, Project, XinyingApi } from "../src/shared/contracts";

const rows: PlatformConversation[] = [
  { id: "first", projectId: "p", title: "官网置顶对话", isPinned: true, updatedAt: "2026-11-20T00:00:00Z", isCurrent: false },
  { id: "second", projectId: "p", title: "分镜草稿", updatedAt: "2026-11-24T00:00:00Z", isCurrent: true },
];
let host: HTMLDivElement;
let root: Root;
let list: ReturnType<typeof vi.fn>;
let bound: ReturnType<typeof vi.fn>;
let open: ReturnType<typeof vi.fn>;
let opened: ReturnType<typeof vi.fn>;
let website: ReturnType<typeof vi.fn>;
let websiteStatus: ReturnType<typeof vi.fn>;
let loginListeners: Set<() => void>;
const project = (id: string) => ({ id: "local", platformUrl: `https://blueaivideo.com/agentlab?tab=generation&projectId=remote&sessionId=${id}` }) as Project;
function render(overrides: Partial<Parameters<typeof ProjectConversations>[0]> = {}) {
  act(() => root.render(createElement(ProjectConversations, { projectId: "p", projectName: "广告项目", selectedId: "second", onOpened: opened, ...overrides })));
}
const button = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
const item = (title: string) => [...host.querySelectorAll<HTMLButtonElement>(".project-conversation-item")].find((b) => b.textContent?.includes(title))!;
async function settle() { await act(async () => { await Promise.resolve(); }); }
function deferred<T>() { let resolve!: (value: T) => void; let reject!: (cause: unknown) => void; const promise = new Promise<T>((r, fail) => { resolve = r; reject = fail; }); return { promise, resolve, reject }; }

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  list = vi.fn().mockImplementation(async (projectId: string) => rows.map(row => ({ ...row, projectId }))); open = vi.fn().mockResolvedValue(project("first")); opened = vi.fn();
  bound = vi.fn().mockResolvedValue(null);
  website = vi.fn().mockResolvedValue({ items: [], complete: true, checkedAt: "", warning: "" });
  websiteStatus = vi.fn().mockResolvedValue({ state: "unknown", checkedAt: "" });
  loginListeners = new Set();
  window.xinying = { platformProjects: { conversations: list, open }, officialMcp: { boundConversation: bound }, websiteHistory: { conversations: website, status: websiteStatus },
    session: { onLoginCompleted: (listener: () => void) => { loginListeners.add(listener); return () => { loginListeners.delete(listener); }; } } } as unknown as XinyingApi;
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value: function (this: HTMLDialogElement) { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value: function (this: HTMLDialogElement) { this.open = false; } });
});

describe("unified website and MCP conversation picker", () => {
  it("selects a saved MCP target after saving while keeping website history in a separate group", async () => {
    const saved = deferred<unknown>(), before = vi.fn().mockReturnValue(saved.promise);
    website.mockResolvedValue({ items: [{ ...rows[0], title: "官网原会话" }], complete: true, checkedAt: "", warning: "" });
    render({ selectOnClick: true, beforeOpen: before, localProjectId: "local" }); await settle();
    const target = host.querySelector<HTMLButtonElement>('[aria-label="MCP 生成目标"] .project-conversation-item')!;
    act(() => { target.click(); target.click(); }); await settle();
    expect(before).toHaveBeenCalledTimes(1); expect(open).not.toHaveBeenCalled();
    expect(document.querySelector(".website-history-browser")).toBeNull();
    await act(async () => saved.resolve(undefined));
    expect(open).toHaveBeenCalledExactlyOnceWith("p", "first", "local");
    expect(opened).toHaveBeenCalledExactlyOnceWith(project("first"));
  });

  it("freshly verifies the current selected row in automatic selection mode", async () => {
    open.mockResolvedValue(project("second")); const before = vi.fn();
    render({ selectOnClick: true, beforeOpen: before }); await settle();
    await act(async () => item("分镜草稿").click());
    expect(before).toHaveBeenCalledTimes(1); expect(open).toHaveBeenCalledExactlyOnceWith("p", "second", undefined);
    expect(opened).toHaveBeenCalledExactlyOnceWith(project("second"));
  });

  it("does not reverify the already bound workbench target on repeat click", async () => {
    bound.mockResolvedValue({ ...rows[1], source: "official-mcp" }); const before = vi.fn();
    render({ selectOnClick: true, activeWorkbench: true, beforeOpen: before }); await settle();
    await act(async () => item("分镜草稿").click());
    expect(before).not.toHaveBeenCalled(); expect(open).not.toHaveBeenCalled(); expect(opened).not.toHaveBeenCalled();
    expect(host.textContent).toContain("无需重复切换或新建");
  });

  it("still verifies the workbench row when the actual binding is another target", async () => {
    bound.mockResolvedValue({ ...rows[0], source: "official-mcp" }); open.mockResolvedValue(project("second"));
    render({ selectOnClick: true, activeWorkbench: true, beforeOpen: vi.fn() }); await settle();
    await act(async () => item("分镜草稿").click());
    expect(open).toHaveBeenCalledExactlyOnceWith("p", "second", undefined);
  });

  it("shows a neutral failed-selection notice without treating the retained local binding as remote confirmation", async () => {
    bound.mockResolvedValue({ ...rows[1], source: "official-mcp" });
    open.mockRejectedValueOnce(Error("核对原官方会话失败：官方 MCP 拒绝了请求"));
    const before = vi.fn(); render({ selectOnClick: true, activeWorkbench: true, beforeOpen: before }); await settle();
    await act(async () => item("官网置顶对话").click());
    const issue = host.querySelector<HTMLElement>('[aria-label="MCP 会话切换提示"]')!;
    expect(issue.textContent).toContain("暂未确认会话切换结果"); expect(issue.textContent).toContain("本地绑定为 second");
    expect(issue.textContent).toContain("远端切换结果尚未确认"); expect(issue.textContent).not.toContain("可继续在当前目标创作");
    expect(issue.querySelector("details")?.open).toBe(false); expect(issue.textContent).toContain("官方 MCP 拒绝了请求");
    expect(host.querySelector('[role="alert"]')).toBeNull(); expect(item("分镜草稿").getAttribute("aria-current")).toBeNull();
    expect(item("官网置顶对话").textContent).toContain("暂未核实"); expect(opened).not.toHaveBeenCalled();
    await act(async () => [...issue.querySelectorAll("button")].find(button => button.textContent === "重新核实所选会话")!.click());
    expect(open.mock.calls).toEqual([["p", "first", undefined], ["p", "first", undefined]]);
    expect(before).toHaveBeenCalledTimes(2); expect(opened).toHaveBeenCalledExactlyOnceWith(project("first"));
    expect(host.querySelector('[aria-label="MCP 会话切换提示"]')).toBeNull();
    expect(host.textContent).not.toContain("暂未核实 · first");
  });

  it("rechecks the locally retained current row after a failed switch instead of reporting a no-op success", async () => {
    bound.mockResolvedValue({ ...rows[1], source: "official-mcp" });
    open.mockRejectedValueOnce(Error("切换响应中断")).mockResolvedValueOnce(project("second"));
    render({ selectOnClick: true, activeWorkbench: true, beforeOpen: vi.fn() }); await settle();
    await act(async () => item("官网置顶对话").click());
    await act(async () => item("分镜草稿").click());
    expect(open.mock.calls).toEqual([["p", "first", undefined], ["p", "second", undefined]]);
    expect(host.textContent).not.toContain("无需重复切换或新建");
    expect(opened).toHaveBeenCalledExactlyOnceWith(project("second"));
  });

  it.each(["changed", "unknown"])("does not claim the old binding survived an ambiguous IPC failure: %s", async outcome => {
    bound.mockResolvedValueOnce({ ...rows[1] });
    if (outcome === "changed") bound.mockResolvedValue({ ...rows[0] }); else bound.mockRejectedValue(Error("本地回读失败"));
    open.mockRejectedValue(Error("IPC 响应中断"));
    render({ selectOnClick: true, activeWorkbench: true, beforeOpen: vi.fn() }); await settle();
    await act(async () => item("官网置顶对话").click());
    const issue = host.querySelector('[aria-label="MCP 会话切换提示"]')!;
    expect(issue.textContent).toContain("暂未确认会话切换结果"); expect(issue.textContent).not.toContain("当前仍使用");
    expect(issue.textContent).toContain(outcome === "changed" ? "本地绑定为 first" : "请确认当前生成目标");
    expect(item("分镜草稿").getAttribute("aria-current")).toBeNull(); expect(opened).not.toHaveBeenCalled();
  });

  it("retries UI application locally after onOpened fails, without selecting or saving again", async () => {
    opened.mockRejectedValueOnce(Error("界面同步失败")); bound.mockResolvedValue({ ...rows[0] }); const before = vi.fn();
    render({ selectOnClick: true, beforeOpen: before }); await settle();
    await act(async () => item("官网置顶对话").click());
    const issue = host.querySelector('[aria-label="MCP 会话切换提示"]')!;
    expect(issue.textContent).toContain("目标已确认，界面同步未完成"); expect(issue.textContent).not.toContain("当前仍使用");
    await act(async () => issue.querySelector<HTMLButtonElement>("button")!.click());
    expect(before).toHaveBeenCalledTimes(1); expect(open).toHaveBeenCalledTimes(1); expect(opened).toHaveBeenCalledTimes(2);
    expect(opened).toHaveBeenLastCalledWith(project("first")); expect(host.querySelector('[aria-label="MCP 会话切换提示"]')).toBeNull();
  });

  it("never repeats a successful create when only UI application failed", async () => {
    open.mockResolvedValue(project("new")); opened.mockRejectedValueOnce(Error("界面同步失败")); render(); await settle();
    await act(async () => button("新建会话").click());
    const issue = host.querySelector('[aria-label="MCP 会话切换提示"]')!;
    await act(async () => issue.querySelector<HTMLButtonElement>("button")!.click());
    expect(open).toHaveBeenCalledExactlyOnceWith("p", undefined, undefined); expect(opened).toHaveBeenCalledTimes(2);
  });

  it("ignores failed-selection reconciliation after the project changes and releases busy once", async () => {
    const pending = deferred<PlatformConversation | null>(); bound.mockResolvedValueOnce(null).mockReturnValueOnce(pending.promise).mockResolvedValue(null);
    open.mockRejectedValue(Error("拒绝核验")); const busy = vi.fn(); render({ onBusyChange: busy }); await settle();
    act(() => item("官网置顶对话").click()); await settle();
    render({ projectId: "another", selectedId: "", onBusyChange: busy }); await settle();
    await act(async () => pending.resolve({ ...rows[1] }));
    expect(host.querySelector('[aria-label="MCP 会话切换提示"]')).toBeNull(); expect(opened).not.toHaveBeenCalled();
    expect(busy.mock.calls).toEqual([[true], [false]]);
  });

  it("opens website-only history without attempting to use its ID as an MCP target", async () => {
    website.mockResolvedValue({ items: [{ ...rows[0], id: "website-only", title: "待核实旧会话" }], complete: true, checkedAt: "", warning: "" });
    window.xinying.websiteHistory.page = vi.fn().mockResolvedValue({ sessionId: "website-only", entries: [], hasMore: false, beforeEventId: null });
    render({ selectOnClick: true }); await settle();
    await act(async () => item("待核实旧会话").click());
    expect(open).not.toHaveBeenCalled();
    expect(opened).not.toHaveBeenCalled(); expect(item("分镜草稿").getAttribute("aria-current")).toBe("true");
    expect(document.querySelector(".website-history-browser")).not.toBeNull();
    expect(host.querySelector('[aria-label="MCP 生成目标"]')?.textContent).not.toContain("待核实旧会话");
    expect(host.textContent).not.toContain("已切换，后续生成");
  });

  it("keeps the separate history action read-only in automatic selection mode", async () => {
    website.mockResolvedValue({ items: [{ ...rows[0], title: "仅看历史" }], complete: true, checkedAt: "", warning: "" });
    const history = vi.fn().mockResolvedValue({ sessionId: "first", entries: [], hasMore: false, beforeEventId: null });
    window.xinying.websiteHistory.page = history; const before = vi.fn();
    render({ selectOnClick: true, beforeOpen: before }); await settle();
    await act(async () => button("查看历史：仅看历史").click());
    expect(history).toHaveBeenCalledWith("p", "first", undefined);
    expect(before).not.toHaveBeenCalled(); expect(open).not.toHaveBeenCalled(); expect(opened).not.toHaveBeenCalled();
  });

  it.each(["save", "open"])("ignores a late automatic selection after project changes during %s", async stage => {
    const pending = deferred<any>();
    if (stage === "open") open.mockReturnValueOnce(pending.promise);
    const before = stage === "save" ? () => pending.promise : undefined;
    render({ selectOnClick: true, beforeOpen: before }); await settle();
    act(() => item("官网置顶对话").click()); await settle();
    render({ selectOnClick: true, projectId: "another", beforeOpen: before }); await settle();
    await act(async () => pending.resolve(stage === "save" ? undefined : project("first")));
    expect(open).toHaveBeenCalledTimes(stage === "save" ? 0 : 1); expect(opened).not.toHaveBeenCalled();
    expect(host.textContent).not.toContain("已切换，后续生成");
  });

  it("loads website rows independently of a slow MCP list and never claims they are bound", async () => {
    list.mockReturnValue(new Promise(() => {}));
    website.mockResolvedValue({ items: [{ ...rows[0], id: "website-only", title: "以前官网生成" }], complete: true, warning: "", checkedAt: "" });
    render(); await settle();
    expect(item("以前官网生成").textContent).toContain("可复制重新编辑");
    expect(open).not.toHaveBeenCalled(); expect(opened).not.toHaveBeenCalled();
  });

  it("separates the same session's history source from its MCP target action", async () => {
    website.mockResolvedValue({ items: [{ ...rows[0], title: "原官网标题" }], complete: true, warning: "", checkedAt: "" });
    const history = vi.fn().mockResolvedValue({ sessionId: "first", entries: [], hasMore: false, beforeEventId: null });
    window.xinying.websiteHistory.page = history;
    render({ localProjectId: "local" }); await settle();
    expect(host.querySelectorAll(".project-conversation-item")).toHaveLength(3);
    await act(async () => button("查看历史：原官网标题").click());
    expect(history).toHaveBeenCalledWith("p", "first", undefined); expect(open).not.toHaveBeenCalled();
    expect(document.querySelector(".website-history-browser")?.textContent).toContain("MCP 对话 second");
    expect(document.querySelector(".website-history-browser")?.textContent).toContain("回填后可在左侧更换或新建");
  });

  it("keeps website-only history browseable but never dispatches a guessed MCP binding", async () => {
    website.mockResolvedValue({ items: [{ ...rows[0], id: "website-only", title: "官网旧会话" }], complete: true, warning: "", checkedAt: "" });
    window.xinying.websiteHistory.page = vi.fn().mockResolvedValue({ sessionId: "website-only", entries: [], hasMore: false, beforeEventId: null });
    render(); await settle(); await act(async () => item("官网旧会话").click());
    expect([...document.querySelectorAll<HTMLButtonElement>("button")].some(b => b.textContent === "在此会话继续创作")).toBe(false);
    expect(document.querySelector(".website-history-browser")?.textContent).toContain("不在旧会话提交");
    expect(open).not.toHaveBeenCalled(); expect(opened).not.toHaveBeenCalled();
  });

  it("ignores an old project's delayed website rows", async () => {
    const pending = deferred<any>(); website.mockReturnValueOnce(pending.promise);
    render(); render({ projectId: "another", selectedId: "" }); await settle();
    await act(async () => pending.resolve({ items: [{ ...rows[0], title: "迟到官网行" }], complete: true, warning: "", checkedAt: "" }));
    expect(host.textContent).not.toContain("迟到官网行"); expect(open).not.toHaveBeenCalled();
  });

  it("does not describe an unreadable website directory as no conversations", async () => {
    list.mockResolvedValue([]); website.mockRejectedValue(Error("官网历史暂时不可用"));
    render(); await settle();
    expect(host.textContent).toContain("暂不能确认是否有旧对话"); expect(host.textContent).not.toContain("暂无对话");
    expect(host.textContent).toContain("官网历史暂时不可用"); expect(open).not.toHaveBeenCalled();
    await act(async () => button("刷新对话").click()); expect(website).toHaveBeenLastCalledWith("p", true);
  });

  it("shows a logged-in state separately from the always available history action", async () => {
    render(); await settle();
    expect(host.querySelector('.website-history-access [data-state="authenticated"]')?.textContent).toContain("官网已登录");
    expect(host.querySelector(".website-history-access button")?.textContent).toBe("查看官网历史");
    expect(websiteStatus).not.toHaveBeenCalled(); expect(open).not.toHaveBeenCalled();
  });

  it("places website history and its login status below the MCP targets, not above search", async () => {
    render(); await settle();
    const search = host.querySelector(".project-conversation-search")!;
    const targets = host.querySelector('[role="group"][aria-label="MCP 生成目标"]')!;
    const history = host.querySelector('.project-website-history[aria-label="官网历史"]')!;
    const access = host.querySelector(".website-history-access")!;
    expect(search.compareDocumentPosition(targets) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(targets.compareDocumentPosition(history) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(history.contains(access)).toBe(true);
    expect(access.querySelector('[data-state="authenticated"]')).not.toBeNull();
    expect(host.querySelectorAll(".website-history-access button")).toHaveLength(1);
    expect(open).not.toHaveBeenCalled(); expect(opened).not.toHaveBeenCalled();
  });

  it("keeps the history entry available and read-only when MCP targets are collapsed", async () => {
    render(); await settle();
    act(() => host.querySelector<HTMLButtonElement>(".conversation-category-toggle")!.click());
    const history = host.querySelector<HTMLElement>(".project-website-history")!;
    expect(host.querySelector<HTMLElement>(".project-mcp-conversations")!.hidden).toBe(true);
    expect(history.closest("[hidden]")).toBeNull();
    expect(host.querySelector('.conversation-category-toggle[aria-expanded="false"]')).not.toBeNull();
    await act(async () => history.querySelector<HTMLButtonElement>(".website-history-access button")!.click());
    expect(document.querySelector(".website-history-browser")).not.toBeNull();
    expect(open).not.toHaveBeenCalled(); expect(opened).not.toHaveBeenCalled();
  });

  it("collapses website history independently without reading again or changing the generation target", async () => {
    website.mockResolvedValue({ items: [{ ...rows[0], id: "old-history", title: "官网旧记录" }], complete: true, checkedAt: "", warning: "" });
    render(); await settle();
    const toggle = button("官网历史"), panel = document.getElementById(toggle.getAttribute("aria-controls")!)!;
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(panel.className).toBe("project-website-history-body");
    expect(panel.textContent).toContain("官网旧记录");
    act(() => toggle.click());
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(panel.hidden).toBe(true);
    expect(host.querySelector<HTMLElement>(".project-mcp-conversations")!.hidden).toBe(false);
    expect(item("分镜草稿").getAttribute("aria-current")).toBe("true");
    act(() => host.querySelector<HTMLButtonElement>(".conversation-category-toggle")!.click());
    expect(panel.hidden).toBe(true);
    act(() => toggle.click());
    expect(panel.hidden).toBe(false);
    expect(host.querySelector<HTMLElement>(".project-mcp-conversations")!.hidden).toBe(true);
    expect(website).toHaveBeenCalledOnce(); expect(list).toHaveBeenCalledOnce(); expect(bound).toHaveBeenCalledOnce();
    expect(open).not.toHaveBeenCalled(); expect(opened).not.toHaveBeenCalled();
  });

  it("retains a collapsed history section while login completion refreshes its status", async () => {
    website.mockRejectedValueOnce(Error("请先登录")); websiteStatus.mockResolvedValue({ state: "login-required", checkedAt: "" });
    render(); await settle(); act(() => button("官网历史").click());
    await act(async () => { for (const listener of loginListeners) listener(); });
    expect(button("官网历史").getAttribute("aria-expanded")).toBe("false");
    expect(host.querySelector<HTMLElement>(".project-website-history-body")!.hidden).toBe(true);
    act(() => button("官网历史").click());
    expect(host.querySelector(".website-history-access")?.textContent).toContain("官网已登录");
    expect(website).toHaveBeenCalledTimes(2); expect(list).toHaveBeenCalledOnce();
    expect(open).not.toHaveBeenCalled(); expect(opened).not.toHaveBeenCalled();
  });

  it("uses one brief note after the scrolling list instead of the two long explanations", async () => {
    render(); await settle();
    const notes = host.querySelectorAll(".project-conversations-footnote");
    expect(notes).toHaveLength(1);
    expect(notes[0].textContent).toBe("MCP 用于生成；官网历史可查看、复用。");
    expect(notes[0].textContent!.length).toBeLessThan(30);
    expect(notes[0].closest(".project-conversation-rows")).toBeNull();
    expect(notes[0]).toBe(host.querySelector("aside")!.lastElementChild);
    expect(host.textContent).not.toContain("切换或新建保留提示词、参数、素材替换和顺序");
  });

  it("automatically refreshes only website history on login completion, without switching MCP or saving a draft", async () => {
    website.mockRejectedValueOnce(Error("先登录")); websiteStatus.mockResolvedValue({ state: "login-required", checkedAt: "" });
    const before = vi.fn(); render({ beforeOpen: before }); await settle();
    expect(host.querySelector(".website-history-access")?.textContent).toContain("官网历史未登录");
    expect(host.querySelector(".project-conversation-error")).toBeNull();
    await act(async () => { for (const listener of loginListeners) listener(); });
    expect(website).toHaveBeenLastCalledWith("p", true);
    expect(host.querySelector(".website-history-access")?.textContent).toContain("官网已登录");
    expect(list).toHaveBeenCalledOnce(); expect(bound).toHaveBeenCalledOnce();
    expect(before).not.toHaveBeenCalled(); expect(open).not.toHaveBeenCalled(); expect(opened).not.toHaveBeenCalled();
  });

  it("does not label a failed directory as logged-out when an independent account check succeeds", async () => {
    website.mockRejectedValue(Error("目录服务不可用")); websiteStatus.mockResolvedValue({ state: "authenticated", checkedAt: "" });
    render(); await settle();
    expect(host.querySelector(".website-history-access")?.textContent).toContain("官网已登录");
    expect(host.querySelector(".website-history-read-notice")?.textContent).toContain("历史记录暂时读取失败");
    expect(host.textContent).not.toContain("登录／查看官网历史"); expect(host.querySelector(".project-conversation-error")).toBeNull();
  });

  it("does not claim a timeout or stale previous success proves a logged-in or logged-out account", async () => {
    render(); await settle(); website.mockRejectedValue(Error("超时")); websiteStatus.mockResolvedValue({ state: "unknown", checkedAt: "" });
    await act(async () => button("刷新对话").click());
    expect(host.querySelector(".website-history-access")?.textContent).toContain("暂未确认");
    expect(host.textContent).not.toContain("官网已登录"); expect(host.textContent).not.toContain("官网历史未登录");
  });

  it("drops a delayed status result for an old project and unsubscribes the old login observer", async () => {
    const pending = deferred<any>(); website.mockRejectedValueOnce(Error("旧项目读取失败")); websiteStatus.mockReturnValueOnce(pending.promise);
    render(); await settle(); expect(loginListeners.size).toBe(1);
    render({ projectId: "another", selectedId: "" }); await settle(); expect(loginListeners.size).toBe(1);
    await act(async () => pending.resolve({ state: "login-required", checkedAt: "" }));
    expect(host.querySelector(".website-history-access")?.textContent).toContain("官网已登录");
    act(() => root.render(null)); expect(loginListeners.size).toBe(0);
  });
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("official project conversations", () => {
  it("keeps the official order, highlights the APP binding, and saves the draft before selecting an exact ID", async () => {
    const before = vi.fn().mockResolvedValue(undefined);
    render({ beforeOpen: before }); await settle();
    expect(list).toHaveBeenCalledWith("p");
    expect(host.querySelector(".project-conversation-item")?.textContent).toContain("官网置顶对话");
    expect(item("分镜草稿").getAttribute("aria-current")).toBe("true");
    expect(open).not.toHaveBeenCalled();
    await act(async () => item("官网置顶对话").click());
    expect(open).toHaveBeenCalledWith("p", "first", undefined);
    expect(before.mock.invocationCallOrder[0]).toBeLessThan(open.mock.invocationCallOrder[0]);
    expect(opened).toHaveBeenCalledWith(project("first"));
  });

  it("filters locally without another network request and supports collapsing the list", async () => {
    render(); await settle();
    act(() => {
      const input = host.querySelector("input")!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "分镜");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(host.querySelectorAll(".project-conversation-item")).toHaveLength(1);
    expect(list).toHaveBeenCalledTimes(1);
    act(() => host.querySelector<HTMLButtonElement>(".conversation-category-toggle")!.click());
    expect(host.querySelector<HTMLElement>(".project-mcp-conversations")!.hidden).toBe(true);
  });

  it("creates once on an explicit click, waits for confirmation, and never submits a generation", async () => {
    const pending = deferred<Project>(); open.mockReturnValue(pending.promise);
    const busy = vi.fn(); render({ onBusyChange: busy }); await settle();
    act(() => { button("新建会话").click(); button("新建会话").click(); });
    await settle();
    expect(open).toHaveBeenCalledTimes(1); expect(open).toHaveBeenCalledWith("p", undefined, undefined);
    expect(button("新建会话").disabled).toBe(true); expect(opened).not.toHaveBeenCalled();
    await act(async () => pending.resolve(project("new-confirmed")));
    expect(opened).toHaveBeenCalledWith(project("new-confirmed"));
    expect(host.textContent).toContain("已新建空白会话，未提交生成");
    expect(host.querySelectorAll(".project-conversation-item")).toHaveLength(3);
    expect(busy.mock.calls).toEqual([[true], [false]]);
  });

  it("does not pretend a restored historical conversation is newly created", async () => {
    open.mockResolvedValue(project("second")); render(); await settle();
    await act(async () => button("新建会话").click());
    expect(opened).not.toHaveBeenCalled();
    expect(host.querySelector('[aria-label="MCP 会话切换提示"]')?.textContent).toContain("未确认所选对话编号");
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("shows load errors distinctly from an empty project and retries without creating anything", async () => {
    list.mockRejectedValueOnce(new Error("心影登录已失效")); render(); await settle();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("心影登录已失效");
    expect(host.textContent).not.toContain("暂无对话"); expect(open).not.toHaveBeenCalled();
    await act(async () => button("刷新对话").click());
    expect(host.querySelectorAll(".project-conversation-item")).toHaveLength(2);
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it("ignores a late response from a previously selected project", async () => {
    const old = deferred<PlatformConversation[]>(); list.mockReturnValueOnce(old.promise);
    render(); render({ projectId: "another", selectedId: "" }); await settle();
    await act(async () => old.resolve([{ ...rows[0], title: "旧项目内容" }]));
    expect(host.textContent).not.toContain("旧项目内容");
    expect(host.querySelectorAll(".project-conversation-item")).toHaveLength(2);
    expect(open).not.toHaveBeenCalled();
  });

  it("does not switch if saving the local draft failed", async () => {
    render({ beforeOpen: vi.fn().mockRejectedValue(new Error("草稿保存失败")) }); await settle();
    await act(async () => item("官网置顶对话").click());
    expect(open).not.toHaveBeenCalled(); expect(opened).not.toHaveBeenCalled();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("草稿保存失败");
  });

  it.each([
    { projectId: "another", selectedId: "" },
    { localProjectId: "another-local" },
    { selectedId: "externally-selected" },
  ])("does not send a stale open after saving across a scope change: %j", async change => {
    const saved = deferred<unknown>(), before = vi.fn().mockReturnValue(saved.promise), busy = vi.fn();
    render({ beforeOpen: before, onBusyChange: busy }); await settle();
    act(() => item("官网置顶对话").click()); await settle();
    expect(before).toHaveBeenCalledTimes(1); expect(open).not.toHaveBeenCalled();
    render({ ...change, beforeOpen: before, onBusyChange: busy }); await settle();
    expect(button("新建会话").disabled).toBe(false);
    expect(busy.mock.calls).toEqual([[true], [false]]);
    await act(async () => saved.resolve(undefined));
    expect(open).not.toHaveBeenCalled(); expect(opened).not.toHaveBeenCalled();
    expect(busy.mock.calls).toEqual([[true], [false]]);
  });

  it("does not revive an old save when the same project is selected again", async () => {
    const saved = deferred<unknown>(), before = vi.fn().mockReturnValue(saved.promise);
    render({ beforeOpen: before }); await settle();
    act(() => button("新建会话").click()); await settle();
    render({ projectId: "another", beforeOpen: before }); await settle();
    render({ beforeOpen: before }); await settle();
    await act(async () => saved.resolve(undefined));
    expect(open).not.toHaveBeenCalled(); expect(opened).not.toHaveBeenCalled();
    expect(host.textContent).not.toContain("已新建空白会话");
  });

  it.each(["success", "failure"])("ignores a late %s from a previously selected project's open", async outcome => {
    const pending = deferred<Project>(); open.mockReturnValueOnce(pending.promise);
    const busy = vi.fn(); render({ onBusyChange: busy }); await settle();
    act(() => button("新建会话").click()); await settle();
    render({ projectId: "another", selectedId: "", onBusyChange: busy }); await settle();
    await act(async () => {
      if (outcome === "success") pending.resolve(project("stale-created-session"));
      else pending.reject(new Error("旧项目切换失败"));
    });
    expect(opened).not.toHaveBeenCalled();
    expect(host.textContent).not.toContain("stale-created-session");
    expect(host.textContent).not.toContain("已新建空白会话");
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.querySelectorAll(".project-conversation-item")).toHaveLength(2);
    expect(busy.mock.calls).toEqual([[true], [false]]);
  });

  it("does not let an old finally clear the newer scope's in-flight operation", async () => {
    const first = deferred<Project>(), next = deferred<Project>();
    open.mockReturnValueOnce(first.promise).mockReturnValueOnce(next.promise);
    const busy = vi.fn(); render({ onBusyChange: busy }); await settle();
    act(() => button("新建会话").click()); await settle();
    render({ projectId: "another", selectedId: "", onBusyChange: busy }); await settle();
    act(() => button("新建会话").click()); await settle();
    expect(open).toHaveBeenCalledTimes(2);
    expect(open.mock.calls[1]).toEqual(["another", undefined, undefined]);
    await act(async () => first.resolve(project("stale-session")));
    expect(button("新建会话").disabled).toBe(true);
    expect(opened).not.toHaveBeenCalled();
    expect(busy.mock.calls).toEqual([[true], [false], [true]]);
    await act(async () => next.resolve(project("latest-session")));
    expect(opened).toHaveBeenCalledTimes(1); expect(opened).toHaveBeenCalledWith(project("latest-session"));
    expect(busy.mock.calls).toEqual([[true], [false], [true], [false]]);
  });

  it.each(["save", "open"])("releases owned busy exactly once on unmount during %s", async stage => {
    const pending = deferred<any>(), busy = vi.fn();
    if (stage === "open") open.mockReturnValueOnce(pending.promise);
    render({ onBusyChange: busy, beforeOpen: stage === "save" ? () => pending.promise : undefined }); await settle();
    act(() => button("新建会话").click()); await settle();
    act(() => root.render(null));
    expect(busy.mock.calls).toEqual([[true], [false]]);
    await act(async () => pending.resolve(stage === "open" ? project("late") : undefined));
    expect(opened).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledTimes(stage === "open" ? 1 : 0);
    expect(busy.mock.calls).toEqual([[true], [false]]);
  });

  it.each(["success", "failure"])("does not display stale onOpened %s feedback in another selection", async outcome => {
    const callback = deferred<void>(); opened.mockReturnValueOnce(callback.promise);
    const busy = vi.fn(); render({ onBusyChange: busy }); await settle();
    act(() => button("新建会话").click()); await settle();
    expect(opened).toHaveBeenCalledTimes(1);
    render({ selectedId: "externally-selected", onBusyChange: busy }); await settle();
    await act(async () => {
      if (outcome === "success") callback.resolve(); else callback.reject(new Error("旧回调失败"));
    });
    expect(host.textContent).not.toContain("已新建空白会话");
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(busy.mock.calls).toEqual([[true], [false]]);
  });

  it("releases the callback that owns the busy state, not a replacement callback", async () => {
    const pending = deferred<Project>(); open.mockReturnValueOnce(pending.promise);
    const firstBusy = vi.fn(), nextBusy = vi.fn();
    render({ onBusyChange: firstBusy }); await settle();
    act(() => button("新建会话").click()); await settle();
    render({ onBusyChange: nextBusy }); await settle();
    await act(async () => pending.resolve(project("created-session")));
    expect(firstBusy.mock.calls).toEqual([[true], [false]]); expect(nextBusy).not.toHaveBeenCalled();
    expect(opened).toHaveBeenCalledTimes(1);
  });

  const official: PlatformConversation = { id: "confirmed-mcp", projectId: "p", title: "官方 MCP 对话", updatedAt: "", isCurrent: false, source: "official-mcp" };
  it("shows the local MCP binding before a slow webpage list finishes", async () => {
    const pending = deferred<PlatformConversation[]>(); list.mockReturnValueOnce(pending.promise);
    bound.mockResolvedValueOnce(official);
    render({ localProjectId: "local", selectedId: official.id }); await settle();
    expect(bound).toHaveBeenCalledWith("p", "local");
    expect(item("官方 MCP 对话").textContent).toContain("当前生成目标");
    expect(open).not.toHaveBeenCalled();
    await act(async () => pending.resolve(rows));
    expect(host.querySelectorAll(".project-conversation-item")).toHaveLength(3);
  });

  it("retains the official row when the webpage list fails", async () => {
    list.mockRejectedValueOnce(new Error("网页目录暂不可用")); bound.mockResolvedValueOnce(official);
    render({ selectedId: official.id }); await settle();
    expect(item("官方 MCP 对话").getAttribute("aria-current")).toBe("true");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("网页目录暂不可用");
    expect(host.textContent).not.toContain("列表中暂未找到");
  });

  it("does not re-open the current workbench conversation", async () => {
    bound.mockResolvedValueOnce(official);
    const before = vi.fn(); render({ selectedId: official.id, beforeOpen: before }); await settle();
    await act(async () => item("官方 MCP 对话").click());
    expect(before).not.toHaveBeenCalled(); expect(open).not.toHaveBeenCalled(); expect(opened).not.toHaveBeenCalled();
    expect(host.textContent).toContain("无需重复切换或新建");
  });

  it("still opens the selected official conversation from the project picker", async () => {
    bound.mockResolvedValueOnce(official); open.mockResolvedValueOnce(project(official.id));
    render({ localProjectId: "local", selectedId: official.id }); await settle();
    await act(async () => item("官方 MCP 对话").click());
    expect(open).toHaveBeenCalledWith("p", official.id, "local");
    expect(opened).toHaveBeenCalledWith(project(official.id));
  });

  it("ignores an old project's late official binding", async () => {
    const pending = deferred<PlatformConversation | null>(); bound.mockReturnValueOnce(pending.promise);
    render(); render({ projectId: "another", selectedId: "" }); await settle();
    await act(async () => pending.resolve(official));
    expect(host.textContent).not.toContain("官方 MCP 对话");
    expect(open).not.toHaveBeenCalled();
  });

  it("keeps webpage conversation selection working if the local binding lookup fails", async () => {
    bound.mockRejectedValueOnce(new Error("本地绑定暂不可用"));
    render(); await settle();
    expect(host.querySelectorAll(".project-conversation-item")).toHaveLength(2);
    expect(host.querySelector('[role="alert"]')).toBeNull();
    await act(async () => item("官网置顶对话").click());
    expect(opened).toHaveBeenCalledWith(project("first"));
  });
});
