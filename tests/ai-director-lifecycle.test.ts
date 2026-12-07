import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { AiStore } from "../src/main/ai/store";
import { AiDirectorService } from "../src/main/ai/service";
import type { AiRuntime } from "../src/main/ai/runtime";
import type { AiToolServer } from "../src/main/ai/tool-server";
import type { AiModelRequestObserverFactory } from "../src/main/ai/execution";
import { AI_MODEL, type AiEvent } from "../src/shared/ai-contracts";

function deferred<T>() {
  let resolve!: (value: T) => void; let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject };
}

class FixtureRpc extends EventEmitter {
  turn = 0;
  startTurn: () => Promise<any> = async () => ({ turn: { id: `turn-${++this.turn}` } });
  stopTurn: () => Promise<any> = async () => ({});
  request = vi.fn(async (method: string) => {
    if (method === "model/list") return { data: [{ id: AI_MODEL, supportedReasoningEfforts: [{ reasoningEffort: "medium" }] }] };
    if (method === "thread/start") return { thread: { id: "thread-fixture" } };
    if (method === "turn/start") return this.startTurn();
    if (method === "turn/interrupt") return this.stopTurn();
    return {};
  });
  notify = vi.fn();
  close = vi.fn(() => { this.emit("closed"); this.emit("processClosed"); });
  waitForExit = vi.fn(async () => {});
  respond = vi.fn();
  rejectRequest = vi.fn();
  event(method: string, params: any) { this.emit("notification", { method, params: { threadId: "thread-fixture", ...params } }); }
  complete(id: string) { this.event("turn/completed", { turn: { id, status: "completed" } }); }
}

describe("director turn isolation, cancellation and connection lifecycle", () => {
  let root: string; let database: XinyingDatabase; let store: AiStore; let service: AiDirectorService;
  let rpc: FixtureRpc; let tools: AiToolServer; let id: string; let events: AiEvent[];
  let bridgeStart: () => Promise<{ baseUrl: string; token: string }>;
  let observe: AiModelRequestObserverFactory;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-lifecycle-")); database = new XinyingDatabase(path.join(root, "fixture.sqlite3"));
    store = new AiStore(database, { available: () => true, encrypt: value => value, decrypt: value => value });
    store.configure("https://fixture.invalid/v1", "fixture-not-a-real-key"); rpc = new FixtureRpc(); events = [];
    bridgeStart = async () => ({ baseUrl: "http://127.0.0.1:1/v1", token: "fixture" });
    const runtime = { root: () => path.join(root, "private-ai"), available: () => true, cwd: () => root, launch: () => rpc } as unknown as AiRuntime;
    service = new AiDirectorService(store, runtime, ((_url: string, _key: string, toolServer: AiToolServer, observer: AiModelRequestObserverFactory) => {
      observe = observer;
      tools = toolServer; return { start: () => bridgeStart(), close: vi.fn() };
    }) as any);
    service.on("event", event => events.push(structuredClone(event))); id = store.create().conversation.id;
  });
  afterEach(async () => {
    service.close(); database.close();
    if (path.dirname(root) === os.tmpdir() && path.basename(root).startsWith("xinying-ai-lifecycle-")) await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
  });
  const send = () => service.send({ conversationId: id, text: "继续创作", skillName: null });
  const last = () => store.get(id).messages.at(-1)!;
  const tool = async () => {
    const response = await tools.handle(new Request("http://127.0.0.1/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "read_file", arguments: { path: "script.docx" } } }) }));
    return (await response.json() as any).result;
  };

  it("distinguishes local AI operation activity from a resident idle engine", async () => {
    expect(service.status()).toMatchObject({ running: false, operationInProgress: false });
    const opening = deferred<{ baseUrl: string; token: string }>();
    bridgeStart = () => opening.promise;
    const pending = send();
    expect(service.status().operationInProgress).toBe(true);
    opening.resolve({ baseUrl: "http://127.0.0.1:1/v1", token: "fixture" });
    await pending;
    expect(service.status()).toMatchObject({ running: true, operationInProgress: true });
    rpc.complete("turn-1");
    expect(service.status()).toMatchObject({ running: true, operationInProgress: false });
    service.close();
    expect(service.status()).toMatchObject({ running: false, operationInProgress: false });
  });

  it("reports an interrupted AI operation as idle without another model request", async () => {
    await send(); expect(service.status().operationInProgress).toBe(true);
    await service.interrupt(id);
    expect(service.status().operationInProgress).toBe(false);
    expect(rpc.request.mock.calls.filter(call => call[0] === "turn/start")).toHaveLength(1);
  });

  it("publishes catalog capabilities and an idle engine exit without another request or turn", async () => {
    await send(); rpc.complete("turn-1");
    const ready = events.findLast(event => event.type === "status");
    expect(ready).toMatchObject({ type: "status", status: { running: true, supportedEfforts: ["medium"], modelVerified: false } });
    const calls = rpc.request.mock.calls.length; rpc.emit("closed");
    expect(events.findLast(event => event.type === "status")).toMatchObject({ status: { running: false, supportedEfforts: [], modelVerified: false } });
    expect(rpc.request).toHaveBeenCalledTimes(calls); expect(last().status).toBe("completed");
    expect(JSON.stringify(events.filter(event => event.type === "status"))).not.toContain("fixture-not-a-real-key");
  });
  it("wires the official capability reader into the actual active-turn tools without granting generation", async () => {
    service.close();
    const core = new XinyingService(database, createAppPaths(path.join(root, "core")));
    const project = core.createProject({ name: "官方能力测试", modelName: "Seedance 2.5 全能参考", mode: "reference-to-video",
      platformProjectId: "catalog", platformWorkspaceId: "team", platformUrl: "https://blueaivideo.com/avpAgent?projectId=remote&sessionId=session" });
    const runtime = { root: () => path.join(root, "private-ai"), available: () => true, cwd: () => root, launch: () => rpc } as unknown as AiRuntime;
    service = new AiDirectorService(store, runtime, ((_url: string, _key: string, value: AiToolServer) => {
      tools = value; return { start: () => bridgeStart(), close: vi.fn() };
    }) as any, core, null);
    id = store.create(project.id).conversation.id;
    const read = vi.fn(async (mode: string) => ({ source: "official-mcp" as const, mode: mode as "reference-to-video", models: [], inspirations: {} }));
    service.configureGenerationCapabilities(read);
    expect(() => service.configureGenerationCapabilities(read)).toThrow();
    await send(); expect(tools.modelPolicy().names).toContain("get_generation_options");
    const response = await tools.handle(new Request("http://127.0.0.1/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_generation_options", arguments: {} } }) }));
    const result = (await response.json() as any).result;
    expect(result.isError).not.toBe(true); expect(JSON.parse(result.content[0].text)).toMatchObject({ source: "official-mcp", mode: "reference-to-video", submissionApproved: false });
    expect(read).toHaveBeenCalledExactlyOnceWith("reference-to-video"); expect(core.listJobs()).toEqual([]); expect(store.generationPlan(id)).toBeNull();
    rpc.complete("turn-1"); expect(tools.modelPolicy().names).toEqual([]);
    expect(rpc.request.mock.calls.some(call => JSON.stringify(call).includes("get_generation_options"))).toBe(true);
  });
  it("publishes only actual verification changes and invalidates them on close, without replay", async () => {
    await send(); const request = observe()!; request.start(); request.event!({ streamDelta: false, modelMatched: true });
    rpc.complete("turn-1"); const before = events.filter(event => event.type === "status").length;
    request.finish({ status: "completed", elapsedMs: 1, usage: null });
    expect(events.findLast(event => event.type === "status")).toMatchObject({ status: { modelVerified: true } });
    expect(events.filter(event => event.type === "status")).toHaveLength(before + 1);
    request.finish({ status: "completed", elapsedMs: 1, usage: null }); expect(events.filter(event => event.type === "status")).toHaveLength(before + 1);
    service.close(); const after = events.filter(event => event.type === "status").length; service.close();
    expect(events.filter(event => event.type === "status")).toHaveLength(after);
    expect(events.findLast(event => event.type === "status")).toMatchObject({ status: { running: false, modelVerified: false, supportedEfforts: [] } });
    expect(rpc.request.mock.calls.filter(call => call[0] === "turn/start")).toHaveLength(1);
  });
  it("does not let a status snapshot mutate the engine's advertised effort options", async () => {
    await send(); service.status().supportedEfforts.push("made-up");
    expect(service.status().supportedEfforts).toEqual(["medium"]); rpc.complete("turn-1");
  });
  it("publishes saved and removed configuration without starting an engine or exposing its key", () => {
    service.configure({ baseUrl: "https://fixture.invalid/v1", apiKey: "another-fixture-not-a-real-key" });
    expect(events.findLast(event => event.type === "status")).toMatchObject({ status: { configured: true, maskedKey: "••••-key", running: false } });
    service.clearKey();
    expect(events.findLast(event => event.type === "status")).toMatchObject({ status: { configured: false, maskedKey: "", running: false, supportedEfforts: [] } });
    expect(rpc.request).not.toHaveBeenCalled(); expect(JSON.stringify(events)).not.toContain("another-fixture-not-a-real-key");
  });
  it("does not let an unavailable advisory status projection prevent stopping the active turn", async () => {
    await send(); vi.spyOn(service, "status").mockImplementationOnce(() => { throw Error("isolated status projection unavailable"); });
    expect(() => service.close()).not.toThrow(); expect(last().status).toBe("interrupted");
  });

  it("pairs newest-page snapshots with the unflushed streaming tail and a monotonic process-local watermark", async () => {
    await send(); const persisted = last(), writes = vi.spyOn(store, "saveMessage");
    rpc.event("item/agentMessage/delta", { turnId: "turn-1", delta: "尚未节流落盘" });
    expect(last().text).toBe("");
    const snapshot = service.conversation(id), delta = events.findLast(event => event.type === "delta")!;
    expect(snapshot.messages.at(-1)).toMatchObject({ id: persisted.id, text: "尚未节流落盘", status: "streaming" });
    expect(snapshot.eventSequence).toBe(delta.sequence); expect(delta).toMatchObject({ offset: 0, text: "尚未节流落盘" });
    expect(snapshot.activity?.stage).toBe("正在回复"); expect(writes).not.toHaveBeenCalled();
    rpc.event("item/agentMessage/delta", { turnId: "turn-1", delta: "，继续补写" });
    expect(events.findLast(event => event.type === "delta")).toMatchObject({ offset: "尚未节流落盘".length, text: "，继续补写" });
    expect(service.conversation(id).eventSequence).toBeGreaterThan(snapshot.eventSequence!);
    expect(snapshot.messages.at(-1)!.text).toBe("尚未节流落盘");
    rpc.complete("turn-1");
    expect(service.conversation(id)).toMatchObject({ activity: { stage: "回复完成", error: "" } });
    expect(last().text).toBe("尚未节流落盘，继续补写");
    const sequences = events.map(event => event.sequence!);
    expect(sequences.every((sequence, index) => Number.isSafeInteger(sequence) && (!index || sequence > sequences[index - 1]))).toBe(true);
  });
  it("does not overlay the active tail onto another chat or an older history page", async () => {
    for (let index = 0; index < 55; index++) store.saveMessage({ id: `history-${index}`, conversationId: id, role: "user", text: `历史${index}`, status: "completed", createdAt: "" });
    const other = store.create().conversation.id; await send();
    rpc.event("item/agentMessage/delta", { turnId: "turn-1", delta: "仅属于当前最新页" });
    const cursor = service.conversation(id).olderCursor!;
    expect(service.conversation(id, cursor).messages).toEqual(store.get(id, cursor).messages);
    expect(service.conversation(id, cursor).messages.some(message => message.status === "streaming")).toBe(false);
    expect(service.conversation(other).messages).toEqual([]); rpc.complete("turn-1");
  });
  it("keeps a snapshot's ephemeral error isolated and does not restart its watermark when an engine closes", async () => {
    await send(); rpc.event("model/rerouted", { turnId: "turn-1" });
    const snapshot = service.conversation(id), sequence = snapshot.eventSequence!;
    expect(snapshot.activity?.error).toContain("未接受自动降级"); snapshot.activity!.error = "不能修改后台状态";
    expect(service.conversation(id).activity?.error).toContain("未接受自动降级");
    service.close(); expect(service.conversation(id).eventSequence).toBeGreaterThanOrEqual(sequence);
  });

  it.each(["新的导演对话", "已经命名的对话"])("preserves an explicit title changed during asynchronous preparation from %s", async previous => {
    store.update(id, { title: previous, engineThreadId: "thread-fixture" });
    const wait = deferred<void>(), prepare = service.attachments.prepare.bind(service.attachments);
    const preparing = vi.spyOn(service.attachments, "prepare").mockImplementation(async (...args) => { const result = await prepare(...args); await wait.promise; return result; });
    const sending = send(); await vi.waitFor(() => expect(preparing).toHaveBeenCalledOnce());
    store.update(id, { title: "用户刚刚确认的新名称", draft: "本机草稿保持" }); wait.resolve(); await sending;
    expect(store.getConversation(id)).toMatchObject({ title: "用户刚刚确认的新名称", draft: "本机草稿保持" });
    expect(last().status).toBe("streaming"); rpc.complete("turn-1");
  });

  it.each(["turn", "prepare"])("preserves an identically rewritten persisted draft during %s even without a renderer to restore it", async phase => {
    store.update(id, { draft: "继续创作" });
    const waiting = deferred<void>(), entered = deferred<void>();
    if (phase === "turn") rpc.startTurn = async () => { entered.resolve(); await waiting.promise; return { turn: { id: "turn-1" } }; };
    else {
      const prepare = service.attachments.prepare.bind(service.attachments);
      vi.spyOn(service.attachments, "prepare").mockImplementation(async (...args) => { const result = await prepare(...args); entered.resolve(); await waiting.promise; return result; });
    }
    const sending = send(); await entered.promise;
    store.update(id, { draft: "" }); store.update(id, { draft: "继续创作" });
    waiting.resolve(); await sending;
    expect(store.getConversation(id).draft).toBe("继续创作");
    rpc.complete("turn-1");
  });
  it("does not use equal wall-clock timestamps to decide whether a newer identical draft was consumed", async () => {
    const timestamp = vi.spyOn(Date.prototype, "toISOString").mockReturnValue("2026-11-28T00:00:00.000Z");
    try {
      store.update(id, { draft: "继续创作" }); const waiting = deferred<void>(), entered = deferred<void>();
      rpc.startTurn = async () => { entered.resolve(); await waiting.promise; return { turn: { id: "turn-1" } }; };
      const sending = send(); await entered.promise;
      store.update(id, { draft: "继续创作" }); waiting.resolve(); await sending;
      expect(store.getConversation(id).draft).toBe("继续创作"); rpc.complete("turn-1");
    } finally { timestamp.mockRestore(); }
  });
  it("consumes an unchanged submitted draft even if its title or Skill metadata changes", async () => {
    store.update(id, { draft: "  继续创作\n" }); const waiting = deferred<void>(), entered = deferred<void>();
    rpc.startTurn = async () => { entered.resolve(); await waiting.promise; return { turn: { id: "turn-1" } }; };
    const sending = send(); await entered.promise;
    store.update(id, { title: "新片名", skillName: null }); waiting.resolve(); await sending;
    expect(store.getConversation(id)).toMatchObject({ draft: "", title: "新片名", skillName: null }); rpc.complete("turn-1");
  });
  it("keeps an older saved row's new identical edit without requiring an eager conversation migration", async () => {
    const old = { ...store.getConversation(id), draft: "继续创作" };
    delete (old as any).draftVersion; store.saveConversation(old);
    const waiting = deferred<void>(), entered = deferred<void>();
    rpc.startTurn = async () => { entered.resolve(); await waiting.promise; return { turn: { id: "turn-1" } }; };
    const sending = send(); await entered.promise;
    store.update(id, { draft: "继续创作" }); waiting.resolve(); await sending;
    expect(store.getConversation(id).draft).toBe("继续创作"); rpc.complete("turn-1");
  });
  it("consumes the sent attachments while keeping newer text and still rejecting attachment edits during a turn", async () => {
    const content = path.join(root, "content"); fs.mkdirSync(content);
    fs.writeFileSync(path.join(content, "first.txt"), "第一份参考"); fs.writeFileSync(path.join(content, "next.txt"), "下一份参考");
    service.workspace.grant(id, { root: content, mode: "read-only", cloudAnalysis: true, platformUpload: false });
    service.attachments.add(id, ["first.txt"]); store.update(id, { draft: "继续创作" });
    const sentId = store.getConversation(id).draftAttachments![0].id, waiting = deferred<void>(), entered = deferred<void>();
    rpc.startTurn = async () => { entered.resolve(); await waiting.promise; return { turn: { id: "turn-1" } }; };
    const sending = send(); await entered.promise;
    expect(() => service.attachments.add(id, ["next.txt"])).toThrow("停止 AI 回复");
    store.update(id, { draft: "继续创作" });
    waiting.resolve(); await sending;
    expect(store.getConversation(id)).toMatchObject({ draft: "继续创作", draftAttachments: [] });
    expect(store.get(id).messages.find(message => message.role === "user")!.attachments).toMatchObject([{ id: sentId }]);
    rpc.complete("turn-1");
  });

  it("blocks human brief changes while a turn is active without broadening any workspace grant", async () => {
    await send();
    expect(() => service.changeCreativeContext(id, { action: "configure", expectedRevision: 0, enabled: false })).toThrow("停止AI回复");
    expect(service.creativeContext.get(id).revision).toBe(0); expect(store.getConversation(id).workspace).toBeNull();
    rpc.complete("turn-1"); expect(service.changeCreativeContext(id, { action: "configure", expectedRevision: 0, enabled: false }).enabled).toBe(false);
  });
  it("shows current native compaction progress without accepting another turn's status or losing the brief", async () => {
    service.changeCreativeContext(id, { action: "confirm", expectedRevision: 0, enabled: true, content: { decisions: "保持此镜头", characters: "", shots: "", materials: "" } });
    await send();
    rpc.event("item/started", { turnId: "old", item: { type: "contextCompaction" } });
    expect(events.some(event => event.type === "stage" && event.label.includes("压缩"))).toBe(false);
    rpc.event("item/started", { turnId: "turn-1", item: { type: "contextCompaction" } });
    rpc.event("item/completed", { turnId: "turn-1", item: { type: "contextCompaction" } });
    expect(events.filter(event => event.type === "stage" && event.label.includes("压缩"))).toHaveLength(2);
    expect(service.creativeContext.get(id).confirmed?.content.decisions).toBe("保持此镜头"); rpc.complete("turn-1");
  });
  it("buffers early notifications, takes the receipt's turn ID and rejects stale completion or text", async () => {
    rpc.startTurn = async () => {
      rpc.event("turn/started", { turn: { id: "previous-turn" } });
      rpc.complete("previous-turn");
      rpc.event("item/agentMessage/delta", { turnId: "previous-turn", delta: "旧轮不能混入" });
      rpc.event("item/agentMessage/delta", { turnId: "actual-turn", delta: "正确的新回复" });
      rpc.complete("actual-turn"); return { turn: { id: "actual-turn" } };
    };
    await send(); expect(last()).toMatchObject({ status: "completed", text: "正确的新回复" });
    expect(service.status().modelVerified).toBe(false);
    service.close(); expect(service.status()).toMatchObject({ running: false, modelVerified: false });
  });

  it("does not mistake an engine completion for proof of the provider's fixed model", async () => {
    await send(); rpc.complete("turn-1");
    expect(last().status).toBe("completed");
    expect(service.status().modelVerified).toBe(false);
  });

  it.each(["missing-identity", "failed", "interrupted", "unknown"] as const)("does not verify the fixed model from a %s request", async evidence => {
    await send(); const request = observe()!; request.start();
    request.event?.({ streamDelta: true, modelMatched: evidence !== "missing-identity" });
    request.finish({ status: evidence === "missing-identity" ? "completed" : evidence, elapsedMs: 1, usage: null });
    rpc.complete("turn-1"); expect(service.status().modelVerified).toBe(false);
  });

  it("verifies only a started request's matching provider identity and complete receipt, including late HTTP closure", async () => {
    await send(); const request = observe()!; request.start();
    request.event?.({ streamDelta: true, modelMatched: true }); rpc.complete("turn-1");
    expect(service.status().modelVerified).toBe(false);
    request.finish({ status: "completed", elapsedMs: 2, usage: { input: 1, output: 1, cached: 0 } });
    expect(service.status().modelVerified).toBe(true);
    expect(service.status().verificationNote).toContain("服务端声明");
    service.close(); expect(service.status().modelVerified).toBe(false);
  });

  it("does not accept unstarted, duplicate or old-connection request evidence", async () => {
    await send(); const unstarted = observe()!, failed = observe()!, old = observe()!;
    const completed = { status: "completed" as const, elapsedMs: 1, usage: null };
    unstarted.event?.({ streamDelta: false, modelMatched: true }); unstarted.finish(completed);
    expect(service.status().modelVerified).toBe(false);
    failed.start(); failed.event?.({ streamDelta: false, modelMatched: true });
    failed.finish({ ...completed, status: "failed" }); failed.finish(completed);
    expect(service.status().modelVerified).toBe(false);
    old.start(); old.event?.({ streamDelta: false, modelMatched: true }); rpc.complete("turn-1");
    service.close(); await send(); old.finish(completed); rpc.complete("turn-2");
    expect(service.status().modelVerified).toBe(false);
  });

  it("ignores wrong or absent turn IDs for content, usage and completion", async () => {
    await send();
    rpc.event("item/agentMessage/delta", { turnId: "old", delta: "stale" });
    rpc.event("item/agentMessage/delta", { delta: "unknown" }); rpc.complete("old");
    rpc.event("thread/tokenUsage/updated", { turnId: "old", tokenUsage: { last: { inputTokens: 999 } } });
    expect(last()).toMatchObject({ status: "streaming", text: "" });
    rpc.event("thread/tokenUsage/updated", { turnId: "turn-1", tokenUsage: { last: { inputTokens: 10, outputTokens: 2 } } });
    rpc.event("item/agentMessage/delta", { turnId: "turn-1", delta: "本轮" }); rpc.complete("turn-1");
    expect(last()).toMatchObject({ status: "completed", text: "本轮" });
    // Native last/total are not per-user-turn accounting, even for the right turn.
    expect(store.get(id).executions?.at(-1)?.modelRequests).toMatchObject({ attempted: 0, input: { tokens: null }, output: { tokens: null }, cached: { tokens: null } });
  });
  it("persists per-request totals separately from native last/total and keeps late HTTP closure with its original turn", async () => {
    await send(); const first = last().id; const request = observe()!; request.start(); rpc.complete("turn-1");
    await send(); const second = last().id;
    request.finish({ status: "completed", elapsedMs: 50, usage: { input: 120, output: 30, cached: null } });
    rpc.event("thread/tokenUsage/updated", { turnId: "turn-2", tokenUsage: { last: { inputTokens: 9999 }, total: { inputTokens: 55555 } } });
    rpc.complete("turn-2");
    const records = store.get(id).executions!;
    expect(records.find(record => record.id === first)).toMatchObject({ status: "completed", modelRequests: { attempted: 1, completed: 1, input: { tokens: 120 } } });
    expect(records.find(record => record.id === second)).toMatchObject({ status: "completed", modelRequests: { attempted: 0, input: { tokens: null } } });
  });
  it("counts authoritative tool events once and excludes stale or unidentified turns", async () => {
    await send(); const item = { id: "tool-one", type: "mcpToolCall", server: "xinying_pro", tool: "read_file", status: "completed", durationMs: 15 };
    rpc.event("item/completed", { turnId: "old", item }); rpc.event("item/completed", { item });
    rpc.event("item/started", { turnId: "turn-1", item }); rpc.event("item/completed", { turnId: "turn-1", item }); rpc.event("item/completed", { turnId: "turn-1", item }); rpc.complete("turn-1");
    expect(store.get(id).executions![0].tools).toMatchObject([{ name: "read_file", calls: 1, completed: 1, elapsedMs: 15 }]);
  });

  it("aborts local tools before interrupt acknowledgement and rejects further tools", async () => {
    const stopping = deferred<any>(); rpc.stopTurn = () => stopping.promise;
    let signal: AbortSignal | undefined;
    vi.spyOn(service.workspace, "readContent").mockImplementation((_id, _path, _cloud, active) => new Promise((_resolve, reject) => {
      signal = active; active!.addEventListener("abort", () => reject(new Error("分析已取消")), { once: true });
    }));
    await send(); const pending = tool(); await vi.waitFor(() => expect(signal).toBeDefined());
    const interrupting = service.interrupt(id);
    expect(signal!.aborted).toBe(true); expect((await pending).isError).toBe(true);
    expect((await tool()).isError).toBe(true); expect(service.workspace.readContent).toHaveBeenCalledTimes(1);
    stopping.resolve({}); await interrupting; expect(last().status).toBe("interrupted");
    rpc.complete("turn-1"); expect(service.status().modelVerified).toBe(false);
    await send(); rpc.event("item/agentMessage/delta", { turnId: "turn-1", delta: "late" }); rpc.complete("turn-1");
    expect(last()).toMatchObject({ status: "streaming", text: "" }); rpc.complete("turn-2"); expect(last().status).toBe("completed");
  });

  it("does not let a rejected old startup close a newer active connection", async () => {
    const old = deferred<{ baseUrl: string; token: string }>(); let starts = 0;
    bridgeStart = () => ++starts === 1 ? old.promise : Promise.resolve({ baseUrl: "http://127.0.0.1:1/v1", token: "fixture" });
    const first = send().then(() => undefined, error => error);
    await vi.waitFor(() => expect(starts).toBe(1)); await service.interrupt(id);
    await send(); old.reject(new Error("旧连接失败")); expect(await first).toBeInstanceOf(Error);
    expect(rpc.close).not.toHaveBeenCalled(); expect(service.status().running).toBe(true);
    expect(last().status).toBe("streaming"); rpc.complete("turn-1"); expect(last().status).toBe("completed");
  });

  it("closes an engine that fails to acknowledge cancellation, without resubmission", async () => {
    await send(); rpc.stopTurn = async () => { throw new Error("fixture interrupt failed"); };
    await service.interrupt(id); expect(rpc.close).toHaveBeenCalledOnce();
    expect(last().status).toBe("interrupted"); expect(service.status()).toMatchObject({ running: false, modelVerified: false });
    expect(rpc.request.mock.calls.filter(call => call[0] === "turn/start")).toHaveLength(1);
  });
  it("waits for process release before reopening the same private profile", async () => {
    await send(); rpc.complete("turn-1");
    const exit = deferred<void>();
    rpc.close.mockImplementation(() => { rpc.emit("closed"); });
    rpc.waitForExit.mockImplementation(() => exit.promise);
    service.close();
    const restarting = send();
    await Promise.resolve(); await Promise.resolve();
    expect(rpc.request.mock.calls.filter(call => call[0] === "initialize")).toHaveLength(1);
    expect(service.status().running).toBe(false);
    rpc.emit("processClosed"); exit.resolve(); await restarting;
    expect(rpc.request.mock.calls.filter(call => call[0] === "initialize")).toHaveLength(2);
    rpc.complete("turn-2");
  });
  it("does not modify Skill files while a closed engine still holds the profile", async () => {
    await send(); rpc.complete("turn-1");
    const exit = deferred<void>(); const modify = vi.fn(() => "changed");
    rpc.close.mockImplementation(() => { rpc.emit("closed"); });
    rpc.waitForExit.mockImplementation(() => exit.promise);
    const changing = service.changeSkills(modify);
    await Promise.resolve(); expect(modify).not.toHaveBeenCalled();
    rpc.emit("processClosed"); exit.resolve(); expect(await changing).toBe("changed");
    expect(modify).toHaveBeenCalledOnce();
  });
  it("blocks Skill changes before touching a script that is awaiting native confirmation", async () => {
    const content = path.join(root, "script-fixture"); fs.mkdirSync(content);
    const file = path.join(content, "never.cjs"); fs.writeFileSync(file, "throw Error('NEVER EXECUTE');");
    service.workspace.grant(id, { root: content, mode: "full-access", cloudAnalysis: false, platformUpload: false });
    const approve = deferred<boolean>(); let approvalSignal: AbortSignal | undefined;
    service.workspace.setScriptConfirmation(async (_input, signal) => { approvalSignal = signal; return approve.promise; });
    const pending = service.workspace.runScript(id, { requestId: crypto.randomUUID(), path: file, expectedVersion: service.workspace.read(id, file).version!, args: [], timeoutMs: 1000 });
    await vi.waitFor(() => expect(approvalSignal).toBeDefined());
    const modify = vi.fn(() => "must not modify"); await expect(service.changeSkills(modify)).rejects.toThrow("准备、确认或运行");
    expect(modify).not.toHaveBeenCalled(); expect(approvalSignal!.aborted).toBe(false);
    approve.resolve(false); expect((await pending).status).toBe("cancelled");
    expect(await service.changeSkills(() => "safe after cancellation")).toBe("safe after cancellation");
  });
  it("keeps Skill maintenance exclusive after close and waits for its actual completion on shutdown", async () => {
    const operation = deferred<string>(); let entered = false;
    const changing = service.changeSkills(async () => { entered = true; return operation.promise; });
    await vi.waitFor(() => expect(entered).toBe(true)); service.close();
    await expect(send()).rejects.toThrow("已有 AI 回复"); await expect(service.changeSkills(() => "NEVER")).rejects.toThrow("管理技能");
    await expect(service.workspace.withScriptsIdle(async () => {})).rejects.toThrow("维护");
    let stopped = false; const stopping = service.shutdown().then(() => { stopped = true; });
    await Promise.resolve(); await Promise.resolve(); expect(stopped).toBe(false);
    operation.resolve("finished"); expect(await changing).toBe("finished"); await stopping; expect(stopped).toBe(true);
  });
  it("does not run a queued Skill operation if the app closes while waiting for the old engine", async () => {
    await send(); rpc.complete("turn-1"); const exit = deferred<void>(), modify = vi.fn();
    rpc.close.mockImplementation(() => { rpc.emit("closed"); }); rpc.waitForExit.mockImplementation(() => exit.promise);
    const changing = service.changeSkills(modify); const failed = expect(changing).rejects.toThrow("尚未修改文件");
    await Promise.resolve(); service.close(); rpc.emit("processClosed"); exit.resolve(); await failed; expect(modify).not.toHaveBeenCalled();
  });
  it("does not complete app shutdown before the engine AND local file operations release", async () => {
    await send();
    const exit = deferred<void>(); const files = deferred<void>();
    rpc.close.mockImplementation(() => { rpc.emit("closed"); });
    rpc.waitForExit.mockImplementation(() => exit.promise);
    vi.spyOn(service.workspace, "drainPending").mockImplementation(() => files.promise);
    let stopped = false;
    const stopping = service.shutdown().then(() => { stopped = true; });
    await Promise.resolve(); expect(last().status).toBe("interrupted"); expect(stopped).toBe(false);
    rpc.emit("processClosed"); exit.resolve(); await Promise.resolve(); await Promise.resolve();
    expect(stopped).toBe(false);
    files.resolve(); await stopping; expect(stopped).toBe(true);
  });
  it("rejects unauthorized attachment analysis before launching the engine and retains both drafts", async () => {
    const content = path.join(root, "content"); fs.mkdirSync(content); fs.writeFileSync(path.join(content, "script.txt"), "镜头脚本");
    service.workspace.grant(id, { root: content, mode: "read-only", cloudAnalysis: false, platformUpload: false });
    store.update(id, { draft: "分析附件" }); service.attachments.add(id, ["script.txt"]);
    await expect(service.send({ conversationId: id, text: "分析附件" })).rejects.toThrow("云端");
    expect(rpc.request).not.toHaveBeenCalled(); expect(store.getConversation(id)).toMatchObject({ draft: "分析附件", draftAttachments: [expect.objectContaining({ name: "script.txt" })] });
    expect(store.get(id).messages).toHaveLength(0);
    expect(store.get(id).executions).toMatchObject([{ status: "failed", stages: [{ name: "prepare" }], modelRequests: { attempted: 0, input: { tokens: null } } }]);
  });
  it("rechecks attachment sources after engine startup, without spending a model turn on changed files", async () => {
    const content = path.join(root, "content"); fs.mkdirSync(content); const file = path.join(content, "script.txt"); fs.writeFileSync(file, "镜头脚本");
    service.workspace.grant(id, { root: content, mode: "read-only", cloudAnalysis: true, platformUpload: false }); service.attachments.add(id, [file]);
    bridgeStart = async () => { fs.writeFileSync(file, "替换了附件"); return { baseUrl: "http://127.0.0.1:1/v1", token: "fixture" }; };
    await expect(service.send({ conversationId: id, text: "分析附件" })).rejects.toThrow("附件已变化");
    expect(rpc.request.mock.calls.some(call => call[0] === "turn/start")).toBe(false); expect(store.get(id).messages).toHaveLength(0);
  });
  it("waits for an interrupted attachment preparation to settle before closing SQLite", async () => {
    const content = path.join(root, "content"); fs.mkdirSync(content); fs.writeFileSync(path.join(content, "script.txt"), "脚本");
    service.workspace.grant(id, { root: content, mode: "read-only", cloudAnalysis: true, platformUpload: false }); service.attachments.add(id, ["script.txt"]);
    const reading = deferred<any>(); vi.spyOn(service.workspace, "readContent").mockImplementation(() => reading.promise);
    const sending = service.send({ conversationId: id, text: "分析附件" }).then(() => null, error => error);
    let stopped = false; const stopping = service.shutdown().then(() => { stopped = true; }); await Promise.resolve(); expect(stopped).toBe(false);
    reading.resolve({ path: path.join(content, "script.txt"), text: "不能发送" }); expect(await sending).toBeInstanceOf(Error); await stopping;
    expect(stopped).toBe(true); expect(rpc.request).not.toHaveBeenCalled(); expect(store.getConversation(id).draftAttachments).toHaveLength(1);
  });
});
