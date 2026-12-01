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
import type { AiToolServer } from "../src/main/ai/tool-server";
import { AI_MODEL } from "../src/shared/ai-contracts";
import { planFixture } from "./ai-generation-plan-fixture";

class Rpc extends EventEmitter {
  request = vi.fn(async (method: string, _params?: unknown): Promise<any> => {
    if (method === "model/list") return { data: [{ id: AI_MODEL, supportedReasoningEfforts: [] }] };
    if (method === "turn/start") return { turn: { id: "ordinary-turn" } };
    return {};
  });
  notify = vi.fn(); respond = vi.fn(); rejectRequest = vi.fn();
  close = vi.fn(() => { this.emit("closed"); this.emit("processClosed"); });
  waitForExit = vi.fn(async () => {});
}
describe("explicit director context maintenance", () => {
  let temporary: string, db: XinyingDatabase, store: AiStore, ai: AiDirectorService, rpc: Rpc, tools: AiToolServer, id: string;
  beforeEach(() => {
    temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-compaction-unit-")); db = new XinyingDatabase(path.join(temporary, "test.sqlite3"));
    store = new AiStore(db, { available: () => true, encrypt: x => x, decrypt: x => x }); store.configure("https://fixture.invalid/v1", "fixture-not-a-real-key");
    id = store.create().conversation.id;
    store.update(id, { engineThreadId: "original-thread", draft: "  下一轮尚未发送\r\n完整保留。  ", draftAttachments: [{ id: "pending", name: "never-read.txt", path: path.join(temporary, "not-present.txt"), kind: "text", size: 12, sourceVersion: "pending" }] });
    store.saveMessage({ id: randomUUID(), conversationId: id, role: "user", text: "既有完整创作需求", status: "completed", createdAt: "" });
    store.saveMessage({ id: randomUUID(), conversationId: id, role: "assistant", text: "既有回复原文", status: "completed", createdAt: "" });
    store.saveGenerationPlan({ ...planFixture(), conversationId: id }, 0);
    rpc = new Rpc();
    const runtime = { root: () => path.join(temporary, "engine"), cwd: () => temporary, available: () => true, launch: () => rpc } as unknown as AiRuntime;
    ai = new AiDirectorService(store, runtime, ((_url: string, _key: string, server: AiToolServer) => { tools = server; return { start: async () => ({ baseUrl: "http://127.0.0.1:1/v1", token: "fixture" }), close: vi.fn() }; }) as any, undefined, null);
  });
  afterEach(async () => {
    vi.restoreAllMocks(); await ai.shutdown(); db.close();
    if (path.dirname(temporary) === os.tmpdir() && path.basename(temporary).startsWith("xinying-compaction-unit-")) fs.rmSync(temporary, { recursive: true, force: true });
  });
  const ready = async () => { await vi.waitFor(() => expect(rpc.request.mock.calls.some(([method]) => method === "thread/compact/start")).toBe(true)); };
  const receipt = () => {
    rpc.emit("notification", { method: "item/completed", params: { threadId: "original-thread", turnId: "compact-turn", item: { id: "compact-item", type: "contextCompaction" } } });
    rpc.emit("notification", { method: "turn/completed", params: { threadId: "original-thread", turn: { id: "compact-turn", status: "completed" } } });
  };
  const noReplay = () => expect(rpc.request.mock.calls.filter(([method]) => method === "turn/start" || method === "thread/start")).toHaveLength(0);
  it("preserves full history, draft/attachments and saved generation plan, using only the original native thread", async () => {
    const before = store.get(id), operation = ai.compactContext(id); await ready(); noReplay(); receipt(); await operation;
    const after = store.get(id); expect(after.conversation).toEqual(before.conversation); expect(after.generationPlan).toEqual(before.generationPlan);
    expect(after.messages.slice(0, before.messages.length)).toEqual(before.messages); expect(after.messages).toHaveLength(before.messages.length + 1);
    expect(after.messages.at(-1)).toMatchObject({ operation: "context-compaction", status: "completed" });
    expect(after.executions!.at(-1)).toMatchObject({ status: "completed", model: AI_MODEL, tools: [] });
    expect(rpc.request.mock.calls.find(([method]) => method === "thread/resume")?.[1]).toMatchObject({ threadId: "original-thread", model: AI_MODEL, sandbox: "read-only" });
    expect(db.db.prepare("SELECT count(*) AS n FROM jobs").get()).toEqual({ n: 0 });
    await expect(ai.retryReply(id, after.messages.at(-1)!.id)).rejects.toThrow();
  });
  it("rejects competing replies, configuration/skill changes, attachment changes and duplicate compactions", async () => {
    const operation = ai.compactContext(id); await ready();
    await expect(ai.compactContext(id)).rejects.toThrow("等待"); await expect(ai.send({ conversationId: id, text: "不能发送", skillName: null })).rejects.toThrow();
    expect(() => ai.configure({ baseUrl: "https://fixture.invalid/v1", apiKey: "fixture-changed-key" })).toThrow();
    await expect(ai.changeSkills(() => undefined)).rejects.toThrow();
    expect(() => ai.attachments.add(id, [])).toThrow(); receipt(); await operation; noReplay();
  });
  it("denies every MCP operation and native permission delegation during maintenance", async () => {
    const operation = ai.compactContext(id); await ready(); expect(tools.modelPolicy().names).toEqual([]);
    const source = vi.spyOn(ai.workspace, "readContent");
    const response = await tools.handle(new Request("http://127.0.0.1/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "read_file", arguments: { path: "never-read.txt" } } }) }));
    expect((await response.json() as any).result.isError).toBe(true); expect(source).not.toHaveBeenCalled();
    rpc.emit("serverRequest", { id: 72, method: "item/commandExecution/requestApproval", params: { threadId: "original-thread", turnId: "compact-turn" } });
    expect(rpc.respond).toHaveBeenCalledWith(72, expect.objectContaining({ decision: "decline" }));
    receipt(); await operation;
  });
  it.each(["owner-abort", "stop-button", "shutdown", "transport-close"])("drains %s without a normal turn or replay", async reason => {
    const before = store.getConversation(id), abort = new AbortController(); const operation = ai.compactContext(id, abort.signal); const failed = expect(operation).rejects.toThrow(); await ready();
    if (reason === "owner-abort") abort.abort();
    if (reason === "stop-button") await ai.interrupt(id);
    if (reason === "transport-close") rpc.emit("closed");
    if (reason === "shutdown") await ai.shutdown();
    await failed; expect(store.getConversation(id)).toEqual(before); expect(store.get(id).messages.at(-1)).toMatchObject({ operation: "context-compaction", status: "interrupted" });
    expect(store.get(id).executions!.at(-1)!.status).toBe("interrupted"); noReplay();
  });
  it("a cancelled pending host confirmation cannot interrupt an ordinary reply", async () => {
    store.update(id, { draftAttachments: [] }); await ai.send({ conversationId: id, text: "普通对话", skillName: null });
    const abort = new AbortController(); abort.abort(); await expect(ai.compactContext(id, abort.signal)).rejects.toThrow("停止");
    expect(rpc.close).not.toHaveBeenCalled(); expect(store.get(id).messages.at(-1)!.status).toBe("streaming");
    rpc.emit("notification", { method: "turn/completed", params: { threadId: "original-thread", turn: { id: "ordinary-turn", status: "completed" } } });
    expect(store.get(id).messages.at(-1)!.status).toBe("completed");
  });
  it("retains edits arriving while compacting and releases its lock on final persistence failure", async () => {
    const operation = ai.compactContext(id); await ready(); store.update(id, { title: "新片名", draft: "整理期间新输入" });
    const save = vi.spyOn(store, "saveMessage").mockImplementation(() => { throw Error("synthetic database failure"); }); receipt();
    await expect(operation).rejects.toThrow("database"); save.mockRestore();
    expect(store.getConversation(id)).toMatchObject({ title: "新片名", draft: "整理期间新输入" });
    const next = ai.compactContext(id); await ready(); receipt(); await next;
  });
  it("rejects missing native history before engine launch", async () => {
    store.update(id, { engineThreadId: null }); await expect(ai.compactContext(id)).rejects.toThrow("尚无"); expect(rpc.request).not.toHaveBeenCalled();
  });
});
