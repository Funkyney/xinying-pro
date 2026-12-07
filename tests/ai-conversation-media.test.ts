import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { createAppPaths } from "../src/core/paths";
import { AiStore } from "../src/main/ai/store";
import { aiConversationMediaInputSchema, aiConversationMessagesInputSchema, conversationMedia, conversationMessages } from "../src/main/ai/conversation-media";
import type { AiConversationMediaInput, AiMessage } from "../src/shared/ai-contracts";

describe("complete conversation generated-media index and bounded message location", () => {
  let root: string, db: XinyingDatabase, store: AiStore, id: string;
  const lookup = vi.fn((_submission: string, result: string) => ({ id: result, name: `${result}.png`, mediaKind: "image" as const, previewUrl: "https://media.bluemediacdn.com/original.png", canDownload: true, canReedit: true }));
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-conversation-media-"));
    db = new XinyingDatabase(createAppPaths(root).databasePath); store = new AiStore(db, { available: () => false, encrypt: x => x, decrypt: x => x });
    id = store.create().conversation.id; lookup.mockClear();
  });
  afterEach(() => { db.close(); if (path.dirname(root) === fs.realpathSync(os.tmpdir()) && path.basename(root).startsWith("xinying-conversation-media-")) fs.rmSync(root, { recursive: true, force: true }); });
  const message = (conversationId = id, createdAt = "2026-12-07T10:00:00.000Z"): AiMessage => ({ id: randomUUID(), conversationId, role: "assistant", text: "private prompt not included in gallery", status: "completed", createdAt });
  const deliver = (names: string[], options: { conversationId?: string; createdAt?: string; resultTime?: string; kind?: "image" | "video" } = {}) => {
    const row = message(options.conversationId, options.createdAt), mediaKind = options.kind ?? "image";
    row.operation = "generation-delivery"; row.generationDelivery = { submissionId: row.id, revision: 1, mediaKind, status: "completed", jobs: [], results: names.map(name => ({ id: name, name: `${name}.png`, mediaKind, ...(options.resultTime ? { createdAt: options.resultTime } : {}) })) };
    store.saveMessage(row); return row;
  };
  const list = (input: AiConversationMediaInput = {}) => conversationMedia(store, id, input, lookup);
  it("finds results older than the rendered history, not workbench, other chats or model-supplied URLs", () => {
    const old = deliver(["old"]); for (let index = 0; index < 180; index++) store.saveMessage(message());
    const other = store.create().conversation.id; deliver(["other-chat"], { conversationId: other });
    const prose = message(); prose.text = "![fake](https://evil.invalid/file.png)"; store.saveMessage(prose);
    expect(store.get(id).messages.some(row => row.id === old.id)).toBe(false);
    const page = list(); expect(page.items.map(item => item.resultId)).toEqual(["old"]); expect(page.total).toBe(1);
    expect(page.items[0]).toMatchObject({ messageId: old.id, submissionId: old.id, canDownload: true });
    expect(JSON.stringify(page)).not.toContain("private prompt"); expect(JSON.stringify(page)).not.toContain("evil.invalid"); expect(lookup).toHaveBeenCalledExactlyOnceWith(old.id, "old");
  });
  it("orders by output time (falling back to historical message time), not completion observation or row insertion", () => {
    deliver(["late-insert-old"], { createdAt: "2026-12-01T00:00:00Z" });
    deliver(["early-insert-new"], { createdAt: "2026-12-07T00:00:00Z" });
    deliver(["later-output"], { createdAt: "2026-12-02T00:00:00Z", resultTime: "2026-12-07T00:01:00Z" });
    expect(list().items.map(item => item.resultId)).toEqual(["later-output", "early-insert-new", "late-insert-old"]);
  });
  it("paginates within a large batch and equal timestamps without duplicating or skipping artifacts", () => {
    deliver(Array.from({ length: 110 }, (_, i) => `result-${i}`));
    const first = list(), second = list({ cursor: first.nextCursor! }), third = list({ cursor: second.nextCursor! });
    expect([first.items.length, second.items.length, third.items.length]).toEqual([48, 48, 14]); expect(third.nextCursor).toBeNull();
    expect([...first.items, ...second.items, ...third.items].map(row => row.resultId)).toEqual(Array.from({ length: 110 }, (_, i) => `result-${i}`));
    expect(first.total).toBe(110);
  });
  it("keeps a stable page boundary when a new result appears; supports local kind/name filters", () => {
    for (let i = 0; i < 53; i++) deliver([`image-${i}`]);
    const first = list(); deliver(["new"], { createdAt: "2026-12-08T00:00:00Z" });
    const tail = list({ cursor: first.nextCursor! }); expect(tail.items).toHaveLength(5); expect(tail.items.some(row => row.resultId === "new")).toBe(false);
    deliver(["video"], { kind: "video" }); expect(list({ kind: "video" }).total).toBe(1);
    expect(list({ query: "IMAGE-5", kind: "image" }).total).toBe(4); expect(list({ query: "%" }).total).toBe(0);
  });
  it("revalidates ownership for every result and never emits stale URLs on a failed check", () => {
    const row = deliver(["unavailable"]);
    const page = conversationMedia(store, id, {}, () => { throw Error("different approved batch"); });
    expect(page.items[0]).toMatchObject({ messageId: row.id, previewUrl: null, canDownload: false, canReedit: false }); expect(page.items[0].issue).toContain("定位消息");
  });
  it("rejects foreign/stale cursors and deleted conversations without performing lookups", () => {
    const other = store.create().conversation.id, row = deliver(["foreign"], { conversationId: other });
    expect(() => list({ cursor: { messageId: row.id, resultId: "foreign" } })).toThrow("游标");
    expect(() => conversationMessages(store, id, { messageId: row.id, direction: "around" })).toThrow("不属于");
    store.setConversationsDeleted([id], true); expect(() => list()).toThrow("已删除"); expect(lookup).not.toHaveBeenCalled();
  });
  it("locates a bounded window and pages both ways with exact message identity, preserving drafts and plans", () => {
    const messages = Array.from({ length: 240 }, () => message()); messages.forEach(row => store.saveMessage(row));
    store.update(id, { draft: "keep next prompt" }); const before = store.get(id), around = conversationMessages(store, id, { messageId: messages[100].id, direction: "around" });
    expect(around.messages).toEqual(messages.slice(75, 125)); expect(around.olderCursor).toBe(messages[75].id); expect(around.newerCursor).toBe(messages[124].id);
    const earlier = conversationMessages(store, id, { messageId: around.olderCursor!, direction: "before" }), later = conversationMessages(store, id, { messageId: around.newerCursor!, direction: "after" });
    expect(earlier.messages).toEqual(messages.slice(25, 75)); expect(later.messages).toEqual(messages.slice(125, 175)); expect(store.get(id)).toEqual(before);
    expect(conversationMessages(store, id, { messageId: messages[0].id, direction: "around" }).olderCursor).toBeNull();
    expect(conversationMessages(store, id, { messageId: messages.at(-1)!.id, direction: "around" }).newerCursor).toBeNull();
  });
  it("accepts IDs/filters only, never renderer-supplied paths, URLs, project scope or grants", () => {
    for (const extra of [{ path: "C:/secret" }, { previewUrl: "https://evil.invalid" }, { projectId: randomUUID() }, { confirm: true }, { cursor: { messageId: randomUUID(), resultId: "x", position: 4 } }]) expect(() => aiConversationMediaInputSchema.parse(extra)).toThrow();
    expect(() => aiConversationMessagesInputSchema.parse({ messageId: randomUUID(), direction: "around", cloudAnalysis: true })).toThrow();
  });
});
