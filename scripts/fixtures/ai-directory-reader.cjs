// Actual compiled workspace/search/MCP and native SQLite, synthetic files only.
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
const Module = require("node:module"), cp = require("node:child_process");
assert.equal(process.argv.length, 4);
const repo = fs.realpathSync(process.argv[2]), temporary = fs.realpathSync(process.argv[3]);
assert.ok(path.basename(temporary).startsWith("xinying-directory-reader-runtime-"));
const originalLoad = Module._load;
Module._load = function (name, parent, main) {
  if (Module._resolveFilename(name, parent, main) === path.join(repo, "dist-electron/main/main.js")) throw Error("Production main forbidden");
  return originalLoad.call(this, name, parent, main);
};
let networkCalls = 0, forbiddenProcesses = 0;
globalThis.fetch = () => { networkCalls++; throw Error("No network requests"); };
for (const name of ["node:http", "node:https"]) for (const method of ["get", "request"]) require(name)[method] = () => { networkCalls++; throw Error("No network requests"); };
for (const name of ["connect", "createConnection"]) require("node:net")[name] = () => { networkCalls++; throw Error("No sockets"); };
require("node:tls").connect = () => { networkCalls++; throw Error("No sockets"); };
for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) cp[name] = () => { forbiddenProcesses++; throw Error("No child processes"); };
const load = file => require(path.join(repo, "dist-electron", file));
const { XinyingDatabase } = load("core/database.js"), { AiStore } = load("main/ai/store.js"), { AiWorkspaceService } = load("main/ai/workspace.js");
const { AiToolServer } = load("main/ai/tool-server.js"), { AiSkillManager } = load("main/ai/skills.js");
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
let database, workspace, tools, activeStats;
const open = fs.opendirSync, handles = new Set();
fs.opendirSync = function (...args) {
  const directory = open.apply(this, args), stats = activeStats, read = directory.readSync.bind(directory), close = directory.closeSync.bind(directory);
  if (!stats) throw Error("Unmeasured directory reader");
  stats.directoryOpens++; handles.add(directory); stats.openDirectories++; stats.peakOpenDirectories = Math.max(stats.peakOpenDirectories, stats.openDirectories);
  directory.readSync = () => { stats.rawReads++; return read(); };
  directory.closeSync = () => { const value = close(); assert.ok(handles.delete(directory)); stats.directoryCloses++; stats.openDirectories--; return value; };
  return directory;
};
(async () => {
  const content = path.join(temporary, "content"), wide = path.join(content, "wide"), text = path.join(content, "text");
  fs.mkdirSync(content); fs.mkdirSync(wide); fs.mkdirSync(text);
  for (let index = 0; index < 3_000; index++) fs.writeFileSync(path.join(wide, `reference-${String(index).padStart(4, "0")}.png`), `synthetic image bytes ${index}`);
  for (let index = 0; index < 751; index++) fs.writeFileSync(path.join(text, `script-${String(index).padStart(4, "0")}.txt`), `synthetic unchanged script ${index}\n`);
  const originalBytes = () => sha(JSON.stringify([wide, text].flatMap(folder => fs.readdirSync(folder).sort().map(name => [path.relative(content, path.join(folder, name)), sha(fs.readFileSync(path.join(folder, name)))]))));
  const beforeBytes = originalBytes(), databasePath = path.join(temporary, "fixture.sqlite3");
  database = new XinyingDatabase(databasePath);
  const codec = { available: () => false, encrypt() { throw Error("No secrets"); }, decrypt() { throw Error("No secrets"); } }, store = new AiStore(database, codec);
  workspace = new AiWorkspaceService(store, database);
  const id = store.create().conversation.id;
  workspace.grant(id, { root: content, mode: "read-only", cloudAnalysis: true, platformUpload: false });
  store.update(id, { title: "隔离目录读取验证", draft: "  保留导演草稿，不上传、不生成。\n素材顺序与参数不得因搜索改变。  " });
  const initial = store.get(id), originalPage = workspace.page;
  const freshStats = () => ({ directoryOpens: 0, rawReads: 0, directoryCloses: 0, openDirectories: 0, peakOpenDirectories: 0 });
  const listCount = () => database.db.prepare("SELECT COUNT(*) AS count FROM ai_file_access WHERE conversation_id = ? AND operation = 'list' AND allowed = 1").get(id).count;
  async function measured(action) {
    assert.equal(activeStats, undefined); assert.equal(handles.size, 0);
    const stats = freshStats(), countBefore = listCount(), start = performance.now(); activeStats = stats;
    try {
      const result = await action(); assert.equal(handles.size, 0); assert.equal(stats.openDirectories, 0); assert.equal(stats.directoryCloses, stats.directoryOpens);
      return { result, metrics: { ...stats, elapsedMs: performance.now() - start, authorizedListBatches: listCount() - countBefore } };
    } finally { activeStats = undefined; }
  }
  async function benchmark(method, scope) {
    const input = { query: "absent-never-in-fixture", path: scope };
    // Reconstruct only the former reopen/skip scheduling using the same compiled
    // authorization, scan budgets, sorting, search core and SQLite. Not an old binary.
    workspace.page = function (conversation, candidate, cloud, cursor) { return originalPage.call(this, conversation, candidate, cloud, cursor); };
    const baseline = await measured(() => workspace[method](id, input));
    workspace.page = originalPage;
    const optimized = await measured(() => workspace[method](id, input));
    assert.deepEqual(optimized.result, baseline.result); assert.equal(optimized.result.nextCursor, null);
    assert.equal(optimized.metrics.authorizedListBatches, baseline.metrics.authorizedListBatches);
    assert.equal(optimized.metrics.directoryOpens, 1); assert.equal(optimized.metrics.peakOpenDirectories, 1);
    assert.ok(baseline.metrics.directoryOpens > 1); assert.ok(baseline.metrics.rawReads > optimized.metrics.rawReads);
    return { baseline: { ...baseline.metrics, algorithm: "reconstructed former reopen-and-skip scheduling; not an installed binary" }, optimized: optimized.metrics, result: optimized.result };
  }
  const filename = await benchmark("searchPage", wide), body = await benchmark("searchContentPage", text);
  assert.equal(filename.result.totalScannedEntries, 3_000); assert.equal(filename.optimized.rawReads, 3_001);
  assert.equal(filename.baseline.directoryOpens, 12); assert.equal(filename.baseline.rawReads, 19_512);
  assert.equal(body.result.totalScannedFiles, 751); assert.equal(body.optimized.rawReads, 752);
  const continuationPages = [];
  let cursor;
  do {
    const page = await measured(() => workspace.searchPage(id, { query: "reference-", path: wide, ...(cursor ? { cursor } : {}) }));
    continuationPages.push(page); cursor = page.result.nextCursor;
    assert.equal(handles.size, 0); assert.ok(continuationPages.length <= 30);
  } while (cursor);
  assert.equal(new Set(continuationPages.flatMap(page => page.result.files.map(file => file.path))).size, 3_000);
  assert.equal(continuationPages.length, 30);
  const localId = store.create().conversation.id;
  workspace.grant(localId, { root: content, mode: "read-only", cloudAnalysis: false, platformUpload: false });
  const abort = new AbortController(), cancelled = await measured(async () => {
    const pending = workspace.searchPage(localId, { query: "absent", path: wide }, false, abort.signal);
    const denied = assert.rejects(pending, /停止|权限/); assert.equal(handles.size, 1); abort.abort(); await denied; return "cancelled";
  });
  const revoked = await measured(async () => {
    const pending = workspace.searchPage(localId, { query: "absent", path: wide });
    const denied = assert.rejects(pending); assert.equal(handles.size, 1); workspace.revoke(localId); await denied; return "revoked";
  });
  tools = new AiToolServer(workspace, new AiSkillManager(path.join(temporary, "skills")), () => ({ conversationId: id, turnToken: "synthetic-directory-reader" }));
  async function call(name, args) {
    const response = await tools.handle(new Request("http://127.0.0.1/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }));
    const message = await response.json(); assert.equal(message.error, undefined, JSON.stringify(message)); assert.notEqual(message.result.isError, true, JSON.stringify(message));
    return JSON.parse(message.result.content[0].text);
  }
  const mcpFilename = await measured(() => call("search_files", { query: "absent", path: wide }));
  const mcpContent = await measured(() => call("search_content", { query: "absent", path: text }));
  assert.equal(mcpFilename.result.totalScannedEntries, 3_000); assert.equal(mcpContent.result.totalScannedFiles, 751);
  for (const value of [mcpFilename, mcpContent]) { assert.equal(value.metrics.directoryOpens, 1); assert.equal(value.metrics.peakOpenDirectories, 1); }
  workspace.grant(localId, { root: content, mode: "read-only", cloudAnalysis: false, platformUpload: false });
  const deniedCloud = await measured(async () => { await assert.rejects(workspace.searchPage(localId, { query: "absent", path: wide }, true), /云端/); return "denied"; });
  assert.equal(deniedCloud.metrics.directoryOpens, 0);
  assert.deepEqual(store.get(id), initial); assert.equal(originalBytes(), beforeBytes); assert.equal(networkCalls, 0); assert.equal(forbiddenProcesses, 0);
  tools.close(); tools = undefined; await workspace.drainPending(); database.close(); database = undefined;
  const reopened = new XinyingDatabase(databasePath);
  try { assert.equal(reopened.db.pragma("integrity_check", { simple: true }), "ok"); assert.deepEqual(new AiStore(reopened, codec).get(id), initial); }
  finally { reopened.close(); }
  assert.equal(handles.size, 0);
  process.stdout.write(JSON.stringify({ runtime: { electron: process.versions.electron, node: process.versions.node }, filename, body,
    continuationRequests: continuationPages.length, continuationReadersClosed: true, cancelled: cancelled.metrics, revoked: revoked.metrics,
    mcpFilename: mcpFilename.metrics, mcpContent: mcpContent.metrics, actualMcpCalls: 2, localPermissionCannotGrantCloud: true,
    originalBytesPreserved: true, conversationAndDraftPreserved: true, sqliteReopened: true, liveDirectoryHandles: handles.size,
    networkCalls, forbiddenProcesses, realModelCalls: 0, platformCalls: 0, productionMainStarted: false }) + "\n");
})().catch(error => { process.stderr.write(`${error.stack}\n`); process.exitCode = 1; }).finally(async () => {
  tools?.close(); workspace?.cancelPending(); await workspace?.drainPending(); database?.close(); fs.opendirSync = open;
});
