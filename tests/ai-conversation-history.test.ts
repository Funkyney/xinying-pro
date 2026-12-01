import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { AiStore } from "../src/main/ai/store";
import type { AiConversation, AiConversationHistoryInput } from "../src/shared/ai-contracts";

let database: XinyingDatabase, store: AiStore;
const stamp = "2026-11-28T00:00:00.000Z";
beforeEach(() => {
  database = new XinyingDatabase(":memory:");
  store = new AiStore(database, { available: () => false, encrypt: value => value, decrypt: value => value });
});
afterEach(() => database.close());
function seed(count: number, sameTime = false) {
  return Array.from({ length: count }, (_, index) => {
    const row: AiConversation = {
      id: randomUUID(), title: `宣传片 ${index}`, projectId: null, engineThreadId: "private-engine-id",
      workspace: { root: "C:\\private\\never-list", mode: "full-access", cloudAnalysis: true, platformUpload: true },
      draft: `private-draft-${index}`, draftAttachments: [{ id: randomUUID(), name: "private.png", path: "C:\\private\\private.png", kind: "image", size: 1, sourceVersion: "private-hash" }],
      createdAt: stamp, updatedAt: sameTime ? stamp : new Date(Date.parse(stamp) + index).toISOString(),
    };
    store.saveConversation(row); return row;
  });
}

describe("bounded local AI conversation history", () => {
  it("makes every conversation beyond the old 200 limit reachable with metadata-only pages", () => {
    const rows = seed(237), seen: string[] = [];
    let input: AiConversationHistoryInput = {};
    for (let pages = 0; pages < 10; pages++) {
      const page = store.history(input);
      expect(page.items.length).toBeLessThanOrEqual(50);
      for (const item of page.items) expect(Object.keys(item).sort()).toEqual(["createdAt", "id", "projectId", "title", "updatedAt"]);
      expect(JSON.stringify(page)).not.toMatch(/private|draft|workspace|engineThreadId/);
      seen.push(...page.items.map(item => item.id));
      if (!page.nextCursor) break;
      input = { cursor: page.nextCursor };
    }
    expect(seen).toEqual(rows.toReversed().map(row => row.id)); expect(new Set(seen).size).toBe(237);
    expect(store.list()).toHaveLength(200); expect(store.get(rows[0].id).conversation.draft).toBe("private-draft-0");
  });
  it("uses a deterministic ID tie-breaker across identical timestamps", () => {
    const rows = seed(123, true), ids: string[] = [];
    let cursor: AiConversationHistoryInput["cursor"];
    do { const page = store.history({ cursor }); ids.push(...page.items.map(item => item.id)); cursor = page.nextCursor ?? undefined; } while (cursor);
    expect(ids).toEqual(rows.map(row => row.id).sort().reverse()); expect(new Set(ids).size).toBe(123);
  });
  it("searches titles across all rows, not just the recent page, and treats SQL wildcard characters literally", () => {
    const rows = seed(237);
    store.update(rows[0].id, { title: "早期 Seedance 影片 100%_完成\\版" });
    // Keep this renamed row older than the first page as a real search regression.
    const target = { ...store.getConversation(rows[0].id), updatedAt: stamp }; store.saveConversation(target);
    expect(store.history().items.some(item => item.id === target.id)).toBe(false);
    for (const query of ["  seedance  ", "100%_", "完成\\版"]) expect(store.history({ query }).items.map(item => item.id)).toEqual([target.id]);
    expect(store.history({ query: "private-draft" }).items).toEqual([]);
    expect(store.history({ query: "' OR 1=1 --" }).items).toEqual([]);
  });
  it("binds pagination to the normalized title query and rejects cursors from another query", () => {
    seed(73, true); const first = store.history({ query: "  宣传片 " });
    expect(store.history({ query: "宣传片", cursor: first.nextCursor! }).items).toHaveLength(23);
    expect(() => store.history({ query: "别的", cursor: first.nextCursor! })).toThrow("搜索条件");
    expect(() => store.history({ cursor: first.nextCursor! })).toThrow("搜索条件");
  });
  it("does not lose unchanged older rows when a cursor anchor is renamed or removed", () => {
    seed(126); const first = store.history(), anchor = first.items.at(-1)!;
    store.update(anchor.id, { title: "已更新的游标对话" });
    database.db.prepare("DELETE FROM ai_conversations WHERE id = ?").run(first.items[0].id);
    const next = store.history({ cursor: first.nextCursor! });
    expect(next.items).toHaveLength(50); expect(next.items.some(item => first.items.some(previous => previous.id === item.id))).toBe(false);
    expect(next.items.every(item => item.updatedAt < anchor.updatedAt)).toBe(true);
  });
  it("does not modify drafts, messages, permissions, engine binding or database rows while listing", () => {
    const [row] = seed(1); store.saveMessage({ id: randomUUID(), conversationId: row.id, role: "user", text: "原始消息", status: "completed", createdAt: stamp });
    const before = database.db.prepare("SELECT * FROM ai_conversations").all(), detail = store.get(row.id);
    const changes = () => (database.db.prepare("SELECT total_changes() AS count").get() as { count: number }).count;
    const count = changes(); store.history(); store.history({ query: "宣传" });
    expect(changes()).toBe(count); expect(database.db.prepare("SELECT * FROM ai_conversations").all()).toEqual(before); expect(store.get(row.id)).toEqual(detail);
  });
  it("validates and bounds direct inputs before querying", () => {
    seed(1);
    for (const input of [null, { query: "x".repeat(201) }, { pageSize: 5000 }, { cursor: { updatedAt: stamp, id: "bad", query: "" } }, { cursor: { updatedAt: "bad", id: randomUUID(), query: "" } }]) {
      expect(() => store.history(input as AiConversationHistoryInput)).toThrow();
    }
    expect(store.history()).toEqual({ items: [expect.objectContaining({ title: "宣传片 0" })], nextCursor: null });
  });
});
