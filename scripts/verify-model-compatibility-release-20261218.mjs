import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import * as asar from "@electron/asar";
import { packagedLayout } from "./packaging/package-layout.mjs";
import { assertReleaseEvidence as assertHistoricalEvidence, verifyVideoReferenceCompiledFiles } from "./verify-video-reference-release-20261218.mjs";
import { releaseProbeEnvironment, verifyReleaseSemverPackages } from "./verify-material-detail-release-20261217.mjs";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const expectedReleaseVersion = "1.0.12";
export const releaseEvidence = Object.freeze({
  "scripts/fixtures/model-compatibility-material-detail-release-20261218.cjs": "b742b28163d3d9b7ac8fc87a8f1282e5dec7c7cd6a33c4d68f9710a3a6c63f9d",
  "scripts/fixtures/model-compatibility-video-reference-release-20261218.cjs": "dec2ce1c76a8b4d053af3ff827d8dc37805e8b0365825a7fe756ceb9d36a38a6",
  "scripts/fixtures/model-compatibility-release-20261218.cjs": "89e4c9113c1abe2b8f434e8148d018846738f16bc339ff9a2456aed248942bcb",
  "tests/fixtures/official-generation-models-20261218.json": "e009b98dcb270fba1c3117e23848e9939fbbc83b2741bcbb4144dce4c34dca44",
  "tests/fixtures/official-generation-create-20261218.json": "bf57c10724c34d8e17a6c2239454dcb7703a21545b3e5024fa918a426ec3ce8b",
  "tests/fixtures/official-model-live-matrix-20261218.json": "b572f519f181d24b8b815aa49fe777aa6cf903a301a63ec7343f211cc9dd916c",
  "tests/fixtures/official-material-detail-capabilities-v1-20261218.json": "572f8bc89951541046ac23246dfa8fc00cbaa030d64cc4e622f209a2c45df6ff",
  "tests/fixtures/official-omnihuman-normalized-image-readback-20261218.json": "3a0e5d821a2f128d89d374dab792d40a792991545ba314d17c3fb90e0bf2e896",
});
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const hash = file => digest(fs.readFileSync(file));
const hashLarge = async file => { const value = createHash("sha256"); for await (const bytes of fs.createReadStream(file)) value.update(bytes); return value.digest("hex"); };
const normalized = value => value.replaceAll("\\", "/").replace(/^\/+/, "");
function ordinary(file, directory = false) {
  const info = fs.lstatSync(file);
  assert(!info.isSymbolicLink() && (directory ? info.isDirectory() : info.isFile()), "Linked/nonordinary release input rejected");
  assert.equal(fs.realpathSync(file).toLowerCase(), path.resolve(file).toLowerCase(), "Release input escapes its exact path");
}
function walk(root, prefix = "") {
  ordinary(root, true);
  return fs.readdirSync(root, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).flatMap(entry => {
    const file = path.join(root, entry.name), name = prefix ? `${prefix}/${entry.name}` : entry.name;
    assert(!entry.isSymbolicLink(), "Linked compiled input rejected");
    if (entry.isDirectory()) return walk(file, name);
    ordinary(file); return [name];
  });
}
export function assertCurrentReleaseApproval(release) {
  assert.equal(release.version, expectedReleaseVersion, "Only separately audited 1.0.12 model compatibility release is accepted");
  for (const field of ["formalReleaseApproved", "publicationAuthorized", "localReplacementAuthorized", "modelCompatibilitySourceRepairVerified", "completeSourceInventoryVerified"]) assert.equal(release[field], true, field);
  assert.equal(release.currentSourceFiles, 544);
}
export function assertCurrentReleaseIdentity(metadata, localPreview, release) {
  assertCurrentReleaseApproval(release); assert.equal(localPreview, false, "Production identity required; no acceptance bootstrap");
  assert.equal(metadata.version, expectedReleaseVersion); assert.equal(metadata.name, "xinying-director"); assert.equal(metadata.main, "dist-electron/main/main.js");
  assert(!Object.keys(metadata).some(key => /preview|synthetic|fixture|validation/i.test(key)), "Acceptance metadata is not a release");
}
export function assertReleaseEvidence(root = repository) {
  assertHistoricalEvidence(root);
  for (const [name, expected] of Object.entries(releaseEvidence)) { const file = path.join(root, name); ordinary(file); assert.equal(hash(file), expected, `Fixed model release evidence changed: ${name}`); }
  for (const [before, after] of [["video-reference-material-detail-release-20261218.cjs", "model-compatibility-material-detail-release-20261218.cjs"],
    ["video-reference-release-20261218.cjs", "model-compatibility-video-reference-release-20261218.cjs"]]) {
    const historical = fs.readFileSync(path.join(root, "scripts/fixtures", before));
    const current = fs.readFileSync(path.join(root, "scripts/fixtures", after));
    const oldAssertion = 'assert.equal(expectedVersion, "1.0.11");', newAssertion = 'assert.equal(expectedVersion, "1.0.12");';
    const text = current.toString("utf8"); assert.equal(text.split(newAssertion).length, 2); assert(!text.includes(oldAssertion));
    assert(Buffer.from(text.replace(newAssertion, oldAssertion)).equals(historical), "New literal historical probe differs beyond exact version assertion");
  }
  return { ...releaseEvidence };
}
/** Compare every current main/CLI/shared compiled module and renderer asset,
 * not just an old release's narrower changed-file subset. */
export function verifyModelCompatibilityCompiledFiles(archive, compiledRoot = repository) {
  const historical = verifyVideoReferenceCompiledFiles(archive, compiledRoot);
  const expected = [...walk(path.join(compiledRoot, "dist-electron")).map(name => `dist-electron/${name}`), ...walk(path.join(compiledRoot, "dist")).map(name => `dist/${name}`)].sort();
  const names = asar.listPackage(archive).map(normalized);
  assert.equal(new Set(names.map(name => name.toLowerCase())).size, names.length, "Case-colliding archive inputs rejected");
  const actual = names.filter(name => name.startsWith("dist-electron/") || name.startsWith("dist/")).filter(name => !asar.statFile(archive, path.normalize(name), false).files).sort();
  assert.deepEqual(actual, expected, "Complete compiled model release inventory differs");
  const inventory = expected.map(name => {
    const info = asar.statFile(archive, path.normalize(name), false); assert(!info.files && !info.link && !info.unpacked && !info.executable, `Nonordinary compiled model release module: ${name}`);
    const file = path.join(compiledRoot, ...name.split("/")); ordinary(file);
    const bytes = asar.extractFile(archive, path.normalize(name)), sha256 = digest(bytes); assert.equal(sha256, hash(file), `Stale compiled model release module: ${name}`);
    return { path: name, bytes: bytes.length, sha256 };
  });
  return { ...historical, completeCompiledFilesVerified: inventory.length, completeCompiledInventorySha256: digest(JSON.stringify(inventory)) };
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
export async function verifyModelCompatibilityRelease(target) {
  // New complete source/publication authorization is checked before the selected
  // candidate is read or any package executable is launched.
  const { auditCurrentReleasePackageTransition } = await import("./qa/release-model-compatibility-version-transition-20261218.mjs");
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
  const materialDetail = await inTemporary("xinying-material-detail-release-", temporary => invoke("scripts/fixtures/model-compatibility-material-detail-release-20261218.cjs",
    [path.join(repository, "tests/fixtures/official-material-detail-20261217.json")], temporary));
  assert.equal(materialDetail.checks.length, 7); assert.equal(materialDetail.sqliteOpenedAndReopened, true); assert.equal(materialDetail.patchedUpdaterSemverVerified, true);
  assert.equal(materialDetail.updaterSemverVersion, "7.8.6"); assert.equal(materialDetail.portraitRegistrations, 0); assert.equal(materialDetail.workers, 0);
  const materialLibrary = await inTemporary("xinying-packaged-material-library-", temporary => invoke("scripts/fixtures/current-packaged-material-library.cjs",
    [path.join(repository, "tests/fixtures/official-material-list-20261216.json"), path.join(repository, "tests/fixtures/official-session-material-membership-20261216.json")], temporary));
  for (const field of ["numberedProjectPagination", "exactSessionMaterialIds", "allSessionOutputsIncluded", "attachmentsAndOtherSessionAssetsExcluded", "projectMembershipLocatedOnSecondPage", "incompleteHistoryRejected", "immutableOfficialDeclarations"]) assert.equal(materialLibrary[field], true);
  assert.equal(materialLibrary.workerStarted, false);
  const videoReference = await inTemporary("xinying-video-reference-release-", temporary => invoke("scripts/fixtures/model-compatibility-video-reference-release-20261218.cjs", [], temporary));
  assert.equal(videoReference.checks.length, 6); assert.equal(videoReference.sqliteOpenedAndReopened, true); assert.equal(videoReference.syntheticReviewIntentCount, 1);
  assert.equal(videoReference.actualOfficialReviewApproved, false); assert.equal(videoReference.portraitRegistrations, 0); assert.equal(videoReference.workers, 0);
  const modelCompatibility = await inTemporary("xinying-model-compatibility-release-", temporary => invoke("scripts/fixtures/model-compatibility-release-20261218.cjs", [path.join(repository, "tests/fixtures")], temporary));
  assert.equal(modelCompatibility.kind, "model-compatibility-release-packaged-module-acceptance"); assert.equal(modelCompatibility.checks.length, 7);
  for (const field of ["declaredModelCount", "plannedModelCount", "observedResultModelCount"]) assert.equal(modelCompatibility[field], 49);
  assert.equal(modelCompatibility.readyArtifactCount, 56); assert.equal(modelCompatibility.immutableFixtures, true); assert.equal(modelCompatibility.syntheticPlans, true);
  assert.equal(modelCompatibility.realOnlineGenerationTested, false); assert.equal(modelCompatibility.portraitRegistrations, 0); assert.equal(modelCompatibility.workers, 0);
  assert.equal(await hashLarge(archive), archiveSha256); assert.equal(await hashLarge(executable), executableSha256); assert.deepEqual(assertReleaseEvidence(), evidence);
  return { ok: true, kind: "model-compatibility-release-package-acceptance", packagedVersion: expectedReleaseVersion, selectedPackage: target,
    actualPackagedElectron: true, electronVersion, archiveSha256, executableSha256, ...compiled, evidence, packagedSemver,
    sourceReleaseProofVerified: true, modelCompatibilitySourceRepairVerified: true, completeSourceInventoryVerified: true,
    historicalModelReleaseFixturesOnlyVersionChanged: true, unchangedHistoricalMaterialLibraryFixtureExecuted: true, materialDetail, materialLibrary, videoReference, modelCompatibility,
    originalProductionMainStarted: false, productionProfileAccessed: false, networkRequests: 0, uploads: 0, realGenerations: 0, portraitRegistrations: 0,
    installedOrPublished: false, realOnlineGenerationTested: false, testedPlatform: process.platform, testedArch: process.arch };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { assert.equal(process.argv.length, 3, "Usage: node scripts/verify-model-compatibility-release-20261218.mjs <win-unpacked-or-app>"); console.log(JSON.stringify(await verifyModelCompatibilityRelease(process.argv[2]), null, 2)); }
  catch (error) { console.error(error.stack); process.exitCode = 1; }
}
