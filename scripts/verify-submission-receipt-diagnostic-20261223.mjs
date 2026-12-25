import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { artifactRoot, candidateRoot, compiledRoot, candidateVersion, sourceBaselineVersion, manifestPath, verifyCandidate } from "./packaging/local-submission-receipt-diagnostic-20261223.mjs";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const diagnosticFixturePath = "scripts/fixtures/submission-receipt-diagnostic-20261223.cjs";
// Independent review required. Never borrow an old fixture's pin or turn a
// freshly calculated hash into execution approval in the verifier itself.
export const reviewedDiagnosticFixtureSha256 = "b71dfca07ede9f906e2c9810d693e9b0c6c0f93f66f2303e430835806dd735c6";
export const diagnosticNativeChecks = Object.freeze([
  "inspection-is-bounded-private-and-never-a-formal-or-recoverable-receipt",
  "actual-worker-five-take-unknown-pauses-four-untouched-siblings-without-permission-cascade-or-replay",
  "own-upload-submit-retry-and-legacy-session-evidence-never-becomes-an-unsent-dependency-pause",
  "actual-sqlite-reopen-retains-unconfirmed-response-inspection-and-diagnostics-remain-read-only",
]);
const hashFile = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
export function diagnosticProbeEnvironment(temporary, inherited = process.env) {
  assert(path.isAbsolute(temporary));
  const env = { ELECTRON_RUN_AS_NODE: "1", PATH: "", TEMP: temporary, TMP: temporary, TMPDIR: temporary };
  for (const key of ["SystemRoot", "WINDIR"]) if (inherited[key]) env[key] = inherited[key];
  return env;
}
export function assertReviewedDiagnosticFixture(file, reviewed = reviewedDiagnosticFixtureSha256) {
  assert(typeof reviewed === "string" && /^[a-f0-9]{64}$/.test(reviewed), "New diagnostic fixture has not been independently reviewed and pinned");
  const stat = fs.lstatSync(file); assert(stat.isFile() && !stat.isSymbolicLink());
  assert.equal(hashFile(file), reviewed, "Reviewed diagnostic fixture changed"); return reviewed;
}
export function assertDiagnosticNativeReport(value, electronVersion) {
  assert.equal(value.ok, true); assert.equal(value.kind, "submission-receipt-diagnostic-packaged-native-probe");
  assert.equal(value.version, "1.0.13"); assert.equal(value.sourceBaselineVersion, "1.0.14"); assert.equal(value.electronVersion, electronVersion);
  for (const key of ["actualPackagedAsarModules", "sqliteOpenedAndReopened", "syntheticInputsOnly"]) assert.equal(value[key], true);
  for (const key of ["originalProductionMainStarted", "productionProfileAccessed", "credentialModulesLoaded"]) assert.equal(value[key], false);
  for (const key of ["networkRequests", "subprocesses", "workers", "uploads", "realGenerations", "portraitRegistrations"]) assert.equal(value[key], 0);
  assert.equal(value.syntheticCreateCalls, 1); assert.equal(value.syntheticReadCalls, 0); assert.equal(value.protectedEvidenceCases, 5);
  assert.deepEqual(value.checks, diagnosticNativeChecks);
  return value;
}
export async function verifySubmissionReceiptDiagnosticNative() {
  assert.equal(process.platform, "win32"); assert.equal(candidateVersion, "1.0.13"); assert.equal(sourceBaselineVersion, "1.0.14");
  const fixture = path.join(repository, diagnosticFixturePath), fixtureSha256 = assertReviewedDiagnosticFixture(fixture);
  const proof = await verifyCandidate(); // Verifies this actual candidate, never old release pins.
  const archive = path.join(candidateRoot, "resources/app.asar"), executable = path.join(candidateRoot, "心影Pro.exe");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const assertProgram = () => { for (const name of ["resources/app.asar", "心影Pro.exe"])
    assert.equal(hashFile(path.join(candidateRoot, name)), manifest.candidateInventory.find(item => item.path === name)?.sha256); };
  assertProgram();
  const electronVersion = JSON.parse(fs.readFileSync(path.join(compiledRoot, "package-lock.json"), "utf8")).packages["node_modules/electron"].version;
  const temporaryParent = fs.realpathSync.native(os.tmpdir()), prefix = "xinying-submission-receipt-diagnostic-";
  const temporary = fs.mkdtempSync(path.join(temporaryParent, prefix)); let native;
  try {
    const result = await promisify(execFile)(executable, [fixture, archive, temporary, candidateVersion, sourceBaselineVersion], {
      cwd: temporary, env: diagnosticProbeEnvironment(temporary), windowsHide: true, timeout: 120_000, maxBuffer: 1024 * 1024,
    });
    native = assertDiagnosticNativeReport(JSON.parse(result.stdout.trim()), electronVersion);
  } finally {
    const real = fs.realpathSync.native(temporary), stat = fs.lstatSync(temporary);
    assert(stat.isDirectory() && !stat.isSymbolicLink()); assert.equal(path.dirname(real), temporaryParent); assert(path.basename(real).startsWith(prefix));
    await fs.promises.rm(real, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
  assertProgram(); assertReviewedDiagnosticFixture(fixture, fixtureSha256);
  const report = { ok: true, kind: "submission-receipt-diagnostic-candidate-native-acceptance", checkedAt: new Date().toISOString(),
    candidateVersion, sourceBaselineVersion, selectedPackage: candidateRoot, electronVersion, fixtureSha256, manifestSha256: hashFile(manifestPath),
    sourceInventorySha256: proof.sourceInventorySha256, native, productionProfileAccessed: false, realOnlineGenerationTested: false,
    installed: false, launchedProductionMain: false, published: false };
  const reportPath = path.join(artifactRoot, "candidate-native-acceptance.json");
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + "\n", { flag: "wx" }); return { ...report, reportPath };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { assert.equal(process.argv.length, 3); assert.equal(process.argv[2], "--candidate"); console.log(JSON.stringify(await verifySubmissionReceiptDiagnosticNative(), null, 2)); }
  catch (error) { console.error(error.stack); process.exitCode = 1; }
}
