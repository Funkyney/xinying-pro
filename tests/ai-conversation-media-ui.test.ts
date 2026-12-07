// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiConversationMedia } from "../src/renderer/AiConversationMedia";
import type { AiConversationMediaEntry, AiConversationMediaPage, AiEvent } from "../src/shared/ai-contracts";
import { AI_CHAT_RESULT_MIME } from "../src/shared/ai-chat-references";

vi.mock("../src/renderer/components/HistoryResultPreview", () => ({ LibraryVideoPreview: () => createElement("div", { "data-video-cover": true }) }));
let host: HTMLDivElement, root: Root, listener: (event: AiEvent) => void;
const read = vi.fn(), preview = vi.fn(), edit = vi.fn(), reference = vi.fn(), locate = vi.fn(), cancel = vi.fn();
const entry = (n: number, patch: Partial<AiConversationMediaEntry> = {}): AiConversationMediaEntry => ({ messageId: `message-${n}`, submissionId: `submission-${n}`, resultId: `result-${n}`, name: `图片${n}.png`, mediaKind: "image", createdAt: "2026-12-07T10:00:00.000Z", previewUrl: "https://media.bluemediacdn.com/output.png", canDownload: true, canReedit: true, ...patch });
const page = (items = [entry(1)], nextCursor: AiConversationMediaPage["nextCursor"] = null, conversationId = "chat"): AiConversationMediaPage => ({ conversationId, items, nextCursor, total: items.length });
const render = async (active = true, conversationId = "chat", referenceDisabled = false) => { await act(async () => root.render(createElement(AiConversationMedia, { active, conversationId, referenceDisabled, onPreview: preview, onReedit: edit, onReference: reference, onLocate: locate }))); };
const click = async (label: string) => { await act(async () => host.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!.click()); };
const textClick = async (label: string) => { await act(async () => [...host.querySelectorAll("button")].find(node => node.textContent === label)!.click()); };
const tick = async (ms = 250) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
beforeEach(() => {
  vi.useFakeTimers(); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  read.mockReset().mockResolvedValue(page()); for (const fn of [preview, edit, reference, locate, cancel]) fn.mockReset(); reference.mockResolvedValue(true); locate.mockResolvedValue(undefined); cancel.mockResolvedValue(undefined);
  window.xinying = { ai: { conversationMedia: read, onEvent: (fn: typeof listener) => { listener = fn; return vi.fn(); }, cancelProjectMedia: cancel } } as any;
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });
describe("conversation-media grid", () => {
  it("reads only the open chat's local index, and does not import, download or generate by opening", async () => {
    await render(false); expect(read).not.toHaveBeenCalled(); await render();
    expect(read).toHaveBeenCalledExactlyOnceWith("chat", { kind: "all", query: "" });
    expect(host.querySelectorAll("article")).toHaveLength(1); expect(host.textContent).toContain("最新在前");
    for (const fn of [preview, edit, reference, locate, cancel]) expect(fn).not.toHaveBeenCalled();
  });
  it("previews, re-edits, references and locates exact host-owned IDs independently", async () => {
    await render(); await click("查看 图片1.png"); await click("重新编辑 图片1.png"); await click("引用 图片1.png"); await click("定位消息 图片1.png");
    const selection = { submissionId: "submission-1", resultId: "result-1", name: "图片1.png" };
    expect(preview).toHaveBeenCalledExactlyOnceWith(selection); expect(edit).toHaveBeenCalledExactlyOnceWith(selection);
    expect(reference).toHaveBeenCalledExactlyOnceWith({ conversationId: "chat", submissionId: "submission-1", resultId: "result-1" });
    expect(locate).toHaveBeenCalledExactlyOnceWith("message-1"); expect(cancel).not.toHaveBeenCalled();
  });
  it("drags IDs only, with no file path, source URL or project retargeting", async () => {
    await render(); const setData = vi.fn(), clearData = vi.fn();
    const event = new Event("dragstart", { bubbles: true, cancelable: true }); Object.defineProperty(event, "dataTransfer", { value: { setData, clearData } });
    act(() => host.querySelector('[aria-label="查看 图片1.png"]')!.dispatchEvent(event));
    expect(clearData).toHaveBeenCalledOnce(); expect(setData).toHaveBeenCalledExactlyOnceWith(AI_CHAT_RESULT_MIME, JSON.stringify({ conversationId: "chat", submissionId: "submission-1", resultId: "result-1" }));
    await click("查看 图片1.png"); expect(preview).not.toHaveBeenCalled();
  });
  it("keeps older loaded pages after completion refresh, deduplicates artifacts and retains the tail cursor", async () => {
    const first = Array.from({ length: 48 }, (_, i) => entry(i)), cursor = { messageId: "message-47", resultId: "result-47" };
    read.mockResolvedValueOnce({ ...page(first, cursor), total: 50 }).mockResolvedValueOnce({ ...page([entry(48), entry(49)]), total: 50 });
    await render(); await textClick("加载更多素材"); expect(host.querySelectorAll("article")).toHaveLength(50);
    expect(read).toHaveBeenLastCalledWith("chat", { kind: "all", query: "", cursor });
    read.mockResolvedValueOnce({ ...page([entry(100), ...first.slice(0, 47)], cursor), total: 51 });
    act(() => listener({ type: "message", message: { conversationId: "chat", generationDelivery: {} } } as any)); await tick(80);
    expect(host.querySelectorAll("article")).toHaveLength(51); expect(host.querySelector("article")!.getAttribute("aria-label")).toBe("对话素材 图片100.png");
    expect(host.textContent).toContain("图片49.png"); expect([...host.querySelectorAll("button")].some(node => node.textContent === "加载更多素材")).toBe(false);
  });
  it("ignores a late page from the previous filter, supports debounced name search and rejects mismatched scope", async () => {
    let finish!: (value: AiConversationMediaPage) => void; read.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await render(); read.mockResolvedValueOnce(page([entry(2, { mediaKind: "video", name: "镜头.mp4" })])); await textClick("视频");
    await act(async () => finish(page())); expect(host.textContent).toContain("镜头.mp4"); expect(host.textContent).not.toContain("图片1.png"); expect(edit).not.toHaveBeenCalled();
    read.mockResolvedValueOnce(page([], null, "wrong-chat"));
    act(() => { const input = host.querySelector("input")!; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "镜头"); input.dispatchEvent(new Event("input", { bubbles: true })); }); await tick();
    expect(read).toHaveBeenLastCalledWith("chat", { kind: "video", query: "镜头" }); expect(host.textContent).toContain("来源不一致");
  });
  it("keeps missing originals locatable while disabling import/edit and showing a placeholder", async () => {
    read.mockResolvedValue(page([entry(1, { previewUrl: null, canDownload: false, canReedit: false, issue: "原结果暂不可用，可定位消息查看" })])); await render();
    expect(host.querySelector<HTMLButtonElement>('[aria-label="引用 图片1.png"]')!.disabled).toBe(true);
    expect(host.querySelector<HTMLButtonElement>('[aria-label="重新编辑 图片1.png"]')!.disabled).toBe(true);
    expect(host.querySelector<HTMLButtonElement>('[aria-label="查看 图片1.png"]')!.draggable).toBe(false);
    await click("定位消息 图片1.png"); expect(locate).toHaveBeenCalledWith("message-1");
  });
  it("locks duplicate reference actions but does not present reference cancellation for message location", async () => {
    let done!: () => void; locate.mockImplementationOnce(() => new Promise<void>(resolve => { done = resolve; })); await render();
    await click("定位消息 图片1.png"); expect(host.textContent).toContain("正在定位原消息"); expect(host.textContent).not.toContain("停止引用");
    await click("引用 图片1.png"); expect(reference).not.toHaveBeenCalled(); await act(async () => done());
    expect(host.querySelector<HTMLButtonElement>('[aria-label="引用 图片1.png"]')!.disabled).toBe(false);
  });
  it("drops pending responses on close or conversation change instead of leaking another chat's media", async () => {
    let done!: (value: AiConversationMediaPage) => void; read.mockImplementationOnce(() => new Promise(resolve => { done = resolve; })); await render();
    read.mockResolvedValueOnce(page([entry(3)], null, "other")); await render(true, "other"); await act(async () => done(page()));
    expect(host.textContent).toContain("图片3.png"); expect(host.textContent).not.toContain("图片1.png"); await render(false, "other"); expect(host.querySelectorAll("article")).toHaveLength(0);
  });
});
