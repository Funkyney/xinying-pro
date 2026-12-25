import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { modelPatchSourceInventory, normalizeModelPatchSourceBytes } from "./model-patch-business-transition.mjs";
import { readSubmissionReceiptUiRepairSnapshot, verifySubmissionReceiptUiRepairSnapshot } from "./local-submission-receipt-ui-repair-20261223.mjs";

export const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const officialModelUpdateSourceReviewPath = "scripts/qa/official-model-update-source-transition-20261223.json";
export const officialModelUpdateSourceBeforePath = "tests/fixtures/official-model-update-source-before-20261223.json";
// Independently reviewed exact 35-change / 6-addition source-only transition.
// The inverse was checked against the untouched 545-source diagnostic proof;
// this approval does not authorize installation, publication or generation.
export const reviewedOfficialModelUpdateSourceManifestSha256 = "c8ca460a117f6c8c9bfb4eefc0ea010167ca7f5b058c6b495110a99b2ab3a50c";
export const reviewedOfficialModelUpdateSourceBeforeSha256 = "5c2c2eb50e6ec81cf90a0320b6ac3205145884726c68dd3e063f726f2f4adc17";
export const officialModelUpdateSourceBaseline = Object.freeze({
  version: "1.0.14", sourceFiles: 545,
  sourceInventorySha256: "6ca356dfee228c84fc507095895544a4f851981a532aab6b8f5bfd02282a66f1",
  predecessorVerifierPath: "scripts/qa/local-submission-receipt-ui-repair-20261223.mjs",
  predecessorVerifierSha256: "7b6ae2b8da2f4d231c1a7b1a410b86ffbb532826d49a17c980ce1c3611ef4308",
  predecessorManifestPath: "scripts/qa/local-submission-receipt-ui-repair-20261223.json",
  predecessorManifestSha256: "b54e4a4b0ce3f137585e122d81d91f2cc0a21bddee544bcdc1311e6c9b521a93",
});
export const officialModelUpdateSourcePermissions = Object.freeze({ sourceRepairApproved: true, candidateBuildApproved: false,
  localReplacementAuthorized: false, publicationAuthorized: false, versionChangeAuthorized: false,
  credentialsOrProfileAccessAuthorized: false, generationOrUploadAuthorized: false });
export const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const keys = value => Object.keys(value).sort();
const digest = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const sourcePath = name => typeof name === "string" && /^src\/(?:[A-Za-z0-9_.@ -]+\/)*[A-Za-z0-9_.@ -]+$/.test(name)
  && !name.split("/").some(part => part === "." || part === ".." || /[. ]$/.test(part));
const declarationPath = name => typeof name === "string" && /^tests\/fixtures\/[A-Za-z0-9_.-]+\.json$/.test(name);
function inventory(value) {
  assert(value && typeof value === "object" && !Array.isArray(value));
  assert.deepEqual(Object.keys(value), keys(value), "Complete source inventories must be sorted");
  for (const [name, hash] of Object.entries(value)) assert(sourcePath(name) && digest(hash), "Ordinary exact source inventory entry required");
}
function reviewShape(review) {
  assert.deepEqual(keys(review), ["added", "after", "authorization", "before", "beforeFixture", "changes", "kind", "officialDeclarations", "schemaVersion", "version"]);
  assert.equal(review.schemaVersion, 1); assert.equal(review.kind, "official-model-update-source-only-20261223");
  assert.equal(review.version, "1.0.14"); assert.deepEqual(review.authorization, officialModelUpdateSourcePermissions);
  assert.deepEqual(review.before, officialModelUpdateSourceBaseline);
  assert.deepEqual(keys(review.after), ["sourceFiles", "sourceInventorySha256"]);
  assert(Number.isSafeInteger(review.after.sourceFiles) && review.after.sourceFiles >= 545 && digest(review.after.sourceInventorySha256));
  assert.deepEqual(keys(review.beforeFixture), ["path", "sha256"]);
  assert.equal(review.beforeFixture.path, officialModelUpdateSourceBeforePath); assert(digest(review.beforeFixture.sha256));
  for (const collection of [review.changes, review.added, review.officialDeclarations]) assert.deepEqual(Object.keys(collection), keys(collection));
  assert(keys(review.officialDeclarations).length > 0, "A model update needs exact newly captured official declarations");
  for (const name of [...keys(review.changes), ...keys(review.added)]) assert(sourcePath(name));
  for (const [name, hash] of Object.entries(review.officialDeclarations)) assert(declarationPath(name) && digest(hash));
}
/** A pure consistency check is not approval. In particular, accepting this
 * in-memory shape never lends the predecessor's installation/release grants. */
export function verifyOfficialModelUpdateSourceDelta(before, after, review) {
  reviewShape(review); inventory(before); inventory(after);
  assert.equal(keys(before).length, 545); assert.equal(sha256(JSON.stringify(before)), officialModelUpdateSourceBaseline.sourceInventorySha256);
  assert.deepEqual(keys(before).filter(name => !Object.hasOwn(after, name)), [], "Source deletion or renaming is not authorized");
  const changed = keys(before).filter(name => before[name] !== after[name]), added = keys(after).filter(name => !Object.hasOwn(before, name));
  assert(changed.length + added.length > 0, "A no-op is not a model adaptation transition");
  assert.deepEqual(keys(review.changes), changed, "Only the exact independently reviewed changes are permitted");
  assert.deepEqual(keys(review.added), added, "Only the exact independently reviewed additions are permitted");
  for (const name of changed) {
    const item = review.changes[name]; assert.deepEqual(keys(item), ["afterSha256", "beforeSha256"]);
    assert.equal(item.beforeSha256, before[name]); assert.equal(item.afterSha256, after[name]);
  }
  for (const name of added) { const item = review.added[name]; assert.deepEqual(keys(item), ["sha256"]); assert.equal(item.sha256, after[name]); }
  assert.equal(review.after.sourceFiles, keys(after).length); assert.equal(review.after.sourceInventorySha256, sha256(JSON.stringify(after)));
  return { exactChangedSources: changed, exactAddedSources: added, currentSourceFiles: keys(after).length, currentSourceInventorySha256: review.after.sourceInventorySha256 };
}
function pinned() {
  assert(digest(reviewedOfficialModelUpdateSourceManifestSha256) && digest(reviewedOfficialModelUpdateSourceBeforeSha256),
    "Model-update source transition is not independently reviewed/pinned; no acceptance or historical projection is authorized");
}
const sourceBytes = receipt => receipt.releaseSnapshot.historicalSnapshot.historicalSnapshot.compatibilitySnapshot.releaseSnapshot.repairSnapshot.sourceBytes;
function restoreReceiptSources(receipt, sources) {
  const current = receipt.releaseSnapshot, previous = current.historicalSnapshot, compatibility = previous.historicalSnapshot;
  const release = compatibility.compatibilitySnapshot.releaseSnapshot;
  return { ...receipt, releaseSnapshot: { ...current, historicalSnapshot: { ...previous, historicalSnapshot: { ...compatibility,
    compatibilitySnapshot: { ...compatibility.compatibilitySnapshot, releaseSnapshot: { ...release,
      repairSnapshot: { ...release.repairSnapshot, sourceBytes: sources } } } } } } };
}
function fixedBefore(bytes, review) {
  assert.equal(sha256(bytes), reviewedOfficialModelUpdateSourceBeforeSha256, "The fixed 545-source before fixture changed");
  assert.equal(review.beforeFixture.sha256, reviewedOfficialModelUpdateSourceBeforeSha256);
  const fixture = JSON.parse(Buffer.from(bytes).toString("utf8"));
  assert.deepEqual(keys(fixture), ["files", "kind", "predecessorManifestSha256", "schemaVersion", "sourceInventory", "version"]);
  assert.equal(fixture.schemaVersion, 1); assert.equal(fixture.kind, "official-model-update-545-before-source-bytes");
  assert.equal(fixture.version, "1.0.14"); assert.equal(fixture.predecessorManifestSha256, officialModelUpdateSourceBaseline.predecessorManifestSha256);
  inventory(fixture.sourceInventory); assert.equal(keys(fixture.sourceInventory).length, 545);
  assert.equal(sha256(JSON.stringify(fixture.sourceInventory)), officialModelUpdateSourceBaseline.sourceInventorySha256);
  assert.deepEqual(keys(fixture.files), keys(review.changes), "Before bytes must cover exactly the changed predecessor paths");
  const files = Object.fromEntries(keys(fixture.files).map(name => {
    const item = fixture.files[name]; assert.deepEqual(keys(item), ["bytes", "encoding", "sha256", "size"]);
    assert.equal(item.encoding, "gzip+base64"); assert(Number.isSafeInteger(item.size) && item.size > 0 && item.size <= 4 * 1024 * 1024);
    assert(typeof item.bytes === "string" && item.bytes.length <= 8 * 1024 * 1024 && digest(item.sha256));
    const raw = gunzipSync(Buffer.from(item.bytes, "base64"), { maxOutputLength: 4 * 1024 * 1024 });
    assert.equal(raw.length, item.size); assert.equal(sha256(raw), item.sha256);
    assert.equal(sha256(normalizeModelPatchSourceBytes(name, raw)), fixture.sourceInventory[name]); return [name, raw];
  }));
  return { inventory: fixture.sourceInventory, files };
}
function approved(snapshot) {
  pinned(); assert.deepEqual(keys(snapshot), ["beforeBytes", "manifestBytes", "newDeclarationBytes", "predecessorSnapshot", "predecessorVerifierBytes"]);
  assert.equal(sha256(snapshot.manifestBytes), reviewedOfficialModelUpdateSourceManifestSha256, "Independently reviewed model-update manifest bytes changed");
  const review = JSON.parse(Buffer.from(snapshot.manifestBytes).toString("utf8")); reviewShape(review);
  assert.equal(sha256(snapshot.predecessorVerifierBytes), officialModelUpdateSourceBaseline.predecessorVerifierSha256, "The diagnostic predecessor gate must remain unchanged");
  assert.equal(sha256(snapshot.predecessorSnapshot.manifestBytes), officialModelUpdateSourceBaseline.predecessorManifestSha256, "The diagnostic predecessor proof must remain unchanged");
  const before = fixedBefore(snapshot.beforeBytes, review), sources = sourceBytes(snapshot.predecessorSnapshot);
  const delta = verifyOfficialModelUpdateSourceDelta(before.inventory, modelPatchSourceInventory(sources), review);
  assert.deepEqual(keys(snapshot.newDeclarationBytes), keys(review.officialDeclarations));
  for (const [name, hash] of Object.entries(review.officialDeclarations)) assert.equal(sha256(snapshot.newDeclarationBytes[name]), hash, "Exact new official declaration bytes changed");
  const inverse = { ...sources, ...before.files }; for (const name of delta.exactAddedSources) delete inverse[name];
  assert.deepEqual(modelPatchSourceInventory(inverse), before.inventory, "The complete inverse must retain the diagnostic 545-source repair");
  const predecessorSnapshot = restoreReceiptSources(snapshot.predecessorSnapshot, inverse), predecessor = verifySubmissionReceiptUiRepairSnapshot(predecessorSnapshot);
  assert.equal(predecessor.currentSourceFiles, 545); assert.equal(predecessor.currentSourceInventorySha256, officialModelUpdateSourceBaseline.sourceInventorySha256);
  return { predecessorSnapshot, report: { kind: "official-model-update-source-only-proof", version: "1.0.14", repairOnly: true,
    formalReleaseApproved: false, ...delta, ...officialModelUpdateSourcePermissions, historicalPublicationPermissionInherited: false,
    predecessorDiagnosticRepairVerified: true, diagnosticSourceFiles: 545, profileReadOrCopied: false, uploads: 0, generations: 0,
    manifestSha256: sha256(snapshot.manifestBytes) } };
}
export function verifyOfficialModelUpdateSourceSnapshot(snapshot) { return approved(snapshot).report; }
export function projectReviewedOfficialModelUpdateSourceSnapshot(snapshot) { return approved(snapshot); }
function ordinaryBytes(root, name) {
  assert(typeof name === "string" && !path.isAbsolute(name) && !name.split(/[\\/]/).some(part => !part || part === "." || part === ".."));
  const absolute = path.resolve(root, name); assert(absolute.startsWith(path.resolve(root) + path.sep)); let cursor = path.parse(absolute).root;
  for (const part of path.relative(cursor, absolute).split(path.sep)) {
    cursor = path.join(cursor, part); const stat = fs.lstatSync(cursor);
    assert(!stat.isSymbolicLink() && (cursor === absolute ? stat.isFile() : stat.isDirectory())); assert.equal(fs.realpathSync(cursor), cursor);
  }
  return fs.readFileSync(absolute);
}
export function readOfficialModelUpdateSourceSnapshot(root = repository) {
  pinned();
  const manifestBytes = ordinaryBytes(root, officialModelUpdateSourceReviewPath);
  assert.equal(sha256(manifestBytes), reviewedOfficialModelUpdateSourceManifestSha256);
  const review = JSON.parse(manifestBytes.toString("utf8")); reviewShape(review);
  return { manifestBytes, beforeBytes: ordinaryBytes(root, officialModelUpdateSourceBeforePath),
    predecessorVerifierBytes: ordinaryBytes(root, officialModelUpdateSourceBaseline.predecessorVerifierPath),
    predecessorSnapshot: readSubmissionReceiptUiRepairSnapshot(root),
    newDeclarationBytes: Object.fromEntries(keys(review.officialDeclarations).map(name => [name, ordinaryBytes(root, name)])) };
}
export function auditOfficialModelUpdateSource(root = repository) { return verifyOfficialModelUpdateSourceSnapshot(readOfficialModelUpdateSourceSnapshot(root)); }
/** Test-consumer bridge only. A still-exact diagnostic baseline needs its own
 * existing approval; any newer source needs this separately pinned transition.
 * No catch-and-accept, skip flag or inherited installation grant exists. */
export function readReviewedOfficialModelUpdatePredecessorSnapshot(root = repository) {
  const actual = readSubmissionReceiptUiRepairSnapshot(root);
  if (sha256(JSON.stringify(modelPatchSourceInventory(sourceBytes(actual)))) === officialModelUpdateSourceBaseline.sourceInventorySha256) {
    verifySubmissionReceiptUiRepairSnapshot(actual); return actual;
  }
  return projectReviewedOfficialModelUpdateSourceSnapshot(readOfficialModelUpdateSourceSnapshot(root)).predecessorSnapshot;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { assert.deepEqual(process.argv.slice(2), ["--verify"]); console.log(JSON.stringify(auditOfficialModelUpdateSource(), null, 2)); }
  catch (error) { console.error(error.stack); process.exitCode = 1; }
}
