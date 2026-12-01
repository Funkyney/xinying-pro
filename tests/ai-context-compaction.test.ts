import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { compactAiThread } from "../src/main/ai/context-compaction";

const deferred = <T,>() => {
  let resolve!: (value: T) => void, reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
class Rpc extends EventEmitter { request = vi.fn(async (_method: string, _params: unknown): Promise<unknown> => ({})); }
const event = (rpc: Rpc, method: string, extra: object = {}, threadId = "original") => rpc.emit("notification", { method, params: { threadId, ...extra } });
const item = (rpc: Rpc, method = "item/completed", turnId = "compact-turn", id = "compact-item") => event(rpc, method, { turnId, item: { type: "contextCompaction", id } });
const complete = (rpc: Rpc, status = "completed", id = "compact-turn") => event(rpc, "turn/completed", { turn: { id, status } });
const cleanup = (rpc: Rpc) => { expect(rpc.listenerCount("notification")).toBe(0); expect(rpc.listenerCount("closed")).toBe(0); };

describe("native explicit context compaction receipt", () => {
  it.each(["ack-first", "events-first"])("requires acknowledgement, item AND matching turn: %s", async order => {
    const rpc = new Rpc(), ack = deferred<unknown>(), progress = vi.fn(); rpc.request.mockReturnValue(ack.promise);
    const result = compactAiThread(rpc as any, "original", new AbortController().signal, progress); let settled = false;
    void result.then(() => { settled = true; });
    expect(rpc.request).toHaveBeenCalledExactlyOnceWith("thread/compact/start", { threadId: "original" });
    if (order === "ack-first") { ack.resolve({}); await Promise.resolve(); expect(settled).toBe(false); }
    event(rpc, "turn/started", { turn: { id: "compact-turn" } }); item(rpc, "item/started"); item(rpc);
    await Promise.resolve(); expect(settled).toBe(false); complete(rpc);
    if (order === "events-first") { await Promise.resolve(); expect(settled).toBe(false); ack.resolve({}); }
    await expect(result).resolves.toBeUndefined(); expect(progress.mock.calls).toEqual([["started"], ["compacted"]]); cleanup(rpc);
  });
  it("ignores foreign threads, ordinary output and the deprecated notification", async () => {
    const rpc = new Rpc(), abort = new AbortController(); const result = compactAiThread(rpc as any, "original", abort.signal);
    event(rpc, "turn/completed", { turn: { id: "other", status: "failed" } }, "other-thread");
    event(rpc, "item/completed", { turnId: "compact-turn", item: { id: "message", type: "agentMessage" } });
    event(rpc, "thread/compacted"); let done = false; void result.then(() => { done = true; });
    await Promise.resolve(); expect(done).toBe(false); item(rpc); complete(rpc); await result; cleanup(rpc);
  });
  it.each(["failed", "interrupted", "inProgress", undefined])("does not call an unfinished turn %s successful", async status => {
    const rpc = new Rpc(); const result = compactAiThread(rpc as any, "original", new AbortController().signal);
    item(rpc); event(rpc, "turn/completed", { turn: { id: "compact-turn", status } }); await expect(result).rejects.toThrow("未完成"); cleanup(rpc);
  });
  it.each([null, false, [], "ok"])("rejects malformed acknowledgement %j without a fallback turn", async ack => {
    const rpc = new Rpc(); rpc.request.mockResolvedValue(ack); const result = compactAiThread(rpc as any, "original", new AbortController().signal);
    item(rpc); complete(rpc); await expect(result).rejects.toThrow("接受回执"); expect(rpc.request).toHaveBeenCalledTimes(1); cleanup(rpc);
  });
  it.each(["turn", "item", "missing-turn", "missing-item", "closed", "reroute"])("fails closed on %s ambiguity", async fault => {
    const rpc = new Rpc(); const result = compactAiThread(rpc as any, "original", new AbortController().signal);
    item(rpc, "item/started");
    if (fault === "turn") complete(rpc, "completed", "different-turn");
    if (fault === "item") item(rpc, "item/completed", "compact-turn", "another-item");
    if (fault === "missing-turn") event(rpc, "item/completed", { item: { type: "contextCompaction", id: "compact-item" } });
    if (fault === "missing-item") event(rpc, "item/completed", { turnId: "compact-turn", item: { type: "contextCompaction" } });
    if (fault === "closed") event(rpc, "thread/closed");
    if (fault === "reroute") event(rpc, "model/rerouted");
    await expect(result).rejects.toThrow(); cleanup(rpc); expect(rpc.request).toHaveBeenCalledTimes(1);
  });
  it("does not wait for a lost acknowledgement after cancellation", async () => {
    const rpc = new Rpc(), ack = deferred<unknown>(), abort = new AbortController(); rpc.request.mockReturnValue(ack.promise);
    const result = compactAiThread(rpc as any, "original", abort.signal); abort.abort();
    await expect(result).rejects.toThrow("停止"); cleanup(rpc); ack.reject(Error("late transport failure")); await Promise.resolve();
  });
  it("cleans up when the transport closes or rejects", async () => {
    const rpc = new Rpc(); const result = compactAiThread(rpc as any, "original", new AbortController().signal);
    rpc.emit("closed"); await expect(result).rejects.toThrow("中断"); cleanup(rpc);
    rpc.request.mockRejectedValue(Error("provider unavailable")); await expect(compactAiThread(rpc as any, "original", new AbortController().signal)).rejects.toThrow("unavailable"); cleanup(rpc);
  });
  it("never dispatches a pre-aborted operation", async () => {
    const rpc = new Rpc(), abort = new AbortController(); abort.abort(); await expect(compactAiThread(rpc as any, "original", abort.signal)).rejects.toThrow("停止");
    expect(rpc.request).not.toHaveBeenCalled(); cleanup(rpc);
  });
});
