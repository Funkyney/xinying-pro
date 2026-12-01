const assert = require("node:assert/strict"), fs = require("node:fs"), os = require("node:os"), path = require("node:path"), Module = require("node:module"), { createHash } = require("node:crypto");
const [repo, temporary] = process.argv.slice(2);
assert.equal(path.dirname(temporary), fs.realpathSync(os.tmpdir())); assert.match(path.basename(temporary), /^xinying-official-contract-runtime-/);
const originalLoad = Module._load;
Module._load = function (request, ...args) {
  if (request === path.join(repo, "dist-electron/main/main.js")) throw Error("Production main is forbidden");
  return Reflect.apply(originalLoad, this, [request, ...args]);
};
let networkCalls = 0, processStarts = 0, fixtureDispatches = 0, confirmedFixtures = 0;
const noNetwork = () => { networkCalls++; throw Error("No network in this fixture"); };
globalThis.fetch = noNetwork;
for (const name of ["node:http", "node:https"]) { const network = require(name); network.request = noNetwork; network.get = noNetwork; }
const net = require("node:net"); net.connect = noNetwork; net.createConnection = noNetwork;
const subprocess = require("node:child_process");
for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) subprocess[name] = () => { processStarts++; throw Error("No subprocess in this fixture"); };
const compiled = file => require(path.join(repo, "dist-electron", file));
const { XinyingDatabase } = compiled("core/database.js"), { createAppPaths } = compiled("core/paths.js"), { XinyingService } = compiled("core/service.js");
const { OfficialMcpService } = compiled("main/official-mcp/service.js"), { JobWorker } = compiled("main/job-worker.js");
const { validateOfficialRequest } = compiled("main/official-mcp/request-contract.js");
const context = { context_ref: "fixture-context", project_id: "fixture-project", avp_session_id: "fixture-session", mode: "capability" };
const video = { model_name: "Seedance 2.5 全能参考", model_variant: "fixture-video:reference2video", agent_schema: {
  input_slots: [{ slot: "prompt", required: true }, { slot: "audio", max_count: 10 }], params: { aspect: { options: ["16:9"] }, resolution: { options: ["720p"] }, duration: { options: [5] },
    generateAudio: { supported: true }, output_format: { supported: true, options: ["mp4"], default: "mp4" } } }, function_list: [{ inner_task_type: "reference2video", inputConfig: { audioValidation: { maxSize: 15, formats: ["wav"] } },
    outputConfig: { enhance_video_hd: { supported: true, default: true } } }] };
const image = { model_name: "GPT Image 2 稳定版", model_variant: "fixture-image:txt2img", agent_schema: {
  input_slots: [{ slot: "prompt", required: true }, { slot: "image", max_count: 16 }], params: { aspect: { options: ["16:9"] }, resolution: { options: ["2K"] },
    image_generation_numbers: { supported: true, options: [1] } } }, function_list: [{ inner_task_type: "txt2img", inputConfig: { imageValidation: { maxSize: 15, formats: ["png"] } },
    outputConfig: { auto_portrait_audit: { supported: true } } }] };
// Synthetic success-path entrance; live text declaration is not established.
const fields = Object.fromEntries(["model_variant", "prompt", "text", "aspect", "duration", "resolution", "generateAudio", "image_generation_numbers", "auto_portrait_audit"].map(name => [name, {}]));
const slot = () => ({ type: "array", maxItems: 16, items: { type: "object", required: ["material_id"], properties: { material_id: { type: "integer", minimum: 1 } }, additionalProperties: false } });
const schema = () => ({ type: "object", required: ["model_variant", "prompt"], properties: { ...fields, audio: slot(), image: slot() }, additionalProperties: false });
const paths = createAppPaths(path.join(temporary, "data")); let database, core;
const noAttempt = [], originals = new Map();
const fileHash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
function makeTask(kind = "video", names = ["audio.wav"], settings = {}) {
  const p = core.createProject({ name: "synthetic fixture", prompt: "  原样提示词。\n", modelName: kind === "image" ? image.model_name : video.model_name,
    mode: kind === "image" ? "image-generation" : names.length ? "reference-to-video" : "text-to-video", platformWorkspaceId: "fixture-space", platformProjectId: "fixture-catalog",
    platformUrl: "https://blueaivideo.com/avpAgent?projectId=fixture-project&sessionId=fixture-session", aspectRatio: "16:9", duration: 5,
    resolution: kind === "image" ? "2K" : "720p", smartBalance: kind !== "image", audioEnabled: true, networkEnabled: false, videoFormat: "mp4", autoPortraitAudit: true, ...settings });
  for (const name of names) { const file = path.join(temporary, `${p.id}-${name}`); fs.writeFileSync(file, `synthetic ${p.id}/${name}`); originals.set(file, fileHash(file)); core.addReferences(p.id, [file]); }
  return core.updateJob(core.submitGeneration(p.id).id, { status: "submitting" });
}
function harness(options = {}) {
  const state = { docs: 0, available: 0, leases: 0, uploads: 0, creates: 0, sent: [], calls: [] };
  const runtime = { install: async () => { throw Error("No installation"); }, available: async () => { state.available++; return true; },
    upload: async () => { state.uploads++; await options.upload?.(state); return options.ids?.[state.uploads - 1] ?? 501; } };
  const transport = { reset() {}, async callTool(name, args = {}) {
    state.calls.push({ name, ...(args.api_code ? { api: args.api_code } : {}) });
    if (name === "get_current_context") return { active_context: context };
    if (options.metadataUnavailable) throw Error("Unrelated metadata is unavailable in this synthetic route fixture");
    if (options.modelMetadataUnavailable && args.api_code === "model_list") throw Error("Synthetic model metadata unavailable");
    if (name === "blue_query_api_docs") {
      let contract = { properties: { select_tag_list: {} } };
      if (args.api_code === "t2v_session_task_create") { state.docs++; contract = options.contract?.(state.docs) ?? schema(); }
      return { data: { api_code: args.api_code, operation: args.api_code === "t2v_session_task_create" ? "create" : "query", request_schema: structuredClone(contract) } };
    }
    if (name === "blue_exec_api" && args.api_code === "model_list") return { data: { models: [options.model ?? (args.body.select_tag_list[0] === "图像生成" ? image : video)] } };
    if (name === "create_runtime_lease") { state.leases++; return { fixture: true }; }
    if (name === "blue_exec_api" && args.api_code === "t2v_session_task_create") {
      state.creates++; fixtureDispatches++; state.sent.push(structuredClone(args.body)); assert.equal(args.context_ref, context.context_ref);
      if (options.lost) throw Error("synthetic lost receipt");
      confirmedFixtures++; return { data: { id: 100 + confirmedFixtures, data: { base_task_id: 200 + confirmedFixtures, project_id: context.project_id, avp_session_id: context.avp_session_id } } };
    }
    throw Error(`Unexpected fixture call: ${name}/${args.api_code}`);
  } };
  const oauth = { store: { available: () => true, read: () => ({ clientId: "synthetic-client" }) }, connecting: false };
  return { official: new OfficialMcpService(core, oauth, runtime, transport), state };
}
function assertNotDispatched(id, state) {
  const task = core.getJob(id); assert.equal(task.parameters.officialAttempt, undefined); assert.equal(task.platformTaskId, null); assert.equal(state.creates, 0); noAttempt.push(id);
}
(async () => {
  try {
    database = new XinyingDatabase(paths.databasePath); core = new XinyingService(database, paths);
    for (const problem of ["enum", "required", "count", "aspect-union", "mixed-union", "identity-union"]) {
      const task = makeTask(), h = harness({ contract() { const value = schema(); if (problem === "enum") value.properties.duration = { enum: [10] };
        if (problem === "required") value.required.push("new_field"); if (problem === "count") value.properties.audio.maxItems = 0;
        if (problem === "aspect-union") value.properties.aspect = { anyOf: [{ const: "9:16" }, { const: "4:3" }, { type: "null" }] };
        if (problem === "mixed-union") value.properties.duration = { anyOf: [{ const: 10 }, { type: "object", required: ["x"] }, { type: "null" }] };
        if (problem === "identity-union") value.properties.audio = { anyOf: [{ ...slot(), minItems: 1 }, { ...slot(), minItems: 2 }, { type: "null" }] };
        return value; } });
      core.recordJobExecutionState(task.id, { executionEngine: "official-mcp" });
      await assert.rejects(h.official.submitIfSupported(core.getJob(task.id)), error => error.code === "OFFICIAL_ROUTE_UNAVAILABLE");
      assert.equal(h.state.available, 0); assert.equal(h.state.leases, 0); assert.equal(h.state.uploads, 0); assertNotDispatched(task.id, h.state);
    }
    const changed = makeTask(), before = core.getProject(changed.projectId); let uploaded = false;
    const first = harness({ upload() { uploaded = true; }, contract() { const value = schema(); if (uploaded) value.properties.duration = { enum: [10] }; return value; } });
    await assert.rejects(first.official.submitIfSupported(changed), error => error.code === "OFFICIAL_REQUEST_CONTRACT_CHANGED");
    assert.equal(first.state.docs, 2); assert.equal(first.state.uploads, 1); assertNotDispatched(changed.id, first.state);
    assert.deepEqual(core.getProject(changed.projectId), before);
    // Actual SQLite close/reopen: confirmed uploads survive, paid checkpoints do not appear.
    database.close(); database = new XinyingDatabase(paths.databasePath); core = new XinyingService(database, paths);
    const retry = harness(); assert.equal((await retry.official.submitIfSupported(core.getJob(changed.id))).status, "running");
    assert.equal(retry.state.uploads, 0); assert.equal(retry.state.docs, 1); assert.equal(retry.state.creates, 1);
    assert.deepEqual(retry.state.sent[0].audio, [{ material_id: 501 }]); assert.equal(retry.state.sent[0].prompt, changed.promptSnapshot);
    core.updateJob(changed.id, { status: "running" });

    const unavailable = makeTask(), offline = harness({ contract(read) { if (read > 1) throw Error("synthetic documents offline"); return schema(); } });
    const web = { submitGeneration: async () => { throw Error("Web fallback is forbidden"); } };
    core.updateJob(unavailable.id, { status: "queued" }); const worker = new JobWorker(core, web, undefined, undefined, null, offline.official);
    await worker.processQueue(); worker.stop(); await worker.drain();
    assert.equal(core.getJob(unavailable.id).status, "needs-human"); assertNotDispatched(unavailable.id, offline.state);

    const invalidId = makeTask(), wrongId = harness({ contract() { const value = schema(); value.properties.audio.items.properties.material_id.enum = [7]; return value; } });
    await assert.rejects(wrongId.official.submitIfSupported(invalidId), error => error.code === "OFFICIAL_REQUEST_CONTRACT_CHANGED");
    assert.equal(wrongId.state.uploads, 1); assertNotDispatched(invalidId.id, wrongId.state);

    const portrait = makeTask("image", ["portrait.png"]), audit = harness({ contract(read) { const value = schema(); value.properties.auto_portrait_audit = { const: read > 1 ? false : true }; return value; } });
    await assert.rejects(audit.official.submitIfSupported(portrait), error => error.code === "OFFICIAL_REQUEST_CONTRACT_CHANGED");
    assert.equal(core.getJob(portrait.id).parameters.autoPortraitAudit, true); assert.equal(audit.state.uploads, 1); assertNotDispatched(portrait.id, audit.state);

    const ordered = makeTask("image", ["first.png", "second.png"]), orderedBefore = core.getProject(ordered.projectId), accepted = harness({ ids: [9, 2] });
    const outcome = await accepted.official.submitIfSupported(ordered); assert.equal(outcome.status, "running");
    assert.deepEqual(accepted.state.sent[0], { model_variant: image.model_variant, prompt: ordered.promptSnapshot, text: ordered.promptSnapshot, aspect: "16:9", resolution: "2K", image_generation_numbers: 1,
      auto_portrait_audit: true, image: [{ material_id: 9 }, { material_id: 2 }] });
    assert.deepEqual(core.getProject(ordered.projectId), orderedBefore); assert.deepEqual(core.getJob(ordered.id).parameters.officialAttempt.body, accepted.state.sent[0]);

    // Real compiled planner/service/SQLite, synthetic model contracts only.
    // Unsupported controls must not conceal a model's explicitly-on default.
    for (const kind of ["image", "video"]) {
      for (const name of ["web_search", "prompt_optimizer"]) {
        const task = makeTask(kind, [kind === "image" ? "reference.png" : "reference.wav"]), before = core.getProject(task.projectId), directory = structuredClone(kind === "image" ? image : video);
        const output = directory.function_list[0].outputConfig;
        if (name === "web_search") output.toolList = [{ type: name, supported: false, default: true }];
        else output[name] = { supported: false, default: true };
        core.recordJobExecutionState(task.id, { executionEngine: "official-mcp" });
        const h = harness({ model: directory });
        await assert.rejects(h.official.submitIfSupported(core.getJob(task.id)), error => error.code === (kind === "image" ? "OFFICIAL_IMAGE_ROUTE_UNAVAILABLE" : "OFFICIAL_ROUTE_UNAVAILABLE"));
        assert.equal(h.state.available, 0); assert.equal(h.state.leases, 0); assert.equal(h.state.uploads, 0); assertNotDispatched(task.id, h.state);
        assert.deepEqual(core.getProject(task.projectId), before); assert.deepEqual(core.getJob(task.id).references, task.references); assert.equal(core.getJob(task.id).promptSnapshot, task.promptSnapshot);
      }
      const task = makeTask(kind, ["checked.png"], { autoPortraitAudit: false }), before = core.getProject(task.projectId), directory = structuredClone(kind === "image" ? image : video);
      if (kind === "video") {
        directory.agent_schema.input_slots.push({ slot: "image", max_count: 16 }); directory.function_list[0].inputConfig.imageValidation = { maxSize: 15, formats: ["png"] };
      }
      directory.function_list[0].outputConfig.auto_portrait_audit = { supported: true, default: true };
      for (const reference of task.references) database.db.prepare("INSERT INTO media_analysis_cache (sha256, mime_type, contains_person, checked_at) VALUES (?, ?, 0, ?)").run(reference.sha256, reference.mimeType, new Date().toISOString());
      core.recordJobExecutionState(task.id, { executionEngine: "official-mcp" });
      const h = harness({ model: directory, contract() { const value = schema(); delete value.properties.auto_portrait_audit; return value; } });
      await assert.rejects(h.official.submitIfSupported(core.getJob(task.id)), error => error.code === (kind === "image" ? "OFFICIAL_IMAGE_ROUTE_UNAVAILABLE" : "OFFICIAL_ROUTE_UNAVAILABLE"));
      assert.equal(h.state.available, 0); assert.equal(h.state.leases, 0); assert.equal(h.state.uploads, 0); assertNotDispatched(task.id, h.state); assert.deepEqual(core.getProject(task.projectId), before);
    }

    for (const kind of ["image", "video"]) {
      for (const toolList of [[{ type: "web_search", supported: false, default: false }, { type: "web_search", supported: false, default: true }], [null]]) {
        const task = makeTask(kind, [kind === "image" ? "tool-reference.png" : "tool-reference.wav"]), before = core.getProject(task.projectId);
        const model = structuredClone(kind === "image" ? image : video);
        model.function_list[0].outputConfig.toolList = toolList;
        core.recordJobExecutionState(task.id, { executionEngine: "official-mcp" });
        const h = harness({ model });
        await assert.rejects(h.official.submitIfSupported(core.getJob(task.id)), error => error.code === (kind === "image" ? "OFFICIAL_IMAGE_ROUTE_UNAVAILABLE" : "OFFICIAL_ROUTE_UNAVAILABLE") && /联网/.test(error.message));
        assert.equal(h.state.available, 0); assert.equal(h.state.leases, 0); assert.equal(h.state.uploads, 0); assertNotDispatched(task.id, h.state);
        assert.deepEqual(core.getProject(task.projectId), before); assert.deepEqual(core.getJob(task.id).references, task.references);
      }
    }

    let materialModelPreUploadRejections = 0;
    for (const kind of ["image", "video"]) {
      for (const problem of ["minimum", "duplicate", "count-type", "formats"]) {
        const task = makeTask(kind, [kind === "image" ? "material-reference.png" : "material-reference.wav"]);
        const before = core.getProject(task.projectId), directory = structuredClone(kind === "image" ? image : video);
        const name = kind === "image" ? "image" : "audio", declaration = directory.agent_schema.input_slots.find(slot => slot.slot === name);
        if (problem === "minimum") declaration.min_count = 2;
        if (problem === "duplicate") directory.agent_schema.input_slots.push(structuredClone(declaration));
        if (problem === "count-type") declaration.max_count = "16";
        if (problem === "formats") directory.function_list[0].inputConfig[`${name}Validation`].formats.push(null);
        core.recordJobExecutionState(task.id, { executionEngine: "official-mcp" });
        const h = harness({ model: directory });
        await assert.rejects(h.official.submitIfSupported(core.getJob(task.id)), error => error.code === (kind === "image" ? "OFFICIAL_IMAGE_ROUTE_UNAVAILABLE" : "OFFICIAL_ROUTE_UNAVAILABLE"));
        assert.equal(h.state.available, 0); assert.equal(h.state.leases, 0); assert.equal(h.state.uploads, 0); assertNotDispatched(task.id, h.state);
        assert.deepEqual(core.getProject(task.projectId), before); assert.deepEqual(core.getJob(task.id).references, task.references);
        assert.equal(core.getJob(task.id).promptSnapshot, task.promptSnapshot); materialModelPreUploadRejections++;
      }
    }
    let promptModelPreUploadRejections = 0, unicodePromptBodiesPreserved = 0;
    for (const kind of ["image", "video"]) {
      for (const problem of ["max-length", "malformed-bound", "duplicate-prompt"]) {
        const task = makeTask(kind, [kind === "image" ? "prompt-reference.png" : "prompt-reference.wav"]), before = core.getProject(task.projectId);
        const model = structuredClone(kind === "image" ? image : video), slots = model.agent_schema.input_slots;
        if (problem === "max-length") slots[0].max_length = 1;
        if (problem === "malformed-bound") slots[0].max_length = "1000";
        if (problem === "duplicate-prompt") slots.push({ slot: "prompt", max_length: 1 });
        core.recordJobExecutionState(task.id, { executionEngine: "official-mcp" }); core.updateJob(task.id, { status: "queued" });
        const h = harness({ model }), web = { submitGeneration: async () => { throw Error("No browser fallback for a pinned task"); } };
        const worker = new JobWorker(core, web, undefined, undefined, null, h.official);
        await worker.processQueue(); await worker.processQueue(); worker.stop(); await worker.drain();
        const current = core.getJob(task.id);
        assert.equal(current.status, "needs-human"); assert.equal(current.retryCount, 0);
        assert.equal(current.errorCode, kind === "image" ? "OFFICIAL_IMAGE_ROUTE_UNAVAILABLE" : "OFFICIAL_ROUTE_UNAVAILABLE");
        assert.match(current.errorMessage, problem === "max-length" ? /长度/ : /契约/);
        assert.equal(h.state.available, 0); assert.equal(h.state.leases, 0); assert.equal(h.state.uploads, 0); assertNotDispatched(task.id, h.state);
        assert.deepEqual(core.getProject(task.projectId), before); assert.deepEqual(current.references, task.references); assert.equal(current.promptSnapshot, task.promptSnapshot);
        promptModelPreUploadRejections++;
      }
      const task = makeTask(kind, [], { prompt: "  😀陶瓷杯。\r\n" }), model = structuredClone(kind === "image" ? image : video);
      const length = [...task.promptSnapshot].length, before = core.getProject(task.projectId);
      model.agent_schema.input_slots[0].max_length = length;
      const h = harness({ model, contract() { const value = schema(); value.properties.prompt = { type: "string", minLength: length, maxLength: length }; return value; } });
      assert.equal((await h.official.submitIfSupported(task)).status, "running");
      assert.equal(h.state.uploads, 0); assert.equal(h.state.creates, 1); assert.equal(h.state.sent[0].prompt, task.promptSnapshot);
      assert.equal(core.getJob(task.id).parameters.officialAttempt.body.prompt, task.promptSnapshot); assert.deepEqual(core.getProject(task.projectId), before);
      unicodePromptBodiesPreserved++;
    }

    const drift = makeTask(), directory = structuredClone(video); let driftUploaded = false;
    directory.function_list[0].outputConfig.toolList = [{ type: "web_search", supported: false, default: false }];
    const changedDefault = harness({ model: directory, upload() { driftUploaded = true; }, contract() { const value = schema(); if (driftUploaded) value.properties.web_search = { type: "boolean", default: true }; return value; } });
    await assert.rejects(changedDefault.official.submitIfSupported(drift), error => error.code === "OFFICIAL_REQUEST_CONTRACT_CHANGED");
    assert.equal(changedDefault.state.uploads, 1); assertNotDispatched(drift.id, changedDefault.state);

    const fullQuality = makeTask(), fullBefore = core.getProject(fullQuality.projectId), draftDirectory = structuredClone(video); let draftUploaded = false;
    draftDirectory.agent_schema.params.is_draft = { supported: true, default: true };
    const full = harness({ model: draftDirectory, upload() { draftUploaded = true; }, contract() { const value = schema(); value.properties.is_draft = { type: "boolean", default: draftUploaded }; return value; } });
    await full.official.submitIfSupported(fullQuality); assert.equal(full.state.creates, 1); assert.equal(full.state.sent[0].is_draft, false);
    assert.deepEqual(core.getJob(fullQuality.id).parameters.officialAttempt.body, full.state.sent[0]); assert.deepEqual(core.getProject(fullQuality.projectId), fullBefore);

    const lost = makeTask("video", []), unknown = harness({ lost: true });
    await assert.rejects(unknown.official.submitIfSupported(lost), /synthetic lost receipt/);
    await assert.rejects(unknown.official.submitIfSupported(core.getJob(lost.id)), error => error.code === "OFFICIAL_SUBMISSION_UNKNOWN");
    assert.equal(unknown.state.creates, 1); assert.equal(core.getJob(lost.id).parameters.officialAttempt.state, "sending");

    const composed = makeTask("image", ["composed-one.png", "composed-two.png"], { networkEnabled: true }), composedBefore = core.getProject(composed.projectId);
    const composedDirectory = structuredClone(image); composedDirectory.function_list[0].outputConfig.toolList = [{ type: "web_search", supported: true, default: false }];
    const composedContract = { allOf: [{ properties: fields, required: ["model_variant", "prompt"] },
      { properties: { image: { ...slot(), minItems: 2, maxItems: 2 }, web_search: { type: "boolean", const: true, default: false } } }] };
    const composedHash = JSON.stringify(composedContract), composedHarness = harness({ model: composedDirectory, ids: [29, 12], contract: () => composedContract });
    assert.equal((await composedHarness.official.submitIfSupported(composed)).status, "running");
    assert.equal(composedHarness.state.creates, 1); assert.equal(composedHarness.state.sent[0].web_search, true); assert.equal(composedHarness.state.sent[0].auto_portrait_audit, true);
    assert.deepEqual(composedHarness.state.sent[0].image, [{ material_id: 29 }, { material_id: 12 }]);
    assert.equal(composedHarness.state.sent[0].prompt, composed.promptSnapshot); assert.deepEqual(core.getProject(composed.projectId), composedBefore);
    assert.equal(JSON.stringify(composedContract), composedHash);

    let referencedPropertySubmissions = 0;
    for (const kind of ["image", "video"]) for (const shape of ["reference", "nullable"]) {
      const task = makeTask(kind, kind === "image" ? ["reference-first.png", "reference-last.png"] : ["reference-first.wav", "reference-last.wav"], { networkEnabled: true });
      const before = core.getProject(task.projectId), directory = structuredClone(kind === "image" ? image : video);
      directory.function_list[0].outputConfig.toolList = [{ type: "web_search", supported: true, default: false }];
      directory.function_list[0].outputConfig.auto_portrait_audit = { supported: true, default: false };
      const request = schema(), name = kind === "image" ? "image" : "audio";
      // Synthetic scalar union plus the existing image/video reference cases:
      // retain all branches and prove it does not block unrelated controls.
      request.properties.aspect = { anyOf: [{ const: "16:9" }, { const: "9:16" }, { type: "null" }], default: null };
      // Exact mixed alternatives must not block an unrelated video option or
      // cause a background default to be inserted into either image/video body.
      request.properties.background_color = { anyOf: [{ type: "string", minLength: 2 },
        { type: "object", allOf: [{ properties: { x: { type: "integer" } } }, { additionalProperties: false }] },
        { type: "array", items: { type: "integer" }, maxItems: 3 }, { type: "null" }], default: null };
      request.properties.prompt = { allOf: [{ type: "string", minLength: 1 }, { maxLength: 1000 }] };
      request.properties.web_search = { $ref: "#/$defs/flag" };
      request.properties.auto_portrait_audit = { allOf: [{ $ref: "#/$defs/flag" }] };
      request.properties[name] = shape === "reference" ? { $ref: "#/$defs/materials" }
        : { anyOf: [{ $ref: "#/$defs/materials" }, { type: "null" }], default: null };
      const contract = { $defs: { flag: { type: "boolean", default: false }, materials: { ...slot(), minItems: 2, maxItems: 2 }, request }, $ref: "#/$defs/request" };
      const original = JSON.stringify(contract), h = harness({ model: directory, ids: [39, 14], contract: () => contract });
      assert.equal((await h.official.submitIfSupported(task)).status, "running");
      assert.equal(h.state.creates, 1); assert.equal(h.state.uploads, 2); assert.equal(h.state.docs, 2);
      assert.equal(h.state.sent[0].aspect, "16:9");
      assert.equal(Object.hasOwn(h.state.sent[0], "background_color"), false);
      assert.equal(h.state.sent[0].web_search, true); assert.equal(h.state.sent[0].auto_portrait_audit, true);
      assert.deepEqual(h.state.sent[0][name], [{ material_id: 39 }, { material_id: 14 }]);
      assert.equal(h.state.sent[0].prompt, task.promptSnapshot); assert.deepEqual(core.getProject(task.projectId), before);
      assert.equal(validateOfficialRequest(contract, h.state.sent[0]), null);
      assert.deepEqual(core.getJob(task.id).parameters.officialAttempt.body, h.state.sent[0]);
      assert.equal(JSON.stringify(contract), original); referencedPropertySubmissions++;
    }

    let referencedContractDriftRejections = 0;
    for (const problem of ["default", "actual-id", "mixed-union"]) {
      const task = makeTask("video", ["ref-drift.wav"]), before = core.getProject(task.projectId), directory = structuredClone(video);
      directory.function_list[0].outputConfig.toolList = [{ type: "web_search", supported: false, default: false }];
      let didUpload = false;
      const h = harness({ model: directory, upload() { didUpload = true; }, contract() {
        const request = schema(); request.properties.web_search = { $ref: "#/$defs/flag" }; request.properties.audio = { $ref: "#/$defs/materials" };
        const array = slot(); if (problem === "actual-id" && didUpload) array.items.properties.material_id.enum = [7];
        if (problem === "mixed-union" && didUpload) request.properties.duration = { anyOf: [{ const: 10 }, { type: "array", items: { type: "integer" } }, { type: "null" }] };
        return { $defs: { flag: { type: "boolean", default: problem === "default" && didUpload }, materials: array, request }, $ref: "#/$defs/request" };
      } });
      await assert.rejects(h.official.submitIfSupported(task), error => error.code === "OFFICIAL_REQUEST_CONTRACT_CHANGED");
      assert.equal(h.state.uploads, 1); assertNotDispatched(task.id, h.state);
      assert.deepEqual(core.getProject(task.projectId), before); referencedContractDriftRejections++;
    }

    const rootReference = makeTask("video", []), rootHarness = harness({ contract: () => ({ definitions: { request: schema() }, $ref: "#/definitions/request" }) });
    assert.equal((await rootHarness.official.submitIfSupported(rootReference)).status, "running");
    assert.equal(rootHarness.state.uploads, 0); assert.equal(rootHarness.state.creates, 1); assert.equal(rootHarness.state.sent[0].prompt, rootReference.promptSnapshot);

    const ambiguous = makeTask(), ambiguousHarness = harness({ contract: () => ({ allOf: [schema(),
      { properties: { web_search: { default: false } } }, { properties: { web_search: { default: true } } }] }) });
    core.recordJobExecutionState(ambiguous.id, { executionEngine: "official-mcp" });
    await assert.rejects(ambiguousHarness.official.submitIfSupported(core.getJob(ambiguous.id)), error => error.code === "OFFICIAL_ROUTE_UNAVAILABLE");
    assert.equal(ambiguousHarness.state.available, 0); assert.equal(ambiguousHarness.state.leases, 0); assert.equal(ambiguousHarness.state.uploads, 0); assertNotDispatched(ambiguous.id, ambiguousHarness.state);
    assert.ok(validateOfficialRequest({ properties: { duration: { enum: [4], minimum: 5 } } }, { duration: 4 }));

    const earlyRoutes = [];
    for (const example of [
      { name: "other-project", settings: { platformUrl: "https://blueaivideo.com/avpAgent?projectId=another-project&sessionId=fixture-session" }, reason: "不一致" },
      { name: "other-session", settings: { platformUrl: "https://blueaivideo.com/avpAgent?projectId=fixture-project&sessionId=another-session" }, reason: "不一致" },
      { name: "new-session", settings: { platformUrl: "https://blueaivideo.com/avpAgent?projectId=fixture-project" }, reason: "唯一有效" },
      { name: "history", parameters: { conversationHistorySource: { eventId: "synthetic-history" } }, reason: "历史重新编辑" },
      { name: "unknown-materials", parameters: { reuseUnknownMaterials: true }, reason: "历史重新编辑" },
      { name: "web-reedit", parameters: { reuseFromPlatformTaskId: "chat:fixture-project:fixture-session:123" }, reason: "显式重新编辑" },
      { name: "locked", settings: { platformUrl: "https://blueaivideo.com/avpAgent?projectId=fixture-project&sessionId=another-session" }, parameters: { executionEngine: "official-mcp" }, error: "OFFICIAL_ROUTE_UNAVAILABLE" },
      { name: "image", kind: "image", settings: { platformUrl: "https://blueaivideo.com/avpAgent?projectId=fixture-project&sessionId=another-session" }, error: "OFFICIAL_IMAGE_ROUTE_UNAVAILABLE" },
      { name: "pending-paid", settings: { platformUrl: "https://blueaivideo.com/avpAgent?projectId=fixture-project&sessionId=another-session" }, parameters: { officialAttempt: { state: "sending" } }, error: "OFFICIAL_SUBMISSION_UNKNOWN", pending: true },
      { name: "pending-upload", settings: { platformUrl: "https://blueaivideo.com/avpAgent?projectId=fixture-project&sessionId=another-session" }, parameters: { officialUploadPending: { sha256: "synthetic-pending" } }, error: "OFFICIAL_UPLOAD_UNKNOWN", pending: true },
    ]) {
      let task = makeTask(example.kind ?? "video", [], example.settings ?? {});
      // Legacy-only isolated SQLite inputs. Public frozen-job setters remain
      // unchanged; these are not production histories or unknown receipts.
      if (example.parameters) {
        database.db.prepare("UPDATE jobs SET parameters_json = ? WHERE id = ?").run(JSON.stringify({ ...task.parameters, ...example.parameters }), task.id);
        task = core.getJob(task.id);
      }
      const before = core.getProject(task.projectId), h = harness({ metadataUnavailable: true });
      if (example.error) await assert.rejects(h.official.submitIfSupported(task), error => error.code === example.error);
      else assert.equal(await h.official.submitIfSupported(task), null);
      assert.deepEqual(h.state.calls, example.pending ? [] : [{ name: "get_current_context" }]);
      for (const key of ["docs", "available", "leases", "uploads", "creates"]) assert.equal(h.state[key], 0);
      assert.equal((await h.official.status()).busy, false);
      assert.deepEqual(core.getProject(task.projectId), before);
      const saved = core.getJob(task.id);
      if (example.error) assert.deepEqual(saved, task);
      else {
        assert.ok(saved.parameters.executionRouteReason.includes(example.reason));
        assert.deepEqual(saved.parameters, { ...task.parameters, executionEngine: "web", executionRouteReason: saved.parameters.executionRouteReason });
        assert.equal(saved.parameters.officialAttempt, undefined); assert.equal(saved.parameters.officialUploadPending, undefined);
      }
      assert.equal(saved.promptSnapshot, task.promptSnapshot); assert.deepEqual(saved.references, task.references); assert.equal(saved.platformTaskId, null);
      earlyRoutes.push({ id: task.id, parameters: saved.parameters });
    }
    const createFirstRoutes = [];
    let createFirstRejectedBeforeModel = 0, createFirstCachedDocumentsReused = false;
    const missingAuditSchema = () => { const contract = schema(); delete contract.properties.auto_portrait_audit; return contract; };
    for (const example of [
      { name: "audit-video", offline: false },
      { name: "audit-video-offline", offline: true },
      { name: "audit-locked", offline: true, locked: true, error: "OFFICIAL_ROUTE_UNAVAILABLE" },
      { name: "audit-image", offline: true, kind: "image", error: "OFFICIAL_IMAGE_ROUTE_UNAVAILABLE" },
      { name: "invalid-contract", offline: true, malformed: true },
    ]) {
      let task = makeTask(example.kind ?? "video", [example.malformed ? "fixture.wav" : "fixture.png"]);
      if (example.locked) task = core.recordJobExecutionState(task.id, { executionEngine: "official-mcp" });
      const before = core.getProject(task.projectId), h = harness({ modelMetadataUnavailable: example.offline, contract: () => {
        if (!example.malformed) return missingAuditSchema();
        const contract = schema(); contract.properties.aspect = { $ref: "https://invalid.example/schema.json" }; return contract;
      } });
      if (example.error) await assert.rejects(h.official.submitIfSupported(task), error => error.code === example.error);
      else assert.equal(await h.official.submitIfSupported(task), null);
      assert.deepEqual(h.state.calls, [{ name: "get_current_context" }, { name: "blue_query_api_docs", api: "t2v_session_task_create" }]);
      for (const name of ["available", "leases", "uploads", "creates"]) assert.equal(h.state[name], 0);
      assert.deepEqual(core.getProject(task.projectId), before);
      const saved = core.getJob(task.id);
      if (example.error) assert.deepEqual(saved, task);
      else {
        assert.ok(saved.parameters.executionRouteReason.includes(example.malformed ? "无法安全解析" : "审核"));
        assert.deepEqual(saved.parameters, { ...task.parameters, executionEngine: "web", executionRouteReason: saved.parameters.executionRouteReason });
      }
      assert.equal(saved.promptSnapshot, task.promptSnapshot); assert.deepEqual(saved.references, task.references);
      assert.equal(saved.parameters.officialAttempt, undefined); assert.equal(saved.parameters.officialUploadPending, undefined); assert.equal(saved.platformTaskId, null);
      createFirstRoutes.push({ id: task.id, parameters: saved.parameters });
      createFirstRejectedBeforeModel++;
      if (example.name === "audit-video") {
        const second = makeTask("video", ["second.png"]); h.state.calls.length = 0;
        assert.equal(await h.official.submitIfSupported(second), null);
        assert.deepEqual(h.state.calls, [{ name: "get_current_context" }]); assert.equal(h.state.docs, 1);
        createFirstCachedDocumentsReused = true;
        createFirstRoutes.push({ id: second.id, parameters: core.getJob(second.id).parameters });
      }
    }
    let createFirstModelChecksStillRequired = 0;
    for (const example of ["field-present", "audit-off", "no-images"]) {
      const task = makeTask("video", [example === "no-images" ? "fixture.wav" : "fixture.png"], { autoPortraitAudit: example !== "audit-off" });
      const h = harness({ modelMetadataUnavailable: true, contract: example === "field-present" ? schema : missingAuditSchema });
      await assert.rejects(h.official.submitIfSupported(task), /Synthetic model metadata unavailable/);
      assert.deepEqual(h.state.calls, [{ name: "get_current_context" }, { name: "blue_query_api_docs", api: "t2v_session_task_create" }, { name: "blue_query_api_docs", api: "model_list" }]);
      for (const name of ["available", "leases", "uploads", "creates"]) assert.equal(h.state[name], 0);
      assert.deepEqual(core.getJob(task.id), task); createFirstModelChecksStillRequired++;
    }
    for (const [file, hash] of originals) assert.equal(fileHash(file), hash);
    database.close(); database = new XinyingDatabase(paths.databasePath); core = new XinyingService(database, paths);
    for (const task of earlyRoutes) assert.deepEqual(core.getJob(task.id).parameters, task.parameters);
    for (const task of createFirstRoutes) assert.deepEqual(core.getJob(task.id).parameters, task.parameters);
    for (const id of noAttempt) {
      // This earlier known-local rejection was deliberately and safely resumed
      // above after reopening SQLite; its one accepted receipt must survive too.
      if (id === changed.id) assert.deepEqual(core.getJob(id).parameters.officialAttempt.body, retry.state.sent[0]);
      else assert.equal(core.getJob(id).parameters.officialAttempt, undefined);
    }
    assert.equal(core.getJob(fullQuality.id).parameters.officialAttempt.body.is_draft, false);
    assert.equal(core.getJob(lost.id).parameters.officialAttempt.state, "sending");
    assert.deepEqual(core.getJob(composed.id).parameters.officialAttempt.body, composedHarness.state.sent[0]);
    assert.deepEqual(core.getJob(rootReference.id).parameters.officialAttempt.body, rootHarness.state.sent[0]);
    assert.equal(networkCalls, 0); assert.equal(processStarts, 0); assert.equal(fixtureDispatches, 12); assert.equal(confirmedFixtures, 11);
    process.stdout.write(`${JSON.stringify({ runtime: { electron: process.versions.electron, node: process.versions.node, platform: process.platform, arch: process.arch },
      knownFailuresWithoutPaidCheckpoint: noAttempt.length, preUploadRejections: 31, freshDocsAfterUpload: true, confirmedUploadReusedAfterSqliteReopen: true,
      promptModelPreUploadRejections, unicodePromptBodiesPreserved, materialModelPreUploadRejections,
      ambiguousToolContractsRejectedBeforeUpload: 4,
      originalPromptOrderAuditAndDraftPreserved: true, actualMaterialIdsValidated: true, lostReceiptNotReplayed: true,
      disabledToggleContractRejections: 6, changedDefaultRejectedAfterUpload: true, explicitFalseDraftPersistedAfterReopen: true, originalsUnchanged: true,
      composedRootRequestPreservesNetworkAuditOrder: true, rootReferenceWithoutUploadAccepted: true, ambiguousComposedDefaultsRejectedBeforeUpload: true,
      referencedPropertySubmissions, referencedContractDriftRejections, scalarUnionPropertySubmissions: referencedPropertySubmissions, invalidScalarUnionRejectedBeforeUpload: true,
      exactMixedUnionSubmissions: referencedPropertySubmissions, invalidMixedUnionRejectedBeforeUpload: true, ambiguousUnionIdentitiesRejectedBeforeUpload: true, mixedUnionDriftRejectedAfterUpload: true,
      earlyRoutesBeforeMetadata: earlyRoutes.length, earlyRoutePendingAndLockedGuardsPreserved: true, earlyRouteSnapshotsPreservedAfterReopen: true,
      createFirstRejectedBeforeModel, createFirstModelChecksStillRequired, createFirstCachedDocumentsReused, createFirstSnapshotsPreservedAfterReopen: true,
      fixtureDispatches, confirmedFixtures, livePlatformDispatches: 0, networkCalls, processStarts })}\n`);
  } finally { database?.close(); }
})().catch(error => { process.stderr.write(`${error.stack ?? error}\n`); process.exitCode = 1; });
