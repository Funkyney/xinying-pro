const assert = require("node:assert/strict"), fs = require("node:fs"), os = require("node:os"), path = require("node:path"), Module = require("node:module");
const { createHash } = require("node:crypto"), [repo, temporary] = process.argv.slice(2);
assert.equal(path.dirname(temporary), fs.realpathSync(os.tmpdir())); assert.match(path.basename(temporary), /^xinying-material-roles-runtime-/);
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (Module._resolveFilename(request, parent, isMain) === path.join(repo, "dist-electron/main/main.js")) throw Error("Production main is forbidden");
  return originalLoad.call(this, request, parent, isMain);
};
let networkCalls = 0, processStarts = 0, approvals = 0, fixtureReceipts = 0;
const noNetwork = () => { networkCalls++; throw Error("No real network in this fixture"); };
globalThis.fetch = noNetwork;
for (const name of ["node:http", "node:https"]) { const api = require(name); api.request = api.get = noNetwork; }
const net = require("node:net"); net.connect = net.createConnection = noNetwork;
const processes = require("node:child_process");
for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) processes[name] = () => { processStarts++; throw Error("No subprocesses in this fixture"); };
const load = name => require(path.join(repo, "dist-electron", name));
const { createAppPaths } = load("core/paths.js"), { XinyingDatabase } = load("core/database.js"), { XinyingService } = load("core/service.js");
const { AiStore } = load("main/ai/store.js"), { AiWorkspaceService } = load("main/ai/workspace.js"), { AiGenerationPlanService } = load("main/ai/generation-plan.js");
const { AiGenerationSubmissionService } = load("main/ai/generation-submission.js"), { AiSkillManager } = load("main/ai/skills.js"), { AiToolServer } = load("main/ai/tool-server.js");
const paths = createAppPaths(path.join(temporary, "data")), content = path.join(temporary, "content"); fs.mkdirSync(content);
const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex"), originals = {};
function source(name) { const file = path.join(content, name); fs.writeFileSync(file, `synthetic role fixture, not decoded media: ${name}`); originals[file] = hash(file); return file; }
const codec = { available: () => false, encrypt() { throw Error("No keys"); }, decrypt() { throw Error("No keys"); } };
let database, core, runs, server;
(async () => {
  try {
    database = new XinyingDatabase(paths.databasePath); core = new XinyingService(database, paths);
    const image = source("scene.png"), video = source("motion.mp4"), audio = source("voice.wav");
    const project = core.createProject({ name: "素材用途往返验证", prompt: "原工作台草稿，不因保存方案而改变。", modelName: "Seedance 2.5 全能参考(海外版)",
      mode: "reference-to-video", aspectRatio: "9:16", duration: 8, resolution: "1080p", audioEnabled: false, videoFormat: "mov", networkEnabled: false,
      autoPortraitAudit: true, promptOptimizer: false, smartBalance: false, platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=session" });
    const references = core.addReferences(project.id, [image, video, audio]);
    for (const reference of references) core.updateReferenceRole(reference.id, "character");
    const previous = { project: core.getProject(project.id), references: core.listReferences(project.id) };
    const store = new AiStore(database, codec), id = store.create(project.id).conversation.id, workspace = new AiWorkspaceService(store, database);
    workspace.grant(id, { root: content, mode: "read-only", cloudAnalysis: true, platformUpload: false });
    const plans = new AiGenerationPlanService(store, workspace, core), materials = [
      { kind: "file", path: video, containsPerson: false, personCheck: { verdict: "no-person", summary: "synthetic trusted fixture", inspectedFrames: 8, inspectionComplete: true } },
      { kind: "file", path: image }, { kind: "file", path: audio },
    ];
    const proposal = { prompt: "  @视频1 动作参考，@图1 场景，@音频1 节奏。\r\n保留全部原文。  ", count: 2, materials };
    const ordered = () => core.listReferences(project.id).map(reference => ({ id: reference.id, name: reference.name, role: reference.role }));
    server = new AiToolServer(workspace, new AiSkillManager(path.join(temporary, "private-skills")), () => ({ conversationId: id, turnToken: "native-role-fixture" }), plans);
    const tool = async (name, input = {}) => {
      const response = await server.handle(new Request("http://127.0.0.1/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: input } }) }));
      const result = (await response.json()).result; assert.notEqual(result.isError, true, JSON.stringify(result)); return JSON.parse(result.content[0].text);
    };
    assert.equal((await tool("get_generation_context")).planRevision, 0);
    const saved = await tool("save_generation_plan", { ...proposal, expectedRevision: 0 }); assert.equal(saved.authorizationCount, 0);
    assert.deepEqual(core.getProject(project.id), previous.project); assert.deepEqual(core.listReferences(project.id), previous.references); assert.equal(core.listJobs().length, 0);
    const plan = store.generationPlan(id); assert.deepEqual(plan.manifest.materials, materials.map(material => ({ ...material, authorizeAsPortrait: false })));
    assert.deepEqual(plan.materialLabels, ["@视频1", "@图1", "@音频1"]);
    const applied = plans.apply(id, plan.revision, true);
    assert.deepEqual(ordered().map(reference => reference.role), ["other", "other", "other"]);
    assert.deepEqual(ordered().map(reference => reference.name), ["motion.mp4", "scene.png", "voice.wav"]); assert.equal(core.previewSubmission(project.id).ready, true);
    const backup = store.generationWorkbenchBackup(id, applied.backupId); assert.deepEqual(backup.value.references, previous.references);
    const preview = plans.workbench.preview(id, applied.backupId); assert.deepEqual(preview.issues, []);
    const restored = plans.workbench.restore(id, applied.backupId, preview.token, true);
    assert.deepEqual(core.listReferences(project.id).map(reference => reference.role), previous.references.map(reference => reference.role));
    assert.equal(restored.project.prompt, previous.project.prompt); assert.equal(core.listJobs().length, 0);
    const resaved = plans.save(id, proposal, restored.plan.revision, true);
    let observedBatch;
    runs = new AiGenerationSubmissionService(store, workspace, plans, core, { ensureAppReady: async () => ({ ready: true }), timeoutMs: 2_000,
      sleep: async () => {
        const jobs = core.listJobsByKind("generation"); assert.equal(jobs.length, 2); observedBatch = jobs;
        for (const job of jobs) {
          assert.deepEqual(job.references.map(reference => reference.role), ["other", "other", "other"]);
          assert.deepEqual(job.references.map(reference => reference.name), ["motion.mp4", "scene.png", "voice.wav"]);
          assert.equal(job.promptSnapshot, proposal.prompt); assert.equal(job.parameters.modelName, project.modelName); assert.equal(job.parameters.autoPortraitAudit, true);
          fixtureReceipts++; const taskId = 100 + fixtureReceipts;
          core.recordJobExecutionState(job.id, { executionEngine: "official-mcp", officialReceipt: { taskId, eventId: 200 + fixtureReceipts, projectId: "remote", sessionId: "session" } });
          core.updateJob(job.id, { status: "running", platformTaskId: `official:${taskId}` });
        }
      } });
    runs.setConfirmation(async () => { approvals++; return true; }); // Synthetic app-owned gate, not a real user/fee approval.
    await assert.rejects(runs.request(id, resaved.revision), /尚未允许向心影上传/); assert.equal(approvals, 0);
    workspace.grant(id, { root: content, mode: "read-only", cloudAnalysis: true, platformUpload: true });
    const accepted = await runs.request(id, resaved.revision), completed = await runs.wait(accepted.id);
    assert.equal(completed.status, "submitted"); assert.equal(completed.successBoundary, "heart-generating");
    assert.equal((await runs.request(id, resaved.revision)).id, accepted.id); assert.equal(approvals, 1); assert.equal(fixtureReceipts, 2);
    assert.ok(observedBatch); assert.equal(core.listJobsByKind("portrait-review").length, 0);
    core.updateReferenceRole(references[0].id, "product");
    for (const job of observedBatch) assert.deepEqual(core.getJob(job.id).references.map(reference => reference.role), ["other", "other", "other"]);

    const personFile = source("person.mp4"), personProject = core.createProject({ name: "真实人物门禁保持", prompt: "人物动作", autoPortraitAudit: true });
    const positive = { version: 1, projectId: personProject.id, prompt: personProject.prompt, count: 1, replaceMaterials: true, materials: [{ kind: "file", path: personFile, containsPerson: true }] };
    const gated = core.prepareDirectorRun(positive); assert.equal(gated.authorizationReferenceIds.length, 1); assert.equal(gated.materials[0].role, "character"); assert.equal(gated.preview.ready, false);
    assert.throws(() => core.prepareDirectorRun({ ...positive, materials: [{ kind: "file", path: personFile, containsPerson: false }] }), /不能降级/);
    const jobs = core.listJobs(), state = store.get(id), grant = store.getConversation(id).workspace;
    for (const [file, originalHash] of Object.entries(originals)) assert.equal(hash(file), originalHash);
    server.close(); server = undefined; await runs.shutdown(); runs = undefined;
    database.close(); database = new XinyingDatabase(paths.databasePath); core = new XinyingService(database, paths);
    assert.deepEqual(new AiStore(database, codec).get(id), state); assert.deepEqual(core.listJobs(), jobs);
    assert.deepEqual(new AiStore(database, codec).getConversation(id).workspace, grant);
    assert.equal(database.db.pragma("integrity_check", { simple: true }), "ok"); assert.equal(networkCalls, 0); assert.equal(processStarts, 0);
    process.stdout.write(`${JSON.stringify({ runtime: { electron: process.versions.electron, node: process.versions.node, platform: process.platform, arch: process.arch },
      controlledMcpSaveVerified: true, planWorkbenchAndJobRolesConsistent: true, sourceMetadataAndOrderPreserved: true, oldRolesRestoredFromBackup: true,
      separateUploadPermissionVerified: true, positivePersonGatePreserved: true, immutableBatchVerified: true, sameRevisionNotResubmitted: true,
      sqliteReopened: true, originalsUnchanged: true, approvals, fixtureReceipts, generationJobs: jobs.length, portraitReviewJobs: 0, networkCalls, processStarts,
      mediaDecoded: false, realModelCalls: 0, livePlatformDispatches: 0 })}\n`);
  } finally { server?.close(); await runs?.shutdown(); database?.close(); }
})().catch(error => { process.stderr.write(`${error.stack}\n`); process.exitCode = 1; });
