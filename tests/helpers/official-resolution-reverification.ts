import crypto from "node:crypto";
import type { Job } from "../../src/shared/contracts";
import { officialResolutionReverificationBindingDigest, type OfficialResolutionReverification } from "../../src/shared/official-resolution-reverification";

export const resolutionReverificationHash = (text: string) => crypto.createHash("sha256").update(text).digest("hex");

/** Synthetic local checkpoint only. It is never an official receipt fixture
 * and must not be used to authorize a real task or manufacture network proof. */
export function syntheticResolutionReverifiedJob(original: Job): Job {
  const job = structuredClone(original), attempt: any = job.parameters.officialAttempt;
  const receipt: any = job.parameters.officialReceipt;
  attempt.apiCode = "t2v_session_task_create";
  attempt.body.model_variant ??= "synthetic-resolution-model";
  attempt.body.resolution = "4K";
  attempt.modelVariant = attempt.body.model_variant;
  attempt.receiptRejected = true;
  attempt.inputMismatches = [{ field: "resolution", label: "分辨率", expected: "4K", returned: "4k" }];
  attempt.requestDigest = resolutionReverificationHash(JSON.stringify({ project: attempt.projectId, session: attempt.sessionId, body: attempt.body }));
  attempt.returnedIds ??= { taskId: receipt.taskId, ...(receipt.eventId !== undefined ? { eventId: receipt.eventId } : {}),
    ...(receipt.avpEventId !== undefined ? { avpEventId: receipt.avpEventId } : {}) };
  attempt.returnedIdEvidence ??= structuredClone(attempt.returnedIds);
  attempt.state = "accepted";
  receipt.targetVerification = "task-detail";
  const proof: OfficialResolutionReverification = { version: 1, kind: "independent-resolution-case-task-detail", queryApiCode: "task_detail",
    originalErrorCode: "OFFICIAL_SUBMISSION_UNKNOWN", checkedAt: "2026-12-26T00:00:00.000Z", taskId: receipt.taskId,
    projectId: attempt.projectId, contextSessionId: attempt.sessionId, modelVariant: attempt.modelVariant, actor: attempt.actor,
    requestDigest: attempt.requestDigest, bindingDigest: officialResolutionReverificationBindingDigest(job, resolutionReverificationHash)!,
    detailDigest: resolutionReverificationHash("synthetic-complete-task-detail"), sentResolution: "4K", returnedResolution: "4k",
    verifiedInputKeys: Object.keys(attempt.body).filter(key => !["project_id", "avp_session_id"].includes(key)).sort() };
  receipt.resolutionReverification = proof;
  return job;
}
