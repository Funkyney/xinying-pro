import { AppError } from "../core/errors";
import type { XinyingService } from "../core/service";
import type { Job } from "../shared/contracts";
import { generationRequestIdentity } from "../shared/generation-receipt-target";
import { proLocalExecutionPolicy, webCompatibilitySession } from "../shared/web-compatibility-session";

export type WebCompatibilitySessionStore = Pick<XinyingService, "getJob" | "beginWebCompatibilitySession" | "completeWebCompatibilitySession">;
const unknown = () => new AppError("WEB_COMPATIBILITY_SESSION_UNKNOWN", "网页兼容执行会话的创建回执尚未确认，已保留原官方上下文和创建意图；不会重复新建、上传或生成。请先核对原会话列表");

/** This runs only for the explicit policy disclosed in the approved plan.
 * Persist BEFORE creating and resolve BEFORE navigating/uploading. A crash or
 * ambiguous response never grants permission for a second creation. */
export async function prepareWebCompatibilitySession(job: Job, store: WebCompatibilitySessionStore | undefined,
  create: (projectId: string) => Promise<string>): Promise<Job> {
  if (job.parameters.generationExecution === undefined && job.parameters.webCompatibilitySession === undefined) return job;
  const source = generationRequestIdentity(job.parameters.platformUrl);
  if (!proLocalExecutionPolicy(job.parameters.generationExecution) || !source?.sessionId || !store
    || job.kind !== "generation" || job.parameters.executionEngine !== "web"
    || job.parameters.officialAttempt || job.parameters.officialReceipt || job.parameters.officialUploadPending
    || job.parameters.conversationHistorySource || job.parameters.reuseFromPlatformTaskId) throw unknown();
  const current = store.getJob(job.id);
  const saved = webCompatibilitySession(current.parameters, source);
  if (current.parameters.webCompatibilitySession !== undefined) {
    if (saved?.state === "ready") return current;
    throw unknown();
  }
  if (current.platformTaskId || current.platformExecutionId) throw unknown();
  store.beginWebCompatibilitySession(job.id);
  try {
    const url = await create(source.projectId);
    return store.completeWebCompatibilitySession(job.id, url);
  } catch { throw unknown(); }
}
