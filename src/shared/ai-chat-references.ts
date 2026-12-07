import type { AiAttachment } from "./ai-contracts";
import { assignMediaLabels } from "./media";

/** Native chat drag carries identities only, never a URL or filesystem path. */
export const AI_CHAT_RESULT_MIME = "application/x-xinying-chat-image";
export interface AiChatImageReference { conversationId: string; submissionId: string; resultId: string }
export function parseChatImageReference(raw: string): AiChatImageReference {
  if (!raw || raw.length > 1000) throw Error("参考图拖拽信息无效，请重新拖动图片");
  const value = JSON.parse(raw) as AiChatImageReference;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!value || Object.keys(value).sort().join() !== "conversationId,resultId,submissionId"
    || !uuid.test(value.conversationId) || !uuid.test(value.submissionId)
    || typeof value.resultId !== "string" || !value.resultId.length || value.resultId.length > 250) throw Error("参考图拖拽信息无效，请重新拖动图片");
  return value;
}

/** Number each media kind independently, just like the generation manifest.
 * Video storyboard frames never consume user-facing image numbers. */
export function attachmentReferenceLabels(items: AiAttachment[]): string[] {
  const kinds = items.flatMap(item => item.kind === "image" || item.kind === "video" || item.kind === "audio" ? [item.kind] : []);
  const labels = assignMediaLabels(kinds); let index = 0;
  return items.map(item => item.kind === "image" || item.kind === "video" || item.kind === "audio" ? labels[index++] : "");
}
