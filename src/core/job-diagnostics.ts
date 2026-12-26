import crypto from "node:crypto";
import type { Job, JobEvent } from "../shared/contracts";
import type { DiagnosticPhase, DiagnosticSubmissionState, JobDiagnosticReport } from "../shared/job-diagnostics";
import { diagnosticPhaseLabels } from "../shared/job-diagnostics";
import { officialReceiptContextSession } from "../shared/official-receipt";
import { safeOfficialCreateResponseInspection } from "../shared/official-create-response-inspection";
import { safeActiveGenerationReceiptEvidence } from "../shared/active-generation-receipt-evidence";
import { officialResolutionReverificationSummary, verifiedOfficialResolutionReverification } from "../shared/official-resolution-reverification";

const object = (value: unknown): value is Record<string, any> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const positive = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;
const stamp = (value: unknown) => typeof value === "string" && value.length <= 64 && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
const digest = (value: unknown) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value) ? value : null;
const statuses = new Set(["draft", "queued", "submitting", "running", "completed", "failed", "needs-login", "needs-human", "cancelled"]);
const stages = new Set(["queued", "preparing", "authorizing", "submitting", "submitted", "monitoring", "recovering", "attention", "completed", "failed", "cancelled"]);
// Never export arbitrary upstream strings under a plausible-looking code name.
const codes = new Set([
  "JOB_QUEUED", "SUBMITTING", "SUBMITTED", "COMPLETED", "JOB_CANCELLED", "APP_RESTART_DURING_SUBMIT", "APP_RESTART_DURING_UPLOAD",
  "OFFICIAL_PHASE_TIMING", "OFFICIAL_PREFLIGHT_BLOCKED", "OFFICIAL_VERIFIED_OPTION", "OFFICIAL_UPLOAD_REUSED", "OFFICIAL_DOCUMENTED_HISTORY_FIELD",
  "AUTO_RECOVERY_NEEDS_HUMAN", "AUTO_RECOVERY_EXHAUSTED", "AUTO_RECOVERY_SCHEDULED", "PLATFORM_TASK_FAILED",
  "OFFICIAL_AUTH_REQUIRED", "OFFICIAL_BUSY", "OFFICIAL_MCP_REQUIRED", "OFFICIAL_CONTEXT_MISMATCH", "OFFICIAL_CONTEXT_REQUIRED",
  "OFFICIAL_ROUTE_UNAVAILABLE", "OFFICIAL_IMAGE_ROUTE_UNAVAILABLE", "OFFICIAL_REQUEST_INVALID", "OFFICIAL_SUBMISSION_UNKNOWN",
  "OFFICIAL_UPLOAD_UNKNOWN", "OFFICIAL_RUNTIME_REQUIRED", "OFFICIAL_RUNTIME_UNAVAILABLE", "OFFICIAL_UPLOAD_FAILED",
  "OFFICIAL_OPTION_READBACK_PENDING", "OFFICIAL_OPTION_READBACK_MISMATCH", "OFFICIAL_JOB_CANCELLED", "OFFICIAL_RESULT_CHANGED",
  "OFFICIAL_PORTRAIT_SUBMISSION_UNKNOWN", "OFFICIAL_PORTRAIT_REVIEW_REJECTED", "OFFICIAL_PORTRAIT_CONTEXT_INVALID",
  "OFFICIAL_PORTRAIT_RECEIPT_INVALID", "OFFICIAL_PORTRAIT_CONTRACT", "OFFICIAL_PORTRAIT_TEAM_REQUIRED",
  "OFFICIAL_PORTRAIT_PROJECT_UNVERIFIED",
  "OFFICIAL_MCP_REJECTED", "OFFICIAL_PORTRAIT_VIDEO_CONSTRAINT", "OFFICIAL_PORTRAIT_VIDEO_INVALID", "PORTRAIT_REVIEW_QUEUED",
  "OFFICIAL_HISTORY_BINDING_INVALID", "OFFICIAL_MATERIAL_DETAIL_INVALID", "OFFICIAL_UPLOAD_CONTENT_CHANGED",
  "AI_SUBMISSION_PERMISSION_CHANGED", "REUSE_SOURCE_UNAVAILABLE", "OFFICIAL_REJECTED", "OFFICIAL_REQUEST_REJECTED", "OFFICIAL_TRANSPORT_ERROR", "OFFICIAL_GENERATION_PROTOCOL_INVALID",
  "OFFICIAL_RESOLUTION_RECEIPT_REVERIFIED",
]);
const slots = ["image", "video", "audio", "firstFrame", "tailFrame", "document"] as const;

/** Projection, not redaction of a raw payload. No remote calls, writes, retries,
 * parameter mutation or use of this report as authorization to submit. */
export function buildJobDiagnosticReport(job: Job, events: JobEvent[], generatedAt = new Date().toISOString()): JobDiagnosticReport {
  const p = object(job.parameters) ? job.parameters : {}, attempt = object(p.officialAttempt) ? p.officialAttempt : {},
    receipt = object(p.officialReceipt) ? p.officialReceipt : {}, portraitAttempt = object(p.officialPortraitAttempt) ? p.officialPortraitAttempt : {},
    portraitReceipt = object(p.officialPortraitReceipt) ? p.officialPortraitReceipt : {}, body = object(attempt.body) ? attempt.body : {};
  const taskIds = [...new Set([receipt.taskId, attempt.returnedIds?.taskId, attempt.returnedIdEvidence?.taskId,
    ...(/^official:([1-9]\d*)$/.exec(job.platformTaskId ?? "")?.slice(1).map(Number) ?? []),
    ...(Array.isArray(portraitReceipt.items) ? portraitReceipt.items.slice(0, 2).map(item => item?.taskId) : []),
    ...(Array.isArray(portraitAttempt.returned?.data?.items) ? portraitAttempt.returned.data.items.slice(0, 2).map((item: any) => item?.base_task_id) : []),
  ].filter(positive))];
  const resolutionReverification = attempt.receiptRejected === true
    ? verifiedOfficialResolutionReverification(job, text => crypto.createHash("sha256").update(text).digest("hex")) : null;
  const accepted = attempt.state === "accepted" && positive(receipt.taskId) && taskIds.length === 1
    && typeof attempt.projectId === "string" && attempt.projectId.length > 0 && receipt.projectId === attempt.projectId
    && typeof attempt.sessionId === "string" && attempt.sessionId.length > 0 && officialReceiptContextSession(receipt) === attempt.sessionId
    && (attempt.apiCode === "generation_submit") === (receipt.apiCode === "generation_submit")
    && (!attempt.receiptRejected || Boolean(resolutionReverification));
  const portraitAccepted = portraitAttempt.state === "accepted" && digest(portraitAttempt.actor) !== null && portraitAttempt.actor === portraitReceipt.actor
    && object(portraitAttempt.context) && object(portraitReceipt.context)
    && ["context_ref", "project_id", "avp_session_id"].every(key => typeof portraitAttempt.context[key] === "string"
      && portraitAttempt.context[key].length > 0 && portraitAttempt.context[key] === portraitReceipt.context[key])
    && positive(portraitReceipt.materialId) && portraitReceipt.materialId === portraitAttempt.materialId
    && digest(portraitReceipt.sha256) !== null && portraitReceipt.sha256 === portraitAttempt.sha256
    && ["image", "video"].includes(portraitReceipt.kind) && portraitReceipt.kind === portraitAttempt.kind
    && Array.isArray(portraitReceipt.items) && portraitReceipt.items.length > 0
    && portraitReceipt.items.length <= 2 && portraitReceipt.items.every(item => positive(item?.taskId))
    && portraitReceipt.items.every(item => typeof item?.portraitId === "string" && /^portrait-[\w-]+$/.test(item.portraitId)
      && ["seedance", "seedance_overseas"].includes(item.scope))
    && new Set(portraitReceipt.items.map(item => item.taskId)).size === portraitReceipt.items.length
    && new Set(portraitReceipt.items.map(item => item.scope)).size === portraitReceipt.items.length;
  const inputs: JobDiagnosticReport["snapshot"]["inputs"] = [];
  let inputListTruncated = false;
  for (const slot of slots) {
    if (body[slot] != null && !Array.isArray(body[slot])) inputListTruncated = true;
    if (!Array.isArray(body[slot])) continue;
    for (const [position, item] of body[slot].slice(0, Math.max(0, 200 - inputs.length)).entries()) {
      const materialId = positive(item) ? item : object(item) && positive(item.material_id) ? item.material_id : null;
      const portrait = object(item) && typeof item.portrait_id === "string" && item.portrait_id.length > 0;
      const asset = object(item) && typeof item.source_asset_id === "string" && item.source_asset_id.length > 0;
      const identities = Number(materialId !== null) + Number(portrait) + Number(asset);
      inputs.push({ slot, position, source: identities !== 1 ? "unknown" : materialId !== null ? "material" : portrait ? "portrait" : "asset", materialId });
    }
    if (body[slot].length > inputs.filter(item => item.slot === slot).length) inputListTruncated = true;
  }
  if (job.kind === "portrait-review" && positive(portraitAttempt.materialId) && ["image", "video"].includes(portraitAttempt.kind)) {
    if (inputs.length < 200) inputs.push({ slot: portraitAttempt.kind, position: 0, source: "material", materialId: portraitAttempt.materialId });
    else inputListTruncated = true;
  }
  let snapshotRequestMatch: boolean | null = null;
  if (Array.isArray(attempt.historyMaterials)) {
    const positions: Record<string, number> = {};
    snapshotRequestMatch = !inputListTruncated && attempt.historyMaterials.length === inputs.length && attempt.historyMaterials.length <= 200
      && attempt.historyMaterials.every((material: any) => {
        if (!object(material) || !slots.includes(material.slot)) return false;
        const index = positions[material.slot] ?? 0; positions[material.slot] = index + 1;
        const value = body[material.slot]?.[index];
        return positive(value) && material.slot === "audio" && value === material.materialId
          || object(value) && (positive(material.materialId) && value.material_id === material.materialId && !value.portrait_id && !value.source_asset_id
          || typeof material.portraitId === "string" && material.portraitId.length > 0 && !value.material_id
            && (value.portrait_id === material.portraitId || typeof material.sourceAssetId === "string" && material.sourceAssetId.length > 0
              && value.source_asset_id === material.sourceAssetId && !value.portrait_id));
      });
  }
  const hasSubmission = Boolean(p.officialAttempt || p.officialReceipt || p.officialPortraitAttempt || p.officialPortraitReceipt)
    || taskIds.length > 0 || /^official-pending:/.test(job.platformTaskId ?? "");
  const legacy = !hasSubmission && Boolean(job.platformTaskId || job.submittedAt && p.executionEngine === "web");
  let state: DiagnosticSubmissionState = accepted ? "accepted" : portraitAccepted ? "authorization-accepted"
    : p.officialPortraitAttempt || p.officialPortraitReceipt ? "authorization-unconfirmed" : hasSubmission ? "submission-unconfirmed"
      : p.officialUploadPending ? job.status === "submitting" ? "uploading" : "upload-unconfirmed"
        : legacy ? "legacy-unverified" : job.status === "submitting" ? "preparing" : "not-submitted";
  if (attempt.receiptRejected && !resolutionReverification || p.officialReceipt && !accepted || job.kind === "generation" && taskIds.length > 1
    || snapshotRequestMatch === false) state = "inconsistent";
  const knownError = typeof job.errorCode === "string" && codes.has(job.errorCode);
  const responseInspection = safeOfficialCreateResponseInspection(attempt.responseInspection);
  const activeResponseInspection = safeActiveGenerationReceiptEvidence(attempt.activeResponseInspection);
  const retainedEvents = events.slice(-200);
  const clientTimings: JobDiagnosticReport["clientTimings"] = retainedEvents.flatMap(event => {
    const value = object(event.metadata) ? event.metadata : {};
    return event.code === "OFFICIAL_PHASE_TIMING" && typeof value.phase === "string" && Object.hasOwn(diagnosticPhaseLabels, value.phase)
      && typeof value.elapsedMs === "number" && Number.isSafeInteger(value.elapsedMs) && value.elapsedMs >= 0 && value.elapsedMs <= 365 * 86400_000
      && (value.outcome === "completed" || value.outcome === "interrupted")
      ? [{ phase: value.phase as DiagnosticPhase, elapsedMs: value.elapsedMs, outcome: value.outcome, at: stamp(event.createdAt) }] : [];
  });
  return { schemaVersion: 1, generatedAt: stamp(generatedAt) ?? new Date().toISOString(),
    task: { id: typeof job.id === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(job.id) ? job.id : null,
      kind: job.kind === "generation" || job.kind === "portrait-review" ? job.kind : "unknown",
      status: statuses.has(job.status) ? job.status : "unknown", stage: stages.has(job.automationStage) ? job.automationStage : "unknown",
      createdAt: stamp(job.createdAt), updatedAt: stamp(job.updatedAt), errorCode: knownError ? job.errorCode : null,
      unrecognizedErrorCode: Boolean(job.errorCode) && !knownError },
    submission: { state, receiptConfirmed: accepted || portraitAccepted, mayHaveSubmitted: hasSubmission || legacy,
      officialTaskIds: taskIds, automaticResubmitAllowed: false, requestDigest: digest(attempt.requestDigest),
      ...(resolutionReverification ? { reverification: officialResolutionReverificationSummary(resolutionReverification) } : {}),
      nextAction: job.status === "needs-login" ? "restore-official-connection" : hasSubmission && (state === "inconsistent" || !(accepted || portraitAccepted)) ? "verify-original-receipt"
        : p.officialUploadPending ? "verify-upload" : legacy || job.status === "failed" && hasSubmission ? "inspect-existing-task"
          : ["needs-human", "failed"].includes(job.status) && !hasSubmission ? "review-preflight" : "none" },
    ...(responseInspection ? { responseInspection } : {}),
    ...(activeResponseInspection ? { activeResponseInspection } : {}),
    snapshot: { localReferenceCount: Array.isArray(job.references) ? job.references.length : 0,
      promptCharacters: typeof job.promptSnapshot === "string" ? job.promptSnapshot.length : 0, inputs, inputListTruncated, snapshotRequestMatch,
      requestedFlags: Object.fromEntries(["audioEnabled", "networkEnabled", "autoPortraitAudit", "promptOptimizer", "draftMode", "smartBalance"]
        .filter(key => typeof p[key] === "boolean").map(key => [key, p[key]])) },
    clientTimings, events: retainedEvents.map(event => ({ code: codes.has(event.code) ? event.code : "OTHER",
      level: ["info", "warning", "error"].includes(event.level) ? event.level : "unknown", at: stamp(event.createdAt) })),
    omittedEventCount: Math.max(0, events.length - retainedEvents.length),
    privacy: { prompts: false, localPaths: false, mediaUrls: false, credentials: false, rawErrorsAndMetadata: false,
      taskAndMaterialNumbersIncluded: true, clientTimingsExcludeCloudRendering: true } };
}
