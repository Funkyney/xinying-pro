import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), require = createRequire(import.meta.url);
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-material-roles-runtime-"));
const evidence = path.join(repo, "test-results"), attemptId = randomUUID(), startedAt = new Date().toISOString();
const directory = path.join(evidence, `ai-material-roles-${attemptId}`); fs.mkdirSync(directory, { recursive: true });
const reportPath = path.join(evidence, "ai-material-roles.json"), attemptPath = path.join(evidence, "ai-material-roles-attempt.json");
const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const attempt = (status, extra = {}) => { const data = JSON.stringify({ attemptId, startedAt, status, temporary, ...extra }, null, 2); fs.writeFileSync(attemptPath, data); fs.writeFileSync(path.join(directory, "attempt.json"), data); };
const files = ["src/core/service.ts", "src/main/ai/generation-plan.ts", "src/main/ai/generation-workbench.ts", "src/main/ai/generation-submission.ts", "src/main/ai/tool-server.ts", "src/cli/director-run.ts",
  "tests/ai-generation-material-roles.test.ts", "scripts/fixtures/ai-material-roles.cjs", "scripts/verify-ai-material-roles.mjs", "package.json", "package-lock.json",
  "dist-electron/core/service.js", "dist-electron/core/database.js", "dist-electron/main/ai/generation-plan.js", "dist-electron/main/ai/generation-workbench.js", "dist-electron/main/ai/generation-submission.js", "dist-electron/main/ai/tool-server.js", "dist-electron/cli/director-run.js"];
const bindings = () => Object.fromEntries(files.map(file => [file, hash(path.join(repo, file))]));
const env = { PATH: "", ELECTRON_RUN_AS_NODE: "1", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
let child, closed = false, stdout = "", stderr = ""; attempt("running");
try {
  const before = bindings();
  child = spawn(require("electron"), [path.join(repo, "scripts/fixtures/ai-material-roles.cjs"), repo, temporary], { cwd: temporary, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  const completion = new Promise((resolve, reject) => { child.once("error", reject); child.once("close", (code, signal) => { closed = true; resolve({ code, signal }); }); });
  child.stdout.on("data", chunk => { stdout = (stdout + chunk).slice(-32_768); }); child.stderr.on("data", chunk => { stderr = (stderr + chunk).slice(-32_768); });
  const exit = await completion; assert.deepEqual(exit, { code: 0, signal: null }, stderr); assert.deepEqual(bindings(), before);
  const result = JSON.parse(stdout.trim()); assert.ok(result.runtime.electron);
  for (const name of ["controlledMcpSaveVerified", "planWorkbenchAndJobRolesConsistent", "sourceMetadataAndOrderPreserved", "oldRolesRestoredFromBackup", "separateUploadPermissionVerified", "positivePersonGatePreserved", "immutableBatchVerified", "sameRevisionNotResubmitted", "sqliteReopened", "originalsUnchanged"]) assert.equal(result[name], true, name);
  for (const name of ["networkCalls", "processStarts", "realModelCalls", "livePlatformDispatches", "portraitReviewJobs"]) assert.equal(result[name], 0, name);
  assert.equal(result.approvals, 1); assert.equal(result.fixtureReceipts, 2); assert.equal(result.generationJobs, 2); assert.equal(result.mediaDecoded, false);
  const report = { attemptId, startedAt, verifiedAt: new Date().toISOString(), scope: "compiled core/AI plan/actual controlled MCP/shared approved executor/SQLite under Electron RunAsNode; synthetic files and in-memory generation receipts, not actual media decoding, UI, OAuth, API or platform acceptance", ...result,
    buildHashes: before, exit, closed, temporary, liveApiVerified: false, livePlatformVerified: false };
  const serialized = JSON.stringify(report, null, 2); fs.writeFileSync(reportPath, serialized); fs.writeFileSync(path.join(directory, "report.json"), serialized);
  attempt("passed", { finishedAt: new Date().toISOString(), reportSha256: hash(reportPath) }); process.stdout.write(`${serialized}\n`);
} catch (error) {
  attempt("failed", { finishedAt: new Date().toISOString(), closed, stdout, stderr, error: String(error.stack ?? error) });
  process.stderr.write(`Retained synthetic diagnostic directory: ${temporary}\n`); throw error;
}
// Successful and failed synthetic databases and evidence are deliberately kept.
