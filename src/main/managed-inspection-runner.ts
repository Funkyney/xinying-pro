import path from "node:path";
import { Worker } from "node:worker_threads";
import { z } from "zod";
import { MANAGED_BACKUP_COVERAGE, type ManagedBackupInspectionReport } from "../shared/managed-backup";

export interface ManagedInspectionControl {
  signal: AbortSignal; assertCurrent(): void;
  progress?(state: { entriesChecked: number; bytes: number }): void;
}
const count = z.number().int().nonnegative().safe();
const kinds = Object.keys(MANAGED_BACKUP_COVERAGE) as Array<keyof typeof MANAGED_BACKUP_COVERAGE>;
const reportSchema = z.object({
  directory: z.string(), backupId: z.string().uuid(), createdAt: z.string().datetime(), checkedAt: z.string().datetime(), formatVersion: z.union([z.literal(1), z.literal(2)]),
  files: count, directories: count, bytes: count, manifestSha256: z.string().regex(/^[a-f0-9]{64}$/), unrecognizedCount: count,
  coverage: z.array(z.object({ kind: z.enum(kinds), present: z.boolean(), files: count, directories: count, bytes: count }).strict()).length(kinds.length),
  scope: z.literal("managed-state-not-complete-app"), activation: z.literal("review-required-no-replay"), permitsActivation: z.literal(false), encrypted: z.literal(false),
}).strict();
export function parseManagedInspectionReport(value: unknown, directory: string): ManagedBackupInspectionReport {
  const report = reportSchema.parse(value);
  if (report.directory !== path.resolve(directory) || report.coverage.some((item, index) => item.kind !== kinds[index]
    || item.present !== (item.files + item.directories > 0) || item.files === 0 && item.bytes !== 0)
    || (["files", "directories", "bytes"] as const).some(key => report.coverage.reduce((sum, item) => sum + item[key], 0) !== report[key])) throw Error("备份核对范围回执异常，未当作成功");
  return report;
}

/** A completed message is provisional until the actual worker exits 0.
 * Cancellation revokes synchronous hashing too; never terminate or clean up. */
export async function runManagedInspectionWorker(directory: string, control: ManagedInspectionControl): Promise<ManagedBackupInspectionReport> {
  const current = () => { control.signal.throwIfAborted(); control.assertCurrent(); }; current();
  const lease = new Int32Array(new SharedArrayBuffer(4)); Atomics.store(lease, 0, 1);
  const worker = new Worker(path.join(__dirname, "managed-inspection-worker.js"), { workerData: { directory: path.resolve(directory), lease: lease.buffer } });
  return new Promise((resolve, reject) => {
    let report: ManagedBackupInspectionReport | undefined, failure: unknown;
    const stop = () => { Atomics.store(lease, 0, 0); failure ??= Error("备份核对已停止"); };
    control.signal.addEventListener("abort", stop, { once: true }); if (control.signal.aborted) stop();
    worker.on("message", message => {
      try {
        current();
        if (message?.kind === "progress") {
          const state = z.object({ phase: z.literal("verify"), files: count, bytes: count }).strict().parse(message.state);
          control.progress?.({ entriesChecked: state.files, bytes: state.bytes });
        } else if (message?.kind === "completed") {
          if (report || failure) throw Error("备份核对工作线程重复或矛盾的完成回执");
          report = parseManagedInspectionReport(message.report, directory);
        } else if (message?.kind === "failed") { failure = Error(typeof message.message === "string" ? message.message : "备份核对失败"); stop(); }
        else throw Error("未知备份核对工作线程消息");
      } catch (error) { failure = error; stop(); }
    });
    worker.once("error", error => { failure = error; stop(); });
    worker.once("exit", code => {
      control.signal.removeEventListener("abort", stop); Atomics.store(lease, 0, 0);
      try {
        current(); if (failure) throw failure;
        if (code !== 0 || !report) throw Error(`备份核对线程没有完整成功回执（退出码 ${code}）`);
        resolve(report);
      } catch (error) { reject(error); }
    });
  });
}
