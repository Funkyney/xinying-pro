import { AppError } from "../core/errors";
import type { Job } from "../shared/contracts";
import type { XinyingService } from "../core/service";
import { requestedWebGenerationScope } from "./web-generation-scope";
import { webGenerationUrl } from "./web-generation-url";

const object = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
export const webExecutionId = (value: unknown): string | null => typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? String(value)
  : typeof value === "string" && /^[1-9]\d*$/.test(value) ? value : null;

/** Declared generation response envelopes only. An input material's task ID,
 * event ordinal or arbitrary recursively discovered ID is not a receipt. */
export function confirmedWebExecutionId(payload: unknown): string | null {
  const root = object(payload), data = object(root.data), eventTask = object(data.data);
  // Current generation_invoke wraps the task in data (the event).data.
  // Enumerate that observed contract explicitly; never recursively pick an
  // input reference, event ordinal or subtask as the paid generation ID.
  const fields = [root, data, object(root.task_data), object(data.task_data), eventTask, object(eventTask.task_data)]
    .filter(record => Object.hasOwn(record, "base_task_id")).map(record => webExecutionId(record.base_task_id));
  return fields.length && fields.every(Boolean) && new Set(fields).size === 1 ? fields[0] : null;
}

/** Construct a read-only query identity, never change the saved job/plan. The
 * original pending location alone cannot identify an accepted paid task. */
export function recoverableWebSubmission(job: Job): Job | null {
  const expected = requestedWebGenerationScope(job);
  const match = /^(?:pending-chat|chat):([^:]+):([^:]+):(0|[1-9]\d*)$/.exec(job.platformTaskId ?? "");
  if (!match || !Number.isSafeInteger(Number(match[3]))) return null;
  const [, projectId, sessionId, ordinal] = match;
  if (projectId !== expected.projectId || expected.sessionId && sessionId !== expected.sessionId) {
    throw new AppError("GENERATION_TARGET_MISMATCH", "待核验提交的项目或会话与原方案不一致，已保留回执；不会改绑、上传或再次生成");
  }
  if (sessionId === "uninitialized" || !webExecutionId(job.platformExecutionId)) return null;
  return { ...job, status: "running", platformTaskId: `chat:${projectId}:${sessionId}:${ordinal}` };
}

export const unconfirmedWebSubmission = () => new AppError("WEB_SUBMISSION_RECEIPT_UNCONFIRMED", "本次心影提交尚无可唯一核验的正式任务记录，已保留原目标、方案和待确认回执；不会重新填写、上传或点击生成。请先在原网页模式确认本次任务状态");

/** Readback is not authority to rebind an accepted task. The formal ID must
 * already be durable before this check, so a changed/closed page never makes
 * the paid action safe to repeat. New-session jobs still require a real ID. */
export function confirmedWebSubmissionUrl(job: Pick<Job, "parameters">, value: string): URL {
  const mismatch = () => new AppError("GENERATION_TARGET_MISMATCH", "已收到心影正式任务编号，但页面回读位置与原项目或会话不一致；已保留原方案和回执，不会改绑或再次生成。请核对原任务状态");
  let actual: URL;
  try { actual = webGenerationUrl(value); } catch { throw mismatch(); }
  const expected = requestedWebGenerationScope(job), sessionId = actual.searchParams.get("sessionId");
  if (actual.searchParams.get("projectId") !== expected.projectId || expected.sessionId && sessionId !== expected.sessionId) throw mismatch();
  if (!sessionId || sessionId === "uninitialized") throw unconfirmedWebSubmission();
  return actual;
}

/** Durable callback used by main and isolated probes. Never mark a task
 * running before its location readback has completed. */
export function recordWebSubmissionCheckpoint(service: Pick<XinyingService, "updateJob" | "addJobEvent">, jobId: string, platformTaskId: string, platformExecutionId?: string): void {
  if (platformExecutionId !== undefined && !webExecutionId(platformExecutionId)) throw unconfirmedWebSubmission();
  service.updateJob(jobId, {
    platformTaskId,
    ...(platformExecutionId ? { platformExecutionId } : {}),
    automationStage: "submitting",
    progressLabel: platformExecutionId ? "已保存心影正式任务编号，正在核对会话位置" : "已记录提交意图，正在等待心影确认",
  });
  service.addJobEvent(jobId, "info", platformExecutionId ? "WEB_SUBMISSION_RECEIPT_RECORDED" : "SUBMIT_INTENT_RECORDED",
    platformExecutionId ? "已在页面回读前保存正式任务编号，异常后只读核验，不重新提交" : "已在点击生成前记录心影对话位置，用于异常恢复和防止重复提交");
}
