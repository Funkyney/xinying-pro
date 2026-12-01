import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocked = vi.hoisted(() => ({ workers: [] as any[] }));
vi.mock("node:worker_threads", async () => {
  const { EventEmitter } = await import("node:events");
  return { Worker: class extends EventEmitter { constructor(readonly entry: string, readonly options: any) { super(); mocked.workers.push(this); } } };
});
import { runManagedBackupWorker } from "../src/main/managed-backup-runner";
const target = path.resolve("synthetic-backup"), source = path.resolve("synthetic-data");
const result = () => ({ directory: target, token: "a".repeat(64), activation: "review-required-no-replay" });
beforeEach(() => { mocked.workers.length = 0; });

describe("owned backup worker lifetime", () => {
  it("does not start a worker without a valid live idle lease", async () => {
    await expect(runManagedBackupWorker(source, target, { signal: new AbortController().signal, assertIdle: () => { throw Error("not drained"); } })).rejects.toThrow("not drained");
    expect(mocked.workers).toHaveLength(0);
  });
  it("requires both a valid success receipt and actual exit0 before releasing", async () => {
    let settled = false; const progress = vi.fn();
    const pending = runManagedBackupWorker(source, target, { signal: new AbortController().signal, assertIdle() {}, progress }).then(value => { settled = true; return value; });
    const worker = mocked.workers[0]; worker.emit("message", { kind: "progress", state: { phase: "copy", files: 1, bytes: 3 } });
    worker.emit("message", { kind: "completed", summary: result() }); await Promise.resolve(); expect(settled).toBe(false);
    worker.emit("exit", 0); expect(await pending).toEqual(result()); expect(progress).toHaveBeenCalledOnce();
    expect(Atomics.load(new Int32Array(worker.options.workerData.lease), 0)).toBe(0);
  });
  it("does not treat worker errors as proof that owned handles have already exited", async () => {
    let settled = false; const pending = runManagedBackupWorker(source, target, { signal: new AbortController().signal, assertIdle() {} }).catch(error => { settled = true; throw error; });
    const rejected = expect(pending).rejects.toThrow("worker unavailable"), worker = mocked.workers[0]; worker.emit("error", Error("worker unavailable"));
    await Promise.resolve(); expect(settled).toBe(false); worker.emit("exit", 1); await rejected;
  });
  it("revokes the shared lease on cancellation but waits for actual thread exit", async () => {
    const controller = new AbortController(); let settled = false;
    const pending = runManagedBackupWorker(source, target, { signal: controller.signal, assertIdle() {} }).catch(error => { settled = true; throw error; });
    const rejected = expect(pending).rejects.toThrow(), worker = mocked.workers[0]; controller.abort();
    expect(Atomics.load(new Int32Array(worker.options.workerData.lease), 0)).toBe(0); await Promise.resolve(); expect(settled).toBe(false);
    worker.emit("message", { kind: "completed", summary: result() }); worker.emit("exit", 0); await rejected;
  });
  it.each([0, 1])("rejects missing or failed success evidence on exit %i", async code => {
    const pending = runManagedBackupWorker(source, target, { signal: new AbortController().signal, assertIdle() {} });
    if (code) mocked.workers[0].emit("message", { kind: "completed", summary: result() });
    mocked.workers[0].emit("exit", code); await expect(pending).rejects.toThrow(/完整成功回执/);
  });
  it("rejects a mismatched target or an idle lease that is no longer valid", async () => {
    const idle = vi.fn(); const pending = runManagedBackupWorker(source, target, { signal: new AbortController().signal, assertIdle: idle });
    const worker = mocked.workers[0]; worker.emit("message", { kind: "completed", summary: { ...result(), directory: source } }); worker.emit("exit", 0);
    await expect(pending).rejects.toThrow(/回执异常/);
    const next = runManagedBackupWorker(source, target, { signal: new AbortController().signal, assertIdle: idle });
    idle.mockImplementation(() => { throw Error("lease revoked"); }); mocked.workers[1].emit("exit", 0); await expect(next).rejects.toThrow("lease revoked");
  });
});
