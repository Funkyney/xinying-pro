import type { Job } from "./contracts";

/** Routing only, NEVER proof of approval. A declared receipt is sent only to
 * the strict read-only official inspector; even a malformed receipt cannot
 * become permission to upload/register again. */
export function portraitReviewRecovery(job: Job): "not-portrait" | "query-only" | "upload-unconfirmed" | "registration-unconfirmed" | "not-sent" {
  if (job.kind !== "portrait-review") return "not-portrait";
  if (job.parameters.officialPortraitReceipt) return "query-only";
  if (job.parameters.officialUploadPending) return "upload-unconfirmed";
  if (job.parameters.officialPortraitAttempt || job.platformTaskId || job.platformExecutionId
    || job.parameters.executionEngine === "web" && job.submittedAt) return "registration-unconfirmed";
  return "not-sent";
}

export function portraitReviewRecoveryMessage(job: Job): string {
  return portraitReviewRecovery(job) === "upload-unconfirmed"
    ? `这份素材的上次上传回执待核实（授权任务 ${job.id}）；原记录保留，未重复上传或提交生成。请先核实原上传，或改用已授权角色`
    : `这份素材的上次人像注册尚无可核验的正式审核回执（授权任务 ${job.id}）；这不代表登录失效。原记录保留，未重复注册或提交生成。请先核实原授权，或改用已授权角色`;
}
