import type { GenerationExecutionPolicy } from "./contracts";

export interface WebCompatibilitySession {
  version: 1;
  state: "creating" | "ready";
  ownerJobId: string;
  batchId: string;
  sourcePlatformUrl: string;
  projectId: string;
  contextSessionId: string;
  sessionId?: string;
}
const record = (value: unknown): Record<string, unknown> | null => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const id = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9_-]{1,512}$/.test(value) && value !== "uninitialized";
export function proLocalExecutionPolicy(value: unknown): value is GenerationExecutionPolicy {
  const policy = record(value);
  return Boolean(policy && Object.keys(policy).length === 2 && policy.conversationScope === "pro-local" && policy.webCompatibility === "new-owned-session");
}

/** A website execution location is separate from the immutable MCP context.
 * Only a durable, explicitly owned record may authorize this association. */
export function webCompatibilitySession(parameters: Record<string, unknown>, source: { projectId: string; sessionId: string | null } | null): WebCompatibilitySession | null {
  const value = record(parameters.webCompatibilitySession);
  if (!value || !source?.sessionId || !proLocalExecutionPolicy(parameters.generationExecution)
    || parameters.executionEngine !== "web" || parameters.officialAttempt || parameters.officialReceipt || parameters.officialUploadPending
    || value.version !== 1 || !["creating", "ready"].includes(String(value.state))
    || !id(value.ownerJobId) || !id(value.batchId) || value.batchId !== parameters.batchId
    || value.sourcePlatformUrl !== parameters.platformUrl || value.projectId !== source.projectId || value.contextSessionId !== source.sessionId
    || value.state === "creating" && value.sessionId !== undefined
    || value.state === "ready" && (!id(value.sessionId) || value.sessionId === source.sessionId)) return null;
  return value as unknown as WebCompatibilitySession;
}
