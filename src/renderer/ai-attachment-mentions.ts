import type { AiAttachment } from "../shared/ai-contracts";
import { attachmentReferenceLabels } from "../shared/ai-chat-references";

export interface AttachmentMention { attachment: AiAttachment; label: string; aliases: string[] }
export interface AttachmentMentionQuery { start: number; end: number; query: string }

export function attachmentMentions(attachments: AiAttachment[]): AttachmentMention[] {
  const labels = attachmentReferenceLabels(attachments);
  return attachments.map((attachment, index) => ({ attachment, label: labels[index] || `@${attachment.name}`,
    aliases: [labels[index], attachment.name, labels[index]?.replace("@图", "@图片")].filter(Boolean) }));
}

export function attachmentMentionQuery(text: string, start: number, end = start): AttachmentMentionQuery | null {
  if (start !== end || start < 0 || start > text.length) return null;
  const prefix = text.slice(0, start), match = /[@＠]([^\s@＠]{0,160})$/u.exec(prefix);
  if (!match || match.index > 0 && /[a-z\d_./\\@＠-]/i.test(prefix[match.index - 1])) return null;
  return { start: match.index, end: start, query: match[1] };
}

export function filterAttachmentMentions(items: AttachmentMention[], query: string): AttachmentMention[] {
  const value = query.toLocaleLowerCase();
  return value ? items.filter(item => item.aliases.some(alias => alias.replace(/^@/, "").toLocaleLowerCase().includes(value))) : items;
}

export function insertAttachmentMention(text: string, query: AttachmentMentionQuery, label: string): { text: string; caret: number } {
  const tail = text.slice(query.end), inserted = label + (/^\s/u.test(tail) ? "" : " ");
  return { text: text.slice(0, query.start) + inserted + tail, caret: query.start + inserted.length };
}
