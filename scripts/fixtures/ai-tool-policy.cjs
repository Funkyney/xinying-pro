// Actual compiled director, private App Server, bridge/MCP and SQLite. All model
// responses are synthetic; no installed profiles, real APIs or platform tasks.
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
const Module = require("node:module"), cp = require("node:child_process");
assert.equal(process.argv.length, 4);
const repo = fs.realpathSync(process.argv[2]), temporary = fs.realpathSync(process.argv[3]);
const load = name => require(path.join(repo, "dist-electron", name));
const originalLoad = Module._load;
Module._load = function (name, parent, main) {
  if (typeof name === "string" && Module._resolveFilename(name, parent, main) === path.join(repo, "dist-electron/main/main.js")) throw Error("Production main forbidden");
  return originalLoad.call(this, name, parent, main);
};
const nativeFetch = globalThis.fetch; let unexpectedFetches = 0, forbiddenProcesses = 0;
globalThis.fetch = (input, options) => {
  const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1") { unexpectedFetches++; throw Error("External fetch forbidden"); }
  return nativeFetch(input, options);
};
for (const name of ["node:http", "node:https"]) {
  const mod = require(name);
  for (const method of ["request", "get"]) { const original = mod[method]; mod[method] = function (input, ...args) {
    const host = typeof input === "string" || input instanceof URL ? new URL(input).hostname : input?.hostname ?? input?.host;
    if (name !== "node:http" || host !== "127.0.0.1") { unexpectedFetches++; throw Error("External HTTP forbidden"); }
    return original.call(this, input, ...args);
  }; }
}
const { XinyingDatabase } = load("core/database.js"), { AiStore } = load("main/ai/store.js");
const { AiDirectorService } = load("main/ai/service.js"), { AiRuntime } = load("main/ai/runtime.js"), { AiApiBridge } = load("main/ai/api-bridge.js");
const { AI_MODEL } = load("shared/ai-contracts.js"), { bundledCodexBinary } = load("main/ai/security.js");
const { AI_FILE_TOOLS, AI_ATTACHMENT_TOOLS, AI_AUDIO_TOOLS, AI_CREATIVE_TOOLS } = load("main/ai/tool-server.js");
const { summarizeAiRequestPayload } = load("main/ai/request-payload.js");
const engine = fs.realpathSync(bundledCodexBinary()), sha = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const originalSpawn = cp.spawn, children = new Set(), processes = [];
cp.spawn = function (executable, args, options) {
  if (fs.realpathSync(executable) !== engine || !args.includes("app-server")) { forbiddenProcesses++; throw Error("Unexpected process"); }
  assert.equal(options.shell, false); assert.equal(options.windowsHide, true); assert.equal(options.env.PATH ?? options.env.Path ?? "", "");
  assert.equal(options.env.OPENAI_API_KEY, undefined); assert.equal(options.env.NODE_OPTIONS, undefined);
  assert.equal(options.env.CODEX_HOME, path.join(temporary, "private", "engine"));
  const child = originalSpawn.call(this, executable, args, options), record = { closed: false, code: null, signal: null };
  children.add(child); processes.push(record); child.once("close", (code, signal) => { record.closed = true; record.code = code; record.signal = signal; children.delete(child); });
  return child;
};
for (const name of ["exec", "execFile", "execSync", "execFileSync", "spawnSync", "fork"]) cp[name] = () => { forbiddenProcesses++; throw Error("No scripts/installers or unrelated processes"); };
const response = (item, text, sequence) => {
  const id = `policy_response_${sequence}`, events = [
    { type: "response.created", response: { id, object: "response", status: "in_progress", output: [] } },
    { type: "response.output_item.added", output_index: 0, item: text ? { ...item, status: "in_progress", content: [] } : item },
    ...(text ? [{ type: "response.output_text.delta", item_id: item.id, output_index: 0, content_index: 0, delta: text }] : []),
    { type: "response.output_item.done", output_index: 0, item },
    { type: "response.completed", response: { id, object: "response", status: "completed", model: AI_MODEL, output: [item], usage: { input_tokens: 20, output_tokens: 5, total_tokens: 25 } } },
  ];
  return new Response(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
};
// Numerical projection only: never persist request text, arguments, IDs or images.
const requestShape = body => {
  const bytes = value => Buffer.byteLength(JSON.stringify(value) ?? "", "utf8");
  const input = Array.isArray(body.input) ? body.input : [], extra = input.filter(item => item?.type === "additional_tools");
  const definitions = [...(body.tools ?? []), ...extra.flatMap(item => item.tools ?? [])]
    .flatMap(tool => tool.type === "namespace" ? tool.tools.map(nested => ({ namespace: tool.name, ...nested })) : [tool]);
  const definitionsJson = definitions.map(tool => JSON.stringify(tool));
  const inputGroups = Object.fromEntries(["message", "function_call", "function_call_output", "reasoning", "additional_tools", "other"].map(type => [type, { items: 0, bytes: 0 }]));
  for (const item of input) { const type = Object.hasOwn(inputGroups, item?.type) ? item.type : "other"; inputGroups[type].items++; inputGroups[type].bytes += bytes(item); }
  return { bytes: bytes(body), topLevelInstructionsBytes: bytes(body.instructions), topLevelToolsBytes: bytes(body.tools), inputBytes: bytes(body.input),
    toolDefinitions: definitions.length, repeatedExactDefinitions: definitions.length - new Set(definitionsJson).size, inputGroups };
};
let database, service;
(async () => {
  const content = path.join(temporary, "content"); fs.mkdirSync(content);
  const source = path.join(content, "script.txt"), sourceText = "SYNTHETIC_REFERENCE_ONLY_74923"; fs.writeFileSync(source, sourceText);
  const sourceHash = sha(source), databasePath = path.join(temporary, "fixture.sqlite3");
  database = new XinyingDatabase(databasePath);
  const codec = { available: () => true, encrypt: value => `fixture:${value}`, decrypt: value => value.slice(8) }, store = new AiStore(database, codec);
  store.configure("https://fixture.invalid/v1", "fixture-only-never-a-real-key");
  const bodies = [], toolCalls = [], policies = [], phases = [], payloads = [], observedPayloads = [];
  let phase = "normal-read", step = 0, capturedTools;
  const expected = [...AI_FILE_TOOLS, ...AI_ATTACHMENT_TOOLS, ...AI_AUDIO_TOOLS, ...AI_CREATIVE_TOOLS].sort();
  const definitions = body => [...body.tools, ...body.input.filter(item => item?.type === "additional_tools").flatMap(item => item.tools)]
    .flatMap(tool => tool.type === "namespace" ? tool.tools.map(nested => nested.name) : [tool.name.replace(/^mcp__xinying_pro__/, "")]).sort();
  const provider = async (url, options) => {
    assert.equal(url, "https://fixture.invalid/v1/responses"); assert.equal(options.redirect, "manual");
    const body = JSON.parse(String(options.body)); assert.equal(body.model, AI_MODEL); bodies.push(body); phases.push(phase);
    const payload = summarizeAiRequestPayload(body, String(options.body)); payloads.push(payload);
    assert.equal(payload.bytes, Buffer.byteLength(String(options.body)));
    if (phase !== "compact") assert.deepEqual(observedPayloads.at(-1), payload);
    const names = definitions(body);
    if (phase.startsWith("retry") || phase === "compact") { assert.deepEqual(names, []); assert.equal(body.tool_choice, "none"); }
    else { assert.deepEqual(names, expected); assert.equal(body.tool_choice, "auto"); }
    if (phase.startsWith("fail")) return Response.json({ error: { message: "Synthetic rejected request", code: "invalid_api_key" } }, { status: 401 });
    if ((phase === "normal-read" && step++ === 0) || phase === "retry-malicious") {
      const sequence = bodies.length;
      return response({ id: `policy_tool_${sequence}`, type: "function_call", namespace: "mcp__xinying_pro", name: "read_file", call_id: `policy_call_${sequence}`, arguments: JSON.stringify({ path: source }), status: "completed" }, null, sequence);
    }
    const text = `合成阶段 ${phase} 完成`, sequence = bodies.length;
    return response({ id: `policy_msg_${sequence}`, type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] }, text, sequence);
  };
  const runtime = new AiRuntime(path.join(temporary, "private")); assert.equal(runtime.available(), true);
  const launch = runtime.launch.bind(runtime); let rpc, compactions = 0;
  runtime.launch = connection => {
    rpc = launch(connection);
    rpc.on("notification", event => { if (event.method === "item/completed" && event.params?.item?.type === "contextCompaction") compactions++; });
    return rpc;
  };
  service = new AiDirectorService(store, runtime, (url, key, tools, observe) => {
    capturedTools = tools;
    const modelPolicy = tools.modelPolicy.bind(tools), handle = tools.handle.bind(tools);
    tools.modelPolicy = () => { const value = modelPolicy(); policies.push({ phase, names: [...value.names].sort() }); return value; };
    tools.handle = async request => { const input = await request.clone().json(); if (input.method === "tools/call") toolCalls.push(input.params.name); return handle(request); };
    return new AiApiBridge(url, key, provider, tools, () => {
      const observer = observe?.(); if (!observer) return undefined;
      return { ...observer, payload: value => { observedPayloads.push(structuredClone(value)); observer.payload?.(value); } };
    });
  });
  const id = store.create().conversation.id;
  service.workspace.grant(id, { root: content, mode: "read-only", cloudAnalysis: true, platformUpload: false });
  const settle = async status => {
    const deadline = Date.now() + 30_000;
    while (store.get(id).messages.at(-1)?.status === "streaming" && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
    const last = store.get(id).messages.at(-1); assert.equal(last?.status, status, last?.text); return last;
  };
  const send = async (next, status) => { phase = next; await service.send({ conversationId: id, text: `隔离 ${next}，不生成。`, skillName: null }); return settle(status); };
  await send("normal-read", "completed");
  assert.deepEqual(toolCalls, ["read_file"]); assert.ok(JSON.stringify(bodies[1].input).includes(sourceText));
  const threadId = store.getConversation(id).engineThreadId; assert.ok(threadId);
  phase = "compact"; await rpc.request("thread/compact/start", { threadId });
  const compactDeadline = Date.now() + 15_000;
  while (compactions !== 1 && Date.now() < compactDeadline) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(compactions, 1); assert.equal(phases.at(-1), "compact"); assert.deepEqual(policies.at(-1).names, []);
  const failed = await send("fail-first", "failed");
  store.update(id, { draft: "  保留下一条导演草稿\r\n", draftAttachments: [{ id: "pending-only", name: "pending.txt", path: path.join(content, "must-not-read.env"), kind: "text", size: 1, sourceVersion: "pending" }] });
  const before = store.getConversation(id), failedBefore = structuredClone(failed);
  phase = "retry-good"; await service.retryReply(id, failed.id); await settle("completed");
  assert.deepEqual(store.get(id).messages.find(message => message.id === failed.id), failedBefore);
  for (const key of ["draft", "draftVersion", "draftAttachments", "workspace"]) assert.deepEqual(store.getConversation(id)[key], before[key]);
  assert.ok(!JSON.stringify(bodies.at(-1)).includes("must-not-read.env"));
  assert.deepEqual(toolCalls, ["read_file"]);
  // The deliberately absent pending attachment must remain untouched by retry.
  // Explicitly clear it in this fixture before testing a separate normal send;
  // a normal send correctly validates/consumes its pending attachments.
  store.update(id, { draftAttachments: [] });
  await send("normal-again", "completed");
  const secondFailed = await send("fail-second", "failed");
  phase = "retry-malicious"; await service.retryReply(id, secondFailed.id); await settle("failed");
  assert.deepEqual(toolCalls, ["read_file"]); assert.equal(bodies.length, 8); assert.equal(policies.length, 8);
  assert.deepEqual(phases, ["normal-read", "normal-read", "compact", "fail-first", "retry-good", "normal-again", "fail-second", "retry-malicious"]);
  for (const policy of policies) assert.deepEqual(policy.names, policy.phase.startsWith("retry") || policy.phase === "compact" ? [] : expected);
  assert.equal(store.getConversation(id).engineThreadId, threadId);
  assert.deepEqual(capturedTools.modelPolicy().names, []);
  const catalog = await capturedTools.handle(new Request("http://127.0.0.1/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }) }));
  assert.deepEqual((await catalog.json()).result.tools.map(tool => tool.name).sort(), expected);
  assert.equal(database.db.prepare("SELECT count(*) AS count FROM jobs").get().count, 0);
  const saved = store.get(id), recordedPayloads = saved.executions.map(record => record.modelRequests.payload);
  assert.ok(recordedPayloads.every(payload => payload && Object.values(payload).every(value => Number.isSafeInteger(value) && value >= 0)));
  assert.equal(observedPayloads.length, 7);
  assert.equal(recordedPayloads.reduce((sum, value) => sum + value.reportedRequests, 0), 7);
  const activePayloads = payloads.filter((_, index) => phases[index] !== "compact");
  for (const key of ["bytes", "instructionBytes", "messageBytes", "toolSchemaBytes", "toolResultBytes", "otherInputBytes", "imageParts", "toolDefinitions", "repeatedExactToolDefinitions"]) {
    assert.equal(recordedPayloads.reduce((sum, value) => sum + value[key], 0), activePayloads.reduce((sum, value) => sum + value[key], 0), key);
  }
  assert.ok(!JSON.stringify(recordedPayloads).includes(sourceText));
  await service.shutdown(); service = undefined; database.close(); database = undefined;
  assert.equal(children.size, 0); assert.equal(processes.length, 1); assert.ok(processes.every(item => item.closed));
  database = new XinyingDatabase(databasePath); const reopened = new AiStore(database, codec); assert.deepEqual(reopened.get(id), saved);
  assert.equal(sha(source), sourceHash); assert.equal(unexpectedFetches, 0); assert.equal(forbiddenProcesses, 0);
  assert.ok(!JSON.stringify(bodies).includes("fixture-only-never-a-real-key"));
  process.stdout.write(JSON.stringify({ runtime: { electron: process.versions.electron, node: process.versions.node }, engineHash: sha(engine),
    actualPrivateEngine: true, fixtureModelRequests: bodies.length, actualMcpToolCalls: toolCalls.length, registeredTools: expected.length,
    policies: policies.slice(0, 8), phases, requestShapes: bodies.map(requestShape), payloads, actualHistoryCompactions: compactions, processes, liveProcesses: children.size, unexpectedFetches, forbiddenProcesses,
    contentFreePayloadMetricsVerified: true, recordedPayloadRequests: observedPayloads.length,
    sameThreadPreserved: true, catalogStableWhileIdle: true, cachedToolsFilteredOnRetry: true, normalToolsRestoredNextTurn: true,
    providerToolCallBlockedBeforeMcp: true, pendingDraftAndAttachmentsPreserved: true, sourcePreserved: true, sqliteReopened: true,
    jobs: 0, scriptsExecuted: 0, platformCalls: 0, realModelCalls: 0, liveApiVerified: false, livePlatformVerified: false, productionMainStarted: false }));
})().catch(error => { process.stderr.write(`${error.stack}\n`); process.exitCode = 1; }).finally(async () => {
  await service?.shutdown(); database?.close();
});
