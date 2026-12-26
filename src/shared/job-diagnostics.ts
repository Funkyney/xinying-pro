import type { OfficialCreateResponseInspection } from "./official-create-response-inspection";
import type { ActiveGenerationReceiptEvidence } from "./active-generation-receipt-evidence";

/** Portable support report. Deliberately excludes prompts, file names/paths,
 * URLs, account/project/session identifiers, raw errors, bodies and credentials. */
export type DiagnosticSubmissionState = "not-submitted" | "preparing" | "uploading" | "upload-unconfirmed"
  | "submission-unconfirmed" | "accepted" | "authorization-unconfirmed" | "authorization-accepted" | "legacy-unverified" | "inconsistent";
export const diagnosticSubmissionLabels: Record<DiagnosticSubmissionState, string> = {
  "not-submitted": "尚未提交", preparing: "提交前检查中", uploading: "素材上传中", "upload-unconfirmed": "上传回执待核实",
  "submission-unconfirmed": "可能已提交，回执待核实", accepted: "官方已受理", "authorization-unconfirmed": "授权注册回执待核实",
  "authorization-accepted": "官方已接收授权注册", "legacy-unverified": "旧任务身份尚未核实", inconsistent: "原回执或素材快照存在冲突",
};
export type DiagnosticPhase = "generation-preflight" | "generation-materials" | "generation-submit"
  | "portrait-preflight" | "portrait-materials" | "portrait-register";
export const diagnosticPhaseLabels: Record<DiagnosticPhase, string> = {
  "generation-preflight": "生成预检", "generation-materials": "生成素材准备", "generation-submit": "生成提交与回执",
  "portrait-preflight": "授权预检", "portrait-materials": "授权素材准备", "portrait-register": "授权注册与回执",
};
export interface JobDiagnosticReport {
  schemaVersion: 1;
  generatedAt: string;
  task: { id: string | null; kind: "generation" | "portrait-review" | "unknown"; status: string; stage: string;
    createdAt: string | null; updatedAt: string | null; errorCode: string | null; unrecognizedErrorCode: boolean };
  submission: { state: DiagnosticSubmissionState; receiptConfirmed: boolean; mayHaveSubmitted: boolean;
    officialTaskIds: number[]; automaticResubmitAllowed: false; requestDigest: string | null;
    reverification?: { reason: "resolution-case-independent-task-detail"; checkedAt: string; historicalRejectionRetained: true };
    nextAction: "none" | "restore-official-connection" | "verify-original-receipt" | "verify-upload" | "inspect-existing-task" | "review-preflight" };
  responseInspection?: OfficialCreateResponseInspection;
  activeResponseInspection?: ActiveGenerationReceiptEvidence;
  snapshot: { localReferenceCount: number; promptCharacters: number; inputs: Array<{ slot: "image" | "video" | "audio" | "firstFrame" | "tailFrame" | "document";
      position: number; source: "material" | "portrait" | "asset" | "unknown"; materialId: number | null }>;
    inputListTruncated: boolean; snapshotRequestMatch: boolean | null;
    requestedFlags: Partial<Record<"audioEnabled" | "networkEnabled" | "autoPortraitAudit" | "promptOptimizer" | "draftMode" | "smartBalance", boolean>> };
  clientTimings: Array<{ phase: DiagnosticPhase; elapsedMs: number; outcome: "completed" | "interrupted"; at: string | null }>;
  events: Array<{ code: string; level: "info" | "warning" | "error" | "unknown"; at: string | null }>;
  omittedEventCount: number;
  privacy: { prompts: false; localPaths: false; mediaUrls: false; credentials: false; rawErrorsAndMetadata: false;
    taskAndMaterialNumbersIncluded: true; clientTimingsExcludeCloudRendering: true };
}
