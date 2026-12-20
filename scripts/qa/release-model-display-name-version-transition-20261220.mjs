import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { modelPatchSourceInventory, normalizeModelPatchSourceBytes } from "./model-patch-business-transition.mjs";
import { readModelCompatibilityReleaseSnapshot, verifyModelCompatibilityReleaseSnapshot,
  verifyCurrentReviewedReleasePackageManifest as verifyPreviousPackage } from "./release-model-compatibility-version-transition-20261218.mjs";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const releaseModelDisplayNameTransitionPath = "scripts/qa/release-model-display-name-version-transition-20261220.json";
export const modelDisplayNameBeforePath = "tests/fixtures/model-display-name-before-20261220.json";
export const reviewedReleaseModelDisplayNameManifestSha256 = "982c1e2109d483f9bcf05ae6e88cf38fb6bd03ac9f9e96e0817b3f0cd64bf192";
export const expectedModelDisplayNameReleaseVersion = "1.0.13";
export const modelDisplayNameSourceInventorySha256 = "af24c34820e35979bc6d69fb7ad4d9d4069e3729baa0462781f0e06c26c4d7bf";
export const modelDisplayNameChangedPaths = Object.freeze([
  "src/main/official-mcp/generation-model-catalog.ts", "src/main/official-mcp/model-adaptation-contract.ts",
  "src/renderer/generation-model-store.ts", "src/shared/ai-generation-models.ts", "src/shared/generation-model-catalog.ts",
]);
export const modelDisplayNameNativeVerificationPaths = Object.freeze([
  "scripts/fixtures/model-display-name-material-detail-release-20261220.cjs",
  "scripts/fixtures/model-display-name-model-compatibility-release-20261220.cjs",
  "scripts/fixtures/model-display-name-video-reference-release-20261220.cjs",
  "scripts/fixtures/model-display-name-release-20261220.cjs",
  "scripts/verify-model-display-name-release-20261220.mjs",
].sort());
export const modelDisplayNameOfficialDeclarationPaths = Object.freeze([
  "tests/fixtures/official-generation-create-20261219.json", "tests/fixtures/official-model-display-name-20261219.json",
]);
const beforeSourceInventory = "b27c776ad2c9d7e8c7a14943cf9d415182c861663a2013a49ed6645a55565339";
const beforeFixtureSha256 = "93de22429963b4215b4f2c5dacc67ca377b8d8cd50c482c37b3fcee75bae7235";
const previousVerifier = { path: "scripts/qa/release-model-compatibility-version-transition-20261218.mjs", sha256: "7278ac4e071cb269eb23bd483a89cdf2483b2a3e9f731140913af5f395be2b74" };
const previousManifest = { path: "scripts/qa/release-model-compatibility-version-transition-20261218.json", sha256: "1462d1ad24b6300d40bf23b1eb684638ec5de4241f51c7161d28c0acdea4fd43" };
const previousPackages = Object.freeze({ "package.json": "1c2fde77201450b6f0999bae8f39cad3f14b64821f63863f3637bf437b34d9cf", "package-lock.json": "4fa284768d9fbc6e351b8633499f3689307bc2546a350792b0efdd010899fcaf" });
const previousGuard = "scripts/qa/release-model-compatibility-security-guard-20261218.mjs";
const currentGuard = "scripts/qa/release-model-display-name-security-guard-20261220.mjs";
const hooks = ["scripts/packaging/before-pack.cjs", "scripts/packaging/after-pack.cjs"].sort();
const workflows = [".github/workflows/ci.yml", ".github/workflows/release.yml"];
const attributesBeforeSha256 = "09a4640b769e58545cfdd8a04c6e0e0adc6dd6e4bda72f4693084b4cc13bd024";
const requiredAttributes = ["/tests/fixtures/official-model-display-name-20261219.json -text", "/tests/fixtures/model-display-name-before-20261220.json -text"];
const workflowInverses = {
  ".github/workflows/ci.yml": [
    { current: "release-model-display-name-security-guard-20261220.mjs", previous: "release-model-compatibility-security-guard-20261218.mjs", count: 1 },
    { current: "release-model-display-name-version-transition-20261220.mjs", previous: "release-model-compatibility-version-transition-20261218.mjs", count: 1 },
    { current: "Verify the current model-display-name repair and immutable historical release chain", previous: "Verify the current model-compatibility repair and immutable historical release chain", count: 1 },
  ],
  ".github/workflows/release.yml": [
    { current: "release-model-display-name-security-guard-20261220.mjs", previous: "release-model-compatibility-security-guard-20261218.mjs", count: 1 },
    { current: "release-model-display-name-version-transition-20261220.mjs", previous: "release-model-compatibility-version-transition-20261218.mjs", count: 1 },
    { current: "Verify the separately authorized 1.0.13 model-display-name repair and preserved historical proof chain", previous: "Verify the separately authorized 1.0.12 model-compatibility repair and preserved historical proof chain", count: 1 },
    { current: "verify-model-display-name-release-20261220.mjs", previous: "verify-model-compatibility-release-20261218.mjs", count: 3 },
  ],
};
const permissions = { publicationAuthorized: true, localReplacementAuthorized: false, versionChangeAuthorized: true,
  dependencyOrBuildPolicyChangesAuthorized: false, priorPermissionGrantsInherited: false,
  credentialsOrProfileAccessAuthorized: false, generationOrUploadAuthorized: false };
const changes = Object.freeze({
  "src/main/official-mcp/generation-model-catalog.ts": ["0f8d7685aa168c7b84b0db4ed9304172aed6262f28b3bff3c2b8e3d84b8af39e", "492e255f66a8c1af57728c787917dbf44dca8aa3f95669be2e30282c229ee79e"],
  "src/main/official-mcp/model-adaptation-contract.ts": ["d43431a71d4852974a8ff8d91bfcec4c4e50bfb40af888d8346072bdefeb1695", "f780f57b17ecca7e2c7f34c8546a77ca31d7322243ff3f1ee0809930cc11e67b"],
  "src/renderer/generation-model-store.ts": ["37b676658f0a1eab9a71962ca4a60440c59ff48a2f067b894860d46dc445ac3e", "671e18c2bed02afb3a00a0279ab216751bb9a6d14c95f446aa0a5709062f6ba5"],
  "src/shared/ai-generation-models.ts": ["2579fe71e913bf9cee87d911780485fdeafb9adf9f664d5188bc6c63506a59bb", "0ddcd8e60ad7458044eb225c05fee9f9fbb322b46a8edd381b93d6a6be8f0cbf"],
  "src/shared/generation-model-catalog.ts": ["7ed5b3e8161733addfbb363844c49a2996a27dce31d6af65c59b6f45c1bcdbdb", "5454f3a4a5eb2dfefe91b7e6ad0584e44f3e0a9714a2f6ea319a4112a42f385e"],
});
const sha = bytes => createHash("sha256").update(bytes).digest("hex"), keys = value => Object.keys(value).sort();
const digest = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const attributeDigest = bytes => {
  const raw = Buffer.from(bytes), text = raw.toString("utf8"); assert(raw.equals(Buffer.from(text, "utf8")), "Attributes must remain valid UTF-8");
  return sha(Buffer.from(text.replaceAll("\r\n", "\n")));
};
const sourceBytes = snapshot => snapshot.compatibilitySnapshot.releaseSnapshot.repairSnapshot.sourceBytes;
const targets = name => name === "package.json" ? [["version"]] : [["version"], ["packages", "", "version"]];

/** Exact lexical root-token projection: duplicate/escaped keys, escaped
 * version strings and every unrelated dependency/config byte are rejected. */
function versionTokens(bytes, name) {
  assert(bytes instanceof Uint8Array); const raw = Buffer.from(bytes), text = raw.toString("utf8");
  assert(raw.equals(Buffer.from(text, "utf8"))); JSON.parse(text);
  const wanted = new Set(targets(name).map(parts => JSON.stringify(parts))), found = new Map(); let index = 0;
  const whitespace = () => { while (index < text.length && /\s/.test(text[index])) index++; };
  const string = () => { const start = index++; assert.equal(text[start], '"'); while (index < text.length) {
    if (text[index] === "\\") { index += 2; continue; } if (text[index++] === '"') return { value: JSON.parse(text.slice(start, index)) }; } assert.fail("Unterminated package JSON string"); };
  const value = parts => {
    whitespace(); const start = index, key = JSON.stringify(parts);
    if (text[index] === "{") { index++; whitespace(); const seen = new Set(); while (text[index] !== "}") {
      const property = string().value; assert(!seen.has(property), "Duplicate package JSON key"); seen.add(property);
      whitespace(); assert.equal(text[index++], ":"); value([...parts, property]); whitespace(); if (text[index] !== ",") break; index++; whitespace();
    } assert.equal(text[index++], "}"); }
    else if (text[index] === "[") { index++; whitespace(); let item = 0; while (text[index] !== "]") { value([...parts, item++]); whitespace(); if (text[index] !== ",") break; index++; whitespace(); } assert.equal(text[index++], "]"); }
    else if (text[index] === '"') string(); else while (index < text.length && !/[\s,}\]]/.test(text[index])) index++;
    if (wanted.has(key)) found.set(key, { start, end: index, value: JSON.parse(text.slice(start, index)) });
  };
  value([]); whitespace(); assert.equal(index, text.length); assert.equal(found.size, wanted.size);
  for (const token of found.values()) { assert.equal(token.value, expectedModelDisplayNameReleaseVersion); assert.equal(text.slice(token.start, token.end), JSON.stringify(token.value)); }
  return { text, tokens: [...found.values()] };
}
export function projectModelDisplayNamePackages(packageBytes) {
  assert.deepEqual(keys(packageBytes), keys(previousPackages));
  return Object.fromEntries(Object.keys(previousPackages).map(name => {
    const { text, tokens } = versionTokens(packageBytes[name], name); let projected = text;
    for (const token of tokens.sort((a, b) => b.start - a.start)) projected = projected.slice(0, token.start) + '"1.0.12"' + projected.slice(token.end);
    const bytes = Buffer.from(projected); assert.equal(sha(bytes), previousPackages[name], "Only the three root-version tokens may change"); return [name, bytes];
  }));
}
function reviewed(bytes) {
  bytes ??= readOrdinary(repository, releaseModelDisplayNameTransitionPath);
  assert(digest(reviewedReleaseModelDisplayNameManifestSha256), "Separate 1.0.13 publication review is not yet pinned");
  assert.equal(sha(bytes), reviewedReleaseModelDisplayNameManifestSha256, "Separately reviewed release manifest changed");
  const review = JSON.parse(Buffer.from(bytes).toString("utf8"));
  assert.equal(review.schemaVersion, 1); assert.equal(review.kind, "reviewed-model-display-name-release-20261220");
  assert.equal(review.version, expectedModelDisplayNameReleaseVersion); assert.deepEqual(review.authorization, permissions);
  assert.deepEqual(review.source, { sourceFiles: 544, sourceInventorySha256: modelDisplayNameSourceInventorySha256, previousSourceInventorySha256: beforeSourceInventory,
    changes, beforeFixture: { path: modelDisplayNameBeforePath, sha256: beforeFixtureSha256 } });
  assert.deepEqual(review.previous, { verifier: previousVerifier, manifest: previousManifest, packages: previousPackages, publicationPermissionInherited: false });
  assert.deepEqual(keys(review.current.packages), keys(previousPackages));
  assert.deepEqual(keys(review.current.hooks), hooks); assert.deepEqual(keys(review.current.workflows), workflows);
  assert.deepEqual(keys(review.current.nativeVerification), modelDisplayNameNativeVerificationPaths);
  assert.deepEqual(keys(review.current.officialDeclarations), modelDisplayNameOfficialDeclarationPaths);
  assert(digest(review.current.attributesSha256));
  for (const name of workflows) assert.deepEqual(review.current.workflows[name].inverse, workflowInverses[name]);
  assert.equal(review.current.guard.path, currentGuard); assert(digest(review.current.guard.sha256));
  return review;
}
function priorReview(snapshot) {
  assert.equal(sha(snapshot.manifestBytes), previousManifest.sha256, "Historical release manifest changed");
  return JSON.parse(Buffer.from(snapshot.manifestBytes).toString("utf8"));
}
/** Route inverses are exact reviewed token replacements. CRLF/LF differences
 * may be normalized ONLY if the complete result equals the fixed old hash. */
function projectRoute(bytes, inverse, expectedHash) {
  let text = Buffer.from(bytes).toString("utf8"); assert(Buffer.from(text).equals(Buffer.from(bytes)));
  for (const change of inverse) {
    assert.deepEqual(keys(change), ["count", "current", "previous"]); assert(typeof change.current === "string" && change.current && typeof change.previous === "string" && change.previous);
    assert(Number.isSafeInteger(change.count) && change.count > 0 && change.count < 100);
    assert.equal(text.split(change.current).length - 1, change.count, "Exact reviewed routing replacement count required");
    text = text.split(change.current).join(change.previous);
  }
  const lf = text.replaceAll("\r\n", "\n"), options = [Buffer.from(text), Buffer.from(lf), Buffer.from(lf.replaceAll("\n", "\r\n"))];
  const result = options.find(value => sha(value) === expectedHash); assert(result, "Routing changes exceed the exact reviewed inverse"); return result;
}
function previousSources(bytes) {
  assert.equal(sha(bytes), beforeFixtureSha256); const fixture = JSON.parse(Buffer.from(bytes).toString("utf8"));
  assert.equal(fixture.kind, "model-display-name-1.0.12-before-source-bytes"); assert.equal(fixture.version, "1.0.12");
  assert.equal(fixture.sourceInventorySha256, beforeSourceInventory); assert.deepEqual(keys(fixture.files), modelDisplayNameChangedPaths);
  return Object.fromEntries(modelDisplayNameChangedPaths.map(name => {
    const item = fixture.files[name]; assert.equal(item.encoding, "gzip+base64"); assert(Number.isSafeInteger(item.size) && item.size > 0 && item.size < 4 * 1024 * 1024);
    const decoded = gunzipSync(Buffer.from(item.bytes, "base64"), { maxOutputLength: 4 * 1024 * 1024 });
    assert.equal(decoded.length, item.size); assert.equal(sha(decoded), item.sha256); assert.equal(sha(normalizeModelPatchSourceBytes(name, decoded)), changes[name][0]); return [name, decoded];
  }));
}
function verifySnapshot(snapshot, review) {
  assert.deepEqual(keys(snapshot), ["attributesBytes", "beforeBytes", "guardBytes", "historicalSnapshot", "manifestBytes", "nativeBytes", "officialBytes", "previousVerifierBytes"]);
  const actual = snapshot.historicalSnapshot, oldReview = priorReview(actual);
  assert.equal(sha(snapshot.previousVerifierBytes), previousVerifier.sha256);
  assert.equal(attributeDigest(snapshot.attributesBytes), review.current.attributesSha256, "Byte-preserving fixture attributes changed beyond CRLF/LF line endings");
  let attributes = Buffer.from(snapshot.attributesBytes).toString("utf8").replaceAll("\r\n", "\n");
  for (const rule of requiredAttributes) { assert.equal(attributes.split(rule + "\n").length - 1, 1); attributes = attributes.replace(rule + "\n", ""); }
  assert([Buffer.from(attributes), Buffer.from(attributes.replaceAll("\n", "\r\n"))].some(bytes => sha(bytes) === attributesBeforeSha256), "Only the two fixture -text attributes may be added");
  const packages = projectModelDisplayNamePackages(actual.packageBytes);
  for (const [name, hash] of Object.entries(review.current.packages)) assert.equal(sha(actual.packageBytes[name]), hash, "Unreviewed current package bytes");
  assert.equal(sha(snapshot.guardBytes), review.current.guard.sha256);
  const priorGuardBytes = actual.routingBytes[previousGuard]; assert.equal(sha(priorGuardBytes), oldReview.releaseRouting.adapterGuard.sha256);
  const inverseGuard = projectRoute(snapshot.guardBytes, [{ current: "./release-model-display-name-version-transition-20261220.mjs", previous: "./release-model-compatibility-version-transition-20261218.mjs", count: 1 }], oldReview.releaseRouting.adapterGuard.sha256);
  assert(inverseGuard.equals(Buffer.from(priorGuardBytes)), "Every guard policy byte must match its predecessor after the proof-import inverse");
  const projectedHooks = {};
  for (const name of hooks) { const entry = review.current.hooks[name]; assert.equal(entry.beforeSha256, oldReview.releaseRouting.hooks[name].afterSha256);
    assert.equal(sha(actual.routingBytes[name]), entry.afterSha256); projectedHooks[name] = projectRoute(actual.routingBytes[name], [{ current: "release-model-display-name-security-guard-20261220.mjs", previous: "release-model-compatibility-security-guard-20261218.mjs", count: 1 }], entry.beforeSha256); }
  const projectedWorkflows = {};
  for (const name of workflows) { const entry = review.current.workflows[name]; assert.equal(entry.beforeSha256, oldReview.workflows[name].afterSha256);
    assert.equal(sha(actual.workflowBytes[name]), entry.afterSha256); projectedWorkflows[name] = projectRoute(actual.workflowBytes[name], entry.inverse, entry.beforeSha256); }
  for (const [field, expected] of [["nativeBytes", review.current.nativeVerification], ["officialBytes", review.current.officialDeclarations]]) {
    assert.deepEqual(keys(snapshot[field]), keys(expected)); for (const [name, hash] of Object.entries(expected)) assert.equal(sha(snapshot[field][name]), hash, `Reviewed declaration/native verifier changed: ${name}`);
  }
  const currentSources = sourceBytes(actual), inventory = modelPatchSourceInventory(currentSources);
  assert.equal(Object.keys(inventory).length, 544); assert.equal(sha(JSON.stringify(inventory)), modelDisplayNameSourceInventorySha256, "Complete 544-source current inventory changed");
  const oldSources = { ...currentSources, ...previousSources(snapshot.beforeBytes) };
  for (const name of modelDisplayNameChangedPaths) assert.equal(inventory[name], changes[name][1]);
  assert.equal(sha(JSON.stringify(modelPatchSourceInventory(oldSources))), beforeSourceInventory, "Only the five fixed source changes may be inverted");
  const release = actual.compatibilitySnapshot.releaseSnapshot;
  for (const name of Object.keys(previousPackages)) assert(Buffer.from(release.packageBytes[name]).equals(Buffer.from(actual.packageBytes[name])));
  const historicalSnapshot = { ...actual, packageBytes: packages, routingBytes: { ...actual.routingBytes, ...projectedHooks }, workflowBytes: projectedWorkflows,
    compatibilitySnapshot: { ...actual.compatibilitySnapshot, releaseSnapshot: { ...release, packageBytes: packages,
      routingBytes: { ...release.routingBytes, ...projectedHooks }, repairSnapshot: { ...release.repairSnapshot, sourceBytes: oldSources,
        evidenceBytes: { ...release.repairSnapshot.evidenceBytes, ...projectedHooks } } } } };
  const historical = verifyModelCompatibilityReleaseSnapshot(historicalSnapshot);
  assert.equal(historical.currentSourceFiles, 544); assert.equal(historical.version, "1.0.12");
  return { version: expectedModelDisplayNameReleaseVersion, fromVersion: "1.0.12", formalReleaseApproved: true, historicalOnly: false,
    modelDisplayNameSourceRepairVerified: true, completeSourceInventoryVerified: true, currentSourceFiles: 544,
    modelDisplayNameSourceInventorySha256, changedSourceFiles: [...modelDisplayNameChangedPaths], historicalProofUnchanged: true,
    sourceRepairPublicationPermissionInherited: false, publicationPermissionInherited: false, onlyThreeRootVersionTokensChanged: true,
    exactCurrentPackageBytesVerified: true, currentPackageHashes: review.current.packages, dependencyBytesUnchangedFromReviewedSecurityStage: true,
    fullActualLiveAuditRequired: true, advisoryWaived: false, signingAndSecurityPolicyUnchanged: true, nativePackageVerificationRequired: true,
    publicationAuthorized: true, localReplacementAuthorized: false, installationAndPublicationAuthorized: false,
    userProfileRead: false, generationOrUploadPerformed: false, historicalSnapshot };
}
export function verifyModelDisplayNameReleaseSnapshot(snapshot) { return verifySnapshot(snapshot, reviewed(snapshot.manifestBytes)); }
export function projectReviewedModelDisplayNameReleaseSnapshot(snapshot) {
  const { historicalSnapshot, ...report } = verifyModelDisplayNameReleaseSnapshot(snapshot); return { report, historicalSnapshot };
}
function readOrdinary(root, name) {
  assert(typeof name === "string" && !path.isAbsolute(name) && !name.split(/[\\/]/).some(part => !part || part === "." || part === ".."));
  const absolute = path.resolve(root, name); assert(absolute.startsWith(path.resolve(root) + path.sep));
  let current = path.parse(absolute).root;
  for (const part of path.relative(current, absolute).split(path.sep)) { current = path.join(current, part); const info = fs.lstatSync(current);
    assert(!info.isSymbolicLink() && (current === absolute ? info.isFile() : info.isDirectory())); assert.equal(fs.realpathSync(current), current); }
  return fs.readFileSync(absolute);
}
export function readModelDisplayNameReleaseSnapshot(root = repository, manifestBytes) {
  const read = name => readOrdinary(root, name);
  return { manifestBytes: manifestBytes ?? read(releaseModelDisplayNameTransitionPath), beforeBytes: read(modelDisplayNameBeforePath), guardBytes: read(currentGuard), attributesBytes: read(".gitattributes"),
    historicalSnapshot: readModelCompatibilityReleaseSnapshot(root), previousVerifierBytes: read(previousVerifier.path),
    nativeBytes: Object.fromEntries(modelDisplayNameNativeVerificationPaths.map(name => [name, read(name)])),
    officialBytes: Object.fromEntries(modelDisplayNameOfficialDeclarationPaths.map(name => [name, read(name)])) };
}
/** Produce a review proposal only. It does not write files, modify pins, grant
 * publication, execute a package or access an installed profile. */
export function proposeModelDisplayNameRelease(root = repository) {
  const historical = readModelCompatibilityReleaseSnapshot(root), oldReview = priorReview(historical), read = name => readOrdinary(root, name);
  projectModelDisplayNamePackages(historical.packageBytes);
  const review = { schemaVersion: 1, kind: "reviewed-model-display-name-release-20261220", version: expectedModelDisplayNameReleaseVersion,
    authorization: permissions, source: { sourceFiles: 544, sourceInventorySha256: modelDisplayNameSourceInventorySha256, previousSourceInventorySha256: beforeSourceInventory,
      changes, beforeFixture: { path: modelDisplayNameBeforePath, sha256: beforeFixtureSha256 } },
    previous: { verifier: previousVerifier, manifest: previousManifest, packages: previousPackages, publicationPermissionInherited: false },
    current: { packages: Object.fromEntries(Object.entries(historical.packageBytes).map(([name, bytes]) => [name, sha(bytes)])),
      guard: { path: currentGuard, sha256: sha(read(currentGuard)) }, attributesSha256: attributeDigest(read(".gitattributes")),
      hooks: Object.fromEntries(hooks.map(name => [name, { beforeSha256: oldReview.releaseRouting.hooks[name].afterSha256, afterSha256: sha(historical.routingBytes[name]) }])),
      workflows: Object.fromEntries(workflows.map(name => [name, { beforeSha256: oldReview.workflows[name].afterSha256, afterSha256: sha(historical.workflowBytes[name]), inverse: workflowInverses[name] }])),
      nativeVerification: Object.fromEntries(modelDisplayNameNativeVerificationPaths.map(name => [name, sha(read(name))])),
      officialDeclarations: Object.fromEntries(modelDisplayNameOfficialDeclarationPaths.map(name => [name, sha(read(name))])) } };
  const manifestBytes = Buffer.from(JSON.stringify(review, null, 2) + "\n");
  verifySnapshot(readModelDisplayNameReleaseSnapshot(root, manifestBytes), review);
  return { review, manifestSha256: sha(manifestBytes), publicationAuthorized: false, proposalOnly: true };
}
export function auditCurrentReleasePackageTransition(root = repository) {
  const { historicalSnapshot: _historical, ...report } = verifyModelDisplayNameReleaseSnapshot(readModelDisplayNameReleaseSnapshot(root)); return report;
}
export function verifyCurrentReviewedReleasePackageManifest(bytes) {
  const review = reviewed(); assert.equal(sha(bytes), review.current.packages["package.json"]);
  const { text, tokens } = versionTokens(bytes, "package.json"), token = tokens[0];
  const previousBytes = Buffer.from(text.slice(0, token.start) + '"1.0.12"' + text.slice(token.end)); assert.equal(sha(previousBytes), previousPackages["package.json"]);
  const previous = verifyPreviousPackage(previousBytes); return { ...previous, version: expectedModelDisplayNameReleaseVersion,
    package: JSON.parse(Buffer.from(bytes).toString("utf8")), packageSha256: sha(bytes), publicationAuthorized: true, localReplacementAuthorized: false };
}
export function readReviewedModelDisplayNameHistoricalSnapshot(root = repository) {
  const old = readModelCompatibilityReleaseSnapshot(root), inventory = modelPatchSourceInventory(sourceBytes(old));
  if (JSON.parse(Buffer.from(old.packageBytes["package.json"]).toString("utf8")).version === "1.0.12" && sha(JSON.stringify(inventory)) === beforeSourceInventory) {
    verifyModelCompatibilityReleaseSnapshot(old); return old;
  }
  return projectReviewedModelDisplayNameReleaseSnapshot(readModelDisplayNameReleaseSnapshot(root)).historicalSnapshot;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { assert.equal(process.argv.length, 3); assert(["--verify", "--propose"].includes(process.argv[2]));
    console.log(JSON.stringify(process.argv[2] === "--propose" ? proposeModelDisplayNameRelease() : auditCurrentReleasePackageTransition(), null, 2)); }
  catch (error) { console.error(error.stack); process.exitCode = 1; }
}
