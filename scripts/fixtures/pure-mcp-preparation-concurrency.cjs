const fs = require("node:fs"), path = require("node:path"), assert = require("node:assert/strict");
const [repo, temporary, phase, selected] = process.argv.slice(2);
assert.ok(path.isAbsolute(repo) && path.isAbsolute(temporary));
assert.match(path.basename(temporary), /^xinying-preparation-processes-/);
// Only the compiled local database/service are loaded. No Electron main,
// browser, credential store, official transport or upload runtime is started.
globalThis.fetch = () => { throw Error("No remote network in preparation concurrency fixture"); };
const { XinyingDatabase } = require(path.join(repo, "dist-electron/core/database.js"));
const { XinyingService } = require(path.join(repo, "dist-electron/core/service.js"));
const { createAppPaths } = require(path.join(repo, "dist-electron/core/paths.js"));
const paths = createAppPaths(path.join(temporary, "data")), database = new XinyingDatabase(paths.databasePath);
const core = new XinyingService(database, paths), file = path.join(temporary, "original.png");
const project = name => core.createProject({ name, prompt: "@图1", mode: "reference-to-video", platformProjectId: "catalog",
  platformWorkspaceId: "team", platformUrl: "https://blueaivideo.com/agentlab?projectId=fixture&sessionId=session" });
const reply = value => process.send(value);
if (phase === "setup") {
  fs.writeFileSync(file, Buffer.alloc(128 * 1024, 73));
  const prepare = project("素材准备"), authorize = project("参考授权"), review = project("直接审核");
  core.addReferences(authorize.id, [file]);
  const portrait = core.addPortraits([file], true)[0];
  database.close(); reply({ event: "result", prepare: prepare.id, authorize: authorize.id, review: review.id, portrait: portrait.id }); process.disconnect();
} else if (phase === "inspect") {
  const jobs = core.listJobs(), references = core.listProjects().flatMap(value => core.listReferences(value.id));
  database.close(); reply({ event: "result", jobs: jobs.map(job => ({ id: job.id, projectId: job.projectId, kind: job.kind })),
    references: references.map(value => ({ id: value.id, projectId: value.projectId })),
    snapshots: fs.readdirSync(paths.jobSnapshotsDir), originalIntact: fs.readFileSync(file).equals(Buffer.alloc(128 * 1024, 73)) }); process.disconnect();
} else {
  const [projectId, portraitId] = selected.split(":");
  const copy = fs.copyFileSync; let held = false;
  fs.copyFileSync = function(...args) {
    copy(...args);
    if (held) return;
    held = true; reply({ event: "copying", at: Date.now() });
    // A short synthetic hold makes the second REAL process attempt the same
    // write boundary while this process owns it. Never an app/network sleep.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
  };
  process.once("message", () => {
    reply({ event: "attempting", at: Date.now() });
    let result;
    try {
      if (phase === "prepare") {
        const prepared = core.prepareDirectorRun({ version: 1, projectId, count: 1, prompt: "@图1", replaceMaterials: true,
          settings: { mode: "reference-to-video", autoPortraitAudit: true }, materials: [{ kind: "file", path: file }] });
        result = { ok: true, referenceIds: core.listReferences(projectId).map(value => value.id), order: prepared.project.materialOrder };
      } else {
        const job = phase === "authorize" ? core.authorizeReference(core.listReferences(projectId)[0].id, projectId, true)
          : core.submitPortraitReview(portraitId, projectId);
        result = { ok: true, jobId: job.id };
      }
    } catch (error) { result = { ok: false, code: error.code, message: error.message }; }
    finally { fs.copyFileSync = copy; database.close(); }
    reply({ event: "result", ...result, finishedAt: Date.now() }); process.disconnect();
  });
  reply({ event: "ready" });
}
