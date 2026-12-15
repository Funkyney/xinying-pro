import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { modelPatchSourceInventory, modelPatchTransitionPath, normalizeModelPatchSourceBytes,
  reviewedModelPatchManifestSha256, verifyModelPatchBusinessSnapshot } from "./model-patch-business-transition.mjs";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const materialLibraryTransitionPath = "scripts/qa/material-library-transition-20261216.json";
export const materialLibraryBeforePath = "tests/fixtures/material-library-before-20261216.json";
export const reviewedMaterialLibraryManifestSha256 = "76553f062587f410771ca57ff5980e2345f17570d88fdff53e8c0e9bea4596b4";
export const reviewedMaterialLibraryBeforeSha256 = "0c94e1fa96906da6da17a71f849285cdf0f4dca57d084de206c9b1b1c0872790";
export const reviewedMaterialLibraryBeforeCommit = "57798078b8bf2eb752809ca9757d97f1d83b2d34";
export const reviewedMaterialLibraryBeforeInventorySha256 = "a8467e4dbe1f83a5dd2c81ab828b78b8e8a4122b89c60ed993fa6b6055796852";
const priorVerifierPath = "scripts/qa/model-patch-business-transition.mjs";
const reviewedPriorVerifierSha256 = "6a4363ecf7abb25ca1483010b06800c6211c6902afc1d029103969744c539d37";
const changedNames = ["src/main/official-mcp/material-library.ts", "src/main/official-mcp/project-material-membership.ts",
  "src/main/official-mcp/rejection.ts", "src/main/official-mcp/service.ts", "src/renderer/components/ResultLibrarySync.tsx", "src/shared/contracts.ts"];
const addedNames = ["src/main/official-mcp/material-list-protocol.ts", "src/main/official-mcp/session-material-membership.ts"];
const officialNames = ["tests/fixtures/official-material-list-20261216.json", "tests/fixtures/official-session-material-membership-20261216.json"];
const categories = ["atomic-material-sync", "declared-page-protocol", "exact-material-membership", "scoped-session-membership", "sync-feedback"];
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const keys = value => Object.keys(value).sort();
const digest = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const sourcePath = name => typeof name === "string" && /^src\/(?:[A-Za-z0-9_.@ -]+\/)*[A-Za-z0-9_.@ -]+$/.test(name)
  && !name.split("/").some(part => part === "." || part === "..");
const evidencePath = name => typeof name === "string" && /^(?:scripts\/|tests\/fixtures\/)[A-Za-z0-9_.\/-]+$/.test(name)
  && !name.split("/").some(part => part === "." || part === "..");

function manifestFrom(bytes) {
  assert(bytes instanceof Uint8Array, "Exact reviewed material-library manifest bytes required");
  assert.equal(sha(bytes), reviewedMaterialLibraryManifestSha256, "Material-library manifest differs from the exact reviewed bytes");
  const manifest = JSON.parse(Buffer.from(bytes).toString("utf8"));
  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.kind, "authorized-material-library-business-transition");
  assert.equal(manifest.reviewedOn, "2026-12-16");
  assert.deepEqual(keys(manifest.authorizationCategories), categories);
  assert.equal(manifest.before.commit, reviewedMaterialLibraryBeforeCommit);
  assert.equal(manifest.before.version, "1.0.7");
  assert.equal(manifest.before.sourceFileCount, 538);
  assert.equal(manifest.before.sourceInventorySha256, reviewedMaterialLibraryBeforeInventorySha256);
  assert.equal(manifest.before.fixturePath, materialLibraryBeforePath);
  assert.equal(manifest.before.fixtureSha256, reviewedMaterialLibraryBeforeSha256);
  assert.deepEqual(keys(manifest.changed), changedNames);
  assert.deepEqual(keys(manifest.added), addedNames);
  assert.deepEqual(manifest.removed, [], "Material-library repair does not authorize source deletion");
  for (const collection of [manifest.changed, manifest.added]) {
    assert.deepEqual(Object.keys(collection), keys(collection), "Authorized source entries require deterministic path order");
    for (const [name, entry] of Object.entries(collection)) {
      assert(sourcePath(name) && digest(entry.afterSha256), `Exact material-library source hash required: ${name}`);
      assert(categories.includes(entry.category), `Explicit material-library category required: ${name}`);
      assert(typeof entry.reason === "string" && entry.reason.length >= 40 && entry.reason.length <= 1000, `Scoped repair reason required: ${name}`);
      if (collection === manifest.changed) assert(digest(entry.beforeSha256) && entry.beforeSha256 !== entry.afterSha256, `A real released-source transition is required: ${name}`);
    }
  }
  assert.deepEqual(keys(manifest.officialDeclarations), officialNames);
  for (const collection of [manifest.preservedEvidence, manifest.officialDeclarations]) for (const [name, value] of Object.entries(collection))
    assert(evidencePath(name) && digest(value), `Exact declaration/evidence hash required: ${name}`);
  assert.equal(manifest.preservedEvidence[modelPatchTransitionPath], reviewedModelPatchManifestSha256);
  assert.equal(manifest.preservedEvidence[priorVerifierPath], reviewedPriorVerifierSha256);
  assert.equal(manifest.after.sourceFileCount, 540);
  assert.equal(manifest.after.packageVersion, "1.0.7");
  assert.equal(manifest.after.releaseApproved, false);
  assert(digest(manifest.after.sourceInventorySha256));
  assert.deepEqual(manifest.boundaries, { generationOrUploadPerformed: false, identityOrContextChanged: false,
    packageOrVersionChanged: false, userDataRead: false, installationOrPublicationApproved: false });
  return manifest;
}

function priorInventory(evidenceBytes, manifest) {
  const bytes = evidenceBytes[modelPatchTransitionPath];
  assert(bytes instanceof Uint8Array && sha(bytes) === reviewedModelPatchManifestSha256, "Historical model-patch manifest bytes changed");
  const previous = JSON.parse(Buffer.from(bytes).toString("utf8"));
  const expectedEvidence = { ...previous.preservedEvidence, ...previous.officialDeclarations,
    [modelPatchTransitionPath]: reviewedModelPatchManifestSha256, [priorVerifierPath]: reviewedPriorVerifierSha256 };
  assert.deepEqual(manifest.preservedEvidence, Object.fromEntries(keys(expectedEvidence).map(name => [name, expectedEvidence[name]])), "Material-library repair must preserve the complete exact prior evidence chain");
  const inventory = { ...previous.before.sourceInventory };
  for (const [name, entry] of Object.entries(previous.changed)) inventory[name] = entry.afterSha256;
  for (const [name, entry] of Object.entries(previous.added)) inventory[name] = entry.afterSha256;
  const ordered = Object.fromEntries(keys(inventory).map(name => [name, inventory[name]]));
  assert.equal(keys(ordered).length, 538);
  assert.equal(sha(JSON.stringify(ordered)), reviewedMaterialLibraryBeforeInventorySha256, "Complete released 1.0.7 source inventory changed");
  return { inventory: ordered, previous };
}

function releasedChangedBytes(beforeBytes, manifest, inventory) {
  assert(beforeBytes instanceof Uint8Array && sha(beforeBytes) === reviewedMaterialLibraryBeforeSha256, "Fixed released source fixture bytes changed");
  const fixture = JSON.parse(Buffer.from(beforeBytes).toString("utf8"));
  assert.equal(fixture.schemaVersion, 1);
  assert.equal(fixture.kind, "material-library-released-source-bytes");
  assert.equal(fixture.commit, reviewedMaterialLibraryBeforeCommit);
  assert.equal(fixture.provenance, `git show ${reviewedMaterialLibraryBeforeCommit}:<exact enumerated path>; read-only fixed released source, never recaptured from working tree`);
  assert.deepEqual(keys(fixture.files), changedNames, "Only the exact enumerated released source files may be restored");
  return Object.fromEntries(changedNames.map(name => {
    const entry = fixture.files[name];
    assert.deepEqual(keys(entry), ["bytes", "encoding", "sha256", "size"]);
    assert.equal(entry.encoding, "gzip+base64");
    assert(typeof entry.bytes === "string" && entry.bytes.length <= 2 * 1024 * 1024);
    const compressed = Buffer.from(entry.bytes, "base64");
    assert.equal(compressed.toString("base64"), entry.bytes, `Noncanonical released source encoding: ${name}`);
    const bytes = gunzipSync(compressed, { maxOutputLength: 1024 * 1024 });
    assert.equal(bytes.length, entry.size);
    assert.equal(sha(bytes), entry.sha256, `Released source bytes changed: ${name}`);
    assert.equal(sha(normalizeModelPatchSourceBytes(name, bytes)), inventory[name], `Released source is not the pinned 1.0.7 file: ${name}`);
    assert.equal(manifest.changed[name].beforeSha256, inventory[name]);
    return [name, bytes];
  }));
}

/** This independently scoped repair proof validates ALL current src files and
 * old/new evidence first. It grants no release, generation or profile access. */
export function verifyMaterialLibraryBusinessSnapshot({ manifestBytes, beforeBytes, sourceBytes, evidenceBytes }) {
  const manifest = manifestFrom(manifestBytes);
  const expectedEvidence = { ...manifest.preservedEvidence, ...manifest.officialDeclarations };
  assert.deepEqual(keys(evidenceBytes), keys(expectedEvidence), "Exact material-library declaration/evidence inventory required");
  for (const [name, expected] of Object.entries(expectedEvidence)) assert.equal(sha(evidenceBytes[name]), expected, `Historical gate or official declaration bytes changed: ${name}`);
  const { inventory, previous } = priorInventory(evidenceBytes, manifest);
  const released = releasedChangedBytes(beforeBytes, manifest, inventory);
  const expected = { ...inventory };
  for (const [name, entry] of Object.entries(manifest.changed)) expected[name] = entry.afterSha256;
  for (const [name, entry] of Object.entries(manifest.added)) {
    assert(!Object.hasOwn(inventory, name), `New repair helper already existed: ${name}`);
    expected[name] = entry.afterSha256;
  }
  const current = modelPatchSourceInventory(sourceBytes);
  assert.deepEqual(keys(current), keys(expected), "Complete material-library src inventory differs: unlisted source added, deleted or renamed");
  for (const [name, expectedHash] of Object.entries(expected)) assert.equal(current[name], expectedHash, `Source differs from the exact authorized material-library repair: ${name}`);
  assert.equal(keys(current).length, 540);
  assert.equal(sha(JSON.stringify(current)), manifest.after.sourceInventorySha256, "Complete current material-library source inventory digest differs");
  // This is an exact inverse of the enumerated change, not a historical hash
  // rewrite: the UNCHANGED prior verifier independently checks all 538 files.
  const historicalSource = { ...sourceBytes, ...released };
  for (const name of addedNames) delete historicalSource[name];
  const historicalEvidence = Object.fromEntries([...keys(previous.preservedEvidence), ...keys(previous.officialDeclarations)].map(name => [name, evidenceBytes[name]]));
  const historical = verifyModelPatchBusinessSnapshot({ manifestBytes: evidenceBytes[modelPatchTransitionPath], sourceBytes: historicalSource, evidenceBytes: historicalEvidence });
  assert.equal(historical.currentSourceInventorySha256, reviewedMaterialLibraryBeforeInventorySha256);
  return { schemaVersion: 1, kind: manifest.kind, beforeCommit: manifest.before.commit, beforeVersion: "1.0.7", packageVersion: "1.0.7",
    beforeSourceFiles: 538, currentSourceFiles: 540, changedSourceFiles: changedNames, addedSourceFiles: addedNames, removedSourceFiles: [],
    manifestSha256: sha(manifestBytes), beforeSourceInventorySha256: reviewedMaterialLibraryBeforeInventorySha256,
    currentSourceInventorySha256: manifest.after.sourceInventorySha256, completeSourceInventoryVerified: true,
    onlyEnumeratedAuthorizedChanges: true, historicalModelPatchVerified: true, immutableHistoricalEvidencePreserved: true,
    officialDeclarationBytesPreserved: true, historicalGatesRewritten: false, unchangedBusinessClaim: false,
    artifactBaselinesRead: false, userProfileRead: false, generationOrUploadPerformed: false, installationOrPublicationApproved: false };
}

/** For HISTORICAL tests only. Current source is verified before any inverse
 * projection; no unknown source can be laundered into an accepted baseline. */
export function projectMaterialLibraryToReleasedSource(snapshot) {
  const report = verifyMaterialLibraryBusinessSnapshot(snapshot), manifest = manifestFrom(snapshot.manifestBytes);
  const { inventory } = priorInventory(snapshot.evidenceBytes, manifest);
  const sourceBytes = { ...snapshot.sourceBytes, ...releasedChangedBytes(snapshot.beforeBytes, manifest, inventory) };
  for (const name of addedNames) delete sourceBytes[name];
  return { sourceBytes, report };
}

function ordinary(file, directory = false) {
  const stat = fs.lstatSync(file);
  assert(!stat.isSymbolicLink() && (directory ? stat.isDirectory() : stat.isFile()) && fs.realpathSync(file) === file, `Material-library audit rejects links or nonordinary targets: ${file}`);
}
function walk(directory) {
  ordinary(directory, true);
  return fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0).flatMap(entry => {
    const file = path.join(directory, entry.name); ordinary(file, entry.isDirectory());
    return entry.isDirectory() ? walk(file) : [file];
  });
}

/** Strict fixed-file reader for portable CI/source tests. No Git runtime,
 * artifacts, database, account configuration or network is consulted. */
export function readMaterialLibraryBusinessSnapshot(root = repository) {
  root = path.resolve(root); ordinary(root, true);
  const read = name => {
    assert(evidencePath(name), `Invalid material-library evidence path: ${name}`);
    const parts = name.split("/");
    for (let index = 1; index < parts.length; index++) ordinary(path.join(root, ...parts.slice(0, index)), true);
    const file = path.join(root, ...parts); ordinary(file); return fs.readFileSync(file);
  };
  const manifestBytes = read(materialLibraryTransitionPath), manifest = manifestFrom(manifestBytes);
  const beforeBytes = read(materialLibraryBeforePath);
  const evidenceBytes = Object.fromEntries([...keys(manifest.preservedEvidence), ...keys(manifest.officialDeclarations)].map(name => [name, read(name)]));
  const sourceBytes = Object.fromEntries(walk(path.join(root, "src")).map(file => [path.relative(root, file).split(path.sep).join("/"), fs.readFileSync(file)]));
  return { manifestBytes, beforeBytes, sourceBytes, evidenceBytes };
}
export function auditMaterialLibraryBusinessTransition(root = repository) {
  return verifyMaterialLibraryBusinessSnapshot(readMaterialLibraryBusinessSnapshot(root));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { assert.deepEqual(process.argv.slice(2), ["--verify"]); console.log(JSON.stringify(auditMaterialLibraryBusinessTransition(), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
