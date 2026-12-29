import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import * as windows from "./release-resolution-case-version-transition-20261226.mjs";

export const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const macReleaseReviewPath = "scripts/qa/release-resolution-case-mac-approval-20261227.json";
// An independently reviewed Mac grant is required. The approved Windows grant
// remains unchanged and explicitly does NOT grant permission to publish Mac.
export const reviewedMacReleaseManifestSha256 = "f688c21ed133e1b947fbb3443585ad1e9d7f2eb20f4474ee6c2b813fea56c1fe";
export const macReleaseBaseline = Object.freeze({
  version: "1.0.17", tag: "v1.0.17", commit: "ff17be474014e96ecf9b837d7be9f3e7cac0f44f",
  sourceFiles: 556, sourceInventorySha256: "51ec8e84109cb26fc53bb877027bc5a257757e14560eab23de00aa92a65937bc",
  gate: { path: "scripts/qa/release-resolution-case-version-transition-20261226.mjs", sha256: "51378213bdd9eec88a0e45d677c9e9b27460b75b0b9a1c10f92a8132f6a5a3cc" },
  manifest: { path: "scripts/qa/release-resolution-case-version-transition-20261226.json", sha256: "d5655ee4d716f97fdbc307a1eb106b2e803dc35a050f34d09c8c977ec3e01f5d" },
  guard: { path: "scripts/qa/release-resolution-case-security-guard-20261226.mjs", sha256: "78ea8b294e75faa173ae38b022e5f5fde1fd0ac69c789a08e44a2b42ae8eb846" },
});
export const publishedWindowsBaseline = Object.freeze({
  path: "scripts/qa/release-macos-published-windows-20261227.json",
  sha256: "a11af8ddf8c14c377c3e91c0abb5079ab02bd68f3f7b8196c886d8f2f6d68c57",
});
export const macReleaseGuardPath = "scripts/qa/release-resolution-case-mac-security-guard-20261227.mjs";
export const macReleaseBuildOverrides = Object.freeze({
  beforePack: "scripts/packaging/before-pack-resolution-case-mac-20261227.cjs",
  afterPack: "scripts/packaging/after-pack-resolution-case-mac-20261227.cjs",
});
export const macReleaseAttributeFiles = Object.freeze({
  ".github/workflows/.gitattributes": "/.gitattributes -text\n/release-macos.yml -text\n",
  "docs/releases/.gitattributes": "/.gitattributes -text\n/v1.0.17-macos.md -text\n",
});
export const macReleaseEvidencePaths = Object.freeze([
  ".github/workflows/release-macos.yml", "scripts/macos/publish-existing-release-20261227.mjs", "docs/releases/v1.0.17-macos.md",
  "scripts/fixtures/resolution-case-mac-release-native-20261227.cjs", "scripts/verify-resolution-case-mac-release-20261227.mjs",
  macReleaseGuardPath, ...Object.values(macReleaseBuildOverrides), ...Object.keys(macReleaseAttributeFiles), publishedWindowsBaseline.path,
].sort());
export const macReleasePermissions = Object.freeze({
  macPublicationAuthorized: true, windowsPublicationAuthorized: false, existingTagMutationAuthorized: false,
  existingWindowsAssetMutationAuthorized: false, preservedOldMacInstallerMutationAuthorized: false,
  latestMacMetadataReplacementAuthorized: true,
  bodyMacSupplementOnlyAuthorized: true, unrestrictedReleaseBodyMutationAuthorized: false,
  localReplacementAuthorized: false, versionChangeAuthorized: false, sourceChangesAuthorized: false,
  dependencyOrBuildPolicyChangesAuthorized: false, signingPolicyChangesAuthorized: false,
  explicitMacPackHooksAuthorized: true, credentialsOrProfileAccessAuthorized: false,
  newMacEvidenceByteAttributesAuthorized: true,
  generationOrUploadAuthorized: false, priorWindowsPermissionGrantsInherited: false,
});
export const macReleaseSecurityPolicy = Object.freeze({
  approvedWindowsProofAndInputsUnchanged: true, dependencyGraphAndLockNodesUnchanged: true,
  onlyTwoExplicitPackHookOverrides: true, allOtherBuildAndSigningPolicyUnchanged: true,
  originalRuntimeHooksPreserved: true, guardOnlyNewProofAndDarwinRestriction: true,
  inheritedRuntimePackageBanUnchanged: true, highCriticalAndProductionReachabilityChecksUnchanged: true,
  fullActualLiveAuditRequired: true, nativePackageVerificationRequired: true,
  sameUniversalPackageBothArchitecturesRequired: true, windowsAssetsAndTagMustRemainByteIdentical: true,
  bodySupplementOnlyAfterCompleteMacVerification: true, originalReleaseBodyPreservedAsExactSuffix: true,
  macMetadataReplacementOnlyAfterBothNativeReports: true,
  originalRootAttributesUnchanged: true, onlyNewMacTextInputsBytePreserved: true,
});
const sha = value => createHash("sha256").update(value).digest("hex");
const keys = value => Object.keys(value).sort();
const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const digest = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const utf8 = value => { assert(value instanceof Uint8Array); const bytes = Buffer.from(value), text = bytes.toString("utf8"); assert(Buffer.from(text).equals(bytes)); return text; };
const oldGateName = "release-resolution-case-version-transition-20261226.mjs", newGateName = "release-resolution-case-mac-approval-20261227.mjs";
const oldGuardName = "release-resolution-case-security-guard-20261226.mjs", newGuardName = "release-resolution-case-mac-security-guard-20261227.mjs";
export const macGuardPlatformAssertion = '  assert.equal(context?.electronPlatformName, "darwin", "Only the separately authorized macOS release may use this guard");\n';
export const macHookPlatformAssertion = '  assert.equal(context?.electronPlatformName, "darwin", "Only the separately authorized macOS release may use this hook");\n';
function exactReplace(text, before, after) { assert.equal(text.split(before).length, 2, "Exactly one separately reviewed literal required"); return text.replace(before, after); }
function ordinary(file, directory = false) {
  const value = fs.lstatSync(file); assert(!value.isSymbolicLink() && (directory ? value.isDirectory() : value.isFile()), "Ordinary Mac proof input required");
  assert.equal(fs.realpathSync(file), path.resolve(file), "Mac proof input resolves elsewhere"); return value;
}
function read(root, name) {
  assert(typeof name === "string" && !path.isAbsolute(name) && !name.split(/[\\/]/).some(part => !part || part === "." || part === ".."));
  const file = path.resolve(root, name); assert(file.startsWith(path.resolve(root) + path.sep));
  let cursor = path.parse(file).root;
  for (const part of path.relative(cursor, file).split(path.sep)) { cursor = path.join(cursor, part); ordinary(cursor, cursor !== file); }
  const value = fs.readFileSync(file); assert(value.length > 0 && value.length <= 8 * 1024 * 1024); return value;
}
export function reviewedMacBuild(original) {
  assert(record(original)); assert.equal(original.beforePack, "scripts/packaging/before-pack.cjs");
  assert.equal(original.afterPack, "scripts/packaging/after-pack.cjs");
  return { ...structuredClone(original), ...macReleaseBuildOverrides };
}
export function inverseMacSecurityGuard(bytes, originalBytes) {
  let source = utf8(bytes); source = exactReplace(source, newGateName, oldGateName);
  source = exactReplace(source, macGuardPlatformAssertion, "");
  assert(Buffer.from(source).equals(Buffer.from(originalBytes)), "Mac guard must retain every original audit/config/runtime assertion"); return Buffer.from(source);
}
export function inverseMacRuntimeHook(bytes, originalBytes) {
  let source = utf8(bytes); source = exactReplace(source, 'const assert = require("node:assert/strict");\n', "");
  source = exactReplace(source, macHookPlatformAssertion, ""); source = exactReplace(source, newGuardName, oldGuardName);
  assert(Buffer.from(source).equals(Buffer.from(originalBytes)), "Mac hooks must preserve complete original media/Python/AI/mobile composition and order"); return Buffer.from(source);
}
function reviewShape(review) {
  assert.deepEqual(keys(review), ["authorization", "base", "buildOverrides", "current", "evidence", "kind", "publishedWindowsBaseline", "schemaVersion", "securityPolicy", "version"]);
  assert.equal(review.schemaVersion, 1); assert.equal(review.kind, "reviewed-independent-macos-resolution-case-release-20261227");
  assert.equal(review.version, "1.0.17"); assert.deepEqual(review.base, macReleaseBaseline);
  assert.deepEqual(review.authorization, macReleasePermissions); assert.deepEqual(review.securityPolicy, macReleaseSecurityPolicy);
  assert.deepEqual(review.buildOverrides, macReleaseBuildOverrides); assert.deepEqual(review.publishedWindowsBaseline, publishedWindowsBaseline);
  assert.deepEqual(keys(review.current), ["adapterRevision", "electronVersion", "packageHashes", "sourceFiles", "sourceInventorySha256"]);
  assert.equal(review.current.adapterRevision, 6); assert.equal(review.current.electronVersion, "43.9.2");
  assert.equal(review.current.sourceFiles, macReleaseBaseline.sourceFiles); assert.equal(review.current.sourceInventorySha256, macReleaseBaseline.sourceInventorySha256);
  assert.deepEqual(keys(review.current.packageHashes), ["package-lock.json", "package.json"]); assert(Object.values(review.current.packageHashes).every(digest));
  assert.deepEqual(keys(review.evidence), [...macReleaseEvidencePaths]); assert(Object.values(review.evidence).every(digest));
}
function check(snapshot) {
  assert.deepEqual(keys(snapshot), ["baseWindowsGuardBytes", "baseWindowsSnapshot", "baseWindowsVerifierBytes", "manifestBytes", "newEvidenceBytes"]);
  assert.equal(sha(snapshot.baseWindowsVerifierBytes), macReleaseBaseline.gate.sha256, "Approved Windows 17 gate changed");
  assert.equal(sha(snapshot.baseWindowsSnapshot.manifestBytes), macReleaseBaseline.manifest.sha256, "Approved Windows 17 manifest changed");
  assert.equal(sha(snapshot.baseWindowsGuardBytes), macReleaseBaseline.guard.sha256, "Approved Windows 17 security guard changed");
  assert(Buffer.from(snapshot.baseWindowsSnapshot.newEvidenceBytes[macReleaseBaseline.guard.path]).equals(Buffer.from(snapshot.baseWindowsGuardBytes)));
  const base = windows.verifyResolutionCaseReleaseSnapshot(snapshot.baseWindowsSnapshot);
  assert.equal(base.version, "1.0.17"); assert.equal(base.formalReleaseApproved, true); assert.equal(base.publicationAuthorized, true);
  assert.equal(base.currentSourceFiles, 556); assert.equal(base.currentSourceInventorySha256, macReleaseBaseline.sourceInventorySha256);
  assert.equal(base.macReleaseAuthorized, false); assert.equal(base.windowsOnlyRelease, true);
  const review = JSON.parse(utf8(snapshot.manifestBytes)); reviewShape(review);
  assert.deepEqual(keys(snapshot.newEvidenceBytes), [...macReleaseEvidencePaths]);
  for (const name of macReleaseEvidencePaths) assert.equal(sha(snapshot.newEvidenceBytes[name]), review.evidence[name], `Mac evidence changed: ${name}`);
  for (const [name, exact] of Object.entries(macReleaseAttributeFiles)) assert.equal(utf8(snapshot.newEvidenceBytes[name]), exact,
    "Only the exact new Mac workflow/notes selectors may receive byte-preserving attributes");
  const publishedBytes = snapshot.newEvidenceBytes[publishedWindowsBaseline.path];
  assert.equal(sha(publishedBytes), publishedWindowsBaseline.sha256, "Published Windows/tag/retained-Mac baseline changed");
  const published = JSON.parse(utf8(publishedBytes));
  assert.equal(published.schemaVersion, 1); assert.equal(published.repository, "Funkyney/xinying-pro"); assert.equal(published.releaseId, 498948848);
  assert.equal(published.tag, macReleaseBaseline.tag); assert.equal(published.tagCommit, macReleaseBaseline.commit);
  assert.equal(published.businessSourceFiles, 556); assert.equal(published.businessSourceInventorySha256, macReleaseBaseline.sourceInventorySha256);
  assert.equal(published.windowsAssets.length, 3); assert.equal(published.preservedMacAssets.length, 4);
  const current = snapshot.baseWindowsSnapshot.predecessorSnapshot.predecessorSnapshot.currentBytes;
  for (const name of ["package.json", "package-lock.json"]) assert.equal(sha(current[name]), review.current.packageHashes[name], "No package/version/lock bytes may change for this same-version supplement");
  inverseMacSecurityGuard(snapshot.newEvidenceBytes[macReleaseGuardPath], snapshot.baseWindowsGuardBytes);
  inverseMacRuntimeHook(snapshot.newEvidenceBytes[macReleaseBuildOverrides.beforePack], current["scripts/packaging/before-pack.cjs"]);
  inverseMacRuntimeHook(snapshot.newEvidenceBytes[macReleaseBuildOverrides.afterPack], current["scripts/packaging/after-pack.cjs"]);
  const pkg = JSON.parse(utf8(current["package.json"])); assert.equal(pkg.version, "1.0.17"); reviewedMacBuild(pkg.build);
  return { baseWindowsProof: base, report: {
    kind: "independent-macos-resolution-case-release-approval", version: "1.0.17", releasePlatforms: ["darwin-universal"],
    currentSourceFiles: 556, currentSourceInventorySha256: macReleaseBaseline.sourceInventorySha256, currentPackageHashes: { ...base.currentPackageHashes },
    adapterRevision: 6, electronVersion: "43.9.2", macOnlyRelease: true, windowsArtifactsFrozen: true,
    sameUniversalPackageBothArchitecturesRequired: true, fullActualLiveAuditRequired: true, nativePackageVerificationRequired: true,
    signingAndSecurityPolicyUnchanged: true, dependencyGraphAndLockNodesUnchanged: true, completeSourceInventoryVerified: true,
    historicalReleaseChainVerified: true, baseWindowsProof: base, baseWindowsTag: macReleaseBaseline.tag, baseWindowsCommit: macReleaseBaseline.commit,
    reviewedMacBuildOverrides: { ...macReleaseBuildOverrides }, newEvidenceHashes: { ...review.evidence },
    macReleaseAuthorized: false, windowsReleaseAuthorized: false, publicationAuthorized: false, formalReleaseApproved: false, proposalOnly: true,
    localReplacementAuthorized: false, versionChangeAuthorized: false, sourceRepairApproved: false, sourceChangesAuthorized: false,
    existingTagMutationAuthorized: false, existingWindowsAssetMutationAuthorized: false, priorWindowsPermissionGrantsInherited: false,
    bodyMacSupplementOnlyAuthorized: false, unrestrictedReleaseBodyMutationAuthorized: false,
    latestMacMetadataReplacementAuthorized: false,
    credentialsOrProfileAccessAuthorized: false, generationOrUploadAuthorized: false, userProfileRead: false, uploads: 0, generations: 0,
  } };
}
export function readResolutionCaseMacReleaseSnapshot(root = repository, manifestBytes) {
  return { manifestBytes: manifestBytes ?? read(root, macReleaseReviewPath), baseWindowsVerifierBytes: read(root, macReleaseBaseline.gate.path),
    baseWindowsGuardBytes: read(root, macReleaseBaseline.guard.path), baseWindowsSnapshot: windows.readResolutionCaseReleaseSnapshot(root),
    newEvidenceBytes: Object.fromEntries(macReleaseEvidencePaths.map(name => [name, read(root, name)])) };
}
export function inspectResolutionCaseMacReleaseSnapshot(snapshot) { return check(snapshot); }
export function verifyResolutionCaseMacReleaseSnapshot(snapshot = readResolutionCaseMacReleaseSnapshot()) {
  assert(digest(reviewedMacReleaseManifestSha256), "Independent Mac publication review is not pinned; Windows approval is not Mac approval");
  assert.equal(sha(snapshot.manifestBytes), reviewedMacReleaseManifestSha256, "Independently reviewed Mac manifest changed");
  const result = check(snapshot);
  return { ...result.report, macReleaseAuthorized: true, publicationAuthorized: true, formalReleaseApproved: true,
    bodyMacSupplementOnlyAuthorized: true, latestMacMetadataReplacementAuthorized: true, proposalOnly: false };
}
export function proposeResolutionCaseMacRelease(root = repository) {
  const snapshot = readResolutionCaseMacReleaseSnapshot(root, Buffer.from("{}\n")), base = windows.verifyResolutionCaseReleaseSnapshot(snapshot.baseWindowsSnapshot);
  const current = snapshot.baseWindowsSnapshot.predecessorSnapshot.predecessorSnapshot.currentBytes;
  const review = { schemaVersion: 1, kind: "reviewed-independent-macos-resolution-case-release-20261227", version: "1.0.17", base: macReleaseBaseline,
    authorization: macReleasePermissions, securityPolicy: macReleaseSecurityPolicy, buildOverrides: macReleaseBuildOverrides,
    publishedWindowsBaseline, current: { adapterRevision: 6, electronVersion: "43.9.2", sourceFiles: base.currentSourceFiles,
      sourceInventorySha256: base.currentSourceInventorySha256, packageHashes: Object.fromEntries(["package-lock.json", "package.json"].map(name => [name, sha(current[name])])) },
    evidence: Object.fromEntries(macReleaseEvidencePaths.map(name => [name, sha(snapshot.newEvidenceBytes[name])])) };
  const bytes = Buffer.from(JSON.stringify(review, null, 2) + "\n"); inspectResolutionCaseMacReleaseSnapshot({ ...snapshot, manifestBytes: bytes });
  return { review, manifestSha256: sha(bytes), proposalOnly: true, publicationAuthorized: false, macReleaseAuthorized: false, localReplacementAuthorized: false };
}
export function auditCurrentReleasePackageTransition(root = repository) { return verifyResolutionCaseMacReleaseSnapshot(readResolutionCaseMacReleaseSnapshot(root)); }
export function verifyCurrentReviewedReleasePackageManifest(bytes) {
  const snapshot = readResolutionCaseMacReleaseSnapshot(), approved = verifyResolutionCaseMacReleaseSnapshot(snapshot);
  const current = snapshot.baseWindowsSnapshot.predecessorSnapshot.predecessorSnapshot.currentBytes["package.json"];
  assert(Buffer.from(bytes).equals(Buffer.from(current)), "Package bytes must remain the exact published Windows 17 source package");
  const pkg = JSON.parse(utf8(bytes));
  return { version: "1.0.17", package: pkg, build: reviewedMacBuild(pkg.build), packageSha256: sha(bytes),
    publicationAuthorized: approved.publicationAuthorized, formalReleaseApproved: approved.formalReleaseApproved,
    macReleaseAuthorized: true, windowsReleaseAuthorized: false, localReplacementAuthorized: false };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { assert.equal(process.argv.length, 3); assert(["--propose", "--verify"].includes(process.argv[2]));
    console.log(JSON.stringify(process.argv[2] === "--propose" ? proposeResolutionCaseMacRelease() : auditCurrentReleasePackageTransition(), null, 2));
  } catch (error) { console.error(error.stack); process.exitCode = 1; }
}
