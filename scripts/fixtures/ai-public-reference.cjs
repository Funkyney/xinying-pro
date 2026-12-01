// Compiled Pro + actual private App Server + synthetic model/DNS/page answers.
// No production main, installed profile, real key, public HTTP or paid task.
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
const { AiPublicReferenceReader } = load("main/ai/public-reference.js"), { AI_MODEL } = load("shared/ai-contracts.js");
const { bundledCodexBinary } = load("main/ai/security.js");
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
const completion = (item, sequence, text) => {
  const id = `reference_response_${sequence}`, events = [
    { type: "response.created", response: { id, object: "response", status: "in_progress", output: [] } },
    { type: "response.output_item.added", output_index: 0, item: text ? { ...item, status: "in_progress", content: [] } : item },
    ...(text ? [{ type: "response.output_text.delta", item_id: item.id, output_index: 0, content_index: 0, delta: text }] : []),
    { type: "response.output_item.done", output_index: 0, item },
    { type: "response.completed", response: { id, object: "response", status: "completed", model: AI_MODEL, output: [item], usage: { input_tokens: 20, output_tokens: 5, total_tokens: 25 } } },
  ];
  return new Response(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
};
let database, service;
(async () => {
  const source = path.join(temporary, "source.txt"); fs.writeFileSync(source, "SYNTHETIC_SOURCE_DO_NOT_CHANGE"); const sourceHash = sha(source);
  const databasePath = path.join(temporary, "fixture.sqlite3"); database = new XinyingDatabase(databasePath);
  const codec = { available: () => true, encrypt: value => `fixture:${value}`, decrypt: value => value.slice(8) }, store = new AiStore(database, codec);
  store.configure("https://fixture.invalid/v1", "fixture-only-not-for-public-page");
  const url = "https://docs.example.org/guide?lang=zh", marker = "SYNTHETIC_PUBLIC_REFERENCE_89413", bytes = Buffer.from(`<h1>${marker}</h1><p>Source last updated 2026-06-20.</p><script>not executed</script>`);
  let phase = "approved", resolveCount = 0, pageCount = 0, confirmations = 0, releaseApproval, approvalSignal, step = 0, blockedHop = false;
  const reader = new AiPublicReferenceReader({
    resolve: async (hostname, signal) => { assert.equal(hostname, "docs.example.org"); assert.equal(signal.aborted, false); resolveCount++;
      return phase === "private-redirect" && blockedHop ? [{ address: "169.254.169.254", family: 4 }] : [{ address: "93.184.215.14", family: 4 }]; },
    get: async (target, pinned, signal) => { pageCount++; assert.equal(pinned.address, "93.184.215.14"); assert.equal(signal.aborted, false); assert.equal(target.href, url);
      if (phase === "private-redirect") { blockedHop = true; return { status: 302, location: "/metadata", contentType: "text/plain", bytes: Buffer.alloc(0) }; }
      return { status: 200, contentType: "text/html; charset=utf-8", bytes }; },
  });
  reader.setConfirmation(async (input, signal) => {
    confirmations++; assert.equal(input.url, url); assert.equal(input.maxBytes, 1024 * 1024); assert.equal(signal.aborted, false);
    if (phase === "denied") return false;
    if (phase === "interrupted") { approvalSignal = signal; return new Promise(resolve => { releaseApproval = () => resolve(true); }); }
    return true;
  });
  const bodies = [], toolCalls = [], outputs = [], namesFor = body => [...body.tools, ...body.input.filter(item => item?.type === "additional_tools").flatMap(item => item.tools)]
    .flatMap(tool => tool.type === "namespace" ? tool.tools.map(nested => nested.name) : [tool.name.replace(/^mcp__xinying_pro__/, "")]).sort();
  const provider = async (target, options) => {
    assert.equal(target, "https://fixture.invalid/v1/responses"); const body = JSON.parse(String(options.body)); assert.equal(body.model, AI_MODEL);
    bodies.push(body); const names = namesFor(body); assert.equal(names.length, 28); assert.ok(names.includes("read_web_reference"));
    assert.ok(JSON.stringify(body.input).includes("读取时间不是发布日期"));
    const sequence = bodies.length;
    if (step++ === 0) return completion({ id: `reference_tool_${sequence}`, type: "function_call", namespace: "mcp__xinying_pro", name: "read_web_reference", call_id: `reference_call_${phase}`, arguments: JSON.stringify({ url }), status: "completed" }, sequence);
    const output = body.input.filter(item => item.type === "function_call_output").at(-1); assert.ok(output);
    outputs.push({ phase, output: JSON.stringify(output) });
    if (phase === "approved" || phase === "recovered") { assert.ok(JSON.stringify(output).includes(marker)); assert.ok(JSON.stringify(output).includes("fetchedAt")); }
    if (phase === "denied") assert.ok(JSON.stringify(output).includes("已取消公开资料读取"));
    if (phase === "private-redirect") assert.ok(JSON.stringify(output).includes("域名包含内网"));
    const text = `合成阶段 ${phase} 完成；不生成。`;
    return completion({ id: `reference_msg_${sequence}`, type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] }, sequence, text);
  };
  const runtime = new AiRuntime(path.join(temporary, "private")); assert.equal(runtime.available(), true);
  service = new AiDirectorService(store, runtime, (target, key, tools, observe) => {
    const handle = tools.handle.bind(tools);
    tools.handle = async request => { const input = await request.clone().json(); if (input.method === "tools/call") toolCalls.push(input.params.name); return handle(request); };
    return new AiApiBridge(target, key, provider, tools, observe);
  }, undefined, null, undefined, {}, reader);
  const id = store.create().conversation.id;
  const wait = async predicate => { const deadline = Date.now() + 20_000; while (!predicate() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10)); assert.ok(predicate(), "fixture observation deadline"); };
  const send = async next => { phase = next; step = 0; await service.send({ conversationId: id, text: `隔离测试 ${next}，读取公开资料，不生成。`, skillName: null }); };
  const settle = async status => { await wait(() => store.get(id).messages.at(-1)?.status !== "streaming"); assert.equal(store.get(id).messages.at(-1)?.status, status, store.get(id).messages.at(-1)?.text); };
  await send("approved"); await settle("completed"); const threadId = store.getConversation(id).engineThreadId;
  assert.equal(pageCount, 1); assert.equal(resolveCount, 1); assert.equal(confirmations, 1); assert.equal(store.getConversation(id).workspace, null);
  await send("denied"); await settle("completed"); assert.equal(pageCount, 1); assert.equal(resolveCount, 1);
  await send("private-redirect"); await settle("completed"); assert.equal(pageCount, 2); assert.equal(resolveCount, 3);
  await send("interrupted"); await wait(() => typeof releaseApproval === "function");
  store.update(id, { draft: "保留停止期间的新草稿" }); await service.interrupt(id); assert.equal(approvalSignal.aborted, true);
  releaseApproval(); await reader.drain(); await settle("interrupted"); assert.equal(store.getConversation(id).draft, "保留停止期间的新草稿");
  assert.equal(pageCount, 2); assert.equal(resolveCount, 3);
  await send("recovered"); await settle("completed"); assert.equal(store.getConversation(id).engineThreadId, threadId);
  assert.equal(bodies.length, 9); assert.equal(confirmations, 5); assert.deepEqual(toolCalls, Array(5).fill("read_web_reference"));
  assert.equal(resolveCount, 4); assert.equal(pageCount, 3); assert.equal(store.getConversation(id).workspace, null);
  assert.ok(!JSON.stringify(bodies).includes("fixture-only-not-for-public-page")); assert.equal(database.db.prepare("SELECT count(*) AS count FROM jobs").get().count, 0);
  const saved = store.get(id); await service.shutdown(); service = undefined; database.close(); database = undefined;
  assert.equal(children.size, 0); assert.equal(processes.length, 1); assert.ok(processes.every(item => item.closed));
  database = new XinyingDatabase(databasePath); const reopened = new AiStore(database, codec); assert.deepEqual(reopened.get(id), saved);
  assert.equal(sha(source), sourceHash); assert.equal(unexpectedFetches, 0); assert.equal(forbiddenProcesses, 0);
  process.stdout.write(JSON.stringify({ runtime: { electron: process.versions.electron, node: process.versions.node }, engineHash: sha(engine), actualPrivateEngine: true,
    fixtureModelRequests: bodies.length, actualMcpToolCalls: toolCalls.length, registeredTools: 28, syntheticConfirmations: confirmations, syntheticDnsResolutions: resolveCount, syntheticPageReads: pageCount,
    approvedReferenceReachedModel: true, denialNoNetwork: true, privateRedirectBlocked: true, interruptedApprovalDiscarded: true, nextTurnRecovered: true,
    sameThreadPreserved: true, noLocalPermissionGranted: true, sourcePreserved: true, sqliteReopened: true, processes, liveProcesses: children.size, unexpectedFetches, forbiddenProcesses,
    jobs: 0, scriptsExecuted: 0, platformCalls: 0, realModelCalls: 0, liveWebsiteVerified: false, nativeHumanApprovalVerified: false, productionMainStarted: false }));
})().catch(error => { process.stderr.write(`${error.stack}\n`); process.exitCode = 1; }).finally(async () => { await service?.shutdown(); database?.close(); });
