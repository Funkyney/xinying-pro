import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { AiStore } from "../src/main/ai/store";
import { aiConversationGroupChangeSchema, aiConversationOrganizationSchema } from "../src/main/ai/conversation-history";

let db: XinyingDatabase, store: AiStore;
beforeEach(() => { db = new XinyingDatabase(":memory:"); store = new AiStore(db, { available: () => false, encrypt: x => x, decrypt: x => x }); });
afterEach(() => db.close());

describe("local director conversation groups and markers", () => {
  it("persists metadata independently of late draft writes and restores groups/marks with deleted chats", () => {
    const chat = store.create().conversation;
    store.changeConversationGroup({ action: "create", name: "  歌曲项目  " });
    const group = store.conversationGroups()[0];
    const before = store.get(chat.id);
    store.organizeConversation(chat.id, { groupId: group.id, pinned: true, color: "purple", status: "working" });
    store.saveConversation({ ...chat, draft: "后来保存的草稿" });
    expect(store.history().items[0]).toMatchObject({ groupId: group.id, pinned: true, color: "purple", status: "working" });
    expect(store.conversationGroups()[0]).toMatchObject({ name: "歌曲项目", count: 1 });
    expect(store.get(chat.id).messages).toEqual(before.messages);
    store.setConversationsDeleted([chat.id], true);
    expect(store.conversationGroups()[0].count).toBe(0);
    expect(store.history({ deleted: true }).items[0].color).toBe("purple");
    store.setConversationsDeleted([chat.id], false);
    expect(store.get(chat.id).conversation.draft).toBe("后来保存的草稿");
    expect(store.history().items[0].pinned).toBe(true);
  });
  it("renames, pins and removes only a group while preserving all conversation records", () => {
    store.changeConversationGroup({ action: "create", name: "旧分组" });
    const group = store.conversationGroups()[0], chat = store.create().conversation;
    store.organizeConversation(chat.id, { groupId: group.id });
    const before = store.get(chat.id);
    store.changeConversationGroup({ action: "update", id: group.id, name: "新分组", pinned: true });
    expect(store.conversationGroups()[0]).toMatchObject({ name: "新分组", pinned: true, count: 1 });
    store.changeConversationGroup({ action: "remove", id: group.id, confirm: true });
    expect(store.history({ groupId: null }).items.map(x => x.id)).toEqual([chat.id]);
    expect(store.get(chat.id)).toEqual(before); expect(store.conversationGroups()).toEqual([]);
    expect(() => store.organizeConversation(chat.id, { groupId: group.id })).toThrow("分组已不存在");
  });
  it("uses pinned-first keyset pagination without duplicates, scoped to the selected group", () => {
    store.changeConversationGroup({ action: "create", name: "长项目" }); const groupId = store.conversationGroups()[0].id;
    const ids = Array.from({ length: 127 }, (_, index) => {
      const conversation = store.create().conversation;
      store.saveConversation({ ...conversation, updatedAt: `2026-12-01T00:00:${String(index % 60).padStart(2, "0")}.000Z` });
      store.organizeConversation(conversation.id, { groupId, pinned: index < 56 }); return conversation.id;
    });
    store.create();
    const first = store.history({ groupId }), second = store.history({ groupId, cursor: first.nextCursor! }), third = store.history({ groupId, cursor: second.nextCursor! });
    const all = [...first.items, ...second.items, ...third.items];
    expect(first.items).toHaveLength(50); expect(first.items.every(x => x.pinned)).toBe(true);
    expect(second.items.slice(0, 6).every(x => x.pinned)).toBe(true); expect(second.items.slice(6).every(x => !x.pinned)).toBe(true);
    expect(new Set(all.map(x => x.id))).toEqual(new Set(ids)); expect(third.nextCursor).toBeNull();
    expect(() => store.history({ cursor: first.nextCursor! })).toThrow("搜索条件");
  });
  it("rejects invalid schemas, deleted IDs and unknown groups without partial writes", () => {
    const chat = store.create().conversation;
    for (const input of [{}, { pinned: 1 }, { status: "official-success" }, { color: "url(https://bad)" }, { groupId: "../file" }, { draft: "bad" }]) expect(() => aiConversationOrganizationSchema.parse(input)).toThrow();
    for (const input of [{ action: "create", name: " " }, { action: "create", name: "x".repeat(61) }, { action: "remove", id: randomUUID() }, { action: "create", name: "x", path: "/" }]) expect(() => aiConversationGroupChangeSchema.parse(input)).toThrow();
    expect(() => store.organizeConversation(chat.id, { groupId: randomUUID(), pinned: true })).toThrow();
    expect(store.history().items[0].pinned).toBeUndefined();
    store.setConversationsDeleted([chat.id], true);
    expect(() => store.organizeConversation(chat.id, { pinned: true })).toThrow("已删除");
  });
});
