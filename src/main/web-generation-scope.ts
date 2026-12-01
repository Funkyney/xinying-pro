import { AppError } from "../core/errors";
import type { Job } from "../shared/contracts";
import { generationRequestIdentity } from "../shared/generation-receipt-target";
import { proLocalExecutionPolicy, webCompatibilitySession } from "../shared/web-compatibility-session";

export interface WebGenerationScope { projectId: string; sessionId: string }

function generationUrl(value: unknown): URL | null {
  try {
    const url = new URL(typeof value === "string" ? value : "");
    return url.protocol === "https:" && url.hostname === "blueaivideo.com"
      && ["/agentlab", "/avpAgent"].includes(url.pathname) && !url.username && !url.password ? url : null;
  } catch { return null; }
}

export function requestedWebGenerationScope(job: Pick<Job, "parameters">): WebGenerationScope {
  const url = generationUrl(job.parameters.platformUrl);
  const projectId = url?.searchParams.get("projectId") ?? "";
  if (!projectId) throw new AppError("GENERATION_TARGET_MISMATCH", "任务缺少有效的心影项目，未上传或提交");
  if (job.parameters.generationExecution !== undefined || job.parameters.webCompatibilitySession !== undefined) {
    const session = webCompatibilitySession(job.parameters, generationRequestIdentity(job.parameters.platformUrl));
    if (!proLocalExecutionPolicy(job.parameters.generationExecution) || session?.state !== "ready") {
      throw new AppError("WEB_COMPATIBILITY_SESSION_UNKNOWN", "独立网页兼容执行会话尚未确认，未把官方 MCP 上下文当作网页会话使用");
    }
    return { projectId: session.projectId, sessionId: session.sessionId! };
  }
  return { projectId, sessionId: url!.searchParams.get("sessionId") ?? "" };
}

/** Accepted receipts locate results; an immutable requested URL is not allowed
 * to redirect an already-paid task back to a different conversation. */
export function acceptedWebGenerationScope(job: Job): WebGenerationScope | null {
  if (job.kind !== "generation" || !["running", "completed"].includes(job.status)) return null;
  const parts = job.platformTaskId?.split(":");
  if (!parts || parts.length !== 4 || parts[0] !== "chat" || !parts[1] || !parts[2] || parts[2] === "uninitialized" || !/^\d+$/.test(parts[3])) return null;
  const requested = requestedWebGenerationScope(job);
  if (requested.projectId !== parts[1]) throw new AppError("GENERATION_TARGET_MISMATCH", "正式回执不属于原任务项目，未查询其他项目结果");
  return { projectId: parts[1], sessionId: parts[2] };
}

export function webGenerationScopeMatches(scope: WebGenerationScope, actualUrl: string): boolean {
  const actual = generationUrl(actualUrl);
  return Boolean(actual && actual.searchParams.get("projectId") === scope.projectId
    && (!scope.sessionId || actual.searchParams.get("sessionId") === scope.sessionId));
}

export function assertWebGenerationScope(job: Pick<Job, "parameters">, actualUrl: string): void {
  if (!webGenerationScopeMatches(requestedWebGenerationScope(job), actualUrl)) {
    throw new AppError("GENERATION_TARGET_MISMATCH", "网页实际项目或会话与批准方案不一致，已停止；不会改换会话上传或生成，请重新选择正确会话");
  }
}

export function webGenerationReceiptMismatch(job: Job, receipt: string | undefined): boolean {
  const parts = receipt?.split(":");
  if (!parts || parts.length !== 4 || parts[0] !== "chat") return false;
  try {
    const expected = requestedWebGenerationScope(job);
    return parts[1] !== expected.projectId || Boolean(expected.sessionId && parts[2] !== expected.sessionId);
  } catch { return true; } // An accepted task must never re-enter paid recovery.
}
