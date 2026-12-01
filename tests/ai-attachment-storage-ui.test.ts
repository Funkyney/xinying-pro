// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiAttachmentStorageSettings } from "../src/renderer/AiAttachmentStorageSettings";
import type { AiApi, AiAttachmentStorageEntry, AiAttachmentStorageInspection } from "../src/shared/ai-contracts";
import type { XinyingApi } from "../src/shared/contracts";

const entry: AiAttachmentStorageEntry = { conversationId: "conversation", messageId: "message", title: "测试宣传片", createdAt: "2026-11-28T00:00:00Z", files: 2, bytes: 12 * 1024 ** 2, names: ["脚本.txt", "参考图.png"], state: "available" };
const inspection: AiAttachmentStorageInspection = { ...entry, path: "C:\\fixture\\ai-chat-attachments\\message", token: "a".repeat(64) };
let host: HTMLDivElement, root: Root, api: AiApi;
const click = (text: string) => act(async () => [...host.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent!.includes(text))!.click());
const expand = () => act(async () => { const details = host.querySelector("details")!; details.open = true; details.dispatchEvent(new Event("toggle")); });
const render = () => act(async () => root.render(createElement(AiAttachmentStorageSettings)));
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  api = { attachmentStorage: vi.fn(async () => ({ entries: [{ ...entry }], nextBefore: null, unavailable: 0 })), inspectAttachmentStorage: vi.fn(async () => ({ ...inspection })),
    recycleAttachmentStorage: vi.fn(async () => {}), recoverAttachmentStorage: vi.fn(async () => ({ ...inspection })), send: vi.fn(), transcribeAudio: vi.fn() } as unknown as AiApi;
  window.xinying = { ai: api } as XinyingApi;
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
describe("unobtrusive, explicit local attachment storage controls", () => {
  it("starts collapsed, reads metadata only on expansion and offers no cleanup before inspection", async () => {
    await render(); expect(host.querySelector("details")!.open).toBe(false); expect(api.attachmentStorage).not.toHaveBeenCalled();
    await expand(); expect(api.attachmentStorage).toHaveBeenCalledOnce(); expect(api.inspectAttachmentStorage).not.toHaveBeenCalled();
    expect(host.textContent).toContain("不是可自动重建的缓存"); expect(host.textContent).toContain("不是实时磁盘占用");
    expect(host.textContent).not.toContain("回收此消息的附件副本…"); expect(api.send).not.toHaveBeenCalled(); expect(api.transcribeAudio).not.toHaveBeenCalled();
  });
  it("inspects an exact message, then passes only its inspected token to the main-process native gate", async () => {
    await render(); await expand(); await click("检查本地副本"); expect(api.inspectAttachmentStorage).toHaveBeenCalledExactlyOnceWith(entry.conversationId, entry.messageId);
    expect(host.textContent).toContain(inspection.path); expect(host.textContent).toContain("实际文件大小");
    vi.mocked(api.attachmentStorage).mockResolvedValueOnce({ entries: [{ ...entry, state: "recycled" }], nextBefore: null, unavailable: 0 });
    await click("回收此消息的附件副本…"); expect(api.recycleAttachmentStorage).toHaveBeenCalledExactlyOnceWith(entry.conversationId, entry.messageId, inspection.token, true);
    expect(host.textContent).toContain("原素材、聊天文字和生成结果未删除"); expect(host.textContent).toContain("核对恢复");
  });
  it("clears stale inspection after native cancellation or failure and refreshes unknown status", async () => {
    await render(); await expand(); await click("检查本地副本");
    vi.mocked(api.recycleAttachmentStorage).mockRejectedValueOnce(Error("回收结果未知，没有自动重试"));
    vi.mocked(api.attachmentStorage).mockResolvedValueOnce({ entries: [{ ...entry, state: "unknown" }], nextBefore: null, unavailable: 0 });
    await click("回收此消息的附件副本…"); expect(host.querySelector('[role="alert"]')!.textContent).toContain("未知");
    expect(host.textContent).not.toContain("回收此消息的附件副本…"); expect(host.textContent).toContain("核对恢复"); expect(api.recycleAttachmentStorage).toHaveBeenCalledOnce();
  });
  it("requires explicit local recovery and never starts a new model/upload task", async () => {
    vi.mocked(api.attachmentStorage).mockResolvedValueOnce({ entries: [{ ...entry, state: "unknown" }], nextBefore: null, unavailable: 0 });
    await render(); await expand(); expect(api.recoverAttachmentStorage).not.toHaveBeenCalled(); await click("核对恢复");
    expect(api.recoverAttachmentStorage).toHaveBeenCalledExactlyOnceWith(entry.conversationId, entry.messageId);
    expect(host.textContent).toContain("没有重新上传或提交任务"); expect(api.send).not.toHaveBeenCalled(); expect(api.recycleAttachmentStorage).not.toHaveBeenCalled();
  });
  it("guards duplicate requests immediately and re-enables controls after inspection failure", async () => {
    let reject!: (error: Error) => void; vi.mocked(api.inspectAttachmentStorage).mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
    await render(); await expand(); await click("检查本地副本"); await click("检查本地副本"); expect(api.inspectAttachmentStorage).toHaveBeenCalledOnce();
    expect(host.querySelector('[aria-busy="true"]')).not.toBeNull(); await act(async () => reject(Error("副本内容校验失败")));
    expect(host.querySelector('[role="alert"]')!.textContent).toContain("校验失败"); expect(host.querySelector('[aria-busy="true"]')).toBeNull();
    await click("检查本地副本"); expect(api.inspectAttachmentStorage).toHaveBeenCalledTimes(2);
  });
  it("paginates without accumulating payloads and invalidates a previous message inspection", async () => {
    vi.mocked(api.attachmentStorage).mockResolvedValueOnce({ entries: [{ ...entry }], nextBefore: 20, unavailable: 1 }).mockResolvedValueOnce({ entries: [{ ...entry, messageId: "older" }], nextBefore: null, unavailable: 0 });
    await render(); await expand(); await click("检查本地副本"); await click("下一页");
    expect(api.attachmentStorage).toHaveBeenLastCalledWith(20); expect(host.textContent).not.toContain(inspection.path); expect(host.textContent).toContain("回到最新");
    await click("回到最新"); expect(api.attachmentStorage).toHaveBeenLastCalledWith(Number.MAX_SAFE_INTEGER); expect(host.textContent).not.toContain("回到最新");
  });
});
