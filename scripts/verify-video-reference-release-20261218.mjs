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
import { releaseEvidence as historicalEvidence, assertReleaseEvidence as assertHistoricalEvidence,
  releaseProbeEnvironment, verifyReleaseCompiledFiles, verifyReleaseSemverPackages } from "./verify-material-detail-release-20261217.mjs";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const expectedReleaseVersion = "1.0.11";
export const releaseEvidence = Object.freeze({ ...historicalEvidence,
  "scripts/fixtures/video-reference-material-detail-release-20261218.cjs": "c7a9ccc10631c98c32769614c5ba910af02591792f332e751de2c8d38b34f2dc",
  "scripts/fixtures/video-reference-release-20261218.cjs": "11ead7402bf58514bfdf910432f3ca9a1dfc3c62fafb1c14ed363c6e39fd3ce9",
});
export const videoReferenceCompiledFiles = Object.freeze(["main/ai/full-access", "main/ai/generation-plan", "main/ai/ipc", "shared/ai-access"]
  .flatMap(name => [".js", ".js.map"].map(extension => `dist-electron/${name}${extension}`)).sort());
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const hash = file => digest(fs.readFileSync(file));
const hashLarge = async file => { const value = createHash("sha256"); for await (const bytes of fs.createReadStream(file)) value.update(bytes); return value.digest("hex"); };
const normalized = value => value.replaceAll("\\", "/").replace(/^\/+/, "");
function ordinary(file, directory = false) {
  const info = fs.lstatSync(file);
  assert(!info.isSymbolicLink() && (directory ? info.isDirectory() : info.isFile()), "Linked/nonordinary release input rejected");
  assert.equal(fs.realpathSync(file).toLowerCase(), path.resolve(file).toLowerCase(), "Release input escapes its exact path");
}
export function assertCurrentReleaseApproval(release) {
  assert.equal(release.version, expectedReleaseVersion, "Only the separately audited 1.0.11 reference-video release is accepted");
  for (const name of ["formalReleaseApproved", "publicationAuthorized", "videoReferenceSourceRepairVerified"]) assert.equal(release[name], true, name);
}
export function assertCurrentReleaseIdentity(metadata, localPreview, release) {
  assertCurrentReleaseApproval(release); assert.equal(localPreview, false, "Production identity required; no acceptance bootstrap");
  assert.equal(metadata.version, expectedReleaseVersion); assert.equal(metadata.name, "xinying-director");
  assert.equal(metadata.main, "dist-electron/main/main.js");
  assert(!Object.keys(metadata).some(key => /preview|synthetic|fixture|validation/i.test(key)), "Acceptance metadata is not a release");
}
export function assertReleaseEvidence(root = repository) {
  assertHistoricalEvidence(root);
  for (const [name, expected] of Object.entries(releaseEvidence)) {
    const file = path.join(root, name); ordinary(file); assert.equal(hash(file), expected, `Fixed release fixture/declaration bytes changed: ${name}`);
  }
  const previous = fs.readFileSync(path.join(root, "scripts/fixtures/material-detail-release-20261217.cjs"));
  const current = fs.readFileSync(path.join(root, "scripts/fixtures/video-reference-material-detail-release-20261218.cjs"));
  const before = 'assert.equal(expectedVersion, "1.0.10");', after = 'assert.equal(expectedVersion, "1.0.11");';
  const text = current.toString("utf8"); assert.equal(text.split(after).length, 2); assert(!text.includes(before));
  assert(Buffer.from(text.replace(after, before)).equals(previous), "Material probe differs beyond its separately authorized exact version assertion");
  return { ...releaseEvidence };
}
export function verifyVideoReferenceCompiledFiles(archive, compiledRoot = repository) {
  const historical = verifyReleaseCompiledFiles(archive, compiledRoot);
  const names = asar.listPackage(archive).map(normalized), expected = [...videoReferenceCompiledFiles];
  assert.equal(new Set(names.map(name => name.toLowerCase())).size, names.length, "Case-colliding archive inputs rejected");
  const actual = names.filter(name => expected.includes(name)).sort(); assert.deepEqual(actual, expected, "All current reference-video JS/maps are required");
  const inventory = expected.map(name => {
    const info = asar.statFile(archive, path.normalize(name), false);
    assert(!info.files && !info.link && !info.unpacked && !info.executable, `Nonordinary compiled reference-video module: ${name}`);
    const file = path.join(compiledRoot, ...name.split("/")); ordinary(file);
    const bytes = asar.extractFile(archive, path.normalize(name)), sha256 = digest(bytes);
    assert.equal(sha256, hash(file), `Stale compiled reference-video module: ${name}`);
    return { path: name, bytes: bytes.length, sha256 };
  });
  return { ...historical, videoReferenceCompiledFilesVerified: inventory.length, videoReferenceCompiledInventorySha256: digest(JSON.stringify(inventory)) };
}
export function assertReleaseProbeReport(report, electronVersion) {
  assert.equal(report.ok, true); assert.equal(report.packagedVersion, expectedReleaseVersion); assert.equal(report.electronVersion, electronVersion);
  assert.equal(report.actualPackagedAsarModules, true); assert.equal(report.originalProductionMainStarted, false); assert.equal(report.productionProfileAccessed, false);
  for (const name of ["networkRequests", "subprocesses", "uploads", "realGenerations"]) assert.equal(report[name], 0);
}
async function inTemporary(prefix, action) {
  const parent = fs.realpathSync(os.tmpdir()), temporary = fs.mkdtempSync(path.join(parent, prefix));
  try { return await action(temporary); }
  finally {
    ordinary(temporary, true); const resolved = fs.realpathSync(temporary);
    assert.equal(path.dirname(resolved), parent); assert(path.basename(resolved).startsWith(prefix));
    await fs.promises.rm(resolved, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
  }
}
export async function verifyVideoReferenceRelease(target) {
  // No selected package is read or executed before its new explicit approval.
  const { auditCurrentReleasePackageTransition } = await import("./qa/release-video-reference-version-transition-20261218.mjs");
  const release = auditCurrentReleasePackageTransition(repository); assertCurrentReleaseApproval(release);
  const evidence = assertReleaseEvidence();
  target = path.resolve(target); ordinary(target, true);
  const { executable, resources, archive, metadata, localPreview } = packagedLayout(target);
  ordinary(executable); ordinary(resources, true); ordinary(archive); assertCurrentReleaseIdentity(metadata, localPreview, release);
  const compiled = verifyVideoReferenceCompiledFiles(archive), packagedSemver = verifyReleaseSemverPackages(archive);
  const archiveSha256 = await hashLarge(archive), executableSha256 = await hashLarge(executable);
  const electronVersion = JSON.parse(fs.readFileSync(path.join(repository, "package-lock.json"), "utf8")).packages["node_modules/electron"].version;
  const invoke = async (fixture, args, temporary) => {
    const result = await promisify(execFile)(executable, [path.join(repository, fixture), archive, ...args, temporary, expectedReleaseVersion],
      { cwd: temporary, env: releaseProbeEnvironment(temporary), windowsHide: true, timeout: 120_000, maxBuffer: 1024 * 1024 });
    const report = JSON.parse(result.stdout.trim()); assertReleaseProbeReport(report, electronVersion); return report;
  };
  const materialDetail = await inTemporary("xinying-material-detail-release-", temporary => invoke(
    "scripts/fixtures/video-reference-material-detail-release-20261218.cjs", [path.join(repository, "tests/fixtures/official-material-detail-20261217.json")], temporary));
  assert.equal(materialDetail.kind, "material-detail-release-packaged-module-acceptance"); assert.equal(materialDetail.checks.length, 7);
  assert.equal(materialDetail.syntheticSQLite, true); assert.equal(materialDetail.sqliteOpenedAndReopened, true);
  assert.equal(materialDetail.workers, 0); assert.equal(materialDetail.portraitRegistrations, 0);
  assert.equal(materialDetail.patchedUpdaterSemverVerified, true); assert.equal(materialDetail.updaterSemverVersion, "7.8.6");
  assert.equal(materialDetail.updaterSemverSharesRoot, true); assert.equal(materialDetail.removedUpdaterNestedSemverAbsent, true);
  const materialLibrary = await inTemporary("xinying-packaged-material-library-", temporary => invoke(
    "scripts/fixtures/current-packaged-material-library.cjs", [path.join(repository, "tests/fixtures/official-material-list-20261216.json"),
      path.join(repository, "tests/fixtures/official-session-material-membership-20261216.json")], temporary));
  for (const name of ["numberedProjectPagination", "exactSessionMaterialIds", "allSessionOutputsIncluded", "attachmentsAndOtherSessionAssetsExcluded",
    "projectMembershipLocatedOnSecondPage", "incompleteHistoryRejected", "immutableOfficialDeclarations"]) assert.equal(materialLibrary[name], true);
  assert.equal(materialLibrary.workerStarted, false);
  const videoReference = await inTemporary("xinying-video-reference-release-", temporary => invoke(
    "scripts/fixtures/video-reference-release-20261218.cjs", [], temporary));
  assert.equal(videoReference.kind, "video-reference-release-packaged-module-acceptance"); assert.equal(videoReference.checks.length, 6);
  assert.equal(videoReference.syntheticSQLite, true); assert.equal(videoReference.sqliteOpenedAndReopened, true);
  assert.equal(videoReference.syntheticReviewIntentCount, 1); assert.equal(videoReference.realOfficialReviewTested, false);
  assert.equal(videoReference.actualOfficialReviewApproved, false); assert.equal(videoReference.workers, 0); assert.equal(videoReference.portraitRegistrations, 0);
  assert.equal(await hashLarge(archive), archiveSha256); assert.equal(await hashLarge(executable), executableSha256);
  assert.deepEqual(assertReleaseEvidence(), evidence);
  return { ok: true, kind: "video-reference-release-package-acceptance", packagedVersion: expectedReleaseVersion, selectedPackage: target,
    actualPackagedElectron: true, electronVersion, archiveSha256, executableSha256, ...compiled, evidence,
    sourceReleaseProofVerified: true, videoReferenceSourceRepairVerified: true, historicalMaterialDetailFixtureOnlyVersionChanged: true,
    unchangedHistoricalMaterialLibraryFixtureExecuted: true, materialDetail, materialLibrary, videoReference, packagedSemver,
    originalProductionMainStarted: false, productionProfileAccessed: false, networkRequests: 0, uploads: 0, realGenerations: 0, portraitRegistrations: 0,
    installedOrPublished: false, realOnlineGenerationTested: false, realOfficialVideoReviewTested: false,
    testedPlatform: process.platform, testedArch: process.arch };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { assert.equal(process.argv.length, 3, "Usage: node scripts/verify-video-reference-release-20261218.mjs <win-unpacked-or-app>"); console.log(JSON.stringify(await verifyVideoReferenceRelease(process.argv[2]), null, 2)); }
  catch (error) { console.error(error.stack); process.exitCode = 1; }
}
