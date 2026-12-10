// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ManualGenerationSubmission } from "../src/renderer/components/ManualGenerationSubmission";
import { readManualIntent, persistManualIntent, type ManualSubmissionIntent } from "../src/renderer/manual-submission-intent";
import type { ManualSubmissionPreview, ManualSubmissionState } from "../src/shared/contracts";

const projectId = "11111111-1111-4111-8111-111111111111", digest = "a".repeat(64);
const preview = { snapshotDigest: digest, ready: true, warnings: [], orderedLabels: ["@图1 · 人像", "@图2 · 场景"], references: [], selectedPortraits: [], project: { id: projectId } } as unknown as ManualSubmissionPreview;
const batch = { batchId: "22222222-2222-4222-8222-222222222222", count: 2, jobs: [], deduplicated: true };
describe("manual submit UI keeps one durable request across IPC loss/restart", () => {
  let host: HTMLDivElement, root: Root;
  let status: ManualSubmissionState, onClose: ReturnType<typeof vi.fn>, onCount: ReturnType<typeof vi.fn>;
  let submit: ReturnType<typeof vi.fn>, read: ReturnType<typeof vi.fn>, abandon: ReturnType<typeof vi.fn>, beforeSubmit: ReturnType<typeof vi.fn>;
  const run = async (action: () => Promise<unknown>) => { try { await action(); } catch { /* Same error boundary as App.run. */ } };
  const render = async (value: ManualSubmissionPreview | null = preview, blockingIssues: string[] = [], autoSubmit = false) => act(async () => root.render(createElement(ManualGenerationSubmission,
    { projectId, preview: value, count: 2, onCount, onClose, beforeSubmit, run, onDetails: vi.fn(), blockingIssues, autoSubmit })));
  const button = (name: string) => [...host.querySelectorAll("button")].find(element => element.textContent?.trim() === name)!;
  const click = async (name: string) => act(async () => button(name).click());
  const remount = async (value: ManualSubmissionPreview | null = preview) => {
    act(() => root.unmount()); root = createRoot(host); await render(value);
  };
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); localStorage.clear(); status = { state: "not-found" };
    host = document.createElement("div"); document.body.append(host); root = createRoot(host);
    onClose = vi.fn(); onCount = vi.fn(); beforeSubmit = vi.fn(async () => {});
    read = vi.fn(async () => status);
    submit = vi.fn(async () => { expect(readManualIntent(projectId)?.count).toBe(2); status = { state: "queued", batch }; return batch; });
    abandon = vi.fn(async () => { status = { state: "abandoned" }; return status; });
    Object.defineProperty(window, "xinying", { configurable: true, value: { jobs: { submit, submission: read, abandonSubmission: abandon } } });
  });
  afterEach(() => { act(() => root.unmount()); host.remove(); localStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
  it("blocks incompatible image parameters before saving a request or invoking submit", async () => {
    await render(preview, ["最多 16 张参考图，已选 17 张；请移除超出部分"]);
    expect(host.textContent).toContain("已选 17 张"); expect(button("确认提交 2 条").disabled).toBe(true);
    await click("确认提交 2 条");
    expect(beforeSubmit).not.toHaveBeenCalled(); expect(submit).not.toHaveBeenCalled(); expect(readManualIntent(projectId)).toBeNull();
    await render(); expect(button("确认提交 2 条").disabled).toBe(false);
  });
  it("submits a fresh human-requested preview directly without a popup or second click", async () => {
    await render(null, [], true); expect(submit).not.toHaveBeenCalled();
    await render(preview, [], true);
    expect(submit).toHaveBeenCalledOnce(); expect(beforeSubmit).toHaveBeenCalledOnce(); expect(onClose).toHaveBeenCalledOnce();
    expect(host.querySelector('.modal-backdrop')).toBeNull(); expect(host.querySelector('[role="dialog"]')).toBeNull();
  });
  it("does not auto-replay a restored preview or retry an unresolved submission on rerender", async () => {
    await render(preview, [], true); expect(submit).not.toHaveBeenCalled();
    await render(null, [], true); submit.mockRejectedValueOnce(Error("response unknown"));
    await render(preview, [], true); await render(preview, [], true);
    expect(submit).toHaveBeenCalledOnce(); expect(readManualIntent(projectId)).not.toBeNull();
  });
  it("does not create another request for repeated fresh previews while the first direct submission is preparing", async () => {
    let release!: () => void; beforeSubmit.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; }));
    await render(null, [], true); await render(preview, [], true); await render({ ...preview }, [], true);
    expect(beforeSubmit).toHaveBeenCalledOnce(); expect(submit).not.toHaveBeenCalled();
    await act(async () => release());
    expect(submit).toHaveBeenCalledOnce(); expect(onClose).toHaveBeenCalledOnce();
  });
  it("rejects an invalid fresh preview inline without dispatching or showing a modal", async () => {
    await render(null, [], true); await render({ ...preview, ready: false, warnings: ["模型参数无效"] }, [], true);
    expect(submit).not.toHaveBeenCalled(); expect(host.textContent).toContain("模型参数无效"); expect(host.querySelector('.modal-backdrop')).toBeNull();
  });
  it("persists the request before IPC, gates rapid clicks synchronously, then acknowledges only a known receipt", async () => {
    let release!: () => void; beforeSubmit.mockImplementation(() => new Promise<void>(resolve => { release = resolve; }));
    await render();
    act(() => { button("确认提交 2 条").click(); button("确认提交 2 条")?.click(); });
    expect(beforeSubmit).toHaveBeenCalledOnce(); expect(submit).not.toHaveBeenCalled();
    await act(async () => release());
    expect(submit).toHaveBeenCalledOnce(); expect(submit.mock.calls[0]).toEqual([projectId, 2, { requestId: expect.any(String), snapshotDigest: digest }]);
    expect(read).toHaveBeenCalledOnce(); expect(readManualIntent(projectId)).toBeNull(); expect(onClose).toHaveBeenCalledOnce();
  });
  it("retains the same key after a lost response and manual retry never changes count or request identity", async () => {
    submit.mockImplementationOnce(async () => { status = { state: "queued", batch }; throw Error("IPC response lost after queue commit"); });
    await render(); await click("确认提交 2 条");
    const saved = readManualIntent(projectId)!; expect(saved).not.toBeNull();
    expect(host.textContent).toContain("IPC response lost"); expect(onClose).not.toHaveBeenCalled();
    expect(host.querySelector("input")!.disabled).toBe(true);
    await click("继续原批次提交");
    expect(submit).toHaveBeenCalledTimes(2); expect(submit.mock.calls[1]).toEqual(submit.mock.calls[0]);
    expect(saved.request.requestId).toBe(submit.mock.calls[0][2].requestId); expect(readManualIntent(projectId)).toBeNull();
  });
  it("after remount recovers a committed receipt read-only, without any automatic replay", async () => {
    submit.mockImplementationOnce(async () => { status = { state: "queued", batch }; throw Error("response lost"); });
    await render(); await click("确认提交 2 条"); const saved = readManualIntent(projectId)!;
    await remount();
    expect(submit).toHaveBeenCalledOnce(); expect(read).toHaveBeenLastCalledWith(projectId, 2, saved.request);
    expect(host.textContent).toContain("上一批已入队，未重复提交");
    await click("确认原批次已入队");
    expect(submit).toHaveBeenCalledOnce(); expect(readManualIntent(projectId)).toBeNull(); expect(onClose).toHaveBeenCalledOnce();
  });
  it("shows unresolved recovery even without an open preview; returning to editing never discards the intent", async () => {
    submit.mockRejectedValueOnce(Error("IPC transport interrupted"));
    await render(); await click("确认提交 2 条"); const saved = readManualIntent(projectId)!;
    await click("返回检查"); expect(readManualIntent(projectId)).toEqual(saved);
    await remount(null); expect(host.textContent).toContain("有一批提交尚待核对"); expect(submit).toHaveBeenCalledOnce();
  });
  it("does not apply a new preview to an old unresolved key; explicit abandonment tombstones it first", async () => {
    submit.mockRejectedValueOnce(Error("request did not reach main"));
    await render(); await click("确认提交 2 条"); const saved = readManualIntent(projectId)!;
    await remount({ ...preview, snapshotDigest: "b".repeat(64) });
    expect(button("继续原批次提交").disabled).toBe(true); expect(host.textContent).toContain("当前方案与待核对批次不同");
    await click("取消此次未入队请求");
    expect(abandon).toHaveBeenCalledExactlyOnceWith(projectId, 2, saved.request); expect(submit).toHaveBeenCalledOnce();
    expect(readManualIntent(projectId)).toBeNull(); expect(onClose).toHaveBeenCalledOnce();
  });
  it("if queueing won the abandon race, preserves the receipt and never clears/cancels it as unqueued", async () => {
    const saved: ManualSubmissionIntent = { version: 1, projectId, count: 2, request: { requestId: crypto.randomUUID(), snapshotDigest: digest } };
    persistManualIntent(saved); await remount();
    abandon.mockResolvedValueOnce({ state: "queued", batch });
    await click("取消此次未入队请求");
    expect(readManualIntent(projectId)).toEqual(saved); expect(submit).not.toHaveBeenCalled(); expect(onClose).not.toHaveBeenCalled();
    expect(host.textContent).toContain("上一批已入队，未重复提交");
    await click("确认原批次已入队"); expect(readManualIntent(projectId)).toBeNull();
  });
  it("a write-ahead storage failure stops before any submit IPC", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw Error("quota"); });
    await render(); await click("确认提交 2 条");
    expect(submit).not.toHaveBeenCalled(); expect(host.textContent).toContain("恢复记录无法安全读写"); expect(onClose).not.toHaveBeenCalled();
  });
  it("failure clearing a committed intent does not send another submission", async () => {
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => { throw Error("blocked"); });
    await render(); await click("确认提交 2 条");
    expect(submit).toHaveBeenCalledOnce(); expect(readManualIntent(projectId)).not.toBeNull();
    await click("确认原批次已入队"); expect(submit).toHaveBeenCalledOnce(); expect(onClose).not.toHaveBeenCalled();
  });
  it("malformed persisted recovery is not silently replaced with a new paid intent", async () => {
    localStorage.setItem(`xinying:manual-submission:v1:${projectId}`, "broken"); await remount();
    expect(button("确认提交 2 条").disabled).toBe(true); expect(submit).not.toHaveBeenCalled(); expect(read).not.toHaveBeenCalled();
    expect(localStorage.getItem(`xinying:manual-submission:v1:${projectId}`)).toBe("broken");
  });
  it("before-submit save failure never creates a request or reaches submit IPC", async () => {
    beforeSubmit.mockRejectedValueOnce(Error("draft save failed")); await render(); await click("确认提交 2 条");
    expect(submit).not.toHaveBeenCalled(); expect(readManualIntent(projectId)).toBeNull(); expect(host.textContent).toContain("draft save failed");
  });
});
