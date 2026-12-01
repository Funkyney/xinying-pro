const assert = require("node:assert/strict"), fs = require("node:fs"), os = require("node:os"), path = require("node:path"), Module = require("node:module");
const [repo, temporary] = process.argv.slice(2);
assert.equal(path.dirname(temporary), fs.realpathSync(os.tmpdir())); assert.match(path.basename(temporary), /^xinying-create-receipt-runtime-/);
const originalLoad = Module._load;
Module._load = function (request, ...args) {
  if (request === path.join(repo, "dist-electron/main/main.js")) throw Error("Production main is forbidden");
  return Reflect.apply(originalLoad, this, [request, ...args]);
};
let networkCalls = 0, processStarts = 0, webCalls = 0, advisorCalls = 0;
const noNetwork = () => { networkCalls++; throw Error("No network in receipt fixture"); };
globalThis.fetch = noNetwork;
for (const name of ["node:http", "node:https"]) { const network = require(name); network.request = noNetwork; network.get = noNetwork; }
const net = require("node:net"); net.connect = noNetwork; net.createConnection = noNetwork;
const subprocess = require("node:child_process");
for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) subprocess[name] = () => { processStarts++; throw Error("No subprocess in receipt fixture"); };
const compiled = file => require(path.join(repo, "dist-electron", file));
const { XinyingDatabase } = compiled("core/database.js"), { createAppPaths } = compiled("core/paths.js"), { XinyingService } = compiled("core/service.js");
const { OfficialMcpService } = compiled("main/official-mcp/service.js"), { JobWorker } = compiled("main/job-worker.js");
const paths = createAppPaths(path.join(temporary, "data")); let database, core;
const context = { context_ref: "synthetic-context", project_id: "synthetic-project", avp_session_id: "synthetic-session", mode: "capability" };
const video = { model_name: "Seedance 2.5 全能参考", model_variant: "synthetic:reference2video", agent_schema: {
  input_slots: [{ slot: "prompt", required: true }], params: { aspect: { options: ["16:9"] }, resolution: { options: ["720p"] }, duration: { options: [5] },
    generateAudio: { supported: true }, output_format: { supported: true, options: ["mp4"], default: "mp4" } } },
  function_list: [{ inner_task_type: "reference2video", inputConfig: {}, outputConfig: { enhance_video_hd: { supported: true, default: true } } }] };
const image = { model_name: "GPT Image 2 稳定版", model_variant: "synthetic:txt2img", agent_schema: { input_slots: [{ slot: "prompt", required: true }],
  params: { aspect: { options: ["16:9"] }, resolution: { options: ["2K"] }, image_generation_numbers: { supported: true, options: [1] } } },
  function_list: [{ inner_task_type: "txt2img", inputConfig: {}, outputConfig: {} }] };
// Synthetic declaration only: tests must not imply live create now exposes text.
const properties = Object.fromEntries(["model_variant", "prompt", "text", "aspect", "resolution", "duration", "generateAudio", "image_generation_numbers"].map(name => [name, {}]));
const queryDoc = () => ({ api_code: "t2v_session_task_query", operation: "query", request_schema: { type: "object", additionalProperties: false,
  properties: { project_id: { type: "string" }, avp_session_id: { type: "string" }, check_event_ids: { type: "string" } } } });
const oauth = { store: { available: () => true, read: () => ({ clientId: "synthetic-client" }) }, connecting: false };
const runtime = { available: async () => true, install: async () => { throw Error("No installation"); }, upload: async () => { throw Error("No upload"); } };
function harness(job, variant, ids, eventShape) {
  const state = { creates: 0, reads: 0, calls: [], sent: null };
  const transport = { reset() {}, async callTool(name, args = {}) {
    state.calls.push([name, args.api_code ?? null]);
    if (name === "get_current_context") return { active_context: context };
    if (name === "blue_query_api_docs") {
      if (args.api_code === "model_list") return { data: { api_code: args.api_code, request_schema: { properties: { select_tag_list: {} } } } };
      if (args.api_code === "t2v_session_task_create") return { data: { api_code: args.api_code, operation: "create", request_schema: { properties } } };
      if (args.api_code === "t2v_session_task_query") {
        assert.deepEqual(core.getJob(job.id).parameters.officialAttempt.returnedIds, ids, "IDs must be saved before optional readback");
        const doc = queryDoc(); if (variant === "unsupported-doc") delete doc.request_schema.properties.check_event_ids;
        return { data: doc };
      }
    }
    if (name === "blue_exec_api" && args.api_code === "model_list") return { data: { models: [job.parameters.mode === "image-generation" ? image : video] } };
    if (name === "blue_exec_api" && args.api_code === "t2v_session_task_create") {
      state.creates++; state.sent = structuredClone(args.body); assert.equal(args.context_ref, context.context_ref);
      const attempt = core.getJob(job.id).parameters.officialAttempt;
      assert.equal(attempt.state, "sending"); assert.equal(attempt.projectId, context.project_id); assert.equal(attempt.sessionId, context.avp_session_id);
      assert.deepEqual(attempt.body, state.sent, "Exact intent must already be durable before dispatch");
      const event = variant === "task-only" ? {} : variant === "null-event" ? { id: null } : eventShape === "id" ? { id: ids.eventId } : eventShape === "avp_event_id" ? { avp_event_id: ids.eventId }
        : { id: ids.eventId, avp_event_id: eventShape === "conflicting" ? ids.eventId + 1 : eventShape === "malformed" ? String(ids.eventId) : ids.eventId };
      return { data: { ...event, data: { base_task_id: ids.taskId, project_id: variant === "wrong-project" ? "another-project" : context.project_id,
        ...(variant === "complete" ? { avp_session_id: context.avp_session_id } : variant === "wrong-session" ? { avp_session_id: "wrong-session" } : {}) } } };
    }
    if (name === "blue_exec_api" && args.api_code === "t2v_session_task_query") {
      state.reads++; assert.equal(args.context_ref, context.context_ref);
      assert.deepEqual(args.body, { project_id: context.project_id, avp_session_id: context.avp_session_id, check_event_ids: String(ids.eventId) });
      if (variant === "query-lost") throw Error("Synthetic read failure");
      const snapshot = structuredClone(state.sent); if (variant === "changed-intent") snapshot.prompt += "changed";
      const row = { event_id: ids.eventId, task_create_parmas: snapshot,
        [job.parameters.mode === "image-generation" ? "txt2img_result" : "img2video_result"]: { base_task_id: variant === "wrong-task" ? ids.taskId + 1 : ids.taskId } };
      return { data: { project_id: context.project_id, avp_session_id: variant === "wrong-read-scope" ? "wrong-session" : context.avp_session_id,
        grouped_records: variant === "empty" ? [] : [row] } };
    }
    throw Error(`Unexpected receipt fixture call: ${name}/${args.api_code}`);
  } };
  return { state, service: new OfficialMcpService(core, oauth, runtime, transport) };
}
(async () => {
  try {
    database = new XinyingDatabase(paths.databasePath); core = new XinyingService(database, paths);
    const results = [], variants = ["complete", "task-only", "null-event", "image-readback", "wrong-session", "wrong-project"];
    const cases = ["id", "avp_event_id", "both"].flatMap(eventShape => variants.map(variant => ({ eventShape, variant })));
    cases.push({ eventShape: "conflicting", variant: "complete" }, { eventShape: "malformed", variant: "complete" });
    for (const { variant, eventShape } of cases) {
      const validIds = !["conflicting", "malformed"].includes(eventShape);
      const isImage = variant === "image-readback", success = validIds && variant !== "wrong-project";
      const project = core.createProject({ name: `Synthetic ${eventShape} ${variant}`, prompt: "  原样提示词\n不调用模型。", modelName: isImage ? image.model_name : video.model_name,
        mode: isImage ? "image-generation" : "text-to-video", aspectRatio: "16:9", duration: 5, resolution: isImage ? "2K" : "720p",
        smartBalance: !isImage, networkEnabled: false, videoFormat: "mp4", platformUrl: "https://blueaivideo.com/avpAgent?projectId=synthetic-project&sessionId=synthetic-session" });
      const job = core.submitGeneration(project.id), before = core.getProject(project.id);
      const ids = { eventId: 100 + results.length, taskId: 200 + results.length }, h = harness(job, variant, ids, eventShape);
      const web = { submitGeneration: async () => { webCalls++; throw Error("No web fallback"); } };
      const advisor = { advise: async () => { advisorCalls++; throw Error("No recovery advisor"); } };
      const worker = new JobWorker(core, web, undefined, undefined, advisor, h.service);
      await worker.processQueue(); worker.stop(); await worker.drain();
      const persisted = core.getJob(job.id);
      const actualIds = ["task-only", "null-event"].includes(variant) ? { taskId: ids.taskId } : ids;
      assert.equal(h.state.creates, 1); assert.equal(h.state.reads, 0, "Fresh CREATE does not wait for web events or normalized detail echoes");
      assert.deepEqual(persisted.parameters.officialAttempt.returnedIds, validIds ? actualIds : undefined); assert.deepEqual(core.getProject(project.id), before);
      assert.deepEqual(persisted.parameters.officialAttempt.body, h.state.sent); assert.equal(persisted.promptSnapshot, job.promptSnapshot);
      assert.deepEqual(persisted.references, job.references); assert.equal(persisted.retryCount, 0); assert.equal(persisted.nextRetryAt, null);
      if (success) {
        assert.equal(persisted.status, "running"); assert.equal(persisted.parameters.officialAttempt.state, "accepted");
        assert.deepEqual(persisted.parameters.officialReceipt, { ...actualIds, projectId: context.project_id, contextSessionId: context.avp_session_id,
          conversationScope: "pro-local", ...(variant === "complete" ? { sessionId: context.avp_session_id } : variant === "wrong-session" ? { sessionId: "wrong-session" } : {}),
          targetVerification: "create-response" });
      } else {
        assert.equal(persisted.status, "needs-human"); assert.equal(persisted.lastRecoveryCode, "OFFICIAL_SUBMISSION_UNKNOWN");
        assert.equal(persisted.parameters.officialReceipt, undefined); assert.equal(persisted.parameters.officialAttempt.state, "sending");
        assert.equal(persisted.platformTaskId, `official-pending:${job.id}`);
      }
      database.close(); database = new XinyingDatabase(paths.databasePath); core = new XinyingService(database, paths);
      const again = harness(job, variant, ids, eventShape);
      if (success) assert.equal((await again.service.submitIfSupported(core.getJob(job.id))).status, "running");
      else await assert.rejects(again.service.submitIfSupported(core.getJob(job.id)), error => error.code === "OFFICIAL_SUBMISSION_UNKNOWN");
      assert.equal(again.state.calls.length, 0); assert.deepEqual(core.getJob(job.id), persisted); assert.deepEqual(core.getProject(project.id), before);
      results.push({ variant, eventShape, status: persisted.status, creates: h.state.creates, reads: h.state.reads,
        durableIntentBeforeCreate: true, identifiersPersisted: validIds, rejectedAmbiguousIdentifiers: !validIds, reopenWithoutReplay: true });
    }
    assert.equal(networkCalls, 0); assert.equal(processStarts, 0); assert.equal(webCalls, 0); assert.equal(advisorCalls, 0);
    process.stdout.write(`${JSON.stringify({ ok: true, runtime: { electron: process.versions.electron, node: process.versions.node, platform: process.platform, arch: process.arch },
      results, networkCalls, processStarts, webCalls, advisorCalls, liveModelCalls: 0, livePlatformDispatches: 0 })}\n`);
  } finally { database?.close(); }
})().catch(error => { process.stderr.write(`${error.stack ?? error}\n`); process.exitCode = 1; });
