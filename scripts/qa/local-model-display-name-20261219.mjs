import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { modelPatchSourceInventory } from "./model-patch-business-transition.mjs";
import { readModelCompatibilityReleaseSnapshot, verifyModelCompatibilityReleaseSnapshot } from "./release-model-compatibility-version-transition-20261218.mjs";

export const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const localModelDisplayNameReviewPath = "scripts/qa/local-model-display-name-20261219.json";
// Filled only after the five exact changes and their complete inventory have
// been reviewed. A proposal or a newly calculated digest is never approval.
export const reviewedLocalModelDisplayNameManifestSha256 = "08f7ed8136fae75046250d0b09e9fac1345cd393b2739454780a3ec60056524a";
export const localModelDisplayNameChangedPaths = Object.freeze([
  "src/main/official-mcp/generation-model-catalog.ts",
  "src/main/official-mcp/model-adaptation-contract.ts",
  "src/renderer/generation-model-store.ts",
  "src/shared/ai-generation-models.ts",
  "src/shared/generation-model-catalog.ts",
]);
export const localModelDisplayNameBefore = Object.freeze({ version: "1.0.12", sourceFiles: 544,
  sourceInventorySha256: "b27c776ad2c9d7e8c7a14943cf9d415182c861663a2013a49ed6645a55565339",
  verifierPath: "scripts/qa/release-model-compatibility-version-transition-20261218.mjs",
  verifierSha256: "7278ac4e071cb269eb23bd483a89cdf2483b2a3e9f731140913af5f395be2b74" });
export const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const keys = value => Object.keys(value).sort();
const digest = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const sourceBytes = snapshot => snapshot.compatibilitySnapshot.releaseSnapshot.repairSnapshot.sourceBytes;
const permissions = { sourceRepairApproved: true, localReplacementAuthorized: true, publicationAuthorized: false,
  versionChangeAuthorized: false, credentialsOrProfileAccessAuthorized: false, generationOrUploadAuthorized: false };

/** Pure change-set check, not an authorization or a substitute for the
 * historical verifier. Exported separately so tampering tests need no I/O. */
export function verifyLocalModelDisplayNameDelta(before, after, review) {
  assert.deepEqual(keys(review), ["after", "authorization", "baseProgram", "before", "changes", "kind", "schemaVersion", "version"].sort());
  assert.equal(review.schemaVersion, 1); assert.equal(review.kind, "local-model-display-name-20261219");
  assert.equal(review.version, "1.0.12"); assert.deepEqual(review.authorization, permissions);
  assert.deepEqual(review.before, localModelDisplayNameBefore);
  assert.equal(Object.keys(before).length, 544); assert.equal(sha256(JSON.stringify(before)), localModelDisplayNameBefore.sourceInventorySha256);
  assert.deepEqual(keys(after), keys(before), "No source additions, removals or renames are authorized");
  assert.deepEqual(keys(review.changes), localModelDisplayNameChangedPaths, "Only the exact five reviewed sources may change");
  const changed = keys(after).filter(name => before[name] !== after[name]);
  assert.deepEqual(changed, localModelDisplayNameChangedPaths, "Source delta contains an unreviewed or missing change");
  for (const name of changed) {
    const entry = review.changes[name]; assert.deepEqual(keys(entry), ["afterSha256", "beforeSha256"]);
    assert(digest(entry.afterSha256) && entry.afterSha256 !== entry.beforeSha256);
    assert.equal(entry.beforeSha256, before[name]); assert.equal(entry.afterSha256, after[name], `Unreviewed source bytes: ${name}`);
  }
  assert.deepEqual(keys(review.after), ["sourceFiles", "sourceInventorySha256"]);
  assert.equal(review.after.sourceFiles, 544); assert(digest(review.after.sourceInventorySha256));
  assert.equal(review.after.sourceInventorySha256, sha256(JSON.stringify(after)), "The complete current source inventory must match");
  assert.deepEqual(keys(review.baseProgram), ["asarSha256", "exeSha256", "fileCount", "inventorySha256"]);
  for (const field of ["asarSha256", "exeSha256", "inventorySha256"]) assert(digest(review.baseProgram[field]), "Exact reviewed base-program hashes required");
  assert.equal(review.baseProgram.fileCount, 3767);
  return { exactChangedSources: [...changed], currentSourceFiles: 544, currentSourceInventorySha256: review.after.sourceInventorySha256 };
}

function ordinaryBytes(root, relative) {
  assert(typeof relative === "string" && !path.isAbsolute(relative) && !relative.split(/[\\/]/).some(part => !part || part === "." || part === ".."));
  const absolute = path.resolve(root, relative); assert(absolute.startsWith(path.resolve(root) + path.sep));
  let item = path.parse(absolute).root;
  for (const part of path.relative(item, absolute).split(path.sep)) {
    item = path.join(item, part); const info = fs.lstatSync(item);
    assert(!info.isSymbolicLink() && (item === absolute ? info.isFile() : info.isDirectory()), "Ordinary proof paths required");
    assert.equal(fs.realpathSync.native(item).toLowerCase(), item.toLowerCase(), "Linked proof ancestor rejected");
  }
  return fs.readFileSync(absolute);
}

export function readLocalModelDisplayNameReview(root = repository) {
  assert(digest(reviewedLocalModelDisplayNameManifestSha256), "Local-only source review is not yet pinned; building is not authorized");
  const bytes = ordinaryBytes(root, localModelDisplayNameReviewPath);
  assert.equal(sha256(bytes), reviewedLocalModelDisplayNameManifestSha256, "The separately reviewed local-only manifest changed");
  return { review: JSON.parse(bytes.toString("utf8")), manifestSha256: sha256(bytes) };
}

/** Invert ONLY the five exact source changes in memory and execute the
 * unchanged 1.0.12 release verifier. No historical evidence file is rewritten. */
function inspectReviewedLocalSource(root = repository, beforeRoot) {
  assert(beforeRoot && path.resolve(beforeRoot) !== path.resolve(root), "An independent ordinary released source tree is required");
  for (const directory of [root, beforeRoot]) assert.equal(sha256(ordinaryBytes(directory, localModelDisplayNameBefore.verifierPath)), localModelDisplayNameBefore.verifierSha256, "Historical 1.0.12 verifier bytes changed");
  const { review, manifestSha256 } = readLocalModelDisplayNameReview(root);
  const previous = readModelCompatibilityReleaseSnapshot(beforeRoot), previousProof = verifyModelCompatibilityReleaseSnapshot(previous);
  assert.equal(previousProof.modelCompatibilitySourceInventorySha256, localModelDisplayNameBefore.sourceInventorySha256);
  const current = readModelCompatibilityReleaseSnapshot(root);
  const before = modelPatchSourceInventory(sourceBytes(previous)), after = modelPatchSourceInventory(sourceBytes(current));
  const delta = verifyLocalModelDisplayNameDelta(before, after, review);
  const inverseSources = { ...sourceBytes(current) };
  for (const name of localModelDisplayNameChangedPaths) inverseSources[name] = sourceBytes(previous)[name];
  const inverse = { ...current, compatibilitySnapshot: { ...current.compatibilitySnapshot,
    releaseSnapshot: { ...current.compatibilitySnapshot.releaseSnapshot, repairSnapshot: {
      ...current.compatibilitySnapshot.releaseSnapshot.repairSnapshot, sourceBytes: inverseSources } } } };
  const historical = verifyModelCompatibilityReleaseSnapshot(inverse);
  assert.equal(historical.currentSourceFiles, 544);
  const report = { kind: "local-model-display-name-source-proof", version: "1.0.12", ...delta, manifestSha256,
    historicalProofUnchanged: true, historicalPublicationPermissionInherited: false, localReplacementAuthorized: true,
    publicationAuthorized: false, versionChangeAuthorized: false, profileReadOrCopied: false, generations: 0, uploads: 0,
    baseProgram: review.baseProgram };
  return { report, historicalSnapshot: inverse };
}
export function auditLocalModelDisplayName(root = repository, beforeRoot) { return inspectReviewedLocalSource(root, beforeRoot).report; }

/** Historical test consumers receive the old view only AFTER full local
 * successor approval. A pristine released tree still uses its original gate.
 * There is no environment switch, wildcard source allowance or fail-open path. */
export function readReviewedModelDisplayNameReleaseSnapshot(root = repository,
  beforeRoot = "C:\\Users\\liam\\.codex\\worktrees\\release-1.0.12-verify\\xinying-director") {
  const actual = readModelCompatibilityReleaseSnapshot(root);
  const inventory = modelPatchSourceInventory(sourceBytes(actual));
  if (sha256(JSON.stringify(inventory)) === localModelDisplayNameBefore.sourceInventorySha256) {
    verifyModelCompatibilityReleaseSnapshot(actual); return actual;
  }
  return inspectReviewedLocalSource(root, beforeRoot).historicalSnapshot;
}

/** Review proposal only; no file writes, pin updates, installation or approval. */
export function proposeLocalModelDisplayName(root = repository, beforeRoot, baseProgram) {
  assert(beforeRoot && baseProgram); const beforeSnapshot = readModelCompatibilityReleaseSnapshot(beforeRoot);
  verifyModelCompatibilityReleaseSnapshot(beforeSnapshot);
  const before = modelPatchSourceInventory(sourceBytes(beforeSnapshot));
  const after = modelPatchSourceInventory(sourceBytes(readModelCompatibilityReleaseSnapshot(root)));
  const review = { schemaVersion: 1, kind: "local-model-display-name-20261219", version: "1.0.12", authorization: permissions,
    before: localModelDisplayNameBefore, after: { sourceFiles: Object.keys(after).length, sourceInventorySha256: sha256(JSON.stringify(after)) },
    changes: Object.fromEntries(localModelDisplayNameChangedPaths.map(name => [name, { beforeSha256: before[name], afterSha256: after[name] }])), baseProgram };
  verifyLocalModelDisplayNameDelta(before, after, review); return review;
}
