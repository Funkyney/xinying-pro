import type { Job } from "../shared/contracts";
import { AppError } from "../core/errors";
import { parseConversationHistory } from "../shared/conversation-history";
import { isPlatformPreviewOutputUrl } from "../shared/platform-results";
import type { AdapterOutcome } from "./playwright-adapter";
import { acceptedWebGenerationScope, type WebGenerationScope } from "./web-generation-scope";

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function id(value: unknown): string | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? String(value)
    : typeof value === "string" && /^[1-9]\d*$/.test(value) ? value : null;
}

/** Only explicit task IDs in task/result metadata, never an event ordinal,
 * prompt match, source-media ID or recursively discovered input reference. */
function executionIds(record: Record<string, unknown>): string[] {
  const video = object(record.img2video_result), image = object(record.txt2img_result);
  return [...new Set([record.base_task_id, record.task_id, video.base_task_id, video.task_id, image.base_task_id, image.task_id]
    .map(id).filter((value): value is string => Boolean(value)))];
}

export function webHistoryResultOutcomes(jobs: Job[], payload: unknown, scope: WebGenerationScope, submissionOnly = false): Map<string, AdapterOutcome> {
  const history = parseConversationHistory(payload, scope.projectId, scope.sessionId);
  const records = object(object(payload).data).grouped_records as unknown[];
  const outcomes = new Map<string, AdapterOutcome>();
  for (const job of jobs) {
    const accepted = acceptedWebGenerationScope(job), taskId = id(job.platformExecutionId);
    if (!accepted || accepted.projectId !== scope.projectId || accepted.sessionId !== scope.sessionId || !taskId) continue;
    const candidates = records.map(object).filter(record => executionIds(record).includes(taskId));
    if (candidates.length !== 1 || executionIds(candidates[0]).some(value => value !== taskId)) continue;
    const eventId = String(candidates[0].event_id ?? "");
    const entries = history.entries.filter(entry => entry.eventId === eventId);
    if (entries.length !== 1 || !/^\d+$/.test(eventId)) continue;
    const entry = entries[0];
    if (entry.status === "failed") {
      outcomes.set(job.id, { status: "failed", platformTaskId: job.platformTaskId!, platformExecutionId: taskId,
        code: "PLATFORM_TASK_FAILED", message: "原会话中的对应任务已失败，未重新提交" });
      continue;
    }
    if (entry.status === "running" || submissionOnly && entry.status === "completed") {
      outcomes.set(job.id, { status: "running", platformTaskId: job.platformTaskId!, platformExecutionId: taskId,
        progressLabel: submissionOnly ? "已核对原提交，后台同步生成结果" : "心影正在生成，后台只读同步中", message: "已按正式任务编号核对原会话，未切换网页或重新生成" });
      continue;
    }
    // SUCCESS without an original is not sufficient for result-library success.
    if (entry.status !== "completed" || !entry.outputUrl || isPlatformPreviewOutputUrl(entry.outputUrl)) continue;
    const original = new URL(entry.outputUrl);
    if (original.username || original.password) continue;
    const result = object(object(candidates[0].img2video_result ?? candidates[0].txt2img_result).result);
    const outputs = Array.isArray(result.videos) ? result.videos : result.images;
    if (!Array.isArray(outputs) || outputs.length !== 1) continue;
    if (entry.mediaKind !== (job.parameters.mode === "image-generation" ? "image" : "video")) continue;
    outcomes.set(job.id, { status: "completed", platformTaskId: job.platformTaskId!, platformExecutionId: taskId,
      outputUrl: original.toString(), progress: 100, message: "已按正式任务编号确认原会话结果和原文件地址，未自动下载或重新生成" });
  }
  return outcomes;
}

export function assertWebResultScopeUnchanged(jobs: Job[], scope: WebGenerationScope): void {
  for (const job of jobs) {
    const actual = acceptedWebGenerationScope(job);
    if (!actual || actual.projectId !== scope.projectId || actual.sessionId !== scope.sessionId) {
      throw new AppError("WEB_RESULT_SCOPE_MISMATCH", "结果查询不属于原回执会话，未读取其他任务");
    }
  }
}
