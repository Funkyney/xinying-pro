// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConversationHistory, HistoryMaterialTray } from "../src/renderer/components/ConversationHistory";
import type { ConversationHistoryEntry, ConversationHistoryPage, ConversationHistorySource, XinyingApi } from "../src/shared/contracts";

let host: HTMLDivElement, root: Root, history: ReturnType<typeof vi.fn>, localHistory: ReturnType<typeof vi.fn>, edit: ReturnType<typeof vi.fn>;
const entry = (id: string): ConversationHistoryEntry => ({ eventId: id, prompt: `提示词 ${id}`, status: "completed", createdAt: "", previewUrl: null, outputUrl: null,
  settings: { modelName: "Seedance 2.5 全能参考", duration: 10, aspectRatio: "9:16" },
  source: { remoteProjectId: "remote", sessionId: "a", eventId: id, prompt: `提示词 ${id}`, materials: [] }, editUnavailableReason: "" });
const page = (sessionId = "a", ids = ["123"]): ConversationHistoryPage => ({ sessionId, entries: ids.map(entry), hasMore: true, beforeEventId: ids.at(-1)! });
const button = (label: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find((item) => item.textContent === label)!;
const render = (sessionId = "a") => act(() => root.render(createElement(ConversationHistory, { projectId: "local", sessionId, onEdit: edit })));
const settle = () => act(async () => { await Promise.resolve(); });
beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("xinying:studio-disclosure:v1:history", "open");
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  history = vi.fn().mockResolvedValue(page()); edit = vi.fn();
  localHistory = vi.fn(async (_projectId: string, sessionId: string) => ({ sessionId, entries: [], hasMore: false, beforeEventId: null }));
  window.xinying = { platformProjects: { history, localHistory } } as unknown as XinyingApi;
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value: function (this: HTMLDialogElement) { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value: function (this: HTMLDialogElement) { this.open = false; } });
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("starts collapsed without history/media requests, loads on demand and releases playback on collapse", async () => {
  localStorage.clear();
  history.mockResolvedValue({ ...page(), entries: [{ ...entry("123"), outputUrl: "https://example.com/123.mp4" }] });
  render(); await settle();
  const toggle = host.querySelector<HTMLButtonElement>('[aria-expanded]')!;
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(history).not.toHaveBeenCalled(); expect(localHistory).not.toHaveBeenCalled(); expect(host.querySelector("article, img, video")).toBeNull();
  await act(async () => toggle.click());
  expect(history).toHaveBeenCalledTimes(1);
  act(() => host.querySelector("article")!.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
  expect(host.querySelector("video")).not.toBeNull();
  act(() => toggle.click());
  expect(host.querySelector("video")).toBeNull();
  expect(localStorage.getItem("xinying:studio-disclosure:v1:history")).toBe("closed");
  await act(async () => toggle.click());
  expect(history).toHaveBeenCalledTimes(1); expect(host.querySelector(".history-cover-video")).not.toBeNull();
  expect(host.querySelector(".history-hover-video")).toBeNull();
  expect(edit).not.toHaveBeenCalled();
});

it("moves focus from the disappearing closed-stage action to a stable history summary", async () => {
  localStorage.clear();
  act(() => root.render(createElement(ConversationHistory, { projectId: "local", sessionId: "a", presentation: "stage", onEdit: edit })));
  const opener = button("查看当前会话结果");
  act(() => { opener.focus(); opener.click(); });
  const summary = host.querySelector<HTMLElement>('.floating-history-tools > summary')!;
  expect(document.activeElement).toBe(summary);
  expect(opener.isConnected).toBe(false);
  await settle(); expect(document.activeElement).toBe(summary);
  expect(history).toHaveBeenCalledOnce(); expect(edit).not.toHaveBeenCalled();
});

it("does not steal focus when the requested stage records arrive or refresh in the background", async () => {
  localStorage.clear();
  let finish!: (value: ConversationHistoryPage) => void;
  history.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  act(() => root.render(createElement(ConversationHistory, { projectId: "local", sessionId: "a", presentation: "stage", onEdit: edit })));
  act(() => button("查看当前会话结果").click());
  const external = document.createElement("input"); document.body.append(external); external.focus();
  try {
    await act(async () => finish(page()));
    expect(document.activeElement).toBe(external);
    await act(async () => button("刷新记录").click());
    expect(document.activeElement).toBe(external); expect(history).toHaveBeenCalledTimes(2); expect(edit).not.toHaveBeenCalled();
  } finally { external.remove(); }
});

it("loads the exact conversation without editing or submitting, then explicitly fills the selected record", async () => {
  render(); await settle(); expect(history).toHaveBeenCalledExactlyOnceWith("local", "a", undefined); expect(edit).not.toHaveBeenCalled();
  act(() => button("重新编辑").click()); expect(edit).toHaveBeenCalledExactlyOnceWith(entry("123"));
});
it("requires explicit review of missing legacy switches before dispatching re-edit", async () => {
  const legacy = { ...entry("123"), editWarnings: ["旧记录未保存自动图片人像审核；本次草稿设为开启（可修改）"] };
  history.mockResolvedValue({ ...page(), entries: [legacy] }); render(); await settle();
  expect(button("重新编辑").disabled).toBe(false);
  act(() => button("重新编辑").click()); expect(edit).not.toHaveBeenCalled();
  expect(host.querySelector('[aria-label="确认历史草稿设置"]')?.textContent).toContain("不代表原记录");
  act(() => button("取消").click()); expect(edit).not.toHaveBeenCalled();
  act(() => button("重新编辑").click()); act(() => button("确认并重新编辑").click());
  expect(edit).toHaveBeenCalledExactlyOnceWith(legacy, undefined, true);
});
it("loads earlier records, de-duplicates IDs, and leaves draft unchanged on refresh errors", async () => {
  render(); await settle(); history.mockResolvedValueOnce(page("a", ["123", "100"]));
  await act(async () => button("加载更早记录").click()); expect(history).toHaveBeenLastCalledWith("local", "a", "123");
  expect(host.querySelectorAll("article")).toHaveLength(2);
  history.mockRejectedValueOnce(Error("连接失败")); await act(async () => button("刷新记录").click());
  expect(host.querySelector('.history-read-notice details')?.textContent).toContain("连接失败");
  expect(host.querySelector('.history-read-notice [role="status"]')?.textContent).toContain("当前显示 2 条已读取记录");
  expect(host.querySelector('[role="alert"]')).toBeNull(); expect(host.querySelectorAll("article")).toHaveLength(2); expect(edit).not.toHaveBeenCalled();
});
it("keeps separate local MCP records with no website event independently selectable and hoverable", async () => {
  const rows = ["local-a", "local-b"].map(id => ({ ...entry(""), prompt: id, outputUrl: `https://example.com/${id}.mp4`, source: { ...entry("").source, localJobId: id, bindingId: "a".repeat(64) } }));
  history.mockResolvedValue({ ...page(), entries: rows, hasMore: false }); render(); await settle();
  const cards = host.querySelectorAll("article"); expect(cards).toHaveLength(2);
  expect(cards[0].textContent).toContain("Pro 本地记录 local-a"); expect(cards[1].textContent).toContain("Pro 本地记录 local-b");
  act(() => cards[1].dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
  expect(host.querySelectorAll(".history-hover-video")).toHaveLength(1); expect(host.querySelector<HTMLVideoElement>(".history-hover-video")!.src).toBe("https://example.com/local-b.mp4");
  act(() => cards[1].querySelector<HTMLButtonElement>(".conversation-history-entry-actions button")!.click());
  expect(edit).toHaveBeenCalledExactlyOnceWith(rows[1]);
});
it("ignores stale responses after switching conversations and never displays an old session's entries", async () => {
  let complete!: (value: ConversationHistoryPage) => void;
  history.mockReturnValueOnce(new Promise((resolve) => { complete = resolve; })).mockResolvedValueOnce(page("b", ["456"]));
  render(); render("b"); await settle();
  await act(async () => complete(page("a", ["999"])));
  expect(host.textContent).toContain("提示词 456"); expect(host.textContent).not.toContain("提示词 999");
});
it("reports a scope mismatch instead of presenting someone else's generation history", async () => {
  history.mockResolvedValueOnce(page("wrong")); render(); await settle();
  expect(host.querySelector('.history-read-notice details')?.textContent).toContain("其他对话"); expect(host.querySelectorAll("article")).toHaveLength(0);
});

it("reads website history for the exact bound conversation without putting reads on the submit path", async () => {
  const websitePage = vi.fn().mockResolvedValue(page());
  window.xinying.websiteHistory = { page: websitePage } as any;
  act(() => root.render(createElement(ConversationHistory, { projectId: "local", catalogProjectId: "catalog", sessionId: "a", channel: "auto", onEdit: edit })));
  await settle(); expect(websitePage).toHaveBeenCalledExactlyOnceWith("catalog", "a"); expect(history).not.toHaveBeenCalled();
  act(() => button("重新编辑").click()); expect(edit).toHaveBeenCalledExactlyOnceWith(entry("123"), "website");
  await act(async () => button("加载更早记录").click()); expect(websitePage).toHaveBeenLastCalledWith("catalog", "a", "123");
});
it("keeps MCP history usable when optional website history cannot be read, with an honest notice", async () => {
  window.xinying.websiteHistory = { page: vi.fn().mockRejectedValue(Error("未登录官网")) } as any;
  act(() => root.render(createElement(ConversationHistory, { projectId: "local", catalogProjectId: "catalog", sessionId: "a", channel: "auto", onEdit: edit })));
  await settle(); expect(history).toHaveBeenCalledWith("local", "a");
  expect(host.querySelector('.history-read-notice [role="status"]')?.textContent).toContain("部分历史暂未刷新");
  expect(host.querySelector('.history-read-notice details')?.textContent).toContain("官网历史：未登录官网");
  expect(host.querySelector('.history-read-notice details')?.hasAttribute("open")).toBe(false);
  expect(host.querySelector('[role="alert"]')).toBeNull();
  act(() => button("重新编辑").click()); expect(edit).toHaveBeenCalledExactlyOnceWith(entry("123"), "official");
});

it("does not query an old MCP session after a delayed website failure in another conversation", async () => {
  let reject!: (error: Error) => void;
  const websitePage = vi.fn().mockReturnValueOnce(new Promise((_, fail) => { reject = fail; })).mockResolvedValue(page("b"));
  window.xinying.websiteHistory = { page: websitePage } as any;
  const auto = (sessionId: string) => act(() => root.render(createElement(ConversationHistory, { projectId: "local", catalogProjectId: "catalog", sessionId, channel: "auto", onEdit: edit })));
  auto("a"); auto("b"); await settle(); await act(async () => reject(Error("旧请求失败")));
  expect(history).not.toHaveBeenCalled(); expect(host.querySelector('[role="alert"]')).toBeNull();
});

it("shows local accepted records immediately while remote history is pending and keeps them after both remote sources fail", async () => {
  let reject!: (error: Error) => void;
  const local = { ...entry(""), prompt: "本地已接受任务", source: { ...entry("").source, localJobId: "job-1", bindingId: "a".repeat(64) } };
  localHistory.mockResolvedValue({ ...page(), entries: [local], hasMore: false });
  window.xinying.websiteHistory = { page: vi.fn().mockReturnValue(new Promise((_, fail) => { reject = fail; })) } as any;
  history.mockRejectedValue(Error("Error invoking remote method 'platform-projects:history': AppError: 官方拒绝历史查询"));
  act(() => root.render(createElement(ConversationHistory, { projectId: "local", catalogProjectId: "catalog", sessionId: "a", channel: "auto", onEdit: edit })));
  await settle();
  expect(localHistory).toHaveBeenCalledExactlyOnceWith("local", "a"); expect(history).not.toHaveBeenCalled();
  expect(host.textContent).toContain("本地已接受任务"); expect(host.textContent).toContain("正在补充远端历史");
  act(() => button("重新编辑").click()); expect(edit).toHaveBeenCalledExactlyOnceWith(local, "official");
  await act(async () => reject(Error("Error invoking remote method 'website-history:page': AppError: 此对话不在官网目录中")));
  const notice = host.querySelector('.history-read-notice')!.textContent!;
  expect(notice).toContain("官网历史：此对话不在官网目录中"); expect(notice).toContain("MCP 历史：官方拒绝历史查询");
  expect(notice).not.toContain("Error invoking remote method"); expect(notice).not.toContain("AppError:");
  expect(notice).toContain("不代表生成失败"); expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(host.querySelectorAll("article")).toHaveLength(1); expect(host.textContent).not.toContain("还没有生成记录");
  expect(edit).toHaveBeenCalledTimes(1);
});

it("never claims empty history when remote reads failed and the local page is empty", async () => {
  history.mockRejectedValue(Error("远端不可读")); render(); await settle();
  expect(host.textContent).toContain("暂不能确认此对话是否有更早记录");
  expect(host.textContent).not.toContain("还没有生成记录");
  expect(host.querySelector('.history-read-notice [role="status"]')?.textContent).toBe("生成记录暂时无法完整读取。");
  history.mockResolvedValueOnce(page()); await act(async () => button("重新刷新").click());
  expect(history).toHaveBeenCalledTimes(2); expect(localHistory).toHaveBeenCalledTimes(2);
  expect(host.querySelector('.history-read-notice')).toBeNull(); expect(host.querySelectorAll("article")).toHaveLength(1);
  expect(edit).not.toHaveBeenCalled();
});

it("routes local re-edit to MCP alongside website records and de-duplicates the same exact task", async () => {
  const local = { ...entry("100"), officialTaskId: 20, source: { ...entry("100").source, localJobId: "job-1", bindingId: "a".repeat(64) } };
  localHistory.mockResolvedValue({ ...page(), entries: [local], hasMore: false });
  const websitePage = vi.fn().mockResolvedValue({ ...page("a", ["100", "99"]), entries: [{ ...entry("100"), officialTaskId: 20 }, entry("99")] });
  window.xinying.websiteHistory = { page: websitePage } as any;
  act(() => root.render(createElement(ConversationHistory, { projectId: "local", catalogProjectId: "catalog", sessionId: "a", channel: "auto", onEdit: edit })));
  await settle(); const cards = host.querySelectorAll("article"); expect(cards).toHaveLength(2);
  act(() => cards[0].querySelector<HTMLButtonElement>(".conversation-history-entry-actions button")!.click());
  act(() => cards[1].querySelector<HTMLButtonElement>(".conversation-history-entry-actions button")!.click());
  expect(edit.mock.calls).toEqual([[local, "official"], [entry("99"), "website"]]); expect(history).not.toHaveBeenCalled();
  websitePage.mockResolvedValue({ ...page("a", ["99", "98"]), hasMore: false });
  await act(async () => button("加载更早记录").click());
  expect(host.querySelectorAll("article")).toHaveLength(3); expect(localHistory).toHaveBeenCalledOnce();
});

it("ignores a late local response across A → B → A and preserves the latest accepted records", async () => {
  let finish!: (value: ConversationHistoryPage) => void;
  localHistory.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce({ ...page("b"), entries: [] })
    .mockResolvedValueOnce({ ...page(), entries: [entry("new-local")] });
  render(); render("b"); render(); await settle();
  await act(async () => finish({ ...page(), entries: [entry("stale-local")] }));
  expect(host.textContent).toContain("提示词 new-local"); expect(host.textContent).not.toContain("提示词 stale-local");
});

it("does not let a local read failure erase remote records and rejects a local session mismatch", async () => {
  localHistory.mockResolvedValueOnce(page("wrong")); render(); await settle();
  expect(host.querySelector('.history-read-notice details')?.textContent).toContain("本地记录：心影返回了其他对话");
  expect(host.querySelectorAll("article")).toHaveLength(1);
  localHistory.mockRejectedValueOnce(Error("本地记录暂不可用"));
  await act(async () => button("刷新记录").click());
  expect(host.textContent).toContain("本地记录暂不可用"); expect(host.querySelectorAll("article")).toHaveLength(1);
});

it("shows idle frames, plays only the hovered video, then pauses without removing its cover", async () => {
  const rows = page("a", ["123", "122"]);
  rows.entries.forEach(row => { row.outputUrl = `https://example.com/${row.eventId}.mp4`; });
  history.mockResolvedValue(rows); render(); await settle();
  expect(host.querySelectorAll(".history-cover-video")).toHaveLength(2); expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();
  const cards = host.querySelectorAll("article");
  act(() => cards[0].dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
  expect(host.querySelectorAll(".history-hover-video")).toHaveLength(1);
  const video = host.querySelector<HTMLVideoElement>(".history-hover-video")!;
  expect(video.muted).toBe(true); expect(video.loop).toBe(true); expect(video.src).toBe("https://example.com/123.mp4");
  act(() => cards[0].dispatchEvent(new MouseEvent("mouseout", { bubbles: true, relatedTarget: document.body })));
  expect(host.querySelector(".history-hover-video")).toBeNull(); expect(video.getAttribute("src")).toBe("https://example.com/123.mp4");
  expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled(); expect(edit).not.toHaveBeenCalled();
});

it("opens an accessible portal viewer without editing, closes on Escape and restores focus", async () => {
  const row = { ...entry("123"), outputUrl: "https://example.com/123.mp4" };
  history.mockResolvedValue({ ...page(), entries: [row] }); render(); await settle();
  const cover = host.querySelector<HTMLButtonElement>(".conversation-history-cover")!;
  act(() => { cover.focus(); cover.click(); });
  const dialog = document.querySelector<HTMLDialogElement>(".history-result-viewer")!;
  expect(dialog.open).toBe(true); expect(host.contains(dialog)).toBe(false);
  const video = dialog.querySelector("video")!;
  expect(video.controls).toBe(true); expect(video.playsInline).toBe(true);
  expect(host.querySelector(".history-hover-video")).toBeNull(); expect(edit).not.toHaveBeenCalled();
  act(() => dialog.dispatchEvent(new Event("cancel", { cancelable: true })));
  expect(document.querySelector(".history-result-viewer")).toBeNull(); expect(document.activeElement).toBe(cover);
});

it("supports image viewing, playback errors, and explicit edit from preview without submitting", async () => {
  const row = { ...entry("123"), outputUrl: "https://example.com/123.mp4" };
  history.mockResolvedValue({ ...page(), entries: [row] }); render(); await settle();
  act(() => host.querySelector<HTMLButtonElement>(".conversation-history-cover")!.click());
  let dialog = document.querySelector<HTMLDialogElement>(".history-result-viewer")!;
  act(() => dialog.querySelector("video")!.dispatchEvent(new Event("error")));
  expect(dialog.textContent).toContain("暂时无法播放");
  act(() => [...dialog.querySelectorAll("button")].find(button => button.textContent === "重新编辑")!.click());
  expect(edit).toHaveBeenCalledExactlyOnceWith(row); expect(document.querySelector(".history-result-viewer")).toBeNull();
  history.mockResolvedValue({ ...page("b"), entries: [{ ...entry("456"), mediaKind: "image", outputUrl: "https://example.com/image.png" }] });
  render("b"); await settle();
  act(() => host.querySelector<HTMLButtonElement>(".conversation-history-cover")!.click());
  dialog = document.querySelector<HTMLDialogElement>(".history-result-viewer")!;
  expect(dialog.querySelector("img")?.src).toBe("https://example.com/image.png"); expect(dialog.querySelector("video")).toBeNull();
  history.mockResolvedValue(page("c")); render("c"); await settle();
  expect(document.querySelector(".history-result-viewer")).toBeNull();
});

it("renders legacy PNG references without the invalid video-frame transform and preserves numbering", () => {
  const source = { ...entry("123").source, materials: [
    { key: "image:0", kind: "image", name: "人物.png", previewUrl: "https://example.com/person.png?x-tos-process=video/snapshot,t_0,f_jpg", label: "@图1" },
    { key: "image:1", kind: "image", name: "场景.png", previewUrl: "https://example.com/scene.png", label: "@图2" },
  ] } as ConversationHistorySource;
  act(() => root.render(createElement(HistoryMaterialTray, { source, onExit: vi.fn() })));
  expect([...host.querySelectorAll("img")].map((img) => img.src)).toEqual(["https://example.com/person.png", "https://example.com/scene.png"]);
  expect([...host.querySelectorAll("figcaption strong")].map((label) => label.textContent)).toEqual(["@图1", "@图2"]);
  expect(source.materials[0].previewUrl).toContain("video/snapshot");
  expect(history).not.toHaveBeenCalled(); expect(edit).not.toHaveBeenCalled();
});

it("falls back to the original once, then shows a clean placeholder without broken filename text or retry loops", () => {
  const source: ConversationHistorySource = { ...entry("123").source, materials: [
    { key: "image:0", kind: "image", name: "人物.png", previewUrl: "https://example.com/thumb.jpg", originalUrl: "https://example.com/original.png", label: "@图1" },
  ] };
  const show = (value = source) => act(() => root.render(createElement(HistoryMaterialTray, { source: value, onExit: vi.fn() })));
  show(); expect(host.querySelector("img")?.src).toBe("https://example.com/thumb.jpg");
  act(() => host.querySelector("img")!.dispatchEvent(new Event("error")));
  expect(host.querySelector("img")?.src).toBe("https://example.com/original.png");
  act(() => host.querySelector("img")!.dispatchEvent(new Event("error")));
  expect(host.querySelector("img")).toBeNull();
  expect(host.querySelector('[role="img"]')?.getAttribute("aria-label")).toContain("预览暂不可用");
  expect(host.querySelector("figcaption")?.textContent).toContain("@图1");
  show(); expect(host.querySelector("img")).toBeNull();
  show({ ...source, materials: [{ ...source.materials[0], previewUrl: "https://example.com/new-thumb.jpg" }] });
  expect(host.querySelector("img")?.src).toBe("https://example.com/new-thumb.jpg");
  expect(history).not.toHaveBeenCalled(); expect(edit).not.toHaveBeenCalled();
});
