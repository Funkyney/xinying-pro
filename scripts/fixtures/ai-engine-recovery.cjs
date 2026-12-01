const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const { createHash } = require("node:crypto"), Module = require("node:module");
const [repo, temporary] = process.argv.slice(2);
assert.equal(path.dirname(temporary), fs.realpathSync(os.tmpdir()));
assert.match(path.basename(temporary), /^xinying-engine-recovery-/);
const compiled = file => require(path.join(repo, "dist-electron", file));
const { XinyingDatabase } = compiled("core/database.js"), { AiStore } = compiled("main/ai/store.js");
const { AiDirectorService } = compiled("main/ai/service.js"), { AiRuntime } = compiled("main/ai/runtime.js"), { AiApiBridge } = compiled("main/ai/api-bridge.js");
const { createManagedDataBackup, inspectManagedDataBackup, stageManagedDataRecoveryWithReboundEngine } = compiled("main/managed-data-backup.js");
const { rebindManagedEngineRollouts } = compiled("main/managed-engine-recovery.js"), { isolatedAiTurn } = compiled("main/ai/isolated-turn.js");
const { AI_MODEL } = compiled("shared/ai-contracts.js"), Sqlite = require(require.resolve("better-sqlite3", { paths: [repo] }));
const originalLoad = Module._load;
Module._load = function (request, ...args) { assert.notEqual(request, path.join(repo, "dist-electron/main/main.js")); return Reflect.apply(originalLoad, this, [request, ...args]); };
const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const data = path.join(temporary, "source"), archive = path.join(temporary, "archive"), candidate = path.join(temporary, "candidate");
const control = { assertIdle() {}, signal: new AbortController().signal };
const codec = { available: () => true, encrypt: value => `fixture:${value}`, decrypt: value => value.slice(8) };
let database, service, rpc, bridge; const requests = [], processClosures = [];
let networkCalls = 0;
const noNetwork = () => { networkCalls++; throw Error("External network forbidden in this fixture"); };
globalThis.fetch = noNetwork;
for (const module of ["node:http", "node:https"]) { const net = require(module); net.request = noNetwork; net.get = noNetwork; }
function completion(text) {
  const item = { id: "msg_fixture", type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] };
  return new Response([
    { type: "response.created", response: { id: "resp_fixture", object: "response", status: "in_progress", output: [] } },
    { type: "response.output_item.added", output_index: 0, item: { ...item, status: "in_progress", content: [] } },
    { type: "response.output_text.delta", item_id: item.id, output_index: 0, content_index: 0, delta: text },
    { type: "response.output_item.done", output_index: 0, item },
    { type: "response.completed", response: { id: "resp_fixture", object: "response", status: "completed", model: AI_MODEL, output: [item], usage: { input_tokens: 20, output_tokens: 5, total_tokens: 25 } } },
  ].map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
}
const deadline = async check => { const until = Date.now() + 30000; while (!check()) { assert.ok(Date.now() < until, "fixture operation timeout"); await new Promise(resolve => setTimeout(resolve, 25)); } };
function runtimeAt(root) {
  const runtime = new AiRuntime(root), launch = runtime.launch.bind(runtime);
  runtime.launch = connection => { const engine = launch(connection); const closure = { closed: false }; processClosures.push(closure); engine.child.once("close", (code, signal) => { closure.code = code; closure.signal = signal; }); engine.once("processClosed", () => { closure.closed = true; }); return engine; };
  return runtime;
}
(async () => {
  try {
    fs.mkdirSync(data); database = new XinyingDatabase(path.join(data, "xinying.sqlite3")); const store = new AiStore(database, codec);
    store.configure("https://fixture.invalid/v1", "fixture-only-never-a-real-api-key");
    service = new AiDirectorService(store, runtimeAt(path.join(data, "ai-director")), (url, key, tools, observe) => new AiApiBridge(url, key, async (_url, options) => {
      requests.push(JSON.parse(String(options.body))); return completion("RECOVERY_ORIGINAL_ASSISTANT_MARKER");
    }, tools, observe));
    const conversation = store.create().conversation;
    await service.send({ conversationId: conversation.id, text: "RECOVERY_ORIGINAL_USER_MARKER", skillName: null });
    await deadline(() => store.get(conversation.id).messages.at(-1)?.status === "completed");
    const threadId = store.getConversation(conversation.id).engineThreadId; assert.ok(threadId);
    store.update(conversation.id, { draft: "UNSENT_DRAFT_DO_NOT_SEND" });
    const receipt = { id: "unknown-paid-receipt", status: "attention", error: "Unknown receipt, never replay" };
    database.db.prepare("INSERT INTO ai_generation_submissions VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(receipt.id, conversation.id, "fixture-plan", 1, "fixture-project", "attention", JSON.stringify(receipt), "{}");
    await service.shutdown(); service = undefined; assert.ok(processClosures.every(item => item.closed));
    const backup = await createManagedDataBackup(data, archive, control);
    const staged = await stageManagedDataRecoveryWithReboundEngine(archive, candidate, backup.token, control);
    assert.equal(staged.permitsActivation, false); assert.equal(staged.engineRecovery.changes.length, 1); assert.equal(staged.engineRecovery.databases.length, 2);
    assert.throws(() => new XinyingDatabase(path.join(candidate, "xinying.sqlite3")), /待核对/);
    assert.throws(() => new AiRuntime(path.join(candidate, "ai-director")).launch({ baseUrl: "http://127.0.0.1:9/v1", token: "fixture" }), /待核对/);
    const allHashes = root => { const output = {}; const walk = relative => { for (const entry of fs.readdirSync(path.join(root, relative), { withFileTypes: true })) { const name = path.join(relative, entry.name); if (entry.isDirectory()) walk(name); else output[name] = hash(path.join(root, name)); } }; walk(""); return output; };
    const candidateBefore = allHashes(candidate), archiveBefore = allHashes(archive);
    const sourceEngine = path.join(data, "ai-director/engine"), savedEngine = path.join(data, "ai-director/retained-engine-not-at-original-path");
    // Fixture-only, verified explicit paths. Keep all files; make the original
    // location unavailable so a migrated read cannot pass by using it.
    assert.equal(path.dirname(sourceEngine), path.join(data, "ai-director")); assert.ok(!fs.existsSync(savedEngine));
    fs.renameSync(sourceEngine, savedEngine);
    const savedBefore = allHashes(savedEngine);
    const probe = path.join(temporary, "isolated-engine-verification"); fs.mkdirSync(path.join(probe, "ai-director"), { recursive: true });
    fs.cpSync(path.join(archive, "payload/ai-director/engine"), path.join(probe, "ai-director/engine"), { recursive: true, errorOnExist: true, force: false });
    // Do not launch in the recovery candidate or remove its persistent hold.
    // This separate disposable fixture has no application database or grants.
    const manifest = JSON.parse(fs.readFileSync(path.join(archive, "manifest.json"), "utf8"));
    const rebound = rebindManagedEngineRollouts(probe, manifest.sourceDataDir, manifest.entries, () => {});
    assert.equal(rebound.changes.length, 1); assert.equal(rebound.databases.length, 2);
    const state = new Sqlite(path.join(candidate, "ai-director/engine/state_5.sqlite"), { readonly: true, fileMustExist: true });
    try { assert.equal(state.prepare("SELECT rollout_path FROM threads WHERE id=?").get(threadId).rollout_path, path.join(candidate, ...rebound.changes[0].relativePath.split("/"))); assert.equal(state.pragma("journal_mode", { simple: true }), "delete"); } finally { state.close(); }
    bridge = new AiApiBridge("https://fixture.invalid/v1", "fixture-only-never-a-real-api-key", async (_url, options) => { requests.push(JSON.parse(String(options.body))); return completion("RECOVERY_CONTINUED_ASSISTANT_MARKER"); });
    rpc = runtimeAt(path.join(probe, "ai-director")).launch({ ...await bridge.start(), toolsEnabled: false });
    await rpc.request("initialize", { clientInfo: { name: "xinying_engine_recovery_fixture", title: "Isolated recovery verification", version: "0.0.0" } }); rpc.notify("initialized");
    let read, resume;
    try { read = { ok: true, result: await rpc.request("thread/read", { threadId, includeTurns: true }) }; } catch (error) { read = { ok: false, error: String(error) }; }
    try { resume = { ok: true, result: await rpc.request("thread/resume", { threadId, model: AI_MODEL, modelProvider: "xinying_pro", cwd: path.join(probe, "ai-director/workspace"), sandbox: "read-only", approvalPolicy: "on-request", excludeTurns: true }) }; } catch (error) { resume = { ok: false, error: String(error) }; }
    assert.ok(read.ok, read.error); assert.ok(resume.ok, resume.error);
    assert.equal(read.result.thread.id, threadId); assert.equal(resume.result.thread.id, threadId);
    assert.ok(JSON.stringify(read.result).includes("RECOVERY_ORIGINAL_USER_MARKER")); assert.ok(JSON.stringify(read.result).includes("RECOVERY_ORIGINAL_ASSISTANT_MARKER"));
    const continuation = await isolatedAiTurn(rpc, threadId, [{ type: "text", text: "RECOVERY_CONTINUATION_USER_MARKER", text_elements: [] }], new AbortController().signal);
    assert.equal(continuation.text, "RECOVERY_CONTINUED_ASSISTANT_MARKER"); assert.equal(requests.length, 2);
    for (const marker of ["RECOVERY_ORIGINAL_USER_MARKER", "RECOVERY_ORIGINAL_ASSISTANT_MARKER", "RECOVERY_CONTINUATION_USER_MARKER"]) assert.ok(JSON.stringify(requests[1].input).includes(marker), marker);
    assert.ok(!JSON.stringify(requests).includes("UNSENT_DRAFT_DO_NOT_SEND")); assert.ok(requests.every(request => request.model === AI_MODEL));
    rpc.close(); await rpc.waitForExit(); rpc = undefined;
    bridge.close(); await bridge.drain(); bridge = undefined;
    assert.deepEqual(allHashes(savedEngine), savedBefore); assert.deepEqual(allHashes(candidate), candidateBefore); assert.deepEqual(allHashes(archive), archiveBefore);
    assert.deepEqual(await inspectManagedDataBackup(archive, control), backup);
    assert.equal(hash(path.join(candidate, "xinying.sqlite3")), hash(path.join(archive, "payload/xinying.sqlite3")));
    const candidateDb = new Sqlite(path.join(candidate, "xinying.sqlite3"), { readonly: true, fileMustExist: true });
    try { assert.equal(JSON.parse(candidateDb.prepare("SELECT data_json FROM ai_conversations WHERE id=?").get(conversation.id).data_json).draft, "UNSENT_DRAFT_DO_NOT_SEND"); assert.equal(candidateDb.prepare("SELECT data_json FROM ai_generation_submissions WHERE id=?").get(receipt.id).data_json, JSON.stringify(receipt)); assert.equal(candidateDb.prepare("SELECT count(*) AS count FROM jobs").get().count, 0); assert.equal(candidateDb.pragma("integrity_check", { simple: true }), "ok"); } finally { candidateDb.close(); }
    const report = { runtime: process.versions, threadId, requests: requests.length, read: { ok: read.ok }, resume: { ok: resume.ok }, continuation: { text: continuation.text, deltas: continuation.deltas, priorMessagesActuallySent: true }, processClosures, networkCalls, engineRecovery: staged.engineRecovery,
      originalUnavailable: !fs.existsSync(sourceEngine), originalPreserved: true, candidatePreservedDuringProbe: true, archivePreserved: true, draftPreserved: true, paidReceiptPreserved: true, jobs: 0,
      candidateHeld: fs.existsSync(path.join(candidate, "managed-recovery-hold.json")), runtimeHoldEnforced: true, archiveDatabaseHash: hash(path.join(archive, "payload/xinying.sqlite3")), temporary };
    fs.writeFileSync(path.join(temporary, "probe.json"), JSON.stringify(report, null, 2));
    process.stdout.write(JSON.stringify(report) + "\n");
  } finally { if (rpc) { rpc.close(); await rpc.waitForExit(); } if (bridge) { bridge.close(); await bridge.drain(); } await service?.shutdown(); database?.close(); }
})().catch(error => { process.stderr.write(String(error.stack ?? error) + "\n"); process.exitCode = 1; });
