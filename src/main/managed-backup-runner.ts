import path from "node:path";
import { Worker } from "node:worker_threads";
import type { ManagedBackupControl, ManagedBackupSummary } from "./managed-data-backup";
import { parseRendererRecovery } from "../shared/renderer-recovery";

/** Settles only after the actual worker exits. No worker termination, failure
 * directory cleanup, credential export, installer or background replay. */
export async function runManagedBackupWorker(source: string, destination: string, control: ManagedBackupControl): Promise<ManagedBackupSummary> {
  control.signal.throwIfAborted(); control.assertIdle();
  const lease = new Int32Array(new SharedArrayBuffer(4)); Atomics.store(lease, 0, 1);
  const rendererRecovery = control.rendererRecovery === undefined ? undefined : parseRendererRecovery(control.rendererRecovery);
  const worker = new Worker(path.join(__dirname, "managed-backup-worker.js"), { workerData: { source, destination, lease: lease.buffer, rendererRecovery } });
  return new Promise((resolve, reject) => {
    let summary: ManagedBackupSummary | undefined, failure: Error | undefined;
    const stop = () => { Atomics.store(lease, 0, 0); failure ??= Error("备份已取消，未完成目录已保留，不会自动重试"); };
    control.signal.addEventListener("abort", stop, { once: true });
    if (control.signal.aborted) stop();
    worker.on("message", message => {
      try {
        control.signal.throwIfAborted(); control.assertIdle();
        if (message?.kind === "progress") control.progress?.(message.state);
        else if (message?.kind === "completed") {
          const value = message.summary as ManagedBackupSummary;
          if (summary || !value || value.directory !== path.resolve(destination) || !/^[a-f0-9]{64}$/.test(value.token)
            || value.activation !== "review-required-no-replay") throw Error("备份工作线程回执异常，未当作成功");
          summary = value;
        } else if (message?.kind === "failed") { failure = Error(typeof message.message === "string" ? message.message : "备份工作线程失败"); }
        else throw Error("未知备份工作线程消息");
      } catch (error) { failure = error instanceof Error ? error : Error("备份互斥失效"); Atomics.store(lease, 0, 0); }
    });
    worker.once("error", error => { failure = error; Atomics.store(lease, 0, 0); });
    worker.once("exit", code => {
      control.signal.removeEventListener("abort", stop); Atomics.store(lease, 0, 0);
      try {
        control.signal.throwIfAborted(); control.assertIdle();
        if (failure) throw failure;
        if (code !== 0 || !summary) throw Error(`备份线程没有完整成功回执（退出码 ${code}），未当作成功`);
        resolve(summary);
      } catch (error) { reject(error); }
    });
  });
}
