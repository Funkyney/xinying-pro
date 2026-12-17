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

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const expectedReleaseVersion = "1.0.10";
export const releaseEvidence = Object.freeze({
  "scripts/fixtures/material-detail-release-20261217.cjs": "017f65576687b1776f87482a7417f21f33392359f3b7aaa818000c00d454a6d2",
  "scripts/fixtures/current-packaged-material-library.cjs": "701eb048053454f2715e2c6be465e853ccdb367aad980a01a21692067ae043b3",
  "tests/fixtures/official-material-detail-20261217.json": "572f8bc89951541046ac23246dfa8fc00cbaa030d64cc4e622f209a2c45df6ff",
  "tests/fixtures/official-material-list-20261216.json": "74bd3148d93cece08fb4e00cd17186e035ab50b06a2b7d36e244992e2decd539",
  "tests/fixtures/official-session-material-membership-20261216.json": "4fe82f7cfc7792ec0b375e09dbd9ad352f504b7ecfafd4c127a7d929cd85255f",
});
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const hash = file => digest(fs.readFileSync(file));
const hashLarge = async file => {
  const result = createHash("sha256");
  for await (const bytes of fs.createReadStream(file)) result.update(bytes);
  return result.digest("hex");
};
const normalized = value => value.replaceAll("\\", "/").replace(/^\/+/, "");
function ordinary(file, directory = false) {
  const info = fs.lstatSync(file);
  assert(!info.isSymbolicLink() && (directory ? info.isDirectory() : info.isFile()), "Linked/nonordinary release package or fixture rejected");
  assert.equal(fs.realpathSync(file).toLowerCase(), path.resolve(file).toLowerCase(), "Release target resolves outside its exact path");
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
  assert.equal(release.version, expectedReleaseVersion, "Only the exact audited 1.0.10 material-detail release is accepted");
  assert.equal(release.formalReleaseApproved, true);
  assert.equal(release.publicationAuthorized, true);
  assert.equal(release.materialDetailSourceRepairVerified, true);
}
export function assertCurrentReleaseIdentity(metadata, localPreview, release) {
  assertCurrentReleaseApproval(release);
  assert.equal(localPreview, false, "Use the real production-identity release, never an acceptance bootstrap");
  assert.equal(metadata.version, expectedReleaseVersion, "Selected package must be the exact audited release");
  assert.equal(metadata.name, "xinying-director");
  assert.equal(metadata.main, "dist-electron/main/main.js");
  assert(!Object.keys(metadata).some(key => /preview|synthetic|fixture|validation/i.test(key)), "Release metadata contains an acceptance marker");
}
export function assertReleaseEvidence(root = repository) {
  for (const [name, expected] of Object.entries(releaseEvidence)) {
    const file = path.join(root, name); ordinary(file);
    assert.equal(hash(file), expected, `Fixed release fixture/declaration bytes changed: ${name}`);
  }
  return { ...releaseEvidence };
}
export function releaseProbeEnvironment(temporary, inherited = process.env) {
  assert(path.isAbsolute(temporary));
  const env = { ELECTRON_RUN_AS_NODE: "1", PATH: "", TEMP: temporary, TMP: temporary, TMPDIR: temporary };
  for (const name of ["SystemRoot", "WINDIR"]) if (inherited[name]) env[name] = inherited[name];
  return env;
}
export function verifyReleaseCompiledFiles(archive, compiledRoot = repository) {
  ordinary(archive);
  const backend = ["native-material-constraints", "request-contract", "service", "uploaded-material"]
    .flatMap(name => [".js", ".js.map"].map(extension => `dist-electron/main/official-mcp/${name}${extension}`));
  const renderer = walk(path.join(compiledRoot, "dist")).map(name => `dist/${name}`);
  assert(renderer.includes("dist/index.html"), "Current renderer compilation is missing dist/index.html");
  const expected = [...backend, ...renderer].sort(), actual = [];
  const names = asar.listPackage(archive).map(normalized);
  assert.equal(new Set(names.map(name => name.toLowerCase())).size, names.length, "Case-colliding archive paths rejected");
  for (const name of names.filter(name => backend.includes(name) || name.startsWith("dist/"))) {
    const info = asar.statFile(archive, path.normalize(name), false);
    assert(!info.link && !info.unpacked && !info.executable, `Unexpected compiled archive flags: ${name}`);
    if (!info.files) actual.push(name);
  }
  assert.deepEqual(actual.sort(), expected, "Packaged renderer/backend file set must exactly match this release compilation");
  const inventory = expected.map(name => {
    const file = path.join(compiledRoot, ...name.split("/")); ordinary(file);
    const bytes = asar.extractFile(archive, path.normalize(name)), sha256 = digest(bytes);
    assert.equal(sha256, hash(file), `Stale compiled release file: ${name}`);
    return { path: name, bytes: bytes.length, sha256 };
  });
  return { compiledFilesVerified: inventory.length, rendererFilesVerified: renderer.length, backendFilesVerified: backend.length,
    compiledInventorySha256: digest(JSON.stringify(inventory)) };
}
export function verifyReleaseSemverPackages(archive) {
  ordinary(archive);
  const names = asar.listPackage(archive).map(normalized);
  assert(!names.some(name => /(?:^|\/)node_modules\/app-builder-lib(?:\/|$)/.test(name)),
    "Build-only app-builder-lib must not be shipped in the production runtime");
  assert(!names.some(name => name === "node_modules/electron-updater/node_modules/semver"
    || name.startsWith("node_modules/electron-updater/node_modules/semver/")),
    "Removed updater semver lock node survived in the actual release package");
  // Inspect actual package-root manifests by identity, including npm aliases;
  // a renamed stale semver directory must not evade the runtime check.
  const manifests = names.filter(name => /(?:^|\/)node_modules\/(?:@[^/]+\/)?[^/]+\/package\.json$/.test(name)).sort().flatMap(name => {
    const info = asar.statFile(archive, path.normalize(name), false);
    assert(!info.files && !info.link, `Nonordinary packaged dependency manifest: ${name}`);
    const metadata = JSON.parse(asar.extractFile(archive, path.normalize(name)).toString("utf8"));
    assert.notEqual(metadata.name, "app-builder-lib", `Build-only app-builder-lib must not be shipped under an alias: ${name}`);
    if (metadata.name !== "semver") return [];
    assert(!info.unpacked, `Unexpected unpacked semver manifest: ${name}`);
    assert.equal(typeof metadata.version, "string");
    assert.notEqual(metadata.version, "7.7.4", `Vulnerable semver 7.7.4 remains in production runtime: ${name}`);
    return [{ path: name, version: metadata.version }];
  });
  assert.equal(manifests.find(item => item.path === "node_modules/semver/package.json")?.version, "7.8.6",
    "Actual release runtime must contain the exact patched root semver");
  return { packagedSemverManifestsVerified: manifests.length, manifests, packagedSemver774Absent: true,
    removedUpdaterNestedSemverAbsent: true, buildOnlyAppBuilderLibAbsent: true };
}
async function inTemporary(prefix, action) {
  const parent = fs.realpathSync(os.tmpdir()), temporary = fs.mkdtempSync(path.join(parent, prefix));
  try { return await action(temporary); }
  finally {
    ordinary(temporary, true);
    const resolved = fs.realpathSync(temporary);
    assert.equal(path.dirname(resolved), parent); assert(path.basename(resolved).startsWith(prefix));
    await fs.promises.rm(resolved, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
  }
}
export function assertReleaseProbeReport(report, electronVersion) {
  assert.equal(report.ok, true); assert.equal(report.packagedVersion, expectedReleaseVersion);
  assert.equal(report.electronVersion, electronVersion);
  assert.equal(report.actualPackagedAsarModules, true);
  assert.equal(report.originalProductionMainStarted, false); assert.equal(report.productionProfileAccessed, false);
  for (const name of ["networkRequests", "subprocesses", "uploads", "realGenerations"]) assert.equal(report[name], 0);
}
export async function verifyMaterialDetailRelease(target) {
  // The new source/package proof is mandatory BEFORE reading or executing any
  // selected release package. Historical repair-only gates remain unchanged.
  const { auditCurrentReleasePackageTransition } = await import("./qa/release-material-detail-version-transition-20261217.mjs");
  const release = auditCurrentReleasePackageTransition(repository);
  assertCurrentReleaseApproval(release);
  const evidence = assertReleaseEvidence();
  target = path.resolve(target); ordinary(target, true);
  const { executable, resources, archive, metadata, localPreview } = packagedLayout(target);
  ordinary(resources, true); ordinary(executable); ordinary(archive);
  assertCurrentReleaseIdentity(metadata, localPreview, release);
  const compiled = verifyReleaseCompiledFiles(archive);
  const packagedSemver = verifyReleaseSemverPackages(archive);
  const archiveSha256 = await hashLarge(archive), executableSha256 = await hashLarge(executable);
  const electronVersion = JSON.parse(fs.readFileSync(path.join(repository, "package-lock.json"), "utf8")).packages["node_modules/electron"].version;
  const invoke = async (fixture, args, temporary) => {
    const result = await promisify(execFile)(executable, [path.join(repository, fixture), archive, ...args, temporary, expectedReleaseVersion],
      { cwd: temporary, env: releaseProbeEnvironment(temporary), windowsHide: true, timeout: 120_000, maxBuffer: 1024 * 1024 });
    const report = JSON.parse(result.stdout.trim()); assertReleaseProbeReport(report, electronVersion); return report;
  };
  const materialDetail = await inTemporary("xinying-material-detail-release-", temporary => invoke(
    "scripts/fixtures/material-detail-release-20261217.cjs", [path.join(repository, "tests/fixtures/official-material-detail-20261217.json")], temporary));
  assert.equal(materialDetail.kind, "material-detail-release-packaged-module-acceptance");
  assert.equal(materialDetail.checks.length, 7); assert.equal(materialDetail.workers, 0); assert.equal(materialDetail.portraitRegistrations, 0);
  assert.equal(materialDetail.syntheticSQLite, true); assert.equal(materialDetail.sqliteOpenedAndReopened, true);
  assert.equal(materialDetail.patchedUpdaterSemverVerified, true); assert.equal(materialDetail.updaterSemverVersion, "7.8.6");
  assert.equal(materialDetail.updaterSemverSharesRoot, true); assert.equal(materialDetail.removedUpdaterNestedSemverAbsent, true);
  const materialLibrary = await inTemporary("xinying-packaged-material-library-", temporary => invoke(
    "scripts/fixtures/current-packaged-material-library.cjs", [path.join(repository, "tests/fixtures/official-material-list-20261216.json"),
      path.join(repository, "tests/fixtures/official-session-material-membership-20261216.json")], temporary));
  for (const name of ["numberedProjectPagination", "exactSessionMaterialIds", "allSessionOutputsIncluded", "attachmentsAndOtherSessionAssetsExcluded",
    "projectMembershipLocatedOnSecondPage", "incompleteHistoryRejected", "immutableOfficialDeclarations"]) assert.equal(materialLibrary[name], true);
  assert.equal(materialLibrary.workerStarted, false);
  assert.equal(await hashLarge(archive), archiveSha256); assert.equal(await hashLarge(executable), executableSha256);
  assert.deepEqual(assertReleaseEvidence(), evidence);
  return { ok: true, kind: "material-detail-release-package-acceptance", packagedVersion: expectedReleaseVersion, selectedPackage: target,
    actualPackagedElectron: true, electronVersion, archiveSha256, executableSha256, ...compiled, evidence,
    sourceReleaseProofVerified: true, materialDetailSourceRepairVerified: true, unchangedHistoricalMaterialLibraryFixtureExecuted: true,
    materialDetail, materialLibrary, packagedSemver, patchedUpdaterSemverVerified: true,
    originalProductionMainStarted: false, productionProfileAccessed: false,
    networkRequests: 0, uploads: 0, realGenerations: 0, portraitRegistrations: 0, installedOrPublished: false,
    realOnlineGenerationTested: false, testedPlatform: process.platform, testedArch: process.arch };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    assert.equal(process.argv.length, 3, "Usage: node scripts/verify-material-detail-release-20261217.mjs <win-unpacked-or-app>");
    console.log(JSON.stringify(await verifyMaterialDetailRelease(process.argv[2]), null, 2));
  } catch (error) { console.error(error.stack); process.exitCode = 1; }
}
