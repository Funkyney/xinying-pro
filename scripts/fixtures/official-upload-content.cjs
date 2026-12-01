const assert = require("node:assert/strict"), fs = require("node:fs"), os = require("node:os"), path = require("node:path"), Module = require("node:module");
const [repo, temporary] = process.argv.slice(2);
assert.equal(path.dirname(temporary), fs.realpathSync(os.tmpdir())); assert.match(path.basename(temporary), /^xinying-upload-content-runtime-/);
const originalLoad = Module._load;
Module._load = function (request, ...args) {
  if (request === path.join(repo, "dist-electron/main/main.js")) throw Error("Production main is forbidden");
  return Reflect.apply(originalLoad, this, [request, ...args]);
};
let networkCalls = 0, processStarts = 0, webCalls = 0, advisorCalls = 0;
const forbiddenNetwork = () => { networkCalls++; throw Error("No network in upload-content fixture"); };
globalThis.fetch = forbiddenNetwork;
for (const name of ["node:http", "node:https"]) { const network = require(name); network.request = forbiddenNetwork; network.get = forbiddenNetwork; }
const net = require("node:net"); net.connect = forbiddenNetwork; net.createConnection = forbiddenNetwork;
const subprocess = require("node:child_process");
for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) subprocess[name] = () => { processStarts++; throw Error("No subprocess in upload-content fixture"); };
const compiled = file => require(path.join(repo, "dist-electron", file));
const { XinyingDatabase } = compiled("core/database.js"), { createAppPaths } = compiled("core/paths.js"), { XinyingService } = compiled("core/service.js");
const { OfficialMcpService } = compiled("main/official-mcp/service.js"), { JobWorker } = compiled("main/job-worker.js");
const paths = createAppPaths(path.join(temporary, "data")); let database, core;
const context = { context_ref: "synthetic-context", project_id: "synthetic-project", avp_session_id: "synthetic-session", mode: "capability" };
const model = { model_name: "Seedance 2.5 全能参考", model_variant: "synthetic:reference2video", agent_schema: {
  input_slots: [{ slot: "prompt", required: true }, { slot: "audio", max_count: 10 }],
  params: { aspect: { options: ["16:9"] }, resolution: { options: ["720p"] }, duration: { options: [5] }, generateAudio: { supported: true },
    output_format: { supported: true, options: ["mp4"], default: "mp4" } } },
  function_list: [{ inner_task_type: "reference2video", inputConfig: { audioValidation: { maxSize: 15, formats: ["wav"] } },
    outputConfig: { enhance_video_hd: { supported: true, default: true } } }] };
// Synthetic complete prompt/history entrance, not a live schema observation.
const properties = Object.fromEntries(["model_variant", "prompt", "text", "aspect", "resolution", "duration", "generateAudio"].map(name => [name, {}]));
properties.audio = { type: "array", minItems: 1, maxItems: 10, items: { type: "object", required: ["material_id"], properties: { material_id: { type: "integer", minimum: 1 } }, additionalProperties: false } };
const oauth = { store: { available: () => true, read: () => ({ clientId: "synthetic-client" }) }, connecting: false };
const cache = () => database.db.prepare("SELECT * FROM settings WHERE key LIKE 'official_upload:%' ORDER BY key").all();
const mutate = file => { const bytes = fs.readFileSync(file); bytes[0] ^= 0xff; fs.writeFileSync(file, bytes); };
function harness(job, source, variant) {
  const state = { calls: 0, uploads: 0, creates: 0, receivedOriginalBytes: false };
  const runtime = { available: async () => true, install: async () => { throw Error("No installation"); }, async upload(file) {
    state.uploads++; assert.equal(file, job.references[0].filePath); assert.notEqual(file, source);
    state.receivedOriginalBytes = fs.readFileSync(file).equals(fs.readFileSync(`${source}.original`));
    if (variant === "upload-change") mutate(file);
    if (variant === "upload-rename") fs.renameSync(file, `${file}.retained`);
    return 42;
  } };
  const transport = { reset() {}, async callTool(name, args = {}) {
    state.calls++;
    if (name === "get_current_context") return { active_context: context };
    if (name === "blue_query_api_docs") return { data: { api_code: args.api_code, operation: args.api_code === "t2v_session_task_create" ? "create" : "query",
      request_schema: { type: "object", properties: args.api_code === "t2v_session_task_create" ? properties : args.api_code === "model_list" ? { select_tag_list: {} } : {} } } };
    if (name === "create_runtime_lease") {
      if (variant === "lease-change") mutate(job.references[0].filePath);
      if (variant === "source-change") mutate(source);
      return { runtime_endpoint: "https://www.blueaivideo.com/runtime", runtime_lease: "synthetic-not-a-real-lease" };
    }
    if (name === "blue_exec_api" && args.api_code === "model_list") return { data: { models: [model] } };
    if (name === "blue_exec_api" && args.api_code === "t2v_session_task_create") {
      state.creates++; assert.equal(args.context_ref, context.context_ref); assert.deepEqual(args.body.audio, [{ material_id: 42 }]);
      return { data: { id: 101, data: { base_task_id: 201, project_id: context.project_id, avp_session_id: context.avp_session_id } } };
    }
    throw Error(`Unexpected upload-content fixture call: ${name}/${args.api_code}`);
  } };
  return { state, official: new OfficialMcpService(core, oauth, runtime, transport) };
}
async function runWorker(official) {
  const web = { submitGeneration: async () => { webCalls++; throw Error("No web fallback"); } };
  const advisor = { advise: async () => { advisorCalls++; throw Error("No recovery AI"); } };
  const worker = new JobWorker(core, web, undefined, undefined, advisor, official);
  await worker.processQueue(); await worker.processQueue(); worker.stop(); await worker.drain();
}
function reopen() { database.close(); database = new XinyingDatabase(paths.databasePath); core = new XinyingService(database, paths); }
(async () => {
  try {
    database = new XinyingDatabase(paths.databasePath); core = new XinyingService(database, paths);
    const results = [];
    for (const variant of ["lease-change", "upload-change", "upload-rename", "source-change", "verified-cache"]) {
      const project = core.createProject({ name: `Synthetic ${variant}`, prompt: "保持原提示词，不调用真实模型。", modelName: model.model_name,
        mode: "reference-to-video", aspectRatio: "16:9", duration: 5, resolution: "720p", smartBalance: true, networkEnabled: false, videoFormat: "mp4",
        platformUrl: "https://blueaivideo.com/avpAgent?projectId=synthetic-project&sessionId=synthetic-session" });
      const source = path.join(temporary, `${variant}.wav`), original = Buffer.from(`Synthetic bytes, not playable audio: ${variant}`);
      fs.writeFileSync(source, original); fs.writeFileSync(`${source}.original`, original); core.addReferences(project.id, [source]);
      const job = core.submitGeneration(project.id), beforeProject = core.getProject(project.id), beforeCache = cache(), h = harness(job, source, variant);
      await runWorker(h.official);
      const saved = core.getJob(job.id), success = ["source-change", "verified-cache"].includes(variant);
      assert.deepEqual(core.getProject(project.id), beforeProject); assert.deepEqual(saved.references, job.references); assert.equal(saved.promptSnapshot, job.promptSnapshot);
      assert.equal(saved.retryCount, 0); assert.equal(saved.nextRetryAt, null); assert.equal(h.state.creates, success ? 1 : 0);
      assert.equal(h.state.uploads, variant === "lease-change" ? 0 : 1);
      if (variant !== "lease-change") assert.equal(h.state.receivedOriginalBytes, true);
      if (success) {
        assert.equal(saved.status, "running"); assert.equal(saved.parameters.officialUploadPending, null); assert.equal(saved.parameters.officialAttempt.state, "accepted");
        assert.equal(cache().length, beforeCache.length + 1);
      } else {
        assert.equal(saved.status, "needs-human"); assert.equal(saved.errorCode, "REFERENCE_CHANGED"); assert.equal(saved.recoveryState, "manual");
        assert.equal(saved.platformTaskId, null); assert.equal(saved.parameters.officialAttempt, undefined); assert.deepEqual(cache(), beforeCache);
        if (variant === "lease-change") assert.equal(saved.parameters.officialUploadPending, undefined);
        else assert.deepEqual(saved.parameters.officialUploadPending, { sha256: job.references[0].sha256, projectId: context.project_id, returnedMaterialId: 42 });
      }
      if (variant !== "source-change") assert.deepEqual(fs.readFileSync(source), original);
      reopen(); assert.deepEqual(core.getJob(job.id), saved); assert.deepEqual(core.getProject(project.id), beforeProject);
      const again = harness(job, source, variant);
      if (success) assert.equal((await again.official.submitIfSupported(core.getJob(job.id))).status, "running");
      else if (variant !== "lease-change") await assert.rejects(again.official.submitIfSupported(core.getJob(job.id)), error => error.code === "OFFICIAL_UPLOAD_UNKNOWN");
      else await runWorker(again.official);
      assert.equal(again.state.calls, 0); assert.equal(again.state.uploads, 0); assert.equal(again.state.creates, 0);
      results.push({ variant, status: saved.status, uploads: h.state.uploads, syntheticCreates: h.state.creates, reopenWithoutReplay: true });
      if (variant === "verified-cache") {
        const next = core.submitGeneration(project.id), verifiedCache = cache(); mutate(next.references[0].filePath);
        const hit = harness(next, source, "cache-change"); await runWorker(hit.official);
        const rejected = core.getJob(next.id); assert.equal(rejected.status, "needs-human"); assert.equal(rejected.errorCode, "REFERENCE_CHANGED");
        assert.equal(hit.state.uploads, 0); assert.equal(hit.state.creates, 0); assert.deepEqual(cache(), verifiedCache);
        assert.equal(rejected.parameters.officialAttempt, undefined); assert.equal(rejected.platformTaskId, null);
        reopen(); assert.deepEqual(core.getJob(next.id), rejected); await runWorker(harness(next, source, "cache-change").official);
        results.push({ variant: "cache-change", status: rejected.status, uploads: hit.state.uploads, syntheticCreates: hit.state.creates, reopenWithoutReplay: true });
      }
    }
    for (const count of [networkCalls, processStarts, webCalls, advisorCalls]) assert.equal(count, 0);
    process.stdout.write(`${JSON.stringify({ ok: true, runtime: { electron: process.versions.electron, node: process.versions.node, platform: process.platform, arch: process.arch },
      results, networkCalls, processStarts, webCalls, advisorCalls, liveModelCalls: 0, livePlatformDispatches: 0 })}\n`);
  } finally { database?.close(); }
})().catch(error => { process.stderr.write(`${error.stack ?? error}\n`); process.exitCode = 1; });
