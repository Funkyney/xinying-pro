import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-managed-derived-runtime-"));
const require = createRequire(import.meta.url), executable = require("electron");
const env = { PATH: "", ELECTRON_RUN_AS_NODE: "1", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
const reportFile = path.join(repo, "test-results/managed-derived-files.json"), attemptFile = path.join(repo, "test-results/managed-derived-files-attempt.json");
const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const files = ["src/main/managed-derived-file-references.ts", "src/main/managed-file-references.ts", "src/main/managed-data-backup.ts", "src/main/managed-file-rebind.ts",
  "src/main/ai/store.ts", "src/main/ai/workspace.ts", "src/main/ai/workspace-scripts.ts", "src/main/ai/workspace-files.ts",
  "src/main/ai/attachments.ts", "src/main/ai/attachment-archive.ts", "src/main/ai/generation-plan.ts", "src/main/ai/generation-workbench.ts",
  "tests/managed-derived-file-references.test.ts", "tests/managed-workspace-history-references.test.ts", "tests/ai-workspace-text.test.ts", "tests/ai-workspace-scripts.test.ts",
  "scripts/fixtures/managed-derived-files.cjs", "scripts/verify-managed-derived-files.mjs",
  "dist-electron/main/managed-derived-file-references.js", "dist-electron/main/managed-file-references.js", "dist-electron/main/managed-file-rebind.js", "dist-electron/main/managed-data-backup.js",
  "dist-electron/main/managed-receipt-comparison.js", "dist-electron/main/managed-receipt-merge.js", "dist-electron/main/managed-receipt-parents.js",
  "dist-electron/main/ai/store.js", "dist-electron/main/ai/workspace.js", "dist-electron/main/ai/attachments.js", "dist-electron/main/ai/attachment-archive.js",
  "dist-electron/main/ai/workspace-scripts.js", "dist-electron/main/ai/workspace-files.js",
  "dist-electron/main/ai/generation-plan.js", "dist-electron/main/ai/generation-workbench.js", "dist-electron/core/database.js", "dist-electron/core/database-migration.js",
  "dist-electron/core/paths.js", "dist-electron/core/service.js", "dist-electron/core/recovery-hold.js", "dist-electron/shared/renderer-recovery.js"];
const startedAt = new Date().toISOString(), attemptId = randomUUID(), before = Object.fromEntries(files.map(name => [name, hash(path.join(repo, name))]));
let closed = false, output = "", errors = "";
const attemptDirectory = path.join(repo, "test-results", `managed-derived-files-${attemptId}`);
fs.mkdirSync(attemptDirectory, { recursive: true });
for (const [name, file] of [["previous-report.json", reportFile], ["previous-attempt.json", attemptFile]]) if (fs.existsSync(file)) fs.copyFileSync(file, path.join(attemptDirectory, name), fs.constants.COPYFILE_EXCL);
const recordAttempt = (status, extra = {}) => {
  const raw = JSON.stringify({ status, attemptId, startedAt, temporary, ...extra }, null, 2);
  fs.writeFileSync(attemptFile, raw); fs.writeFileSync(path.join(attemptDirectory, "attempt.json"), raw);
};
recordAttempt("running");
try {
  const child = spawn(executable, [path.join(repo, "scripts/fixtures/managed-derived-files.cjs"), repo, temporary], { cwd: temporary, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  const completion = new Promise((resolve, reject) => {
    child.once("error", reject); child.once("close", (code, signal) => { closed = true; resolve({ code, signal }); });
  });
  child.stdout.on("data", chunk => { output = (output + chunk).slice(-16 * 1024); }); child.stderr.on("data", chunk => { errors = (errors + chunk).slice(-16 * 1024); });
  const exit = await completion; assert.deepEqual(exit, { code: 0, signal: null }, errors);
  const result = JSON.parse(output.trim()); assert.ok(result.runtime.electron); assert.equal(closed, true);
  assert.equal(result.realArchiveAndWorkbenchCopies, 2); assert.equal(result.realTextHistoryCopies, 1); assert.equal(result.realScriptSourceCopies, 1);
  assert.equal(result.totalDerivedCopies, 4); assert.equal(result.knownSourceTables, 18);
  assert.equal(result.textConfirmations, 1); assert.equal(result.scriptConfirmations, 1);
  assert.equal(result.networkCalls, 0); assert.equal(result.processStarts, 1); assert.equal(result.scriptCloses, 1); assert.equal(result.activeScripts, 0);
  assert.deepEqual(result.scriptExits, [{ code: 0, signal: null }]);
  assert.equal(result.jobs, 0); assert.equal(result.permitsActivation, false);
  for (const key of ["originalBytesVerified", "externalSourcesUnavailableWithoutFallback", "exactStoredMetadataPreserved", "ownershipMismatchDiagnosed", "missingDerivedOriginalDiagnosed",
    "historicalCopiesNotMutable", "heldCandidateNotActivated", "noCandidateCreatedByPreview", "snapshotUnaffectedByLaterLiveChanges", "privatePathsAndPayloadNotReturned", "sqliteReopened", "integrityAndForeignKeysValid"]) assert.equal(result[key], true);
  const buildHashes = Object.fromEntries(files.map(name => [name, hash(path.join(repo, name))])); assert.deepEqual(buildHashes, before);
  const report = { verifiedAt: new Date().toISOString(), attemptId, actualChildClosed: closed, exit, temporary,
    verification: "actual compiled attachment archive, workbench capture, confirmed text edit and exactly one fixed synthetic stdout-only script through the production runner; immutable backup/reference projection and held staging under Electron RunAsNode; synthetic approval/files only; all network and other subprocesses forbidden; no script replay, restore activation, private-engine resume, real model/platform, installation or macOS acceptance", ...result, buildHashes };
  const raw = JSON.stringify(report, null, 2); fs.writeFileSync(reportFile, raw); fs.writeFileSync(path.join(attemptDirectory, "report.json"), raw);
  recordAttempt("passed", { finishedAt: new Date().toISOString(), reportSha256: hash(reportFile) });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
} catch (error) {
  recordAttempt("failed", { finishedAt: new Date().toISOString(), closed, stdout: output, stderr: errors, error: String(error) });
  process.stderr.write(`Retained synthetic diagnostic directory: ${temporary}\n`); throw error;
}
// Preserve every successful and failed diagnostic fixture and report.
