import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { AiStore } from "../src/main/ai/store";
import { AiDirectorService } from "../src/main/ai/service";
import { AiRuntime } from "../src/main/ai/runtime";
import { aiConversationRemovalInputSchema } from "../src/main/ai/conversation-history";

let database: XinyingDatabase, store: AiStore, ai: AiDirectorService;
beforeEach(() => {
  database = new XinyingDatabase(":memory:");
  store = new AiStore(database, { available: () => false, encrypt: value => value, decrypt: value => value });
  ai = new AiDirectorService(store, new AiRuntime("unused-isolated-runtime"), undefined, undefined, null);
});
afterEach(async () => { await ai.shutdown(); database.close(); vi.restoreAllMocks(); });

describe("recoverable local AI conversation management", () => {
  it("removes only selected conversations from active listings, preserving exact local records and restoring them", () => {
    const a = store.create().conversation, b = store.create().conversation;
    store.update(a.id, { title: "可恢复的创作", draft: "不能丢的草稿", engineThreadId: "fixture-native-thread" });
    store.saveMessage({ id: randomUUID(), conversationId: a.id, role: "user", text: "不能丢的消息", status: "completed", createdAt: new Date().toISOString() });
    const before = store.get(a.id), rows = database.db.prepare("SELECT * FROM ai_conversations ORDER BY id").all();
    const messages = database.db.prepare("SELECT * FROM ai_messages").all();
    expect(ai.manageConversations({ ids: [a.id], confirm: true }, true)).toEqual([a.id]);
    expect(store.list().map(item => item.id)).toEqual([b.id]); expect(store.history().items.map(item => item.id)).toEqual([b.id]);
    expect(store.history({ deleted: true }).items.map(item => item.id)).toEqual([a.id]);
    expect(() => ai.conversation(a.id)).toThrow("最近删除"); expect(() => store.update(a.id, { draft: "late" })).toThrow("已删除");
    expect(database.db.prepare("SELECT * FROM ai_conversations ORDER BY id").all()).toEqual(rows);
    expect(database.db.prepare("SELECT * FROM ai_messages").all()).toEqual(messages);
    expect(ai.manageConversations({ ids: [a.id], confirm: true }, false)).toEqual([a.id]);
    expect(store.get(a.id)).toEqual(before); expect(store.history({ deleted: true }).items).toEqual([]);
    expect(store.list()).toHaveLength(2);
  });
  it("is atomic and idempotent, without creating or deleting unrelated rows", () => {
    const ids = Array.from({ length: 4 }, () => store.create().conversation.id);
    expect(() => ai.manageConversations({ ids: [ids[0], randomUUID()], confirm: true }, true)).toThrow("不存在");
    expect(store.history().items).toHaveLength(4); expect(store.history({ deleted: true }).items).toEqual([]);
    for (let i = 0; i < 2; i++) ai.manageConversations({ ids: ids.slice(0, 3), confirm: true }, true);
    expect(store.history().items.map(item => item.id)).toEqual([ids[3]]);
    expect(store.history({ deleted: true }).items).toHaveLength(3);
    for (let i = 0; i < 2; i++) ai.manageConversations({ ids: ids.slice(0, 3), confirm: true }, false);
    expect(store.list()).toHaveLength(4); expect(database.db.prepare("SELECT count(*) AS n FROM ai_conversations").get()).toEqual({ n: 4 });
  });
  it("bounds batches and requires exact confirmation and UUIDs", () => {
    const id = store.create().conversation.id;
    for (const input of [{ ids: [id] }, { ids: [id], confirm: false }, { ids: [] , confirm: true }, { ids: [id, id], confirm: true }, { ids: ["remote-or-path"], confirm: true }, { ids: Array.from({ length: 201 }, randomUUID), confirm: true }, { ids: [id], confirm: true, path: "unexpected" }]) {
      expect(() => aiConversationRemovalInputSchema.parse(input)).toThrow();
    }
    expect(() => ai.manageConversations({ ids: [id], confirm: false as true }, true)).toThrow("确认");
    expect(store.list()).toHaveLength(1);
  });
  it("keeps active and recently deleted search pages separate, including cursor scope", () => {
    const ids = Array.from({ length: 57 }, (_, index) => {
      const id = store.create().conversation.id; store.update(id, { title: `宣传片 ${index}` }); return id;
    });
    ai.manageConversations({ ids, confirm: true }, true);
    const first = store.history({ query: "宣传片", deleted: true });
    expect(first.items).toHaveLength(50); expect(first.nextCursor?.deleted).toBe(true);
    expect(store.history({ query: "宣传片" }).items).toEqual([]);
    const second = store.history({ query: "宣传片", deleted: true, cursor: first.nextCursor! });
    expect(second.items).toHaveLength(7); expect(new Set([...first.items, ...second.items].map(item => item.id)).size).toBe(57);
    expect(() => store.history({ query: "宣传片", cursor: first.nextCursor! })).toThrow("搜索条件");
    expect(Object.keys(first.items[0]).sort()).toEqual(["createdAt", "id", "projectId", "title", "updatedAt"]);
  });
  it.each(["AI", "files", "generation"])("does not hide conversations during a pending %s operation", kind => {
    const id = store.create().conversation.id;
    if (kind === "AI") vi.spyOn(ai, "status").mockReturnValue({ ...ai.status(), operationInProgress: true });
    if (kind === "files") vi.spyOn(ai.workspace, "isBusy").mockReturnValue(true);
    if (kind === "generation") Object.defineProperty(ai, "generationSubmissions", { configurable: true, value: { isBusy: () => true, shutdown: async () => undefined } });
    expect(() => ai.manageConversations({ ids: [id], confirm: true }, true)).toThrow("操作完成");
    expect(store.list()).toHaveLength(1); expect(store.history({ deleted: true }).items).toEqual([]);
  });
});
