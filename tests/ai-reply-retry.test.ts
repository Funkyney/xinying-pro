import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { AiStore } from "../src/main/ai/store";
import { AiDirectorService } from "../src/main/ai/service";
import type { AiRuntime } from "../src/main/ai/runtime";
import { AiToolServer } from "../src/main/ai/tool-server";
import { AI_MODEL, type AiMessage } from "../src/shared/ai-contracts";

class RetryRpc extends EventEmitter {
  turn = 0;
  request = vi.fn(async (method: string) => {
    if (method === "model/list") return { data: [{ id: AI_MODEL, supportedReasoningEfforts: [] }] };
    if (method === "turn/start") return { turn: { id: `retry-${++this.turn}` } };
    return {};
  });
  notify = vi.fn(); respond = vi.fn(); rejectRequest = vi.fn();
  close = vi.fn(() => { this.emit("closed"); this.emit("processClosed"); });
  waitForExit = vi.fn(async () => {});
}

describe("explicit failed-reply retry, not agent-action replay", () => {
  let temporary: string, db: XinyingDatabase, store: AiStore, ai: AiDirectorService, rpc: RetryRpc, tools: AiToolServer;
  let id: string, original: AiMessage;
  beforeEach(() => {
    temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-reply-retry-")); db = new XinyingDatabase(path.join(temporary, "test.sqlite3"));
    store = new AiStore(db, { available: () => true, encrypt: x => x, decrypt: x => x }); store.configure("https://fixture.invalid/v1", "fixture-not-a-real-key");
    id = store.create().conversation.id; store.update(id, { engineThreadId: "prior-thread", draft: "  下一条草稿\r\n最后一个字。  ", draftAttachments: [{ id: "next", path: path.join(temporary, "not-read.env"), name: "next.txt", kind: "text", size: 4, sourceVersion: "next" }] });
    store.saveMessage({ id: randomUUID(), conversationId: id, role: "user", text: "原始创作需求", status: "completed", createdAt: "" });
    original = { id: randomUUID(), conversationId: id, role: "assistant", text: "保留的未完成回复", status: "failed", createdAt: "" }; store.saveMessage(original);
    rpc = new RetryRpc(); const runtime = { root: () => path.join(temporary, "engine"), cwd: () => temporary, available: () => true, launch: () => rpc } as unknown as AiRuntime;
    ai = new AiDirectorService(store, runtime, ((_url: string, _key: string, server: AiToolServer) => { tools = server; return { start: async () => ({ baseUrl: "http://127.0.0.1:1/v1", token: "fixture" }), close: vi.fn() }; }) as any);
  });
  afterEach(async () => { await ai.shutdown(); db.close(); vi.restoreAllMocks(); if (path.dirname(temporary) === os.tmpdir() && path.basename(temporary).startsWith("xinying-reply-retry-")) fs.rmSync(temporary, { recursive: true, force: true }); });
  const complete = () => rpc.emit("notification", { method: "turn/completed", params: { threadId: "prior-thread", turn: { id: `retry-${rpc.turn}`, status: "completed" } } });
  const call = async (name: string, args: unknown) => {
    const response = await tools.handle(new Request("http://127.0.0.1/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }));
    return (await response.json() as any).result;
  };
  it.each(["failed", "interrupted"] as const)("starts one explicit new reply after %s without consuming the next draft, attachments or original", async status => {
    store.saveMessage({ ...original, status }); const before = store.getConversation(id);
    await ai.retryReply(id, original.id);
    expect(rpc.request.mock.calls.filter(([name]) => name === "turn/start")).toHaveLength(1);
    const start = rpc.request.mock.calls.find(([name]) => name === "turn/start") as any;
    expect(start[1]).toMatchObject({ threadId: "prior-thread", model: AI_MODEL }); expect(JSON.stringify(start[1])).not.toContain("下一条草稿");
    expect(JSON.stringify(start[1])).not.toContain("not-read.env");
    expect(store.getConversation(id)).toMatchObject({ draft: before.draft, draftVersion: before.draftVersion, draftAttachments: before.draftAttachments });
    expect(store.get(id).messages[1]).toEqual({ ...original, status });
    expect(store.get(id).messages.at(-2)).toMatchObject({ role: "user", replyRetryOf: original.id });
    complete(); expect(store.get(id).messages.at(-1)?.status).toBe("completed");
  });
  it("rejects successful replies, foreign IDs, missing engine history and non-latest messages before launching an engine", async () => {
    await expect(ai.retryReply(id, randomUUID())).rejects.toThrow();
    store.saveMessage({ ...original, status: "completed" }); await expect(ai.retryReply(id, original.id)).rejects.toThrow();
    store.saveMessage(original); store.update(id, { engineThreadId: null }); await expect(ai.retryReply(id, original.id)).rejects.toThrow();
    store.update(id, { engineThreadId: "prior-thread" }); store.saveMessage({ ...original, id: randomUUID(), role: "user", status: "completed" }); await expect(ai.retryReply(id, original.id)).rejects.toThrow();
    expect(rpc.request).not.toHaveBeenCalled();
  });
  it("keeps answer-only retry available when a background generation card follows the failed reply", async () => {
    const card: AiMessage = { id: randomUUID(), conversationId: id, role: "assistant", text: "", status: "completed", createdAt: "", operation: "generation-delivery",
      generationDelivery: { submissionId: randomUUID(), revision: 1, mediaKind: "image", status: "generating", jobs: [], results: [] } };
    store.saveMessage(card); await ai.retryReply(id, original.id); complete();
    expect(rpc.turn).toBe(1); expect(store.message(id, card.id)).toEqual(card);
  });
  it("rejects a duplicate in flight and a stale retry after acceptance, including after completion", async () => {
    const first = ai.retryReply(id, original.id); await expect(ai.retryReply(id, original.id)).rejects.toThrow(); await first;
    complete(); await expect(ai.retryReply(id, original.id)).rejects.toThrow(); expect(rpc.turn).toBe(1);
  });
  it("blocks tool reads and writes in the retry turn rather than relying on the model prompt", async () => {
    await ai.retryReply(id, original.id);
    const read = vi.spyOn(ai.workspace, "readContent"), write = vi.spyOn(ai.workspace, "createText");
    for (const [name, args] of [["read_file", { path: "anything.txt" }], ["save_text", { path: "new.txt", text: "not allowed" }], ["propose_creative_context", { expectedRevision: 0, content: { decisions: "not allowed", characters: "", shots: "", materials: "" } }]] as const) {
      expect(await call(name, args)).toMatchObject({ isError: true, content: [{ type: "text", text: expect.stringContaining("重试回复") }] });
    }
    expect(read).not.toHaveBeenCalled(); expect(write).not.toHaveBeenCalled(); expect(ai.creativeContext.get(id).revision).toBe(0);
    complete();
  });
  it("blocks generation and transcription at the tool boundary before invoking their services", async () => {
    const plans = { context: vi.fn(), save: vi.fn() }, submissions = { request: vi.fn(), wait: vi.fn() };
    tools = new AiToolServer(ai.workspace, ai.skillManager, () => ({ conversationId: id, turnToken: "retry", replyRetry: true }), plans as any, undefined, ai.attachments.archive, undefined, submissions as any, ai.transcription, ai.creativeContext);
    const transcription = vi.spyOn(ai.transcription, "request");
    for (const [name, args] of [["request_generation", { revision: 1 }], ["save_generation_plan", { prompt: "do not execute", count: 1, materials: [], expectedRevision: 0 }], ["transcribe_audio", { requestId: randomUUID(), path: "clip.wav" }]] as const) {
      expect(await call(name, args)).toMatchObject({ isError: true, content: [{ type: "text", text: expect.stringContaining("重试回复") }] });
    }
    expect(plans.save).not.toHaveBeenCalled(); expect(submissions.request).not.toHaveBeenCalled(); expect(transcription).not.toHaveBeenCalled(); tools.close();
  });
  it("retains a new draft written while the retry starts and never restores the old title", async () => {
    const request = rpc.request.getMockImplementation()!;
    rpc.request.mockImplementation(async (method: string) => { if (method === "turn/start") store.update(id, { draft: "重试期间新输入\n", title: "新的片名" }); return request(method); });
    await ai.retryReply(id, original.id); complete(); expect(store.getConversation(id)).toMatchObject({ draft: "重试期间新输入\n", title: "新的片名" });
  });
});
