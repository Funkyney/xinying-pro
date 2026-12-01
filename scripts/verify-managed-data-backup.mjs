import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-managed-backup-runtime-"));
const require = createRequire(import.meta.url), executable = require("electron");
const env = { PATH: "", ELECTRON_RUN_AS_NODE: "1", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
const reportFile = path.join(repo, "test-results/managed-data-backup.json"), attemptFile = path.join(repo, "test-results/managed-data-backup-attempt.json");
const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const startedAt = new Date().toISOString(), attemptId = randomUUID();
let closed = false, output = "", errors = "";
const attemptDirectory = path.join(repo, "test-results", `managed-data-backup-${attemptId}`);
fs.mkdirSync(attemptDirectory, { recursive: true });
const recordAttempt = (status, extra = {}) => {
  const raw = JSON.stringify({ status, attemptId, startedAt, temporary, ...extra }, null, 2);
  fs.writeFileSync(attemptFile, raw); fs.writeFileSync(path.join(attemptDirectory, "attempt.json"), raw);
};
recordAttempt("running");
try {
  const child = spawn(executable, [path.join(repo, "scripts/fixtures/managed-data-backup.cjs"), repo, temporary], { cwd: temporary, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  const completion = new Promise((resolve, reject) => {
    child.once("error", reject); child.once("close", (code, signal) => { closed = true; resolve({ code, signal }); });
  });
  child.stdout.on("data", chunk => { output = (output + chunk).slice(-16 * 1024); }); child.stderr.on("data", chunk => { errors = (errors + chunk).slice(-16 * 1024); });
  const exit = await completion;
  assert.deepEqual(exit, { code: 0, signal: null }, errors); const result = JSON.parse(output.trim());
  assert.ok(result.runtime.electron); assert.equal(result.jobs, 0); assert.equal(result.networkCalls, 0); assert.equal(result.processStarts, 0);
  assert.equal(closed, true);
  const files = ["dist-electron/main/managed-data-backup.js", "dist-electron/main/managed-file-references.js", "dist-electron/main/managed-file-rebind.js", "dist-electron/main/managed-receipt-comparison.js", "dist-electron/main/managed-receipt-merge.js", "dist-electron/main/managed-receipt-parents.js", "dist-electron/shared/renderer-recovery.js", "dist-electron/core/recovery-hold.js", "dist-electron/core/database.js", "dist-electron/core/database-migration.js", "dist-electron/core/paths.js", "dist-electron/main/ai/store.js", "scripts/fixtures/managed-data-backup.cjs", "scripts/verify-managed-data-backup.mjs"];
  files.push("src/main/managed-derived-file-references.ts", "src/main/managed-file-references.ts", "tests/managed-derived-file-references.test.ts", "dist-electron/main/managed-derived-file-references.js");
  const buildHashes = Object.fromEntries(files.map(name => [name, hash(path.join(repo, name))]));
  const report = { generatedAt: new Date().toISOString(), attemptId, actualChildClosed: closed, exit, temporary, verification: "actual compiled managed backup/staging and SQLite under Electron RunAsNode; synthetic state only; not full app recovery, private-engine resume, installation or API acceptance", ...result, buildHashes };
  const raw = JSON.stringify(report, null, 2); fs.writeFileSync(reportFile, raw); fs.writeFileSync(path.join(attemptDirectory, "report.json"), raw);
  recordAttempt("passed", { finishedAt: new Date().toISOString(), reportSha256: hash(reportFile) });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
} catch (error) {
  recordAttempt("failed", { finishedAt: new Date().toISOString(), closed, stdout: output, stderr: errors, error: String(error) });
  process.stderr.write(`Retained synthetic diagnostic directory: ${temporary}\n`); throw error;
}
// All synthetic diagnostics and per-attempt evidence remain available.
