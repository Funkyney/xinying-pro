import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

// Disposable compiled CLI + SQLite integration only. No app discovery,
// credentials, official API/Runtime, source profile or paid generation.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), require = createRequire(import.meta.url);
const { XinyingDatabase } = require("../dist-electron/core/database.js"), { XinyingService } = require("../dist-electron/core/service.js"), { createAppPaths } = require("../dist-electron/core/paths.js");
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-director-cli-"));
const env = { XINYING_DATA_DIR: temporary, PATH: "" };
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
let processes = 0, preload = null;
const cli = (...args) => {
  processes++; let stdout;
  try { stdout = execFileSync(process.execPath, [...(preload ? ["--require", preload] : []), path.join(repo, "dist-electron/cli/index.js"), ...args], { env, cwd: temporary, encoding: "utf8", windowsHide: true, timeout: 10_000, maxBuffer: 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] }); }
  catch (error) { if (error.status !== 1 || !error.stdout) throw error; stdout = error.stdout; }
  return JSON.parse(stdout);
};
const created = cli("project", "create", "--name", "导演 CLI 独立恢复测试", "--mode", "reference-to-video", "--prompt", "草稿",
  "--platform-url", "https://blueaivideo.com/agentlab?projectId=fixture-project&sessionId=fixture-session", "--platform-project-id", "catalog", "--platform-workspace-id", "team");
assert.equal(created.ok, true); const id = created.data.id, requestId = crypto.randomUUID(), source = path.join(temporary, "image.png"), manifestPath = path.join(temporary, "manifest.json");
fs.writeFileSync(source, "synthetic-reference");
const manifest = { version: 1, projectId: id, prompt: "@图1 静止镜头", count: 2, replaceMaterials: true, settings: { mode: "reference-to-video", autoPortraitAudit: true }, materials: [{ kind: "file", path: source }] };
fs.writeFileSync(manifestPath, JSON.stringify(manifest));
for (const command of ["submit", "run"]) assert.equal(cli("director", command, "--manifest", manifestPath, "--confirm").ok, false);
const args = ["--manifest", manifestPath, "--request-id", requestId, "--confirm"];
const first = cli("director", "submit", ...args); assert.equal(first.ok, true); assert.equal(first.data.batch.count, 2);
const repeat = cli("director", "submit", ...args); assert.equal(repeat.ok, true); assert.equal(repeat.data.recovered, true); assert.equal(repeat.data.batch.batchId, first.data.batch.batchId);
const paths = createAppPaths(temporary);
{
  const database = new XinyingDatabase(paths.databasePath), core = new XinyingService(database, paths);
  try {
    for (const [index, job] of core.listJobsByKind("generation").entries()) core.recordJobExecutionState(job.id,
      { executionEngine: "official-mcp", officialReceipt: { taskId: 90001 + index, projectId: "fixture-project", contextSessionId: "fixture-session", conversationScope: "pro-local" } },
      { status: "running", platformTaskId: `official:${90001 + index}` });
  } finally { database.close(); }
}
fs.unlinkSync(source); assert.equal(cli("project", "update", id, "--prompt", "后来草稿保持不变").ok, true);
const observed = cli("director", "run", ...args);
assert.equal(observed.ok, true); assert.equal(observed.data.successBoundary, "heart-generating"); assert.equal(observed.data.deduplicated, true); assert.equal(observed.data.batch.batchId, first.data.batch.batchId);
fs.writeFileSync(manifestPath, JSON.stringify({ ...manifest, prompt: "不同方案不得重用编号" }));
const conflict = cli("director", "run", ...args); assert.equal(conflict.ok, false); assert.equal(conflict.error.code, "DIRECTOR_RUN_KEY_CONFLICT");
fs.writeFileSync(manifestPath, JSON.stringify(manifest));
{
  const database = new XinyingDatabase(paths.databasePath);
  try { database.db.prepare("DELETE FROM jobs WHERE id=?").run(first.data.batch.jobs[0].id); } finally { database.close(); }
}
const partial = cli("director", "submit", ...args); assert.equal(partial.ok, false); assert.equal(partial.error.code, "GENERATION_BATCH_UNAVAILABLE");
{
  const database = new XinyingDatabase(paths.databasePath);
  try { database.db.prepare("DELETE FROM jobs").run(); } finally { database.close(); }
}
const all = cli("director", "run", ...args); assert.equal(all.ok, false); assert.equal(all.error.code, "GENERATION_BATCH_UNAVAILABLE");
assert.equal(cli("job", "list").data.length, 0);
// A failed local preparation must bind identity too, before any queued batch.
const pendingId = crypto.randomUUID(), pendingPath = path.join(temporary, "prequeue.json"), pendingSource = path.join(temporary, "not-yet-present.png");
const pendingManifest = { ...manifest, materials: [{ kind: "file", path: pendingSource }] };
const pendingArgs = ["--manifest", pendingPath, "--request-id", pendingId, "--confirm"];
fs.writeFileSync(pendingPath, JSON.stringify(pendingManifest));
assert.equal(cli("director", "submit", ...pendingArgs).ok, false);
fs.writeFileSync(pendingPath, JSON.stringify({ ...pendingManifest, prompt: "不能悄悄替换未入队的原方案" }));
const pendingConflict = cli("director", "submit", ...pendingArgs);
assert.equal(pendingConflict.ok, false); assert.equal(pendingConflict.error.code, "DIRECTOR_RUN_KEY_CONFLICT");
assert.equal(cli("job", "list").data.length, 0);
fs.writeFileSync(pendingSource, "synthetic-recovered-source"); fs.writeFileSync(pendingPath, JSON.stringify(pendingManifest));
const continued = cli("director", "submit", ...pendingArgs); assert.equal(continued.ok, true); assert.equal(continued.data.batch.count, 2);
const racePath = path.join(temporary, "cli-race-manifest.json"); fs.writeFileSync(racePath, JSON.stringify(pendingManifest));
preload = path.join(repo, "scripts/fixtures/pure-mcp-director-cli-race.cjs");
const raced = cli("director", "submit", "--manifest", racePath, "--request-id", crypto.randomUUID(), "--confirm"); preload = null;
assert.equal(raced.ok, true); assert.equal(raced.data.recovered, true); assert.equal(raced.data.preparation, null);
const winner = JSON.parse(fs.readFileSync(path.join(temporary, "cli-race-evidence.json"), "utf8"));
assert.equal(raced.data.batch.batchId, winner.batchId); assert.deepEqual(raced.data.batch.jobs.map(job => job.id), winner.jobIds);
{
  const database = new XinyingDatabase(paths.databasePath), core = new XinyingService(database, paths);
  try { assert.equal(core.getProject(id).prompt, winner.prompt); assert.equal(core.listJobsByKind("generation").length, 4); }
  finally { database.close(); }
}
const report = { ok: true, temporary, independentCompiledCliProcesses: processes, missingRequestIdsRejected: true, submitAndRunShareExactBatch: true,
  sourceDeletionAndDraftEditDoNotPrepareAgain: true, changedManifestRejected: true, deletedMembersNeverRecreated: true,
  prequeueIdentityPersistsAcrossCliFailures: true, sameOriginalInputCanContinue: true,
  writerLockedConcurrentSubmitPreservesLaterDraft: true,
  acceptanceReceipts: "synthetic fixture only; NOT real official generation", realNetwork: 0, paidCreates: 0, runtimeOrEngineProcesses: 0, profilesOrCredentialsCopied: false };
fs.writeFileSync(path.join(repo, "test-results/pure-mcp-director-cli.json"), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report));
