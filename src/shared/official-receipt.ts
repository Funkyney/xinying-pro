/** New official tasks belong to Pro's creative history. The MCP execution
 * context is not proof that the task has a card in that website conversation.
 * Legacy receipts retain their original website-session interpretation. */
export interface OfficialTaskIdentity {
  taskId: number;
  eventId?: number;
  avpEventId?: string;
  projectId: string;
  sessionId?: string;
  contextSessionId?: string;
  conversationScope?: "pro-local";
}

export const officialEventUuid = (value: unknown): value is string => typeof value === "string"
  && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const part = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9_-]{1,512}$/.test(value) && value !== "uninitialized";
const positive = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;

export function officialReceiptContextSession(value: unknown): string | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const receipt = value as Record<string, unknown>;
  if (!positive(receipt.taskId) || !part(receipt.projectId)
    || receipt.eventId !== undefined && !positive(receipt.eventId)
    || receipt.avpEventId !== undefined && !officialEventUuid(receipt.avpEventId)
    || receipt.sessionId !== undefined && !part(receipt.sessionId)) return null;
  if (receipt.conversationScope === "pro-local") return part(receipt.contextSessionId) ? receipt.contextSessionId : null;
  // Never upgrade an arbitrary legacy task number into an accepted receipt.
  return receipt.conversationScope === undefined && (positive(receipt.eventId) || officialEventUuid(receipt.avpEventId)) && part(receipt.sessionId)
    ? receipt.sessionId : null;
}
