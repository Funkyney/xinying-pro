import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { modelPatchSourceInventory, normalizeModelPatchSourceBytes } from "./model-patch-business-transition.mjs";
import { projectEntryWorkspaceBeforePath, projectEntryWorkspaceTransitionPath,
  reviewedProjectEntryWorkspaceManifestSha256, verifyProjectEntryWorkspaceBusinessSnapshot } from "./project-entry-workspace-transition-20261216.mjs";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const materialDetailTransitionPath = "scripts/qa/material-detail-transition-20261217.json";
export const materialDetailBeforePath = "tests/fixtures/material-detail-before-20261217.json";
export const reviewedMaterialDetailManifestSha256 = "cf80da9c32aad0bad1d0b6288364193505bcef6d74b427e51c3ca04fb83f54c4";
export const reviewedMaterialDetailBeforeSha256 = "540e6d3536b2b9c925ff1b6b53b0004bf1b9b70ab1bab252076183f69172937e";
export const reviewedMaterialDetailBeforeCommit = "9182ddcef8dc7c5d1733cdc27edc62bae9397a74";
export const reviewedMaterialDetailBeforeInventorySha256 = "2c508031e5df19c5c742a2b71473b4515fddc3909bebc6432bbf80dda4b629e5";
const previousVerifierPath = "scripts/qa/project-entry-workspace-transition-20261216.mjs";
const previousVerifierSha256 = "e34333743629170829adb02d48ca1da5cb64d80764def36be98f1c0bff75042f";
const changedNames = ["src/main/official-mcp/native-material-constraints.ts", "src/main/official-mcp/request-contract.ts",
  "src/main/official-mcp/service.ts", "src/main/official-mcp/uploaded-material.ts", "src/renderer/AiChatGeneration.tsx"];
const categories = ["material-contract-compatibility", "native-metadata-compatibility", "preflight-status-feedback"];
const declarationNames = ["tests/fixtures/official-material-detail-20261217.json", "tests/fixtures/official-portrait-delete-20261217.json"];
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const keys = value => Object.keys(value).sort();
const digest = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const sourcePath = name => typeof name === "string" && /^src\/(?:[A-Za-z0-9_.@ -]+\/)*[A-Za-z0-9_.@ -]+$/.test(name)
  && !name.split("/").some(part => part === "." || part === "..");
const evidencePath = name => typeof name === "string" && /^(?:scripts\/|tests\/fixtures\/)[A-Za-z0-9_.\/-]+$/.test(name)
  && !name.split("/").some(part => part === "." || part === "..");

function manifestFrom(bytes) {
  assert(bytes instanceof Uint8Array, "Exact reviewed material-detail manifest bytes required");
  assert.equal(sha(bytes), reviewedMaterialDetailManifestSha256, "Material-detail manifest differs from the exact reviewed bytes");
  const manifest = JSON.parse(Buffer.from(bytes).toString("utf8"));
  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.kind, "authorized-material-detail-source-repair");
  assert.equal(manifest.reviewedOn, "2026-12-17");
  assert.deepEqual(keys(manifest.authorizationCategories), categories);
  assert.equal(manifest.before.commit, reviewedMaterialDetailBeforeCommit);
  assert.equal(manifest.before.version, "1.0.9");
  assert.equal(manifest.before.sourceTree, "e7fcf6653422a58dee8e79f7beaacce23a045276");
  assert.equal(manifest.before.sourceFileCount, 542);
  assert.equal(manifest.before.sourceInventorySha256, reviewedMaterialDetailBeforeInventorySha256);
  assert.equal(keys(manifest.before.sourceInventory).length, 542);
  assert.deepEqual(Object.keys(manifest.before.sourceInventory), keys(manifest.before.sourceInventory));
  assert.equal(sha(JSON.stringify(manifest.before.sourceInventory)), reviewedMaterialDetailBeforeInventorySha256);
  for (const [name, hash] of Object.entries(manifest.before.sourceInventory)) assert(sourcePath(name) && digest(hash), `Invalid fixed 1.0.9 source entry: ${name}`);
  assert.equal(manifest.before.fixturePath, materialDetailBeforePath);
  assert.equal(manifest.before.fixtureSha256, reviewedMaterialDetailBeforeSha256);
  assert.deepEqual(Object.keys(manifest.changed), changedNames);
  assert.deepEqual(manifest.added, {}, "Material-detail repair adds no production source files");
  assert.deepEqual(manifest.removed, [], "Material-detail repair deletes no production source files");
  for (const [name, item] of Object.entries(manifest.changed)) {
    assert.equal(item.beforeSha256, manifest.before.sourceInventory[name]);
    assert(digest(item.afterSha256), `Exact material-detail source hash required: ${name}`);
    assert.notEqual(item.beforeSha256, item.afterSha256, `Source repair must change the enumerated file: ${name}`);
    assert(categories.includes(item.category), `Scoped material-detail authorization required: ${name}`);
    assert(typeof item.reason === "string" && item.reason.length >= 40 && item.reason.length <= 1000, `Explicit repair reason required: ${name}`);
  }
  for (const collection of [manifest.preservedEvidence, manifest.officialDeclarations]) {
    assert.deepEqual(Object.keys(collection), keys(collection));
    for (const [name, hash] of Object.entries(collection)) assert(evidencePath(name) && digest(hash), `Fixed material-detail evidence required: ${name}`);
  }
  assert.equal(manifest.preservedEvidence[projectEntryWorkspaceTransitionPath], reviewedProjectEntryWorkspaceManifestSha256);
  assert.equal(manifest.preservedEvidence[previousVerifierPath], previousVerifierSha256);
  assert.deepEqual(keys(manifest.officialDeclarations), declarationNames);
  assert.equal(manifest.after.sourceFileCount, 542);
  assert.equal(manifest.after.sourceStagePackageVersion, "1.0.9");
  assert(digest(manifest.after.sourceInventorySha256));
  assert.deepEqual(manifest.after.permissions, { sourceRepairApproved: true, repairOnly: true,
    installationOrPublicationApproved: false, localReplacementAuthorized: false, publicationAuthorized: false });
  assert.deepEqual(manifest.boundaries, { generationOrUploadPerformedByVerifier: false, identityOrContextChangedByVerifier: false,
    historicalIdsOrPinnedTargetsRewritten: false, packageOrVersionChanged: false, userProfileRead: false,
    publicationPermissionInherited: false, installationOrPublicationApproved: false, localReplacementAuthorized: false });
  return manifest;
}

function previousManifest(evidenceBytes, manifest) {
  const bytes = evidenceBytes[projectEntryWorkspaceTransitionPath];
  assert(bytes instanceof Uint8Array && sha(bytes) === reviewedProjectEntryWorkspaceManifestSha256, "Fixed project-entry manifest bytes changed");
  const previous = JSON.parse(Buffer.from(bytes).toString("utf8"));
  for (const [name, hash] of Object.entries(previous.preservedEvidence)) assert.equal(manifest.preservedEvidence[name], hash, `Historical source chain anchor missing: ${name}`);
  assert.equal(manifest.preservedEvidence[projectEntryWorkspaceBeforePath], previous.before.fixtureSha256);
  assert.equal(previous.after.sourceFileCount, 542);
  assert.equal(previous.after.sourceInventorySha256, reviewedMaterialDetailBeforeInventorySha256);
  assert.equal(previous.after.installationOrPublicationApproved, false);
  return previous;
}

function fixedReleasedBytes(beforeBytes, manifest) {
  assert(beforeBytes instanceof Uint8Array && sha(beforeBytes) === reviewedMaterialDetailBeforeSha256, "Fixed 1.0.9 material-detail source fixture bytes changed");
  const fixture = JSON.parse(Buffer.from(beforeBytes).toString("utf8"));
  assert.equal(fixture.schemaVersion, 1);
  assert.equal(fixture.kind, "material-detail-released-source-bytes");
  assert.equal(fixture.commit, reviewedMaterialDetailBeforeCommit);
  assert.equal(fixture.provenance, `git show ${reviewedMaterialDetailBeforeCommit}:<exact enumerated path>; read-only fixed released source, never recaptured from working tree`);
  assert.deepEqual(Object.keys(fixture.files), changedNames);
  return Object.fromEntries(changedNames.map(name => {
    const item = fixture.files[name];
    assert.deepEqual(keys(item), ["bytes", "encoding", "sha256", "size"]);
    assert.equal(item.encoding, "gzip+base64");
    assert(typeof item.bytes === "string" && item.bytes.length <= 4 * 1024 * 1024);
    const compressed = Buffer.from(item.bytes, "base64");
    assert.equal(compressed.toString("base64"), item.bytes, `Noncanonical fixed 1.0.9 source encoding: ${name}`);
    const bytes = gunzipSync(compressed, { maxOutputLength: 4 * 1024 * 1024 });
    assert.equal(bytes.length, item.size); assert.equal(sha(bytes), item.sha256, `Fixed released 1.0.9 bytes changed: ${name}`);
    assert.equal(sha(normalizeModelPatchSourceBytes(name, bytes)), manifest.before.sourceInventory[name]);
    return [name, bytes];
  }));
}

function historicalSnapshot(snapshot, previous, released) {
  return { manifestBytes: snapshot.evidenceBytes[projectEntryWorkspaceTransitionPath],
    beforeBytes: snapshot.evidenceBytes[projectEntryWorkspaceBeforePath], sourceBytes: { ...snapshot.sourceBytes, ...released },
    evidenceBytes: Object.fromEntries(keys(previous.preservedEvidence).map(name => [name, snapshot.evidenceBytes[name]])) };
}

/** Repair authorization is not publication approval. Every current production
 * byte and all immutable historical evidence are checked before any inverse.
 * Only five exact fixed Git bytes are projected IN MEMORY, never onto disk. */
export function verifyMaterialDetailBusinessSnapshot(snapshot) {
  const { manifestBytes, beforeBytes, sourceBytes, evidenceBytes } = snapshot, manifest = manifestFrom(manifestBytes);
  const evidence = { ...manifest.preservedEvidence, ...manifest.officialDeclarations };
  assert.deepEqual(keys(evidenceBytes), keys(evidence), "Exact material-detail historical and official evidence inventory required");
  for (const [name, hash] of Object.entries(evidence)) assert.equal(sha(evidenceBytes[name]), hash, `Historical or official evidence bytes changed: ${name}`);
  const previous = previousManifest(evidenceBytes, manifest), released = fixedReleasedBytes(beforeBytes, manifest);
  const expected = { ...manifest.before.sourceInventory };
  for (const [name, item] of Object.entries(manifest.changed)) expected[name] = item.afterSha256;
  const current = modelPatchSourceInventory(sourceBytes);
  assert.deepEqual(keys(current), keys(expected), "Complete material-detail src inventory differs: unlisted source added, deleted or renamed");
  for (const [name, hash] of Object.entries(expected)) assert.equal(current[name], hash, `Source differs from the exact authorized material-detail repair: ${name}`);
  assert.equal(keys(current).length, 542);
  assert.equal(sha(JSON.stringify(current)), manifest.after.sourceInventorySha256, "Complete material-detail source inventory digest differs");
  const historical = verifyProjectEntryWorkspaceBusinessSnapshot(historicalSnapshot(snapshot, previous, released));
  assert.equal(historical.currentSourceFiles, 542);
  assert.equal(historical.currentSourceInventorySha256, reviewedMaterialDetailBeforeInventorySha256);
  assert.equal(historical.installationOrPublicationApproved, false);
  return { schemaVersion: 1, kind: manifest.kind, beforeCommit: manifest.before.commit, beforeVersion: "1.0.9",
    sourceStagePackageVersion: "1.0.9", beforeSourceFiles: 542, currentSourceFiles: 542, changedSourceFiles: [...changedNames], addedSourceFiles: [], removedSourceFiles: [],
    manifestSha256: sha(manifestBytes), beforeSourceInventorySha256: reviewedMaterialDetailBeforeInventorySha256,
    currentSourceInventorySha256: manifest.after.sourceInventorySha256, completeSourceInventoryVerified: true, onlyEnumeratedAuthorizedChanges: true,
    historicalProjectEntryVerified: true, immutableHistoricalEvidencePreserved: true, officialDeclarationBytesPreserved: true,
    historicalGatesRewritten: false, unchangedBusinessClaim: false, sourceRepairApproved: true, repairOnly: true,
    packageBytesRead: false, artifactBaselinesRead: false, userProfileRead: false, generationOrUploadPerformed: false,
    publicationPermissionInherited: false, installationOrPublicationApproved: false, localReplacementAuthorized: false, publicationAuthorized: false };
}

export function projectMaterialDetailToProjectEntrySnapshot(snapshot) {
  verifyMaterialDetailBusinessSnapshot(snapshot);
  const manifest = manifestFrom(snapshot.manifestBytes), previous = previousManifest(snapshot.evidenceBytes, manifest);
  return historicalSnapshot(snapshot, previous, fixedReleasedBytes(snapshot.beforeBytes, manifest));
}

function ordinary(file, directory = false) {
  const stat = fs.lstatSync(file);
  assert(!stat.isSymbolicLink() && (directory ? stat.isDirectory() : stat.isFile()) && fs.realpathSync(file) === file,
    `Material-detail audit rejects links or nonordinary targets: ${file}`);
}
function walk(directory) {
  ordinary(directory, true);
  return fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0).flatMap(entry => {
    const file = path.join(directory, entry.name); ordinary(file, entry.isDirectory());
    return entry.isDirectory() ? walk(file) : [file];
  });
}

/** Portable source-only proof: no Git runtime, package/profile/artifact reads,
 * database, network, restoration command or write operation is available. */
export function readMaterialDetailBusinessSnapshot(root = repository) {
  root = path.resolve(root); ordinary(root, true);
  const read = name => {
    assert(evidencePath(name), `Invalid material-detail evidence path: ${name}`);
    const parts = name.split("/");
    for (let index = 1; index < parts.length; index++) ordinary(path.join(root, ...parts.slice(0, index)), true);
    const file = path.join(root, ...parts); ordinary(file); return fs.readFileSync(file);
  };
  const manifestBytes = read(materialDetailTransitionPath), manifest = manifestFrom(manifestBytes), beforeBytes = read(materialDetailBeforePath);
  const evidenceBytes = Object.fromEntries(keys({ ...manifest.preservedEvidence, ...manifest.officialDeclarations }).map(name => [name, read(name)]));
  const sourceBytes = Object.fromEntries(walk(path.join(root, "src")).map(file => [path.relative(root, file).split(path.sep).join("/"), fs.readFileSync(file)]));
  return { manifestBytes, beforeBytes, sourceBytes, evidenceBytes };
}
export function auditMaterialDetailBusinessTransition(root = repository) {
  return verifyMaterialDetailBusinessSnapshot(readMaterialDetailBusinessSnapshot(root));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { assert.deepEqual(process.argv.slice(2), ["--verify"]); console.log(JSON.stringify(auditMaterialDetailBusinessTransition(), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
