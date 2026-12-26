import crypto from "node:crypto";
import type { Job } from "../shared/contracts";
import { generationTargetIdentity } from "../shared/generation-receipt-target";
import { officialReceiptContextSession, type OfficialTaskIdentity } from "../shared/official-receipt";
import { verifiedOfficialResolutionReverification } from "../shared/official-resolution-reverification";

const object = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** Restore only acceptance already verified and durably committed by this
 * client. This is not a new receipt parser, network reconciliation, identity
 * adoption, permission to requeue, or evidence of completed rendering. */
export function recoverableOfficialAcceptance(job: Job): OfficialTaskIdentity | null {
  const receipt = job.parameters.officialReceipt, attempt = job.parameters.officialAttempt;
  // Retain the historical rejection. Only the separately bound, complete
  // legacy task-detail proof can establish a newer independent acceptance.
  const reverified = object(attempt) && attempt.receiptRejected === true && attempt.apiCode !== "generation_submit"
    ? verifiedOfficialResolutionReverification(job, text => crypto.createHash("sha256").update(text).digest("hex")) : null;
  if (job.kind !== "generation" || job.parameters.executionEngine !== "official-mcp" || job.parameters.officialUploadPending
    || !object(receipt) || !object(attempt) || attempt.state !== "accepted" || attempt.receiptRejected && !reverified
    || !["create-response", "task-detail"].includes(String(receipt.targetVerification))) return null;
  const session = officialReceiptContextSession(receipt), target = generationTargetIdentity(job.parameters.platformUrl);
  if (!session || !target || target.projectId !== receipt.projectId || target.sessionId !== session
    || attempt.projectId !== receipt.projectId || attempt.sessionId !== session
    || typeof attempt.actor !== "string" || !/^[a-f0-9]{64}$/.test(attempt.actor)
    || typeof attempt.contextRef !== "string" || !attempt.contextRef || attempt.contextRef.length > 8192 || /[\r\n]/.test(attempt.contextRef)
    || !object(attempt.body) || !object(attempt.returnedIds)
    || ![`official-pending:${job.id}`, `official:${receipt.taskId}`].includes(job.platformTaskId ?? "")
    || job.platformExecutionId != null && job.platformExecutionId !== String(receipt.taskId)) return null;
  const digest = crypto.createHash("sha256").update(JSON.stringify({ project: attempt.projectId, session: attempt.sessionId, body: attempt.body })).digest("hex");
  const returnedIds = attempt.returnedIds;
  if (attempt.requestDigest !== digest || ["taskId", "eventId", "avpEventId"].some(key => returnedIds[key] !== receipt[key])) return null;
  const evidence = attempt.returnedIdEvidence;
  if (evidence !== undefined && (!object(evidence) || evidence.rejected || evidence.invalidEventIds
    || ["taskId", "eventId", "avpEventId"].some(key => Object.hasOwn(evidence, key) && evidence[key] !== receipt[key])
    || Object.hasOwn(evidence, "legacyAvpEventId") && evidence.legacyAvpEventId !== receipt.eventId)) return null;
  return receipt as unknown as OfficialTaskIdentity;
}
