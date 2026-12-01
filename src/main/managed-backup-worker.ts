import { parentPort, workerData } from "node:worker_threads";
import { createManagedDataBackup } from "./managed-data-backup";
import type { RendererRecoverySnapshot } from "../shared/renderer-recovery";

// Only the main-process runner starts this worker after acquiring the actual
// shutdown lease. The shared word lets cancellation invalidate synchronous as
// well as asynchronous copy/hash checks without waiting for a message turn.
if (parentPort) {
  const { source, destination, lease, rendererRecovery } = workerData as { source: string; destination: string; lease: SharedArrayBuffer; rendererRecovery?: RendererRecoverySnapshot };
  const held = new Int32Array(lease), controller = new AbortController();
  const assertIdle = () => { if (Atomics.load(held, 0) !== 1) throw Error("备份已取消或退出互斥失效；未完成目录已保留"); };
  void createManagedDataBackup(source, destination, { assertIdle, signal: controller.signal, rendererRecovery,
    progress: state => parentPort!.postMessage({ kind: "progress", state }) }).then(summary => {
    assertIdle(); parentPort!.postMessage({ kind: "completed", summary });
  }).catch(error => {
    parentPort!.postMessage({ kind: "failed", message: error instanceof Error ? error.message : "托管资料备份未完成" });
  }).finally(() => parentPort!.close());
}
