// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiChatGeneration, AiChatGeneratedResult } from "../src/renderer/AiChatGeneration";
import { applyAiConversationEvent, mergeAiMessages } from "../src/renderer/ai-conversation-events";
import type { AiChatGenerationDelivery, AiMessage } from "../src/shared/ai-contracts";
import { AI_CHAT_RESULT_MIME } from "../src/shared/ai-chat-references";

let root: Root, host: HTMLDivElement, api: { chatGenerationResult: ReturnType<typeof vi.fn>; downloadChatGenerationResult: ReturnType<typeof vi.fn> }, refreshReceipts: ReturnType<typeof vi.fn>;
const selection = { submissionId: "submission", resultId: "job:image", name: "春日.png" };
const delivery: AiChatGenerationDelivery = { submissionId: "submission", revision: 2, mediaKind: "image", status: "completed", jobs: [], results: [{ id: "job:image", mediaKind: "image", name: "春日.png" }] };
beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  api = { chatGenerationResult: vi.fn(async () => ({ id: "job:image", name: "春日.png", mediaKind: "image", previewUrl: "https://media.bluemediacdn.com/image.png", canDownload: true })), downloadChatGenerationResult: vi.fn(async () => ({ path: "C:\\user-choice\\春日.png" })) };
  refreshReceipts = vi.fn(async () => []);
  (window as any).xinying = { ai: api, jobs: { refreshReceipts } };
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); });
describe("chat generated image cards", () => {
  it("offers explicit re-edit for the exact image without reading its snapshot or submitting automatically", async () => {
    api.chatGenerationResult.mockResolvedValue({ id: selection.resultId, name: selection.name, mediaKind: "image", previewUrl: null, canDownload: false, canReedit: true });
    const edit = vi.fn();
    await act(async () => root.render(createElement(AiChatGeneration, { conversationId: "chat", delivery, onPreview: vi.fn(), onReedit: edit })));
    const button = [...host.querySelectorAll<HTMLButtonElement>("button")].find(node => node.textContent === "重新编辑")!;
    expect(button.disabled).toBe(false); expect(edit).not.toHaveBeenCalled();
    await act(async () => button.click()); expect(edit).toHaveBeenCalledExactlyOnceWith(selection);
    expect(api.downloadChatGenerationResult).not.toHaveBeenCalled();
  });
  it("explains disabled re-edit for an incomplete snapshot and does not offer image editing for video", async () => {
    api.chatGenerationResult.mockResolvedValue({ id: selection.resultId, name: selection.name, mediaKind: "image", previewUrl: null, canDownload: true, canReedit: false, reeditIssue: "原参考图快照不完整" });
    const edit = vi.fn(); await act(async () => root.render(createElement(AiChatGeneratedResult, { conversationId: "chat", selection, onReedit: edit })));
    const button = [...host.querySelectorAll<HTMLButtonElement>("button")].find(node => node.textContent === "重新编辑")!;
    expect(button.disabled).toBe(true); expect(button.title).toBe("原参考图快照不完整");
    api.chatGenerationResult.mockResolvedValue({ id: "v", name: "v.mp4", mediaKind: "video", previewUrl: null, canDownload: true });
    await act(async () => root.render(createElement(AiChatGeneratedResult, { conversationId: "other", selection, onReedit: edit })));
    expect(host.textContent).not.toContain("重新编辑"); expect(edit).not.toHaveBeenCalled();
  });
  const stopped = (): AiChatGenerationDelivery => ({ ...delivery, status: "attention", results: [], jobs: [{ id: "original-job", status: "needs-human", label: "",
    officialTaskId: 2286845, errorCode: "OFFICIAL_SUBMISSION_UNKNOWN", error: "分辨率（resolution）回显不一致", canRefresh: true }] });
  it("shows the stopped reason and original task number, with explicit read-only lookup and no automatic query", async () => {
    await act(async () => root.render(createElement(AiChatGeneration, { conversationId: "chat", delivery: stopped(), onPreview: vi.fn() })));
    expect(host.textContent).toContain("官方任务号：2286845"); expect(host.textContent).toContain("分辨率（resolution）回显不一致");
    expect(refreshReceipts).not.toHaveBeenCalled();
    await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === "查询原任务（不重提）")!.click());
    expect(refreshReceipts).toHaveBeenCalledExactlyOnceWith(["original-job"]);
    expect(host.textContent).toContain("已查询原任务，未重新提交"); expect(api.chatGenerationResult).not.toHaveBeenCalled();
  });
  it("keeps a rejected receipt diagnostic even if the task has completed remotely", async () => {
    const card = stopped(); card.jobs[0].inspection = { taskId: 2286845, status: "SUCCESS", receiptStillRejected: true, checkedAt: "now", optionMismatch: false, materialMismatch: false,
      mismatches: [{ field: "resolution", label: "分辨率", expected: "2K", returned: "null（未提供值）" }] };
    await act(async () => root.render(createElement(AiChatGeneration, { conversationId: "chat", delivery: card, onPreview: vi.fn() })));
    expect(host.textContent).toContain("原任务查询状态：SUCCESS"); expect(host.textContent).toContain("此查询不会将它改为成功");
    expect(host.textContent).toContain("提交 2K，返回 null"); expect(host.querySelector("img")).toBeNull(); expect(refreshReceipts).not.toHaveBeenCalled();
  });
  it.each(["mismatch", "no-current-difference"])("shows independent reverification instead of the obsolete %s inspection warning without querying or generating", async shape => {
    const card = stopped(); card.status = "completed";
    card.jobs[0] = { ...card.jobs[0], status: "completed", error: undefined, errorCode: undefined, canRefresh: false,
      inspection: { taskId: 2286845, status: "SUCCESS", receiptStillRejected: true, checkedAt: "earlier-inspection", optionMismatch: false, materialMismatch: false,
        mismatches: shape === "mismatch" ? [{ field: "resolution", label: "分辨率", expected: "4K", returned: "4k" }] : [] },
      reverification: { reason: "resolution-case-independent-task-detail", checkedAt: "2026-12-26T00:00:00.000Z", historicalRejectionRetained: true } };
    const before = structuredClone(card), preview = vi.fn();
    await act(async () => root.render(createElement(AiChatGeneration, { conversationId: "chat", delivery: card, onPreview: preview })));
    expect(host.textContent).toContain("已完整独立核实原任务。历史校验记录保留，未重新生成。");
    expect(host.textContent).toContain("官方任务号：2286845"); expect(host.textContent).toContain("生成完成");
    expect(host.textContent).not.toContain("此查询不会将它改为成功"); expect(host.textContent).not.toContain("不能据此自动认领结果");
    expect(host.textContent).not.toContain("原任务查询状态"); expect(host.textContent).not.toContain("提交 4K，返回 4k");
    expect(refreshReceipts).not.toHaveBeenCalled(); expect(api.chatGenerationResult).not.toHaveBeenCalled();
    expect(api.downloadChatGenerationResult).not.toHaveBeenCalled(); expect(preview).not.toHaveBeenCalled(); expect(card).toEqual(before);
  });
  it("continues showing the historical inspection fences when no independent reverification summary is supplied", async () => {
    const card = stopped(); card.jobs[0].inspection = { taskId: 2286845, status: "SUCCESS", receiptStillRejected: true,
      checkedAt: "earlier-inspection", optionMismatch: false, materialMismatch: false, mismatches: [] };
    await act(async () => root.render(createElement(AiChatGeneration, { conversationId: "chat", delivery: card, onPreview: vi.fn() })));
    expect(host.textContent).toContain("此查询不会将它改为成功"); expect(host.textContent).toContain("不能据此自动认领结果");
    expect(host.textContent).not.toContain("已完整独立核实原任务"); expect(host.textContent).toContain("需要核对原任务");
    expect(refreshReceipts).not.toHaveBeenCalled(); expect(api.chatGenerationResult).not.toHaveBeenCalled();
  });
  it("does not claim a preflight-blocked task is generating or charged, and never automatically resubmits", async () => {
    const card: AiChatGenerationDelivery = { ...delivery, mediaKind: "video", status: "attention", results: [],
      jobs: [{ id: "preflight-job", status: "needs-human", label: "", canRefresh: false,
        errorCode: "OFFICIAL_ROUTE_UNAVAILABLE", error: "官方素材详情契约缺少完整的响应素材身份字段" }] };
    await act(async () => root.render(createElement(AiChatGeneration, { conversationId: "chat", delivery: card, onPreview: vi.fn() })));
    expect(host.textContent).toContain("本次流程已停止，请查看下方原因");
    expect(host.textContent).toContain("原任务和回执保留，未自动重新提交");
    expect(host.textContent).toContain("OFFICIAL_ROUTE_UNAVAILABLE");
    expect(host.textContent).not.toContain("已有任务可能仍在生成");
    expect(host.textContent).not.toContain("重新扣费");
    expect(refreshReceipts).not.toHaveBeenCalled(); expect(api.chatGenerationResult).not.toHaveBeenCalled();
    expect([...host.querySelectorAll("button")].some(button => /提交|生成/.test(button.textContent ?? ""))).toBe(false);
  });
  it("does not double-query or attach a late inspection error to another chat", async () => {
    let reject!: (error: Error) => void; refreshReceipts.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
    await act(async () => root.render(createElement(AiChatGeneration, { conversationId: "old", delivery: stopped(), onPreview: vi.fn() })));
    const button = host.querySelector<HTMLButtonElement>("button")!;
    await act(async () => { button.click(); button.click(); }); expect(refreshReceipts).toHaveBeenCalledOnce(); expect(button.disabled).toBe(true);
    await act(async () => root.render(createElement(AiChatGeneration, { conversationId: "new", delivery: stopped(), onPreview: vi.fn() })));
    await act(async () => reject(Error("late-old-chat")));
    expect(host.textContent).not.toContain("late-old-chat"); expect(host.querySelector<HTMLButtonElement>("button")!.disabled).toBe(false);
  });
  it("drags only exact source IDs and offers an accessible add-reference alternative without downloading", async () => {
    const onReference = vi.fn(async () => true);
    await act(async () => root.render(createElement(AiChatGeneratedResult, { conversationId: "chat", selection, onReference })));
    const img = host.querySelector("img")!, data = { clearData: vi.fn(), setData: vi.fn(), effectAllowed: "" };
    const event = new Event("dragstart", { bubbles: true, cancelable: true }); Object.defineProperty(event, "dataTransfer", { value: data });
    act(() => img.dispatchEvent(event)); expect(img.draggable).toBe(true); expect(data.clearData).toHaveBeenCalledOnce();
    expect(data.setData).toHaveBeenCalledExactlyOnceWith(AI_CHAT_RESULT_MIME, JSON.stringify({ conversationId: "chat", submissionId: selection.submissionId, resultId: selection.resultId }));
    expect(data.effectAllowed).toBe("copy"); expect(onReference).not.toHaveBeenCalled();
    await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === "添加为参考图")!.click());
    expect(onReference).toHaveBeenCalledExactlyOnceWith({ conversationId: "chat", submissionId: selection.submissionId, resultId: selection.resultId });
    expect(host.textContent).toContain("已添加为参考图"); expect(api.downloadChatGenerationResult).not.toHaveBeenCalled();
  });
  it("does not drag a video, unknown original or a result while the composer is blocked", async () => {
    const onReference = vi.fn();
    await act(async () => root.render(createElement(AiChatGeneratedResult, { conversationId: "chat", selection, onReference, referenceDisabled: true })));
    expect(host.querySelector("img")!.draggable).toBe(false); expect([...host.querySelectorAll("button")].find(button => button.textContent === "添加为参考图")!.disabled).toBe(true);
    api.chatGenerationResult.mockResolvedValue({ id: "video", name: "v.mp4", mediaKind: "video", canDownload: true, previewUrl: "https://media.bluemediacdn.com/v.mp4" });
    await act(async () => root.render(createElement(AiChatGeneratedResult, { conversationId: "other", selection, onReference })));
    expect(host.querySelector("video")).not.toBeNull(); expect(host.textContent).not.toContain("添加为参考图"); expect(onReference).not.toHaveBeenCalled();
  });
  it("shows the actual result, opens a right-pane selection and downloads by IDs only", async () => {
    const preview = vi.fn(); await act(async () => root.render(createElement(AiChatGeneration, { conversationId: "chat", delivery, onPreview: preview })));
    expect(host.textContent).toContain("1 个结果已进入结果库"); expect(host.querySelector("img")?.src).toBe("https://media.bluemediacdn.com/image.png");
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="查看 春日.png"]')!.click()); expect(preview).toHaveBeenCalledExactlyOnceWith(selection);
    await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === "下载原件")!.click());
    expect(api.downloadChatGenerationResult).toHaveBeenCalledExactlyOnceWith("chat", "submission", "job:image"); expect(host.textContent).toContain("原件已保存");
  });
  it("does not upload, generate, poll or download merely by opening a result card", async () => {
    await act(async () => root.render(createElement(AiChatGeneratedResult, { conversationId: "chat", selection, expanded: true })));
    expect(api.chatGenerationResult).toHaveBeenCalledOnce(); expect(api.downloadChatGenerationResult).not.toHaveBeenCalled();
    await act(async () => root.render(createElement(AiChatGeneratedResult, { conversationId: "chat", selection: { ...selection }, expanded: true })));
    expect(api.chatGenerationResult).toHaveBeenCalledOnce();
  });
  it("does not enable download when there is no verified original", async () => {
    api.chatGenerationResult.mockResolvedValue({ id: "job:image", name: "春日.png", mediaKind: "image", previewUrl: null, canDownload: false });
    await act(async () => root.render(createElement(AiChatGeneratedResult, { conversationId: "chat", selection })));
    expect(host.querySelector("button")!.disabled).toBe(true); expect(host.textContent).toContain("预览尚未就绪");
  });
  it("keeps an in-flight native download single and distinguishes cancellation from success", async () => {
    let resolve!: (value: null) => void; api.downloadChatGenerationResult.mockImplementation(() => new Promise(done => { resolve = done; }));
    await act(async () => root.render(createElement(AiChatGeneratedResult, { conversationId: "chat", selection })));
    const button = host.querySelector<HTMLButtonElement>("button")!;
    await act(async () => { button.click(); button.click(); }); expect(api.downloadChatGenerationResult).toHaveBeenCalledOnce();
    await act(async () => resolve(null)); expect(host.textContent).not.toContain("原件已保存"); expect(button.disabled).toBe(false);
  });
  it("ignores late preview data from a different conversation", async () => {
    let resolve!: (value: unknown) => void; api.chatGenerationResult.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    await act(async () => root.render(createElement(AiChatGeneratedResult, { conversationId: "old-chat", selection })));
    await act(async () => root.render(createElement(AiChatGeneratedResult, { conversationId: "new-chat", selection: { ...selection, resultId: "job:new" } })));
    await act(async () => resolve({ id: "wrong", name: "旧图", mediaKind: "image", previewUrl: "https://media.bluemediacdn.com/wrong.png", canDownload: true }));
    expect(host.querySelector("img")?.src).not.toContain("wrong");
  });
  it("does not attach a late download receipt to another conversation or unlock its active download", async () => {
    const resolvers: Array<(value: unknown) => void> = [];
    api.downloadChatGenerationResult.mockImplementation(() => new Promise(done => resolvers.push(done)));
    await act(async () => root.render(createElement(AiChatGeneratedResult, { conversationId: "old", selection })));
    await act(async () => host.querySelector<HTMLButtonElement>("button")!.click());
    await act(async () => root.render(createElement(AiChatGeneratedResult, { conversationId: "new", selection })));
    await act(async () => host.querySelector<HTMLButtonElement>("button")!.click());
    expect(api.downloadChatGenerationResult).toHaveBeenCalledTimes(2);
    await act(async () => resolvers[0]({ path: "old.png" }));
    expect(host.textContent).not.toContain("原件已保存"); expect(host.querySelector<HTMLButtonElement>("button")!.disabled).toBe(true);
    await act(async () => resolvers[1](null)); expect(host.querySelector<HTMLButtonElement>("button")!.disabled).toBe(false);
  });
  it("reconciles host delivery revisions monotonically without replacing the active AI reply stage", () => {
    const current: AiMessage = { id: "card", conversationId: "chat", role: "assistant", text: "", status: "completed", createdAt: "", operation: "generation-delivery", generationDelivery: delivery };
    const newer: AiMessage = { ...current, generationDelivery: { ...delivery, revision: 3, results: [...delivery.results, { id: "job:second", name: "2.png", mediaKind: "image" }] } };
    expect(mergeAiMessages([current], [newer])[0].generationDelivery?.results).toHaveLength(2);
    expect(mergeAiMessages([newer], [current])[0]).toEqual(newer);
    const detail: any = { conversation: { id: "chat" }, messages: [current], activity: { stage: "正在回复", error: "" } };
    expect(applyAiConversationEvent(detail, { type: "message", message: newer }).activity?.stage).toBe("正在回复");
  });
});
