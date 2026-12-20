import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { packagedLayout } from "./packaging/package-layout.mjs";
import { assertReleaseEvidence as assertHistoricalEvidence, verifyModelCompatibilityCompiledFiles } from "./verify-model-display-name-release-20261220.mjs";
import { releaseProbeEnvironment, verifyReleaseSemverPackages } from "./verify-material-detail-release-20261217.mjs";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const expectedReleaseVersion = "1.0.14";
export { verifyModelCompatibilityCompiledFiles };
export const releaseEvidence = Object.freeze({
  "scripts/fixtures/video-authorization-legacy-material-detail-release-20261220.cjs": "58602241e232e08b34d1d4a967d6ad3087051bef9a9c16065a22430aea7f161f",
  "scripts/fixtures/video-authorization-legacy-video-reference-release-20261220.cjs": "492abb2c4f545637dcb6438a3d7ff1d9c809f273c27d8c914a6357524f363e09",
  "scripts/fixtures/video-authorization-legacy-model-compatibility-release-20261220.cjs": "58c02aea4519e6853eddf3c97dd696c19244b62378247be36726f5b0f2818554",
  "scripts/fixtures/video-authorization-legacy-model-display-name-release-20261220.cjs": "3e9e3918941e9457aae4044a7c6d9d3371de25ef722cf78cfb1c8c69a51b7453",
  "scripts/fixtures/video-authorization-legacy-release-20261220.cjs": "7882e292930b547dc212981bf1ec48e3819d594830f519bf4913e24223c0da95",
  "scripts/fixtures/video-legacy-local-20261220.cjs": "cb136e0d3bd56f551c745a35c58944e33f515fb8c5b7d4619d0977160e1128e2"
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
  assert.equal(release.version, expectedReleaseVersion, "Only the separately approved 1.0.14 video-authorization legacy release is accepted");
  for (const field of ["formalReleaseApproved", "publicationAuthorized", "videoAuthorizationLegacySourceRepairVerified", "completeSourceInventoryVerified"]) assert.equal(release[field], true, field);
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
  for (const [name, expected] of Object.entries(releaseEvidence)) { const file = path.join(root, name); ordinary(file); assert.equal(hash(file), expected, `Fixed video-authorization release evidence changed: ${name}`); }
  for (const [before, after] of [
    [
      "model-display-name-material-detail-release-20261220.cjs",
      "video-authorization-legacy-material-detail-release-20261220.cjs"
    ],
    [
      "model-display-name-video-reference-release-20261220.cjs",
      "video-authorization-legacy-video-reference-release-20261220.cjs"
    ],
    [
      "model-display-name-model-compatibility-release-20261220.cjs",
      "video-authorization-legacy-model-compatibility-release-20261220.cjs"
    ],
    [
      "model-display-name-release-20261220.cjs",
      "video-authorization-legacy-model-display-name-release-20261220.cjs"
    ],
    [
      "video-legacy-local-20261220.cjs",
      "video-authorization-legacy-release-20261220.cjs"
    ]
  ]) {
    const historical = fs.readFileSync(path.join(root, "scripts/fixtures", before));
    const current = fs.readFileSync(path.join(root, "scripts/fixtures", after));
    const oldAssertion = 'assert.equal(expectedVersion, "1.0.13");', newAssertion = 'assert.equal(expectedVersion, "1.0.14");';
    const text = current.toString("utf8"); assert.equal(text.split(newAssertion).length, 2); assert(!text.includes(oldAssertion));
    assert(Buffer.from(text.replace(newAssertion, oldAssertion)).equals(historical), "Frozen release probes may differ only in the exact version literal");
  }
  return { ...releaseEvidence };
}
export function assertReleaseProbeReport(report, electronVersion, versionField = "packagedVersion") {
  assert(["packagedVersion", "version"].includes(versionField), "Only documented probe version fields are accepted");
  assert.equal(report.ok, true); assert.equal(report[versionField], expectedReleaseVersion); assert.equal(report.electronVersion, electronVersion);
  assert.equal(report.actualPackagedAsarModules, true); assert.equal(report.originalProductionMainStarted, false); assert.equal(report.productionProfileAccessed, false);
  for (const field of ["networkRequests", "subprocesses", "uploads", "realGenerations"]) assert.equal(report[field], 0, field);
}
export const expectedLegacyVideoChecks = Object.freeze([
  "packaged project/team parser ignores unconsumed display/template metadata, retains exact unique identities and explicit success codes",
  "packaged core creates one local early-authorization job for exact synthetic video bytes, not a generation or official review",
  "legacy metadata preflight failures are presented as unsent preflight, not official moderation rejection",
  "actual packaged SQLite closes and reopens; reads retain failure; fresh reference actions restore the same unsent job without a permanent retry ban",
  "unknown upload/registration, declared receipt, remote task IDs, cancellation and actual rejection never gain automatic retry permission",
  "packaged personal owner resolution requires explicit empty/null team and exact same-account project/group/workspace evidence",
  "packaged same-team aliases and missing owner evidence preserve the historical uncertain-write fence",
  "a fresh personal reference queues exactly one independent application without borrowing or changing the old team approval",
  "personal registration uses owner=user without team_id; personal query accepts only matching personal ownership and rejects a team receipt",
  "actual packaged SQLite reopens with personal and legacy jobs intact, without replaying or reviving write authority",
  "packaged fresh exact PRIVATE directory resolves a personal owner omitted by the deprecated team-only list, while the matching TEAM path remains exact",
  "packaged directory ownership requires raw PRIVATE or TEAM, explicit valid team identity and a nonempty group instead of inferring normalized missing fields",
  "packaged directory proof consumes complete contiguous pages with a server-clamped size and rejects partial, changed or excessive pagination",
  "packaged directory proof rejects duplicate project owners and context references within or across pages and never substitutes an unrelated project",
  "packaged PRIVATE and TEAM directory owners both require unique available same-account cached project, workspace, group, team and canonical URL anchors",
  "fresh directory helper failures expose bounded diagnostics and never mutate cached identities, legacy jobs, personal review state or generation authority",
  "packaged legacy metadata jobs without reference provenance survive actual SQLite reopen and status reads unchanged with no upload owner",
  "fresh exact same-byte reference guards adopt and resume the same legacy job and portrait, including a different file path without workbench references",
  "adoption preserves all frozen snapshot parameters and bytes and deduplicates queued reference actions without replacing the portrait or manufacturing approval",
  "revoking the new live guard stops adopted legacy authorization without a generation, official registration or inherited upload authority",
  "unknown writes, actual rejection, cancellation, missing consent and mismatched targets or model scopes cannot be adopted as fresh legacy reference authorization"
]);
export function assertLegacyVideoProbeReport(report, electronVersion) {
  assertReleaseProbeReport(report, electronVersion, "version");
  assert.equal(report.kind, "video-legacy-local-packaged-native-probe");
  assert.equal(report.sqliteOpenedAndReopened, true); assert.equal(report.syntheticMediaOnly, true);
  assert.equal(report.actualOfficialReviewApproved, false); assert.equal(report.portraitRegistrations, 0); assert.equal(report.workers, 0);
  assert.deepEqual(report.checks, expectedLegacyVideoChecks, "All exact legacy authorization cases must pass in the selected ASAR");
}
async function inTemporary(prefix, action) {
  const realpath = process.platform === "win32" ? fs.realpathSync.native : fs.realpathSync;
  const parent = realpath(os.tmpdir()), temporary = fs.mkdtempSync(path.join(parent, prefix));
  try { return await action(temporary); }
  finally { ordinary(temporary, true); const resolved = realpath(temporary); assert.equal(path.dirname(resolved), parent); assert(path.basename(resolved).startsWith(prefix)); await fs.promises.rm(resolved, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 }); }
}
export async function verifyVideoAuthorizationLegacyRelease(target) {
  assert(["win32", "darwin"].includes(process.platform), "Native release verification must run on the Windows or macOS build host");
  // Source, release authorization and all historical proof bytes are checked
  // before reading the selected candidate or executing its actual runtime.
  const { auditCurrentReleasePackageTransition } = await import("./qa/release-video-authorization-legacy-version-transition-20261220.mjs");
  const release = auditCurrentReleasePackageTransition(repository); assertCurrentReleaseApproval(release);
  const evidence = assertReleaseEvidence(); target = path.resolve(target); ordinary(target, true);
  const { executable, resources, archive, metadata, localPreview } = packagedLayout(target);
  ordinary(executable); ordinary(resources, true); ordinary(archive); assertCurrentReleaseIdentity(metadata, localPreview, release);
  const compiled = verifyModelCompatibilityCompiledFiles(archive), packagedSemver = verifyReleaseSemverPackages(archive);
  const archiveSha256 = await hashLarge(archive), executableSha256 = await hashLarge(executable);
  const electronVersion = JSON.parse(fs.readFileSync(path.join(repository, "package-lock.json"), "utf8")).packages["node_modules/electron"].version;
  const invoke = async (fixture, args, temporary, versionField = "packagedVersion") => {
    const result = await promisify(execFile)(executable, [path.join(repository, fixture), archive, ...args, temporary, expectedReleaseVersion],
      { cwd: temporary, env: releaseProbeEnvironment(temporary), windowsHide: true, timeout: 120_000, maxBuffer: 1024 * 1024 });
    const report = JSON.parse(result.stdout.trim()); assertReleaseProbeReport(report, electronVersion, versionField); return report;
  };
  const materialDetail = await inTemporary("xinying-material-detail-release-", temporary => invoke("scripts/fixtures/video-authorization-legacy-material-detail-release-20261220.cjs",
    [path.join(repository, "tests/fixtures/official-material-detail-20261217.json")], temporary));
  assert.equal(materialDetail.checks.length, 7); assert.equal(materialDetail.sqliteOpenedAndReopened, true); assert.equal(materialDetail.patchedUpdaterSemverVerified, true);
  assert.equal(materialDetail.updaterSemverVersion, "7.8.6"); assert.equal(materialDetail.portraitRegistrations, 0); assert.equal(materialDetail.workers, 0);
  const materialLibrary = await inTemporary("xinying-packaged-material-library-", temporary => invoke("scripts/fixtures/current-packaged-material-library.cjs",
    [path.join(repository, "tests/fixtures/official-material-list-20261216.json"), path.join(repository, "tests/fixtures/official-session-material-membership-20261216.json")], temporary));
  for (const field of ["numberedProjectPagination", "exactSessionMaterialIds", "allSessionOutputsIncluded", "attachmentsAndOtherSessionAssetsExcluded", "projectMembershipLocatedOnSecondPage", "incompleteHistoryRejected", "immutableOfficialDeclarations"]) assert.equal(materialLibrary[field], true);
  assert.equal(materialLibrary.workerStarted, false);
  const videoReference = await inTemporary("xinying-video-reference-release-", temporary => invoke("scripts/fixtures/video-authorization-legacy-video-reference-release-20261220.cjs", [], temporary));
  assert.equal(videoReference.checks.length, 6); assert.equal(videoReference.sqliteOpenedAndReopened, true); assert.equal(videoReference.syntheticReviewIntentCount, 1);
  assert.equal(videoReference.actualOfficialReviewApproved, false); assert.equal(videoReference.portraitRegistrations, 0); assert.equal(videoReference.workers, 0);
  const modelCompatibility = await inTemporary("xinying-model-compatibility-release-", temporary => invoke("scripts/fixtures/video-authorization-legacy-model-compatibility-release-20261220.cjs", [path.join(repository, "tests/fixtures")], temporary));
  assert.equal(modelCompatibility.kind, "model-compatibility-release-packaged-module-acceptance"); assert.equal(modelCompatibility.checks.length, 7);
  for (const field of ["declaredModelCount", "plannedModelCount", "observedResultModelCount"]) assert.equal(modelCompatibility[field], 49);
  assert.equal(modelCompatibility.readyArtifactCount, 56); assert.equal(modelCompatibility.immutableFixtures, true); assert.equal(modelCompatibility.syntheticPlans, true);
  assert.equal(modelCompatibility.realOnlineGenerationTested, false); assert.equal(modelCompatibility.portraitRegistrations, 0); assert.equal(modelCompatibility.workers, 0);
  const modelDisplayName = await inTemporary("xinying-model-display-name-release-", temporary => invoke("scripts/fixtures/video-authorization-legacy-model-display-name-release-20261220.cjs", [path.join(repository, "tests/fixtures")], temporary));
  assert.equal(modelDisplayName.kind, "model-display-name-release-packaged-module-acceptance"); assert.equal(modelDisplayName.checks.length, 7);
  assert.equal(modelDisplayName.declaredModelCount, 49); assert.equal(modelDisplayName.compatibleModelCount, 49); assert.equal(modelDisplayName.adapterRevision, 5);
  for (const field of ["immutableFixtures", "invalidDisplayMetadataRejected", "unknownAuditRejected", "lastGoodDraftProfilesRetained", "latestPendingStateNotPromoted",
    "failureSurvivesRestart", "recoveryVerified", "unavailableProfileRemoved", "scopeIsolationVerified", "unrelatedModelDoesNotBlockCurrentPlan", "invalidCurrentModelRejected"]) assert.equal(modelDisplayName[field], true, field);
  assert.equal(modelDisplayName.workers, 0); assert.equal(modelDisplayName.portraitRegistrations, 0); assert.equal(modelDisplayName.realOnlineGenerationTested, false);
  const legacyVideoAuthorization = await inTemporary("xinying-video-legacy-local-", temporary => invoke("scripts/fixtures/video-authorization-legacy-release-20261220.cjs", [], temporary, "version"));
  assertLegacyVideoProbeReport(legacyVideoAuthorization, electronVersion);
  assert.equal(await hashLarge(archive), archiveSha256); assert.equal(await hashLarge(executable), executableSha256); assert.deepEqual(assertReleaseEvidence(), evidence);
  return { ok: true, kind: "video-authorization-legacy-release-package-acceptance", packagedVersion: expectedReleaseVersion, selectedPackage: target,
    actualPackagedElectron: true, electronVersion, archiveSha256, executableSha256, ...compiled, evidence, packagedSemver,
    sourceReleaseProofVerified: true, videoAuthorizationLegacySourceRepairVerified: true, completeSourceInventoryVerified: true,
    historicalReleaseFixturesOnlyVersionChanged: true, legacyAuthorizationCasesVerified: expectedLegacyVideoChecks.length, unchangedHistoricalMaterialLibraryFixtureExecuted: true,
    materialDetail, materialLibrary, videoReference, modelCompatibility, modelDisplayName, legacyVideoAuthorization,
    originalProductionMainStarted: false, productionProfileAccessed: false, networkRequests: 0, uploads: 0, realGenerations: 0, portraitRegistrations: 0,
    installedOrPublished: false, localReplacementAuthorized: false, realOnlineGenerationTested: false, testedPlatform: process.platform, testedArch: process.arch };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { assert.equal(process.argv.length, 3, "Usage: node scripts/verify-video-authorization-legacy-release-20261220.mjs <win-unpacked-or-app>"); console.log(JSON.stringify(await verifyVideoAuthorizationLegacyRelease(process.argv[2]), null, 2)); }
  catch (error) { console.error(error.stack); process.exitCode = 1; }
}
