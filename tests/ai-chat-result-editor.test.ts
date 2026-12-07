// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiChatResultEditor } from "../src/renderer/AiChatResultEditor";
import { imageEditDraftKey } from "../src/renderer/image-result-edit-draft";
import type { AiChatGenerationEditSource } from "../src/shared/ai-contracts";
import { AI_CHAT_RESULT_MIME } from "../src/shared/ai-chat-references";

let host: HTMLDivElement, root: Root;
const selection = { resultId: "result-a", submissionId: "submission", name: "output.png" };
const source = (id = selection.resultId): AiChatGenerationEditSource => ({ result: { id, mediaKind: "image", jobId: "source-job", platformTaskId: "official:1", references: [], parameters: { materialOrder: [] } } as any,
  initial: { prompt: "  原提示词\n", mode: "image-generation", modelName: "Nanobanana 2.1 稳定版", aspectRatio: "16:9", resolution: "2K", duration: 5, audioEnabled: false, videoFormat: "mp4", networkEnabled: false, autoPortraitAudit: true, promptOptimizer: false, draftMode: false, smartBalance: false, inspiration: {}, count: 1 } });
const read = vi.fn(), reuse = vi.fn(), lookup = vi.fn(), imports = vi.fn(), dropReference = vi.fn();
const render = async (chat = "chat", resultId = selection.resultId) => { await act(async () => root.render(createElement(AiChatResultEditor, { conversationId: chat, selection: { ...selection, resultId }, onClose: vi.fn() }))); };
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); localStorage.clear();
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  read.mockReset().mockResolvedValue(source()); reuse.mockReset(); lookup.mockReset().mockResolvedValue({ batch: null, pending: false }); imports.mockReset().mockResolvedValue([]);
  dropReference.mockReset().mockResolvedValue([]);
  window.xinying = { ai: { editChatGenerationResult: read, referenceChatImageForEdit: dropReference, reuseChatGenerationResult: reuse, reuseChatGenerationState: lookup }, results: { reuse: vi.fn(), reuseState: vi.fn(), editReferences: imports } } as any;
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
describe("chat's exact result-library editor", () => {
  it("forwards a chat-image drop to the private editor import, not chat attachment mutation", async () => {
    await render(); const draft = JSON.parse(localStorage.getItem(imageEditDraftKey(selection.resultId))!);
    const reference = { conversationId: "11111111-1111-4111-8111-111111111111", submissionId: "22222222-2222-4222-8222-222222222222", resultId: "other-result" };
    const event = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", { value: { types: [AI_CHAT_RESULT_MIME], getData: () => JSON.stringify(reference) } });
    await act(async () => { host.querySelector('[aria-label="重新编辑参考素材"]')!.dispatchEvent(event); });
    expect(dropReference).toHaveBeenCalledExactlyOnceWith("chat", selection.submissionId, selection.resultId, draft.input.requestId, reference);
    expect(reuse).not.toHaveBeenCalled();
  });
  it("loads on explicit mount, restores exact fields, persists a private draft and does not generate", async () => {
    await render(); expect(read).toHaveBeenCalledExactlyOnceWith("chat", "submission", selection.resultId);
    expect(host.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe(source().initial.prompt);
    expect(host.querySelector<HTMLSelectElement>('[aria-label="图片模型"]')!.value).toBe(source().initial.modelName);
    const draft = JSON.parse(localStorage.getItem(imageEditDraftKey(selection.resultId))!);
    expect(draft.input.referenceIds).toEqual([]); expect(draft.input.prompt).toBe(source().initial.prompt);
    expect(lookup).toHaveBeenCalledExactlyOnceWith("chat", selection.submissionId, selection.resultId, draft.input.requestId); expect(reuse).not.toHaveBeenCalled();
  });
  it("keeps saved changes and request identity when reopening, using the same library draft key", async () => {
    await render(); const key = imageEditDraftKey(selection.resultId), draft = JSON.parse(localStorage.getItem(key)!);
    draft.input.prompt = "聊天重新编辑过的完整提示词"; localStorage.setItem(key, JSON.stringify(draft));
    await act(async () => root.unmount()); root = createRoot(host); await render();
    expect(host.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe(draft.input.prompt);
    expect(JSON.parse(localStorage.getItem(key)!).input.requestId).toBe(draft.input.requestId); expect(reuse).not.toHaveBeenCalled();
  });
  it("rejects a mismatched source instead of opening another image", async () => {
    read.mockResolvedValue(source("wrong-result")); await render();
    expect(host.querySelector('[role="alert"]')!.textContent).toContain("不一致"); expect(host.querySelector("textarea")).toBeNull();
    expect(lookup).not.toHaveBeenCalled(); expect(localStorage.length).toBe(0); expect(reuse).not.toHaveBeenCalled();
  });
  it("ignores a late response from another chat and permits read-only retry", async () => {
    let done!: (value: AiChatGenerationEditSource) => void;
    read.mockImplementationOnce(() => new Promise(resolve => { done = resolve; })).mockRejectedValueOnce(Error("读取暂时失败"));
    await render("old"); await render("new", "result-b");
    await act(async () => done(source()));
    expect(host.textContent).toContain("读取暂时失败"); expect(host.querySelector("textarea")).toBeNull();
    read.mockResolvedValue(source("result-b"));
    await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === "重试读取原记录")!.click());
    expect(host.querySelector("textarea")).not.toBeNull(); expect(localStorage.getItem(imageEditDraftKey(selection.resultId))).toBeNull();
    expect(reuse).not.toHaveBeenCalled();
  });
});
