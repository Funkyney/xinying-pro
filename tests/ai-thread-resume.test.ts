import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resumeAiThread } from "../src/main/ai/thread-resume";

describe("native thread closing handshake, without model or tool replay", () => {
  afterEach(() => vi.useRealTimers());
  const params = { threadId: "original-thread", model: "fixture-model", excludeTurns: true };
  const closing = Error(`thread ${params.threadId} is closing; retry thread/resume after the thread is closed`);
  const fixture = () => Object.assign(new EventEmitter(), { request: vi.fn() });
  it("returns the original resume receipt unchanged without extra requests", async () => {
    const rpc = fixture(), receipt = { thread: { id: params.threadId } }; rpc.request.mockResolvedValue(receipt);
    expect(await resumeAiThread(rpc, params)).toBe(receipt);
    expect(rpc.request).toHaveBeenCalledExactlyOnceWith("thread/resume", params);
  });
  it("waits only after the same thread's explicit closing rejection and preserves all parameters", async () => {
    vi.useFakeTimers(); const rpc = fixture(), receipt = { thread: { id: params.threadId } };
    rpc.request.mockRejectedValueOnce(closing).mockResolvedValue(receipt);
    const resumed = resumeAiThread(rpc, params); await vi.advanceTimersByTimeAsync(99);
    expect(rpc.request).toHaveBeenCalledTimes(1); await vi.advanceTimersByTimeAsync(1);
    expect(await resumed).toBe(receipt); expect(rpc.request.mock.calls).toEqual([["thread/resume", params], ["thread/resume", params]]);
    expect(rpc.listenerCount("closed")).toBe(0);
  });
  it.each([Error("AI 引擎请求超时（thread/resume），未自动重试"), Error("unknown rejection"),
    Error("thread other-thread is closing; retry thread/resume after the thread is closed")])("never retries a timeout, unknown rejection or different thread: %s", async error => {
    const rpc = fixture(); rpc.request.mockRejectedValue(error);
    await expect(resumeAiThread(rpc, params)).rejects.toBe(error); expect(rpc.request).toHaveBeenCalledTimes(1);
  });
  it("bounds repeated explicit closing rejections without starting a turn or switching threads", async () => {
    vi.useFakeTimers(); const rpc = fixture(); rpc.request.mockRejectedValue(closing);
    const resumed = resumeAiThread(rpc, params, undefined, 200), rejected = expect(resumed).rejects.toThrow("仍在关闭");
    await vi.advanceTimersByTimeAsync(200); await rejected;
    expect(rpc.request.mock.calls).toEqual(Array.from({ length: 3 }, () => ["thread/resume", params])); expect(rpc.listenerCount("closed")).toBe(0);
  });
  it.each(["abort", "close"])('stops during the wait on %s and removes listeners', async mode => {
    vi.useFakeTimers(); const rpc = fixture(), abort = new AbortController(); rpc.request.mockRejectedValue(closing);
    const resumed = resumeAiThread(rpc, params, abort.signal), rejected = expect(resumed).rejects.toThrow(mode === "abort" ? "已停止" : "已关闭");
    await vi.advanceTimersByTimeAsync(0); if (mode === "abort") abort.abort(); else rpc.emit("closed");
    await rejected; await vi.advanceTimersByTimeAsync(5000); expect(rpc.request).toHaveBeenCalledTimes(1); expect(rpc.listenerCount("closed")).toBe(0);
  });
  it("does not send even a local handshake when already cancelled", async () => {
    const rpc = fixture(), abort = new AbortController(); abort.abort();
    await expect(resumeAiThread(rpc, params, abort.signal)).rejects.toThrow("已停止"); expect(rpc.request).not.toHaveBeenCalled();
  });
});
