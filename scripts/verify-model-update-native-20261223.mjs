import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const modelUpdateNativeFixturePath = "scripts/fixtures/model-update-native-20261223.cjs";
// Independently reviewed by the root and a second reviewer. This approves
// only this exact offline fixture, not production main, credentials or I/O.
export const reviewedModelUpdateNativeFixtureSha256 = "ffd8e9f627dd70986546117917f07cf1cc902bb755e06af2407e9b367135b0df";
export const modelUpdateEmbeddedDeclarationsSha256 = "bc7418f1cd97a8b9ef446381d711a5a433d803a6d99e33fa0e014a40d8559304";
export const modelUpdateNativeChecks = Object.freeze([
  "actual-asar-exact-58-model-merge-and-read-only-compatibility-not-generation",
  "actual-asar-nano3-extreme-ratios-and-8k-prompt-parameters",
  "actual-asar-hd-processing-no-prompt-and-pure-metadata-8k-gates",
  "actual-asar-protocol-selection-preserves-audit-and-controls-without-post-send-fallback",
  "actual-service-worker-one-active-acceptance-query-persists-all-original-images",
  "actual-service-unknown-active-create-never-replays-or-falls-back",
  "actual-sqlite-reopen-retains-exact-active-receipt-and-all-original-results",
]);
export const modelUpdateNativePackagedModules = Object.freeze([
  "main/official-mcp/generation-catalog-source.js", "main/official-mcp/generation-model-adapter.js", "main/official-mcp/plan.js",
  "main/official-mcp/image-upscale.js", "main/official-mcp/generation-protocol.js", "core/database.js", "core/service.js", "core/paths.js",
  "main/official-mcp/service.js", "main/job-worker.js",
]);
const hashFile = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
export function modelUpdateNativeProbeEnvironment(temporary, inherited = process.env) {
  assert(path.isAbsolute(temporary));
  const env = { ELECTRON_RUN_AS_NODE: "1", PATH: "", TEMP: temporary, TMP: temporary, TMPDIR: temporary };
  for (const key of ["SystemRoot", "WINDIR"]) if (inherited[key]) env[key] = inherited[key];
  return env;
}
export function assertReviewedModelUpdateNativeFixture(file, reviewed = reviewedModelUpdateNativeFixtureSha256) {
  assert(typeof reviewed === "string" && /^[a-f0-9]{64}$/.test(reviewed), "New model update native fixture has not been independently reviewed and pinned");
  const stat = fs.lstatSync(file); assert(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1);
  assert.equal(hashFile(file), reviewed, "Reviewed model update native fixture changed"); return reviewed;
}
export function assertModelUpdateNativeReport(value, electronVersion) {
  assert.equal(value.ok, true); assert.equal(value.kind, "model-update-packaged-native-probe");
  assert.equal(value.version, "1.0.13"); assert.equal(value.sourceBaselineVersion, "1.0.14"); assert.equal(value.electronVersion, electronVersion);
  for (const key of ["actualPackagedAsarModules", "sqliteOpenedAndReopened", "syntheticInputsOnly", "compatibilityIsNotGenerationVerification"]) assert.equal(value[key], true);
  for (const key of ["originalProductionMainStarted", "productionProfileAccessed", "credentialModulesLoaded"]) assert.equal(value[key], false);
  for (const key of ["networkRequests", "subprocesses", "workers", "uploads", "realGenerations", "portraitRegistrations", "syntheticLegacyCreateCalls"]) assert.equal(value[key], 0);
  assert.equal(value.catalogModelCount, 58); assert.equal(value.catalogCompatibleCount, 58); assert.equal(value.originalResultCount, 2);
  assert.equal(value.syntheticCreateCalls, 2); assert.equal(value.syntheticAcceptedCreateCalls, 1); assert.equal(value.syntheticUnknownCreateCalls, 1);
  assert.equal(value.syntheticTaskStatusQueries, 1); assert.equal(value.dimensionChecks, "pure-metadata-no-image-decode");
  assert.equal(value.embeddedDeclarationsSha256, modelUpdateEmbeddedDeclarationsSha256);
  assert.deepEqual(value.packagedModules, modelUpdateNativePackagedModules); assert.deepEqual(value.checks, modelUpdateNativeChecks);
  return value;
}

export async function verifyModelUpdateNative() {
  assert.equal(process.platform, "win32");
  const fixture = path.join(repository, modelUpdateNativeFixturePath), fixtureSha256 = assertReviewedModelUpdateNativeFixture(fixture);
  // Lazy import keeps static verifier tests independent of candidate creation.
  // The new builder must pass its OWN source/base review; no old grant is used.
  const { artifactRoot, candidateRoot, compiledRoot, candidateVersion, sourceBaselineVersion, manifestPath, verifyCandidate }
    = await import("./packaging/local-official-model-update-20261223.mjs");
  assert.equal(candidateVersion, "1.0.13"); assert.equal(sourceBaselineVersion, "1.0.14");
  const proof = await verifyCandidate();
  const archive = path.join(candidateRoot, "resources/app.asar"), executable = path.join(candidateRoot, "心影Pro.exe");
  const manifestSha256 = hashFile(manifestPath), manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const assertProgram = () => {
    assert.equal(hashFile(manifestPath), manifestSha256, "Selected model candidate manifest changed");
    for (const name of ["resources/app.asar", "心影Pro.exe"])
      assert.equal(hashFile(path.join(candidateRoot, name)), manifest.candidateInventory.find(item => item.path === name)?.sha256);
  };
  assertProgram();
  const electronVersion = JSON.parse(fs.readFileSync(path.join(compiledRoot, "package-lock.json"), "utf8")).packages["node_modules/electron"].version;
  const temporaryParent = fs.realpathSync.native(os.tmpdir()), prefix = "xinying-model-update-native-";
  const temporary = fs.mkdtempSync(path.join(temporaryParent, prefix)); let native;
  try {
    const result = await promisify(execFile)(executable, [fixture, archive, temporary, candidateVersion, sourceBaselineVersion], {
      cwd: temporary, env: modelUpdateNativeProbeEnvironment(temporary), windowsHide: true, timeout: 120_000, maxBuffer: 1024 * 1024,
    });
    native = assertModelUpdateNativeReport(JSON.parse(result.stdout.trim()), electronVersion);
  } finally {
    const real = fs.realpathSync.native(temporary), stat = fs.lstatSync(temporary);
    assert(stat.isDirectory() && !stat.isSymbolicLink()); assert.equal(path.dirname(real), temporaryParent); assert(path.basename(real).startsWith(prefix));
    await fs.promises.rm(real, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
  assertProgram(); assertReviewedModelUpdateNativeFixture(fixture, fixtureSha256);
  const report = { ok: true, kind: "model-update-candidate-native-acceptance", checkedAt: new Date().toISOString(), candidateVersion, sourceBaselineVersion,
    selectedPackage: candidateRoot, electronVersion, fixtureSha256, manifestSha256, sourceInventorySha256: proof.sourceInventorySha256, native,
    productionProfileAccessed: false, realOnlineGenerationTested: false, installed: false, launchedProductionMain: false, published: false };
  const reportPath = path.join(artifactRoot, "candidate-model-update-native-acceptance.json");
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + "\n", { flag: "wx" }); return { ...report, reportPath };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { assert.equal(process.argv.length, 3); assert.equal(process.argv[2], "--candidate"); console.log(JSON.stringify(await verifyModelUpdateNative(), null, 2)); }
  catch (error) { console.error(error.stack); process.exitCode = 1; }
}
