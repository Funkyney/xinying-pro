import { parentPort, workerData } from "node:worker_threads";
import { inspectManagedDataBackupForReview } from "./managed-data-backup";

// No application database, source directory, credentials or recovery action is
// passed in. The lease is ONLY a read-check cancellation lease, not app idle.
if (parentPort) {
  const { directory, lease } = workerData as { directory: string; lease: SharedArrayBuffer };
  const held = new Int32Array(lease), signal = new AbortController().signal;
  const assertCurrent = () => { if (Atomics.load(held, 0) !== 1) throw Error("备份核对已停止"); };
  void inspectManagedDataBackupForReview(directory, { signal, assertIdle: assertCurrent,
    progress: state => parentPort!.postMessage({ kind: "progress", state }) }).then(report => {
    assertCurrent(); parentPort!.postMessage({ kind: "completed", report });
  }).catch(error => { parentPort!.postMessage({ kind: "failed", message: error instanceof Error ? error.message : "备份核对失败" }); })
    .finally(() => parentPort!.close());
}
