import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { AiStore } from "../src/main/ai/store";
import { AiRuntime } from "../src/main/ai/runtime";
import { AiDirectorService } from "../src/main/ai/service";
import { AiApiBridge } from "../src/main/ai/api-bridge";
import { AI_MODEL, type AiEvent } from "../src/shared/ai-contracts";
import { AI_FILE_TOOLS, AI_PLAN_TOOLS, AI_ATTACHMENT_TOOLS, AI_AUDIO_TOOLS, AI_CREATIVE_TOOLS } from "../src/main/ai/tool-server";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { AiMediaProcessor, resolveAiMediaBinary } from "../src/main/ai/media";
import { Worker } from "node:worker_threads";
import ts from "typescript";
import { AiDocumentParser } from "../src/main/ai/documents";
import { pdfFixture, wordFixture, workbookFixture } from "./fixtures/ai-documents";
import mediaFixtures from "./fixtures/ai-media.json";
import sharp from "sharp";
import { createHash, randomUUID } from "node:crypto";
import { AiAudioTranscription } from "../src/main/ai/audio-transcription";
import { preparedAudio } from "./fixtures/ai-prepared-audio";

let archivedVideoMediaAvailable = true;
try { resolveAiMediaBinary("ffmpeg"); resolveAiMediaBinary("ffprobe"); } catch { archivedVideoMediaAvailable = false; }

function completion(text: string, model: string | null = AI_MODEL) {
  const item = { id: "msg_fixture", type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] };
  const events = [
    { type: "response.created", response: { id: "resp_fixture", object: "response", status: "in_progress", output: [] } },
    { type: "response.output_item.added", output_index: 0, item: { ...item, status: "in_progress", content: [] } },
    { type: "response.output_text.delta", item_id: item.id, output_index: 0, content_index: 0, delta: text },
    { type: "response.output_item.done", output_index: 0, item },
    { type: "response.completed", response: { id: "resp_fixture", object: "response", status: "completed", ...(model === null ? {} : { model }), output: [item], usage: { input_tokens: 20, output_tokens: 5, total_tokens: 25, input_tokens_details: { cached_tokens: 0 } } } },
  ];
  return new Response(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
}
function fileCall(file: string) { return toolCall("read_file", { path: file }); }
function toolCall(name: string, args: unknown, callId = `call_${name}`) {
  const item = { id: "tool_fixture", type: "function_call", namespace: "mcp__xinying_pro", name, call_id: callId, arguments: JSON.stringify(args), status: "completed" };
  return new Response([
    { type: "response.created", response: { id: "resp_tool", object: "response", status: "in_progress", output: [] } },
    { type: "response.output_item.added", output_index: 0, item },
    { type: "response.output_item.done", output_index: 0, item },
    { type: "response.completed", response: { id: "resp_tool", object: "response", status: "completed", model: AI_MODEL, output: [item], usage: { input_tokens: 20, output_tokens: 5, total_tokens: 25 } } },
  ].map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
}

describe("bundled official engine, isolated fixture provider (no real API or charges)", () => {
  let root = ""; let database: XinyingDatabase | undefined; let service: AiDirectorService | undefined;
  afterEach(async () => {
    await service?.shutdown(); database?.close(); vi.restoreAllMocks();
    if (root && path.dirname(root) === os.tmpdir() && path.basename(root).startsWith("xinying-ai-engine-")) await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });
  it.each(["json", "sse"])("keeps HTTP 200 provider failure details out of actual engine state in %s without automatic replay", async mode => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-engine-")); database = new XinyingDatabase(path.join(root, "fixture.sqlite3"));
    const store = new AiStore(database, { available: () => true, encrypt: value => `fixture:${value}`, decrypt: value => value.slice(8) });
    const credential = "engine-error-fixture-NOT-A-REAL-CREDENTIAL", marker = "private-provider-failure-detail-391482";
    store.configure("https://fixture.invalid/v1", credential);
    const failure = { id: "resp_fixture_failure", object: "response", model: AI_MODEL, status: "failed", output: [],
      error: { code: "server_error", message: `${marker} ${credential}` }, usage: { input_tokens: 23, output_tokens: 2 } };
    const provider = vi.fn(async () => mode === "json" ? Response.json(failure) : new Response([
      { type: "response.created", response: { id: failure.id, object: "response", status: "in_progress", output: [] } },
      { type: "response.failed", response: failure },
    ].map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } }));
    const runtimeRoot = path.join(root, "private-ai");
    service = new AiDirectorService(store, new AiRuntime(runtimeRoot), (url, key, tools, observe) => new AiApiBridge(url, key, provider, tools, observe));
    const id = store.create().conversation.id;
    await service.send({ conversationId: id, text: "Synthetic error handling test; do not use tools.", skillName: null });
    await vi.waitFor(() => expect(store.get(id).messages.at(-1)?.status).toBe("failed"), { timeout: 30000 });
    await service.shutdown(); service = undefined;
    expect(provider).toHaveBeenCalledOnce();
    const detail = JSON.stringify(store.get(id));
    expect(detail.includes(credential)).toBe(false); expect(detail.includes(marker)).toBe(false);
    let files = 0;
    const inspect = (directory: string) => {
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const file = path.join(directory, entry.name);
        if (entry.isDirectory()) inspect(file);
        else {
          expect(entry.isFile()).toBe(true); files++;
          const bytes = fs.readFileSync(file);
          expect(bytes.includes(Buffer.from(credential))).toBe(false); expect(bytes.includes(Buffer.from(marker))).toBe(false);
        }
      }
    };
    inspect(runtimeRoot); expect(files).toBeGreaterThan(0);
  }, 45000);
  it("retries a failed reply through the actual bundled engine without consuming the next draft or reattaching its files", async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-engine-")); database = new XinyingDatabase(path.join(root, "fixture.sqlite3"));
    const store = new AiStore(database, { available: () => true, encrypt: value => `fixture:${value}`, decrypt: value => value.slice(8) });
    store.configure("https://fixture.invalid/v1", "fixture-only-not-a-user-key"); const requests: any[] = [];
    const provider = vi.fn(async (_url: string | URL | Request, options?: RequestInit) => {
      requests.push(JSON.parse(String(options?.body)));
      return requests.length === 1 ? Response.json({ error: { message: "isolated rejected first reply", type: "invalid_request_error", code: "invalid_api_key" } }, { status: 401 }) : completion("基于原对话重新回答；没有重新执行工具。");
    });
    service = new AiDirectorService(store, new AiRuntime(path.join(root, "private-ai")), (url, key, tools) => new AiApiBridge(url, key, provider, tools));
    const id = store.create().conversation.id; await service.send({ conversationId: id, text: "请构思一段宣传片，不使用任何工具。", skillName: null });
    await vi.waitFor(() => expect(store.get(id).messages.at(-1)?.status).toBe("failed"), { timeout: 30000 });
    const original = store.get(id).messages.at(-1)!, thread = store.getConversation(id).engineThreadId;
    store.update(id, { draft: "  下一条保留\r\n", draftAttachments: [{ id: "next-file", name: "next.txt", path: path.join(root, "must-not-read.env"), kind: "text", size: 1, sourceVersion: "pending" }] });
    const pending = store.getConversation(id); await service.retryReply(id, original.id);
    await vi.waitFor(() => expect(store.get(id).messages.at(-1)?.status).toBe("completed"), { timeout: 30000 });
    expect(store.getConversation(id)).toMatchObject({ engineThreadId: thread, draft: pending.draft, draftVersion: pending.draftVersion, draftAttachments: pending.draftAttachments });
    expect(store.get(id).messages[1]).toEqual(original); expect(store.get(id).messages[2].replyRetryOf).toBe(original.id);
    expect(requests).toHaveLength(2); expect(requests.every(request => request.model === AI_MODEL)).toBe(true);
    expect(requests[0].input.some((item: any) => item.type === "additional_tools")).toBe(true);
    expect(requests[1].tools).toEqual([]); expect(requests[1].tool_choice).toBe("none");
    expect(requests[1].input.filter((item: any) => item.type === "additional_tools")).toEqual([]);
    expect(JSON.stringify(requests[1])).not.toContain("must-not-read.env"); expect(store.get(id).messages.at(-1)!.text).toContain("没有重新执行工具");
  }, 70000);
  it("does not append an unchanged automatic Skill body on every turn of the same live thread", async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-engine-"));
    database = new XinyingDatabase(path.join(root, "fixture.sqlite3"));
    const store = new AiStore(database, { available: () => true, encrypt: value => `fixture:${value}`, decrypt: value => value.slice(8) });
    store.configure("https://fixture.invalid/v1", "fixture-only-not-a-user-key");
    const marker = "AUTOMATIC_SKILL_BODY_CONTEXT_462819";
    const source = path.join(root, "fixture-skill"); fs.mkdirSync(source);
    fs.writeFileSync(path.join(source, "SKILL.md"), `---\nname: seedance-20\ndescription: Synthetic context retention test\n---\n${marker}\nRead references only when needed.\n${"Preserve approved framing, colors, timing and reference identities without inventing new permissions.\n".repeat(100)}`);
    const requests: any[] = [];
    const provider = vi.fn(async (_url: string | URL | Request, options?: RequestInit) => {
      const body = JSON.parse(String(options?.body)); requests.push(body); return completion(`隔离上下文回复${requests.length}`);
    });
    service = new AiDirectorService(store, new AiRuntime(path.join(root, "private-ai")), (url, key, tools, observe) => new AiApiBridge(url, key, provider, tools, observe));
    const installed = service.skillManager.importDirectory(source);
    const id = store.create().conversation.id;
    for (const text of ["第一轮保留陶瓷杯的颜色与构图。", "第二轮仅调整蒸汽，保留上轮决策。", "第三轮只整理已有决定，不读取其他资料。 "]) {
      await service.send({ conversationId: id, text });
      await vi.waitFor(() => expect(store.get(id).messages.at(-1)?.status).toBe("completed"), { timeout: 30000 });
    }
    expect(requests).toHaveLength(3);
    const occurrences = requests.map(body => JSON.stringify(body.input).split(marker).length - 1);
    expect(occurrences).toEqual([1, 1, 1]);
    expect(JSON.stringify(requests[2].input)).toContain("第一轮保留陶瓷杯的颜色与构图。");
    expect(JSON.stringify(requests[2].input)).toContain("隔离上下文回复1");
    expect(store.get(id).messages).toHaveLength(6);
    expect(requests.every(body => body.model === AI_MODEL)).toBe(true);
    await service.send({ conversationId: id, text: "$seedance-20 明确重新载入技能，保留第一轮决定。" });
    await vi.waitFor(() => expect(store.get(id).messages.at(-1)?.status).toBe("completed"), { timeout: 30000 });
    expect(JSON.stringify(requests[3].input).split(marker).length - 1).toBe(2);
    const updatedMarker = "UPDATED_SKILL_BODY_CONTEXT_957316", original = fs.readFileSync(installed.path, "utf8");
    fs.writeFileSync(installed.path, original.replace(marker, updatedMarker));
    for (const text of ["使用更新后的完整技能继续。", "沿用新版本，仅整理决定。 "]) {
      await service.send({ conversationId: id, text });
      await vi.waitFor(() => expect(store.get(id).messages.at(-1)?.status).toBe("completed"), { timeout: 30000 });
    }
    expect(requests.slice(4).map(body => JSON.stringify(body.input).split(updatedMarker).length - 1)).toEqual([1, 1]);
    service.close();
    await service.send({ conversationId: id, text: "新进程恢复原对话，需要重新完整加载。" });
    await vi.waitFor(() => expect(store.get(id).messages.at(-1)?.status).toBe("completed"), { timeout: 30000 });
    expect(JSON.stringify(requests[6].input).split(updatedMarker).length - 1).toBe(2);
    expect(JSON.stringify(requests[6].input)).toContain("第一轮保留陶瓷杯的颜色与构图。");
    expect(store.get(id).messages).toHaveLength(14);
    expect(fs.readFileSync(path.join(source, "SKILL.md"), "utf8")).toBe(original);
  }, 100000);
  it("initializes, streams and resumes the same thread across independent engine processes", async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-engine-"));
    database = new XinyingDatabase(path.join(root, "fixture.sqlite3"));
    const store = new AiStore(database, { available: () => true, encrypt: value => `fixture:${value}`, decrypt: value => value.slice(8) });
    store.configure("https://fixture.invalid/v1", "fixture-only-not-a-user-key");
    const requests: any[] = [];
    const provider = vi.fn(async (_url: string | URL | Request, options?: RequestInit) => {
      const body = JSON.parse(String(options?.body)); requests.push(body); return completion(requests.length === 1 ? "你好，导演。" : "我记得上一次创作。");
    });
    const runtime = new AiRuntime(path.join(root, "private-ai")); expect(runtime.available()).toBe(true);
    let runtimeRpc: ReturnType<AiRuntime["launch"]> | undefined;
    const launch = runtime.launch.bind(runtime);
    vi.spyOn(runtime, "launch").mockImplementation(connection => { runtimeRpc = launch(connection); return runtimeRpc; });
    service = new AiDirectorService(store, runtime, (url, key, tools, observe) => new AiApiBridge(url, key, provider, tools, observe));
    const events: AiEvent[] = []; service.on("event", event => events.push(structuredClone(event)));
    const detail = store.create();
    await service.send({ conversationId: detail.conversation.id, text: "你好" });
    await vi.waitFor(() => expect(store.get(detail.conversation.id).messages.at(-1)?.status).toBe("completed"), { timeout: 30000 });
    const threadId = store.get(detail.conversation.id).conversation.engineThreadId;
    expect(threadId).toBeTruthy(); expect(service.status().modelVerified).toBe(true);
    expect(events.some(event => event.type === "status" && event.status.running && event.status.supportedEfforts.length > 0 && !event.status.modelVerified)).toBe(true);
    expect(events.findLast(event => event.type === "status")).toMatchObject({ status: { running: true, modelVerified: true, supportedEfforts: service.status().supportedEfforts } });
    expect(store.get(detail.conversation.id).messages.at(-1)?.text).toContain("你好，导演。");
    expect(events.some(event => event.type === "delta")).toBe(true);
    service.close();
    expect(service.status().modelVerified).toBe(false);
    expect(events.findLast(event => event.type === "status")).toMatchObject({ status: { running: false, supportedEfforts: [], modelVerified: false } });
    await service.send({ conversationId: detail.conversation.id, text: "继续之前的创作" });
    await vi.waitFor(() => expect(store.get(detail.conversation.id).messages.at(-1)?.status).toBe("completed"), { timeout: 30000 });
    expect(store.get(detail.conversation.id).conversation.engineThreadId).toBe(threadId);
    expect(store.get(detail.conversation.id).messages).toHaveLength(4);
    expect(requests).toHaveLength(2);
    // Inspect the actual resumed thread's connection, not an independent
    // process-global MCP manager. App Server documents threadId as the way to
    // reuse this thread's connections; all existing tool assertions remain.
    const mcpStatus = await runtimeRpc!.request("mcpServerStatus/list", { threadId });
    const mcpSummary = mcpStatus.data.map((item: any) => ({ name: item.name, error: item.toolsError, names: Object.keys(item.tools ?? {}) }));
    expect(mcpSummary, JSON.stringify(mcpSummary)).toEqual([{ name: "xinying_pro", error: null, names: expect.arrayContaining(["read_file"]) }]);
    const definitions = requests[0].input.filter((item: any) => item.type === "additional_tools").flatMap((item: any) => item.tools);
    expect(definitions).toHaveLength(1); expect(definitions[0].name).toBe("mcp__xinying_pro"); expect(definitions[0].tools.map((tool: any) => tool.name).sort()).toEqual([...AI_FILE_TOOLS, ...AI_ATTACHMENT_TOOLS, ...AI_AUDIO_TOOLS, ...AI_CREATIVE_TOOLS].sort());
    expect(requests.every(value => value.model === AI_MODEL && value.tools.every((tool: any) => tool.name.startsWith("mcp__xinying_pro__")))).toBe(true);
    expect(JSON.stringify(requests)).not.toContain("fixture-only-not-a-user-key");
    expect(fs.existsSync(path.join(root, "private-ai", "engine", "auth.json"))).toBe(false);
    // The isolated runtime must not discover/sync the host's plugin markets.
    // Such git children inherit stdio and used to keep the profile locked after
    // the native parent had exited. Do not mask this by lengthening teardown.
    const staging = path.join(root, "private-ai", "engine", ".tmp", ".staging");
    expect(fs.existsSync(staging) ? fs.readdirSync(staging).filter(name => name.startsWith("marketplace-")) : []).toEqual([]);
  }, 70000);
  it("reopens SQLite and a new private engine, preserving real engine history, the selected Skill, creative decisions and an unsent draft", async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-engine-"));
    const databasePath = path.join(root, "fixture.sqlite3"), privateRoot = path.join(root, "private-ai"), content = path.join(root, "content");
    fs.mkdirSync(content); fs.writeFileSync(path.join(content, "reference.txt"), "PERSISTED_ATTACHMENT_CONTENT_MARKER");
    const source = path.join(root, "selected-skill"); fs.mkdirSync(path.join(source, "references"), { recursive: true });
    fs.writeFileSync(path.join(source, "SKILL.md"), "---\nname: seedance-20\ndescription: Isolated persistence fixture, not the actual Seedance package\n---\nPERSISTED_SELECTED_SKILL_MARKER\n[guide](references/guide.md)\n");
    fs.writeFileSync(path.join(source, "references/guide.md"), "PERSISTED_SKILL_RESOURCE_MARKER\n");
    const codec = { available: () => true, encrypt: (value: string) => `fixture:${value}`, decrypt: (value: string) => value.slice(8) };
    const requests: any[] = [], rpcRequests: Array<{ process: number; method: string; params: any }> = [];
    let launched = 0, closed = 0;
    const provider = vi.fn(async (_url: string | URL | Request, options?: RequestInit) => {
      requests.push(JSON.parse(String(options?.body)));
      if (requests.length === 2) return toolCall("read_file", { path: path.join(privateRoot, "engine/skills/seedance-20/references/guide.md") });
      return completion(requests.length === 1 ? "PERSISTED_FIRST_REPLY_MARKER" : "PERSISTED_CONTINUATION_REPLY_MARKER");
    });
    const open = () => {
      database = new XinyingDatabase(databasePath); const store = new AiStore(database, codec), runtime = new AiRuntime(privateRoot);
      const launch = runtime.launch.bind(runtime);
      vi.spyOn(runtime, "launch").mockImplementation(connection => {
        const rpc = launch(connection), process = ++launched, request = rpc.request.bind(rpc);
        rpc.once("processClosed", () => { closed++; });
        vi.spyOn(rpc, "request").mockImplementation((method, params, timeout) => { rpcRequests.push({ process, method, params }); return request(method, params, timeout); });
        return rpc;
      });
      service = new AiDirectorService(store, runtime, (url, key, tools, observe) => new AiApiBridge(url, key, provider, tools, observe));
      return store;
    };
    let store = open(); store.configure("https://fixture.invalid/v1", "fixture-only-not-a-user-key");
    service!.skillManager.importDirectory(source); const id = store.create().conversation.id;
    store.update(id, { skillName: "seedance-20", title: "跨重启导演对话" });
    service!.workspace.grant(id, { root: content, mode: "read-only", cloudAnalysis: true, platformUpload: false });
    service!.changeCreativeContext(id, { action: "confirm", expectedRevision: 0, enabled: true, content: { decisions: "PERSISTED_CREATIVE_DECISION_MARKER", characters: "角色A穿红衣", shots: "镜头连续", materials: "参考顺序不变" } });
    service!.attachments.add(id, ["reference.txt"]);
    await service!.send({ conversationId: id, text: "PERSISTED_FIRST_USER_MARKER" });
    await vi.waitFor(() => expect(store.get(id).messages.at(-1)?.status).toBe("completed"), { timeout: 30_000 });
    store.update(id, { draft: "  NEXT_UNSENT_DRAFT_MARKER\r\n保留原样  " });
    const before = store.get(id), brief = service!.creativeContext.get(id), thread = before.conversation.engineThreadId!;
    const original = fs.readFileSync(path.join(content, "reference.txt"));
    await service!.shutdown(); expect(closed).toBe(1); database!.close(); database = undefined;
    store = open();
    expect(launched).toBe(1); expect(service!.status().modelVerified).toBe(false);
    expect(store.get(id)).toEqual(before); expect(service!.creativeContext.get(id)).toEqual(brief);
    expect(service!.skillManager.get("seedance-20").enabled).toBe(true);
    expect(fs.readFileSync(path.join(path.dirname(service!.skillManager.get("seedance-20").path), "references/guide.md"), "utf8")).toContain("PERSISTED_SKILL_RESOURCE_MARKER");
    await service!.send({ conversationId: id, text: "PERSISTED_CONTINUATION_USER_MARKER" });
    await vi.waitFor(() => expect(store.get(id).messages.at(-1)?.status).toBe("completed"), { timeout: 30_000 });
    expect(launched).toBe(2); expect(requests).toHaveLength(3);
    expect(store.getConversation(id)).toMatchObject({ engineThreadId: thread, title: before.conversation.title, skillName: "seedance-20", workspace: before.conversation.workspace, draft: before.conversation.draft, draftVersion: before.conversation.draftVersion });
    expect(store.get(id).messages.slice(0, 2)).toEqual(before.messages); expect(store.get(id).messages).toHaveLength(4);
    const sent = JSON.stringify(requests[1]);
    for (const marker of ["PERSISTED_FIRST_USER_MARKER", "PERSISTED_FIRST_REPLY_MARKER", "PERSISTED_ATTACHMENT_CONTENT_MARKER", "PERSISTED_SELECTED_SKILL_MARKER", "PERSISTED_CREATIVE_DECISION_MARKER", "PERSISTED_CONTINUATION_USER_MARKER"]) expect(sent).toContain(marker);
    expect(sent).not.toContain("NEXT_UNSENT_DRAFT_MARKER");
    expect(JSON.stringify(requests[2].input.filter((item: any) => item.type === "function_call_output"))).toContain("PERSISTED_SKILL_RESOURCE_MARKER");
    expect(rpcRequests.filter(item => item.process === 2 && item.method === "thread/start")).toEqual([]);
    expect(rpcRequests.filter(item => item.process === 2 && item.method === "thread/resume")).toMatchObject([{ params: { threadId: thread, model: AI_MODEL, modelProvider: "xinying_pro", excludeTurns: true } }]);
    expect(requests.every(request => request.model === AI_MODEL)).toBe(true); expect(service!.status().modelVerified).toBe(true);
    expect((database!.db.prepare("SELECT count(*) AS count FROM jobs").get() as { count: number }).count).toBe(0);
    expect(fs.readFileSync(path.join(content, "reference.txt"))).toEqual(original);
    expect(fs.readFileSync(path.join(source, "references/guide.md"), "utf8")).toBe("PERSISTED_SKILL_RESOURCE_MARKER\n");
    await service!.shutdown(); expect(closed).toBe(2);
  }, 70_000);
  it("keeps a real native reply unverified when the provider omits its model identity", async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-engine-")); database = new XinyingDatabase(path.join(root, "fixture.sqlite3"));
    const store = new AiStore(database, { available: () => true, encrypt: value => `fixture:${value}`, decrypt: value => value.slice(8) });
    store.configure("https://fixture.invalid/v1", "fixture-only-not-a-user-key");
    const provider = vi.fn(async () => completion("回复完成不是指定模型身份的证据。", null));
    service = new AiDirectorService(store, new AiRuntime(path.join(root, "private-ai")), (url, key, tools, observe) => new AiApiBridge(url, key, provider, tools, observe));
    const id = store.create().conversation.id; await service.send({ conversationId: id, text: "仅回复，不使用工具。", skillName: null });
    await vi.waitFor(() => expect(store.get(id).messages.at(-1)?.status).toBe("completed"), { timeout: 30_000 });
    expect(provider).toHaveBeenCalledOnce(); expect(service.status().modelVerified).toBe(false);
    expect(store.get(id).executions?.at(-1)?.modelRequests).toMatchObject({ attempted: 1, completed: 1, input: { tokens: 20 } });
  }, 70_000);
  it.each(["metadata", "nested", "missing-root"])("keeps the actual engine usable with a %s damaged Skill and still loads a selected healthy Skill", async damage => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-engine-"));
    database = new XinyingDatabase(path.join(root, "fixture.sqlite3"));
    const store = new AiStore(database, { available: () => true, encrypt: value => `fixture:${value}`, decrypt: value => value.slice(8) });
    store.configure("https://fixture.invalid/v1", "fixture-only-not-a-user-key");
    const requests: any[] = [], provider = vi.fn(async (_url: string | URL | Request, options?: RequestInit) => {
      requests.push(JSON.parse(String(options?.body))); return completion("隔离技能链路正常。");
    });
    const runtime = new AiRuntime(path.join(root, "private-ai")); let closingRejections = 0;
    if (damage === "missing-root") {
      const launch = runtime.launch.bind(runtime);
      vi.spyOn(runtime, "launch").mockImplementation(connection => {
        const rpc = launch(connection), request = rpc.request.bind(rpc);
        vi.spyOn(rpc, "request").mockImplementation((method, params: any, timeout) => {
          // Reproduce the native close-notification/registry-removal race
          // deterministically, while all later RPCs use the real engine.
          if (method === "thread/resume" && closingRejections++ === 0) return Promise.reject(Error(`thread ${params.threadId} is closing; retry thread/resume after the thread is closed`));
          return request(method, params, timeout);
        });
        return rpc;
      });
    }
    service = new AiDirectorService(store, runtime, (url, key, tools) => new AiApiBridge(url, key, provider, tools));
    const source = path.join(root, "source"); fs.mkdirSync(path.join(source, "skills/camera"), { recursive: true });
    fs.writeFileSync(path.join(source, "SKILL.md"), "---\nname: seedance-20\ndescription: fixture only\n---\nDAMAGED_SKILL_PRIVATE_MARKER\n");
    fs.writeFileSync(path.join(source, "skills/camera/SKILL.md"), "---\nname: camera-fixture\ndescription: fixture only\n---\nDAMAGED_CHILD_PRIVATE_MARKER\n");
    const installed = service.skillManager.importDirectory(source), directory = path.dirname(installed.path);
    if (damage === "metadata") fs.writeFileSync(installed.path, "DAMAGED_SKILL_PRIVATE_MARKER");
    if (damage === "nested") fs.writeFileSync(path.join(directory, "skills/camera/SKILL.md"), "DAMAGED_CHILD_PRIVATE_MARKER");
    if (damage === "missing-root") fs.unlinkSync(installed.path);
    const healthy = path.join(root, "healthy"); fs.mkdirSync(healthy);
    fs.writeFileSync(path.join(healthy, "SKILL.md"), "---\nname: healthy-fixture\ndescription: Healthy isolated instructions\n---\nHEALTHY_SELECTED_SKILL_MARKER\n");
    service.skillManager.importDirectory(healthy);
    expect(service.skillManager.list().find(skill => skill.name === "seedance-20")).toMatchObject({ enabled: false, loadError: expect.any(String) });
    const id = store.create().conversation.id;
    await expect(service.send({ conversationId: id, text: "不读取损坏技能，正常对话。", skillName: "seedance-20" })).rejects.toThrow();
    expect(requests).toHaveLength(0); expect(store.get(id).messages).toEqual([]);
    await service.send({ conversationId: id, text: "这次不使用技能。", skillName: null });
    await vi.waitFor(() => expect(store.get(id).messages.at(-1)?.status).toBe("completed"), { timeout: 30_000 });
    await service.send({ conversationId: id, text: "使用已选的健康技能。", skillName: "healthy-fixture" });
    await vi.waitFor(() => expect(store.get(id).messages.at(-1)?.status).toBe("completed"), { timeout: 30_000 });
    expect(requests).toHaveLength(2); expect(requests.every(request => request.model === AI_MODEL)).toBe(true);
    if (damage === "missing-root") expect(closingRejections).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(requests[1])).toContain("HEALTHY_SELECTED_SKILL_MARKER");
    expect(JSON.stringify(requests)).not.toMatch(/DAMAGED_(?:SKILL|CHILD)_PRIVATE_MARKER/);
    expect(fs.readFileSync(path.join(source, "SKILL.md"), "utf8")).toContain("DAMAGED_SKILL_PRIVATE_MARKER");
  }, 70_000);
  it("loads an explicitly restored Skill in the real private engine, without its original folder or implicit enable", async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-engine-")); database = new XinyingDatabase(path.join(root, "fixture.sqlite3"));
    const store = new AiStore(database, { available: () => true, encrypt: value => `fixture:${value}`, decrypt: value => value.slice(8) });
    store.configure("https://fixture.invalid/v1", "fixture-only-not-a-user-key");
    const requests: any[] = [], provider = vi.fn(async (_url: string | URL | Request, options?: RequestInit) => {
      requests.push(JSON.parse(String(options?.body))); return completion("已读取恢复的隔离技能。");
    });
    service = new AiDirectorService(store, new AiRuntime(path.join(root, "private-ai")), (url, key, tools) => new AiApiBridge(url, key, provider, tools));
    const source = path.join(root, "source"); fs.mkdirSync(source);
    fs.writeFileSync(path.join(source, "SKILL.md"), "---\nname: restored-fixture\ndescription: Restored isolated Skill\n---\nRESTORED_SKILL_INSTRUCTIONS_MARKER\n");
    service.skillManager.importDirectory(source); service.skillManager.setEnabled("restored-fixture", false); service.skillManager.remove("restored-fixture");
    fs.renameSync(source, path.join(root, "original-moved")); const version = service.skillManager.listBackups().items[0].versionId!;
    const preview = service.skillManager.inspectBackup("restored-fixture", version), approve = vi.fn(async () => true);
    await service.restoreSkillBackup("restored-fixture", version, preview.token!, approve); expect(approve).toHaveBeenCalledOnce();
    const id = store.create().conversation.id;
    await expect(service.send({ conversationId: id, text: "不能自动启用", skillName: "restored-fixture" })).rejects.toThrow(); expect(requests).toHaveLength(0);
    await service.changeSkills(() => service!.skillManager.setEnabled("restored-fixture", true));
    await service.send({ conversationId: id, text: "使用我已恢复并启用的技能。", skillName: "restored-fixture" });
    await vi.waitFor(() => expect(store.get(id).messages.at(-1)?.status).toBe("completed"), { timeout: 30_000 });
    expect(requests).toHaveLength(1); expect(requests[0].model).toBe(AI_MODEL); expect(JSON.stringify(requests[0])).toContain("RESTORED_SKILL_INSTRUCTIONS_MARKER");
    expect(fs.existsSync(source)).toBe(false); expect(fs.readFileSync(path.join(root, "original-moved/SKILL.md"), "utf8")).toContain("RESTORED_SKILL_INSTRUCTIONS_MARKER");
  }, 70_000);
  it("passes selected text and image attachments through the real engine without original-path or permission bypass", async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-engine-")); const content = path.join(root, "content"); fs.mkdirSync(content);
    fs.writeFileSync(path.join(content, "script.txt"), "附件脚本：产品在窗边，保持人物身份。");
    const sharp = (await import("sharp")).default;
    const original = await sharp({ create: { width: 60, height: 90, channels: 3, background: "#468092" } }).png().toBuffer();
    fs.writeFileSync(path.join(content, "reference.png"), original);
    database = new XinyingDatabase(path.join(root, "fixture.sqlite3"));
    const store = new AiStore(database, { available: () => true, encrypt: x => `fixture:${x}`, decrypt: x => x.slice(8) }); store.configure("https://fixture.invalid/v1", "fixture-only-not-a-user-key");
    const bodies: any[] = []; let savedMessage: ReturnType<AiStore["message"]> | undefined; let providerError: unknown;
    const resultFor = (body: any, name: string) => body.input.filter((item: any) => item.type === "function_call_output" && item.call_id === `call_${name}`)
      .flatMap((item: any) => item.output).map((item: any) => { try { return JSON.parse(item.text); } catch { return null; } }).find((item: any) => item !== null);
    const provider = vi.fn(async (_url: string | URL | Request, options?: RequestInit) => {
      try {
      const body = JSON.parse(String(options?.body)); bodies.push(body);
      if (bodies.length === 2) return toolCall("list_chat_attachments", {});
      if (bodies.length === 3) {
        const listing = resultFor(body, "list_chat_attachments"); expect(listing.attachments).toHaveLength(2);
        expect(listing.attachments.map((item: any) => item.messageId)).toEqual([savedMessage!.id, savedMessage!.id]);
        const text = listing.attachments.find((item: any) => item.name === "script.txt");
        return toolCall("read_chat_attachment", { messageId: text.messageId, attachmentId: text.attachmentId });
      }
      if (bodies.length === 4) {
        const snapshot = resultFor(body, "read_chat_attachment"); expect(snapshot).toMatchObject({ source: "archive", text: expect.stringContaining("附件脚本"), readyForEdit: false });
        expect(JSON.stringify(snapshot)).not.toContain("ai-chat-attachments");
        return toolCall("read_chat_attachment", { messageId: savedMessage!.id, attachmentId: savedMessage!.attachments![1].id }, "call_archived_image");
      }
      if (bodies.length === 5) {
        const output = body.input.filter((item: any) => item.type === "function_call_output" && item.call_id === "call_archived_image").flatMap((item: any) => item.output);
        const pixels = output.filter((item: any) => item.type === "input_image"); expect(pixels).toHaveLength(1);
        expect(pixels[0].image_url).toMatch(/^data:image\/jpeg;base64,/); expect(pixels[0].image_url).not.toContain(original.toString("base64"));
        expect(resultFor(body, "archived_image")).toMatchObject({ source: "archive", width: 60, height: 90 });
      }
      return completion("附件链路已收到，仅为替身模型响应。");
      } catch (error) { providerError = error; throw error; }
    });
    service = new AiDirectorService(store, new AiRuntime(path.join(root, "private-ai")), (url, key, tools) => new AiApiBridge(url, key, provider, tools));
    const id = store.create().conversation.id;
    // Source tests do not have adjacent compiled worker .js files. Run the
    // production worker source transpiled in memory, not a fake image decoder.
    const workerCode = ts.transpileModule(fs.readFileSync(path.resolve("src/main/ai/image-worker.ts"), "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
    const processor = new AiMediaProcessor({ createWorker: options => new Worker(workerCode, { ...options, eval: true }) });
    const decode = processor.image.bind(processor);
    vi.spyOn(AiMediaProcessor.prototype, "image").mockImplementation((...args) => decode(...args));
    service.workspace.grant(id, { root: content, mode: "read-only", cloudAnalysis: false, platformUpload: false });
    service.attachments.add(id, ["script.txt", "reference.png"]); store.update(id, { draft: "分析附件" });
    await expect(service.send({ conversationId: id, text: "分析附件" })).rejects.toThrow("云端"); expect(provider).not.toHaveBeenCalled();
    service.workspace.grant(id, { root: content, mode: "read-only", cloudAnalysis: true, platformUpload: false });
    const ids = store.getConversation(id).draftAttachments!.map(item => item.id);
    await service.send({ conversationId: id, text: "分析附件", attachmentIds: ids, skillName: null });
    await vi.waitFor(() => expect(store.get(id).messages.at(-1)?.status).toBe("completed"), { timeout: 30_000 });
    expect(bodies).toHaveLength(1); const images = bodies[0].input.flatMap((item: any) => item.content ?? []).filter((item: any) => item.type === "input_image");
    expect(images).toHaveLength(1); expect(images[0].image_url).toMatch(/^data:image\/jpeg;base64,/); expect(images[0].image_url).not.toContain(original.toString("base64"));
    expect(JSON.stringify(bodies[0])).toContain("附件脚本"); expect(store.getConversation(id)).toMatchObject({ draft: "", draftAttachments: [], workspace: { platformUpload: false } });
    const user = store.get(id).messages.find(item => item.role === "user")!; savedMessage = user;
    expect(user.attachments?.map(item => item.id)).toEqual(ids); expect(JSON.stringify(user)).not.toContain("data:image/");
    expect(user.attachments?.every(item => item.archive?.messageId === user.id)).toBe(true);
    const archiveImage = path.join(root, "ai-chat-attachments", user.id, `${ids[1]}.png`); expect(fs.readFileSync(archiveImage)).toEqual(original);
    service.close(); fs.unlinkSync(path.join(content, "reference.png")); fs.unlinkSync(path.join(content, "script.txt"));
    expect((await service.attachments.archive.preview(id, user.id, ids[0])).file?.text).toContain("附件脚本");
    await service.send({ conversationId: id, text: "继续讨论此前附件", attachmentIds: [], skillName: null });
    await vi.waitFor(() => expect(store.get(id).messages.at(-1)?.status).not.toBe("streaming"), { timeout: 30_000 });
    expect(providerError).toBeUndefined();
    expect(store.get(id).messages.at(-1), JSON.stringify({ requests: bodies.length, outputs: bodies.at(-1)?.input.filter((item: any) => item.type === "function_call_output") })).toMatchObject({ status: "completed" });
    expect(bodies).toHaveLength(5);
  }, 70_000);
  it("interrupts a real native streaming turn, cancels its provider request and resumes without retrying it", async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-engine-"));
    database = new XinyingDatabase(path.join(root, "fixture.sqlite3"));
    const store = new AiStore(database, { available: () => true, encrypt: value => `fixture:${value}`, decrypt: value => value.slice(8) });
    store.configure("https://fixture.invalid/v1", "fixture-only-not-a-user-key");
    let providerSignal: AbortSignal | undefined; let requests = 0;
    const provider = vi.fn(async (_url: string | URL | Request, options?: RequestInit) => {
      if (++requests > 1) return completion("停止后可以继续创作。");
      providerSignal = options!.signal!; const encoder = new TextEncoder();
      return new Response(new ReadableStream<Uint8Array>({ start(controller) {
        const events = [
          { type: "response.created", response: { id: "resp_pending", object: "response", status: "in_progress", output: [] } },
          { type: "response.output_item.added", output_index: 0, item: { id: "msg_pending", type: "message", role: "assistant", status: "in_progress", content: [] } },
          { type: "response.output_text.delta", item_id: "msg_pending", output_index: 0, content_index: 0, delta: "正在创作，等待你停止。" },
        ];
        controller.enqueue(encoder.encode(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join("")));
        providerSignal!.addEventListener("abort", () => controller.error(new Error("fixture provider cancelled")), { once: true });
      } }), { headers: { "content-type": "text/event-stream" } });
    });
    service = new AiDirectorService(store, new AiRuntime(path.join(root, "private-ai")), (url, key, tools) => new AiApiBridge(url, key, provider, tools));
    const id = store.create().conversation.id; const events: AiEvent[] = []; service.on("event", event => events.push(event));
    await service.send({ conversationId: id, text: "创作一个方案", skillName: null });
    await vi.waitFor(() => expect(events.some(event => event.type === "delta")).toBe(true), { timeout: 30_000 });
    await service.interrupt(id);
    await vi.waitFor(() => expect(providerSignal?.aborted).toBe(true), { timeout: 5000 });
    expect(store.get(id).messages.at(-1)?.status).toBe("interrupted"); expect(requests).toBe(1);
    await service.send({ conversationId: id, text: "从停止处继续", skillName: null });
    await vi.waitFor(() => expect(store.get(id).messages.at(-1)?.status).toBe("completed"), { timeout: 30_000 });
    expect(requests).toBe(2); expect(store.get(id).messages.at(-1)?.text).toContain("停止后可以继续创作");
  }, 70_000);
  it.each(["allowed", "local-only", "revoked"] as const)("enforces %s cloud-analysis access through the actual engine and MCP", async permission => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-engine-"));
    database = new XinyingDatabase(path.join(root, "fixture.sqlite3"));
    const store = new AiStore(database, { available: () => true, encrypt: value => `fixture:${value}`, decrypt: value => value.slice(8) });
    store.configure("https://fixture.invalid/v1", "fixture-only-not-a-user-key");
    const contentRoot = path.join(root, "content"); fs.mkdirSync(contentRoot);
    const file = path.join(contentRoot, "script.txt"); fs.writeFileSync(file, "fixture-director-script-9527");
    const requests: any[] = [];
    const provider = vi.fn(async (_url: string | URL | Request, options?: RequestInit) => {
      const body = JSON.parse(String(options?.body)); requests.push(body);
      return requests.length === 1 ? fileCall(file) : completion("已读取脚本。");
    });
    service = new AiDirectorService(store, new AiRuntime(path.join(root, "private-ai")), (url, key, tools) => new AiApiBridge(url, key, provider, tools));
    const detail = store.create(); service.workspace.grant(detail.conversation.id, { root: contentRoot, mode: "read-only", cloudAnalysis: permission !== "local-only", platformUpload: false });
    if (permission === "revoked") service.workspace.revoke(detail.conversation.id);
    await service.send({ conversationId: detail.conversation.id, text: "读取脚本" });
    await vi.waitFor(() => expect(store.get(detail.conversation.id).messages.at(-1)?.status).toBe("completed"), { timeout: 30000 });
    expect(requests).toHaveLength(2);
    if (permission === "allowed") expect(JSON.stringify(requests[1].input)).toContain("fixture-director-script-9527");
    else expect(JSON.stringify(requests[1].input)).not.toContain("fixture-director-script-9527");
    expect(service.workspace.audit(detail.conversation.id)).toEqual(expect.arrayContaining([expect.objectContaining({ path: file, operation: "read", allowed: permission === "allowed" })]));
  }, 40000);
  it("uses actual App Server/MCP/worker to continue long documents and preserve source-only versions", async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-engine-")); database = new XinyingDatabase(path.join(root, "fixture.sqlite3"));
    const store = new AiStore(database, { available: () => true, encrypt: value => `fixture:${value}`, decrypt: value => value.slice(8) });
    store.configure("https://fixture.invalid/v1", "fixture-only-not-a-user-key");
    const content = path.join(root, "content"); fs.mkdirSync(content);
    const sources = { "brief.docx": wordFixture("镜".repeat(120_000) + "NATIVE_WORD_TAIL_MARKER"), "story.pdf": pdfFixture(105), "budget.xlsx": workbookFixture(false, "长".repeat(120_010)) };
    for (const [name, bytes] of Object.entries(sources)) fs.writeFileSync(path.join(content, name), bytes);
    // Only adapt the worker's source loading for Vitest's uncompiled tree;
    // permissions, actual parsing and tool transport are production methods.
    const code = ts.transpileModule(fs.readFileSync(path.resolve("src/main/ai/document-worker.ts"), "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
    const reader = new AiDocumentParser({ createWorker: options => new Worker(code, { ...options, eval: true }) }), read = reader.read.bind(reader);
    vi.spyOn(AiDocumentParser.prototype, "read").mockImplementation(read);
    const requests: any[] = [], results: any[] = [];
    const lastResult = (body: any) => body.input.filter((item: any) => item.type === "function_call_output").at(-1)?.output
      .map((item: any) => { try { return JSON.parse(item.text); } catch { return null; } }).find((value: any) => value?.sourceVersion);
    const provider = vi.fn(async (_url: string | URL | Request, options?: RequestInit) => {
      const body = JSON.parse(String(options?.body)); requests.push(body);
      if (requests.length === 1) return toolCall("read_document", { path: path.join(content, "brief.docx"), maxCharacters: 10 }, "word-first");
      const result = lastResult(body); expect(result).toBeDefined(); results.push(result);
      expect(result).not.toHaveProperty("version"); expect(result).not.toHaveProperty("readyForEdit");
      if (requests.length === 2) {
        expect(result.nextOffset).toBe(10);
        return toolCall("read_document", { path: path.join(content, "brief.docx"), selection: result.selection, offset: 120_000, sourceVersion: result.sourceVersion }, "word-tail");
      }
      if (requests.length === 3) { expect(result.text).toContain("NATIVE_WORD_TAIL_MARKER"); return toolCall("read_document", { path: path.join(content, "story.pdf"), selection: { kind: "pdf", startPage: 101, pageCount: 5 } }, "pdf-tail"); }
      if (requests.length === 4) { expect(result.text).toContain("Director script page 105"); return toolCall("read_document", { path: path.join(content, "budget.xlsx"), selection: { kind: "xlsx", startSheet: 2, sheetCount: 1 } }, "excel-late-sheet"); }
      expect(result.text).toContain("500 [公式：=SUM(B1:B4)；未执行]"); expect(result.totalSheets).toBe(2);
      return completion("已按范围读取长文档尾部、PDF后续页和预算表；未上传或生成。");
    });
    const runtime = new AiRuntime(path.join(root, "private-ai")), launch = runtime.launch.bind(runtime); let closed = 0;
    vi.spyOn(runtime, "launch").mockImplementation(connection => { const rpc = launch(connection); rpc.once("processClosed", () => { closed++; }); return rpc; });
    service = new AiDirectorService(store, runtime, (url, key, tools) => new AiApiBridge(url, key, provider, tools));
    const id = store.create().conversation.id; service.workspace.grant(id, { root: content, mode: "read-only", cloudAnalysis: true, platformUpload: false });
    await service.send({ conversationId: id, text: "读取长文档指定部分，不上传或生成。", skillName: null });
    await vi.waitFor(() => expect(store.get(id).messages.at(-1)?.status).not.toBe("streaming"), { timeout: 30_000 });
    expect(store.get(id).messages.at(-1)).toMatchObject({ status: "completed", text: expect.stringContaining("未上传或生成") });
    expect(requests).toHaveLength(5); expect(results).toHaveLength(4); expect(results[0].sourceVersion).toBe(results[1].sourceVersion);
    expect(requests.every(body => body.model === AI_MODEL)).toBe(true); expect(JSON.stringify(requests)).not.toContain("fixture-only-not-a-user-key");
    expect(store.getConversation(id).workspace).toMatchObject({ mode: "read-only", platformUpload: false });
    for (const [name, bytes] of Object.entries(sources)) expect(fs.readFileSync(path.join(content, name))).toEqual(bytes);
    expect((database.db.prepare("SELECT count(*) AS count FROM jobs").get() as { count: number }).count).toBe(0);
    await service.shutdown(); expect(closed).toBe(1);
  }, 40_000);
  it("reopens the private engine and SQLite, then reads the archived long-document tail without the original file", async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-engine-"));
    const databasePath = path.join(root, "fixture.sqlite3"), privateRoot = path.join(root, "private-ai"), content = path.join(root, "content"); fs.mkdirSync(content);
    const source = path.join(content, "brief.docx"), bytes = wordFixture("镜".repeat(120_000) + "PERSISTENT_ARCHIVE_WORD_TAIL"); fs.writeFileSync(source, bytes);
    const codec = { available: () => true, encrypt: (value: string) => `fixture:${value}`, decrypt: (value: string) => value.slice(8) };
    const code = ts.transpileModule(fs.readFileSync(path.resolve("src/main/ai/document-worker.ts"), "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
    const reader = new AiDocumentParser({ createWorker: options => new Worker(code, { ...options, eval: true }) });
    const parse = reader.parse.bind(reader), read = reader.read.bind(reader);
    vi.spyOn(AiDocumentParser.prototype, "parse").mockImplementation(parse); vi.spyOn(AiDocumentParser.prototype, "read").mockImplementation(read);
    const requests: any[] = [], windows: any[] = []; let launched = 0, closed = 0;
    const resultFor = (body: any, callId: string) => body.input.filter((item: any) => item.type === "function_call_output" && item.call_id === callId)
      .flatMap((item: any) => item.output).map((item: any) => { try { return JSON.parse(item.text); } catch { return null; } }).find((value: any) => value !== null);
    let selected: { messageId: string; attachmentId: string };
    const provider = vi.fn(async (_url: string | URL | Request, options?: RequestInit) => {
      const body = JSON.parse(String(options?.body)); requests.push(body);
      if (requests.length === 1) { expect(JSON.stringify(body.input)).not.toContain("PERSISTENT_ARCHIVE_WORD_TAIL"); return completion("已保存文档附件，可以稍后续读。"); }
      if (requests.length === 2) return toolCall("list_chat_attachments", {}, "archive-list");
      if (requests.length === 3) {
        const listed = resultFor(body, "archive-list"); expect(listed.attachments).toHaveLength(1);
        selected = { messageId: listed.attachments[0].messageId, attachmentId: listed.attachments[0].attachmentId };
        return toolCall("read_chat_attachment", { ...selected, document: { maxCharacters: 5 } }, "archive-start");
      }
      if (requests.length === 4) {
        const first = resultFor(body, "archive-start"); windows.push(first);
        expect(first).toMatchObject({ source: "archive", readyForEdit: false, nextOffset: 5 });
        return toolCall("read_chat_attachment", { ...selected, document: { selection: first.selection, offset: 120_000, sourceVersion: first.sourceVersion } }, "archive-tail");
      }
      const tail = resultFor(body, "archive-tail"); windows.push(tail);
      expect(tail.text).toContain("PERSISTENT_ARCHIVE_WORD_TAIL"); expect(tail.sourceVersion).toBe(windows[0].sourceVersion);
      expect(tail).not.toHaveProperty("version"); expect(tail.readyForEdit).toBe(false); expect(tail.nextOffset).toBeNull();
      return completion("已从原消息副本读取Word后半部分，未使用同名文件、上传或生成。");
    });
    const open = () => {
      database = new XinyingDatabase(databasePath); const store = new AiStore(database, codec), runtime = new AiRuntime(privateRoot), launch = runtime.launch.bind(runtime);
      vi.spyOn(runtime, "launch").mockImplementation(connection => { const rpc = launch(connection); launched++; rpc.once("processClosed", () => { closed++; }); return rpc; });
      service = new AiDirectorService(store, runtime, (url, key, tools) => new AiApiBridge(url, key, provider, tools)); return store;
    };
    let store = open(); store.configure("https://fixture.invalid/v1", "fixture-only-not-a-user-key");
    const id = store.create().conversation.id; service!.workspace.grant(id, { root: content, mode: "read-only", cloudAnalysis: true, platformUpload: false });
    service!.attachments.add(id, [source]); await service!.send({ conversationId: id, text: "保存文档，稍后继续分析。", skillName: null });
    await vi.waitFor(() => expect(store.get(id).messages.at(-1)?.status).toBe("completed"), { timeout: 30_000 });
    const before = store.get(id), thread = before.conversation.engineThreadId, message = before.messages[0], attachment = message.attachments![0];
    const copy = path.join(root, "ai-chat-attachments", message.id, `${attachment.id}.docx`); expect(fs.readFileSync(copy)).toEqual(bytes);
    await service!.shutdown(); expect(closed).toBe(1); database!.close(); database = undefined; fs.unlinkSync(source);
    store = open(); expect(store.get(id)).toEqual(before);
    await service!.send({ conversationId: id, text: "继续读取此前Word第12万字符之后的脚本，不上传或生成。", skillName: null });
    await vi.waitFor(() => expect(store.get(id).messages.at(-1)?.status).not.toBe("streaming"), { timeout: 30_000 });
    expect(store.get(id).messages.at(-1)).toMatchObject({ status: "completed", text: expect.stringContaining("原消息副本") });
    expect(store.getConversation(id).engineThreadId).toBe(thread); expect(store.get(id).messages.slice(0, 2)).toEqual(before.messages);
    expect(requests).toHaveLength(5); expect(windows).toHaveLength(2); expect(requests.every(body => body.model === AI_MODEL)).toBe(true);
    expect(JSON.stringify(requests)).not.toContain("fixture-only-not-a-user-key"); expect(JSON.stringify(requests)).not.toContain("ai-chat-attachments");
    expect(fs.existsSync(source)).toBe(false); expect(fs.readFileSync(copy)).toEqual(bytes);
    expect(store.getConversation(id).workspace).toMatchObject({ mode: "read-only", cloudAnalysis: true, platformUpload: false });
    expect((database!.db.prepare("SELECT count(*) AS count FROM jobs").get() as { count: number }).count).toBe(0);
    await service!.shutdown(); expect(launched).toBe(2); expect(closed).toBe(2);
  }, 70_000);
  it.runIf(archivedVideoMediaAvailable)("resumes the private engine and analyzes real archived video pixels without exporting or restoring the original", async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-engine-"));
    const databasePath = path.join(root, "fixture.sqlite3"), privateRoot = path.join(root, "private-ai"), content = path.join(root, "content"); fs.mkdirSync(content);
    const source = path.join(content, "reference.mp4"), bytes = Buffer.from(mediaFixtures.portrait4, "base64"); fs.writeFileSync(source, bytes);
    const codec = { available: () => true, encrypt: (value: string) => `fixture:${value}`, decrypt: (value: string) => value.slice(8) };
    const code = ts.transpileModule(fs.readFileSync(path.resolve("src/main/ai/image-worker.ts"), "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
    const decoder = new AiMediaProcessor({ createWorker: options => new Worker(code, { ...options, eval: true }) }), decode = decoder.image.bind(decoder);
    // Keep actual FFmpeg/probe/permissions/archive/MCP and only adapt the image
    // worker entry for Vitest's uncompiled tree.
    vi.spyOn(AiMediaProcessor.prototype, "image").mockImplementation(decode);
    const requests: any[] = [], decodedPixels: string[] = []; let launched = 0, closed = 0;
    let selected: { messageId: string; attachmentId: string };
    const outputFor = (body: any, callId: string) => body.input.filter((item: any) => item.type === "function_call_output" && item.call_id === callId).flatMap((item: any) => item.output);
    const metadataFor = (body: any, callId: string) => outputFor(body, callId).map((item: any) => { try { return JSON.parse(item.text); } catch { return null; } }).find((value: any) => value !== null);
    const provider = vi.fn(async (_url: string | URL | Request, options?: RequestInit) => {
      const body = JSON.parse(String(options?.body)); requests.push(body);
      if (requests.length === 1) {
        const samples = body.input.flatMap((item: any) => item.content ?? []).filter((item: any) => item.type === "input_image");
        expect(samples).toHaveLength(3);
        for (const sample of samples) {
          expect(sample.image_url).toMatch(/^data:image\/jpeg;base64,/);
          const metadata = await sharp(Buffer.from(sample.image_url.split(",")[1], "base64")).metadata();
          expect(metadata.width! / metadata.height!).toBeCloseTo(180 / 320, 2);
        }
        expect(JSON.stringify(body.input)).toContain("sampledFrames");
        return completion("已保存并抽样参考视频画面，可稍后继续分析。");
      }
      if (requests.length === 2) return toolCall("list_chat_attachments", {}, "video-archive-list");
      if (requests.length === 3) {
        const listing = metadataFor(body, "video-archive-list"); expect(listing.attachments).toHaveLength(1);
        selected = { messageId: listing.attachments[0].messageId, attachmentId: listing.attachments[0].attachmentId };
        return toolCall("read_chat_attachment", { ...selected, video: { kind: "storyboard", count: 2, startSeconds: 1, endSeconds: 3 } }, "video-archive-samples");
      }
      const callId = requests.length === 4 ? "video-archive-samples" : "video-archive-last";
      const metadata = metadataFor(body, callId); expect(metadata).toMatchObject({ source: "archive", ...selected!, readyForEdit: false });
      if (requests.length === 4) expect(metadata).toMatchObject({ frameCount: 2, startSeconds: 1, endSeconds: 3 });
      else expect(metadata).toMatchObject({ endpoint: "last", extraction: "decode-to-eof" });
      const images = outputFor(body, callId).filter((item: any) => item.type === "input_image"); expect(images).toHaveLength(requests.length === 4 ? 2 : 1);
      for (const image of images) {
        expect(image.image_url).toMatch(/^data:image\/jpeg;base64,/); const pixels = image.image_url.split(",")[1]; decodedPixels.push(pixels);
        const decoded = sharp(Buffer.from(pixels, "base64")), info = await decoded.metadata(); expect(info.width! / info.height!).toBeCloseTo(180 / 320, 2);
        expect((await decoded.stats()).channels.every(channel => channel.stdev < 3)).toBe(true);
      }
      return requests.length === 4 ? toolCall("read_chat_attachment", { ...selected!, video: { kind: "endpoint", endpoint: "last" } }, "video-archive-last")
        : completion("已查看原消息视频的两张时间段画面和真实最终帧；未转写、审核、上传或生成。");
    });
    const open = () => {
      database = new XinyingDatabase(databasePath); const store = new AiStore(database, codec), runtime = new AiRuntime(privateRoot), launch = runtime.launch.bind(runtime);
      vi.spyOn(runtime, "launch").mockImplementation(connection => { const rpc = launch(connection); launched++; rpc.once("processClosed", () => { closed++; }); return rpc; });
      service = new AiDirectorService(store, runtime, (url, key, tools) => new AiApiBridge(url, key, provider, tools)); return store;
    };
    let store = open(); store.configure("https://fixture.invalid/v1", "fixture-only-not-a-user-key"); const id = store.create().conversation.id;
    service!.workspace.grant(id, { root: content, mode: "read-only", cloudAnalysis: true, platformUpload: false }); service!.attachments.add(id, [source]);
    await service!.send({ conversationId: id, text: "保存这个参考视频，稍后再看。", skillName: null });
    await vi.waitFor(() => expect(store.get(id).messages.at(-1)?.status).toBe("completed"), { timeout: 30_000 });
    const original = store.get(id), thread = original.conversation.engineThreadId, message = original.messages[0], attachment = message.attachments![0];
    const copy = path.join(root, "ai-chat-attachments", message.id, `${attachment.id}.mp4`); expect(fs.readFileSync(copy)).toEqual(bytes);
    await service!.shutdown(); expect(closed).toBe(1); database!.close(); database = undefined; fs.unlinkSync(source);
    store = open(); expect(store.get(id)).toEqual(original);
    await service!.send({ conversationId: id, text: "看看之前参考视频1到3秒的两张画面和真实最终帧，不导出、不上传、不生成。", skillName: null });
    await vi.waitFor(() => expect(store.get(id).messages.at(-1)?.status).not.toBe("streaming"), { timeout: 30_000 });
    expect(store.get(id).messages.at(-1)).toMatchObject({ status: "completed", text: expect.stringContaining("真实最终帧") });
    expect(store.getConversation(id).engineThreadId).toBe(thread); expect(store.get(id).messages.slice(0, 2)).toEqual(original.messages);
    expect(requests).toHaveLength(5); expect(decodedPixels).toHaveLength(3); expect(new Set(decodedPixels).size).toBe(3);
    expect(requests.every(body => body.model === AI_MODEL)).toBe(true); expect(JSON.stringify(requests)).not.toContain("fixture-only-not-a-user-key");
    expect(JSON.stringify(requests)).not.toContain("ai-chat-attachments"); expect(JSON.stringify(requests)).not.toContain(bytes.toString("base64"));
    expect(fs.existsSync(source)).toBe(false); expect(fs.readFileSync(copy)).toEqual(bytes);
    expect(store.getConversation(id).workspace).toMatchObject({ mode: "read-only", cloudAnalysis: true, platformUpload: false });
    expect((database!.db.prepare("SELECT count(*) AS count FROM jobs").get() as { count: number }).count).toBe(0);
    await service!.shutdown(); expect(launched).toBe(2); expect(closed).toBe(2);
  }, 70_000);
  it.runIf(archivedVideoMediaAvailable)("resumes the private engine and transcribes archived audio with one native approval and no export or repeated upload", async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-engine-"));
    const databasePath = path.join(root, "fixture.sqlite3"), privateRoot = path.join(root, "private-ai"), content = path.join(root, "content"); fs.mkdirSync(content);
    const source = path.join(content, "audio.wav"), pcm = Buffer.alloc(4000);
    for (let offset = 0; offset < pcm.length; offset += 2) pcm.writeInt16LE(offset * 13 % 50000 - 25000, offset);
    const header = Buffer.alloc(44); header.write("RIFF"); header.writeUInt32LE(36 + pcm.length, 4); header.write("WAVEfmt ", 8);
    header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22); header.writeUInt32LE(16000, 24); header.writeUInt32LE(32000, 28);
    header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34); header.write("data", 36); header.writeUInt32LE(pcm.length, 40);
    const originalBytes = Buffer.concat([header, pcm]); fs.writeFileSync(source, originalBytes);
    const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex"), requestId = randomUUID();
    const codec = { available: () => true, encrypt: (value: string) => `fixture:${value}`, decrypt: (value: string) => value.slice(8) };
    const requests: any[] = [], approvals: any[] = []; let selected: { messageId: string; attachmentId: string }, launched = 0, closed = 0;
    const resultFor = (body: any, callId: string) => body.input.filter((item: any) => item.type === "function_call_output" && item.call_id === callId)
      .flatMap((item: any) => item.output).map((item: any) => { try { return JSON.parse(item.text); } catch { return null; } }).find((value: any) => value !== null);
    const provider = vi.fn(async (_url: string | URL | Request, options?: RequestInit) => {
      const body = JSON.parse(String(options?.body)); requests.push(body);
      if (requests.length === 1) return completion("已保存音频附件，没有转写。");
      if (requests.length === 2) return toolCall("list_chat_attachments", {}, "audio-archive-list");
      if (requests.length === 3) {
        const listing = resultFor(body, "audio-archive-list"); expect(listing.attachments).toHaveLength(1);
        selected = { messageId: listing.attachments[0].messageId, attachmentId: listing.attachments[0].attachmentId };
      } else {
        const result = resultFor(body, requests.length === 4 ? "archive-transcribe" : "archive-transcribe-cached");
        expect(result).toMatchObject({ requestId, status: "completed", text: "fixture transcript, not actual speech recognition", path: source,
          archive: selected!, sourceSha256: digest(originalBytes), audioSha256: digest(pcm), durationSeconds: 0.125 });
      }
      return requests.length < 5 ? toolCall("transcribe_audio", { requestId, attachment: selected! }, requests.length === 3 ? "archive-transcribe" : "archive-transcribe-cached")
        : completion("已转写原消息附件；相同编号只读取原回执，没有重复上传。");
    });
    const transcribe = vi.fn(async (_url: string | URL | Request, options?: RequestInit) => {
      const form = options!.body as FormData, file = form.get("file") as File; expect(form.get("model")).toBe("gpt-transcribe");
      expect(file.name).toBe("audio-001.wav"); expect(Buffer.from(await file.arrayBuffer()).subarray(44)).toEqual(pcm);
      return Response.json({ text: "fixture transcript, not actual speech recognition" });
    });
    const open = () => {
      database = new XinyingDatabase(databasePath); const store = new AiStore(database, codec), runtime = new AiRuntime(privateRoot), launch = runtime.launch.bind(runtime);
      vi.spyOn(runtime, "launch").mockImplementation(connection => { const rpc = launch(connection); launched++; rpc.once("processClosed", () => { closed++; }); return rpc; });
      service = new AiDirectorService(store, runtime, (url, key, tools) => new AiApiBridge(url, key, provider, tools), undefined, null,
        (settings, workspace, archive) => new AiAudioTranscription(settings, workspace, transcribe, undefined, archive));
      service.transcription.setConfirmation(async input => { approvals.push(input); expect(input.archive).toMatchObject(selected!); return true; }); return store;
    };
    let store = open(); store.configure("https://fixture.invalid/v1", "fixture-only-not-a-user-key"); const id = store.create().conversation.id;
    service!.workspace.grant(id, { root: content, mode: "read-only", cloudAnalysis: true, platformUpload: false }); service!.attachments.add(id, [source]); service!.transcription.configure(true);
    await service!.send({ conversationId: id, text: "保存音频，稍后再分析。", skillName: null });
    await vi.waitFor(() => expect(store.get(id).messages.at(-1)?.status).toBe("completed"), { timeout: 30_000 });
    const original = store.get(id), thread = original.conversation.engineThreadId, message = original.messages[0], attachment = message.attachments![0];
    const copy = path.join(root, "ai-chat-attachments", message.id, `${attachment.id}.wav`); expect(fs.readFileSync(copy)).toEqual(originalBytes);
    await service!.shutdown(); expect(closed).toBe(1); database!.close(); database = undefined; fs.unlinkSync(source);
    store = open(); expect(store.get(id)).toEqual(original);
    await service!.send({ conversationId: id, text: "转写之前音频附件的声音，经本次原生确认，不导出、不上传心影。", skillName: null });
    await vi.waitFor(() => expect(store.get(id).messages.at(-1)?.status).not.toBe("streaming"), { timeout: 30_000 });
    expect(store.get(id).messages.at(-1)).toMatchObject({ status: "completed", text: expect.stringContaining("没有重复上传") });
    expect(store.getConversation(id).engineThreadId).toBe(thread); expect(requests).toHaveLength(5); expect(approvals).toHaveLength(1); expect(transcribe).toHaveBeenCalledOnce();
    expect(requests.every(body => body.model === AI_MODEL)).toBe(true); expect(JSON.stringify(requests)).not.toContain("fixture-only-not-a-user-key"); expect(JSON.stringify(requests)).not.toContain("ai-chat-attachments");
    expect(fs.existsSync(source)).toBe(false); expect(fs.readFileSync(copy)).toEqual(originalBytes); expect(store.get(id).messages.slice(0, 2)).toEqual(original.messages);
    expect(store.getConversation(id).workspace).toMatchObject({ mode: "read-only", platformUpload: false });
    expect((database!.db.prepare("SELECT count(*) AS count FROM jobs").get() as { count: number }).count).toBe(0);
    await service!.shutdown(); expect(launched).toBe(2); expect(closed).toBe(2);
  }, 70_000);
  it.each([true, false])("uses actual native MCP calls to search/read, with native confirmation=%s", async allow => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-engine-")); database = new XinyingDatabase(path.join(root, "fixture.sqlite3"));
    const store = new AiStore(database, { available: () => true, encrypt: value => `fixture:${value}`, decrypt: value => value.slice(8) });
    store.configure("https://fixture.invalid/v1", "fixture-only-not-a-user-key");
    const content = path.join(root, "content"); fs.mkdirSync(content); const file = path.join(content, "script.txt"); fs.writeFileSync(file, "原镜头\r\n产品特写");
    const requests: any[] = []; const engineApprovals: any[] = []; const engineItems: any[] = [];
    const resultFor = (body: any, callId: string) => body.input.filter((item: any) => item.type === "function_call_output" && item.call_id === callId)
      .flatMap((item: any) => item.output).map((item: any) => { try { return JSON.parse(item.text); } catch { return null; } }).find((value: any) => value?.version);
    const provider = vi.fn(async (_url: string | URL | Request, options?: RequestInit) => {
      const body = JSON.parse(String(options?.body)); requests.push(body);
      if (requests.length === 1) return toolCall("search_content", { query: "产品" });
      if (requests.length === 2) { expect(JSON.stringify(body.input)).toContain("产品特写"); return fileCall(file); }
      if (requests.length === 3) {
        const snapshot = resultFor(body, "call_read_file"); expect(snapshot.readyForEdit).toBe(true);
        return toolCall("edit_text", { path: file, text: "已修改镜头\r\n产品全景", expectedVersion: snapshot.version });
      }
      if (requests.length === 4) {
        if (!allow) { expect(fs.readFileSync(file, "utf8")).toBe("原镜头\r\n产品特写"); expect(JSON.stringify(body.input)).toContain("已取消文件修改"); return completion("用户已取消，原文件未改变。"); }
        expect(fs.readFileSync(file, "utf8")).toBe("已修改镜头\r\n产品全景");
        const changed = resultFor(body, "call_edit_text"); expect(changed.changed).toBe(true);
        return toolCall("restore_text_backup", { backupId: changed.backupId, expectedVersion: changed.version });
      }
      expect(fs.readFileSync(file, "utf8")).toBe("原镜头\r\n产品特写"); return completion("已修改并恢复原稿，两个历史副本均保存在本地。");
    });
    const runtime = new AiRuntime(path.join(root, "private-ai")); const launch = runtime.launch.bind(runtime);
    vi.spyOn(runtime, "launch").mockImplementation(connection => {
      const rpc = launch(connection); rpc.on("serverRequest", value => engineApprovals.push(value));
      rpc.on("notification", value => { if (value.method === "item/started") engineItems.push(value.params); }); return rpc;
    });
    service = new AiDirectorService(store, runtime, (url, key, tools) => new AiApiBridge(url, key, provider, tools));
    const id = store.create().conversation.id; service.workspace.grant(id, { root: content, mode: "workspace-write", cloudAnalysis: true, platformUpload: false });
    const approved = vi.fn(async () => allow); service.workspace.setTextConfirmation(approved);
    await service.send({ conversationId: id, text: "在授权文件里查找产品镜头，修改后恢复原稿。", skillName: null });
    await vi.waitFor(() => expect(store.get(id).messages.at(-1)?.status).not.toBe("streaming"), { timeout: 30_000 });
    expect(store.get(id).messages.at(-1), JSON.stringify({ calls: requests.length, engineApprovals, engineItems, last: requests.at(-1)?.input.filter((item: any) => item.type === "function_call_output").slice(-2) })).toMatchObject({ status: "completed" });
    expect(requests).toHaveLength(allow ? 5 : 4); expect(approved.mock.calls.map(call => (call[0] as any).kind)).toEqual(allow ? ["edit", "restore"] : ["edit"]);
    expect(service.workspace.textBackups(id, file)).toHaveLength(allow ? 2 : 0); expect(fs.readFileSync(file, "utf8")).toBe("原镜头\r\n产品特写");
    expect(engineApprovals.map(item => item.params._meta.tool_name)).toEqual(allow ? ["edit_text", "restore_text_backup"] : ["edit_text"]);
    expect(JSON.stringify(requests)).not.toContain("fixture-only-not-a-user-key"); expect(requests.every(body => body.model === AI_MODEL)).toBe(true);
  }, 40_000);
  it.each([true, false])("uses actual App Server file organization with native confirmation=%s, never raw Shell", async allow => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-engine-")); database = new XinyingDatabase(path.join(root, "fixture.sqlite3"));
    const store = new AiStore(database, { available: () => true, encrypt: value => `fixture:${value}`, decrypt: value => value.slice(8) });
    store.configure("https://fixture.invalid/v1", "fixture-only-not-a-user-key");
    const content = path.join(root, "content"); fs.mkdirSync(content); const file = path.join(content, "source.bin"), target = path.join(content, "renamed.bin"); fs.writeFileSync(file, Buffer.from([0, 255, 12]));
    const requestId = "f483eb45-6e11-4e18-a57a-94f5394d4e70"; const requests: any[] = []; const approvals: any[] = [];
    const resultFor = (body: any, name: string) => body.input.filter((item: any) => item.type === "function_call_output" && item.call_id === `call_${name}`)
      .flatMap((item: any) => item.output).map((item: any) => { try { return JSON.parse(item.text); } catch { return null; } }).find((value: any) => value !== null);
    const provider = vi.fn(async (_url: string | URL | Request, options?: RequestInit) => {
      const body = JSON.parse(String(options?.body)); requests.push(body);
      if (requests.length === 1) return toolCall("file_info", { path: file });
      if (requests.length === 2) return toolCall("organize_file", { requestId, action: "rename", path: file, destination: target, expectedVersion: resultFor(body, "file_info").version });
      if (requests.length === 3) { expect(resultFor(body, "organize_file")).toMatchObject({ requestId, status: allow ? "completed" : "cancelled" }); return toolCall("file_operations", { requestId }); }
      expect(resultFor(body, "file_operations")[0].status).toBe(allow ? "completed" : "cancelled"); return completion(allow ? "已重命名文件，未上传。" : "已取消，源文件未改变。");
    });
    const runtime = new AiRuntime(path.join(root, "private-ai")); const launch = runtime.launch.bind(runtime);
    vi.spyOn(runtime, "launch").mockImplementation(connection => { const rpc = launch(connection); rpc.on("serverRequest", value => approvals.push(value)); return rpc; });
    service = new AiDirectorService(store, runtime, (url, key, tools) => new AiApiBridge(url, key, provider, tools));
    const id = store.create().conversation.id; service.workspace.grant(id, { root: content, mode: "workspace-write", cloudAnalysis: true, platformUpload: false });
    const confirm = vi.fn(async () => allow); service.workspace.setFileOperations({ confirm, trash: async () => { throw new Error("Should not trash"); } });
    await service.send({ conversationId: id, text: "把source.bin重命名为renamed.bin。", skillName: null });
    await vi.waitFor(() => expect(store.get(id).messages.at(-1)?.status).not.toBe("streaming"), { timeout: 30_000 });
    expect(store.get(id).messages.at(-1), JSON.stringify({
      lastMessage: store.get(id).messages.at(-1), requestCount: requests.length, approvals,
      toolOutputs: requests.at(-1)?.input.filter((item: any) => item.type === "function_call_output"),
      providerFailures: (await Promise.allSettled(provider.mock.results.map(result => result.value)))
        .filter(result => result.status === "rejected").map(result => String(result.reason)),
    })).toMatchObject({ status: "completed" }); expect(requests).toHaveLength(4); expect(confirm).toHaveBeenCalledOnce();
    expect(approvals.map(item => item.params._meta.tool_name)).toEqual(["organize_file"]);
    expect(fs.existsSync(file)).toBe(!allow); expect(fs.existsSync(target)).toBe(allow);
    expect(requests.every(body => body.model === AI_MODEL)).toBe(true); expect(JSON.stringify(requests)).not.toContain("fixture-only-not-a-user-key");
  }, 40_000);
  it.each([true, false])("uses actual App Server whole-folder tools with native confirmation=%s and a recoverable original", async allow => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-engine-")); database = new XinyingDatabase(path.join(root, "fixture.sqlite3"));
    const store = new AiStore(database, { available: () => true, encrypt: value => `fixture:${value}`, decrypt: value => value.slice(8) });
    store.configure("https://fixture.invalid/v1", "fixture-only-not-a-user-key");
    const content = path.join(root, "content"), folder = path.join(content, "素材"), target = path.join(content, "归档素材"), recycle = path.join(root, "fixture-recycle");
    fs.mkdirSync(content); fs.mkdirSync(folder); fs.mkdirSync(path.join(folder, "empty")); fs.mkdirSync(recycle); fs.writeFileSync(path.join(folder, "script.txt"), "\ufeff导演稿\r\n参考图1");
    const requestId = "2acae8eb-b742-491d-9bd4-14dd8eacdf13", requests: any[] = [], approvals: any[] = [];
    const resultFor = (body: any, name: string) => body.input.filter((item: any) => item.type === "function_call_output" && item.call_id === `call_${name}`)
      .flatMap((item: any) => item.output).map((item: any) => { try { return JSON.parse(item.text); } catch { return null; } }).find((value: any) => value !== null);
    const provider = vi.fn(async (_url: string | URL | Request, options?: RequestInit) => {
      const body = JSON.parse(String(options?.body)); requests.push(body);
      if (requests.length === 1) return toolCall("folder_info", { path: folder });
      if (requests.length === 2) {
        const info = resultFor(body, "folder_info"); expect(info).toMatchObject({ versionScope: "tree", fileCount: 1, directoryCount: 1 });
        return toolCall("organize_file", { requestId, action: "move", path: folder, destination: target, expectedVersion: info.version, directory: true });
      }
      if (requests.length === 3) { expect(resultFor(body, "organize_file")).toMatchObject({ directory: true, status: allow ? "completed" : "cancelled" }); return toolCall("file_operations", { requestId }); }
      expect(resultFor(body, "file_operations")[0].status).toBe(allow ? "completed" : "cancelled"); return completion(allow ? "已移动素材文件夹；原件在回收站，未上传。" : "已取消，文件夹未改变。");
    });
    const runtime = new AiRuntime(path.join(root, "private-ai")), launch = runtime.launch.bind(runtime);
    vi.spyOn(runtime, "launch").mockImplementation(connection => { const rpc = launch(connection); rpc.on("serverRequest", value => approvals.push(value)); return rpc; });
    service = new AiDirectorService(store, runtime, (url, key, tools) => new AiApiBridge(url, key, provider, tools));
    const id = store.create().conversation.id; service.workspace.grant(id, { root: content, mode: "workspace-write", cloudAnalysis: true, platformUpload: false });
    const confirm = vi.fn(async () => allow), trash = vi.fn(async (candidate: string) => { fs.renameSync(candidate, path.join(recycle, "素材")); });
    service.workspace.setFileOperations({ confirm, trash });
    await service.send({ conversationId: id, text: "把素材文件夹移动为归档素材，保留原件到系统回收站。", skillName: null });
    await vi.waitFor(() => expect(store.get(id).messages.at(-1)?.status).not.toBe("streaming"), { timeout: 30_000 });
    expect(store.get(id).messages.at(-1), JSON.stringify({
      lastMessage: store.get(id).messages.at(-1), requestCount: requests.length, approvals,
      toolOutputs: requests.at(-1)?.input.filter((item: any) => item.type === "function_call_output"),
      providerFailures: (await Promise.allSettled(provider.mock.results.map(result => result.value)))
        .filter(result => result.status === "rejected").map(result => String(result.reason)),
    })).toMatchObject({ status: "completed" }); expect(requests).toHaveLength(4); expect(confirm).toHaveBeenCalledOnce();
    expect(approvals.map(item => item.params._meta.tool_name)).toEqual(["organize_file"]);
    expect(fs.existsSync(folder)).toBe(!allow); expect(fs.existsSync(target)).toBe(allow); expect(trash).toHaveBeenCalledTimes(allow ? 1 : 0);
    if (allow) expect(fs.readFileSync(path.join(target, "script.txt")).equals(fs.readFileSync(path.join(recycle, "素材", "script.txt")))).toBe(true);
    expect(requests.every(body => body.model === AI_MODEL)).toBe(true); expect(JSON.stringify(requests)).not.toContain("fixture-only-not-a-user-key");
  }, 40_000);
  it.each([true, false])("uses the actual App Server script tool with full-access native confirmation=%s, without inherited API keys", async allow => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-engine-")); database = new XinyingDatabase(path.join(root, "fixture.sqlite3"));
    const store = new AiStore(database, { available: () => true, encrypt: value => `fixture:${value}`, decrypt: value => value.slice(8) });
    store.configure("https://fixture.invalid/v1", "fixture-only-not-a-user-key");
    const content = path.join(root, "content"); fs.mkdirSync(content);
    const file = path.join(content, "fixture.cjs"); const output = path.join(content, "output.txt");
    fs.writeFileSync(file, 'const fs=require("node:fs"); console.log(JSON.stringify({args:process.argv.slice(2),hasProKey:Boolean(process.env.XINYING_AI_SESSION_KEY),hasOpenaiKey:Boolean(process.env.OPENAI_API_KEY)})); fs.writeFileSync("output.txt","fixture only");');
    const requestId = "31362d7d-fabf-4ec9-8a7e-74ddcf132afc"; const requests: any[] = [], approvals: any[] = [];
    const resultFor = (body: any, name: string) => body.input.filter((item: any) => item.type === "function_call_output" && item.call_id === `call_${name}`)
      .flatMap((item: any) => item.output).map((item: any) => { try { return JSON.parse(item.text); } catch { return null; } }).find((value: any) => value !== null);
    const provider = vi.fn(async (_url: string | URL | Request, options?: RequestInit) => {
      const body = JSON.parse(String(options?.body)); requests.push(body);
      if (requests.length === 1) return fileCall(file);
      if (requests.length === 2) return toolCall("run_script", { requestId, path: file, expectedVersion: resultFor(body, "read_file").version, args: ["a b", "$(not-a-shell)"], timeoutMs: 5000 });
      if (requests.length === 3) {
        const receipt = resultFor(body, "run_script"); expect(receipt.status).toBe(allow ? "completed" : "cancelled");
        if (allow) expect(JSON.parse(receipt.stdout)).toEqual({ args: ["a b", "$(not-a-shell)"], hasProKey: false, hasOpenaiKey: false });
        return toolCall("script_runs", { requestId });
      }
      expect(resultFor(body, "script_runs")[0].status).toBe(allow ? "completed" : "cancelled");
      return completion(allow ? "本地fixture已退出；没有提交心影。" : "已取消，没有执行脚本。");
    });
    const runtime = new AiRuntime(path.join(root, "private-ai")); const launch = runtime.launch.bind(runtime);
    vi.spyOn(runtime, "launch").mockImplementation(connection => { const rpc = launch(connection); rpc.on("serverRequest", value => approvals.push(value)); return rpc; });
    service = new AiDirectorService(store, runtime, (url, key, tools) => new AiApiBridge(url, key, provider, tools));
    const id = store.create().conversation.id; service.workspace.grant(id, { root: content, mode: "full-access", cloudAnalysis: true, platformUpload: false });
    const confirm = vi.fn(async () => allow); service.workspace.setScriptConfirmation(confirm);
    await service.send({ conversationId: id, text: "检查后运行已指定的本地fixture脚本，不上传、不生成。", skillName: null });
    await vi.waitFor(() => expect(store.get(id).messages.at(-1)?.status).not.toBe("streaming"), { timeout: 30_000 });
    expect(store.get(id).messages.at(-1), JSON.stringify({ requests: requests.length, approvals })).toMatchObject({ status: "completed" });
    expect(requests).toHaveLength(4); expect(confirm).toHaveBeenCalledOnce(); expect(fs.existsSync(output)).toBe(allow);
    expect(approvals.map(item => item.params._meta.tool_name)).toEqual(["run_script"]);
    expect(approvals[0].params._meta.tool_annotations.openWorldHint).toBe(true);
    expect(JSON.stringify(requests)).not.toContain("fixture-only-not-a-user-key"); expect(requests.every(body => body.model === AI_MODEL)).toBe(true);
  }, 40_000);
  it.runIf(archivedVideoMediaAvailable).each([false, true])("executes the agent audio/Skill/plan workflow through the actual engine and decoder, with optional transcription failure=%s", async transcriptFailure => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-engine-"));
    const paths = createAppPaths(path.join(root, "pro-data")); database = new XinyingDatabase(paths.databasePath);
    const core = new XinyingService(database, paths), project = core.createProject({ name: "音频创作隔离验收", prompt: "不要覆盖原工作台草稿",
      platformWorkspaceId: "fixture-team", platformProjectId: "fixture-project", platformUrl: "https://blueaivideo.com/agentlab?projectId=fixture-project&sessionId=fixture-session" });
    const store = new AiStore(database, { available: () => true, encrypt: value => `fixture:${value}`, decrypt: value => value.slice(8) });
    store.configure("https://fixture.invalid/v1", "fixture-only-not-a-user-key");
    const content = path.join(root, "content"), skill = path.join(root, "synthetic-skill"); fs.mkdirSync(content);
    fs.mkdirSync(path.join(skill, "skills", "audio"), { recursive: true });
    fs.writeFileSync(path.join(skill, "SKILL.md"), "---\nname: seedance-20\ndescription: Isolated workflow fixture, not the actual Seedance package\n---\nRead [skill:fixture-audio] for audio-reference work.\n");
    fs.writeFileSync(path.join(skill, "skills", "audio", "SKILL.md"), "---\nname: fixture-audio\ndescription: Isolated audio-reference fixture\n---\nAUDIO_REFERENCE_WITHOUT_LYRIC_DEPENDENCY\nPreserve the original audio and image order.\n");
    const audio = path.join(content, "song.wav"), image = path.join(content, "reference.png");
    const original = await preparedAudio(2.036375, undefined, 48000).readChunk(0); fs.writeFileSync(audio, original);
    const originalImage = await sharp({ create: { width: 40, height: 32, channels: 3, background: "#5599cc" } }).png().toBuffer(); fs.writeFileSync(image, originalImage);
    // Adapt only the uncompiled test worker path; retain production decoding.
    const workerCode = ts.transpileModule(fs.readFileSync(path.resolve("src/main/ai/image-worker.ts"), "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
    const decoder = new AiMediaProcessor({ createWorker: options => new Worker(workerCode, { ...options, eval: true }) }), decode = decoder.image.bind(decoder);
    vi.spyOn(AiMediaProcessor.prototype, "image").mockImplementation(decode);
    const audioPreparation = vi.spyOn(AiMediaProcessor.prototype, "withAudio");
    const requestId = randomUUID(), prompt = "@图1 保持人物与构图；@音频1 直接作为演唱参考，不编写未识别歌词。";
    const calls: Array<[string, unknown]> = [
      ["get_agent_context", {}], ["list_directory", { path: content }],
      ["read_skill", { name: "seedance-20", reference: "[skill:fixture-audio]" }],
      ["inspect_media", { path: audio }], ["view_image", { path: image }],
      ...(transcriptFailure ? [["transcribe_audio", { path: audio, requestId }] as [string, unknown]] : []),
      ["analyze_audio", { path: audio }], ["get_generation_context", {}],
      ["save_generation_plan", { prompt, count: 1, materials: [{ kind: "file", path: image }, { kind: "file", path: audio }], expectedRevision: 0 }],
    ];
    const resultFor = (body: any, index: number) => body.input.filter((item: any) => item.type === "function_call_output" && item.call_id === `workflow-${index}`)
      .flatMap((item: any) => item.output).map((item: any) => { try { return JSON.parse(item.text); } catch { return null; } }).find((value: any) => value !== null);
    let step = 0, rejectedAfterAnalysis = false; const requests: any[] = [], fixtureErrors: unknown[] = [];
    const provider = vi.fn(async (_url: string | URL | Request, options?: RequestInit) => {
      const body = JSON.parse(String(options?.body)); requests.push(body);
      if (requests.length === 1) return new Response("isolated unavailable inference", { status: 503, headers: { "retry-after": "0" } });
      if (step && calls[step - 1][0] === "analyze_audio" && !rejectedAfterAnalysis) {
        rejectedAfterAnalysis = true; return new Response("isolated gateway rejection after tool completion", { status: 502, headers: { "retry-after": "0" } });
      }
      try {
      if (step) {
        const result = resultFor(body, step - 1), previous = calls[step - 1][0];
        if (previous === "get_agent_context") expect(result).toMatchObject({ access: { fullAccess: true }, audio: { referenceNeedsTranscript: false } });
        if (previous === "list_directory") expect(JSON.stringify(result)).toContain("song.wav");
        if (previous === "read_skill") expect(result.text).toContain("AUDIO_REFERENCE_WITHOUT_LYRIC_DEPENDENCY");
        if (previous === "inspect_media") expect(result.durationSeconds).toBeCloseTo(2.036375, 3);
        if (previous === "view_image") expect(body.input.filter((item: any) => item.type === "function_call_output" && item.call_id === "workflow-4").flatMap((item: any) => item.output).some((item: any) => item.type === "input_image")).toBe(true);
        if (previous === "transcribe_audio") expect(result).toMatchObject({ requestId, status: "unknown", recovery: { kind: "service-unavailable", automaticResend: false } });
        if (previous === "analyze_audio") expect(result).toMatchObject({ method: "local-pcm-energy-v1", analyzedSamples: 32582, completeSource: true, analysis: { lyrics: "not-performed" } });
        if (previous === "save_generation_plan") expect(result).toMatchObject({ revision: 1, submitted: false });
      }
      if (step === calls.length) return completion("参考图片与音频的本地方案已保存；没有上传或生成，没有编造歌词。");
      const [name, args] = calls[step]; return toolCall(name, args, `workflow-${step++}`);
      } catch (error) { fixtureErrors.push(error); return completion("隔离测试断言未通过；不代表创作成功。"); }
    });
    const transcribe = vi.fn(async () => new Response("isolated auxiliary outage", { status: 503 }));
    service = new AiDirectorService(store, new AiRuntime(path.join(root, "private-ai")), (url, key, tools, observe) => new AiApiBridge(url, key, provider, tools, observe), core, null,
      (settings, workspace, archive) => new AiAudioTranscription(settings, workspace, transcribe, undefined, archive));
    // Synthetic fixture consent only, never substitute for installed native UI.
    service.transcription.setConfirmation(async () => true);
    service.skillManager.importDirectory(skill); const id = store.create(project.id).conversation.id;
    service.workspace.grant(id, { root: content, mode: "full-access", cloudAnalysis: true, automaticAnalysis: true, platformUpload: false });
    await service.send({ conversationId: id, text: `分析${content}中的图片与音频，按图片、音频顺序保存可编辑方案，不提交。`, skillName: null });
    await vi.waitFor(() => expect(store.get(id).messages.at(-1)?.status).not.toBe("streaming"), { timeout: 45000 });
    if (fixtureErrors.length) throw fixtureErrors[0];
    expect(store.get(id).messages.at(-1), `workflow step ${step}`).toMatchObject({ status: "completed" });
    expect(step).toBe(calls.length); expect(requests).toHaveLength(calls.length + 3); expect(rejectedAfterAnalysis).toBe(true);
    expect(service.workspace.audit(id).some(item => item.operation === "audio-signal-analysis")).toBe(true);
    expect(audioPreparation).toHaveBeenCalledTimes(transcriptFailure ? 2 : 1);
    expect(transcribe).toHaveBeenCalledTimes(transcriptFailure ? 1 : 0);
    const plan = store.get(id).generationPlan!;
    expect(plan.manifest.materials.map(item => item.kind === "file" ? item.path : null)).toEqual([image, audio]);
    expect(plan.manifest.prompt).toBe(prompt); expect(core.listJobs()).toEqual([]); expect(core.getProject(project.id).prompt).toBe("不要覆盖原工作台草稿");
    expect(fs.readFileSync(audio)).toEqual(original); expect(fs.readFileSync(image)).toEqual(originalImage);
    if (transcriptFailure) expect(service.transcription.read(id, requestId)).toMatchObject({ status: "unknown", recovery: { automaticResend: false } });
    expect(requests.every(body => body.model === AI_MODEL)).toBe(true); expect(JSON.stringify(requests)).not.toContain("fixture-only-not-a-user-key");
  }, 60000);
  it("uses the native engine to save a versioned plan through MCP, then fills the existing workbench without submitting", async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-engine-"));
    const paths = createAppPaths(path.join(root, "pro-data")); database = new XinyingDatabase(paths.databasePath);
    const core = new XinyingService(database, paths);
    const project = core.createProject({ name: "独立导演", prompt: "原工作台草稿", platformWorkspaceId: "team", platformProjectId: "catalog-project",
      platformUrl: "https://blueaivideo.com/agentlab?projectId=remote-project&sessionId=official-session" });
    const store = new AiStore(database, { available: () => true, encrypt: value => `fixture:${value}`, decrypt: value => value.slice(8) });
    store.configure("https://fixture.invalid/v1", "fixture-only-not-a-user-key");
    const content = path.join(root, "content"); fs.mkdirSync(content);
    const second = path.join(content, "second.png"), first = path.join(content, "first.png"); fs.writeFileSync(second, "second"); fs.writeFileSync(first, "first");
    const prompt = "  @图1 产品，@图2 场景\n保持提示词原文。\n";
    const updatedPrompt = "  @图1 新场景，@图2 产品\n按对话调整为方形，保留素材替换。\n";
    let userEditedPlan: import("../src/shared/ai-contracts").AiGenerationPlan | undefined;
    const requests: any[] = [];
    const provider = vi.fn(async (_url: string | URL | Request, options?: RequestInit) => {
      const body = JSON.parse(String(options?.body)); requests.push(body);
      if (requests.length === 1) return toolCall("get_generation_context", {});
      if (requests.length === 2) return toolCall("save_generation_plan", { prompt, count: 3, materials: [{ kind: "file", path: second }, { kind: "file", path: first }], expectedRevision: 0 });
      if (requests.length === 4) return toolCall("get_generation_context", { includeWorkbenchDraft: false }, "read_revision_2");
      if (requests.length === 5) return toolCall("save_generation_plan", { prompt: updatedPrompt, count: 3, materials: userEditedPlan!.manifest.materials,
        settings: { ...userEditedPlan!.manifest.settings, aspectRatio: "1:1", duration: 6 }, expectedRevision: userEditedPlan!.revision }, "save_updated_revision");
      if (requests.length === 6) return completion("镜头及画幅已更新，仍未提交生成。");
      return completion("本地方案已保存，尚未上传或提交生成。");
    });
    service = new AiDirectorService(store, new AiRuntime(path.join(root, "private-ai")), (url, key, tools) => new AiApiBridge(url, key, provider, tools), core);
    const id = store.create(project.id).conversation.id;
    service.workspace.grant(id, { root: content, mode: "read-only", cloudAnalysis: true, platformUpload: false });
    const events: AiEvent[] = []; service.on("event", event => events.push(event));
    await service.send({ conversationId: id, text: "把给定的提示词和素材顺序保存为三条生成方案，不要提交", skillName: null });
    await vi.waitFor(() => expect(store.get(id).messages.at(-1)?.status).toBe("completed"), { timeout: 30_000 });
    expect(requests).toHaveLength(3);
    const definitions = requests[0].input.filter((item: any) => item.type === "additional_tools").flatMap((item: any) => item.tools).flatMap((item: any) => item.tools);
    expect(definitions.map((tool: any) => tool.name)).toEqual(expect.arrayContaining([...AI_PLAN_TOOLS]));
    expect(JSON.stringify(requests[1].input)).toContain("official-session");
    const outputs = requests[2].input.filter((item: any) => item.type === "function_call_output" && item.call_id === "call_save_generation_plan").flatMap((item: any) => item.output);
    const receipt = outputs.map((item: any) => { try { return JSON.parse(item.text); } catch { return null; } }).find((value: any) => value?.planId);
    expect(receipt).toMatchObject({ revision: 1, count: 3, submitted: false });
    const plan = store.get(id).generationPlan!;
    expect(plan.manifest.prompt).toBe(prompt); expect(plan.manifest.count).toBe(3); expect(plan.materialLabels).toEqual(["@图1", "@图2"]);
    expect(store.get(id).messages.at(-1)?.planDelivery).toEqual({ planId: plan.id, revision: 1, prompt });
    expect(events.filter(event => event.type === "status").at(-1)).toMatchObject({ status: { operationInProgress: false, running: true } });
    expect(events.filter(event => event.type === "generation-plan")).toHaveLength(1);
    expect(core.getProject(project.id).prompt).toBe("原工作台草稿"); expect(core.listJobs()).toHaveLength(0);
    const applied = service.generationPlans!.apply(id, plan.revision, true);
    expect(applied.submitted).toBe(false); expect(applied.project.prompt).toBe(prompt); expect(core.listReferences(project.id).map(item => item.name)).toEqual(["second.png", "first.png"]);
    expect(core.listJobs()).toHaveLength(0); expect(requests).toHaveLength(3);
    const replacement = path.join(content, "replacement.png"); fs.writeFileSync(replacement, "replacement");
    userEditedPlan = service.generationPlans!.save(id, { prompt: plan.manifest.prompt, count: 3,
      materials: [{ kind: "file", path: replacement, role: "scene" }, plan.manifest.materials[0]], settings: plan.manifest.settings }, applied.plan.revision);
    expect(userEditedPlan.revision).toBe(applied.plan.revision + 1);
    await service.send({ conversationId: id, text: "基于右侧我替换并调序的素材，调整提示词为方形六秒，不提交。", skillName: null });
    await vi.waitFor(() => expect(store.get(id).messages.at(-1)?.status).toBe("completed"), { timeout: 30_000 });
    expect(requests).toHaveLength(6);
    const detail = store.get(id), latest = detail.generationPlan!;
    expect(latest.revision).toBe(userEditedPlan.revision + 1); expect(latest.manifest.prompt).toBe(updatedPrompt);
    expect(latest.manifest.materials).toEqual(userEditedPlan.manifest.materials);
    expect(latest.manifest.settings).toMatchObject({ aspectRatio: "1:1", duration: 6 });
    expect(detail.messages.at(-1)?.planDelivery).toEqual({ planId: latest.id, revision: latest.revision, prompt: updatedPrompt });
    expect(detail.messages.find(item => item.planDelivery?.revision === 1)?.planDelivery?.prompt).toBe(prompt);
    expect(events.filter(event => event.type === "generation-plan")).toHaveLength(2);
    expect(core.listJobs()).toHaveLength(0); expect(core.getProject(project.id).prompt).toBe(prompt);
  }, 40_000);
});
