const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const childProcess = require("node:child_process");
const net = require("node:net");
const http = require("node:http");
const https = require("node:https");

(async () => {
  assert.equal(process.versions.electron, "43.9.2", "Exact formal release Electron runtime required");
  assert(process.versions.electron, "Execute the selected package's actual Electron in Node mode");
  assert.equal(process.env.ELECTRON_RUN_AS_NODE, "1"); assert.equal(process.env.PATH, "");
  const [archive, temporary, expectedVersion] = process.argv.slice(2);
  assert.equal(process.argv.slice(2).length, 3); assert.equal(expectedVersion, "1.0.15");
  for (const file of [archive, temporary]) assert(path.isAbsolute(file));
  assert.equal(path.basename(archive), "app.asar");
  const realpath = process.platform === "win32" ? fs.realpathSync.native : fs.realpathSync;
  assert.equal(realpath(process.cwd()), realpath(temporary));
  assert(path.basename(realpath(temporary)).startsWith("xinying-video-reference-release-"));
  const calls = { network: 0, subprocesses: 0, workers: 0 };
  const denyNetwork = () => { calls.network++; throw Error("Synthetic release probe forbids network"); };
  global.fetch = denyNetwork;
  for (const name of ["connect", "createConnection"]) net[name] = denyNetwork;
  net.Socket.prototype.connect = denyNetwork;
  for (const module of [http, https]) for (const name of ["request", "get"]) module[name] = denyNetwork;
  for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"])
    childProcess[name] = () => { calls.subprocesses++; throw Error("Synthetic release probe forbids subprocesses"); };
  require("node:worker_threads").Worker = class { constructor() { calls.workers++; throw Error("Synthetic release probe forbids workers"); } };

  const metadata = require(path.join(archive, "package.json"));
  assert.equal(metadata.version, expectedVersion); assert.equal(metadata.name, "xinying-director");
  assert.equal(metadata.main, "dist-electron/main/main.js");
  assert(!Object.keys(metadata).some(key => /preview|synthetic|fixture|validation/i.test(key)));
  const load = name => require(path.join(archive, "dist-electron", name));
  const { XinyingDatabase } = load("core/database.js");
  const { AiStore } = load("main/ai/store.js");
  const { AiWorkspaceService } = load("main/ai/workspace.js");
  const { AiFullAccessController } = load("main/ai/full-access.js");
  const { AiGenerationPlanService } = load("main/ai/generation-plan.js");
  const { projectGenerationTarget } = load("main/ai/generation-target.js");
  const { hasAiFullAccess } = load("shared/ai-access.js");
  for (const fn of [XinyingDatabase, AiStore, AiWorkspaceService, AiFullAccessController, AiGenerationPlanService]) assert.equal(typeof fn, "function");
  // generationSource resolves Windows short names and linked temp parents.
  // Canonicalize the existing parent before creating this exact owned root.
  const root = path.join(realpath(temporary), "synthetic-files"); fs.mkdirSync(root);
  const video = path.join(root, "synthetic-reference.mp4"); fs.writeFileSync(video, "inert synthetic bytes; not decoded or uploaded");
  const databaseFile = path.join(temporary, "synthetic-video-reference.sqlite3"); assert(!fs.existsSync(databaseFile));
  const database = new XinyingDatabase(databaseFile);
  const checks = [], queued = [], states = new Map();
  let workspace;
  try {
    const store = new AiStore(database, { available: () => false, encrypt: value => value, decrypt: value => value });
    workspace = new AiWorkspaceService(store, database);
    const project = { id: "11111111-1111-4111-8111-111111111111", name: "Synthetic release reference",
      platformWorkspaceId: "synthetic-team", platformProjectId: "synthetic-catalog",
      platformUrl: "https://blueaivideo.com/agentlab?projectId=synthetic-project&sessionId=synthetic-session" };
    const target = projectGenerationTarget(project);
    const analysis = { root, mode: "full-access", cloudAnalysis: true, automaticAnalysis: true, platformUpload: false };
    const create = (grant = analysis) => {
      const id = store.create(project.id).conversation.id;
      store.update(id, { generationTarget: target, targetRevision: 0, draft: "Synthetic unsent draft" });
      if (grant) workspace.grant(id, grant);
      return id;
    };
    // This deliberately inert boundary records intentions only. It cannot
    // create jobs, upload, register a portrait, decode, or submit generation.
    const core = { paths: { dataDir: temporary }, getProject: id => { assert.equal(id, project.id); return project; },
      currentGenerationProject: () => project,
      prepareMedia: async (files, copies, commit, check) => {
        assert([0, 2].includes(copies));
        for (const file of files) assert.equal(path.dirname(file), root);
        check?.(); const result = commit(); check?.(); return result;
      },
      videoAuthorizations: { isEnabled: true,
        state: (_projectId, file) => states.get(file) ?? { status: "idle", jobId: null },
        start: (projectId, file, guard) => {
          guard(); assert.equal(projectId, project.id);
          if (!states.has(file)) { const state = { status: "authorizing", jobId: "synthetic-intent-only" }; states.set(file, state); queued.push({ file, guard }); }
          return states.get(file);
        },
        failed: (_projectId, _file, error) => { throw error; },
      } };
    const plans = new AiGenerationPlanService(store, workspace, core);
    const controller = (approve, modes) => new AiFullAccessController(store, workspace, () => false, () => undefined,
      async (_signal, mode) => { modes.push(mode); return approve; }, root);

    const fresh = create(null), freshModes = [];
    assert.equal(store.getConversation(fresh).workspace, null);
    const freshController = controller(true, freshModes);
    assert.equal(store.getConversation(fresh).workspace, null);
    const granted = await freshController.set(fresh, true);
    assert.equal(granted.platformUpload, true); assert(hasAiFullAccess(granted)); assert.deepEqual(freshModes, ["full-access"]);
    await freshController.set(fresh, true); assert.deepEqual(freshModes, ["full-access"]);
    await freshController.set(fresh, false); assert.equal(store.getConversation(fresh).workspace, null);
    checks.push("new-full-access-needs-explicit-consent-and-revokes");

    const old = create(), oldBefore = store.getConversation(old), cancelledModes = [];
    assert.equal(hasAiFullAccess(oldBefore.workspace), true); assert.equal(oldBefore.workspace.platformUpload, false);
    const cancel = controller(false, cancelledModes);
    assert.equal(store.getConversation(old).workspace.platformUpload, false);
    await cancel.set(old, true);
    assert.deepEqual(store.getConversation(old), oldBefore); assert.deepEqual(cancelledModes, ["reference-upload"]);
    const upgradeModes = []; await controller(true, upgradeModes).set(old, true);
    assert.deepEqual(upgradeModes, ["reference-upload"]); assert.equal(store.getConversation(old).workspace.platformUpload, true);
    assert.equal(store.getConversation(old).draft, oldBefore.draft); assert.equal(queued.length, 0);
    checks.push("old-analysis-grant-is-not-silently-upgraded-and-cancel-is-lossless");

    const active = create();
    const waiting = await plans.videoReferences(active, [video], true);
    assert.equal(waiting[video].status, "idle"); assert.equal(queued.length, 0);
    await controller(true, []).set(active, true);
    const resumed = await plans.resumeVideoReferencesAfterUploadGrant(active, () => undefined);
    assert.deepEqual(Object.keys(resumed), [video]); assert.equal(resumed[video].status, "authorizing");
    assert.equal(queued.length, 1); queued[0].guard(); assert.equal(store.generationPlan(active), null);
    await plans.resumeVideoReferencesAfterUploadGrant(active, () => undefined); assert.equal(queued.length, 1);
    checks.push("explicit-upgrade-resumes-only-the-current-reference-without-generation");

    const empty = create(), source = workspace.generationSource(empty, video);
    store.saveGenerationPlan({ conversationId: empty, revision: 1, target, targetRevision: 0,
      sources: [source], manifest: { prompt: "Synthetic saved reference", materials: [{ kind: "file", path: video }] } }, 0);
    await plans.videoReferences(empty, [], true);
    await controller(true, []).set(empty, true);
    assert.deepEqual(await plans.resumeVideoReferencesAfterUploadGrant(empty, () => undefined), {});
    assert.equal(store.generationPlan(empty).sources.length, 1); assert.equal(queued.length, 1);
    checks.push("latest-empty-selection-never-revives-an-old-saved-reference");

    const attachment = create();
    store.update(attachment, { draftAttachments: [{ id: "synthetic-analysis-only", name: "analysis.mp4", path: video,
      kind: "video", size: fs.statSync(video).size, sourceVersion: workspace.generationSource(attachment, video).stamp }] });
    await controller(true, []).set(attachment, true);
    assert.deepEqual(await plans.resumeVideoReferencesAfterUploadGrant(attachment, () => undefined), {});
    assert.equal(queued.length, 1); assert.equal(store.getConversation(attachment).draftAttachments.length, 1);
    checks.push("ordinary-analysis-attachments-never-become-generation-references");

    await freshController.set(active, false); assert.throws(() => queued[0].guard());
    assert.equal(database.db.prepare("SELECT count(*) AS count FROM jobs").get().count, 0);
    assert.equal(database.db.pragma("quick_check", { simple: true }), "ok");
    checks.push("revocation-invalidates-the-live-reference-intent");
  } finally { await workspace?.drainPending(); database.close(); }
  const reopened = new XinyingDatabase(databaseFile);
  try { assert.equal(reopened.db.pragma("quick_check", { simple: true }), "ok"); assert.equal(reopened.db.prepare("SELECT count(*) AS count FROM jobs").get().count, 0); }
  finally { reopened.close(); }
  assert.deepEqual(calls, { network: 0, subprocesses: 0, workers: 0 });
  assert(!Object.keys(require.cache).some(file => /[/\\]dist-electron[/\\]main[/\\](?:main|ipc-handlers)\.js$/.test(file)));
  assert(!Object.keys(require.cache).some(file => /[/\\]dist-electron[/\\]core[/\\]service\.js$/.test(file)));
  console.log(JSON.stringify({ ok: true, kind: "video-reference-release-packaged-module-acceptance", packagedVersion: metadata.version,
    electronVersion: process.versions.electron, nativePlatform: process.platform, nativeArch: process.arch, actualPackagedAsarModules: true, syntheticSQLite: true, sqliteOpenedAndReopened: true,
    checks, syntheticReviewIntentCount: queued.length, realOfficialReviewTested: false, actualOfficialReviewApproved: false,
    originalProductionMainStarted: false, productionProfileAccessed: false,
    networkRequests: calls.network, subprocesses: calls.subprocesses, workers: calls.workers,
    uploads: 0, realGenerations: 0, portraitRegistrations: 0, deletedUserFiles: 0 }));
})().catch(error => { console.error(error.stack); process.exitCode = 1; });
