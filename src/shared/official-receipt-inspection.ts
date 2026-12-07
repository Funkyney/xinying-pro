import type { Job } from "./contracts";

export interface OfficialInputMismatch {
  field: string;
  label: string;
  expected: string;
  returned: string;
}
export interface OfficialReceiptInspection {
  taskId: number;
  status: string;
  checkedAt: string;
  mismatches: OfficialInputMismatch[];
  /** This is diagnostic evidence, NEVER an accepted receipt or result. */
  receiptStillRejected: true;
  optionMismatch: boolean;
  materialMismatch: boolean;
}

/** Local UI admission only. Main independently checks the immutable request,
 * original actor/context and task number before any exact, read-only query. */
export function knownOfficialReceiptQuery(job: Pick<Job, "id" | "kind" | "status" | "parameters" | "platformTaskId">): { taskId: number; recoveryAllowed: boolean } | null {
  const attempt = job.parameters.officialAttempt as Record<string, any> | undefined, evidence = attempt?.returnedIdEvidence;
  if (job.kind !== "generation" || job.parameters.executionEngine !== "official-mcp" || job.parameters.officialReceipt
    || !["needs-human", "needs-login", "failed"].includes(job.status) || job.platformTaskId !== `official-pending:${job.id}`
    || attempt?.state !== "sending" || !Number.isSafeInteger(evidence?.taskId) || evidence.taskId <= 0
    || evidence.rejected || evidence.invalidEventIds
    || attempt.returnedIds && attempt.returnedIds.taskId !== evidence.taskId) return null;
  return { taskId: evidence.taskId, recoveryAllowed: !attempt.receiptRejected };
}
