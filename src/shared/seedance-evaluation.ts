/** Optional responder/judge evaluation, never part of ordinary creative sends. */
export interface SeedanceEvaluationFile {
  path: string; sha256: string; characters: number; includedCharacters: number; truncated: boolean;
}
export interface SeedanceEvaluationCase {
  id: string; prompt: string; assertions: string[]; skills: string[];
  sequence: boolean; critical: boolean; files: SeedanceEvaluationFile[];
}
export interface SeedanceEvaluationPreview {
  token: string; version: string; preparedAt: string; expiresAt: string;
  cases: SeedanceEvaluationCase[]; rubric: string;
}
export interface SeedanceEvaluationInput { token: string; requestId: string; caseIds: string[] }
export interface SeedanceEvaluationCheck { name: string; met: boolean }
export interface SeedanceEvaluationVerdict {
  score: number; judgePassed: boolean; passed: boolean; notes: string;
  assertions: SeedanceEvaluationCheck[]; forbidden: SeedanceEvaluationCheck[]; sections: SeedanceEvaluationCheck[];
  dimensions: Array<{ name: string; score: number }>;
}
export interface SeedanceEvaluationResult {
  id: string; sequence: boolean; critical: boolean;
  status: "pending" | "responding" | "judging" | "completed" | "failed" | "cancelled" | "skipped" | "interrupted";
  response?: string; verdict?: SeedanceEvaluationVerdict; note: string;
}
export interface SeedanceEvaluationReport {
  id: string; revision: number; token: string; version: string; baseUrl: string; model: string;
  startedAt: string; finishedAt?: string; recoveredAt?: string;
  status: "awaiting-confirmation" | "running" | "completed" | "failed" | "cancelled" | "interrupted";
  scope: "all-cases" | "selection"; totalCases: number; maxRequests: number; requests: number;
  inputTokens: number | null; outputTokens: number | null; usageRequests: number;
  results: SeedanceEvaluationResult[];
  aggregate: { passed: boolean; legacyAverage: number | null; sequenceAverage: number | null } | null;
  note: string;
}
export const SEEDANCE_EVALUATION_DIMENSIONS = [
  "routing correctness", "story architecture", "clip-scope control", "actual-state grounding", "continuity integrity",
  "reference binding", "mode and surface selection", "endpoint quality", "prompt architecture", "uncertainty handling", "safety and rights",
] as const;
