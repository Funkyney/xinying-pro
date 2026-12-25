/* Candidate-native offline acceptance. All responses and inputs are synthetic;
 * no official approval, upload, generation or production profile is exercised. */
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), Module = require("node:module");
const calls = { networkRequests: 0, subprocesses: 0, workers: 0, uploads: 0, realGenerations: 0, portraitRegistrations: 0 };
const checks = [], loadedModules = [];
let database, runs, worker, plans;
(async () => {
  assert(process.versions.electron, "Use only the selected candidate Electron executable");
  assert.equal(process.env.ELECTRON_RUN_AS_NODE, "1"); assert.equal(process.env.PATH, "");
  for (const key of ["OPENAI_API_KEY", "XINYING_DATA_DIR", "XINYING_USER_DATA_DIR", "NODE_OPTIONS"])
    assert.equal(process.env[key], undefined, "No inherited profile, secret or runtime configuration");
  // Windows/Electron may synthesize HOME/USERPROFILE even with an explicit
  // empty child environment. Remove them before any application import, as
  // well as denying homedir() and filesystem access outside this sandbox.
  for (const key of ["APPDATA", "LOCALAPPDATA", "USERPROFILE", "HOME"]) {
    delete process.env[key]; assert.equal(process.env[key], undefined);
  }
  const [archive, temporary, expectedVersion, sourceBaselineVersion] = process.argv.slice(2);
  assert.equal(process.argv.slice(2).length, 4); assert.equal(expectedVersion, "1.0.13"); assert.equal(sourceBaselineVersion, "1.0.14");
  assert(path.isAbsolute(archive) && path.isAbsolute(temporary)); assert.equal(path.basename(archive), "app.asar");
  const realpath = fs.realpathSync.native ?? fs.realpathSync, isolatedRoot = realpath(temporary), candidateRoot = path.dirname(path.dirname(archive));
  assert.equal(realpath(process.cwd()), isolatedRoot); assert.match(path.basename(isolatedRoot), /^xinying-submission-receipt-diagnostic-/);
  const info = fs.lstatSync(temporary); assert(info.isDirectory() && !info.isSymbolicLink()); assert.deepEqual(fs.readdirSync(isolatedRoot), []);
  assert.equal(realpath(path.dirname(process.execPath)).toLowerCase(), realpath(candidateRoot).toLowerCase());
  assert(require("original-fs").lstatSync(archive).isFile());
  // Electron's ASAR reader may use the Win32 extended-length spelling for an
  // unpacked file. Normalize only a local absolute drive path for comparison;
  // keep every original fs argument unchanged. Device/GLOBALROOT/UNC spellings
  // are not translated into an allowed candidate or sandbox path.
  const canonicalPath = file => {
    const resolved = path.resolve(file);
    return process.platform === "win32" && resolved.startsWith("\\\\?\\") && /^[A-Za-z]:\\/.test(resolved.slice(4)) ? resolved.slice(4) : resolved;
  };
  const inside = (file, root) => { const relative = path.relative(canonicalPath(root).toLowerCase(), canonicalPath(file).toLowerCase());
    return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative); };
  const denyNetwork = () => { calls.networkRequests++; throw Error("Offline receipt probe forbids network"); };
  global.fetch = denyNetwork;
  const net = require("node:net"); net.connect = denyNetwork; net.createConnection = denyNetwork; net.Socket.prototype.connect = denyNetwork;
  for (const name of ["node:http", "node:https"]) { const network = require(name); network.request = denyNetwork; network.get = denyNetwork; }
  require("node:tls").connect = denyNetwork; require("node:dgram").createSocket = denyNetwork; require("node:http2").connect = denyNetwork;
  const childProcess = require("node:child_process");
  for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"])
    childProcess[name] = () => { calls.subprocesses++; throw Error("Offline receipt probe forbids subprocesses"); };
  require("node:worker_threads").Worker = class { constructor() { calls.workers++; throw Error("Offline receipt probe forbids worker threads"); } };
  require("node:os").homedir = () => { throw Error("Offline receipt probe forbids production profile discovery"); };
  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    const resolved = Module._resolveFilename(request, parent, isMain);
    assert(!["electron", "node:electron", "original-fs", "node:original-fs"].includes(resolved), "Electron application and unguarded filesystem APIs are forbidden");
    if (path.isAbsolute(resolved)) {
      assert(!/[/\\]dist-electron[/\\]main[/\\](?:main|ipc-handlers|official-mcp[/\\](?:oauth|credential-store))\.js$/i.test(resolved), "Main entry and credential modules are forbidden");
      assert(resolved === __filename || inside(resolved, archive) || inside(resolved, `${archive}.unpacked`), "Only selected ASAR application modules may load");
    }
    return Reflect.apply(originalLoad, this, [request, parent, isMain]);
  };
  // The application may read its selected package and this empty sandbox only.
  // In particular, implicit credential/profile discovery fails before I/O.
  const validatePath = (value, write) => {
    if (typeof value === "number") return;
    if (value instanceof URL) value = require("node:url").fileURLToPath(value);
    if (Buffer.isBuffer(value)) value = value.toString();
    assert.equal(typeof value, "string", "Ordinary explicit filesystem path required");
    const resolved = path.resolve(value);
    assert(inside(resolved, isolatedRoot) || !write && (inside(resolved, candidateRoot) || resolved === __filename), "Filesystem access outside candidate/sandbox is forbidden");
  };
  const writes = flags => typeof flags === "number" ? Boolean(flags & (fs.constants.O_WRONLY | fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_TRUNC | fs.constants.O_APPEND))
    : typeof flags === "string" && /[wa+]/.test(flags);
  for (const name of ["readFileSync", "readFile", "openSync", "open", "statSync", "stat", "lstatSync", "lstat", "realpathSync", "realpath", "existsSync", "accessSync", "access", "readdirSync", "readdir", "readlinkSync", "readlink", "createReadStream"]) {
    const original = fs[name]; if (!original) continue;
    const wrapped = function (...args) { validatePath(args[0], name.startsWith("open") && writes(args[1])); return Reflect.apply(original, this, args); };
    if (original.native) wrapped.native = function (...args) { validatePath(args[0], false); return Reflect.apply(original.native, this, args); };
    fs[name] = wrapped;
  }
  for (const name of ["writeFileSync", "writeFile", "appendFileSync", "appendFile", "mkdirSync", "mkdir", "unlinkSync", "unlink", "rmSync", "rm", "rmdirSync", "rmdir", "createWriteStream"])
    if (fs[name]) { const original = fs[name]; fs[name] = function (...args) { validatePath(args[0], true); return Reflect.apply(original, this, args); }; }
  for (const name of ["copyFileSync", "copyFile"])
    if (fs[name]) { const original = fs[name]; fs[name] = function (...args) { validatePath(args[0], false); validatePath(args[1], true); return Reflect.apply(original, this, args); }; }
  // A move mutates its source as well as destination. Candidate reads must
  // never become a move or a writable hard/symbolic alias inside the sandbox.
  for (const name of ["renameSync", "rename"])
    if (fs[name]) { const original = fs[name]; fs[name] = function (...args) { validatePath(args[0], true); validatePath(args[1], true); return Reflect.apply(original, this, args); }; }
  const denyAliasing = () => { throw Error("Offline receipt probe forbids file aliases and recursive copies"); };
  for (const name of ["linkSync", "link", "symlinkSync", "symlink", "cpSync", "cp"]) fs[name] = denyAliasing;
  for (const name of ["link", "symlink", "cp"]) fs.promises[name] = denyAliasing;
  for (const name of ["readFile", "open", "stat", "lstat", "realpath", "access", "readdir", "readlink", "writeFile", "appendFile", "mkdir", "unlink", "rm", "rmdir", "copyFile", "rename"])
    if (fs.promises[name]) { const original = fs.promises[name]; fs.promises[name] = function (...args) {
      const pair = ["copyFile", "rename"].includes(name);
      validatePath(args[0], name === "open" ? writes(args[1]) : !["readFile", "stat", "lstat", "realpath", "access", "readdir", "readlink", "copyFile"].includes(name));
      if (pair) validatePath(args[1], true); return Reflect.apply(original, this, args);
    }; }
  const metadata = require(path.join(archive, "package.json"));
  assert.equal(metadata.name, "xinying-director"); assert.equal(metadata.version, expectedVersion); assert.equal(metadata.main, "dist-electron/main/main.js");
  assert(!Object.keys(metadata).some(key => /preview|synthetic|fixture|validation/i.test(key)));
  const load = name => { const resolved = require.resolve(path.join(archive, "dist-electron", name));
    assert(inside(resolved, path.join(archive, "dist-electron"))); loadedModules.push(name); return require(resolved); };
  const { inspectOfficialCreateResponse, safeOfficialCreateResponseInspection } = load("shared/official-create-response-inspection.js");
  const { officialCreateIds, officialReturnedIdEvidence } = load("main/official-mcp/create-receipt.js");
  const { buildJobDiagnosticReport } = load("core/job-diagnostics.js");
  const { XinyingDatabase } = load("core/database.js"), { XinyingService } = load("core/service.js"), { createAppPaths } = load("core/paths.js");
  const { OfficialMcpService } = load("main/official-mcp/service.js"), { JobWorker } = load("main/job-worker.js"), { AppError } = load("core/errors.js");
  const { AiStore } = load("main/ai/store.js"), { AiWorkspaceService } = load("main/ai/workspace.js"), { AiGenerationPlanService } = load("main/ai/generation-plan.js");
  const { AiGenerationSubmissionService } = load("main/ai/generation-submission.js"), { hasConfirmedGenerationReceipt } = load("cli/director-run.js");
  const response = { code: 0, data: { task_id: 901, token: "PRIVATE_TOKEN" }, message: "PRIVATE_MESSAGE" };
  const inspection = inspectOfficialCreateResponse(response);
  assert.equal(inspection.confirmed, false); assert.equal(inspection.category, "alternate-task-number");
  assert.deepEqual(safeOfficialCreateResponseInspection(inspection), inspection); assert.deepEqual(officialReturnedIdEvidence(response), {});
  assert.throws(() => officialCreateIds(response), error => error.code === "OFFICIAL_SUBMISSION_UNKNOWN");
  assert(!/PRIVATE_TOKEN|PRIVATE_MESSAGE/.test(JSON.stringify(inspection)));
  assert.equal(safeOfficialCreateResponseInspection({ ...inspection, raw: response }), null);
  const unknownReport = buildJobDiagnosticReport({ kind: "generation", status: "needs-human", automationStage: "attention", parameters: { officialAttempt: { state: "sending", responseInspection: inspection } }, references: [] }, []);
  assert.deepEqual(unknownReport.submission.officialTaskIds, []); assert.equal(unknownReport.submission.receiptConfirmed, false); assert.equal(unknownReport.submission.automaticResubmitAllowed, false);
  checks.push("inspection-is-bounded-private-and-never-a-formal-or-recoverable-receipt");

  const paths = createAppPaths(path.join(isolatedRoot, "data")); for (const value of Object.values(paths)) assert(inside(value, isolatedRoot));
  database = new XinyingDatabase(paths.databasePath); let core = new XinyingService(database, paths);
  const project = core.createProject({ name: "Synthetic native receipt diagnostic", prompt: "Synthetic waves", modelName: "Seedance 2.5 全能参考", mode: "text-to-video",
    platformUrl: "https://blueaivideo.com/agentlab?projectId=synthetic-project&sessionId=synthetic-session" });
  const context = { context_ref: "synthetic-context", project_id: "synthetic-project", avp_session_id: "synthetic-session", mode: "capability" };
  const properties = Object.fromEntries(["model_variant", "prompt", "aspect", "duration", "resolution", "generateAudio", "is_draft", "image", "firstFrame", "tailFrame", "video", "audio"].map(key => [key, {}]));
  const model = { model_name: "Seedance 2.5 全能参考", model_variant: "doubao-seedance-2-5-260628:reference2video", agent_schema: {
    input_slots: [{ slot: "prompt", required: true }, { slot: "image", max_count: 30 }, { slot: "video", max_count: 10 }, { slot: "audio", max_count: 10 }],
    params: { aspect: { options: ["16:9"] }, resolution: { options: ["720p"] }, duration: { options: [5] }, generateAudio: { supported: true, default: true }, output_format: { supported: true, options: ["mp4"], default: "mp4" } } },
    function_list: [{ inner_task_type: "reference2video", inputConfig: {}, outputConfig: { enhance_video_hd: { supported: true, default: true },
      auto_portrait_audit: { supported: true, default: false }, toolList: [{ type: "web_search", supported: true, default: false }] } }] };
  const codec = { available: () => false, encrypt: value => value, decrypt: value => value }, store = new AiStore(database, codec), workspace = new AiWorkspaceService(store, database);
  const conversationId = store.create(project.id).conversation.id; plans = new AiGenerationPlanService(store, workspace, core);
  runs = new AiGenerationSubmissionService(store, workspace, plans, core, { ensureAppReady: async () => ({ ready: true }), timeoutMs: 2000, sleep: async () => { await worker.processQueue(); } });
  let syntheticCreateCalls = 0, syntheticReadCalls = 0;
  const transport = { reset() {}, async callTool(name, args = {}) {
    if (name === "get_current_context") return { active_context: context };
    if (name === "blue_query_api_docs") return { data: { api_code: args.api_code, operation: args.api_code === "t2v_session_task_create" ? "create" : "query",
      request_schema: { type: "object", properties: args.api_code === "model_list" ? { select_tag_list: {} } : properties } } };
    if (name === "blue_exec_api" && args.api_code === "model_list") return { data: { models: [model] } };
    if (name === "blue_exec_api" && args.api_code === "t2v_session_task_create") { syntheticCreateCalls++; return response; }
    syntheticReadCalls++; throw Error("Unexpected synthetic receipt API operation");
  } };
  const runtime = { available: async () => true, install: async () => { throw Error("No runtime installation"); }, upload: async () => { calls.uploads++; throw Error("No uploads"); } };
  const oauth = { store: { available: () => true, read: () => ({ clientId: "synthetic-client" }) }, connecting: false };
  const official = new OfficialMcpService(core, oauth, runtime, transport, job => runs.assertJobAllowed(job));
  worker = new JobWorker(core, official, job => runs.assertJobAllowed(job));
  const plan = plans.save(conversationId, { prompt: "Synthetic fixed camera waves", count: 5, materials: [], settings: { mode: "text-to-video", networkEnabled: false,
    smartBalance: true, duration: 5, resolution: "720p", videoFormat: "mp4" } }, 0);
  const submission = runs.start(conversationId, plan.revision, true); await runs.drain();
  for (let index = 1; index < 5; index++) await worker.processQueue();
  const jobs = core.generationBatchForRequest(submission.requestId).jobs;
  assert.equal(jobs.length, 5); const first = jobs[0];
  assert.equal(first.errorCode, "OFFICIAL_SUBMISSION_UNKNOWN"); assert.equal(first.parameters.officialAttempt.responseInspection.category, "alternate-task-number");
  assert.equal(first.parameters.officialAttempt.returnedIdEvidence, undefined); assert.equal(first.parameters.officialAttempt.returnedIds, undefined);
  assert.equal(first.parameters.officialReceipt, undefined); assert.equal(hasConfirmedGenerationReceipt(first), false);
  assert.equal(core.jobDiagnostics(first.id).responseInspection.confirmed, false);
  for (const job of jobs.slice(1)) {
    assert.equal(job.errorCode, "REUSE_SOURCE_UNAVAILABLE"); assert.equal(job.lastRecoveryCode, "REUSE_SOURCE_UNAVAILABLE");
    assert.equal(job.status, "needs-human"); assert.equal(job.submittedAt, null); assert.equal(job.platformTaskId, null);
    assert.equal(job.parameters.officialAttempt, undefined); assert.equal(job.parameters.officialUploadPending, undefined);
    assert(!/授权执行|权限|重启/.test(job.errorMessage));
    assert.equal(core.jobDiagnostics(job.id).submission.state, "not-submitted"); assert.equal(core.jobDiagnostics(job.id).submission.mayHaveSubmitted, false);
  }
  assert.equal(syntheticCreateCalls, 1); assert.equal(syntheticReadCalls, 0); assert.equal(runs.latest(conversationId).continuationCount, 0);
  assert.throws(() => runs.continuationToken(conversationId, submission.id));
  assert.equal(await official.recoverKnownReceipt(first.id), null); assert.equal(syntheticCreateCalls, 1); assert.equal(syntheticReadCalls, 0);
  checks.push("actual-worker-five-take-unknown-pauses-four-untouched-siblings-without-permission-cascade-or-replay");

  let protectedGuards = 0, forbiddenSyntheticDispatches = 0;
  for (const evidence of ["attempt", "false-upload", "remote-task", "retry", "web-session"]) {
    const [earlier, sibling] = core.submitGenerationBatch(project.id, 2).jobs;
    core.updateJob(earlier.id, { status: "needs-human", errorCode: "OFFICIAL_SUBMISSION_UNKNOWN" });
    core.recordJobExecutionState(sibling.id, evidence === "attempt" ? { officialAttempt: { state: "sending" } } : evidence === "false-upload" ? { officialUploadPending: false } : {},
      { ...(evidence === "remote-task" ? { platformTaskId: `official-pending:${sibling.id}` } : {}), ...(evidence === "retry" ? { retryCount: 1 } : {}) });
    if (evidence === "web-session") database.db.prepare("UPDATE jobs SET parameters_json=? WHERE id=?").run(JSON.stringify({ ...core.getJob(sibling.id).parameters, webCompatibilitySession: { state: "ready" } }), sibling.id);
    const before = core.getJob(sibling.id), protective = new JobWorker(core, { async submitIfSupported() { forbiddenSyntheticDispatches++; throw Error("Protected task cannot submit"); }, async inspect() { throw Error("No result polling"); } },
      () => { protectedGuards++; throw new AppError("AI_SUBMISSION_PERMISSION_CHANGED", "Synthetic original permission guard retained"); });
    try { await protective.processQueue(); } finally { protective.stop(); await protective.drain(); }
    const retained = core.getJob(sibling.id);
    assert.equal(retained.errorCode, "AI_SUBMISSION_PERMISSION_CHANGED"); assert.deepEqual(retained.parameters, before.parameters);
    for (const key of ["submittedAt", "platformTaskId", "platformExecutionId", "outputPath", "outputUrl", "retryCount"]) assert.equal(retained[key], before[key]);
  }
  assert.equal(protectedGuards, 5); assert.equal(forbiddenSyntheticDispatches, 0);
  checks.push("own-upload-submit-retry-and-legacy-session-evidence-never-becomes-an-unsent-dependency-pause");
  const stored = core.listJobs().map(job => JSON.stringify(job));
  worker.stop(); await worker.drain(); await runs.shutdown(); plans.workbench.close();
  database.close(); database = new XinyingDatabase(paths.databasePath); core = new XinyingService(database, paths);
  assert.deepEqual(core.listJobs().map(job => JSON.stringify(job)), stored);
  const changes = database.db.prepare("SELECT total_changes() AS n").get().n;
  const persistedReport = core.jobDiagnostics(first.id);
  assert.deepEqual(persistedReport.responseInspection, inspection); assert.deepEqual(persistedReport.submission.officialTaskIds, []);
  assert.equal(persistedReport.submission.receiptConfirmed, false); assert.equal(persistedReport.submission.mayHaveSubmitted, true);
  assert.equal(database.db.prepare("SELECT total_changes() AS n").get().n, changes);
  assert.equal(database.db.pragma("quick_check", { simple: true }), "ok");
  checks.push("actual-sqlite-reopen-retains-unconfirmed-response-inspection-and-diagnostics-remain-read-only");
  database.close(); database = null;
  const cachedModules = Object.keys(require.cache);
  assert(cachedModules.every(file => file === __filename || inside(file, archive) || inside(file, `${archive}.unpacked`)));
  assert(!cachedModules.some(file => /[/\\]dist-electron[/\\]main[/\\](?:main|ipc-handlers|official-mcp[/\\](?:oauth|credential-store))\.js$/i.test(file)));
  assert.deepEqual(calls, { networkRequests: 0, subprocesses: 0, workers: 0, uploads: 0, realGenerations: 0, portraitRegistrations: 0 });
  console.log(JSON.stringify({ ok: true, kind: "submission-receipt-diagnostic-packaged-native-probe", version: metadata.version, sourceBaselineVersion,
    electronVersion: process.versions.electron, actualPackagedAsarModules: true, packagedModules: loadedModules, checks,
    sqliteOpenedAndReopened: true, syntheticInputsOnly: true, syntheticCreateCalls, syntheticReadCalls, protectedEvidenceCases: protectedGuards,
    originalProductionMainStarted: false, productionProfileAccessed: false, credentialModulesLoaded: false, ...calls }));
})().catch(async error => {
  try { worker?.stop(); await worker?.drain(); await runs?.shutdown(); plans?.workbench.close(); database?.close(); } catch { /* Preserve assertion failure. */ }
  console.error(JSON.stringify({ ok: false, kind: "submission-receipt-diagnostic-packaged-native-probe", error: String(error?.stack || error), checks, ...calls })); process.exitCode = 1;
});
