export const AI_TRANSCRIPTION_MODEL = "gpt-transcribe" as const;
export interface AiTranscriptionStatus {
  enabled: boolean;
  configured: boolean;
  baseUrl: string;
  model: typeof AI_TRANSCRIPTION_MODEL;
  busy: boolean;
}
/** Runtime schema requires exactly one of path and attachment. */
export interface AiTranscriptionInput {
  requestId: string;
  path?: string;
  attachment?: { messageId: string; attachmentId: string };
  startSeconds?: number;
  endSeconds?: number;
}
/** Public provenance only. Never contains the private archive storage path. */
export interface AiTranscriptionArchiveSource {
  messageId: string;
  attachmentId: string;
  createdAt: string;
  sourceVersion: string;
}
export interface AiTranscriptionConfirmation {
  conversationId: string;
  requestId: string;
  path: string;
  archive?: AiTranscriptionArchiveSource;
  sourceSha256: string;
  audioSha256: string;
  baseUrl: string;
  model: typeof AI_TRANSCRIPTION_MODEL;
  startSeconds: number;
  endSeconds: number;
  durationSeconds: number;
  chunks: number;
  uploadBytes: number;
  completeSource: boolean;
}
export interface AiTranscriptionSegment {
  index: number;
  startSeconds: number;
  endSeconds: number;
  sha256: string;
  bytes: number;
  status: "pending" | "sending" | "completed" | "unknown" | "rejected";
  /** Transport status only; provider error bodies/headers are never retained. */
  httpStatus?: number;
  text?: string;
  languages?: string[];
}
export interface AiTranscriptionReceipt {
  requestId: string;
  conversationId: string;
  path: string;
  archive?: AiTranscriptionArchiveSource;
  model: typeof AI_TRANSCRIPTION_MODEL;
  baseUrl: string;
  status: "preparing" | "awaiting-confirmation" | "transcribing" | "completed" | "cancelled" | "failed" | "partial" | "unknown";
  createdAt: string;
  updatedAt: string;
  sourceSha256?: string;
  audioSha256?: string;
  startSeconds?: number;
  endSeconds?: number;
  durationSeconds?: number;
  completeSource?: boolean;
  segments: AiTranscriptionSegment[];
  error?: string;
  recovered?: boolean;
  /** Local transcript payload was explicitly cleared; paid intent is retained. */
  textClearedAt?: string;
}
export type AiTranscriptionView = Omit<AiTranscriptionReceipt, "segments"> & {
  segments: Array<Omit<AiTranscriptionSegment, "text">>;
  text: string;
  totalCharacters: number;
  offset: number;
  nextOffset: number | null;
  warnings: string[];
  recovery?: {
    kind: "service-unavailable" | "request-rejected" | "receipt-unknown" | "not-needed" | "incomplete";
    automaticResend: false;
    originalAudioCanStillBeReferenced: true;
    localSignalAnalysisAvailable: true;
    completeTranscriptAvailable: boolean;
  };
};
export type AiTranscriptionSummary = Pick<AiTranscriptionReceipt, "requestId" | "path" | "archive" | "status" | "updatedAt" | "error" | "textClearedAt"> & { completedSegments: number; segments: number };

/** Human-only local storage catalog, never a model tool or a transcript read. */
export interface AiTranscriptionStorageEntry extends AiTranscriptionSummary {
  conversationId: string;
  title: string;
  textCharacters: number;
  textBytes: number;
  canClear: boolean;
}
export interface AiTranscriptionStoragePage {
  items: AiTranscriptionStorageEntry[];
  nextBefore: number | null;
}
export interface AiTranscriptionStorageInspection {
  entry: AiTranscriptionStorageEntry;
  token: string;
}
export interface AiTranscriptionStorageClearResult {
  cleared: boolean;
  entry: AiTranscriptionStorageEntry;
}
