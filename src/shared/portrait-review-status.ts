import type { Job, PortraitAsset } from "./contracts";
import { portraitReviewRecovery, portraitReviewRecoveryMessage } from "./portrait-review-recovery";

/** Queue membership is not official acceptance. Also project legacy stale
 * cards from their exact latest local job; names never establish identity. */
export function portraitReviewStatus(portrait: PortraitAsset, jobs: Job[]) {
  const job = jobs.filter(item => item.kind === "portrait-review" && item.portraitId === portrait.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))[0];
  const labels = { local: "待提交", queued: "排队中", reviewing: "官方审核中", approved: "已授权", rejected: "审核未通过", "needs-human": "审核已暂停" };
  let status = portrait.platformStatus;
  let label = labels[status];
  let message = portrait.reviewNote;
  // Dashboard job summaries intentionally omit parameters. The durable pending
  // marker still distinguishes a sent registration from an accepted audit.
  const pendingRegistration = Boolean(job && !job.parameters.officialPortraitReceipt &&
    (job.parameters.officialPortraitAttempt || job.platformTaskId?.startsWith("official-portrait-pending:")));
  const pendingUpload = Boolean(job?.parameters.officialUploadPending);
  const projectPreflightFailure = Boolean(job
    && ["OFFICIAL_DIRECTORY_INVALID", "OFFICIAL_PORTRAIT_PROJECT_UNVERIFIED"].includes(job.errorCode || "")
    && portraitReviewRecovery(job) === "not-sent");
  if (job && portrait.platformStatus !== "approved") {
    if (job.status === "queued") { status = "queued"; label = "排队中"; }
    if (job.status === "submitting") { status = "queued"; label = "上传提交中"; }
    if (job.status === "running") {
      const accepted = Boolean(job.parameters.officialPortraitReceipt || /^official-portrait:[1-9]\d*(?:,[1-9]\d*)?$/.test(job.platformTaskId ?? ""));
      status = accepted ? "reviewing" : "queued";
      label = accepted ? "官方审核中" : "提交待核实";
    }
    if (job.status === "needs-human" || job.status === "needs-login") {
      status = "needs-human";
      label = job.status === "needs-login" ? "连接需恢复"
        : pendingRegistration ? "提交待核实" : pendingUpload ? "上传待核实"
          : projectPreflightFailure ? "送审前检查未完成"
          : job.errorCode === "OFFICIAL_PORTRAIT_VIDEO_CONSTRAINT" ? "视频规格不符"
            : job.errorCode === "OFFICIAL_PORTRAIT_VIDEO_INVALID" ? "视频需检查" : "审核已暂停";
      message = job.errorMessage || job.requiresHumanReason || job.progressLabel || message;
      if ((pendingRegistration || pendingUpload) && job.errorCode === "AI_SUBMISSION_PERMISSION_CHANGED") message = portraitReviewRecoveryMessage(job);
    }
    if (["failed", "cancelled"].includes(job.status)) {
      status = pendingRegistration || pendingUpload ? "needs-human"
        : job.errorCode === "OFFICIAL_PORTRAIT_REVIEW_REJECTED" ? "rejected" : "local";
      label = pendingRegistration ? "提交待核实" : pendingUpload ? "上传待核实"
        : job.errorCode === "OFFICIAL_PORTRAIT_REVIEW_REJECTED" ? "审核未通过" : job.status === "cancelled" ? "已取消"
          : projectPreflightFailure ? "送审前检查未完成"
          : job.errorCode === "OFFICIAL_PORTRAIT_VIDEO_CONSTRAINT" ? "视频规格不符"
            : job.errorCode === "OFFICIAL_PORTRAIT_VIDEO_INVALID" ? "视频需检查" : "提交未完成";
      message = job.errorMessage || job.requiresHumanReason || message;
    }
    if (job.status === "completed") { status = "needs-human"; label = "授权待核实"; }
    if (projectPreflightFailure && ["needs-human", "failed"].includes(job.status) && job.errorCode === "OFFICIAL_DIRECTORY_INVALID") {
      message = "送审前检查未完成：项目或团队资料尚未核实；本次尚未上传或提交官方审核，不代表审核未通过。原任务和项目绑定保留";
    }
    if (pendingRegistration) message = `${message || "官方注册回执尚未完整确认"}；原上传与提交记录已保留，不会重复注册。`;
  }
  return { status, label, message, jobId: job?.id ?? null, locked: ["queued", "reviewing", "needs-human"].includes(status),
    attention: status !== "approved" && (status === "needs-human" || status === "rejected" || job?.status === "failed") };
}
