import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const materialDetailSecurityTransitionPath = "scripts/qa/material-detail-security-transition-20261217.json";
export const materialDetailSecurityBeforePath = "tests/fixtures/material-detail-semver-security-before-20261217.json";
export const reviewedMaterialDetailSecurityManifestSha256 = "4de9e96e26b9c4449f2801f51f43b212c7fa8f1b385411e0aacd32f9e24082d6";
export const reviewedMaterialDetailSecurityBeforeSha256 = "2f0122780d800cb4ec14cc932284ea2b6c8177099e26724fec3cd12b422324eb";
const previousCommit = "9182ddcef8dc7c5d1733cdc27edc62bae9397a74";
const names = ["package.json", "package-lock.json"];
const previousHashes = Object.freeze({ "package.json": "31a3f5fc5de4f13438f119407c47e8461a9d7d9e4b3bf80f0024a7fea8619f75",
  "package-lock.json": "3abaf128b9fefda976d6ca53450a24d4cfab678914401aa0b1607821813947db" });
const removed = ["node_modules/app-builder-lib/node_modules/semver", "node_modules/electron-updater/node_modules/semver"];
const additions = { "app-builder-lib@26.18.1": { "semver@~7.7.3": "$semver" }, "electron-updater@^6.8.9": { "semver@~7.7.3": "$semver" } };
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const sortedKeys = value => Object.keys(value).sort();

function reviewedManifest(bytes) {
  bytes ??= fs.readFileSync(path.join(repository, materialDetailSecurityTransitionPath));
  assert(bytes instanceof Uint8Array);
  assert.equal(sha(bytes), reviewedMaterialDetailSecurityManifestSha256, "Exact independently reviewed semver security manifest bytes changed");
  const manifest = JSON.parse(Buffer.from(bytes).toString("utf8"));
  assert.equal(manifest.schemaVersion, 1); assert.equal(manifest.kind, "reviewed-material-detail-semver-security-transition");
  assert.equal(manifest.reviewedOn, "2026-12-17"); assert.equal(manifest.advisory, "GHSA-rfgr-cjwv-66j6");
  assert.equal(manifest.projectedPackageVersion, "1.0.9");
  assert.deepEqual(manifest.predecessor, { commit: previousCommit, fixturePath: materialDetailSecurityBeforePath,
    fixtureSha256: reviewedMaterialDetailSecurityBeforeSha256, packages: previousHashes });
  assert.deepEqual(manifest.overrideAdditions, additions); assert.deepEqual(manifest.removedLockNodes, removed);
  assert.equal(manifest.retainedRootSemver, "7.8.6");
  assert.deepEqual(manifest.policy, { fullActualLiveAuditRequired: true, historicalAuditPolicyUnchanged: true,
    newAdvisoryWaived: false, otherDependencyOrBuildChangesAuthorized: false,
    publicationPermissionGrantedByThisProof: false, localReplacementAuthorized: false, userProfileRead: false });
  return manifest;
}

function predecessorPackages(bytes) {
  bytes ??= fs.readFileSync(path.join(repository, materialDetailSecurityBeforePath));
  assert(bytes instanceof Uint8Array);
  assert.equal(sha(bytes), reviewedMaterialDetailSecurityBeforeSha256, "Exact released semver predecessor fixture bytes changed");
  const fixture = JSON.parse(Buffer.from(bytes).toString("utf8"));
  assert.equal(fixture.schemaVersion, 1); assert.equal(fixture.kind, "material-detail-semver-security-predecessor-bytes");
  assert.equal(fixture.commit, previousCommit);
  assert.equal(fixture.provenance, `git show ${previousCommit}:<exact package path>; fixed released predecessor bytes, not recaptured from the working tree`);
  assert.deepEqual(Object.keys(fixture.files), names);
  return Object.fromEntries(names.map(name => {
    const item = fixture.files[name];
    assert.deepEqual(sortedKeys(item), ["bytes", "encoding", "sha256", "size"]);
    assert.equal(item.encoding, "gzip+base64"); assert.equal(item.sha256, previousHashes[name]);
    assert(typeof item.bytes === "string" && item.bytes.length < 4 * 1024 * 1024);
    const compressed = Buffer.from(item.bytes, "base64"); assert.equal(compressed.toString("base64"), item.bytes);
    const result = gunzipSync(compressed, { maxOutputLength: 4 * 1024 * 1024 });
    assert.equal(result.length, item.size); assert.equal(sha(result), previousHashes[name]);
    return [name, result];
  }));
}

function verifyPackage(currentBytes, oldBytes, manifest) {
  assert(currentBytes instanceof Uint8Array);
  assert.equal(sha(currentBytes), manifest.currentProjectedPackages["package.json"], "Package differs from the exact semver-only security change");
  const before = JSON.parse(oldBytes.toString("utf8")), current = JSON.parse(Buffer.from(currentBytes).toString("utf8"));
  assert.equal(before.version, "1.0.9"); assert.equal(current.version, "1.0.9");
  assert.equal(before.dependencies.semver, "7.8.6"); assert.equal(current.dependencies.semver, "7.8.6");
  const expected = structuredClone(before);
  assert.deepEqual(expected.overrides["app-builder-lib@26.18.1"], { tar: "$tar" });
  assert(!Object.hasOwn(expected.overrides, "electron-updater@^6.8.9"));
  for (const [parent, children] of Object.entries(additions)) expected.overrides[parent] = { ...expected.overrides[parent], ...children };
  assert.deepEqual(current, expected, "Only the two reviewed scoped semver overrides may change package metadata");
}

/** Package-only adapter for the unchanged build-configuration verifier.
 * This proof does not waive audit results or grant publication rights. */
export function verifyMaterialDetailSecurityPackageManifest(packageJsonBytes, manifestBytes, beforeBytes) {
  const manifest = reviewedManifest(manifestBytes), previous = predecessorPackages(beforeBytes);
  verifyPackage(packageJsonBytes, previous["package.json"], manifest);
  return { packageJsonBytes: previous["package.json"], semverSecurityPackageVerified: true,
    materialDetailSecurityManifestSha256: reviewedMaterialDetailSecurityManifestSha256,
    publicationAuthorized: false, localReplacementAuthorized: false };
}

/** Approve exact current security bytes BEFORE returning fixed old Git bytes
 * for the immutable historical package gate. Every JSON property outside the
 * scoped overrides and two vulnerable nested nodes must remain identical. */
export function verifyMaterialDetailSecurityTransition(packageBytes, manifestBytes, beforeBytes) {
  assert.deepEqual(sortedKeys(packageBytes), [...names].sort(), "Exactly two semver security package inputs required");
  const manifest = reviewedManifest(manifestBytes), previous = predecessorPackages(beforeBytes);
  verifyPackage(packageBytes["package.json"], previous["package.json"], manifest);
  assert.equal(sha(packageBytes["package-lock.json"]), manifest.currentProjectedPackages["package-lock.json"], "Lock differs from the exact semver-only security change");
  const before = JSON.parse(previous["package-lock.json"].toString("utf8"));
  const current = JSON.parse(Buffer.from(packageBytes["package-lock.json"]).toString("utf8"));
  assert.equal(current.version, "1.0.9"); assert.equal(current.packages[""].version, "1.0.9");
  assert.equal(before.packages["node_modules/semver"].version, "7.8.6");
  const expected = structuredClone(before);
  for (const name of removed) { assert.equal(expected.packages[name].version, "7.7.4"); delete expected.packages[name]; }
  assert.deepEqual(current, expected, "Only the two reviewed semver 7.7.4 lock nodes may be removed");
  for (const [parent, version] of [["app-builder-lib", "26.18.1"], ["electron-updater", "6.8.9"]]) {
    const node = current.packages[`node_modules/${parent}`];
    assert.equal(node.version, version); assert.equal(node.dependencies.semver, "~7.7.3");
    assert(!Object.hasOwn(current.packages, `node_modules/${parent}/node_modules/semver`));
    assert.equal(current.packages["node_modules/semver"].version, "7.8.6", "Both parents must resolve the existing fixed root semver");
  }
  for (const name of manifest.retainedOlderMajorNodes) assert.deepEqual(current.packages[name], before.packages[name], `Older major semver must not be overridden: ${name}`);
  return { packageBytes: previous, report: { semverSecurityPatchVerified: true, exactSecurityBytesVerified: true,
    scopedSemverOnly: true, removedVulnerableLockNodes: [...removed], retainedRootSemver: "7.8.6",
    historicalAuditPolicyUnchanged: true, fullActualLiveAuditRequired: true, advisoryWaived: false,
    materialDetailSecurityManifestSha256: reviewedMaterialDetailSecurityManifestSha256,
    publicationAuthorized: false, localReplacementAuthorized: false, userProfileRead: false } };
}
