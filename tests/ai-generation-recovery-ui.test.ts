// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiGenerationSubmissionStatus } from "../src/renderer/AiGenerationSubmissionStatus";
import type { AiApi, AiGenerationSubmission } from "../src/shared/ai-contracts";
import type { XinyingApi } from "../src/shared/contracts";
import type { OfficialSubmissionCandidatePage } from "../src/shared/generation-reconciliation";

describe("explicit official receipt recovery controls", () => {
  let host: HTMLDivElement, root: Root, changed: ReturnType<typeof vi.fn>, api: Partial<AiApi>, value: AiGenerationSubmission, page: OfficialSubmissionCandidatePage;
  const button = (label: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent === label)!;
  const render = async () => { await act(async () => root.render(createElement(AiGenerationSubmissionStatus, { submission: value, onChanged: changed }))); };
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); host = document.createElement("div"); document.body.append(host); root = createRoot(host); changed = vi.fn();
    value = { id: "submission", conversationId: "conversation", planId: "plan", planRevision: 1, requestId: "same-request", target: { name: "original" } as any,
      count: 2, status: "attention", stage: "submitting", authorizationJobIds: [], generationJobIds: ["job"], jobs: [{ id: "job", status: "needs-human", platformTaskId: "official-pending:job", engine: "official-mcp", routeReason: null, error: "回执丢失", receiptConfirmed: false, canQueryOfficial: true }], backupId: "backup", authorizedAt: "", updatedAt: "", successBoundary: null, error: "需要核对原任务" };
    page = { jobId: "job", checkedAt: "now", nextCursor: 71, message: "没有记录不等于未提交，不重提", candidates: [
      { selectionId: "matching-choice", eventId: 71, taskId: 81, status: "PROCESSING", prompt: "原始完整提示词", modelVariant: "fixture-model", createdAt: null, matchesIntent: true, reason: "全部参数和顺序匹配，仍需确认" },
      { selectionId: "mismatch-choice", eventId: 70, taskId: 80, status: "PROCESSING", prompt: "类似但不同", modelVariant: "fixture-model", createdAt: null, matchesIntent: false, reason: "素材顺序不同" },
    ] };
    api = { generationReceiptCandidates: vi.fn(async () => page), reconcileGenerationReceipt: vi.fn(async () => ({ ...value, jobs: [], status: "submitted", successBoundary: "heart-generating" })),
      continueGenerationSubmission: vi.fn(async () => ({ ...value, status: "running", continuationCount: 0 })), generationSubmission: vi.fn(async () => value) };
    window.xinying = { ai: api } as XinyingApi;
  });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
  it("labels a blocked portrait review accurately without automatically retrying or submitting", async () => {
    value = { ...value, stage: "authorizing", authorizationJobIds: ["original-review"], generationJobIds: [], jobs: [],
      error: "这份素材的上次人像注册尚无可核验的正式审核回执（授权任务 original-review）；原记录保留，未重复注册或提交生成" };
    await render();
    expect(host.querySelector('[role="status"] strong')?.textContent).toBe("素材授权待核实");
    expect(host.textContent).toContain("original-review");
    expect(host.textContent).not.toContain("已提交心影");
    expect(api.generationSubmission).not.toHaveBeenCalled();
    expect(api.generationReceiptCandidates).not.toHaveBeenCalled();
    expect(api.continueGenerationSubmission).not.toHaveBeenCalled();
  });
  it("shows the executor's actual upload and review step rather than only submitting", async () => {
    value.status = "running";
    value.jobs[0] = { ...value.jobs[0], status: "submitting", progressLabel: "心影参考素材 1/2：正在上传/解析" };
    await render();
    expect(host.querySelector('[aria-label="第 1 条执行步骤"]')?.textContent).toBe("心影参考素材 1/2：正在上传/解析");
    value = { ...value, jobs: [{ ...value.jobs[0], progressLabel: "素材已就绪，正在等待官网自动图片审核和正式任务回执" }] };
    await render();
    expect(host.querySelector('[aria-label="第 1 条执行步骤"]')?.textContent).toContain("等待官网自动图片审核");
    expect(api.generationSubmission).not.toHaveBeenCalled(); expect(api.generationReceiptCandidates).not.toHaveBeenCalled();
    expect(api.continueGenerationSubmission).not.toHaveBeenCalled();
  });
  it("updates local waiting time only while executing, without calling a model or querying the platform", async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-01T04:00:00Z"));
    value = { ...value, status: "running", authorizedAt: "2026-12-01T03:58:59Z" };
    await render();
    expect(host.querySelector('[role="timer"]')?.textContent).toContain("自确认起已等待 1分1秒");
    expect(host.querySelector('[role="timer"]')?.getAttribute("aria-live")).toBe("off");
    await act(async () => vi.advanceTimersByTime(1000));
    expect(host.querySelector('[role="timer"]')?.textContent).toContain("1分2秒");
    expect(api.generationSubmission).not.toHaveBeenCalled(); expect(api.generationReceiptCandidates).not.toHaveBeenCalled();
    value = { ...value, status: "submitted", successBoundary: "heart-generating", stage: "finished" };
    await render(); expect(host.querySelector('[role="timer"]')).toBeNull();
    await act(async () => vi.advanceTimersByTime(5000));
    expect(api.generationSubmission).not.toHaveBeenCalled(); expect(api.continueGenerationSubmission).not.toHaveBeenCalled();
  });
  it.each(["", "not-a-date", "2026-12-02T00:00:00Z"])("does not invent waiting time for an unavailable or future authorization timestamp %s", async authorizedAt => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-01T04:00:00Z"));
    value = { ...value, status: "running", authorizedAt };
    await render(); expect(host.querySelector('[role="timer"]')).toBeNull();
    expect(host.textContent).not.toMatch(/NaN|Infinity|已等待 -/);
  });
  it("never queries on mount, requires an explicit lookup, and never automatically associates a matching candidate", async () => {
    await render(); expect(api.generationReceiptCandidates).not.toHaveBeenCalled(); expect(host.textContent).toContain("0 / 2 条已确认");
    await act(async () => button("查询官网原会话（不重提）").click());
    expect(api.generationReceiptCandidates).toHaveBeenCalledWith("conversation", "submission", "job", undefined);
    expect(host.textContent).toContain("原始完整提示词"); expect(host.textContent).toContain("素材顺序不同"); expect(api.reconcileGenerationReceipt).not.toHaveBeenCalled();
    const choices = [...host.querySelectorAll<HTMLButtonElement>("button")].filter(item => item.textContent === "关联此回执");
    expect(choices.map(item => item.disabled)).toEqual([false, true]);
    await act(async () => choices[0].click());
    expect(api.reconcileGenerationReceipt).toHaveBeenCalledWith("conversation", "submission", "job", "matching-choice"); expect(changed).toHaveBeenCalledWith(expect.objectContaining({ status: "submitted" }));
    expect(api.continueGenerationSubmission).not.toHaveBeenCalled();
  });
  it("shows the original submission target without adopting a later plan or toolbar destination", async () => {
    value.target = { localProjectId: "old-local", name: "原批次本地草稿", workspaceId: "old-space", catalogProjectId: "old-catalog",
      remoteProjectId: "old-official-project", sessionId: "old-official-session", platformUrl: "https://blueaivideo.com/avpAgent?projectId=old-official-project&sessionId=old-official-session" };
    const before = structuredClone(value); await render();
    expect([...host.querySelectorAll('[aria-label="生成目标绑定标识"] dd')].map(item => item.textContent)).toEqual(["原批次本地草稿", "old-official-project", "old-official-session"]);
    expect(value).toEqual(before); expect(api.generationReceiptCandidates).not.toHaveBeenCalled(); expect(api.reconcileGenerationReceipt).not.toHaveBeenCalled();
  });
  it("shows empty results as unknown and paginates only after another explicit click", async () => {
    await render(); await act(async () => button("查询官网原会话（不重提）").click());
    vi.mocked(api.generationReceiptCandidates!).mockResolvedValue({ ...page, candidates: [], nextCursor: null });
    await act(async () => button("查看较早记录").click());
    expect(api.generationReceiptCandidates).toHaveBeenLastCalledWith("conversation", "submission", "job", 71);
    expect(host.textContent).toContain("仍保留未知状态"); expect(api.reconcileGenerationReceipt).not.toHaveBeenCalled(); expect(api.continueGenerationSubmission).not.toHaveBeenCalled();
  });
  it("preserves unknown state and useful feedback if native association confirmation is cancelled", async () => {
    api.reconcileGenerationReceipt = vi.fn().mockRejectedValue(new Error("已取消关联，不重提"));
    await render(); await act(async () => button("查询官网原会话（不重提）").click()); await act(async () => button("关联此回执").click());
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("已取消关联"); expect(changed).not.toHaveBeenCalled(); expect(host.textContent).toContain("0 / 2 条已确认");
  });
  it("does not continue after reconciliation; only explicit continuation can request native fee confirmation", async () => {
    value.jobs[0] = { ...value.jobs[0], canQueryOfficial: false, receiptConfirmed: true, status: "running", platformTaskId: "official:81" }; value.continuationCount = 1;
    await render(); expect(host.textContent).toContain("1 / 2 条已确认"); expect(api.continueGenerationSubmission).not.toHaveBeenCalled();
    await act(async () => button("继续剩余 1 条（可能扣费）").click());
    expect(api.continueGenerationSubmission).toHaveBeenCalledWith("conversation", "submission", true); expect(changed).toHaveBeenCalledWith(expect.objectContaining({ status: "running" }));
  });
  it("does not offer recovery while the original executor is still active", async () => {
    value.status = "running"; value.continuationCount = 1; await render();
    expect(button("查询官网原会话（不重提）")).toBeUndefined(); expect(button("继续剩余 1 条（可能扣费）")).toBeUndefined();
    expect(api.generationReceiptCandidates).not.toHaveBeenCalled();
  });
  it("syncs only this batch's confirmed running receipts after a click, with no upload/submit/download", async () => {
    value.jobs = [
      { ...value.jobs[0], id: "accepted", status: "running", platformTaskId: "chat:p:s:0", receiptConfirmed: true, canQueryOfficial: false },
      { ...value.jobs[0], id: "unknown", status: "running", platformTaskId: "pending-chat:p:s:1", receiptConfirmed: false },
      { ...value.jobs[0], id: "done", status: "completed", platformTaskId: "official:82", receiptConfirmed: true },
    ];
    let finish!: () => void;
    const refreshReceipts = vi.fn(() => new Promise<any>(resolve => { finish = () => resolve([]); }));
    window.xinying.jobs = { refreshReceipts } as any;
    await render(); expect(refreshReceipts).not.toHaveBeenCalled();
    act(() => { button("同步本批结果（只读）").click(); button("同步本批结果（只读）").click(); });
    expect(refreshReceipts).toHaveBeenCalledOnce(); expect(refreshReceipts).toHaveBeenCalledWith(["accepted"]);
    await act(async () => finish()); expect(api.generationSubmission).toHaveBeenCalledWith("conversation");
    expect(api.continueGenerationSubmission).not.toHaveBeenCalled(); expect(api.generationReceiptCandidates).not.toHaveBeenCalled();
  });
  it("keeps partial updates and an honest error when some results cannot be uniquely verified", async () => {
    value.jobs = [{ ...value.jobs[0], status: "running", platformTaskId: "chat:p:s:0", receiptConfirmed: true, canQueryOfficial: false }];
    window.xinying.jobs = { refreshReceipts: vi.fn().mockRejectedValue(Error("尚无唯一结果，未重提")) } as any;
    await render(); await act(async () => button("同步本批结果（只读）").click());
    expect(changed).toHaveBeenCalledWith(value); expect(host.querySelector('[role="alert"]')?.textContent).toContain("尚无唯一结果");
  });
  it("does not deliver late result sync to another conversation after unmount", async () => {
    value.jobs = [{ ...value.jobs[0], status: "running", platformTaskId: "chat:p:s:0", receiptConfirmed: true, canQueryOfficial: false }];
    let finish!: () => void;
    window.xinying.jobs = { refreshReceipts: vi.fn(() => new Promise<any>(resolve => { finish = () => resolve([]); })) } as any;
    await render(); act(() => button("同步本批结果（只读）").click());
    await act(async () => root.unmount()); root = createRoot(host);
    await act(async () => finish()); expect(changed).not.toHaveBeenCalled(); expect(api.generationSubmission).not.toHaveBeenCalled();
  });
  it("does not deliver a late association to a different conversation after unmount", async () => {
    let release!: (value: AiGenerationSubmission) => void; api.reconcileGenerationReceipt = vi.fn(() => new Promise(resolve => { release = resolve; }));
    await render(); await act(async () => button("查询官网原会话（不重提）").click()); act(() => button("关联此回执").click());
    await act(async () => root.unmount()); root = createRoot(host);
    await act(async () => release({ ...value, status: "submitted" })); expect(changed).not.toHaveBeenCalled();
  });
});
