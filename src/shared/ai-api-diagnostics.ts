import type { AI_MODEL } from "./ai-contracts";

export const AI_API_DIAGNOSTIC_LABELS = {
  text: "指定模型回复", streaming: "流式输出", conversation: "多轮记忆", image: "图片输入", tools: "工具调用与结果回传",
} as const;
export type AiApiDiagnosticName = keyof typeof AI_API_DIAGNOSTIC_LABELS;
export interface AiApiDiagnosticStep {
  name: AiApiDiagnosticName;
  status: "pending" | "running" | "passed" | "failed" | "skipped" | "cancelled";
  note: string;
}
/** Session-only, evidence-bound metadata; no credentials, prompts or images. */
export interface AiApiDiagnosticReport {
  id: string; revision: number; baseUrl: string; model: typeof AI_MODEL;
  status: "awaiting-confirmation" | "running" | "completed" | "failed" | "cancelled";
  startedAt: string; finishedAt?: string; steps: AiApiDiagnosticStep[];
  requests: number; inputTokens: number | null; outputTokens: number | null; usageRequests: number;
  note: string;
}
