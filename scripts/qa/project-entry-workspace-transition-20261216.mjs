import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { modelPatchSourceInventory, normalizeModelPatchSourceBytes } from "./model-patch-business-transition.mjs";
import { materialLibraryBeforePath, materialLibraryTransitionPath, reviewedMaterialLibraryManifestSha256,
  verifyMaterialLibraryBusinessSnapshot } from "./material-library-transition-20261216.mjs";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const projectEntryWorkspaceTransitionPath = "scripts/qa/project-entry-workspace-transition-20261216.json";
export const projectEntryWorkspaceBeforePath = "tests/fixtures/project-entry-workspace-before-20261216.json";
export const reviewedProjectEntryWorkspaceManifestSha256 = "8688ffe269c87bca5df394bdf543f5016f3bfc71656da8283ea2083574a44b0b";
export const reviewedProjectEntryWorkspaceBeforeSha256 = "87cc30e294620aaf58a7e2609abd05ba301ba6621d0cb85f2c80525f64e47b97";
export const reviewedProjectEntryWorkspaceBeforeCommit = "fb8d5001af209d894f69d8b1ca9c0f02fb54a9ae";
export const reviewedProjectEntryWorkspaceBeforeInventorySha256 = "b1d18439c1441b5e62179e0faca58eac9878899864f7cf9555899e32c91f75bb";
const materialVerifierPath = "scripts/qa/material-library-transition-20261216.mjs";
const reviewedMaterialVerifierSha256 = "58a65d8608c332c532227eb76b7d704f39e30ffd69c6a442f3b1eb6167c23aad";
const changedNames = ["src/core/service.ts", "src/main/ai/generation-target.ts", "src/main/main.ts",
  "src/main/official-mcp/project-directory.ts", "src/main/official-mcp/service.ts", "src/renderer/App.tsx",
  "src/renderer/components/ProjectTargetPicker.tsx", "src/shared/contracts.ts", "src/shared/platform-workspace-groups.ts"];
const addedNames = ["src/renderer/workspace-selection.ts", "src/shared/platform-project-groups.ts"];
const categories = ["draft-execution-boundary", "project-alias-preservation", "workspace-directory-compatibility", "workspace-selection-feedback"];
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const keys = value => Object.keys(value).sort();
const digest = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const sourcePath = name => typeof name === "string" && /^src\/(?:[A-Za-z0-9_.@ -]+\/)*[A-Za-z0-9_.@ -]+$/.test(name)
  && !name.split("/").some(part => part === "." || part === "..");
const evidencePath = name => typeof name === "string" && /^(?:scripts\/|tests\/fixtures\/)[A-Za-z0-9_.\/-]+$/.test(name)
  && !name.split("/").some(part => part === "." || part === "..");

function manifestFrom(bytes) {
  assert(bytes instanceof Uint8Array, "Exact reviewed project-entry manifest bytes required");
  assert.equal(sha(bytes), reviewedProjectEntryWorkspaceManifestSha256, "Project-entry manifest differs from the exact reviewed bytes");
  const manifest = JSON.parse(Buffer.from(bytes).toString("utf8"));
  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.kind, "authorized-project-entry-workspace-business-transition");
  assert.equal(manifest.reviewedOn, "2026-12-16");
  assert.deepEqual(keys(manifest.authorizationCategories), categories);
  assert.equal(manifest.before.commit, reviewedProjectEntryWorkspaceBeforeCommit);
  assert.equal(manifest.before.version, "1.0.8");
  assert.equal(manifest.before.sourceFileCount, 540);
  assert.equal(manifest.before.sourceInventorySha256, reviewedProjectEntryWorkspaceBeforeInventorySha256);
  assert.equal(keys(manifest.before.sourceInventory).length, 540);
  assert.deepEqual(Object.keys(manifest.before.sourceInventory), keys(manifest.before.sourceInventory));
  assert.equal(sha(JSON.stringify(manifest.before.sourceInventory)), reviewedProjectEntryWorkspaceBeforeInventorySha256);
  for (const [name, value] of Object.entries(manifest.before.sourceInventory)) assert(sourcePath(name) && digest(value), `Invalid fixed before inventory entry: ${name}`);
  assert.equal(manifest.before.fixturePath, projectEntryWorkspaceBeforePath);
  assert.equal(manifest.before.fixtureSha256, reviewedProjectEntryWorkspaceBeforeSha256);
  assert.deepEqual(keys(manifest.changed), changedNames);
  assert.deepEqual(keys(manifest.added), addedNames);
  assert.deepEqual(manifest.removed, [], "Project-entry repair does not authorize source deletion");
  for (const collection of [manifest.changed, manifest.added]) {
    assert.deepEqual(Object.keys(collection), keys(collection), "Authorized source paths must be deterministically ordered");
    for (const [name, entry] of Object.entries(collection)) {
      assert(sourcePath(name) && digest(entry.afterSha256), `Exact project-entry source hash required: ${name}`);
      assert(categories.includes(entry.category), `Scoped project-entry authorization category required: ${name}`);
      assert(typeof entry.reason === "string" && entry.reason.length >= 40 && entry.reason.length <= 1000, `Explicit scoped repair reason required: ${name}`);
      if (collection === manifest.changed) {
        assert.equal(entry.beforeSha256, manifest.before.sourceInventory[name]);
        assert.notEqual(entry.beforeSha256, entry.afterSha256, `A real source transition is required: ${name}`);
      } else assert(!Object.hasOwn(manifest.before.sourceInventory, name), `Added helper existed in the release: ${name}`);
    }
  }
  for (const [name, value] of Object.entries(manifest.preservedEvidence)) assert(evidencePath(name) && digest(value), `Exact historical evidence anchor required: ${name}`);
  assert.equal(manifest.preservedEvidence[materialLibraryTransitionPath], reviewedMaterialLibraryManifestSha256);
  assert.equal(manifest.preservedEvidence[materialVerifierPath], reviewedMaterialVerifierSha256);
  assert.deepEqual(manifest.officialDeclarations, {}, "This local repair adds no new official model or API declarations");
  assert.equal(manifest.after.sourceFileCount, 542);
  assert.equal(manifest.after.sourceStagePackageVersion, "1.0.8");
  assert.equal(manifest.after.sourceRepairApproved, true);
  assert.equal(manifest.after.repairOnly, true);
  assert.equal(manifest.after.installationOrPublicationApproved, false);
  assert(digest(manifest.after.sourceInventorySha256));
  assert.deepEqual(manifest.boundaries, { generationOrUploadPerformed: false, identityOrContextChanged: false,
    historicalIdsOrPinnedTargetsRewritten: false, packageOrVersionChanged: false, userDataRead: false,
    publicationPermissionInherited: false, installationOrPublicationApproved: false });
  return manifest;
}

function historicalMaterialManifest(evidenceBytes, manifest) {
  const bytes = evidenceBytes[materialLibraryTransitionPath];
  assert(bytes instanceof Uint8Array && sha(bytes) === reviewedMaterialLibraryManifestSha256, "Historical material-library manifest bytes changed");
  const previous = JSON.parse(Buffer.from(bytes).toString("utf8"));
  const sourceEvidence = { ...previous.preservedEvidence, ...previous.officialDeclarations,
    [materialLibraryTransitionPath]: reviewedMaterialLibraryManifestSha256, [materialVerifierPath]: reviewedMaterialVerifierSha256,
    [materialLibraryBeforePath]: previous.before.fixtureSha256 };
  for (const [name, value] of Object.entries(sourceEvidence)) assert.equal(manifest.preservedEvidence[name], value, `Complete prior source evidence must be preserved: ${name}`);
  assert.equal(previous.after.sourceFileCount, 540);
  assert.equal(previous.after.sourceInventorySha256, reviewedProjectEntryWorkspaceBeforeInventorySha256);
  assert.equal(previous.after.releaseApproved, false, "Prior repair-only approval must not be rewritten");
  return previous;
}

function releasedChangedBytes(beforeBytes, manifest) {
  assert(beforeBytes instanceof Uint8Array && sha(beforeBytes) === reviewedProjectEntryWorkspaceBeforeSha256, "Fixed 1.0.8 source fixture bytes changed");
  const fixture = JSON.parse(Buffer.from(beforeBytes).toString("utf8"));
  assert.equal(fixture.schemaVersion, 1);
  assert.equal(fixture.kind, "project-entry-workspace-released-source-bytes");
  assert.equal(fixture.commit, reviewedProjectEntryWorkspaceBeforeCommit);
  assert.equal(fixture.provenance, `git show ${reviewedProjectEntryWorkspaceBeforeCommit}:<exact enumerated path>; read-only fixed released source, never recaptured from working tree`);
  assert.deepEqual(keys(fixture.files), changedNames, "Only exact enumerated released files may be projected in memory");
  return Object.fromEntries(changedNames.map(name => {
    const entry = fixture.files[name];
    assert.deepEqual(keys(entry), ["bytes", "encoding", "sha256", "size"]);
    assert.equal(entry.encoding, "gzip+base64");
    assert(typeof entry.bytes === "string" && entry.bytes.length <= 4 * 1024 * 1024);
    const compressed = Buffer.from(entry.bytes, "base64");
    assert.equal(compressed.toString("base64"), entry.bytes, `Noncanonical fixed source encoding: ${name}`);
    const bytes = gunzipSync(compressed, { maxOutputLength: 4 * 1024 * 1024 });
    assert.equal(bytes.length, entry.size);
    assert.equal(sha(bytes), entry.sha256, `Fixed released bytes changed: ${name}`);
    assert.equal(sha(normalizeModelPatchSourceBytes(name, bytes)), manifest.before.sourceInventory[name], `Source fixture is not pinned 1.0.8: ${name}`);
    return [name, bytes];
  }));
}

function materialSnapshot(snapshot, previous, released) {
  const sourceBytes = { ...snapshot.sourceBytes, ...released };
  for (const name of addedNames) delete sourceBytes[name];
  return { manifestBytes: snapshot.evidenceBytes[materialLibraryTransitionPath], beforeBytes: snapshot.evidenceBytes[materialLibraryBeforePath], sourceBytes,
    evidenceBytes: Object.fromEntries([...keys(previous.preservedEvidence), ...keys(previous.officialDeclarations)].map(name => [name, snapshot.evidenceBytes[name]])) };
}

/** Validates EVERY current source and preserved evidence byte before producing
 * an exact in-memory inverse. This source repair grants no publication right. */
export function verifyProjectEntryWorkspaceBusinessSnapshot(snapshot) {
  const { manifestBytes, beforeBytes, sourceBytes, evidenceBytes } = snapshot, manifest = manifestFrom(manifestBytes);
  assert.deepEqual(keys(evidenceBytes), keys(manifest.preservedEvidence), "Exact project-entry historical evidence inventory required");
  for (const [name, expected] of Object.entries(manifest.preservedEvidence)) assert.equal(sha(evidenceBytes[name]), expected, `Historical evidence bytes changed: ${name}`);
  const previous = historicalMaterialManifest(evidenceBytes, manifest), released = releasedChangedBytes(beforeBytes, manifest);
  const expected = { ...manifest.before.sourceInventory };
  for (const [name, entry] of Object.entries(manifest.changed)) expected[name] = entry.afterSha256;
  for (const [name, entry] of Object.entries(manifest.added)) expected[name] = entry.afterSha256;
  const current = modelPatchSourceInventory(sourceBytes);
  assert.deepEqual(keys(current), keys(expected), "Complete project-entry src inventory differs: unlisted source added, deleted or renamed");
  for (const [name, value] of Object.entries(expected)) assert.equal(current[name], value, `Source differs from the exact authorized project-entry repair: ${name}`);
  assert.equal(keys(current).length, 542);
  assert.equal(sha(JSON.stringify(current)), manifest.after.sourceInventorySha256, "Complete current project-entry inventory digest differs");
  // Never touch disk, historical verifiers or historical hash tables. The
  // unchanged material verifier independently checks the exact 540-file view.
  const historical = verifyMaterialLibraryBusinessSnapshot(materialSnapshot(snapshot, previous, released));
  assert.equal(historical.currentSourceFiles, 540);
  assert.equal(historical.currentSourceInventorySha256, reviewedProjectEntryWorkspaceBeforeInventorySha256);
  assert.equal(historical.installationOrPublicationApproved, false);
  return { schemaVersion: 1, kind: manifest.kind, beforeCommit: manifest.before.commit, beforeVersion: "1.0.8",
    sourceStagePackageVersion: "1.0.8", beforeSourceFiles: 540, currentSourceFiles: 542, changedSourceFiles: changedNames,
    addedSourceFiles: addedNames, removedSourceFiles: [], manifestSha256: sha(manifestBytes),
    beforeSourceInventorySha256: reviewedProjectEntryWorkspaceBeforeInventorySha256, currentSourceInventorySha256: manifest.after.sourceInventorySha256,
    completeSourceInventoryVerified: true, onlyEnumeratedAuthorizedChanges: true, historicalMaterialLibraryVerified: true,
    immutableHistoricalEvidencePreserved: true, officialDeclarationBytesPreserved: true, historicalGatesRewritten: false,
    unchangedBusinessClaim: false, sourceRepairApproved: true, repairOnly: true, packageBytesRead: false, artifactBaselinesRead: false,
    userProfileRead: false, generationOrUploadPerformed: false, publicationPermissionInherited: false, installationOrPublicationApproved: false };
}

export function projectProjectEntryWorkspaceToReleasedSource(snapshot) {
  const report = verifyProjectEntryWorkspaceBusinessSnapshot(snapshot), manifest = manifestFrom(snapshot.manifestBytes);
  const previous = historicalMaterialManifest(snapshot.evidenceBytes, manifest), released = releasedChangedBytes(snapshot.beforeBytes, manifest);
  return { sourceBytes: materialSnapshot(snapshot, previous, released).sourceBytes, report };
}

export function projectProjectEntryWorkspaceToMaterialSnapshot(snapshot) {
  verifyProjectEntryWorkspaceBusinessSnapshot(snapshot);
  const manifest = manifestFrom(snapshot.manifestBytes), previous = historicalMaterialManifest(snapshot.evidenceBytes, manifest);
  return materialSnapshot(snapshot, previous, releasedChangedBytes(snapshot.beforeBytes, manifest));
}

function ordinary(file, directory = false) {
  const stat = fs.lstatSync(file);
  assert(!stat.isSymbolicLink() && (directory ? stat.isDirectory() : stat.isFile()) && fs.realpathSync(file) === file, `Project-entry audit rejects links or nonordinary targets: ${file}`);
}
function walk(directory) {
  ordinary(directory, true);
  return fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0).flatMap(entry => {
    const file = path.join(directory, entry.name); ordinary(file, entry.isDirectory());
    return entry.isDirectory() ? walk(file) : [file];
  });
}

/** Portable fixed-file reader: no Git runtime, package files, artifacts,
 * account configuration, database, network or restoration commands. */
export function readProjectEntryWorkspaceBusinessSnapshot(root = repository) {
  root = path.resolve(root); ordinary(root, true);
  const read = name => {
    assert(evidencePath(name), `Invalid project-entry evidence path: ${name}`);
    const parts = name.split("/");
    for (let index = 1; index < parts.length; index++) ordinary(path.join(root, ...parts.slice(0, index)), true);
    const file = path.join(root, ...parts); ordinary(file); return fs.readFileSync(file);
  };
  const manifestBytes = read(projectEntryWorkspaceTransitionPath), manifest = manifestFrom(manifestBytes), beforeBytes = read(projectEntryWorkspaceBeforePath);
  const evidenceBytes = Object.fromEntries(keys(manifest.preservedEvidence).map(name => [name, read(name)]));
  const sourceBytes = Object.fromEntries(walk(path.join(root, "src")).map(file => [path.relative(root, file).split(path.sep).join("/"), fs.readFileSync(file)]));
  return { manifestBytes, beforeBytes, sourceBytes, evidenceBytes };
}
export function auditProjectEntryWorkspaceBusinessTransition(root = repository) {
  return verifyProjectEntryWorkspaceBusinessSnapshot(readProjectEntryWorkspaceBusinessSnapshot(root));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { assert.deepEqual(process.argv.slice(2), ["--verify"]); console.log(JSON.stringify(auditProjectEntryWorkspaceBusinessTransition(), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
