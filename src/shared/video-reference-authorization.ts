/** A local queue is not an official approval. Readback must verify the exact bytes. */
export interface VideoReferenceAuthorization {
  status: "idle" | "authorizing" | "authorized" | "not-required" | "failed" | "needs-human";
  /** Exact local job phase label; not evidence of official approval. */
  label?: string;
  message: string;
  jobId: string | null;
  portraitId?: string;
}
