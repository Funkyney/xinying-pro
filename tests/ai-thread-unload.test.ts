import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { unloadAiThread } from "../src/main/ai/thread-unload";

describe("authoritative native thread unload before a Skill scope change", () => {
  afterEach(() => vi.useRealTimers());
  const fixture = () => {
    let acknowledge!: (value: any) => void, fail!: (error: Error) => void;
    const request = vi.fn(() => new Promise((resolve, reject) => { acknowledge = resolve; fail = reject; }));
    const rpc = Object.assign(new EventEmitter(), { request });
    const closed = (threadId = "same-thread") => rpc.emit("notification", { method: "thread/closed", params: { threadId } });
    const clean = () => { expect(rpc.listenerCount("notification")).toBe(0); expect(rpc.listenerCount("closed")).toBe(0); };
    return { rpc, acknowledge: (value: any) => acknowledge(value), fail: (error: Error) => fail(error), closed, clean };
  };
  it.each(["unsubscribed", "notSubscribed"])("does not treat %s acknowledgement or a different thread close as unload", async status => {
    const f = fixture(); let done = false;
    const wait = unloadAiThread(f.rpc, "same-thread").then(() => { done = true; });
    f.acknowledge({ status }); await Promise.resolve(); expect(done).toBe(false);
    f.closed("another-thread"); await Promise.resolve(); expect(done).toBe(false);
    f.closed(); await wait; expect(done).toBe(true); f.clean();
    expect(f.rpc.request).toHaveBeenCalledExactlyOnceWith("thread/unsubscribe", { threadId: "same-thread" }, 5000);
  });
  it("registers before sending, accepts an early close only after a successful acknowledgement", async () => {
    const f = fixture(); let done = false;
    f.rpc.request.mockImplementationOnce(() => { f.closed(); return new Promise(resolve => { f.acknowledge = resolve; }); });
    const wait = unloadAiThread(f.rpc, "same-thread").then(() => { done = true; });
    await Promise.resolve(); expect(done).toBe(false); f.acknowledge({ status: "unsubscribed" }); await wait; f.clean();
  });
  it("accepts authoritative notLoaded without requiring a future close notification", async () => {
    const f = fixture(), wait = unloadAiThread(f.rpc, "same-thread");
    f.acknowledge({ status: "notLoaded" }); await wait; f.clean();
  });
  it("does not resume on a status event alone, and bounds waiting for an actual close", async () => {
    vi.useFakeTimers(); const f = fixture(), wait = unloadAiThread(f.rpc, "same-thread", undefined, 200);
    const rejected = expect(wait).rejects.toThrow("未确认卸载");
    f.acknowledge({ status: "unsubscribed" });
    f.rpc.emit("notification", { method: "thread/status/changed", params: { threadId: "same-thread", status: { type: "notLoaded" } } });
    await vi.advanceTimersByTimeAsync(200); await rejected; f.clean();
  });
  it.each([{}, { status: "queued" }, null])("rejects an unknown acknowledgement without leaving listeners: %j", async result => {
    const f = fixture(), wait = unloadAiThread(f.rpc, "same-thread"), rejected = expect(wait).rejects.toThrow("未确认");
    f.acknowledge(result); await rejected; f.clean();
  });
  it("rejects an already-aborted switch without even sending unsubscribe", async () => {
    const f = fixture(), abort = new AbortController(); abort.abort();
    await expect(unloadAiThread(f.rpc, "same-thread", abort.signal)).rejects.toThrow("已停止");
    expect(f.rpc.request).not.toHaveBeenCalled(); f.clean();
  });
  it("cancels a pending switch and safely handles a late RPC rejection", async () => {
    const f = fixture(), abort = new AbortController(), wait = unloadAiThread(f.rpc, "same-thread", abort.signal);
    const rejected = expect(wait).rejects.toThrow("已停止"); abort.abort(); await rejected;
    f.fail(Error("late closed request")); await Promise.resolve(); f.closed(); f.clean();
  });
  it("fails closed when the engine closes during unsubscribe", async () => {
    const f = fixture(), wait = unloadAiThread(f.rpc, "same-thread"), rejected = expect(wait).rejects.toThrow("引擎已关闭");
    f.rpc.emit("closed"); await rejected; f.acknowledge({ status: "notLoaded" }); await Promise.resolve(); f.clean();
  });
  it("propagates an unsubscribe failure even when an early close was observed", async () => {
    const f = fixture(), wait = unloadAiThread(f.rpc, "same-thread"), rejected = expect(wait).rejects.toThrow("fixture rejected");
    f.closed(); f.fail(Error("fixture rejected")); await rejected; f.clean();
  });
  it("cleans listeners if the RPC adapter throws synchronously", async () => {
    const f = fixture(); f.rpc.request.mockImplementationOnce(() => { throw Error("sync rejected"); });
    await expect(unloadAiThread(f.rpc, "same-thread")).rejects.toThrow("sync rejected"); f.clean();
  });
});
