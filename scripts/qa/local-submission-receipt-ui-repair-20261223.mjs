import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { modelPatchSourceInventory, normalizeModelPatchSourceBytes } from "./model-patch-business-transition.mjs";
import { readVideoAuthorizationLegacyReleaseSnapshot, verifyVideoAuthorizationLegacyReleaseSnapshot } from "./release-video-authorization-legacy-version-transition-20261220.mjs";

export const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const submissionReceiptUiReviewPath = "scripts/qa/local-submission-receipt-ui-repair-20261223.json";
export const submissionReceiptUiBeforePath = "tests/fixtures/official-generation-submission-receipt-ui-before-20261223.json";
// Independently reviewed exact source delta; operational grants remain false.
// A generated proposal, a historical release or a previous install grant is
// never permission to approve, replace, version-bump or publish this repair.
export const reviewedSubmissionReceiptUiManifestSha256 = "b54e4a4b0ce3f137585e122d81d91f2cc0a21bddee544bcdc1311e6c9b521a93";
export const submissionReceiptUiBeforeFixtureSha256 = "d2bc439fb0c3ef35177115b441b891444fa82a049c1630bae719a437cd5fc9f9";
export const submissionReceiptUiBaseline = Object.freeze({
  version: "1.0.14", commit: "d453a0df6a1db55711835f8dc4be0ccaa5ea5f47", sourceFiles: 544,
  sourceInventorySha256: "c5e97c3b09a8843134083135e1a394f984984186a4202b8561b955e0fc91f007",
  verifierPath: "scripts/qa/release-video-authorization-legacy-version-transition-20261220.mjs",
  verifierSha256: "4395c2c45766b3d06e2169d452f3572534836b022ed266493503bce3bedbaa18",
  manifestPath: "scripts/qa/release-video-authorization-legacy-version-transition-20261220.json",
  manifestSha256: "29e9bdfd22c115c44649dfb125ae96776f888e86ad08b0bf9463ebcb37dbffe2",
});
export const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const keys = value => Object.keys(value).sort();
const digest = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const permissions = Object.freeze({ sourceRepairApproved: true, localReplacementAuthorized: false, publicationAuthorized: false,
  versionChangeAuthorized: false, credentialsOrProfileAccessAuthorized: false, generationOrUploadAuthorized: false });
const sourceBytes = snapshot => snapshot.historicalSnapshot.historicalSnapshot.compatibilitySnapshot.releaseSnapshot.repairSnapshot.sourceBytes;
const sourcePath = name => {
  assert(typeof name === "string" && name.startsWith("src/") && !/[\\\p{Cc}]/u.test(name)
    && !name.split("/").some(part => !part || part === "." || part === ".."), "Ordinary explicit source path required");
  return name;
};
function reviewShape(review) {
  assert.deepEqual(keys(review), ["added", "after", "authorization", "before", "beforeFixture", "changes", "kind", "schemaVersion", "version"]);
  assert.equal(review.schemaVersion, 1); assert.equal(review.kind, "reviewed-submission-receipt-ui-local-repair-20261223");
  assert.equal(review.version, "1.0.14"); assert.deepEqual(review.authorization, permissions);
  assert.deepEqual(review.before, submissionReceiptUiBaseline);
  assert.deepEqual(review.beforeFixture, { path: submissionReceiptUiBeforePath, sha256: submissionReceiptUiBeforeFixtureSha256 });
  assert.deepEqual(keys(review.after), ["sourceFiles", "sourceInventorySha256"]);
  assert(Number.isSafeInteger(review.after.sourceFiles) && review.after.sourceFiles >= 544 && digest(review.after.sourceInventorySha256));
  for (const name of [...keys(review.changes), ...keys(review.added)]) sourcePath(name);
}
/** Pure exact-delta check. Calling this alone does NOT approve a repair or
 * grant access to a historical view; that requires the independently pinned
 * manifest plus the unchanged full 1.0.14 release verifier below. */
export function verifySubmissionReceiptUiDelta(before, after, review) {
  reviewShape(review);
  assert.equal(keys(before).length, 544); assert.equal(sha256(JSON.stringify(before)), submissionReceiptUiBaseline.sourceInventorySha256);
  for (const name of [...keys(before), ...keys(after)]) { sourcePath(name); assert(digest((Object.hasOwn(after, name) ? after : before)[name])); }
  assert.deepEqual(keys(before).filter(name => !Object.hasOwn(after, name)), [], "Source removals or renames are not authorized");
  const changed = keys(before).filter(name => before[name] !== after[name]), added = keys(after).filter(name => !Object.hasOwn(before, name));
  assert.deepEqual(keys(review.changes), changed, "Only the exact separately reviewed source changes are permitted");
  assert.deepEqual(keys(review.added), added, "Only the exact separately reviewed source additions are permitted");
  for (const name of changed) {
    const item = review.changes[name]; assert.deepEqual(keys(item), ["afterSha256", "beforeSha256"]);
    assert.equal(item.beforeSha256, before[name]); assert.equal(item.afterSha256, after[name]); assert.notEqual(item.beforeSha256, item.afterSha256);
  }
  for (const name of added) { const item = review.added[name]; assert.deepEqual(keys(item), ["sha256"]); assert.equal(item.sha256, after[name]); }
  assert.equal(review.after.sourceFiles, keys(after).length); assert.equal(review.after.sourceInventorySha256, sha256(JSON.stringify(after)));
  return { exactChangedSources: changed, exactAddedSources: added, currentSourceFiles: keys(after).length,
    currentSourceInventorySha256: review.after.sourceInventorySha256 };
}
function beforeFixture(bytes) {
  assert.equal(sha256(bytes), submissionReceiptUiBeforeFixtureSha256, "Fixed d453a0d source fixture changed");
  const fixture = JSON.parse(Buffer.from(bytes).toString("utf8"));
  assert.deepEqual(keys(fixture), ["commit", "files", "kind", "schemaVersion", "sourceInventory", "version"]);
  assert.equal(fixture.schemaVersion, 1); assert.equal(fixture.kind, "submission-receipt-ui-1.0.14-before-source-bytes");
  assert.equal(fixture.version, "1.0.14"); assert.equal(fixture.commit, submissionReceiptUiBaseline.commit);
  assert.equal(keys(fixture.sourceInventory).length, 544);
  assert.equal(sha256(JSON.stringify(fixture.sourceInventory)), submissionReceiptUiBaseline.sourceInventorySha256);
  for (const name of keys(fixture.sourceInventory)) { sourcePath(name); assert(digest(fixture.sourceInventory[name])); }
  return fixture;
}
function oldSourceBytes(fixture, changed) {
  assert.deepEqual(keys(fixture.files), changed, "Before-source bytes must cover exactly the reviewed changed paths");
  return Object.fromEntries(changed.map(name => {
    const item = fixture.files[name]; assert.deepEqual(keys(item), ["bytes", "encoding", "sha256", "size"]);
    assert.equal(item.encoding, "gzip+base64"); assert(Number.isSafeInteger(item.size) && item.size > 0 && item.size <= 4 * 1024 * 1024);
    assert(digest(item.sha256) && typeof item.bytes === "string" && item.bytes.length < 8 * 1024 * 1024);
    const bytes = gunzipSync(Buffer.from(item.bytes, "base64"), { maxOutputLength: 4 * 1024 * 1024 });
    assert.equal(bytes.length, item.size); assert.equal(sha256(bytes), item.sha256);
    assert.equal(sha256(normalizeModelPatchSourceBytes(name, bytes)), fixture.sourceInventory[name]); return [name, bytes];
  }));
}
function inverseSnapshot(snapshot, sources) {
  const old = snapshot.historicalSnapshot, compatibility = old.historicalSnapshot, release = compatibility.compatibilitySnapshot.releaseSnapshot;
  return { ...snapshot, historicalSnapshot: { ...old, historicalSnapshot: { ...compatibility,
    compatibilitySnapshot: { ...compatibility.compatibilitySnapshot, releaseSnapshot: { ...release,
      repairSnapshot: { ...release.repairSnapshot, sourceBytes: sources } } } } } };
}
function verifyWithReview(snapshot, review) {
  assert.deepEqual(keys(snapshot), ["beforeBytes", "manifestBytes", "previousVerifierBytes", "releaseSnapshot"]);
  reviewShape(review);
  assert.equal(sha256(snapshot.previousVerifierBytes), submissionReceiptUiBaseline.verifierSha256, "The frozen 1.0.14 verifier must not change");
  assert.equal(sha256(snapshot.releaseSnapshot.manifestBytes), submissionReceiptUiBaseline.manifestSha256, "The frozen 1.0.14 publication manifest must not change");
  const fixture = beforeFixture(snapshot.beforeBytes), currentSources = sourceBytes(snapshot.releaseSnapshot), after = modelPatchSourceInventory(currentSources);
  const delta = verifySubmissionReceiptUiDelta(fixture.sourceInventory, after, review), inverse = { ...currentSources, ...oldSourceBytes(fixture, delta.exactChangedSources) };
  for (const name of delta.exactAddedSources) delete inverse[name];
  assert.equal(sha256(JSON.stringify(modelPatchSourceInventory(inverse))), submissionReceiptUiBaseline.sourceInventorySha256);
  const historicalSnapshot = inverseSnapshot(snapshot.releaseSnapshot, inverse), historical = verifyVideoAuthorizationLegacyReleaseSnapshot(historicalSnapshot);
  assert.equal(historical.version, "1.0.14"); assert.equal(historical.currentSourceFiles, 544);
  // Never spread the historical publication grant into the current repair.
  const report = { kind: "submission-receipt-ui-local-source-proof", version: "1.0.14", repairOnly: true, formalReleaseApproved: false,
    ...delta, sourceRepairApproved: true, historicalProofUnchanged: true, historicalPublicationPermissionInherited: false,
    localReplacementAuthorized: false, publicationAuthorized: false, versionChangeAuthorized: false,
    credentialsOrProfileAccessAuthorized: false, generationOrUploadAuthorized: false, profileReadOrCopied: false,
    uploads: 0, generations: 0, manifestSha256: sha256(snapshot.manifestBytes) };
  return { report, historicalSnapshot };
}
function approvedSnapshot(snapshot) {
  assert(digest(reviewedSubmissionReceiptUiManifestSha256), "Repair review is not pinned; a proposal is not approval");
  assert.equal(sha256(snapshot.manifestBytes), reviewedSubmissionReceiptUiManifestSha256, "The separately reviewed repair manifest changed");
  return verifyWithReview(snapshot, JSON.parse(Buffer.from(snapshot.manifestBytes).toString("utf8")));
}
export function verifySubmissionReceiptUiRepairSnapshot(snapshot) { return approvedSnapshot(snapshot).report; }
export function projectReviewedSubmissionReceiptUiReleaseSnapshot(snapshot) {
  return approvedSnapshot(snapshot);
}
function ordinaryBytes(root, name) {
  assert(typeof name === "string" && !path.isAbsolute(name) && !name.split(/[\\/]/).some(part => !part || part === "." || part === ".."));
  const absolute = path.resolve(root, name); assert(absolute.startsWith(path.resolve(root) + path.sep)); let current = path.parse(absolute).root;
  for (const part of path.relative(current, absolute).split(path.sep)) {
    current = path.join(current, part); const stat = fs.lstatSync(current);
    assert(!stat.isSymbolicLink() && (current === absolute ? stat.isFile() : stat.isDirectory())); assert.equal(fs.realpathSync(current), current);
  }
  return fs.readFileSync(absolute);
}
export function readSubmissionReceiptUiRepairSnapshot(root = repository, manifestBytes) {
  return { manifestBytes: manifestBytes ?? ordinaryBytes(root, submissionReceiptUiReviewPath), beforeBytes: ordinaryBytes(root, submissionReceiptUiBeforePath),
    previousVerifierBytes: ordinaryBytes(root, submissionReceiptUiBaseline.verifierPath), releaseSnapshot: readVideoAuthorizationLegacyReleaseSnapshot(root) };
}
export function auditSubmissionReceiptUiRepair(root = repository) { return verifySubmissionReceiptUiRepairSnapshot(readSubmissionReceiptUiRepairSnapshot(root)); }
/** Only historical test consumers receive this old view, and only after the
 * complete current repair is approved. A clean release uses its original
 * verifier. There is no environment flag, catch-and-accept or skip policy. */
export function readReviewedSubmissionReceiptUiReleaseSnapshot(root = repository) {
  const actual = readVideoAuthorizationLegacyReleaseSnapshot(root), inventory = modelPatchSourceInventory(sourceBytes(actual));
  if (sha256(JSON.stringify(inventory)) === submissionReceiptUiBaseline.sourceInventorySha256) {
    verifyVideoAuthorizationLegacyReleaseSnapshot(actual); return actual;
  }
  return projectReviewedSubmissionReceiptUiReleaseSnapshot(readSubmissionReceiptUiRepairSnapshot(root)).historicalSnapshot;
}
/** Read-only proposal. The caller must obtain independent exact-byte review
 * before pinning it; this function writes nothing and grants no authority. */
export function proposeSubmissionReceiptUiRepair(root = repository) {
  const snapshot = readSubmissionReceiptUiRepairSnapshot(root, Buffer.from("{}\n")), fixture = beforeFixture(snapshot.beforeBytes);
  const after = modelPatchSourceInventory(sourceBytes(snapshot.releaseSnapshot)), before = fixture.sourceInventory;
  const changed = keys(before).filter(name => before[name] !== after[name]), added = keys(after).filter(name => !Object.hasOwn(before, name));
  const review = { schemaVersion: 1, kind: "reviewed-submission-receipt-ui-local-repair-20261223", version: "1.0.14", authorization: { ...permissions },
    before: submissionReceiptUiBaseline, after: { sourceFiles: keys(after).length, sourceInventorySha256: sha256(JSON.stringify(after)) },
    changes: Object.fromEntries(changed.map(name => [name, { beforeSha256: before[name], afterSha256: after[name] }])),
    added: Object.fromEntries(added.map(name => [name, { sha256: after[name] }])),
    beforeFixture: { path: submissionReceiptUiBeforePath, sha256: submissionReceiptUiBeforeFixtureSha256 } };
  const bytes = Buffer.from(JSON.stringify(review, null, 2) + "\n"); verifyWithReview({ ...snapshot, manifestBytes: bytes }, review);
  return { review, manifestSha256: sha256(bytes), proposalOnly: true, publicationAuthorized: false, localReplacementAuthorized: false };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { assert.equal(process.argv.length, 3); assert(["--verify", "--propose"].includes(process.argv[2]));
    console.log(JSON.stringify(process.argv[2] === "--propose" ? proposeSubmissionReceiptUiRepair() : auditSubmissionReceiptUiRepair(), null, 2)); }
  catch (error) { console.error(error.stack); process.exitCode = 1; }
}
