const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const childProcess = require("node:child_process");
const net = require("node:net");
const http = require("node:http");
const https = require("node:https");

(async () => {
  assert.equal(process.versions.electron, "43.9.2", "Exact formal release Electron runtime required");
  assert(process.versions.electron, "Execute the selected package's actual Electron in Node mode");
  assert.equal(process.env.ELECTRON_RUN_AS_NODE, "1"); assert.equal(process.env.PATH, "");
  for (const name of ["OPENAI_API_KEY", "XINYING_DATA_DIR", "NODE_OPTIONS"]) assert.equal(process.env[name], undefined, "No inherited secret or profile override");
  const [archive, fixtureRoot, temporary, expectedVersion] = process.argv.slice(2);
  assert.equal(process.argv.slice(2).length, 4); assert.equal(expectedVersion, "1.0.15");
  for (const file of [archive, fixtureRoot, temporary]) assert(path.isAbsolute(file));
  // Windows Electron may restore USERPROFILE itself even when its parent
  // forwarded no such value. Remove native bootstrap profile hints BEFORE
  // requiring any production module; never inspect or use those locations.
  for (const name of ["APPDATA", "LOCALAPPDATA", "USERPROFILE", "HOME"]) delete process.env[name];
  assert.equal(path.basename(archive), "app.asar"); assert.equal(path.basename(fixtureRoot), "fixtures");
  const realpath = process.platform === "win32" ? fs.realpathSync.native : fs.realpathSync;
  assert.equal(realpath(process.cwd()), realpath(temporary));
  assert(path.basename(realpath(temporary)).startsWith("xinying-model-compatibility-release-"));
  const calls = { network: 0, subprocesses: 0, workers: 0 };
  const denyNetwork = () => { calls.network++; throw Error("Model release probe forbids network"); };
  global.fetch = denyNetwork;
  for (const name of ["connect", "createConnection"]) net[name] = denyNetwork;
  net.Socket.prototype.connect = denyNetwork;
  for (const module of [http, https]) for (const name of ["request", "get"]) module[name] = denyNetwork;
  for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"])
    childProcess[name] = () => { calls.subprocesses++; throw Error("Model release probe forbids subprocesses"); };
  require("node:worker_threads").Worker = class { constructor() { calls.workers++; throw Error("Model release probe forbids workers"); } };

  const metadata = require(path.join(archive, "package.json"));
  assert.equal(metadata.version, expectedVersion); assert.equal(metadata.name, "xinying-director"); assert.equal(metadata.main, "dist-electron/main/main.js");
  assert(!Object.keys(metadata).some(key => /preview|synthetic|fixture|validation/i.test(key)));
  const fixtureHashes = {
    "official-generation-models-20261218.json": "e009b98dcb270fba1c3117e23848e9939fbbc83b2741bcbb4144dce4c34dca44",
    "official-generation-create-20261218.json": "bf57c10724c34d8e17a6c2239454dcb7703a21545b3e5024fa918a426ec3ce8b",
    "official-model-live-matrix-20261218.json": "b572f519f181d24b8b815aa49fe777aa6cf903a301a63ec7343f211cc9dd916c",
    "official-material-detail-capabilities-v1-20261218.json": "572f8bc89951541046ac23246dfa8fc00cbaa030d64cc4e622f209a2c45df6ff",
    "official-omnihuman-normalized-image-readback-20261218.json": "3a0e5d821a2f128d89d374dab792d40a792991545ba314d17c3fb90e0bf2e896",
  };
  const read = name => {
    assert(Object.hasOwn(fixtureHashes, name)); const file = path.join(fixtureRoot, name), info = fs.lstatSync(file);
    assert(info.isFile() && !info.isSymbolicLink()); const bytes = fs.readFileSync(file);
    assert.equal(createHash("sha256").update(bytes).digest("hex"), fixtureHashes[name]); return JSON.parse(bytes);
  };
  const load = name => require(path.join(archive, "dist-electron", name));
  const { inspectGenerationModelCatalog } = load("main/official-mcp/generation-model-adapter.js");
  const { officialCreatePlanningContract } = load("main/official-mcp/documented-history.js");
  const { planOfficialJob } = load("main/official-mcp/plan.js");
  const { preflightOfficialRequest, validateOfficialRequest } = load("main/official-mcp/request-contract.js");
  const { officialEffectiveParameters } = load("main/official-mcp/model-declaration.js");
  const { parseOfficialTaskResult } = load("main/official-mcp/results.js");
  const { replaceDynamicModelProfiles } = load("shared/model-profiles.js");
  const { modelGenerationControlDefaults } = load("shared/generation-options.js");
  const { quickPlanInput } = load("shared/ai-quick-generation.js");
  const { parseOfficialPortraitRecord } = load("main/official-mcp/portrait-library.js");
  const { officialPortraitAssetValue, officialOrderedMaterialReadbackFailure } = load("main/official-mcp/portrait-generation.js");
  const { fromVerifiedOfficialCloudMaterialDetail, assertNativeMaterialConstraints } = load("main/official-mcp/native-material-constraints.js");
  const full = read("official-generation-models-20261218.json"), document = read("official-generation-create-20261218.json");
  const matrix = read("official-model-live-matrix-20261218.json"), detail = read("official-material-detail-capabilities-v1-20261218.json");
  const omni = read("official-omnihuman-normalized-image-readback-20261218.json");
  const before = JSON.stringify({ full, document, matrix, detail, omni });
  const models = Object.values(full.data.model_config_list).flat(), entries = inspectGenerationModelCatalog(models, document);
  const context = { context_ref: "offline-package-only", project_id: "probe-project", avp_session_id: "probe-session", mode: "capability" };
  const checks = [];
  assert.equal(models.length, 49); assert.equal(entries.length, 49); assert.equal(new Set(models.map(model => model.model_variant)).size, 49);
  for (const entry of entries) { assert.equal(entry.status, "compatible", `${entry.name}: ${entry.reason}`); assert.equal(entry.verifiedGeneration, false); }
  replaceDynamicModelProfiles("a".repeat(64), entries.map(entry => entry.profile), { projectId: context.project_id, sessionId: context.avp_session_id });
  checks.push("49 exact current model declarations use actual packaged compatibility projection");
  const portraitRecord = parseOfficialPortraitRecord({ portrait_id: "portrait-synthetic-public", display_name: "Synthetic public asset",
    thumbnail_url: omni.verified_public_asset.thumbnail_url, source_asset_id: omni.verified_public_asset.source_asset_id,
    owner_type: "public", asset_type: "Image", material_type: "image", application_scope: "", liveness_status: "active", source: "virtual" });
  const planned = [];
  const properties = officialCreatePlanningContract(document).properties;
  const legalOption = (spec, fallback) => Array.isArray(spec?.options) ? spec.options.includes(spec.default) ? spec.default : spec.options[0] : fallback;
  for (const model of models) {
    const entry = entries.find(entry => entry.name === model.model_name), profile = entry.profile, slots = model.agent_schema.input_slots;
    const mode = profile.outputKind === "image" ? "image-generation" : profile.modes.includes("reference-to-video") ? "reference-to-video"
      : profile.modes.includes("image-to-video") ? "image-to-video" : profile.modes[0];
    const effective = officialEffectiveParameters(model, ["image-to-video", "first-last-frame"].includes(mode));
    const references = [], materialOrder = [], platformPortraits = [];
    const required = slots.filter(slot => slot.slot !== "prompt" && slot.slot !== "document" && (slot.required || slot.min_count > 0));
    const chosen = required.length ? required : slots.filter(slot => slot.max_count > 0 && (mode === "image-to-video" ? slot.slot === "firstFrame" : slot.slot === "image")).slice(0, 1);
    for (const slot of chosen) {
      if (model.model_variant === "omnihuman-2.0:img2video" && slot.slot === "image") {
        platformPortraits.push({ id: "synthetic-selected", officialPortraitId: portraitRecord.id, displayName: "Synthetic", platformAssetId: portraitRecord.assetId,
          previewUrl: portraitRecord.previewUrl, workspaceId: "synthetic", mediaKind: "image", available: true });
        materialOrder.push("portrait:synthetic-selected"); continue;
      }
      const kind = ["firstFrame", "tailFrame"].includes(slot.slot) ? "image" : slot.slot;
      const format = model.function_list[0].inputConfig[slot.slot + "Validation"].formats[0], id = `synthetic-${slot.slot}`;
      references.push({ id, projectId: "synthetic", name: `${id}.${format}`, filePath: path.join(temporary, `never-created-${id}.${format}`),
        mimeType: `${kind}/${format}`, fileSize: 1024, sha256: `synthetic-only-${id}`, position: references.length,
        role: slot.slot === "firstFrame" ? "first-frame" : slot.slot === "tailFrame" ? "last-frame" : "scene" });
      materialOrder.push(`reference:${id}`);
    }
    const p = { ...modelGenerationControlDefaults(model.model_name), modelName: model.model_name, mode,
      platformUrl: "https://blueaivideo.com/avpAgent?projectId=probe-project&sessionId=probe-session", materialOrder, platformPortraits,
      aspectRatio: legalOption(effective.aspect, "16:9"), resolution: legalOption(effective.resolution, "720p"),
      duration: legalOption(effective.duration, 5), videoFormat: profile.videoFormats[0], imageBackground: "default", imageOutputFormat: "default", inspiration: {} };
    const job = { id: "synthetic-plan", kind: "generation", references, parameters: p, promptSnapshot: "Offline synthetic compatibility probe; no files or real generation." };
    const plan = planOfficialJob(job, context, [model], properties);
    assert.equal(plan.supported, true, `${model.model_variant}: ${plan.reason}`);
    const materials = plan.materials.map(item => item.value?.portrait_id ? { ...item, value: officialPortraitAssetValue(portraitRecord, "image") } : item);
    assert.equal(preflightOfficialRequest(document.request_schema, plan.body, materials), null, model.model_variant);
    const body = { ...plan.body };
    materials.forEach((item, index) => (body[item.slot] ??= []).push(item.value ?? { material_id: 9000 + index }));
    assert.equal(validateOfficialRequest(document.request_schema, body), null, model.model_variant); planned.push(model.model_variant);
  }
  assert.equal(planned.length, 49); assert.deepEqual([...planned].sort(), models.map(model => model.model_variant).sort());
  checks.push("49 actual packaged planners pass the full untouched CREATE schema with synthetic inputs");
  assert.equal(matrix.length, 49); assert.deepEqual(matrix.map(row => row.model).sort(), [...planned].sort());
  let readyArtifacts = 0;
  for (const row of matrix) {
    const task = row.detail.data[0], job = { parameters: { mode: row.mode, modelName: row.model } }, receipt = { taskId: task.task_id, projectId: "audit-project" };
    const parsed = parseOfficialTaskResult(job, receipt, row.detail, { status: "running", message: "Offline fixture" });
    assert.equal(parsed.outcome.status, "completed"); assert.equal(parsed.outputs.length, task.artifacts.length); readyArtifacts += parsed.outputs.length;
    assert.throws(() => parseOfficialTaskResult(job, { ...receipt, taskId: receipt.taskId + 1 }, row.detail, { status: "running" }));
  }
  assert.equal(readyArtifacts, 56);
  checks.push("49 observed normalized result shapes yield 56 ready originals without downloading");
  const unknown = structuredClone(models.find(model => model.model_variant === "happywan-prime:reference2video"));
  unknown.agent_schema.params.unknown_required_audit = { type: "bool", supported: true, required: true };
  assert.equal(inspectGenerationModelCatalog([unknown], document)[0].status, "needs-adaptation");
  checks.push("unknown required audit declarations remain rejected");
  const happy = models.find(model => model.model_variant === "happywan-prime:reference2video"), cloud = { slot: "image", value: { material_id: 77 } };
  const verified = fromVerifiedOfficialCloudMaterialDetail(detail, { code: 0, data: { material_id: 77, material_type: "ai_image", is_ai_generated: true, width: 1024, height: 1024, format: "PNG_PIPE" } }, 77, "image");
  const deferred = await assertNativeMaterialConstraints([cloud], happy, () => {}, undefined, new Map([[cloud, verified]]));
  assert.deepEqual(deferred.deferredCloudChecks, [{ materialId: 77, slot: "image", fields: ["fileSize"] }]); assert(!Object.hasOwn(verified, "fileSize"));
  await assert.rejects(assertNativeMaterialConstraints([cloud], happy, () => {}, undefined, new Map([[cloud, { ...verified }]])), /文件大小/);
  checks.push("cloud specification deferral requires private exact-identity provenance, never fabricated bytes");
  const asset = officialPortraitAssetValue(portraitRecord, "image"), omniBody = { model_variant: "omnihuman-2.0:img2video", image: [asset] };
  assert.equal(officialOrderedMaterialReadbackFailure(omniBody, omni.create_response, "create"), null);
  assert.equal(officialOrderedMaterialReadbackFailure({ ...omniBody, image: [{ ...asset }] }, omni.create_response, "create"), "missing");
  checks.push("Omni normalized URL readback requires the immutable verified asset content mapping");
  const minimax = entries.find(entry => entry.name === "MiniMax H3 全能参考").profile, defaults = modelGenerationControlDefaults(minimax.name);
  const quick = quickPlanInput("Offline native video reference", { mode: "video", modelName: minimax.name, aspectRatio: minimax.aspectRatios[0], resolution: minimax.resolutions[0],
    count: 1, duration: minimax.minDuration, audioEnabled: defaults.audioEnabled, networkEnabled: false, draftMode: false, videoFormat: "mp4" },
    [{ id: "synthetic-video", kind: "video", name: "synthetic.mp4", path: path.join(temporary, "never-created.mp4"), size: 1024 }]);
  assert.equal(quick.settings.promptOptimizer, true); assert(!Object.hasOwn(quick.materials[0], "containsPerson"));
  checks.push("quick native references preserve target hidden defaults without claiming no-person");
  replaceDynamicModelProfiles(null, []); assert.equal(JSON.stringify({ full, document, matrix, detail, omni }), before);
  assert.deepEqual(calls, { network: 0, subprocesses: 0, workers: 0 });
  assert(!Object.keys(require.cache).some(file => /[/\\]dist-electron[/\\](?:main[/\\](?:main|ipc-handlers|official-mcp[/\\](?:service|oauth|credential-store))|core[/\\]service)\.js$/.test(file)));
  assert.equal(fs.readdirSync(temporary).length, 0, "The model probe must not create files or profiles");
  console.log(JSON.stringify({ ok: true, kind: "model-compatibility-release-packaged-module-acceptance", packagedVersion: metadata.version,
    electronVersion: process.versions.electron, nativePlatform: process.platform, nativeArch: process.arch, actualPackagedAsarModules: true, checks, declaredModelCount: models.length, plannedModelCount: planned.length,
    observedResultModelCount: matrix.length, readyArtifactCount: readyArtifacts, immutableFixtures: true, syntheticPlans: true,
    realOnlineGenerationTested: false, originalProductionMainStarted: false, productionProfileAccessed: false,
    networkRequests: calls.network, subprocesses: calls.subprocesses, workers: calls.workers, uploads: 0, realGenerations: 0,
    portraitRegistrations: 0, deletedUserFiles: 0 }));
})().catch(error => { console.error(error.stack); process.exitCode = 1; });
