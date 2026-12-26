import type { Job } from "./contracts";
import { generationTargetIdentity } from "./generation-receipt-target";
import { officialEventUuid, officialReceiptContextSession } from "./official-receipt";
import { isExactOfficialResolutionCaseVariant } from "./official-resolution";

type ObjectValue = Record<string, any>;
export type OfficialReverificationHash = (text: string) => string;
export interface OfficialResolutionReverification {
  version: 1;
  kind: "independent-resolution-case-task-detail";
  queryApiCode: "task_detail";
  originalErrorCode: "OFFICIAL_SUBMISSION_UNKNOWN";
  checkedAt: string;
  taskId: number;
  projectId: string;
  contextSessionId: string;
  modelVariant: string;
  actor: string;
  requestDigest: string;
  bindingDigest: string;
  detailDigest: string;
  sentResolution: string;
  returnedResolution: string;
  verifiedInputKeys: string[];
}
export interface OfficialResolutionReverificationSummary {
  reason: "resolution-case-independent-task-detail";
  checkedAt: string;
  historicalRejectionRetained: true;
}

const object = (value: unknown): value is ObjectValue => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const positive = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;
const digest = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const own = (value: ObjectValue, key: string) => Object.hasOwn(value, key);
const inputKeys = (body: ObjectValue) => Object.keys(body).filter(key => !["project_id", "avp_session_id"].includes(key)).sort();

/** Local eligibility is not acceptance. The original CREATE could have failed
 * before checking other evidence. Only a separate complete task-detail proof
 * may establish a new receipt; the old rejection and request stay untouched. */
function source(job: Job, hash: OfficialReverificationHash): { attempt: ObjectValue; ids: ObjectValue; bindingDigest: string } | null {
  const attempt = job.parameters.officialAttempt;
  if (job.kind !== "generation" || job.parameters.executionEngine !== "official-mcp" || job.parameters.officialUploadPending != null || !object(attempt)
    || attempt.apiCode !== "t2v_session_task_create" || attempt.receiptRejected !== true || !object(attempt.body)
    || !Array.isArray(attempt.inputMismatches) || attempt.inputMismatches.length !== 1) return null;
  const mismatch = attempt.inputMismatches[0], body = attempt.body;
  if (!object(mismatch) || Object.keys(mismatch).sort().join() !== "expected,field,label,returned"
    || mismatch.field !== "resolution" || mismatch.label !== "分辨率" || mismatch.expected !== body.resolution
    || mismatch.expected === mismatch.returned || !isExactOfficialResolutionCaseVariant(mismatch.expected, mismatch.returned)
    || typeof body.model_variant !== "string" || !body.model_variant || body.model_variant.length > 250
    || attempt.modelVariant !== body.model_variant || !digest(attempt.actor) || !digest(attempt.requestDigest)
    || typeof attempt.contextRef !== "string" || !attempt.contextRef || attempt.contextRef.length > 8192 || /[\r\n]/.test(attempt.contextRef)) return null;
  const target = generationTargetIdentity(job.parameters.platformUrl);
  if (!target || target.projectId !== attempt.projectId || target.sessionId !== attempt.sessionId
    || own(body, "project_id") && body.project_id !== attempt.projectId
    || own(body, "avp_session_id") && body.avp_session_id !== attempt.sessionId) return null;
  const evidence = attempt.returnedIdEvidence, ids = attempt.returnedIds;
  if (!object(evidence) || !object(ids) || !positive(evidence.taskId) || ids.taskId !== evidence.taskId
    || evidence.rejected || evidence.invalidEventIds || evidence.apiCode !== undefined && evidence.apiCode !== "t2v_session_task_create"
    || evidence.eventId !== undefined && !positive(evidence.eventId)
    || evidence.legacyAvpEventId !== undefined && !positive(evidence.legacyAvpEventId)
    || evidence.eventId !== undefined && evidence.legacyAvpEventId !== undefined && evidence.eventId !== evidence.legacyAvpEventId
    || evidence.avpEventId !== undefined && !officialEventUuid(evidence.avpEventId)
    || ids.eventId !== (evidence.eventId ?? evidence.legacyAvpEventId) || ids.avpEventId !== evidence.avpEventId
    || Object.keys(ids).some(key => !["taskId", "eventId", "avpEventId"].includes(key))) return null;
  const requestDigest = hash(JSON.stringify({ project: attempt.projectId, session: attempt.sessionId, body }));
  if (requestDigest !== attempt.requestDigest) return null;
  // Hashing is injected by Node consumers; no second hash implementation or
  // raw prompt/material/context copies are added to a portable proof.
  const bindingDigest = hash(JSON.stringify({ jobId: job.id, promptSnapshot: job.promptSnapshot, references: job.references,
    platformUrl: job.parameters.platformUrl, apiCode: attempt.apiCode, projectId: attempt.projectId, sessionId: attempt.sessionId,
    contextRef: attempt.contextRef, actor: attempt.actor, body, requestDigest: attempt.requestDigest,
    returnedIds: ids, returnedIdEvidence: evidence, receiptRejected: attempt.receiptRejected, inputMismatches: attempt.inputMismatches,
    requiredReadback: attempt.requiredReadback ?? {}, historyMaterials: attempt.historyMaterials ?? [] }));
  return digest(bindingDigest) ? { attempt, ids, bindingDigest } : null;
}

export function isOfficialResolutionReverificationCandidate(job: Job, hash: OfficialReverificationHash): boolean {
  try {
    const local = source(job, hash);
    return !job.parameters.officialReceipt && job.parameters.officialUploadPending == null
      && ["needs-human", "needs-login", "failed"].includes(job.status) && job.errorCode === "OFFICIAL_SUBMISSION_UNKNOWN"
      && job.platformTaskId === `official-pending:${job.id}` && local?.attempt.state === "sending";
  } catch { return false; }
}

/** Main may use this only after independently checking every required remote
 * field. This digest binds proof to the retained local evidence, not to a
 * claim that the original CREATE contained no other contradictions. */
export function officialResolutionReverificationBindingDigest(job: Job, hash: OfficialReverificationHash): string | null {
  try { return source(job, hash)?.bindingDigest ?? null; } catch { return null; }
}

/** Durable acceptance exception, shared by CLI, diagnostics and restart. A
 * boolean marker cannot bypass the original request/identity/evidence checks.
 * Remote completeness is established by main before it writes this versioned
 * proof; raw task-detail data is never exported or used as a new request. */
export function verifiedOfficialResolutionReverification(job: Job, hash: OfficialReverificationHash): OfficialResolutionReverification | null {
  try {
    const local = source(job, hash), receipt = job.parameters.officialReceipt;
    if (!local || !object(receipt) || local.attempt.state !== "accepted" || receipt.targetVerification !== "task-detail"
      || receipt.apiCode !== undefined || receipt.taskId !== local.ids.taskId
      || receipt.eventId !== local.ids.eventId || receipt.avpEventId !== local.ids.avpEventId
      || receipt.projectId !== local.attempt.projectId || officialReceiptContextSession(receipt) !== local.attempt.sessionId
      || receipt.sessionId !== undefined && receipt.sessionId !== local.attempt.sessionId) return null;
    const proof = receipt.resolutionReverification;
    const keys = ["version", "kind", "queryApiCode", "originalErrorCode", "checkedAt", "taskId", "projectId", "contextSessionId", "modelVariant", "actor",
      "requestDigest", "bindingDigest", "detailDigest", "sentResolution", "returnedResolution", "verifiedInputKeys"].sort();
    if (!object(proof) || Object.keys(proof).sort().join() !== keys.join() || proof.version !== 1
      || proof.kind !== "independent-resolution-case-task-detail" || proof.queryApiCode !== "task_detail"
      || proof.originalErrorCode !== "OFFICIAL_SUBMISSION_UNKNOWN" || typeof proof.checkedAt !== "string"
      || !Number.isFinite(Date.parse(proof.checkedAt)) || new Date(proof.checkedAt).toISOString() !== proof.checkedAt
      || proof.taskId !== local.ids.taskId || proof.projectId !== local.attempt.projectId || proof.contextSessionId !== local.attempt.sessionId
      || proof.modelVariant !== local.attempt.body.model_variant || proof.actor !== local.attempt.actor
      || proof.requestDigest !== local.attempt.requestDigest || proof.bindingDigest !== local.bindingDigest || !digest(proof.detailDigest)
      || proof.sentResolution !== local.attempt.body.resolution || !isExactOfficialResolutionCaseVariant(proof.sentResolution, proof.returnedResolution)
      || !Array.isArray(proof.verifiedInputKeys) || JSON.stringify(proof.verifiedInputKeys) !== JSON.stringify(inputKeys(local.attempt.body))) return null;
    return proof as OfficialResolutionReverification;
  } catch { return null; }
}

export function officialResolutionReverificationSummary(proof: OfficialResolutionReverification): OfficialResolutionReverificationSummary {
  return { reason: "resolution-case-independent-task-detail", checkedAt: proof.checkedAt, historicalRejectionRetained: true };
}
