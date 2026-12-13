/** A local queue is not an official approval. Readback must verify the exact bytes. */
export interface VideoReferenceAuthorization {
  status: "idle" | "authorizing" | "authorized" | "not-required" | "failed" | "needs-human";
  message: string;
  jobId: string | null;
  portraitId?: string;
}
