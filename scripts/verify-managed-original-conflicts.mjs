import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

assert.equal(process.argv.length, 2);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), require = createRequire(import.meta.url);
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-original-conflicts-runtime-"));
const attemptId = randomUUID(), startedAt = new Date().toISOString(), directory = path.join(repo, "test-results", `managed-original-conflicts-${attemptId}`);
fs.mkdirSync(directory, { recursive: true });
const reportFile = path.join(repo, "test-results", "managed-original-conflicts.json"), attemptFile = path.join(repo, "test-results", "managed-original-conflicts-attempt.json");
const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const files = ["src/main/managed-data-backup.ts", "src/main/managed-receipt-comparison.ts", "src/main/managed-receipt-merge.ts", "src/main/managed-receipt-parents.ts",
  "src/main/managed-file-references.ts", "src/main/managed-file-rebind.ts", "src/core/database.ts", "src/core/database-migration.ts", "src/core/paths.ts", "src/core/recovery-hold.ts",
  "src/shared/renderer-recovery.ts", "tests/managed-original-conflicts.test.ts", "tests/managed-originals-recovery.test.ts",
  "src/main/managed-mixed-file-references.ts", "dist-electron/main/managed-mixed-file-references.js", "tests/managed-mixed-file-references.test.ts", "tests/managed-mixed-recovery.test.ts",
  "scripts/fixtures/managed-original-conflicts.cjs", "scripts/verify-managed-original-conflicts.mjs", "package.json", "package-lock.json",
  "dist-electron/main/managed-data-backup.js", "dist-electron/main/managed-receipt-comparison.js", "dist-electron/main/managed-receipt-merge.js", "dist-electron/main/managed-receipt-parents.js",
  "dist-electron/main/managed-file-references.js", "dist-electron/main/managed-file-rebind.js", "dist-electron/core/database.js", "dist-electron/core/database-migration.js",
  "dist-electron/core/paths.js", "dist-electron/core/recovery-hold.js", "dist-electron/shared/renderer-recovery.js",
  "node_modules/better-sqlite3/prebuilds/win32-x64.node", "node_modules/better-sqlite3/package.json"];
const bindings = () => Object.fromEntries(files.map(file => [file, hash(path.join(repo, file))]));
const attempt = (status, extra = {}) => { const raw = JSON.stringify({ attemptId, startedAt, status, temporary, ...extra }, null, 2); fs.writeFileSync(attemptFile, raw); fs.writeFileSync(path.join(directory, "attempt.json"), raw); };
const env = { PATH: "", ELECTRON_RUN_AS_NODE: "1", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
let closed = false, stdout = "", stderr = "", watchdog; attempt("running");
try {
  const before = bindings(), child = spawn(require("electron"), [path.join(repo, "scripts/fixtures/managed-original-conflicts.cjs"), repo, temporary],
    { cwd: temporary, env, shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  const completion = new Promise((resolve, reject) => { child.once("error", reject); child.once("close", (code, signal) => { closed = true; resolve({ code, signal }); }); });
  watchdog = setTimeout(() => { if (!closed) child.kill(); }, 55_000);
  child.stdout.on("data", chunk => { stdout = (stdout + chunk).slice(-96 * 1024); }); child.stderr.on("data", chunk => { stderr = (stderr + chunk).slice(-32 * 1024); });
  const exit = await completion; assert.deepEqual(exit, { code: 0, signal: null }, stderr); assert.deepEqual(bindings(), before);
  const result = JSON.parse(stdout.trim()); assert.ok(result.runtime.electron); assert.equal(result.relocatedEntries, 1); assert.equal(result.permitsActivation, false);
  for (const key of ["bothVersionsPreserved", "sourceMappingsExact", "unrelatedAdditionsPreserved", "liveFilesNotUsed", "databaseReferencesUnchanged", "paidReferencesUnchanged",
    "staleSelectionRejectedBeforeCreation", "lateMappingChangeRejected", "failedCandidateHeld", "completionHashesValid", "snapshotDatabasesUnchanged", "sqliteReopened",
    "foreignKeysAndIntegrityValid", "noCandidateSidecars", "privatePathsAndPayloadNotReturned"]) assert.equal(result[key], true, key);
  assert.equal(result.networkCalls, 0); assert.equal(result.processStarts, 0); assert.equal(result.productionMainStarted, false);
  assert.equal(result.mixedRebinding.selected, 1); assert.equal(result.mixedRebinding.permitsActivation, false);
  for (const key of ["correctVersionBytes", "wrongHashRejectedBeforeCreation", "originalMixedDatabaseUnchanged", "historicalReferencesUnchanged", "exactOriginEvidence",
    "evidenceAndFinalDatabaseHashesValid", "sqliteClosedAndReadable", "candidateRemainsHeld"]) assert.equal(result.mixedRebinding[key], true, key);
  const report = { attemptId, startedAt, verifiedAt: new Date().toISOString(), scope: "Actual compiled snapshot conflict preview, explicit keep-both preservation, mixed-candidate alternatives and selected current-path rebinding into a separate held copy under Windows Electron RunAsNode and native SQLite. Synthetic byte-only originals and receipts; not UI, real media decoding, complete reference migration, permissions restoration, engine resume, full restore activation, API/platform acceptance, installation, update or Mac acceptance.",
    ...result, buildHashes: before, closed, exit, temporary, installerChanged: false };
  const raw = JSON.stringify(report, null, 2); fs.writeFileSync(reportFile, raw); fs.writeFileSync(path.join(directory, "report.json"), raw);
  attempt("passed", { finishedAt: new Date().toISOString(), reportSha256: hash(reportFile) }); process.stdout.write(raw + "\n");
} catch (error) {
  attempt("failed", { finishedAt: new Date().toISOString(), closed, stdout, stderr, error: String(error.stack ?? error) });
  process.stderr.write(`Preserved synthetic diagnostic directory: ${temporary}\n`); throw error;
} finally { if (watchdog) clearTimeout(watchdog); }
// Preserve every attempt and all newly created synthetic fixtures. No cleanup.
