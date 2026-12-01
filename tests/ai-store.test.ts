import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { AiStore, type AiSecretCodec } from "../src/main/ai/store";

describe("AI local state isolation", () => {
  let root: string; let database: XinyingDatabase; let store: AiStore;
  const codec: AiSecretCodec = { available: () => true, encrypt: value => Buffer.from(value).toString("base64"), decrypt: value => Buffer.from(value, "base64").toString() };
  beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-store-")); database = new XinyingDatabase(path.join(root, "test.sqlite3")); store = new AiStore(database, codec); });
  afterEach(() => { database.close(); fs.rmSync(root, { recursive: true, force: true }); });
  it("stores only encrypted credentials and requires re-entry when the destination changes", () => {
    store.configure("https://example.com/v1", "test-key-not-a-real-secret");
    expect(store.settings()).toEqual({ baseUrl: "https://example.com/v1", apiKey: "test-key-not-a-real-secret" });
    const raw = database.db.prepare("SELECT value_json FROM settings WHERE key = 'ai_director_api_v1'").get();
    expect(JSON.stringify(raw)).not.toContain("test-key-not-a-real-secret");
    expect(() => store.configure("https://other.example.com/v1")).toThrow("重新输入");
    expect(store.settings().baseUrl).toBe("https://example.com/v1");
  });
  it("fails closed if system encryption is unavailable", () => {
    const unavailable = new AiStore(database, { ...codec, available: () => false });
    expect(() => unavailable.configure("https://example.com/v1", "test-key-123456")).toThrow("安全存储不可用");
  });
  it("persists drafts and project binding, and recovers interrupted output without replay", () => {
    const projectId = randomUUID(); const detail = store.create(projectId);
    store.update(detail.conversation.id, { title: "宣传片", draft: "未发送的提示词" });
    store.saveMessage({ id: randomUUID(), conversationId: detail.conversation.id, role: "assistant", text: "已收到的部分", status: "streaming", createdAt: new Date().toISOString() });
    const restarted = new AiStore(database, codec); const actual = restarted.get(detail.conversation.id);
    expect(actual.conversation).toMatchObject({ title: "宣传片", draft: "未发送的提示词", projectId });
    expect(actual.messages[0]).toMatchObject({ text: "已收到的部分", status: "interrupted" });
    restarted.configure("https://example.com/v1", "test-key-123456"); restarted.clearKey();
    expect(restarted.settings().apiKey).toBe(""); expect(restarted.get(detail.conversation.id).messages).toHaveLength(1);
  });
  it("persists explicit Skill selection, including automatic and no-Skill modes", () => {
    const id = store.create().conversation.id;
    store.update(id, { skillName: "seedance-20" }); expect(store.getConversation(id).skillName).toBe("seedance-20");
    store.update(id, { skillName: null }); expect(new AiStore(database, codec).getConversation(id).skillName).toBeNull();
    store.update(id, { skillName: "" }); expect(store.getConversation(id).skillName).toBe("");
  });
  it("owns draft versions and rotates them for every explicit text write, not unrelated metadata", () => {
    const created = store.create().conversation;
    expect(created.draftVersion).toMatch(/^[a-f0-9-]{36}$/);
    const first = store.update(created.id, { draft: "下一段" });
    const second = store.update(created.id, { draft: "下一段" });
    expect(first.draftVersion).not.toBe(created.draftVersion); expect(second.draftVersion).not.toBe(first.draftVersion);
    const metadata = store.update(created.id, { title: "已确认片名", skillName: null, draftVersion: "caller-cannot-set-this" });
    expect(metadata.draftVersion).toBe(second.draftVersion);
  });
  it("consumes only the matching persisted edit and exact sent attachment identities", () => {
    const id = store.create().conversation.id;
    const attachment = (name: string) => ({ id: randomUUID(), name, path: `C:\\fixture\\${name}`, kind: "text" as const, size: 10, sourceVersion: "a".repeat(64) });
    const sent = attachment("first.txt"), next = attachment("next.txt");
    const submitted = store.update(id, { draft: "继续创作", draftAttachments: [sent] });
    const latest = store.update(id, { draft: "继续创作", draftAttachments: [sent, next] });
    store.consumeSubmittedDraft(id, "继续创作", submitted.draftVersion, [sent.id]);
    expect(store.getConversation(id)).toMatchObject({ draft: "继续创作", draftVersion: latest.draftVersion, draftAttachments: [next] });
    store.consumeSubmittedDraft(id, "继续创作", latest.draftVersion, []);
    expect(store.getConversation(id)).toMatchObject({ draft: "", draftAttachments: [next] });
    expect(store.getConversation(id).draftVersion).not.toBe(latest.draftVersion);
  });
  it("preserves a newer same-text edit and its version after a real SQLite close/reopen", () => {
    const id = store.create().conversation.id, submitted = store.update(id, { draft: "继续创作" });
    const latest = store.update(id, { draft: "继续创作" });
    database.close(); database = new XinyingDatabase(path.join(root, "test.sqlite3")); store = new AiStore(database, codec);
    store.consumeSubmittedDraft(id, "继续创作", submitted.draftVersion, []);
    expect(store.getConversation(id)).toMatchObject({ draft: "继续创作", draftVersion: latest.draftVersion });
  });
  it("reads legacy rows without rewriting and consumes an unchanged unversioned draft safely", () => {
    const old = { ...store.create().conversation, draft: "  旧草稿\n" }; delete old.draftVersion; store.saveConversation(old);
    const readRaw = () => (database.db.prepare("SELECT data_json FROM ai_conversations WHERE id = ?").get(old.id) as { data_json: string }).data_json;
    const original = readRaw(); expect(store.getConversation(old.id).draftVersion).toBeUndefined(); expect(readRaw()).toBe(original);
    store.update(old.id, { title: "旧版名称" }); store.consumeSubmittedDraft(old.id, "旧草稿", undefined, []);
    expect(store.getConversation(old.id)).toMatchObject({ draft: "", title: "旧版名称" });
    expect(store.getConversation(old.id).draftVersion).toMatch(/^[a-f0-9-]{36}$/);
  });
  it("pages complete history without loading every message for draft or permission updates", () => {
    const id = store.create().conversation.id;
    for (let i = 0; i < 123; i++) store.saveMessage({ id: randomUUID(), conversationId: id, role: "assistant", text: `message-${i}`, status: "completed", createdAt: "2026-11-27T00:00:00.000Z" });
    const latest = store.get(id); expect(latest.messages).toHaveLength(50); expect(latest.messages[0].text).toBe("message-73");
    const middle = store.get(id, latest.olderCursor!); expect(middle.messages).toHaveLength(50); expect(middle.messages[0].text).toBe("message-23");
    const first = store.get(id, middle.olderCursor!); expect(first.messages).toHaveLength(23); expect(first.messages[0].text).toBe("message-0"); expect(first.olderCursor).toBeNull();
    expect(new Set([...first.messages, ...middle.messages, ...latest.messages].map(item => item.id)).size).toBe(123);
    const other = store.create().conversation.id;
    expect(() => store.get(other, latest.olderCursor!)).toThrow("不属于");
    store.update(id, { draft: "新草稿" }); expect(store.getConversation(id).draft).toBe("新草稿");
  });
});
