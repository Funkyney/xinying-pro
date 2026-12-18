import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { modelPatchSourceInventory, normalizeModelPatchSourceBytes } from "./model-patch-business-transition.mjs";
import { materialDetailBeforePath, materialDetailTransitionPath, reviewedMaterialDetailManifestSha256,
  verifyMaterialDetailBusinessSnapshot } from "./material-detail-transition-20261217.mjs";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const videoReferencePermissionTransitionPath = "scripts/qa/video-reference-permission-transition-20261218.json";
export const videoReferencePermissionBeforePath = "tests/fixtures/video-reference-permission-before-20261218.json";
export const reviewedVideoReferencePermissionManifestSha256 = "b88c64ffb29e2ab26f0a41e15a704b5eede0007934a1f04427d4954a8e865257";
export const reviewedVideoReferencePermissionBeforeSha256 = "3693cef8afde039610dfff6bfb55eaba081e1773dccc20cf412cbf6a1d90c685";
export const reviewedVideoReferencePermissionBeforeCommit = "8c2e1bbf2db7e0d2b88a2a93e4aa0fc4cf0c4acf";
export const reviewedVideoReferencePermissionBeforeInventorySha256 = "1866b196b95b76698cb5464f0795e16dfe57047d30c5752683e04d01d7875a6f";
const previousVerifierPath = "scripts/qa/material-detail-transition-20261217.mjs";
const previousVerifierSha256 = "6d6980be9d2d2c0538a8811f1bdb6ba86c8a51cc54ecbb109af7da8f116549a1";
const changedNames = ["src/main/ai/full-access.ts", "src/main/ai/generation-plan.ts", "src/main/ai/ipc.ts",
  "src/renderer/AiFullAccessSwitch.tsx", "src/renderer/components/VideoAuthorizationStatus.tsx", "src/shared/ai-access.ts"];
const categories = ["permission-state-feedback", "reference-upload-consent", "video-reference-preauthorization"];
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const keys = value => Object.keys(value).sort();
const digest = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const sourcePath = name => typeof name === "string" && /^src\/(?:[A-Za-z0-9_.@ -]+\/)*[A-Za-z0-9_.@ -]+$/.test(name)
  && !name.split("/").some(part => part === "." || part === "..");
const evidencePath = name => typeof name === "string" && /^(?:scripts\/|tests\/fixtures\/)[A-Za-z0-9_.\/-]+$/.test(name)
  && !name.split("/").some(part => part === "." || part === "..");

function manifestFrom(bytes) {
  assert(bytes instanceof Uint8Array, "Exact reviewed video-reference permission manifest bytes required");
  assert.equal(sha(bytes), reviewedVideoReferencePermissionManifestSha256, "Video-reference permission manifest differs from the exact reviewed bytes");
  const manifest = JSON.parse(Buffer.from(bytes).toString("utf8"));
  assert.equal(manifest.schemaVersion, 1); assert.equal(manifest.kind, "authorized-video-reference-permission-source-repair");
  assert.equal(manifest.reviewedOn, "2026-12-18"); assert.deepEqual(keys(manifest.authorizationCategories), categories);
  assert.equal(manifest.before.commit, reviewedVideoReferencePermissionBeforeCommit);
  assert.equal(manifest.before.version, "1.0.10"); assert.equal(manifest.before.sourceFileCount, 542);
  assert.equal(manifest.before.sourceTree, "2620b04f168e264e592954f0a6e8354aa22389ca");
  assert.equal(manifest.before.sourceInventorySha256, reviewedVideoReferencePermissionBeforeInventorySha256);
  assert.equal(keys(manifest.before.sourceInventory).length, 542);
  assert.deepEqual(Object.keys(manifest.before.sourceInventory), keys(manifest.before.sourceInventory));
  assert.equal(sha(JSON.stringify(manifest.before.sourceInventory)), reviewedVideoReferencePermissionBeforeInventorySha256);
  for (const [name, hash] of Object.entries(manifest.before.sourceInventory)) assert(sourcePath(name) && digest(hash), `Invalid fixed 1.0.10 source entry: ${name}`);
  assert.equal(manifest.before.fixturePath, videoReferencePermissionBeforePath);
  assert.equal(manifest.before.fixtureSha256, reviewedVideoReferencePermissionBeforeSha256);
  assert.deepEqual(Object.keys(manifest.changed), changedNames);
  assert.deepEqual(manifest.added, {}, "Video-reference permission repair adds no production source files");
  assert.deepEqual(manifest.removed, [], "Video-reference permission repair deletes no production source files");
  for (const [name, item] of Object.entries(manifest.changed)) {
    assert.equal(item.beforeSha256, manifest.before.sourceInventory[name]);
    assert(digest(item.afterSha256), `Exact video-reference permission source hash required: ${name}`);
    assert.notEqual(item.beforeSha256, item.afterSha256, `Source repair must change each enumerated file: ${name}`);
    assert(categories.includes(item.category), `Scoped video-reference permission authorization required: ${name}`);
    assert(typeof item.reason === "string" && item.reason.length >= 40 && item.reason.length <= 1000, `Explicit permission repair reason required: ${name}`);
  }
  assert.deepEqual(Object.keys(manifest.preservedEvidence), keys(manifest.preservedEvidence));
  for (const [name, hash] of Object.entries(manifest.preservedEvidence)) assert(evidencePath(name) && digest(hash), `Fixed video-reference permission evidence required: ${name}`);
  assert.equal(manifest.preservedEvidence[materialDetailTransitionPath], reviewedMaterialDetailManifestSha256);
  assert.equal(manifest.preservedEvidence[previousVerifierPath], previousVerifierSha256);
  assert.equal(manifest.after.sourceStagePackageVersion, "1.0.10"); assert.equal(manifest.after.sourceFileCount, 542);
  assert(digest(manifest.after.sourceInventorySha256));
  assert.deepEqual(manifest.after.permissions, { sourceRepairApproved: true, repairOnly: true,
    installationOrPublicationApproved: false, localReplacementAuthorized: false, publicationAuthorized: false });
  assert.deepEqual(manifest.boundaries, { generationOrUploadPerformedByVerifier: false, identityOrContextChangedByVerifier: false,
    historicalIdsOrPinnedTargetsRewritten: false, packageOrVersionChanged: false, userProfileRead: false,
    historicalPermissionGrantsUpgradedByVerifier: false, publicationPermissionInherited: false,
    installationOrPublicationApproved: false, localReplacementAuthorized: false });
  return manifest;
}

function previousManifest(evidenceBytes, manifest) {
  const bytes = evidenceBytes[materialDetailTransitionPath];
  assert(bytes instanceof Uint8Array && sha(bytes) === reviewedMaterialDetailManifestSha256, "Fixed material-detail manifest bytes changed");
  const previous = JSON.parse(Buffer.from(bytes).toString("utf8"));
  for (const [name, hash] of Object.entries({ ...previous.preservedEvidence, ...previous.officialDeclarations }))
    assert.equal(manifest.preservedEvidence[name], hash, `Historical source chain anchor missing: ${name}`);
  assert.equal(manifest.preservedEvidence[materialDetailBeforePath], previous.before.fixtureSha256);
  assert.equal(previous.after.sourceFileCount, 542);
  assert.equal(previous.after.sourceInventorySha256, reviewedVideoReferencePermissionBeforeInventorySha256);
  assert.equal(previous.after.permissions.installationOrPublicationApproved, false);
  return previous;
}

function fixedReleasedBytes(beforeBytes, manifest) {
  assert(beforeBytes instanceof Uint8Array && sha(beforeBytes) === reviewedVideoReferencePermissionBeforeSha256, "Fixed 1.0.10 video-reference permission source fixture bytes changed");
  const fixture = JSON.parse(Buffer.from(beforeBytes).toString("utf8"));
  assert.equal(fixture.schemaVersion, 1); assert.equal(fixture.kind, "video-reference-permission-released-source-bytes");
  assert.equal(fixture.commit, reviewedVideoReferencePermissionBeforeCommit);
  assert.equal(fixture.provenance, `git show ${reviewedVideoReferencePermissionBeforeCommit}:<exact enumerated path>; read-only fixed released source, never recaptured from working tree`);
  assert.deepEqual(Object.keys(fixture.files), changedNames);
  return Object.fromEntries(changedNames.map(name => {
    const item = fixture.files[name]; assert.deepEqual(keys(item), ["bytes", "encoding", "sha256", "size"]);
    assert.equal(item.encoding, "gzip+base64"); assert(typeof item.bytes === "string" && item.bytes.length <= 4 * 1024 * 1024);
    const compressed = Buffer.from(item.bytes, "base64"); assert.equal(compressed.toString("base64"), item.bytes, `Noncanonical fixed 1.0.10 source encoding: ${name}`);
    const bytes = gunzipSync(compressed, { maxOutputLength: 4 * 1024 * 1024 });
    assert.equal(bytes.length, item.size); assert.equal(sha(bytes), item.sha256, `Fixed released 1.0.10 bytes changed: ${name}`);
    assert.equal(sha(normalizeModelPatchSourceBytes(name, bytes)), manifest.before.sourceInventory[name]);
    return [name, bytes];
  }));
}

function historicalSnapshot(snapshot, previous, released) {
  return { manifestBytes: snapshot.evidenceBytes[materialDetailTransitionPath],
    beforeBytes: snapshot.evidenceBytes[materialDetailBeforePath], sourceBytes: { ...snapshot.sourceBytes, ...released },
    evidenceBytes: Object.fromEntries(keys({ ...previous.preservedEvidence, ...previous.officialDeclarations }).map(name => [name, snapshot.evidenceBytes[name]])) };
}

/** Current repair rights do not inherit any historical publication or install
 * permission. The complete source and every evidence byte precede an inverse. */
export function verifyVideoReferencePermissionBusinessSnapshot(snapshot) {
  const { manifestBytes, beforeBytes, sourceBytes, evidenceBytes } = snapshot, manifest = manifestFrom(manifestBytes);
  assert.deepEqual(keys(evidenceBytes), keys(manifest.preservedEvidence), "Exact video-reference permission historical evidence inventory required");
  for (const [name, hash] of Object.entries(manifest.preservedEvidence)) assert.equal(sha(evidenceBytes[name]), hash, `Historical permission evidence bytes changed: ${name}`);
  const previous = previousManifest(evidenceBytes, manifest), released = fixedReleasedBytes(beforeBytes, manifest);
  const expected = { ...manifest.before.sourceInventory };
  for (const [name, item] of Object.entries(manifest.changed)) expected[name] = item.afterSha256;
  const current = modelPatchSourceInventory(sourceBytes);
  assert.deepEqual(keys(current), keys(expected), "Complete video-reference permission src inventory differs: unlisted source added, deleted or renamed");
  for (const [name, hash] of Object.entries(expected)) assert.equal(current[name], hash, `Source differs from the exact authorized video-reference permission repair: ${name}`);
  assert.equal(keys(current).length, 542);
  assert.equal(sha(JSON.stringify(current)), manifest.after.sourceInventorySha256, "Complete video-reference permission source inventory digest differs");
  const historical = verifyMaterialDetailBusinessSnapshot(historicalSnapshot(snapshot, previous, released));
  assert.equal(historical.currentSourceFiles, 542); assert.equal(historical.currentSourceInventorySha256, reviewedVideoReferencePermissionBeforeInventorySha256);
  assert.equal(historical.installationOrPublicationApproved, false);
  return { schemaVersion: 1, kind: manifest.kind, beforeCommit: manifest.before.commit, beforeVersion: "1.0.10",
    sourceStagePackageVersion: "1.0.10", beforeSourceFiles: 542, currentSourceFiles: 542,
    changedSourceFiles: [...changedNames], addedSourceFiles: [], removedSourceFiles: [], manifestSha256: sha(manifestBytes),
    beforeSourceInventorySha256: reviewedVideoReferencePermissionBeforeInventorySha256, currentSourceInventorySha256: manifest.after.sourceInventorySha256,
    completeSourceInventoryVerified: true, onlyEnumeratedAuthorizedChanges: true, historicalMaterialDetailVerified: true,
    immutableHistoricalEvidencePreserved: true, historicalGatesRewritten: false, unchangedBusinessClaim: false,
    sourceRepairApproved: true, repairOnly: true, packageBytesRead: false, artifactBaselinesRead: false,
    userProfileRead: false, generationOrUploadPerformed: false, historicalPermissionGrantsUpgraded: false,
    publicationPermissionInherited: false, installationOrPublicationApproved: false, localReplacementAuthorized: false, publicationAuthorized: false };
}

export function projectVideoReferencePermissionToMaterialDetailSnapshot(snapshot) {
  verifyVideoReferencePermissionBusinessSnapshot(snapshot);
  const manifest = manifestFrom(snapshot.manifestBytes), previous = previousManifest(snapshot.evidenceBytes, manifest);
  return historicalSnapshot(snapshot, previous, fixedReleasedBytes(snapshot.beforeBytes, manifest));
}

function ordinary(file, directory = false) {
  const stat = fs.lstatSync(file);
  assert(!stat.isSymbolicLink() && (directory ? stat.isDirectory() : stat.isFile()) && fs.realpathSync(file) === file,
    `Video-reference permission audit rejects links or nonordinary targets: ${file}`);
}
function walk(directory) {
  ordinary(directory, true);
  return fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0).flatMap(entry => {
    const file = path.join(directory, entry.name); ordinary(file, entry.isDirectory()); return entry.isDirectory() ? walk(file) : [file];
  });
}

/** Read-only and portable: no Git, packages, artifacts, profile, runtime or
 * business network is read or invoked while validating the repair. */
export function readVideoReferencePermissionBusinessSnapshot(root = repository) {
  root = path.resolve(root); ordinary(root, true);
  const read = name => {
    assert(evidencePath(name), `Invalid video-reference permission evidence path: ${name}`);
    const parts = name.split("/");
    for (let index = 1; index < parts.length; index++) ordinary(path.join(root, ...parts.slice(0, index)), true);
    const file = path.join(root, ...parts); ordinary(file); return fs.readFileSync(file);
  };
  const manifestBytes = read(videoReferencePermissionTransitionPath), manifest = manifestFrom(manifestBytes), beforeBytes = read(videoReferencePermissionBeforePath);
  const evidenceBytes = Object.fromEntries(keys(manifest.preservedEvidence).map(name => [name, read(name)]));
  const sourceBytes = Object.fromEntries(walk(path.join(root, "src")).map(file => [path.relative(root, file).split(path.sep).join("/"), fs.readFileSync(file)]));
  return { manifestBytes, beforeBytes, sourceBytes, evidenceBytes };
}
export function auditVideoReferencePermissionBusinessTransition(root = repository) {
  return verifyVideoReferencePermissionBusinessSnapshot(readVideoReferencePermissionBusinessSnapshot(root));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { assert.deepEqual(process.argv.slice(2), ["--verify"]); console.log(JSON.stringify(auditVideoReferencePermissionBusinessTransition(), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
