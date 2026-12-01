const assert = require("node:assert/strict"), fs = require("node:fs"), os = require("node:os"), path = require("node:path"), Module = require("node:module");
const [repo, temporary] = process.argv.slice(2);
assert.equal(path.dirname(temporary), fs.realpathSync(os.tmpdir())); assert.match(path.basename(temporary), /^xinying-job-events-runtime-/);
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (Module._resolveFilename(request, parent, isMain) === path.join(repo, "dist-electron/main/main.js")) throw Error("Production main is forbidden");
  return originalLoad.call(this, request, parent, isMain);
};
let networkCalls = 0, processStarts = 0, fixtureReceipts = 0, unknownDispatches = 0, webDispatches = 0;
const noNetwork = () => { networkCalls++; throw Error("No network in this fixture"); };
globalThis.fetch = noNetwork;
for (const name of ["node:http", "node:https"]) { const api = require(name); api.request = api.get = noNetwork; }
const net = require("node:net"); net.connect = net.createConnection = noNetwork;
const processes = require("node:child_process");
for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) processes[name] = () => { processStarts++; throw Error("No extra subprocesses"); };
const load = name => require(path.join(repo, "dist-electron", name));
const { createAppPaths } = load("core/paths.js"), { XinyingDatabase } = load("core/database.js"), { XinyingService } = load("core/service.js");
const { JobWorker } = load("main/job-worker.js"), { runDirectorManifest } = load("cli/director-run.js");
const immediate = () => new Promise(resolve => setImmediate(resolve));

async function scenario(mode) {
  const paths = createAppPaths(path.join(temporary, mode));
  let database = new XinyingDatabase(paths.databasePath), core = new XinyingService(database, paths), interval, worker;
  let unknown = false, dispatching = 0, maximumConcurrent = 0, changeBatches = 0;
  const times = [];
  try {
    const untouched = core.createProject({ name: "未选择的原草稿", prompt: "保持原文与项目不变" });
    const project = core.createProject({ name: "隔离队列测量", prompt: "尚未生成的草稿", modelName: "Seedance 2.5 全能参考(海外版)",
      mode: "text-to-video", aspectRatio: "9:16", duration: 8, resolution: "1080p", audioEnabled: false, videoFormat: "mov", networkEnabled: false,
      autoPortraitAudit: true, promptOptimizer: false, smartBalance: false,
      platformWorkspaceId: "fixture-workspace", platformProjectId: "fixture-project",
      platformUrl: "https://blueaivideo.com/agentlab?projectId=fixture-project&sessionId=fixture-session" });
    const original = core.getProject(untouched.id);
    const manifest = { version: 1, projectId: project.id, prompt: "  保留这段导演提示词原文。\r\n固定机位。  ", count: 3, replaceMaterials: true,
      settings: { mode: "text-to-video" }, materials: [] };
    const official = {
      async submitIfSupported(job) {
        dispatching++; maximumConcurrent = Math.max(maximumConcurrent, dispatching);
        try {
          assert.equal(job.promptSnapshot, manifest.prompt); assert.equal(job.parameters.modelName, project.modelName);
          for (const key of ["aspectRatio", "duration", "resolution", "audioEnabled", "videoFormat", "networkEnabled", "autoPortraitAudit", "promptOptimizer", "smartBalance"])
            assert.deepEqual(job.parameters[key], project[key], key);
          assert.deepEqual(job.references, []);
          const take = job.parameters.takeNumber;
          if (take > 1) assert.equal(job.parameters.executionEngine, "official-mcp");
          await immediate(); // Real asynchronous boundary exercises the shared lock.
          if (unknown) {
            unknownDispatches++;
            core.recordJobExecutionState(job.id, { executionEngine: "official-mcp", officialAttempt: { fixture: true, receiptUnknown: true } });
            return { status: "needs-human", checkpoint: { reason: "payment", message: "合成未知回执，不得重提" } };
          }
          const taskId = 100 + take, eventId = 200 + take;
          core.recordJobExecutionState(job.id, { executionEngine: "official-mcp", officialReceipt: { taskId, eventId, projectId: "fixture-project", sessionId: "fixture-session" } });
          fixtureReceipts++; times.push({ take, at: performance.now() });
          return { status: "running", platformTaskId: `official:${taskId}`, message: "仅内存合成生成回执" };
        } finally { dispatching--; }
      },
      async inspect() { throw Error("AI must stop at generating; no result query requested"); },
    };
    worker = new JobWorker(core, { async submitGeneration() { webDispatches++; throw Error("No web fallback in this fixture"); } }, undefined, undefined, null, official);
    const unsubscribe = core.onJobsChanged(() => { changeBatches++; });
    const options = { timeoutMs: 12_000, requestId: `${mode}-same-request`, ensureAppReady: async () => ({ ready: true }) };
    if (mode === "previous-polling-schedule") {
      // Reproduce ONLY the prior scheduler: one queue step per 2s and receipt
      // reads per 1s. This is not a historic build or end-to-end platform test.
      interval = setInterval(() => worker.processQueue().catch(error => { throw error; }), 2_000);
      options.sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
    } else worker.start();
    const startedAt = performance.now(), result = await runDirectorManifest(core, manifest, options);
    const elapsedMs = performance.now() - startedAt;
    assert.equal(result.successBoundary, "heart-generating"); assert.equal(result.batch.count, 3);
    assert.equal(maximumConcurrent, 1); assert.deepEqual(times.map(item => item.take), [1, 2, 3]);
    assert.deepEqual(core.getProject(untouched.id), original);
    const before = core.listJobs();
    const replay = await runDirectorManifest(core, manifest, options);
    assert.equal(replay.deduplicated, true); assert.equal(replay.batch.batchId, result.batch.batchId); assert.deepEqual(core.listJobs(), before);
    if (mode === "event-driven") {
      let rolledBack;
      assert.throws(() => database.transaction(() => { rolledBack = core.submitGeneration(project.id).id; throw Error("intent rollback"); }), /intent rollback/);
      await immediate(); await immediate(); assert.throws(() => core.getJob(rolledBack), /不存在/); assert.deepEqual(core.listJobs(), before);
      unknown = true;
      const blocked = runDirectorManifest(core, manifest, { ...options, requestId: "unknown-paid-receipt" });
      await assert.rejects(blocked, error => error.code === "DIRECTOR_SUBMISSION_BLOCKED");
      for (let index = 0; index < 10; index++) await immediate();
      const paused = core.listJobs().filter(job => job.parameters.directorRunKey === "unknown-paid-receipt");
      assert.equal(paused.length, 3); assert.ok(paused.every(job => job.status === "needs-human")); assert.equal(unknownDispatches, 1);
    }
    if (interval) { clearInterval(interval); interval = undefined; } worker.stop(); await worker.drain(); unsubscribe();
    const jobs = core.listJobs(); database.close(); database = new XinyingDatabase(paths.databasePath); core = new XinyingService(database, paths);
    assert.deepEqual(core.listJobs(), jobs); assert.deepEqual(core.getProject(untouched.id), original);
    assert.equal(database.db.pragma("integrity_check", { simple: true }), "ok");
    return { mode, elapsedMs, firstReceiptMs: times[0].at - startedAt, betweenReceiptMs: times.slice(1).map((item, index) => item.at - times[index].at),
      maximumConcurrent, changeBatches, receipts: 3, immutableJobs: true, sameRequestDeduplicated: true, sqliteReopened: true, untouchedDraftPreserved: true };
  } finally {
    if (interval) clearInterval(interval);
    if (worker) { worker.stop(); await worker.drain(); }
    if (database.db.open) database.close();
  }
}
(async () => {
  const baseline = await scenario("previous-polling-schedule"), current = await scenario("event-driven");
  assert.ok(baseline.elapsedMs >= 5_000); assert.ok(current.elapsedMs < baseline.elapsedMs);
  assert.ok(current.firstReceiptMs < 1_500); assert.ok(current.betweenReceiptMs.every(delay => delay < 1_500));
  assert.equal(fixtureReceipts, 6); assert.equal(unknownDispatches, 1); assert.equal(webDispatches, 0); assert.equal(networkCalls, 0); assert.equal(processStarts, 0);
  process.stdout.write(`${JSON.stringify({ runtime: { electron: process.versions.electron, node: process.versions.node, platform: process.platform, arch: process.arch }, baseline, current,
    rolledBackJobsNotDispatched: true, unknownPaidReceiptNotRetried: true, fixtureReceipts, unknownDispatches, webDispatches, networkCalls, processStarts, realModelCalls: 0, livePlatformDispatches: 0 })}\n`);
})().catch(error => { process.stderr.write(`${error.stack ?? error}\n`); process.exitCode = 1; });
