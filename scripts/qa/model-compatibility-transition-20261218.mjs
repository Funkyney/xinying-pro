import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { modelPatchSourceInventory, normalizeModelPatchSourceBytes } from "./model-patch-business-transition.mjs";
import { readVideoReferenceReleaseSnapshot, verifyVideoReferenceReleaseSnapshot,
  releaseVideoReferenceVersionTransitionPath, reviewedReleaseVideoReferenceManifestSha256 } from "./release-video-reference-version-transition-20261218.mjs";
import { videoReferencePermissionTransitionPath, videoReferencePermissionBeforePath } from "./video-reference-permission-transition-20261218.mjs";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const modelCompatibilityTransitionPath = "scripts/qa/model-compatibility-transition-20261218.json";
export const modelCompatibilityBeforePath = "tests/fixtures/model-compatibility-before-20261218.json";
// Exact source-freeze review. Never recapture hashes from live source in QA.
export const reviewedModelCompatibilityManifestSha256 = "89e0e98c57462778ec679cd64a4fae16ff80d942184dc69a43b2cb5ff1a5569a";
export const reviewedModelCompatibilityBeforeSha256 = "94031fab7b28135b28095f84192841c09522cd9070d49405a93ecdb71b4ea71c";
export const reviewedModelCompatibilityBeforeCommit = "d5106aac0f16e7fa501d08f9697757cc1151c90f";
export const reviewedModelCompatibilityBeforeInventorySha256 = "a3a5bc00337bc3bb4fa94ac08e27800edb10d0051b54f8edf5c512c1e62e03cd";
export const modelCompatibilityAddedPaths = ["src/main/official-mcp/processing-options.ts", "src/shared/generation-reference-policy.ts"];
export const modelCompatibilityChangedPaths = ["src/core/service.ts", "src/core/typesafe-material-router.ts", "src/core/video-reference-authorization.ts",
  "src/main/ai/generation-plan.ts", "src/main/ai/quick-generation.ts", "src/main/official-mcp/duration-options.ts",
  "src/main/official-mcp/generation-model-adapter.ts", "src/main/official-mcp/generation-model-catalog.ts", "src/main/official-mcp/image-plan.ts",
  "src/main/official-mcp/model-adaptation-contract.ts", "src/main/official-mcp/model-declaration.ts", "src/main/official-mcp/native-material-constraints.ts",
  "src/main/official-mcp/plan.ts", "src/main/official-mcp/portrait-generation.ts", "src/main/official-mcp/service.ts",
  "src/renderer/AiComposerModes.tsx", "src/renderer/App.tsx", "src/shared/ai-quick-generation.ts", "src/shared/generation-options.ts", "src/shared/model-profiles.ts", "src/shared/project-draft.ts"];
export const modelCompatibilityDeclarationPaths = ["official-generation-catalog-capabilities-v1", "official-generation-create", "official-generation-models",
  "official-generation-submit-capabilities-v1", "official-material-detail-capabilities-v1", "official-material-list-capabilities-v1",
  "official-material-upload-capabilities-v1", "official-model-catalog-list-capabilities-v1", "official-model-live-artifacts", "official-model-live-matrix",
  "official-omnihuman-normalized-image-readback", "official-portrait-register-capabilities-v1", "official-portrait-search-capabilities-v1",
  "official-task-status-query-capabilities-v1"].map(name => `tests/fixtures/${name}-20261218.json`);
export const modelCompatibilityPermissions = Object.freeze({ sourceRepairApproved: true, repairOnly: true, installationOrPublicationApproved: false,
  localReplacementAuthorized: false, publicationAuthorized: false, publicationPermissionInherited: false });
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const keys = object => Object.keys(object).sort();
const digest = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const categories = ["model-selection-isolation", "native-reference-routing", "official-contract-compatibility"];
const sourcePath = name => typeof name === "string" && /^src\/(?:[A-Za-z0-9_.@ -]+\/)*[A-Za-z0-9_.@ -]+$/.test(name)
  && !name.split("/").some(part => part === "." || part === "..");

/** Fixed historical evidence including the real release hooks, old verifier,
 * before fixture and manifest. This does not grant its publication rights. */
export function modelCompatibilityHistoricalEvidence(snapshot) {
  return { ...snapshot.repairSnapshot.evidenceBytes,
    [videoReferencePermissionTransitionPath]: snapshot.repairSnapshot.manifestBytes,
    [videoReferencePermissionBeforePath]: snapshot.repairSnapshot.beforeBytes,
    [releaseVideoReferenceVersionTransitionPath]: snapshot.manifestBytes,
    "scripts/qa/video-reference-permission-transition-20261218.mjs": snapshot.repairVerifierBytes,
    ...snapshot.routingBytes };
}

function reviewedManifest(bytes) {
  assert(bytes instanceof Uint8Array, "Exact model-compatibility manifest bytes required");
  assert(digest(reviewedModelCompatibilityManifestSha256), "Model-compatibility source freeze has not been reviewed or pinned");
  assert.equal(sha(bytes), reviewedModelCompatibilityManifestSha256, "Model-compatibility manifest differs from exact reviewed bytes");
  const manifest = JSON.parse(Buffer.from(bytes).toString("utf8"));
  assert.equal(manifest.schemaVersion, 1); assert.equal(manifest.kind, "authorized-model-compatibility-source-repair");
  assert.equal(manifest.reviewedOn, "2026-12-18");
  assert.equal(manifest.before.commit, reviewedModelCompatibilityBeforeCommit);
  assert.equal(manifest.before.sourceTree, "cedae8912420d18590a04c177e15362e02f6d46a");
  assert.equal(manifest.before.version, "1.0.11"); assert.equal(manifest.before.sourceFileCount, 542);
  assert.equal(manifest.before.sourceInventorySha256, reviewedModelCompatibilityBeforeInventorySha256);
  assert.equal(sha(JSON.stringify(manifest.before.sourceInventory)), reviewedModelCompatibilityBeforeInventorySha256);
  assert.deepEqual(Object.keys(manifest.before.sourceInventory), keys(manifest.before.sourceInventory));
  assert.equal(keys(manifest.before.sourceInventory).length, 542);
  assert.equal(manifest.before.fixturePath, modelCompatibilityBeforePath);
  assert.equal(manifest.before.fixtureSha256, reviewedModelCompatibilityBeforeSha256);
  assert.deepEqual(Object.keys(manifest.changed), modelCompatibilityChangedPaths);
  assert.deepEqual(Object.keys(manifest.added), modelCompatibilityAddedPaths);
  assert.deepEqual(manifest.removed, [], "No production source deletion is authorized");
  const expected = { ...manifest.before.sourceInventory };
  for (const [name, item] of Object.entries({ ...manifest.changed, ...manifest.added })) {
    assert(sourcePath(name) && digest(item.afterSha256), `Exact model-compatibility source entry required: ${name}`);
    assert(categories.includes(item.category), `Scoped repair category required: ${name}`);
    assert(typeof item.reason === "string" && item.reason.length >= 40 && item.reason.length <= 1000, `Scoped repair reason required: ${name}`);
    if (Object.hasOwn(manifest.changed, name)) {
      assert.equal(item.beforeSha256, manifest.before.sourceInventory[name]); assert.notEqual(item.beforeSha256, item.afterSha256);
    } else assert(!Object.hasOwn(manifest.before.sourceInventory, name), `Added source already existed: ${name}`);
    expected[name] = item.afterSha256;
  }
  assert.deepEqual(manifest.after.sourceInventory, Object.fromEntries(Object.entries(expected).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)));
  assert.deepEqual(Object.keys(manifest.after.sourceInventory), keys(manifest.after.sourceInventory));
  assert.equal(manifest.after.version, "1.0.11"); assert.equal(manifest.after.sourceFileCount, 544);
  assert.equal(sha(JSON.stringify(manifest.after.sourceInventory)), manifest.after.sourceInventorySha256);
  assert.deepEqual(manifest.after.permissions, modelCompatibilityPermissions);
  assert.deepEqual(Object.keys(manifest.officialDeclarations), modelCompatibilityDeclarationPaths);
  for (const inventory of [manifest.before.sourceInventory, manifest.preservedEvidence, manifest.officialDeclarations])
    for (const [name, hash] of Object.entries(inventory)) assert(digest(hash), `Exact inventory digest required: ${name}`);
  assert.equal(manifest.historicalRelease.manifestPath, releaseVideoReferenceVersionTransitionPath);
  assert.equal(manifest.historicalRelease.manifestSha256, reviewedReleaseVideoReferenceManifestSha256);
  assert.equal(manifest.historicalRelease.publicationPermissionInherited, false);
  assert.deepEqual(manifest.boundaries, { runtimeOrBusinessNetworkInvoked: false, uploadOrGenerationPerformed: false,
    userProfileRead: false, historicalGateOrFixtureRewritten: false, packageOrSecurityPolicyChanged: false,
    priorPermissionGrantsUpgraded: false, installationOrPublicationApproved: false });
  return manifest;
}

function releasedBytes(beforeBytes, manifest) {
  assert(beforeBytes instanceof Uint8Array && sha(beforeBytes) === reviewedModelCompatibilityBeforeSha256, "Fixed model-compatibility before fixture bytes changed");
  const fixture = JSON.parse(Buffer.from(beforeBytes).toString("utf8"));
  assert.equal(fixture.schemaVersion, 1); assert.equal(fixture.kind, "model-compatibility-released-source-bytes");
  assert.equal(fixture.commit, reviewedModelCompatibilityBeforeCommit);
  assert.equal(fixture.provenance, `git show ${reviewedModelCompatibilityBeforeCommit}:<exact enumerated path>; read-only fixed released source, never recaptured from working tree`);
  assert.deepEqual(Object.keys(fixture.files), modelCompatibilityChangedPaths);
  return Object.fromEntries(modelCompatibilityChangedPaths.map(name => {
    const item = fixture.files[name]; assert.deepEqual(keys(item), ["bytes", "encoding", "sha256", "size"]);
    assert.equal(item.encoding, "gzip+base64"); assert(typeof item.bytes === "string" && item.bytes.length <= 4 * 1024 * 1024);
    const compressed = Buffer.from(item.bytes, "base64"); assert.equal(compressed.toString("base64"), item.bytes);
    const bytes = gunzipSync(compressed, { maxOutputLength: 4 * 1024 * 1024 });
    assert.equal(bytes.length, item.size); assert.equal(sha(bytes), item.sha256);
    assert.equal(sha(normalizeModelPatchSourceBytes(name, bytes)), manifest.before.sourceInventory[name]);
    return [name, bytes];
  }));
}

function inverseReleaseSnapshot(snapshot, manifest) {
  const sourceBytes = { ...snapshot.releaseSnapshot.repairSnapshot.sourceBytes, ...releasedBytes(snapshot.beforeBytes, manifest) };
  for (const name of modelCompatibilityAddedPaths) delete sourceBytes[name];
  assert.deepEqual(modelPatchSourceInventory(sourceBytes), manifest.before.sourceInventory, "Exact full 542-source historical inverse required");
  return { ...snapshot.releaseSnapshot, repairSnapshot: { ...snapshot.releaseSnapshot.repairSnapshot, sourceBytes } };
}

/** Full current source + immutable evidence + official declarations MUST pass
 * before any historical byte is exposed. Old release rights remain historical. */
export function verifyModelCompatibilityBusinessSnapshot(snapshot) {
  assert.deepEqual(keys(snapshot), ["beforeBytes", "declarationBytes", "manifestBytes", "releaseSnapshot"], "Exact model-compatibility snapshot inventory required");
  const manifest = reviewedManifest(snapshot.manifestBytes), current = modelPatchSourceInventory(snapshot.releaseSnapshot.repairSnapshot.sourceBytes);
  assert.deepEqual(keys(current), keys(manifest.after.sourceInventory), "Complete model-compatibility src inventory differs");
  for (const [name, hash] of Object.entries(manifest.after.sourceInventory)) assert.equal(current[name], hash, `Source differs from exact reviewed model-compatibility repair: ${name}`);
  assert.equal(keys(current).length, 544); assert.equal(sha(JSON.stringify(current)), manifest.after.sourceInventorySha256);
  const evidence = modelCompatibilityHistoricalEvidence(snapshot.releaseSnapshot);
  assert.deepEqual(keys(evidence), keys(manifest.preservedEvidence), "Exact model-compatibility historical evidence inventory required");
  for (const [name, hash] of Object.entries(manifest.preservedEvidence)) assert.equal(sha(evidence[name]), hash, `Historical evidence differs: ${name}`);
  assert.deepEqual(keys(snapshot.declarationBytes), modelCompatibilityDeclarationPaths, "Exact official model declaration inventory required");
  for (const [name, hash] of Object.entries(manifest.officialDeclarations)) assert.equal(sha(snapshot.declarationBytes[name]), hash, `Official declaration differs: ${name}`);
  const historical = verifyVideoReferenceReleaseSnapshot(inverseReleaseSnapshot(snapshot, manifest));
  assert.equal(historical.currentSourceFiles, 542); assert.equal(historical.videoReferenceSourceInventorySha256, reviewedModelCompatibilityBeforeInventorySha256);
  return { schemaVersion: 1, kind: manifest.kind, version: "1.0.11", beforeCommit: reviewedModelCompatibilityBeforeCommit,
    beforeSourceFiles: 542, currentSourceFiles: 544, changedSourceFiles: [...modelCompatibilityChangedPaths], addedSourceFiles: [...modelCompatibilityAddedPaths],
    removedSourceFiles: [], manifestSha256: sha(snapshot.manifestBytes), currentSourceInventorySha256: manifest.after.sourceInventorySha256,
    completeSourceInventoryVerified: true, onlyEnumeratedAuthorizedChanges: true, historicalReleaseVerified: true,
    immutableHistoricalEvidencePreserved: true, officialDeclarationBytesPreserved: true, historicalGatesRewritten: false,
    userProfileRead: false, generationOrUploadPerformed: false, securityPolicyChanged: false, ...modelCompatibilityPermissions };
}

/** Only historical QA consumers receive this 542-source release snapshot;
 * it is never returned as approval to package the current 544-source repair. */
export function projectModelCompatibilityToVideoReferenceReleaseSnapshot(snapshot) {
  verifyModelCompatibilityBusinessSnapshot(snapshot);
  return inverseReleaseSnapshot(snapshot, reviewedManifest(snapshot.manifestBytes));
}

export function readModelCompatibilityOrdinary(root, name) {
  assert(typeof name === "string" && !path.isAbsolute(name) && !name.split(/[\\/]/).some(part => !part || part === "." || part === ".."), "Ordinary relative proof path required");
  const parts = name.split("/");
  for (let index = 0; index <= parts.length; index++) {
    const file = path.join(root, ...parts.slice(0, index)), stat = fs.lstatSync(file);
    assert(!stat.isSymbolicLink() && (index < parts.length ? stat.isDirectory() : stat.isFile()) && fs.realpathSync(file) === file,
      "Model-compatibility audit rejects links/nonordinary inputs");
  }
  return fs.readFileSync(path.join(root, ...parts));
}

/** Read-only: no Git, writes, profile, business network or application runtime. */
export function readModelCompatibilityBusinessSnapshot(root = repository) {
  root = path.resolve(root); const read = name => readModelCompatibilityOrdinary(root, name);
  return { manifestBytes: read(modelCompatibilityTransitionPath), beforeBytes: read(modelCompatibilityBeforePath),
    releaseSnapshot: readVideoReferenceReleaseSnapshot(root), declarationBytes: Object.fromEntries(modelCompatibilityDeclarationPaths.map(name => [name, read(name)])) };
}
export function auditModelCompatibilityBusinessTransition(root = repository) {
  return verifyModelCompatibilityBusinessSnapshot(readModelCompatibilityBusinessSnapshot(root));
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { assert.deepEqual(process.argv.slice(2), ["--verify"]); console.log(JSON.stringify(auditModelCompatibilityBusinessTransition(), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
