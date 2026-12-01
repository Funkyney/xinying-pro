// Compiled service + shared worker + actual SQLite; remote contracts and all
// receipts/uploads/authorization are synthetic. No production main/profile.
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), Module = require('node:module');
const [repo, temporary] = process.argv.slice(2);
assert.equal(path.dirname(temporary), fs.realpathSync(os.tmpdir())); assert.match(path.basename(temporary), /^xinying-prompt-history-runtime-/);
const originalLoad = Module._load;
Module._load = function (request, ...args) { if (request === path.join(repo, 'dist-electron/main/main.js')) throw Error('Production main forbidden'); return Reflect.apply(originalLoad, this, [request, ...args]); };
let networkCalls = 0, processStarts = 0, webCalls = 0, advisorCalls = 0;
const noNetwork = () => { networkCalls++; throw Error('No network in prompt-history fixture'); };
globalThis.fetch = noNetwork;
for (const name of ['node:http', 'node:https']) { const api = require(name); api.request = api.get = noNetwork; }
const net = require('node:net'); net.connect = net.createConnection = noNetwork;
for (const name of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) require('node:child_process')[name] = () => { processStarts++; throw Error('No subprocess in fixture'); };
const compiled = file => require(path.join(repo, 'dist-electron', file));
const { XinyingDatabase } = compiled('core/database.js'), { XinyingService } = compiled('core/service.js'), { createAppPaths } = compiled('core/paths.js');
const { OfficialMcpService } = compiled('main/official-mcp/service.js'), { JobWorker } = compiled('main/job-worker.js');
const context = { context_ref: 'synthetic-context', project_id: 'synthetic-project', avp_session_id: 'synthetic-session', mode: 'capability' };
const video = { model_name: 'Seedance 2.5 全能参考', model_variant: 'synthetic:reference2video', agent_schema: {
  input_slots: [{ slot: 'prompt', required: true }, { slot: 'audio', max_count: 4 }], params: { aspect: { options: ['16:9'] }, resolution: { options: ['720p'] }, duration: { options: [5] },
    generateAudio: { supported: true }, output_format: { supported: true, options: ['mp4'], default: 'mp4' } } },
  function_list: [{ inner_task_type: 'reference2video', inputConfig: { audioValidation: { maxSize: 15, formats: ['wav'] } }, outputConfig: { enhance_video_hd: { supported: true, default: true } } }] };
const image = { model_name: 'GPT Image 2 稳定版', model_variant: 'synthetic:txt2img', agent_schema: {
  input_slots: [{ slot: 'prompt', required: true }, { slot: 'image', max_count: 4 }], params: { aspect: { options: ['16:9'] }, resolution: { options: ['2K'] }, image_generation_numbers: { supported: true, options: [1] } } },
  function_list: [{ inner_task_type: 'txt2img', inputConfig: { imageValidation: { maxSize: 15, formats: ['png'] } }, outputConfig: { auto_portrait_audit: { supported: true } } }] };
const paths = createAppPaths(path.join(temporary, 'data')); let db, core;
function harness(kind, variant) {
  const state = { docs: 0, available: 0, leases: 0, uploads: 0, creates: 0, calls: 0, sent: null };
  const fields = Object.fromEntries(['model_variant', 'prompt', 'text', 'aspect', 'duration', 'resolution', 'generateAudio', 'auto_portrait_audit', 'image_generation_numbers'].map(name => [name, {}]));
  const slot = { type: 'array', items: { type: 'object', properties: { material_id: { type: 'integer' } }, required: ['material_id'], additionalProperties: false } };
  const transport = { reset() {}, async callTool(name, args = {}) {
    state.calls++;
    if (name === 'get_current_context') return { active_context: context };
    if (name === 'blue_query_api_docs') {
      let schema = { properties: { select_tag_list: {} } };
      if (args.api_code === 't2v_session_task_create') {
        state.docs++; schema = { type: 'object', properties: { ...fields, image: slot, audio: slot }, additionalProperties: false };
        if (variant === 'missing' || variant === 'changed' && state.docs > 1) delete schema.properties.text;
        if (variant === 'restricted') schema.properties.text = { const: 'different director prompt' };
      }
      return { data: { api_code: args.api_code, operation: args.api_code === 't2v_session_task_create' ? 'create' : 'query', request_schema: structuredClone(schema) } };
    }
    if (name === 'blue_exec_api' && args.api_code === 'model_list') return { data: { models: [kind === 'image' ? image : video] } };
    if (name === 'create_runtime_lease') { state.leases++; return { synthetic: true }; }
    if (name === 'blue_exec_api' && args.api_code === 't2v_session_task_create') {
      state.creates++; state.sent = structuredClone(args.body);
      return { data: { avp_event_id: 101, data: { base_task_id: 201, project_id: context.project_id, avp_session_id: context.avp_session_id } } };
    }
    throw Error('Unexpected fixture tool: ' + name + '/' + args.api_code);
  } };
  const runtime = { available: async () => { state.available++; return true; }, install: async () => { throw Error('No installation'); }, upload: async () => { state.uploads++; return 501; } };
  const oauth = { store: { available: () => true, read: () => ({ clientId: 'synthetic-client' }) }, connecting: false };
  return { official: new OfficialMcpService(core, oauth, runtime, transport), state };
}
(async () => {
  try {
    db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    const results = [];
    for (const kind of ['video', 'image']) for (const variant of ['accepted', 'missing', 'restricted', 'changed']) {
      const prompt = '  图1：陶瓷杯😀 e\u0301\r\n保持原文。\n';
      const project = core.createProject({ name: `Synthetic ${kind}/${variant}`, prompt, mode: kind === 'image' ? 'image-generation' : 'reference-to-video', modelName: kind === 'image' ? image.model_name : video.model_name,
        aspectRatio: '16:9', resolution: kind === 'image' ? '2K' : '720p', duration: 5, smartBalance: kind === 'video', audioEnabled: true, autoPortraitAudit: true,
        networkEnabled: false, videoFormat: 'mp4', draftMode: false, promptOptimizer: false,
        platformWorkspaceId: 'synthetic-team', platformProjectId: 'synthetic-catalog', platformUrl: 'https://blueaivideo.com/avpAgent?projectId=synthetic-project&sessionId=synthetic-session' });
      const file = path.join(temporary, `${project.id}.${kind === 'image' ? 'png' : 'wav'}`); fs.writeFileSync(file, 'synthetic bytes ' + project.id); const original = fs.readFileSync(file);
      core.addReferences(project.id, [file]); const initial = core.submitGeneration(project.id);
      const task = core.recordJobExecutionState(initial.id, { executionEngine: 'official-mcp' }), before = core.getProject(project.id), h = harness(kind, variant);
      const web = { submitGeneration: async () => { webCalls++; throw Error('No web fallback'); } }, advisor = { advise: async () => { advisorCalls++; throw Error('No model advisor'); } };
      const worker = new JobWorker(core, web, undefined, undefined, advisor, h.official);
      try { await worker.processQueue(); await worker.processQueue(); } finally { worker.stop(); await worker.drain(); }
      const saved = core.getJob(task.id), accepted = variant === 'accepted';
      assert.equal(saved.status, accepted ? 'running' : 'needs-human', JSON.stringify({ kind, variant, errorCode: saved.errorCode, errorMessage: saved.errorMessage }));
      assert.equal(saved.promptSnapshot, prompt); assert.deepEqual(saved.references, task.references);
      assert.equal(saved.retryCount, 0); assert.equal(saved.nextRetryAt, null); assert.deepEqual(core.getProject(project.id), before); assert.deepEqual(fs.readFileSync(file), original);
      if (accepted) {
        assert.equal(h.state.creates, 1); assert.equal(h.state.sent.prompt, prompt); assert.equal(h.state.sent.text, prompt); assert.equal(Object.hasOwn(h.state.sent, 'input'), false);
        assert.deepEqual(saved.parameters.officialAttempt.body, h.state.sent); assert.equal(saved.parameters.officialAttempt.state, 'accepted');
      } else {
        assert.equal(h.state.creates, 0); assert.equal(saved.platformTaskId, null); assert.equal(saved.parameters.officialAttempt, undefined);
        assert.equal(saved.errorCode, variant === 'changed' ? 'OFFICIAL_REQUEST_CONTRACT_CHANGED' : kind === 'image' ? 'OFFICIAL_IMAGE_ROUTE_UNAVAILABLE' : 'OFFICIAL_ROUTE_UNAVAILABLE');
        assert.equal(h.state.uploads, variant === 'changed' ? 1 : 0); assert.equal(h.state.leases, variant === 'changed' ? 1 : 0);
        if (variant !== 'changed') assert.equal(h.state.available, 0);
      }
      db.close(); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
      assert.deepEqual(core.getJob(task.id), saved); assert.deepEqual(core.getProject(project.id), before);
      const restarted = harness(kind, variant);
      if (accepted) assert.equal((await restarted.official.submitIfSupported(core.getJob(task.id))).status, 'running');
      else { const resumed = new JobWorker(core, web, undefined, undefined, advisor, restarted.official); try { await resumed.processQueue(); } finally { resumed.stop(); await resumed.drain(); } }
      assert.equal(restarted.state.calls, 0); assert.equal(restarted.state.uploads, 0); assert.equal(restarted.state.creates, 0); assert.deepEqual(core.getJob(task.id), saved);
      results.push({ kind, variant, status: saved.status, promptHistoryOriginalPreserved: true, uploads: h.state.uploads, creates: h.state.creates, reopenedWithoutReplay: true });
    }
    for (const value of [networkCalls, processStarts, webCalls, advisorCalls]) assert.equal(value, 0);
    console.log(JSON.stringify({ ok: true, runtime: { electron: process.versions.electron, node: process.versions.node, platform: process.platform }, results,
      networkCalls, processStarts, webCalls, advisorCalls, liveModelCalls: 0, livePlatformDispatches: 0 }));
  } finally { db?.close(); }
})().catch(error => { console.error(error.stack ?? error); process.exitCode = 1; });
