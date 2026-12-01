/** Read-only official history projections. Selection IDs are short-lived,
 * app-owned proofs; callers cannot supply a fabricated platform receipt. */
export interface OfficialSubmissionCandidate {
  selectionId: string;
  eventId: number;
  taskId: number;
  status: string;
  prompt: string;
  modelVariant: string;
  createdAt: string | null;
  matchesIntent: boolean;
  reason: string;
}
export interface OfficialSubmissionCandidatePage {
  jobId: string;
  candidates: OfficialSubmissionCandidate[];
  nextCursor: number | null;
  checkedAt: string;
  message: string;
}
