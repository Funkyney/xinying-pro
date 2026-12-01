// Compiled Pro service + real private App Server. Synthetic Responses only;
// never load production main, installed profiles, user files or platform auth.
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
const cp = require("node:child_process"), Module = require("node:module");
assert.ok([4, 6].includes(process.argv.length));
const repo = fs.realpathSync(process.argv[2]), temporary = fs.realpathSync(process.argv[3]);
assert.ok(path.basename(temporary).startsWith("xinying-context-compaction-runtime-"));
const packaged = process.argv.length === 6;
const compiledRoot = packaged ? fs.realpathSync(process.argv[4]) : repo;
if (packaged) {
  assert.equal(path.basename(compiledRoot), "app.asar");
  assert.equal(fs.realpathSync(process.execPath), fs.realpathSync(process.argv[5]));
  assert.equal(path.dirname(path.dirname(compiledRoot)), path.dirname(process.execPath));
  assert.match(JSON.parse(fs.readFileSync(path.join(compiledRoot, "package.json"))).version, /^0\.5\.0-local\.ai-client\.\d+$/);
}
const load = name => require(path.join(compiledRoot, "dist-electron", name));
const originalLoad = Module._load;
const loadedCompiled = new Set();
Module._load = function (name, parent, main) {
  const resolved = typeof name === "string" ? Module._resolveFilename(name, parent, main) : "";
  if ([repo, compiledRoot].some(root => resolved === path.join(root, "dist-electron/main/main.js"))) throw Error("Production main forbidden");
  if (packaged && ["dist-electron", "node_modules"].some(directory => resolved.startsWith(path.join(repo, directory) + path.sep))) throw Error("Repository module fallback forbidden");
  if (resolved.startsWith(path.join(compiledRoot, "dist-electron") + path.sep)) loadedCompiled.add(resolved);
  return originalLoad.call(this, name, parent, main);
};
let unexpectedFetches = 0, forbiddenProcesses = 0;
const nativeFetch = globalThis.fetch;
globalThis.fetch = (input, options) => {
  const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1") { unexpectedFetches++; throw Error("External fetch forbidden"); }
  return nativeFetch(input, options);
};
for (const name of ["node:http", "node:https"]) {
  const mod = require(name);
  for (const method of ["request", "get"]) { const original = mod[method]; mod[method] = function (input, ...args) {
    const hostname = typeof input === "string" || input instanceof URL ? new URL(input).hostname : input?.hostname ?? input?.host;
    if (name !== "node:http" || hostname !== "127.0.0.1") { unexpectedFetches++; throw Error("External HTTP forbidden"); }
    return original.call(this, input, ...args);
  }; }
}
const { XinyingDatabase } = load("core/database.js"), { AiStore } = load("main/ai/store.js");
const { AiDirectorService } = load("main/ai/service.js"), { AiRuntime } = load("main/ai/runtime.js"), { AiApiBridge } = load("main/ai/api-bridge.js");
const { AI_MODEL } = load("shared/ai-contracts.js"), { bundledCodexBinary } = load("main/ai/security.js");
const engine = fs.realpathSync(bundledCodexBinary()), hash = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
if (packaged) assert.ok(engine.startsWith(compiledRoot + ".unpacked" + path.sep), "Private engine must come from the same package");
const originalSpawn = cp.spawn, children = new Set(), processes = [];
cp.spawn = function (executable, args, options) {
  if (fs.realpathSync(executable) !== engine || !args.includes("app-server")) { forbiddenProcesses++; throw Error("Unexpected process"); }
  assert.equal(options.shell, false); assert.equal(options.windowsHide, true); assert.equal(options.env.PATH ?? options.env.Path ?? "", "");
  assert.equal(options.env.OPENAI_API_KEY, undefined); assert.equal(options.env.CODEX_HOME, path.join(temporary, "private", "engine"));
  const child = originalSpawn.call(this, executable, args, options), record = { closed: false, code: null, signal: null };
  children.add(child); processes.push(record); child.once("close", (code, signal) => { children.delete(child); record.closed = true; record.code = code; record.signal = signal; }); return child;
};
for (const name of ["exec", "execFile", "execSync", "execFileSync", "spawnSync", "fork"]) cp[name] = () => { forbiddenProcesses++; throw Error("Scripts/installers forbidden"); };
const messageResponse = (text, sequence) => {
  const id = `synthetic-response-${sequence}`, item = { id: `synthetic-message-${sequence}`, type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] };
  const events = [
    { type: "response.created", response: { id, object: "response", status: "in_progress", output: [] } },
    { type: "response.output_item.added", output_index: 0, item: { ...item, status: "in_progress", content: [] } },
    { type: "response.output_text.delta", item_id: item.id, output_index: 0, content_index: 0, delta: text },
    { type: "response.output_item.done", output_index: 0, item },
    { type: "response.completed", response: { id, object: "response", status: "completed", model: AI_MODEL, output: [item], usage: { input_tokens: 40, output_tokens: 8, total_tokens: 48 } } },
  ];
  return new Response(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
};
let service, database, phase = "warm", tools, toolCalls = 0, compactions = 0, abortedProvider = 0;
const calls = [], turns = [], nativeEvents = [], marker = "SYNTHETIC-CERAMIC-BLUE-HANDLE-RIGHT-REF-ORDER-1-2-6SEC";
const deadline = async (predicate, label) => {
  const end = Date.now() + 25_000;
  while (!predicate() && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 10));
  assert.ok(predicate(), `Deadline: ${label}`);
};
(async () => {
  const databasePath = path.join(temporary, "test.sqlite3"); database = new XinyingDatabase(databasePath);
  const codec = { available: () => true, encrypt: x => x, decrypt: x => x }, store = new AiStore(database, codec);
  store.configure("https://fixture.invalid/v1", "fixture-only-not-a-real-key");
  const sourceSkill = path.join(temporary, "source-skill"); fs.mkdirSync(sourceSkill);
  fs.writeFileSync(path.join(sourceSkill, "SKILL.md"), "---\nname: seedance-20\ndescription: Synthetic isolated compaction skill, not the real director package.\n---\n\nSYNTHETIC-WHOLE-SKILL-RELOAD-MARKER. Keep ceramic blue and ordered references 1 then 2.\n");
  const sourceHash = hash(path.join(sourceSkill, "SKILL.md"));
  const provider = async (_url, options) => {
    const body = JSON.parse(String(options.body)), serialized = JSON.stringify(body); assert.equal(body.model, AI_MODEL);
    const names = (body.tools ?? []).flatMap(tool => tool.type === "namespace" ? tool.tools.map(nested => nested.name) : [tool.name]);
    if (phase.startsWith("compact")) { assert.deepEqual(names, []); assert.equal(body.tool_choice, "none"); }
    assert.ok(!serialized.includes("never-read-pending.env")); assert.ok(!serialized.includes("下一轮草稿"));
    assert.ok(!serialized.includes("fixture-only-not-a-real-key"));
    calls.push({ phase, bytes: Buffer.byteLength(String(options.body)), includesFullSkill: serialized.includes("SYNTHETIC-WHOLE-SKILL-RELOAD-MARKER"), includesSummaryMarker: serialized.includes(marker) });
    if (phase === "compact-abort") {
      assert.ok(options.signal); return new Promise((_resolve, reject) => {
        const stop = () => { abortedProvider++; reject(new DOMException("Fixture cancelled", "AbortError")); };
        options.signal.addEventListener("abort", stop, { once: true }); if (options.signal.aborted) stop();
      });
    }
    return messageResponse(phase === "compact" ? `Summary of synthetic decisions: ${marker}. No operations authorized. Use saved plan for parameters.` : `Synthetic ${phase} complete.`, calls.length);
  };
  const runtime = new AiRuntime(path.join(temporary, "private")), launch = runtime.launch.bind(runtime); assert.equal(runtime.available(), true);
  runtime.launch = connection => {
    const rpc = launch(connection), request = rpc.request.bind(rpc);
    rpc.request = (method, params, timeout) => {
      if (method === "turn/start") turns.push({ phase, threadId: params.threadId, skillInputs: params.input.filter(item => item.type === "skill").length, model: params.model });
      if (method === "thread/compact/start") compactions++;
      return request(method, params, timeout);
    };
    rpc.on("notification", event => {
      if ((event.method === "item/started" || event.method === "item/completed") && event.params?.item?.type === "contextCompaction") nativeEvents.push(event.method);
    }); return rpc;
  };
  service = new AiDirectorService(store, runtime, (url, key, server, observe) => {
    tools = server; const handle = server.handle.bind(server);
    server.handle = async request => { const body = await request.clone().json(); if (body.method === "tools/call") toolCalls++; return handle(request); };
    return new AiApiBridge(url, key, provider, server, observe);
  }, undefined, null);
  service.skillManager.importDirectory(sourceSkill);
  const id = store.create().conversation.id; store.update(id, { skillName: "seedance-20", title: "Isolated synthetic compaction" });
  const send = async next => { phase = next; await service.send({ conversationId: id, text: `Synthetic ${next}; no tool or generation.`, skillName: "seedance-20" }); await deadline(() => store.get(id).messages.at(-1)?.status !== "streaming", next); assert.equal(store.get(id).messages.at(-1).status, "completed"); };
  await send("warm"); await send("reuse"); const threadId = store.getConversation(id).engineThreadId;
  assert.equal(turns[0].skillInputs, 1); assert.equal(turns[1].skillInputs, 0);
  store.update(id, { draft: "  下一轮草稿\r\n原文保留。  ", draftAttachments: [{ id: "pending", name: "pending.txt", path: path.join(temporary, "never-read-pending.env"), kind: "text", size: 5, sourceVersion: "pending" }] });
  const plan = { id: "synthetic-plan", conversationId: id, revision: 1, target: { localProjectId: "project", name: "Synthetic project", workspaceId: "workspace", catalogProjectId: "catalog", remoteProjectId: "remote", sessionId: "session", platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=session" }, project: { id: "project", name: "Synthetic project" }, manifest: { version: 1, projectId: "project", prompt: marker, count: 1, replaceMaterials: true, materials: [{ kind: "file", path: "01.png" }, { kind: "file", path: "02.png" }], settings: { modelName: "Seedance 2.5 全能参考", duration: 6, autoPortraitAudit: true } }, sources: [], materialLabels: ["@图1", "@图2"], workbenchVersion: "unchanged", authorizationCount: 0, createdAt: "", updatedAt: "", appliedAt: null };
  store.saveGenerationPlan(plan, 0);
  const before = store.get(id); phase = "compact"; await service.compactContext(id);
  const after = store.get(id); assert.deepEqual(after.conversation, before.conversation); assert.deepEqual(after.generationPlan, before.generationPlan);
  assert.deepEqual(after.messages.slice(0, before.messages.length), before.messages); assert.equal(after.messages.length, before.messages.length + 1);
  const maintenance = after.messages.at(-1); assert.equal(maintenance.operation, "context-compaction"); assert.equal(maintenance.status, "completed");
  const maintenanceExecution = after.executions.find(record => record.id === maintenance.id); assert.equal(maintenanceExecution.status, "completed"); assert.equal(maintenanceExecution.model, AI_MODEL);
  assert.equal(maintenanceExecution.modelRequests.attempted, 1); assert.equal(maintenanceExecution.modelRequests.completed, 1); assert.equal(maintenanceExecution.modelRequests.input.tokens, 40);
  assert.deepEqual(maintenanceExecution.tools, []); assert.equal(maintenanceExecution.modelRequests.payload.reportedRequests, 1);
  // This explicit fixture edit is not performed by the feature. Normal sends
  // correctly validate/consume pending attachments, so clear this absent stub.
  store.update(id, { draft: "", draftAttachments: [] }); await send("after");
  assert.equal(turns[2].skillInputs, 1); assert.ok(calls.find(call => call.phase === "after").includesSummaryMarker); assert.ok(calls.find(call => call.phase === "after").includesFullSkill);
  phase = "compact-abort"; const abort = new AbortController(), stopped = service.compactContext(id, abort.signal);
  const failed = assert.rejects(stopped, /停止|中断/); await deadline(() => calls.some(call => call.phase === "compact-abort"), "provider entered cancellation");
  abort.abort(); await failed; await deadline(() => children.size === 0 && abortedProvider === 1, "owned engine/provider drained");
  assert.equal(store.get(id).messages.at(-1).status, "interrupted"); assert.equal(compactions, 2); await send("recover");
  assert.equal(store.getConversation(id).engineThreadId, threadId); assert.equal(turns[3].skillInputs, 1); assert.deepEqual(store.get(id).generationPlan, before.generationPlan);
  assert.equal(compactions, 2); assert.equal(toolCalls, 0); assert.equal(database.db.prepare("SELECT count(*) AS n FROM jobs").get().n, 0);
  assert.deepEqual(turns.map(turn => turn.phase), ["warm", "reuse", "after", "recover"]); assert.ok(turns.every(turn => turn.threadId === threadId && turn.model === AI_MODEL));
  assert.deepEqual(calls.map(call => call.phase), ["warm", "reuse", "compact", "after", "compact-abort", "recover"]);
  assert.equal(hash(path.join(sourceSkill, "SKILL.md")), sourceHash); assert.equal(unexpectedFetches, 0); assert.equal(forbiddenProcesses, 0);
  await service.shutdown(); service = undefined; const saved = store.get(id); database.close(); database = new XinyingDatabase(databasePath); assert.deepEqual(new AiStore(database, codec).get(id), saved);
  assert.equal(children.size, 0); assert.equal(processes.length, 2); assert.ok(processes.every(record => record.closed));
  const compiledModuleHashes = Object.fromEntries([...loadedCompiled].sort().map(file => [path.relative(compiledRoot, file), hash(file)]));
  for (const name of ["context-compaction", "service", "store", "api-bridge", "runtime"]) assert.ok(compiledModuleHashes[path.join("dist-electron/main/ai", name + ".js")]);
  process.stdout.write(JSON.stringify({ runtime: { electron: process.versions.electron, node: process.versions.node }, engineHash: hash(engine), actualPrivateEngine: true,
    compiledRoot, executable: process.execPath, actualPackagedModules: packaged, actualPackagedEngine: packaged, compiledModuleHashes,
    fixtureModelRequests: calls.length, calls, turns: turns.map(({ threadId: _id, ...rest }) => rest), nativeEvents, explicitCompactions: compactions, abortedProvider,
    maintenanceUsageRecorded: true, localHistoryDraftAttachmentsPlanPreserved: true, fullSkillReloadedAfterCompaction: true, sameThreadResumedAfterCancellation: true, sqliteReopened: true,
    processes, liveProcesses: children.size, actualToolCalls: toolCalls, unexpectedFetches, forbiddenProcesses, sourcePreserved: true,
    productionMainStarted: false, realModelCalls: 0, platformCalls: 0, paidGenerations: 0, liveApiVerified: false, livePlatformVerified: false }));
})().catch(error => { process.stderr.write(`${error.stack}\n`); process.exitCode = 1; }).finally(async () => { await service?.shutdown(); database?.close(); });
