import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), require = createRequire(import.meta.url);
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-job-events-runtime-"));
const evidence = path.join(repo, "test-results"), attemptId = randomUUID(), startedAt = new Date().toISOString();
const directory = path.join(evidence, `job-events-${attemptId}`); fs.mkdirSync(directory, { recursive: true });
const reportPath = path.join(evidence, "job-events.json"), attemptPath = path.join(evidence, "job-events-attempt.json");
const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const attempt = (status, extra = {}) => { const data = JSON.stringify({ attemptId, startedAt, status, temporary, ...extra }, null, 2); fs.writeFileSync(attemptPath, data); fs.writeFileSync(path.join(directory, "attempt.json"), data); };
const files = ["src/core/database.ts", "src/core/service.ts", "src/main/job-worker.ts", "src/cli/director-run.ts", "tests/job-events.test.ts",
  "scripts/fixtures/job-events.cjs", "scripts/verify-job-events.mjs", "package.json", "package-lock.json",
  "dist-electron/core/database.js", "dist-electron/core/service.js", "dist-electron/main/job-worker.js", "dist-electron/cli/director-run.js"];
const bindings = () => Object.fromEntries(files.map(file => [file, hash(path.join(repo, file))]));
const env = { PATH: "", ELECTRON_RUN_AS_NODE: "1", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
let child, closed = false, stdout = "", stderr = "", watchdog; attempt("running");
try {
  const before = bindings();
  child = spawn(require("electron"), [path.join(repo, "scripts/fixtures/job-events.cjs"), repo, temporary], { cwd: temporary, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  watchdog = setTimeout(() => { if (!closed) child.kill(); }, 25_000);
  const completion = new Promise((resolve, reject) => { child.once("error", reject); child.once("close", (code, signal) => { closed = true; resolve({ code, signal }); }); });
  child.stdout.on("data", chunk => { stdout = (stdout + chunk).slice(-32_768); }); child.stderr.on("data", chunk => { stderr = (stderr + chunk).slice(-32_768); });
  const exit = await completion; assert.deepEqual(exit, { code: 0, signal: null }, stderr); assert.deepEqual(bindings(), before);
  const result = JSON.parse(stdout.trim()); assert.ok(result.runtime.electron);
  assert.equal(result.fixtureReceipts, 6); assert.equal(result.unknownDispatches, 1);
  for (const name of ["webDispatches", "networkCalls", "processStarts", "realModelCalls", "livePlatformDispatches"]) assert.equal(result[name], 0, name);
  for (const name of ["rolledBackJobsNotDispatched", "unknownPaidReceiptNotRetried"]) assert.equal(result[name], true, name);
  for (const scenario of [result.baseline, result.current]) for (const name of ["immutableJobs", "sameRequestDeduplicated", "sqliteReopened", "untouchedDraftPreserved"]) assert.equal(scenario[name], true, name);
  const report = { attemptId, startedAt, verifiedAt: new Date().toISOString(), scope: "compiled queue/director executor and real SQLite under Electron RunAsNode; synthetic official adapter; baseline reproduces only previous 2s dispatch/1s receipt scheduling, NOT a historical build, actual platform speed or Token benchmark", ...result,
    buildHashes: before, exit, closed, temporary, liveApiVerified: false, livePlatformVerified: false };
  const serialized = JSON.stringify(report, null, 2); fs.writeFileSync(reportPath, serialized); fs.writeFileSync(path.join(directory, "report.json"), serialized);
  attempt("passed", { finishedAt: new Date().toISOString(), reportSha256: hash(reportPath) }); process.stdout.write(`${serialized}\n`);
} catch (error) {
  attempt("failed", { finishedAt: new Date().toISOString(), closed, stdout, stderr, error: String(error.stack ?? error) });
  process.stderr.write(`Retained synthetic diagnostic directory: ${temporary}\n`); throw error;
} finally { if (watchdog) clearTimeout(watchdog); }
// Successful and failed synthetic databases and evidence are deliberately kept.
