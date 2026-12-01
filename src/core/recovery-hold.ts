import fs from "node:fs";
import path from "node:path";

export const MANAGED_RECOVERY_HOLD = "managed-recovery-hold.json";

/** A staged backup is evidence, NOT an active profile or renewed approval.
 * Presence alone blocks startup, even if the marker is malformed or a link.
 * There is intentionally no automatic release or model-facing unlock API. */
export function assertNoManagedRecoveryHold(databasePath: string): void {
  if (!databasePath || databasePath === ":memory:") return;
  try { fs.lstatSync(path.join(path.dirname(path.resolve(databasePath)), MANAGED_RECOVERY_HOLD)); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return; throw error; }
  throw Error("此目录是待核对的资料恢复区，禁止直接启动为正常心影Pro数据；请先核对较新付费回执、文件路径与权限。不会自动恢复授权、上传或重提任务。");
}
