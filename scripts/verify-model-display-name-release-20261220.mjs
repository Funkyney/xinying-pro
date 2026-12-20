import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { packagedLayout } from "./packaging/package-layout.mjs";
import { assertReleaseEvidence as assertHistoricalEvidence, verifyModelCompatibilityCompiledFiles } from "./verify-model-compatibility-release-20261218.mjs";
import { releaseProbeEnvironment, verifyReleaseSemverPackages } from "./verify-material-detail-release-20261217.mjs";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const expectedReleaseVersion = "1.0.13";
export { verifyModelCompatibilityCompiledFiles };
export const releaseEvidence = Object.freeze({
  "scripts/fixtures/model-display-name-material-detail-release-20261220.cjs": "11e1a94f5e29129801da515ca0ba9873dbc39e15175b955cb3457d74970946a1",
  "scripts/fixtures/model-display-name-video-reference-release-20261220.cjs": "686b22df4a1673614ff7379a4c4ed4d6321b74376a92ff2f73fad3a63640eac7",
  "scripts/fixtures/model-display-name-model-compatibility-release-20261220.cjs": "43c05aa6d654679e6303a1a2f24fbf96b2cc07cc1ee225d68501b24da23593b7",
  "scripts/fixtures/model-display-name-release-20261220.cjs": "d8fe1f1679f06ff1c4e8606305933588da5ac2fb5739e3e892c2329a7544a75e",
  "tests/fixtures/official-model-display-name-20261219.json": "3c335cb2e7cf08239549c315cb1069b660c052dfad8cf4988f37962a7191a176",
  "tests/fixtures/official-generation-create-20261219.json": "bf57c10724c34d8e17a6c2239454dcb7703a21545b3e5024fa918a426ec3ce8b",
});
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const hash = file => digest(fs.readFileSync(file));
const hashLarge = async file => { const value = createHash("sha256"); for await (const bytes of fs.createReadStream(file)) value.update(bytes); return value.digest("hex"); };
function ordinary(file, directory = false) {
  const info = fs.lstatSync(file);
  assert(!info.isSymbolicLink() && (directory ? info.isDirectory() : info.isFile()), "Linked/nonordinary release input rejected");
  assert.equal(fs.realpathSync(file).toLowerCase(), path.resolve(file).toLowerCase(), "Release input escapes its exact path");
}
export function assertCurrentReleaseApproval(release) {
  assert.equal(release.version, expectedReleaseVersion, "Only the separately approved 1.0.13 model display-name release is accepted");
  for (const field of ["formalReleaseApproved", "publicationAuthorized", "modelDisplayNameSourceRepairVerified", "completeSourceInventoryVerified"]) assert.equal(release[field], true, field);
  assert.equal(release.localReplacementAuthorized, false, "This publication approval does not authorize another local replacement");
  assert.equal(release.currentSourceFiles, 544);
}
export function assertCurrentReleaseIdentity(metadata, localPreview, release) {
  assertCurrentReleaseApproval(release); assert.equal(localPreview, false, "Production identity required; no acceptance bootstrap");
  assert.equal(metadata.version, expectedReleaseVersion); assert.equal(metadata.name, "xinying-director"); assert.equal(metadata.main, "dist-electron/main/main.js");
  assert(!Object.keys(metadata).some(key => /preview|synthetic|fixture|validation/i.test(key)), "Acceptance metadata is not a release");
}
export function assertReleaseEvidence(root = repository) {
  assertHistoricalEvidence(root);
  for (const [name, expected] of Object.entries(releaseEvidence)) { const file = path.join(root, name); ordinary(file); assert.equal(hash(file), expected, `Fixed display-name release evidence changed: ${name}`); }
  for (const [before, after] of [
    ["model-compatibility-material-detail-release-20261218.cjs", "model-display-name-material-detail-release-20261220.cjs"],
    ["model-compatibility-video-reference-release-20261218.cjs", "model-display-name-video-reference-release-20261220.cjs"],
    ["model-compatibility-release-20261218.cjs", "model-display-name-model-compatibility-release-20261220.cjs"],
  ]) {
    const historical = fs.readFileSync(path.join(root, "scripts/fixtures", before));
    const current = fs.readFileSync(path.join(root, "scripts/fixtures", after));
    const oldAssertion = 'assert.equal(expectedVersion, "1.0.12");', newAssertion = 'assert.equal(expectedVersion, "1.0.13");';
    const text = current.toString("utf8"); assert.equal(text.split(newAssertion).length, 2); assert(!text.includes(oldAssertion));
    assert(Buffer.from(text.replace(newAssertion, oldAssertion)).equals(historical), "Historical probes may differ only in the exact version literal");
  }
  return { ...releaseEvidence };
}
export function assertReleaseProbeReport(report, electronVersion) {
  assert.equal(report.ok, true); assert.equal(report.packagedVersion, expectedReleaseVersion); assert.equal(report.electronVersion, electronVersion);
  assert.equal(report.actualPackagedAsarModules, true); assert.equal(report.originalProductionMainStarted, false); assert.equal(report.productionProfileAccessed, false);
  for (const field of ["networkRequests", "subprocesses", "uploads", "realGenerations"]) assert.equal(report[field], 0, field);
}
async function inTemporary(prefix, action) {
  const realpath = process.platform === "win32" ? fs.realpathSync.native : fs.realpathSync;
  const parent = realpath(os.tmpdir()), temporary = fs.mkdtempSync(path.join(parent, prefix));
  try { return await action(temporary); }
  finally { ordinary(temporary, true); const resolved = realpath(temporary); assert.equal(path.dirname(resolved), parent); assert(path.basename(resolved).startsWith(prefix)); await fs.promises.rm(resolved, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 }); }
}
export async function verifyModelDisplayNameRelease(target) {
  // Source, release authorization and all historical proof bytes are checked
  // before reading the selected candidate or executing its actual runtime.
  const { auditCurrentReleasePackageTransition } = await import("./qa/release-model-display-name-version-transition-20261220.mjs");
  const release = auditCurrentReleasePackageTransition(repository); assertCurrentReleaseApproval(release);
  const evidence = assertReleaseEvidence(); target = path.resolve(target); ordinary(target, true);
  const { executable, resources, archive, metadata, localPreview } = packagedLayout(target);
  ordinary(executable); ordinary(resources, true); ordinary(archive); assertCurrentReleaseIdentity(metadata, localPreview, release);
  const compiled = verifyModelCompatibilityCompiledFiles(archive), packagedSemver = verifyReleaseSemverPackages(archive);
  const archiveSha256 = await hashLarge(archive), executableSha256 = await hashLarge(executable);
  const electronVersion = JSON.parse(fs.readFileSync(path.join(repository, "package-lock.json"), "utf8")).packages["node_modules/electron"].version;
  const invoke = async (fixture, args, temporary) => {
    const result = await promisify(execFile)(executable, [path.join(repository, fixture), archive, ...args, temporary, expectedReleaseVersion],
      { cwd: temporary, env: releaseProbeEnvironment(temporary), windowsHide: true, timeout: 120_000, maxBuffer: 1024 * 1024 });
    const report = JSON.parse(result.stdout.trim()); assertReleaseProbeReport(report, electronVersion); return report;
  };
  const materialDetail = await inTemporary("xinying-material-detail-release-", temporary => invoke("scripts/fixtures/model-display-name-material-detail-release-20261220.cjs",
    [path.join(repository, "tests/fixtures/official-material-detail-20261217.json")], temporary));
  assert.equal(materialDetail.checks.length, 7); assert.equal(materialDetail.sqliteOpenedAndReopened, true); assert.equal(materialDetail.patchedUpdaterSemverVerified, true);
  assert.equal(materialDetail.updaterSemverVersion, "7.8.6"); assert.equal(materialDetail.portraitRegistrations, 0); assert.equal(materialDetail.workers, 0);
  const materialLibrary = await inTemporary("xinying-packaged-material-library-", temporary => invoke("scripts/fixtures/current-packaged-material-library.cjs",
    [path.join(repository, "tests/fixtures/official-material-list-20261216.json"), path.join(repository, "tests/fixtures/official-session-material-membership-20261216.json")], temporary));
  for (const field of ["numberedProjectPagination", "exactSessionMaterialIds", "allSessionOutputsIncluded", "attachmentsAndOtherSessionAssetsExcluded", "projectMembershipLocatedOnSecondPage", "incompleteHistoryRejected", "immutableOfficialDeclarations"]) assert.equal(materialLibrary[field], true);
  assert.equal(materialLibrary.workerStarted, false);
  const videoReference = await inTemporary("xinying-video-reference-release-", temporary => invoke("scripts/fixtures/model-display-name-video-reference-release-20261220.cjs", [], temporary));
  assert.equal(videoReference.checks.length, 6); assert.equal(videoReference.sqliteOpenedAndReopened, true); assert.equal(videoReference.syntheticReviewIntentCount, 1);
  assert.equal(videoReference.actualOfficialReviewApproved, false); assert.equal(videoReference.portraitRegistrations, 0); assert.equal(videoReference.workers, 0);
  const modelCompatibility = await inTemporary("xinying-model-compatibility-release-", temporary => invoke("scripts/fixtures/model-display-name-model-compatibility-release-20261220.cjs", [path.join(repository, "tests/fixtures")], temporary));
  assert.equal(modelCompatibility.kind, "model-compatibility-release-packaged-module-acceptance"); assert.equal(modelCompatibility.checks.length, 7);
  for (const field of ["declaredModelCount", "plannedModelCount", "observedResultModelCount"]) assert.equal(modelCompatibility[field], 49);
  assert.equal(modelCompatibility.readyArtifactCount, 56); assert.equal(modelCompatibility.immutableFixtures, true); assert.equal(modelCompatibility.syntheticPlans, true);
  assert.equal(modelCompatibility.realOnlineGenerationTested, false); assert.equal(modelCompatibility.portraitRegistrations, 0); assert.equal(modelCompatibility.workers, 0);
  const modelDisplayName = await inTemporary("xinying-model-display-name-release-", temporary => invoke("scripts/fixtures/model-display-name-release-20261220.cjs", [path.join(repository, "tests/fixtures")], temporary));
  assert.equal(modelDisplayName.kind, "model-display-name-release-packaged-module-acceptance"); assert.equal(modelDisplayName.checks.length, 7);
  assert.equal(modelDisplayName.declaredModelCount, 49); assert.equal(modelDisplayName.compatibleModelCount, 49); assert.equal(modelDisplayName.adapterRevision, 5);
  for (const field of ["immutableFixtures", "invalidDisplayMetadataRejected", "unknownAuditRejected", "lastGoodDraftProfilesRetained", "latestPendingStateNotPromoted",
    "failureSurvivesRestart", "recoveryVerified", "unavailableProfileRemoved", "scopeIsolationVerified", "unrelatedModelDoesNotBlockCurrentPlan", "invalidCurrentModelRejected"]) assert.equal(modelDisplayName[field], true, field);
  assert.equal(modelDisplayName.workers, 0); assert.equal(modelDisplayName.portraitRegistrations, 0); assert.equal(modelDisplayName.realOnlineGenerationTested, false);
  assert.equal(await hashLarge(archive), archiveSha256); assert.equal(await hashLarge(executable), executableSha256); assert.deepEqual(assertReleaseEvidence(), evidence);
  return { ok: true, kind: "model-display-name-release-package-acceptance", packagedVersion: expectedReleaseVersion, selectedPackage: target,
    actualPackagedElectron: true, electronVersion, archiveSha256, executableSha256, ...compiled, evidence, packagedSemver,
    sourceReleaseProofVerified: true, modelDisplayNameSourceRepairVerified: true, completeSourceInventoryVerified: true,
    historicalReleaseFixturesOnlyVersionChanged: true, unchangedHistoricalMaterialLibraryFixtureExecuted: true,
    materialDetail, materialLibrary, videoReference, modelCompatibility, modelDisplayName,
    originalProductionMainStarted: false, productionProfileAccessed: false, networkRequests: 0, uploads: 0, realGenerations: 0, portraitRegistrations: 0,
    installedOrPublished: false, localReplacementAuthorized: false, realOnlineGenerationTested: false, testedPlatform: process.platform, testedArch: process.arch };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { assert.equal(process.argv.length, 3, "Usage: node scripts/verify-model-display-name-release-20261220.mjs <win-unpacked-or-app>"); console.log(JSON.stringify(await verifyModelDisplayNameRelease(process.argv[2]), null, 2)); }
  catch (error) { console.error(error.stack); process.exitCode = 1; }
}
