/* Successor of model-switch-release-native-20261225 safety isolation.
 * Candidate-native offline acceptance. All responses and inputs are synthetic;
 * no official approval, upload, generation or production profile is exercised. */
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), Module = require("node:module");
const calls = { networkRequests: 0, subprocesses: 0, workers: 0, uploads: 0, realGenerations: 0, portraitRegistrations: 0 };
const checks = [], loadedModules = [];
let database, worker, cards;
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
  const [archive, temporary, expectedVersion, expectedPlatform, expectedArch] = process.argv.slice(2);
  assert.equal(process.argv.slice(2).length, 5); assert.equal(expectedVersion, "1.0.17");
  assert.equal(process.versions.electron, "43.9.2"); assert.equal(expectedPlatform, "darwin");
  assert.equal(process.platform, expectedPlatform); assert.equal(process.arch, expectedArch);
  assert(["x64", "arm64"].includes(expectedArch), "Only native Mac x64/arm64 may execute");
  const sourceBaselineVersion = "1.0.16", sourceInventorySha256 = "51ec8e84109cb26fc53bb877027bc5a257757e14560eab23de00aa92a65937bc";
  assert(path.isAbsolute(archive) && path.isAbsolute(temporary)); assert.equal(path.basename(archive), "app.asar");
  const realpath = fs.realpathSync.native ?? fs.realpathSync, isolatedRoot = realpath(temporary), candidateRoot = process.platform === "win32" ? path.dirname(path.dirname(archive)) : path.dirname(path.dirname(path.dirname(archive)));
  assert.equal(realpath(process.cwd()), isolatedRoot); assert.match(path.basename(isolatedRoot), /^xinying-resolution-case-mac-native-/);
  const info = fs.lstatSync(temporary); assert(info.isDirectory() && !info.isSymbolicLink()); assert.deepEqual(fs.readdirSync(isolatedRoot), []);
  const selectedExecutable = path.join(candidateRoot, process.platform === "win32" ? "心影Pro.exe" : "Contents/MacOS/心影Pro");
  assert.equal(realpath(process.execPath), realpath(selectedExecutable), "Only this selected formal package runtime may execute");
  assert(require("original-fs").lstatSync(archive).isFile());
  // Electron's ASAR reader may use the Win32 extended-length spelling for an
  // unpacked file. Normalize only a local absolute drive path for comparison;
  // keep every original fs argument unchanged. Device/GLOBALROOT/UNC spellings
  // are not translated into an allowed candidate or sandbox path.
  const canonicalPath = file => {
    const resolved = path.resolve(file);
    return process.platform === "win32" && resolved.startsWith("\\\\?\\") && /^[A-Za-z]:\\/.test(resolved.slice(4)) ? resolved.slice(4) : resolved;
  };
  const inside = (file, root) => { const relative = path.relative(process.platform === "win32" ? canonicalPath(root).toLowerCase() : canonicalPath(root), process.platform === "win32" ? canonicalPath(file).toLowerCase() : canonicalPath(file));
    return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative); };
  const denyNetwork = () => { calls.networkRequests++; throw Error("Offline resolution case probe forbids network"); };
  global.fetch = denyNetwork;
  const net = require("node:net"); net.connect = denyNetwork; net.createConnection = denyNetwork; net.Socket.prototype.connect = denyNetwork;
  for (const name of ["node:http", "node:https"]) { const network = require(name); network.request = denyNetwork; network.get = denyNetwork; }
  require("node:tls").connect = denyNetwork; require("node:dgram").createSocket = denyNetwork; require("node:http2").connect = denyNetwork;
  const childProcess = require("node:child_process");
  for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"])
    childProcess[name] = () => { calls.subprocesses++; throw Error("Offline resolution case probe forbids subprocesses"); };
  require("node:worker_threads").Worker = class { constructor() { calls.workers++; throw Error("Offline resolution case probe forbids worker threads"); } };
  require("node:os").homedir = () => { throw Error("Offline resolution case probe forbids production profile discovery"); };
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
  const denyAliasing = () => { throw Error("Offline resolution case probe forbids file aliases and recursive copies"); };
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

  // BEGIN ACTUAL COMPILED RESOLUTION ACCEPTANCE
  const { isExactOfficialResolutionCaseVariant } = load("shared/official-resolution.js");
  const { officialInputMismatches } = load("main/official-mcp/create-receipt.js");
  const { parseActiveGenerationReceipt, verifyActiveGenerationTaskReceipt } = load("main/official-mcp/generation-protocol.js");
  const { XinyingDatabase } = load("core/database.js");
  const { XinyingService } = load("core/service.js");
  const { createAppPaths } = load("core/paths.js");
  const { OfficialMcpService } = load("main/official-mcp/service.js");
  const { JobWorker } = load("main/job-worker.js");
  const { verifiedOfficialResolutionReverification, isOfficialResolutionReverificationCandidate,
    officialResolutionReverificationSummary } = load("shared/official-resolution-reverification.js");
  const { recoverableOfficialAcceptance } = load("core/official-accepted-recovery.js");
  const { hasConfirmedGenerationReceipt } = load("cli/director-run.js");
  const { buildJobDiagnosticReport } = load("core/job-diagnostics.js");
  const { AiStore } = load("main/ai/store.js");
  const { AiChatGenerationResults } = load("main/ai/chat-generation-results.js");
  const crypto = require("node:crypto"), hash = text => crypto.createHash("sha256").update(text).digest("hex");
  const paths = createAppPaths(path.join(isolatedRoot, "synthetic-db"));
  database = new XinyingDatabase(paths.databasePath);
  let core = new XinyingService(database, paths);
  for (const [expected, returned] of [["4K", "4k"], ["1080p", "1080P"], ["1.5K", "1.5k"]]) {
    assert.equal(isExactOfficialResolutionCaseVariant(expected, returned), true);
    assert.deepEqual(officialInputMismatches({ resolution: returned }, { resolution: expected }), []);
  }
  const resolutionNegatives = [["4K", "2160p"], ["720p", "1080p"], ["2K", "2048x1024"], ["4K", "4.0k"],
    ["4K", "4k "], ["4K", "4k\n"], ["4K", "04k"], ["4K", "4Ｋ"], [4, "4k"], [null, "4k"], [["4K"], "4k"]];
  for (const pair of resolutionNegatives) assert.equal(isExactOfficialResolutionCaseVariant(...pair), false);
  checks.push("actual-asar-resolution-unit-case-only-with-strict-negative-aliases");

  const context = { context_ref: "synthetic-resolution-context", project_id: "synthetic-resolution-project",
    avp_session_id: "synthetic-resolution-session", mode: "capability" };
  const platformUrl = "https://blueaivideo.com/avpAgent?projectId=" + context.project_id + "&sessionId=" + context.avp_session_id;
  const model = { model_name: "Seedance 2.5 全能参考", model_variant: "doubao-seedance-2-5-260628:reference2video",
    agent_schema: { input_slots: [{ slot: "prompt", required: true }, { slot: "image", max_count: 30 },
      { slot: "video", max_count: 10 }, { slot: "audio", max_count: 10 }],
    params: { aspect: { options: ["16:9", "9:16", "adaptive"] }, resolution: { options: ["480p", "720p", "1080p", "4K"] },
      duration: { options: [-1, 4, 5, 10] }, generateAudio: { supported: true, default: true },
      output_format: { supported: true, options: ["mp4", "mov"], default: "mp4" }, is_draft: { supported: true } } },
    function_list: [{ inner_task_type: "reference2video", inputConfig: {
      imageValidation: { maxSize: 30, formats: ["jpg", "jpeg", "png"] }, videoValidation: { maxSize: 200, formats: ["mp4", "mov"] },
      audioValidation: { maxSize: 15, formats: ["mp3", "wav"] } }, outputConfig: {
      enhance_video_hd: { supported: true, default: true }, auto_portrait_audit: { supported: true, default: false },
      prompt_optimizer: { supported: false, default: null }, toolList: [{ type: "web_search", supported: true, default: false }] } }] };
  const properties = Object.fromEntries(["model_variant", "prompt", "aspect", "duration", "resolution", "generateAudio", "is_draft",
    "image", "firstFrame", "tailFrame", "video", "audio"].map(key => [key, {}]));
  const normalized = body => ({ inner_task_type: "reference2video", resolution: body.resolution,
    generate_audio: body.generateAudio ?? true, tools: structuredClone(body.tools ?? []), output_format: body.output_format ?? "mp4",
    image_items_ordered: (body.image ?? []).map(item => ({ type: "normal", material_id: item.material_id })),
    video_items_ordered: (body.video ?? []).map(item => ({ type: "normal", material_id: item.material_id })),
    ...(body.auto_portrait_audit === true ? { auto_portrait_audit: true } : {}),
    ...(body.is_draft === true ? { is_draft: true } : {}) });
  const project = core.createProject({ name: "Synthetic resolution native acceptance", prompt: "Synthetic unchanged prompt",
    mode: "text-to-video", modelName: model.model_name, resolution: "4K", duration: 5, aspectRatio: "16:9",
    audioEnabled: true, smartBalance: false, networkEnabled: false, videoFormat: "mp4",
    platformWorkspaceId: "synthetic-team", platformProjectId: "synthetic-catalog", platformUrl });
  const taskRows = new Map(), taskHooks = new Map();
  let taskSequence = 910000, clientId = "synthetic-resolution-client", syntheticCreateCalls = 0, syntheticDetailQueries = 0,
    syntheticTransportCalls = 0, liveBody, independentReverificationSuccesses = 0, negativeDetailCases = 0, negativeGuardCases = 0, tamperedProofCases = 0;
  const liveTaskId = ++taskSequence;
  const detail = (id, input) => ({ code: 0, data: [{ task_id: id, event_id: null, project_id: context.project_id,
    status: "SUCCESS", input_params: input,
    artifacts: [{ media_type: "video", state: "ready", url: "https://media.bluemediacdn.com/synthetic-resolution-" + id + ".mp4" }] }] });
  const docs = code => ({ api_code: code, operation: code === "t2v_session_task_create" ? "create" : "query",
    request_schema: code === "task_detail" ? { type: "object", required: ["project_id", "task_ids"], properties: {
      project_id: { type: "string" }, task_ids: { type: "array", items: { type: "integer" } } } }
      : { type: "object", properties: code === "model_list" ? { select_tag_list: {} } : properties } });
  const transport = { reset() {}, async callTool(name, args = {}) {
    syntheticTransportCalls++;
    if (name === "get_current_context") return { active_context: context };
    if (name === "blue_query_api_docs") return { data: docs(args.api_code) };
    if (name === "blue_exec_api" && args.api_code === "model_list") return { data: { models: [model] } };
    if (name === "blue_exec_api" && args.api_code === "t2v_session_task_create") {
      syntheticCreateCalls++; assert.equal(syntheticCreateCalls, 1, "No CREATE replay in any scenario");
      liveBody = structuredClone(args.body);
      taskRows.set(liveTaskId, detail(liveTaskId, { ...normalized(args.body), resolution: "4k" }));
      return { code: 0, data: { id: null, data: { base_task_id: liveTaskId, project_id: context.project_id,
        task_data: { input_params: { ...normalized(args.body), resolution: "4k" } } } } };
    }
    if (name === "blue_exec_api" && args.api_code === "task_detail") {
      assert.equal(args.context_ref, context.context_ref);
      assert.equal(args.body.project_id, context.project_id); assert.equal(args.body.task_ids.length, 1);
      const id = args.body.task_ids[0]; assert(taskRows.has(id), "Exact original synthetic task only");
      syntheticDetailQueries++; taskHooks.get(id)?.(); return structuredClone(taskRows.get(id));
    }
    throw Error("Forbidden synthetic route " + name + "/" + args.api_code);
  } };
  const runtime = { available: async () => true, install: async () => { throw Error("No runtime installation"); },
    upload: async () => { calls.uploads++; throw Error("No upload"); } };
  const oauth = { connecting: false, store: { available: () => true, read: () => ({ clientId }) } };
  const makeOfficial = () => new OfficialMcpService(core, oauth, runtime, transport);
  const newJob = () => {
    const requestId = crypto.randomUUID(), batch = core.submitGenerationBatch(project.id, 1, requestId);
    return { requestId, job: core.updateJob(batch.jobs[0].id, { status: "submitting" }) };
  };
  const live = newJob(), liveOfficial = makeOfficial();
  assert.equal((await liveOfficial.submitIfSupported(live.job)).status, "running");
  let acceptedLive = core.getJob(live.job.id);
  assert.equal(liveBody.resolution, "4K"); assert.deepEqual(acceptedLive.parameters.officialAttempt.body, liveBody);
  assert.equal(acceptedLive.parameters.officialAttempt.receiptRejected, undefined);
  assert.equal(acceptedLive.parameters.officialAttempt.requestDigest,
    hash(JSON.stringify({ project: context.project_id, session: context.avp_session_id, body: liveBody })));
  worker = new JobWorker(core, liveOfficial); await worker.refreshGenerationReceipts([live.job.id]); worker.stop(); worker = null;
  acceptedLive = core.getJob(live.job.id); assert.equal(acceptedLive.status, "completed");
  assert.deepEqual(core.listResults(project.id).map(row => row.outputUrl), [taskRows.get(liveTaskId).data[0].artifacts[0].url]);
  assert.deepEqual(acceptedLive.parameters.officialAttempt.body, liveBody);
  const activeBody = { project_id: context.project_id, avp_session_id: context.avp_session_id,
    model: model.model_variant, prompt: "Synthetic active prompt", resolution: "4K", aspect: "16:9" };
  const activeExpected = { context, modelVariant: model.model_variant, body: activeBody };
  const activeInput = { ...activeBody, resolution: "4k" };
  const activeReceipt = parseActiveGenerationReceipt({ code: 0, data: { task_id: 920001, project_id: context.project_id,
    model: model.model_variant, input_params: activeInput } }, activeExpected);
  assert.equal(activeReceipt.apiCode, "generation_submit");
  assert.equal(verifyActiveGenerationTaskReceipt({ code: 0, data: [{ task_id: 920001, status: "SUCCESS",
    project_id: context.project_id, model: model.model_variant, input_params: activeInput }] },
    { ...activeExpected, ids: { taskId: 920001 } }).taskId, 920001);
  assert.equal(syntheticCreateCalls, 1);
  checks.push("actual-legacy-one-create-retains-exact-body-and-active-parser-case");

  const legacyCheckpoint = () => {
    const created = newJob(), taskId = ++taskSequence, original = created.job;
    const body = { prompt: original.promptSnapshot, aspect: "16:9", project_id: context.project_id,
      avp_session_id: context.avp_session_id, model_variant: model.model_variant, resolution: "4K", duration: 5,
      generateAudio: true, is_draft: false, image: [{ material_id: 501 }, { material_id: 502 }],
      video: [], audio: [301], auto_portrait_audit: true, output_format: "mp4", tools: [] };
    const attempt = { state: "sending", apiCode: "t2v_session_task_create", modelVariant: model.model_variant,
      projectId: context.project_id, sessionId: context.avp_session_id, contextRef: context.context_ref,
      actor: hash(clientId), body, sentAt: "2026-12-25T00:00:00.000Z",
      requestDigest: hash(JSON.stringify({ project: context.project_id, session: context.avp_session_id, body })),
      receiptRejected: true, inputMismatches: [{ field: "resolution", label: "分辨率", expected: "4K", returned: "4k" }],
      returnedIds: { taskId }, returnedIdEvidence: { taskId },
      requiredReadback: { auto_portrait_audit: true, output_format: "mp4", tools: [] } };
    const historicalInspection = { taskId, status: "SUCCESS", checkedAt: "2026-12-25T00:01:00.000Z", receiptStillRejected: true,
      mismatches: structuredClone(attempt.inputMismatches), optionMismatch: false, materialMismatch: false };
    const job = core.recordJobExecutionState(original.id, { executionEngine: "official-mcp", officialAttempt: attempt,
      officialReceiptInspection: historicalInspection }, { status: "needs-human", platformTaskId: "official-pending:" + original.id,
      errorCode: "OFFICIAL_SUBMISSION_UNKNOWN", errorMessage: "Synthetic retained original CREATE rejection",
      requiresHumanReason: "Synthetic retained original CREATE rejection" });
    taskRows.set(taskId, detail(taskId, { ...structuredClone(body), ...normalized(body), resolution: "4k" }));
    return { ...created, job, taskId, attempt, historicalInspection };
  };
  const old = legacyCheckpoint(), oldFrozen = structuredClone(old.job);
  assert.equal(isOfficialResolutionReverificationCandidate(old.job, hash), true);
  worker = new JobWorker(core, makeOfficial()); await worker.refreshGenerationReceipts([old.job.id]); worker.stop(); worker = null;
  let recovered = core.getJob(old.job.id);
  assert.equal(recovered.status, "completed");
  assert.equal(recovered.outputUrl, taskRows.get(old.taskId).data[0].artifacts[0].url);
  const proof = verifiedOfficialResolutionReverification(recovered, hash); assert(proof); independentReverificationSuccesses++;
  assert.deepEqual(recovered.parameters.officialAttempt.body, oldFrozen.parameters.officialAttempt.body);
  assert.equal(recovered.parameters.officialAttempt.requestDigest, oldFrozen.parameters.officialAttempt.requestDigest);
  assert.equal(recovered.parameters.officialAttempt.receiptRejected, true);
  assert.deepEqual(recovered.parameters.officialAttempt.inputMismatches, oldFrozen.parameters.officialAttempt.inputMismatches);
  assert.deepEqual(recovered.parameters.officialReceiptInspection, old.historicalInspection);
  assert.equal(proof.detailDigest, hash(JSON.stringify(taskRows.get(old.taskId))));
  assert.deepEqual(proof.verifiedInputKeys, Object.keys(old.attempt.body).filter(key => !["project_id", "avp_session_id"].includes(key)).sort());
  const noReplayCalls = syntheticTransportCalls;
  assert.equal((await makeOfficial().submitIfSupported(recovered)).status, "running");
  assert.equal(syntheticTransportCalls, noReplayCalls); assert.equal(syntheticCreateCalls, 1);
  checks.push("actual-complete-task-detail-reverification-retains-original-rejection-and-worker-original");

  const missingFields = ["resolution", "model_variant", "prompt", "duration", "image", "audio", "output_format"];
  const negativeDetails = missingFields.map(key => ["missing-" + key, response => { delete response.data[0].input_params[key]; }]);
  negativeDetails.push(
    ["missing-project", response => { delete response.data[0].project_id; }],
    ["different-resolution", response => { response.data[0].input_params.resolution = "1080p"; }],
    ["different-prompt", response => { response.data[0].input_params.prompt += " changed"; }],
    ["different-image-order", response => { response.data[0].input_params.image.reverse(); }],
    ["different-ordered-projection", response => { response.data[0].input_params.image_items_ordered.reverse(); }],
    ["missing-required-tools", response => { delete response.data[0].input_params.tools; }],
    ["contradictory-audit", response => { response.data[0].input_params.auto_portrait_audit = false; }],
    ["wrong-project", response => { response.data[0].project_id = "synthetic-other-project"; }],
    ["wrong-model", response => { response.data[0].model = "synthetic-other-model"; }],
    ["wrong-session", response => { response.data[0].avp_session_id = "synthetic-other-session"; }],
    ["wrong-task", response => { response.data[0].task_id += 10000; }],
    ["duplicate-detail", response => { response.data.push(structuredClone(response.data[0])); }],
    ["unknown-status", response => { response.data[0].status = "NEW_UNKNOWN_TERMINAL"; }]
  );
  for (const [label, edit] of negativeDetails) {
    const item = legacyCheckpoint(), before = structuredClone(item.job);
    edit(taskRows.get(item.taskId));
    try { await makeOfficial().inspectRejectedReceipt(item.job.id); } catch (error) {
      assert(["OFFICIAL_SUBMISSION_UNKNOWN", "OFFICIAL_RESULT_IDENTITY_MISMATCH"].includes(error.code), label + ": " + error);
    }
    const saved = core.getJob(item.job.id);
    assert.equal(saved.parameters.officialReceipt, undefined, label); assert.equal(saved.outputUrl, null, label);
    assert.equal(hasConfirmedGenerationReceipt(saved), false, label);
    assert.deepEqual(saved.parameters.officialAttempt, before.parameters.officialAttempt, label);
    assert.equal(syntheticCreateCalls, 1); negativeDetailCases++;
  }
  assert.equal(negativeDetailCases, 20);
  checks.push("actual-incomplete-conflicting-target-model-material-option-detail-never-accepted-or-replayed");

  // Exact synthetic-only database mutation is used solely to emulate a changed
  // frozen target. Production checkpoint APIs intentionally reject this key.
  const replaceSyntheticTarget = (jobId, value) => {
    const current = core.getJob(jobId); assert.equal(current.projectId, project.id);
    assert.equal(database.db.prepare("UPDATE jobs SET parameters_json = ? WHERE id = ? AND project_id = ?")
      .run(JSON.stringify({ ...current.parameters, platformUrl: value }), jobId, project.id).changes, 1);
  };
  const replaceSyntheticCheckpoints = value => {
    core.recordJobExecutionState(value.id, { executionEngine: value.parameters.executionEngine,
      officialAttempt: value.parameters.officialAttempt, officialReceipt: value.parameters.officialReceipt,
      officialReceiptInspection: value.parameters.officialReceiptInspection,
      officialUploadPending: value.parameters.officialUploadPending });
    replaceSyntheticTarget(value.id, value.parameters.platformUrl);
  };
  const guardCases = ["actor", "digest", "target", "pending-upload", "late-cancel", "late-body", "late-upload"];
  for (const label of guardCases) {
    const item = legacyCheckpoint();
    if (label === "actor") clientId = "synthetic-changed-client";
    if (label === "digest") core.recordJobExecutionState(item.job.id, { officialAttempt: { ...item.attempt, requestDigest: "0".repeat(64) } });
    if (label === "target") replaceSyntheticTarget(item.job.id, platformUrl.replace(context.project_id, "synthetic-other-project"));
    if (label === "pending-upload") core.recordJobExecutionState(item.job.id, { officialUploadPending: { operation: "synthetic-pending" } });
    if (label.startsWith("late-")) taskHooks.set(item.taskId, () => {
      if (label === "late-cancel") core.updateJob(item.job.id, { status: "cancelled" });
      if (label === "late-body") core.recordJobExecutionState(item.job.id, { officialAttempt: { ...item.attempt, body: { ...item.attempt.body, prompt: "late change" } } });
      if (label === "late-upload") core.recordJobExecutionState(item.job.id, { officialUploadPending: { operation: "synthetic-late" } });
    });
    try { await makeOfficial().inspectRejectedReceipt(item.job.id); } catch (error) {
      assert(["OFFICIAL_SUBMISSION_UNKNOWN", "OFFICIAL_RESULT_IDENTITY_MISMATCH"].includes(error.code), label + ": " + error);
    } finally { clientId = "synthetic-resolution-client"; taskHooks.delete(item.taskId); }
    const saved = core.getJob(item.job.id);
    assert.equal(saved.parameters.officialReceipt, undefined, label); assert.equal(hasConfirmedGenerationReceipt(saved), false, label);
    assert.equal(syntheticCreateCalls, 1); negativeGuardCases++;
  }
  const baseline = structuredClone(core.getJob(old.job.id));
  const proofMutations = [
    ["body", value => { value.parameters.officialAttempt.body.prompt += " changed"; }],
    ["proof-binding", value => { value.parameters.officialReceipt.resolutionReverification.bindingDigest = "0".repeat(64); }],
    ["actor", value => { value.parameters.officialAttempt.actor = hash("synthetic-other-actor"); }],
    ["returned-ids", value => { value.parameters.officialAttempt.returnedIds.taskId++; }],
    ["required-options", value => { value.parameters.officialAttempt.requiredReadback.tools = [{ type: "web_search" }]; }],
    ["pending-upload", value => { value.parameters.officialUploadPending = { operation: "synthetic-pending" }; }],
    ["extra-proof-field", value => { value.parameters.officialReceipt.resolutionReverification.extra = true; }],
    ["target", value => { value.parameters.platformUrl = platformUrl.replace(context.avp_session_id, "synthetic-other-session"); }]
  ];
  for (const [label, mutate] of proofMutations) {
    const changed = structuredClone(baseline); mutate(changed);
    assert.equal(verifiedOfficialResolutionReverification(changed, hash), null, label);
    assert.equal(hasConfirmedGenerationReceipt(changed), false, label);
    assert.equal(recoverableOfficialAcceptance(changed), null, label);
    replaceSyntheticCheckpoints(changed);
    const before = syntheticTransportCalls;
    for (const operation of [() => makeOfficial().inspect(core.getJob(changed.id)), () => makeOfficial().submitIfSupported(core.getJob(changed.id))]) {
      let rejected = false; try { await operation(); } catch { rejected = true; }
      assert.equal(rejected, true, label + " cannot be consumed as accepted");
    }
    assert.equal(syntheticTransportCalls, before, label + " cannot query or replay");
    replaceSyntheticCheckpoints(baseline);
    tamperedProofCases++;
  }
  assert.equal(negativeGuardCases, 7); assert.equal(tamperedProofCases, 8);
  checks.push("actual-pending-identity-digest-late-guard-and-tampered-proof-never-recovered");

  core.updateJob(old.job.id, { status: "submitting", platformTaskId: "official-pending:" + old.job.id,
    platformExecutionId: null, errorCode: null, errorMessage: null, requiresHumanReason: null });
  database.close(); database = new XinyingDatabase(paths.databasePath); core = new XinyingService(database, paths);
  const reopenCalls = syntheticTransportCalls, jobsBeforeRestart = core.listJobs().length;
  core.recoverInterruptedJobs(); recovered = core.getJob(old.job.id);
  assert.equal(recovered.status, "running"); assert.equal(recovered.platformTaskId, "official:" + old.taskId);
  assert.equal(verifiedOfficialResolutionReverification(recovered, hash).bindingDigest, proof.bindingDigest);
  assert.equal(recoverableOfficialAcceptance(recovered).taskId, old.taskId);
  assert.equal(hasConfirmedGenerationReceipt(recovered), true);
  const diagnostic = buildJobDiagnosticReport(recovered, core.listJobEvents(recovered.id));
  assert.equal(diagnostic.submission.state, "accepted");
  assert.deepEqual(diagnostic.submission.reverification, officialResolutionReverificationSummary(proof));
  assert.equal(diagnostic.submission.automaticResubmitAllowed, false);
  assert.equal(syntheticTransportCalls, reopenCalls); assert.equal(core.listJobs().length, jobsBeforeRestart);
  assert.deepEqual(recovered.parameters.officialReceiptInspection, old.historicalInspection);
  assert.equal(database.db.pragma("quick_check", { simple: true }), "ok");
  core.updateJob(old.job.id, { status: "completed", outputUrl: baseline.outputUrl, completedAt: baseline.completedAt });
  assert.equal(core.listResults(project.id).length, 2);
  checks.push("actual-sqlite-reopen-cli-and-diagnostics-share-bound-proof-without-replay");

  const store = new AiStore(database, { available: () => false, encrypt: text => text, decrypt: text => text });
  const conversationId = store.create(project.id).conversation.id;
  store.update(conversationId, { draft: "Synthetic next draft retained" });
  const target = { localProjectId: project.id, name: project.name, workspaceId: "synthetic-team", catalogProjectId: "synthetic-catalog",
    remoteProjectId: context.project_id, sessionId: context.avp_session_id, platformUrl };
  const stamp = "2026-12-26T00:00:00.000Z", planId = crypto.randomUUID();
  const plan = { id: planId, conversationId, revision: 1, target, project,
    manifest: { version: 1, projectId: project.id, prompt: project.prompt, count: 1, materials: [], settings: {
      mode: project.mode, modelName: project.modelName, resolution: "4K", duration: 5, aspectRatio: "16:9" } },
    workbenchVersion: "synthetic-workbench-version", sources: [], materialLabels: [], authorizationCount: 0,
    createdAt: stamp, updatedAt: stamp, appliedAt: null };
  store.saveGenerationPlan(plan, 0);
  const submission = { id: crypto.randomUUID(), conversationId, planId, planRevision: 1, requestId: old.requestId, target, count: 1,
    status: "attention", stage: "finished", authorizationJobIds: [], generationJobIds: [old.job.id], jobs: [],
    backupId: "synthetic-backup", authorizedAt: stamp, updatedAt: stamp, successBoundary: null, error: "Synthetic historical attention" };
  store.createSubmission(submission, plan);
  const beforeChat = { job: structuredClone(core.getJob(old.job.id)), submission: structuredClone(store.submission(submission.id).submission),
    draft: store.getConversation(conversationId).draft, plan: structuredClone(store.generationPlan(conversationId)) };
  const chatCalls = syntheticTransportCalls, chatJobCount = core.listJobs().length;
  cards = new AiChatGenerationResults(store, core, () => {}); cards.hydrate(conversationId); await Promise.resolve();
  const delivered = store.message(conversationId, submission.id).generationDelivery;
  assert.equal(delivered.status, "completed"); assert.equal(delivered.results.length, 1);
  assert.equal(delivered.jobs.length, 1);
  assert.deepEqual(delivered.jobs[0].reverification, officialResolutionReverificationSummary(proof));
  assert.equal(delivered.jobs[0].inspection, undefined);
  assert.equal(delivered.jobs[0].resolutionReverification, undefined);
  for (const hidden of [proof.actor, proof.bindingDigest, proof.detailDigest, context.context_ref, baseline.promptSnapshot])
    assert(!JSON.stringify(delivered.jobs[0]).includes(hidden), "Bounded chat summary must not leak proof or raw input");
  assert.equal(core.getResult(delivered.results[0].id).outputUrl, baseline.outputUrl);
  assert.deepEqual(store.submission(submission.id).submission, beforeChat.submission);
  assert.deepEqual(core.getJob(old.job.id), beforeChat.job);
  assert.deepEqual(store.generationPlan(conversationId), beforeChat.plan);
  assert.equal(store.getConversation(conversationId).draft, beforeChat.draft);
  assert.equal(core.listJobs().length, chatJobCount); assert.equal(syntheticTransportCalls, chatCalls);
  cards.close(); cards = null;
  const invalidReceipt = structuredClone(beforeChat.job.parameters.officialReceipt);
  invalidReceipt.resolutionReverification.bindingDigest = "0".repeat(64);
  core.recordJobExecutionState(old.job.id, { officialReceipt: invalidReceipt }, { status: "needs-human",
    errorCode: "OFFICIAL_SUBMISSION_UNKNOWN", errorMessage: "Synthetic retained rejection", requiresHumanReason: "Synthetic retained rejection" });
  cards = new AiChatGenerationResults(store, core, () => {}); cards.hydrate(conversationId); await Promise.resolve();
  const invalidDelivery = store.message(conversationId, submission.id).generationDelivery;
  assert.equal(invalidDelivery.status, "attention");
  assert.equal(invalidDelivery.jobs[0].reverification, undefined);
  assert.deepEqual(invalidDelivery.jobs[0].inspection, old.historicalInspection);
  assert.deepEqual(store.submission(submission.id).submission, beforeChat.submission);
  cards.close(); cards = null;
  replaceSyntheticCheckpoints(beforeChat.job);
  core.updateJob(old.job.id, { status: "completed",
    errorCode: null, errorMessage: null, requiresHumanReason: null });
  assert.equal(syntheticCreateCalls, 1);
  checks.push("actual-chat-bounded-reverification-projection-retains-historical-inspection");
  const nativeReport = { syntheticCreateCalls, syntheticDetailQueries, independentReverificationSuccesses,
    resolutionNegativeCases: resolutionNegatives.length, negativeDetailCases, negativeGuardCases, tamperedProofCases,
    originalResultCount: core.listResults(project.id).length, sqliteOpenedAndReopened: true,
    resolutionCaseOnlyVerified: true, retainedRejectionEvidenceVerified: true, incompleteDetailsNeverAccepted: true,
    tamperedProofNeverConsumed: true, restartAndDiagnosticVerified: true, boundedChatProjectionVerified: true };
  database.close(); database = null;
  // END ACTUAL COMPILED RESOLUTION ACCEPTANCE
  const cachedModules = Object.keys(require.cache);
  assert(cachedModules.every(file => file === __filename || inside(file, archive) || inside(file, archive + ".unpacked")));
  assert(!cachedModules.some(file => /[/\\]dist-electron[/\\]main[/\\](?:main|ipc-handlers|official-mcp[/\\](?:oauth|credential-store))\.js$/i.test(file)));
  assert.deepEqual(calls, { networkRequests: 0, subprocesses: 0, workers: 0, uploads: 0, realGenerations: 0, portraitRegistrations: 0 });
  console.log(JSON.stringify({ ok: true, kind: "resolution-case-release-native-probe", version: metadata.version, sourceBaselineVersion,
    sourceFiles: 556, sourceInventorySha256, electronVersion: process.versions.electron, nativePlatform: process.platform, nativeArch: process.arch,
    actualPackagedAsarModules: true, packagedModules: loadedModules, checks, syntheticInputsOnly: true,
    originalProductionMainStarted: false, productionProfileAccessed: false, credentialModulesLoaded: false, ...nativeReport, ...calls }));
})().catch(async error => {
  try { cards?.close(); worker?.stop(); await worker?.drain(); database?.close(); } catch { /* Preserve original assertion. */ }
  console.error(JSON.stringify({ ok: false, kind: "resolution-case-release-native-probe", error: String(error?.stack || error), checks, ...calls }));
  process.exitCode = 1;
});
