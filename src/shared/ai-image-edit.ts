import type { ImageOutputFormat, ResultReuseInput } from "./contracts";

export interface AiImageEditInput {
  requestId: string;
  prompt: string;
  modelName: string;
  aspectRatio: string;
  resolution: string;
  imageOutputFormat?: ImageOutputFormat;
}
/** Host-written journal, saved before enqueue so IPC loss cannot orphan or
 * duplicate a paid batch. Not an AI-submission/executor authorization. */
export interface AiImageEditJournal {
  sourceSubmissionId: string;
  sourceResultId: string;
  input: ResultReuseInput;
  fingerprint: string;
  target: import("./ai-contracts").AiGenerationTarget;
  phase: "prepared" | "submitted";
}
export interface AiImageEditState {
  pending: boolean;
  submitted: boolean;
  deliveryId?: string;
}
