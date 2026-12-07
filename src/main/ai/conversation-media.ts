import { z } from "zod";
import type { AiChatGenerationResult, AiConversationMediaInput, AiConversationMediaPage, AiConversationMessagesInput, AiConversationMessagesPage, AiExecutionRecord, AiMessage } from "../../shared/ai-contracts";
import type { AiStore } from "./store";

export const aiConversationMediaInputSchema = z.object({
  kind: z.enum(["all", "image", "video"]).optional(), query: z.string().trim().max(120).optional(),
  cursor: z.object({ messageId: z.string().uuid(), resultId: z.string().min(1).max(250) }).strict().optional(),
}).strict();
export const aiConversationMessagesInputSchema = z.object({ messageId: z.string().uuid(), direction: z.enum(["around", "before", "after"]) }).strict();

/** Read persisted host deliveries only, not model prose, visible chat pages or
 * the current project library. No hydration, remote discovery, polling or writes. */
export function conversationMedia(store: AiStore, conversationId: string, raw: AiConversationMediaInput,
  lookup: (submissionId: string, resultId: string) => AiChatGenerationResult): AiConversationMediaPage {
  store.getConversation(conversationId);
  const input = aiConversationMediaInputSchema.parse(raw), kind = input.kind ?? "all", query = input.query ?? "";
  const cte = `WITH media AS (
    SELECT m.id AS messageId, m.rowid AS position, CAST(r.key AS INTEGER) AS ordinal,
      json_extract(m.data_json, '$.generationDelivery.submissionId') AS submissionId,
      json_extract(r.value, '$.id') AS resultId, json_extract(r.value, '$.name') AS name,
      json_extract(r.value, '$.mediaKind') AS mediaKind,
      COALESCE(json_extract(r.value, '$.createdAt'), m.created_at) AS createdAt,
      COALESCE(julianday(json_extract(r.value, '$.createdAt')), julianday(m.created_at), 0) AS sortTime
    FROM ai_messages m, json_each(m.data_json, '$.generationDelivery.results') r
    WHERE m.conversation_id = ? AND json_extract(m.data_json, '$.operation') = 'generation-delivery'
      AND json_extract(m.data_json, '$.generationDelivery.submissionId') = m.id
      AND json_extract(r.value, '$.mediaKind') IN ('image', 'video')
  )`;
  let boundary = "", args: unknown[] = [];
  if (input.cursor) {
    const anchor = store.database.db.prepare(`${cte} SELECT sortTime, position, ordinal FROM media WHERE messageId = ? AND resultId = ?`).get(conversationId, input.cursor.messageId, input.cursor.resultId) as { sortTime: number; position: number; ordinal: number } | undefined;
    if (!anchor) throw Error("素材游标不属于此对话或已变化，请刷新对话素材");
    boundary = "AND (sortTime, position, -ordinal) < (?, ?, ?)"; args = [anchor.sortTime, anchor.position, -anchor.ordinal];
  }
  const filter = "(? = 'all' OR mediaKind = ?) AND (? = '' OR instr(lower(name), lower(?)) > 0)";
  const total = (store.database.db.prepare(`${cte} SELECT count(*) AS count FROM media WHERE ${filter}`).get(conversationId, kind, kind, query, query) as { count: number }).count;
  type Row = { messageId: string; submissionId: string; resultId: string; name: string; mediaKind: "image" | "video"; createdAt: string };
  const rows = store.database.db.prepare(`${cte} SELECT messageId, submissionId, resultId, name, mediaKind, createdAt FROM media
    WHERE ${filter} ${boundary} ORDER BY sortTime DESC, position DESC, ordinal ASC LIMIT 49`).all(conversationId, kind, kind, query, query, ...args) as Row[];
  const items = rows.slice(0, 48).map(row => {
    try {
      // Recheck the exact approved batch and result before exposing any URL or action.
      const result = lookup(row.submissionId, row.resultId);
      return { ...row, name: result.name, mediaKind: result.mediaKind, previewUrl: result.previewUrl, ...(result.posterUrl ? { posterUrl: result.posterUrl } : {}), canDownload: result.canDownload, canReedit: Boolean(result.canReedit) };
    } catch {
      return { ...row, previewUrl: null, canDownload: false, canReedit: false, issue: "原结果暂不可用，可定位消息查看" };
    }
  });
  const last = items.at(-1);
  return { conversationId, items, total, nextCursor: rows.length > 48 && last ? { messageId: last.messageId, resultId: last.resultId } : null };
}

/** A bounded, bidirectional historical window. Locating an old result never
 * loads every intervening message, alters the live thread or sends an API call. */
export function conversationMessages(store: AiStore, conversationId: string, raw: AiConversationMessagesInput): AiConversationMessagesPage {
  store.getConversation(conversationId);
  const input = aiConversationMessagesInputSchema.parse(raw), db = store.database.db;
  const anchor = db.prepare("SELECT rowid AS position FROM ai_messages WHERE conversation_id = ? AND id = ?").get(conversationId, input.messageId) as { position: number } | undefined;
  if (!anchor) throw Error("消息不存在或不属于此 AI 对话");
  type Row = { position: number; data_json: string };
  const read = (operator: string, order: string, count: number) => db.prepare(`SELECT rowid AS position, data_json FROM ai_messages WHERE conversation_id = ? AND rowid ${operator} ? ORDER BY rowid ${order} LIMIT ?`).all(conversationId, anchor.position, count) as Row[];
  const rows = input.direction === "around" ? [...read("<=", "DESC", 26).reverse(), ...read(">", "ASC", 24)]
    : input.direction === "before" ? read("<", "DESC", 50).reverse() : read(">", "ASC", 50);
  const messages = rows.map(row => JSON.parse(row.data_json) as AiMessage), ids = messages.map(message => message.id);
  const executions = ids.length ? (db.prepare(`SELECT data_json FROM ai_executions WHERE conversation_id = ? AND id IN (${ids.map(() => "?").join(",")}) ORDER BY rowid`).all(conversationId, ...ids) as Array<{ data_json: string }>).map(row => JSON.parse(row.data_json) as AiExecutionRecord) : [];
  const first = rows.at(0), last = rows.at(-1);
  return { conversationId, messages, ...(executions.length ? { executions } : {}),
    olderCursor: first && db.prepare("SELECT 1 FROM ai_messages WHERE conversation_id = ? AND rowid < ? LIMIT 1").get(conversationId, first.position) ? ids[0] : null,
    newerCursor: last && db.prepare("SELECT 1 FROM ai_messages WHERE conversation_id = ? AND rowid > ? LIMIT 1").get(conversationId, last.position) ? ids.at(-1)! : null };
}
