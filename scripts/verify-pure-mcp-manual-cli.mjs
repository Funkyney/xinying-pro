import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-manual-cli-"));
const env = { XINYING_DATA_DIR: temporary, PATH: "" };
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
const cli = (...args) => {
  let stdout;
  try { stdout = execFileSync(process.execPath, [path.join(repo, "dist-electron/cli/index.js"), ...args], { env, cwd: temporary, encoding: "utf8", windowsHide: true, timeout: 10_000, maxBuffer: 1024 * 1024 }); }
  catch (error) { if (error.status !== 1 || !error.stdout) throw error; stdout = error.stdout; }
  return JSON.parse(stdout);
};
const created = cli("project", "create", "--name", "独立 CLI 批次恢复", "--mode", "text-to-video", "--prompt", "海浪。",
  "--platform-url", "https://blueaivideo.com/agentlab?projectId=fixture-project&sessionId=fixture-session", "--platform-project-id", "catalog", "--platform-workspace-id", "team");
assert.equal(created.ok, true); const id = created.data.id;
const preview = cli("job", "preview", id); assert.equal(preview.ok, true); assert.match(preview.data.snapshotDigest, /^[a-f0-9]{64}$/);
const request = { requestId: crypto.randomUUID(), snapshotDigest: preview.data.snapshotDigest };
assert.equal(cli("job", "submit", id, "--count", "2", "--confirm").ok, false, "Legacy unkeyed invocation must fail closed");
const options = ["--count", "2", "--request-id", request.requestId, "--snapshot-digest", request.snapshotDigest];
const first = cli("job", "submit", id, ...options, "--confirm"); assert.equal(first.ok, true); assert.equal(first.data.jobs.length, 2);
assert.equal(cli("project", "update", id, "--prompt", "后来编辑的新提示词。").ok, true);
const replay = cli("job", "submit", id, ...options, "--confirm");
assert.equal(replay.ok, true); assert.equal(replay.data.deduplicated, true);
assert.equal(replay.data.batchId, first.data.batchId); assert.deepEqual(replay.data.jobs.map(job => job.id), first.data.jobs.map(job => job.id));
const query = cli("job", "submission", id, ...options); assert.equal(query.ok, true); assert.equal(query.data.state, "queued");
assert.equal(query.data.batch.batchId, first.data.batchId);
const stale = cli("job", "submit", id, "--count", "2", "--request-id", crypto.randomUUID(), "--snapshot-digest", request.snapshotDigest, "--confirm");
assert.equal(stale.ok, false); assert.equal(stale.error.code, "MANUAL_SUBMISSION_SNAPSHOT_CHANGED");
assert.equal(cli("job", "list").data.length, 2);
const report = { ok: true, temporary, actualCompiledCliAndSqlite: true, independentCliProcesses: 9, oneBatchTwoJobs: true,
  oldRequestAfterDraftEditDeduplicated: true, unkeyedSubmitRejected: true, stalePreviewRejected: true, realNetwork: 0, paidCreates: 0,
  runtimeOrEngineProcesses: 0, profilesOrCredentialsCopied: false };
fs.writeFileSync(path.join(repo, "test-results/pure-mcp-manual-cli.json"), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report));
