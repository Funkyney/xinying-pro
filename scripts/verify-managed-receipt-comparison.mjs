import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-managed-receipts-runtime-"));
const require = createRequire(import.meta.url), executable = require("electron");
const env = { PATH: "", ELECTRON_RUN_AS_NODE: "1", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
const reportFile = path.join(repo, "test-results/managed-receipt-comparison.json"), attemptFile = path.join(repo, "test-results/managed-receipt-comparison-attempt.json");
const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const startedAt = new Date().toISOString(), attemptId = randomUUID(); let closed = false, output = "", errors = "";
const attemptDirectory = path.join(repo, "test-results", `managed-receipt-comparison-${attemptId}`);
fs.mkdirSync(attemptDirectory, { recursive: true });
const recordAttempt = (status, extra = {}) => {
  const raw = JSON.stringify({ status, attemptId, startedAt, temporary, ...extra }, null, 2);
  fs.writeFileSync(attemptFile, raw); fs.writeFileSync(path.join(attemptDirectory, "attempt.json"), raw);
};
recordAttempt("running");
try {
  const child = spawn(executable, [path.join(repo, "scripts/fixtures/managed-receipt-comparison.cjs"), repo, temporary], { cwd: temporary, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  // Attach immediately, before waiting or processing output; failure never
  // reuses a stale green report or removes the diagnostic fixture directory.
  const completion = new Promise((resolve, reject) => {
    child.once("error", reject); child.once("close", (code, signal) => { closed = true; resolve({ code, signal }); });
  });
  child.stdout.on("data", chunk => { output = (output + chunk).slice(-16 * 1024); }); child.stderr.on("data", chunk => { errors = (errors + chunk).slice(-16 * 1024); });
  const exit = await completion; assert.deepEqual(exit, { code: 0, signal: null }, errors);
  const result = JSON.parse(output.trim());
  assert.ok(result.runtime.electron); assert.equal(result.platformDispatches, 0); assert.equal(result.networkCalls, 0); assert.equal(result.processStarts, 0); assert.equal(result.permitsActivation, false);
  assert.equal(closed, true); assert.equal(result.heldReceiptPreservation.permitsActivation, false); assert.equal(result.heldReceiptPreservation.obsoleteLinksRemoved, 1);
  assert.equal(result.lateStageMutationRejected, true);
  for (const key of ["fullCurrentRowsEqual", "clearedTranscriptPreserved", "backupOnlyRetained", "unknownRecordsRemainHeld", "exactCurrentLinks", "liveDatabaseUnchanged", "archiveUnchanged",
    "completionBoundToActualDatabase", "intentHashVerified", "noCandidateSidecars", "staleLedgerRejectedBeforeCreation"]) assert.equal(result.heldReceiptPreservation[key], true);
  assert.equal(result.missingParentPreservation.records, 9); assert.equal(result.missingParentPreservation.permitsActivation, false);
  for (const key of ["projectAndConversationExact", "messagesAndReferenceOrderExact", "sameTimestampMessageOrderExact", "resultAndEventsExact", "sourceUnchanged", "previewHasNoPrivatePayload", "staleDraftRejectedBeforeCreation",
    "foreignKeysValid", "completionHashValid", "requiresFileReconciliation", "requiresPermissionRevalidation", "requiresPlatformRevalidation"]) assert.equal(result.missingParentPreservation[key], true);
  assert.equal(result.additiveOriginalPreservation.files, 3); assert.equal(result.additiveOriginalPreservation.permitsActivation, false);
  for (const key of ["originalBytesEqual", "currentArchiveUnchanged", "backupUnchanged", "parentsAndMessageOrderPreserved", "completionHashesValid", "staleTokenRejectedBeforeCreation",
    "newEngineSessionsNotMixed", "foreignKeysAndIntegrityValid", "requiresFileReconciliation", "requiresPermissionRevalidation", "requiresPlatformRevalidation", "requiresEngineReconciliation"]) assert.equal(result.additiveOriginalPreservation[key], true);
  assert.equal(result.fileReferencePreview.verifiedFiles, 3); assert.equal(result.fileReferencePreview.candidateVerified, false); assert.equal(result.fileReferencePreview.permitsActivation, false);
  for (const key of ["externalReferencesReported", "exactProposedLocation", "paidReferencesUnchanged", "oldDatabasePathsNotRewritten", "sourceArchiveUnchanged", "privatePathsAndPayloadNotReturned",
    "staleManifestRejected", "destinationBoundToToken", "noCandidateCreatedByPreview"]) assert.equal(result.fileReferencePreview[key], true);
  assert.equal(result.selectedFileRebinding.selected, 2); assert.equal(result.selectedFileRebinding.permitsActivation, false);
  for (const key of ["currentPathsResolveToCopiedBytes", "paidReferencesAndAllEightProtectedTablesUnchanged", "explicitSelectionRequiredBeforeCreation", "liveDatabaseUnchanged", "archiveUnchanged",
    "completionHashesValid", "foreignKeysAndIntegrityValid", "noCandidateSidecars", "privatePathsAndPayloadNotReturned", "otherDatabaseValuesPreserved", "requiresReceiptReview",
    "requiresPermissionRevalidation", "requiresPlatformRevalidation", "requiresEngineReconciliation"]) assert.equal(result.selectedFileRebinding[key], true);
  const files = ["dist-electron/main/managed-receipt-comparison.js", "dist-electron/main/managed-data-backup.js", "dist-electron/shared/renderer-recovery.js", "dist-electron/core/recovery-hold.js",
    "dist-electron/core/database.js", "dist-electron/core/database-migration.js", "dist-electron/core/paths.js", "dist-electron/main/ai/store.js", "scripts/fixtures/managed-receipt-comparison.cjs", "scripts/verify-managed-receipt-comparison.mjs",
    "dist-electron/main/managed-receipt-merge.js", "src/main/managed-data-backup.ts", "src/main/managed-receipt-merge.ts", "src/main/managed-receipt-comparison.ts", "tests/managed-receipt-merge.test.ts",
    "dist-electron/main/managed-receipt-parents.js", "src/main/managed-receipt-parents.ts", "tests/managed-originals-recovery.test.ts",
    "dist-electron/main/managed-file-references.js", "src/main/managed-file-references.ts", "tests/managed-file-references.test.ts", "tests/managed-backup-file-references.test.ts",
    "dist-electron/main/managed-file-rebind.js", "src/main/managed-file-rebind.ts", "tests/managed-file-rebind.test.ts", "tests/managed-file-rebind-recovery.test.ts"];
  const buildHashes = Object.fromEntries(files.map(name => [name, hash(path.join(repo, name))]));
  const report = { generatedAt: new Date().toISOString(), attemptId, actualChildClosed: closed, exit, temporary, verification: "actual compiled receipt comparison, held receipt/original preservation and explicitly selected single-snapshot current-path rebinding under Electron RunAsNode; synthetic byte-only records; not mixed-candidate rebinding, complete recovery, activation, API/platform acceptance, production data, engine resume or installation", ...result, buildHashes };
  const raw = JSON.stringify(report, null, 2); fs.writeFileSync(reportFile, raw); fs.writeFileSync(path.join(attemptDirectory, "report.json"), raw);
  recordAttempt("passed", { finishedAt: new Date().toISOString(), reportSha256: hash(reportFile) });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
} catch (error) {
  recordAttempt("failed", { finishedAt: new Date().toISOString(), closed, stdout: output, stderr: errors, error: String(error) });
  process.stderr.write(`Retained synthetic diagnostic directory: ${temporary}\n`); throw error;
}
// All synthetic diagnostics and per-attempt evidence remain available.
