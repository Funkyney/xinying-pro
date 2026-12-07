import type { AiGenerationSubmission } from "./ai-contracts";
/** An explicit human click starts a NEW batch even if the old batch failed or
 * has unknown/partial receipts. Never use this to replay the old request ID.
 * Only an actually submitting batch remains temporarily busy. */
export function canRepeatAiGenerationSubmission(value: AiGenerationSubmission): boolean {
  return ["submitted", "attention", "failed"].includes(value.status) && Number.isSafeInteger(value.count) && value.count > 0;
}
