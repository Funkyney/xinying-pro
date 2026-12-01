import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MANAGED_BACKUP_COVERAGE } from "../src/shared/managed-backup";
const mocked = vi.hoisted(() => ({ workers: [] as any[] }));
vi.mock("node:worker_threads", async () => {
  const { EventEmitter } = await import("node:events");
  return { Worker: class extends EventEmitter { constructor(readonly entry: string, readonly options: any) { super(); mocked.workers.push(this); } } };
});
import { parseManagedInspectionReport, runManagedInspectionWorker } from "../src/main/managed-inspection-runner";
const directory = path.resolve("synthetic-backup");
const report = () => ({ directory, backupId: "a877a158-0384-40b3-b7ae-a4e9583ad87a", createdAt: "2026-11-29T00:00:00Z", checkedAt: "2026-11-29T01:00:00Z", formatVersion: 2,
  files: 1, directories: 0, bytes: 50, manifestSha256: "a".repeat(64), unrecognizedCount: 0,
  coverage: Object.keys(MANAGED_BACKUP_COVERAGE).map(kind => ({ kind, present: kind === "database", files: kind === "database" ? 1 : 0, directories: 0, bytes: kind === "database" ? 50 : 0 })),
  scope: "managed-state-not-complete-app", activation: "review-required-no-replay", permitsActivation: false, encrypted: false });
beforeEach(() => { mocked.workers.length = 0; });
describe("read-only inspection worker lifecycle and report boundary", () => {
  it("does not start after cancellation or a failed frame lease", async () => {
    const abort = new AbortController(); abort.abort();
    await expect(runManagedInspectionWorker(directory, { signal: abort.signal, assertCurrent() {} })).rejects.toThrow();
    await expect(runManagedInspectionWorker(directory, { signal: new AbortController().signal, assertCurrent() { throw Error("changed frame"); } })).rejects.toThrow(/changed frame/);
    expect(mocked.workers).toHaveLength(0);
  });
  it("requires a complete report AND actual exit0, without a source or idle/shutdown lease", async () => {
    let settled = false; const progress = vi.fn();
    const pending = runManagedInspectionWorker(directory, { signal: new AbortController().signal, assertCurrent() {}, progress }).then(value => { settled = true; return value; });
    const worker = mocked.workers[0]; expect(Object.keys(worker.options.workerData).sort()).toEqual(["directory", "lease"]);
    worker.emit("message", { kind: "progress", state: { phase: "verify", files: 2, bytes: 50 } }); expect(progress).toHaveBeenCalledWith({ entriesChecked: 2, bytes: 50 });
    worker.emit("message", { kind: "completed", report: report() }); await Promise.resolve(); expect(settled).toBe(false);
    worker.emit("exit", 0); expect(await pending).toEqual(report()); expect(Atomics.load(new Int32Array(worker.options.workerData.lease), 0)).toBe(0);
  });
  it.each(["cancel", "error", "missing-report", "exit1", "bad-progress", "duplicate"])("does not report success for %s and always waits actual exit", async mode => {
    let settled = false; const controller = new AbortController();
    const pending = runManagedInspectionWorker(directory, { signal: controller.signal, assertCurrent() {} }).finally(() => { settled = true; });
    const rejected = expect(pending).rejects.toThrow(), worker = mocked.workers[0];
    if (mode === "cancel") controller.abort();
    if (mode === "error") worker.emit("error", Error("synthetic worker error"));
    if (mode === "bad-progress") worker.emit("message", { kind: "progress", state: { phase: "copy", files: 1, bytes: 1 } });
    if (["exit1", "duplicate"].includes(mode)) worker.emit("message", { kind: "completed", report: report() });
    if (mode === "duplicate") worker.emit("message", { kind: "completed", report: report() });
    await Promise.resolve(); expect(settled).toBe(false); worker.emit("exit", mode === "exit1" ? 1 : 0); await rejected;
    expect(Atomics.load(new Int32Array(worker.options.workerData.lease), 0)).toBe(0);
  });
  it("rejects a different archive, unknown fields, coverage lies and activation claims", () => {
    const invalid = [ { ...report(), directory: path.resolve("other") }, { ...report(), privateRows: [] }, { ...report(), permitsActivation: true },
      { ...report(), files: 99 }, { ...report(), coverage: [...report().coverage].reverse() },
      { ...report(), coverage: report().coverage.map(item => ({ ...item, present: false })) } ];
    for (const value of invalid) expect(() => parseManagedInspectionReport(value, directory)).toThrow();
  });
});
