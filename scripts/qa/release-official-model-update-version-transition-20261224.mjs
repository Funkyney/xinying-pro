import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { modelPatchSourceInventory, normalizeModelPatchSourceBytes } from "./model-patch-business-transition.mjs";
import * as base from "./release-official-model-update-pre-atomic-20261225.mjs";
export * from "./release-official-model-update-pre-atomic-20261225.mjs";

export const repository = base.repository;
export const reviewedOfficialModelUpdateReleaseManifestSha256 = "4020def23b7bc49a1e84ebe08a34ca87b886bb1d29de56aa90770a0c2d6e9d72";
export const reviewedAtomicSubmissionBeforeSha256 = "9da18956f82959480b2b913e73a914474c8336f0fa7ad76f59c4ca7a21b81939";
export const atomicSubmissionBeforePath = "tests/fixtures/official-generation-atomic-submission-before-20261225.json";
export const preAtomicReleaseVerifierPath = "scripts/qa/release-official-model-update-pre-atomic-20261225.mjs";
export const baseOfficialModelUpdateReleaseSource = base.officialModelUpdateReleaseSource;
export const officialModelUpdateReleaseSource = Object.freeze({ sourceFiles: 551,
  normalizedInventorySha256: "c27c2b1106d9ccc395827178c0e73ef1fc09a11e9db11041bf1ee4300d3ae3a7" });
export const atomicSubmissionRepair = Object.freeze({ path: "src/cli/director-run.ts",
  beforeNormalizedSha256: "c2997c302771c4fb6352754c281896d03cfb64085c305e27adb6c473b6154fdd",
  afterNormalizedSha256: "74024f7ecb3f61a20a7e694fee040655c5b6dace3b991e1b9c23b647002c85d2",
  changedSourcePaths: ["src/cli/director-run.ts"], addedSourcePaths: [], removedSourcePaths: [],
  atomicJobAndAiReceiptLinkRequired: true, broaderBusinessChangesAuthorized: false });
export const officialModelUpdateReleasePermissions = Object.freeze({ ...base.officialModelUpdateReleasePermissions,
  atomicAiSubmissionRepairAuthorized: true, basePublicationPermissionInherited: false });
export const preAtomicRelease = Object.freeze({
  commit: "85ebd58b11a481a58ee6e19647102f638eadda60",
  verifier: { path: preAtomicReleaseVerifierPath, sha256: "8c76130e9fbbb36ebbcc97363b11b4edfe79a7a048fa7bfde08c79256e52fe21" },
  manifest: { originalPath: base.officialModelUpdateReleaseReviewPath, sha256: "d4cae4ab4d854f65b5874b02a7a7c938b9e50398af63144737ff98e82de4d63b" },
  beforeFixture: { path: base.officialModelUpdateReleaseBeforePath, sha256: "257591e4b3eba355a500d60e6c8c691365f9dff301a71fae0e5515b894bffa12" },
  publicationPermissionInherited: false, localCandidatePermissionInherited: false,
});
const originalGatePath = "scripts/qa/release-official-model-update-version-transition-20261224.mjs";
const nativePath = "scripts/fixtures/model-update-release-native-20261224.cjs";
const driverPath = "scripts/verify-official-model-update-release-20261224.mjs";
const beforeHashes = Object.freeze({
  [nativePath]: "84c2e9ff4f1ef3e877f7f41014d8e24d73e42b254502d15fcfb7aebf43d5c0e9",
  [base.officialModelUpdateReleaseReviewPath]: preAtomicRelease.manifest.sha256,
  [originalGatePath]: preAtomicRelease.verifier.sha256,
  [driverPath]: "8dd2ac34401b513917a90972051070afef0b0d39d664012122806775a826f316",
  [atomicSubmissionRepair.path]: atomicSubmissionRepair.beforeNormalizedSha256,
});
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const keys = value => Object.keys(value).sort();
const digest = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const utf8 = bytes => { assert(bytes instanceof Uint8Array); const text = Buffer.from(bytes).toString("utf8");
  assert(Buffer.from(text).equals(Buffer.from(bytes)), "Exact UTF-8 bytes required"); return text; };
const fileDigest = (name, bytes) => sha(name === ".gitattributes" ? Buffer.from(utf8(bytes).replaceAll("\r\n", "\n")) : bytes);
const sourcePath = ["predecessorSnapshot", "releaseSnapshot", "historicalSnapshot", "historicalSnapshot", "compatibilitySnapshot", "releaseSnapshot", "repairSnapshot"];
const sources = snapshot => sourcePath.reduce((value, name) => value[name], snapshot).sourceBytes;
function withSources(snapshot, replacement) {
  const visit = (value, index) => index === sourcePath.length ? { ...value, sourceBytes: replacement }
    : { ...value, [sourcePath[index]]: visit(value[sourcePath[index]], index + 1) };
  return visit(snapshot, 0);
}
export function readAtomicSubmissionBefore(bytes, expectedHash) {
  if (expectedHash !== undefined) assert.equal(sha(bytes), expectedHash, "Independently reviewed atomic-before bytes changed");
  const fixture = JSON.parse(utf8(bytes));
  assert.deepEqual(keys(fixture), ["baseCommit", "baseSource", "beforeSourceNormalizedSha256", "files", "kind", "schemaVersion", "sourcePath", "version"]);
  assert.equal(fixture.schemaVersion, 1); assert.equal(fixture.kind, "official-model-update-atomic-submission-before-20261225");
  assert.equal(fixture.version, "1.0.15"); assert.equal(fixture.baseCommit, preAtomicRelease.commit);
  assert.deepEqual(fixture.baseSource, { sourceFiles: 551, normalizedInventorySha256: base.officialModelUpdateReleaseSource.normalizedInventorySha256 });
  assert.equal(fixture.sourcePath, atomicSubmissionRepair.path); assert.equal(fixture.beforeSourceNormalizedSha256, atomicSubmissionRepair.beforeNormalizedSha256);
  assert.deepEqual(keys(fixture.files), keys(beforeHashes));
  const files = Object.fromEntries(keys(beforeHashes).map(name => {
    const item = fixture.files[name]; assert.deepEqual(keys(item), ["bytes", "encoding", "sha256", "size"]); assert.equal(item.encoding, "gzip+base64");
    assert.equal(item.sha256, beforeHashes[name]); assert(Number.isSafeInteger(item.size) && item.size > 0 && item.size < 8 * 1024 * 1024);
    assert(typeof item.bytes === "string" && item.bytes.length < 12 * 1024 * 1024);
    const raw = gunzipSync(Buffer.from(item.bytes, "base64"), { maxOutputLength: 8 * 1024 * 1024 });
    assert.equal(raw.length, item.size); assert.equal(sha(raw), item.sha256); return [name, raw];
  }));
  assert.equal(sha(normalizeModelPatchSourceBytes(atomicSubmissionRepair.path, files[atomicSubmissionRepair.path])), atomicSubmissionRepair.beforeNormalizedSha256);
  return { fixture, files, baseReview: JSON.parse(utf8(files[base.officialModelUpdateReleaseReviewPath])) };
}
function nativeProjection(snapshot, before, requireNativePin) {
  const oldSource = base.officialModelUpdateReleaseSource.normalizedInventorySha256, currentSource = officialModelUpdateReleaseSource.normalizedInventorySha256;
  const nativeCurrent = snapshot.nativeBytes[nativePath], driverCurrent = snapshot.nativeBytes[driverPath], driverText = utf8(driverCurrent);
  const prefix = '  "' + nativePath + '": "';
  assert.equal(driverText.split(prefix).length - 1, 1, "Exactly one native-fixture approval slot is required");
  const tail = driverText.slice(driverText.indexOf(prefix) + prefix.length), fixturePin = tail.slice(0, tail.indexOf('"'));
  assert(fixturePin === "" || digest(fixturePin), "A native pin must be absent or an exact digest");
  if (fixturePin) assert.equal(fixturePin, sha(nativeCurrent), "Current native fixture pin does not match its actual bytes");
  if (requireNativePin) assert(digest(fixturePin), "Separate current native fixture review is required");
  const nativeInverse = [{ current: 'sourceInventorySha256 = "' + currentSource + '"', previous: 'sourceInventorySha256 = "' + oldSource + '"', count: 1 }];
  const driverInverse = [
    { current: 'export const expectedBusinessSourceSha256 = "' + currentSource + '";', previous: 'export const expectedBusinessSourceSha256 = "' + oldSource + '";', count: 1 },
    { current: prefix + fixturePin + '"', previous: prefix + beforeHashes[nativePath] + '"', count: 1 },
  ];
  const oldNative = base.projectOfficialModelUpdateReleaseRoute(nativeCurrent, nativeInverse, before.files[nativePath]);
  const oldDriver = base.projectOfficialModelUpdateReleaseRoute(driverCurrent, driverInverse, before.files[driverPath]);
  return { nativeBytes: { ...snapshot.nativeBytes, [nativePath]: oldNative, [driverPath]: oldDriver },
    metadata: { changedPaths: [nativePath, driverPath], sourceHashBefore: oldSource, sourceHashAfter: currentSource,
      nativeFixture: { path: nativePath, beforeSha256: beforeHashes[nativePath], afterSha256: sha(nativeCurrent), inverse: nativeInverse },
      driver: { path: driverPath, beforeSha256: beforeHashes[driverPath], afterSha256: sha(driverCurrent), nativeFixturePin: fixturePin, inverse: driverInverse },
      onlySourceHashAndOneNativePinChanged: true, otherSixNativeFixturesUnchanged: true } };
}
function reviewShape(review, before) {
  const old = before.baseReview;
  assert.deepEqual(keys(review), [...keys(old), "atomicBeforeFixture", "atomicRepair", "baseRelease", "nativeMetadata"].sort());
  assert.equal(review.schemaVersion, 1); assert.equal(review.kind, "reviewed-official-model-atomic-submission-release-20261225"); assert.equal(review.version, "1.0.15");
  assert.deepEqual(review.authorization, officialModelUpdateReleasePermissions);
  assert.deepEqual(review.source, officialModelUpdateReleaseSource); assert.deepEqual(review.baseRelease, preAtomicRelease);
  assert.deepEqual(review.atomicRepair, atomicSubmissionRepair);
  assert.deepEqual(keys(review.atomicBeforeFixture), ["path", "sha256"]); assert.equal(review.atomicBeforeFixture.path, atomicSubmissionBeforePath); assert(digest(review.atomicBeforeFixture.sha256));
  for (const field of ["beforeFixture", "lockPatch", "routing", "securityPolicy", "sourceOnlyProof"]) assert.deepEqual(review[field], old[field], "The pre-atomic release security/protocol policy must remain unchanged");
  assert.deepEqual(keys(review.current), keys(old.current));
  assert.equal(review.current.adapterRevision, old.current.adapterRevision); assert.equal(review.current.electronVersion, old.current.electronVersion);
  assert.deepEqual(review.current.files, old.current.files, "No package/lock/route/attributes change accompanies this atomic repair");
  assert.deepEqual(review.current.guard, old.current.guard, "The security guard must remain unchanged");
  assert.deepEqual(keys(review.current.nativeVerification), keys(old.current.nativeVerification));
  for (const [name, hash] of Object.entries(old.current.nativeVerification)) {
    if (name !== nativePath && name !== driverPath) assert.equal(review.current.nativeVerification[name], hash, "All six prior native fixtures must remain unchanged");
    else assert(digest(review.current.nativeVerification[name]));
  }
}
function check(snapshot, requireNativePin, expectedAtomicBeforeHash) {
  assert.deepEqual(keys(snapshot), ["atomicBeforeBytes", "baseVerifierBytes", "beforeBytes", "currentBytes", "guardBytes", "lockPatchBytes", "manifestBytes", "nativeBytes", "sourceSnapshot", "sourceVerifierBytes"]);
  const before = readAtomicSubmissionBefore(snapshot.atomicBeforeBytes, expectedAtomicBeforeHash), review = JSON.parse(utf8(snapshot.manifestBytes));
  reviewShape(review, before); assert.equal(sha(snapshot.atomicBeforeBytes), review.atomicBeforeFixture.sha256);
  assert.equal(sha(snapshot.baseVerifierBytes), preAtomicRelease.verifier.sha256);
  assert(Buffer.from(snapshot.baseVerifierBytes).equals(before.files[originalGatePath]), "The preserved 8c gate must be byte-exact");
  assert.deepEqual(keys(snapshot.currentBytes), base.officialModelUpdateReleaseCurrentPaths);
  assert.deepEqual(keys(snapshot.nativeBytes), base.officialModelUpdateReleaseNativePaths);
  for (const [name, hash] of Object.entries(review.current.files)) assert.equal(fileDigest(name, snapshot.currentBytes[name]), hash, "Current release config bytes changed: " + name);
  assert.equal(sha(snapshot.guardBytes), review.current.guard.sha256);
  for (const [name, hash] of Object.entries(review.current.nativeVerification)) assert.equal(sha(snapshot.nativeBytes[name]), hash, "Current native evidence changed: " + name);
  const oldBefore = base.readOfficialModelUpdateReleaseBefore(snapshot.beforeBytes, preAtomicRelease.beforeFixture.sha256);
  const actualSources = sources(snapshot.sourceSnapshot), inventory = modelPatchSourceInventory(actualSources);
  assert.equal(keys(inventory).length, 551); assert.equal(sha(JSON.stringify(inventory)), officialModelUpdateReleaseSource.normalizedInventorySha256, "Complete current 551-source canonical inventory changed");
  const oldInventory = oldBefore.fixture.source.normalizedInventory;
  assert.deepEqual(keys(inventory), keys(oldInventory)); assert.deepEqual(keys(inventory).filter(name => inventory[name] !== oldInventory[name]), atomicSubmissionRepair.changedSourcePaths, "Only the exact atomic CLI source repair is authorized");
  assert.equal(inventory[atomicSubmissionRepair.path], atomicSubmissionRepair.afterNormalizedSha256);
  assert.equal(oldInventory[atomicSubmissionRepair.path], atomicSubmissionRepair.beforeNormalizedSha256);
  const projectedSources = { ...actualSources, [atomicSubmissionRepair.path]: before.files[atomicSubmissionRepair.path] };
  assert.deepEqual(modelPatchSourceInventory(projectedSources), oldInventory, "Atomic source inverse must recover the complete pre-atomic 3254 source");
  const native = nativeProjection(snapshot, before, requireNativePin); assert.deepEqual(review.nativeMetadata, native.metadata);
  const preAtomicReleaseSnapshot = { ...snapshot, manifestBytes: before.files[base.officialModelUpdateReleaseReviewPath],
    sourceSnapshot: withSources(snapshot.sourceSnapshot, projectedSources), nativeBytes: native.nativeBytes };
  delete preAtomicReleaseSnapshot.atomicBeforeBytes; delete preAtomicReleaseSnapshot.baseVerifierBytes;
  // Invoke the byte-preserved original 8c/d4ca pure verifier, not a reinterpreted
  // copy of its policy. Its package function is deliberately NEVER called.
  const old = base.projectReviewedOfficialModelUpdateReleaseSourceSnapshot(preAtomicReleaseSnapshot);
  assert.equal(old.report.currentSourceInventorySha256, base.officialModelUpdateReleaseSource.normalizedInventorySha256);
  assert.equal(old.report.diagnosticSourceFiles, 545); assert.equal(old.report.historicalReleaseChainVerified, true);
  const raw = Object.fromEntries(keys(actualSources).map(name => [name, sha(actualSources[name])]));
  return { historicalSourceSnapshot: old.historicalSourceSnapshot, preAtomicReleaseSnapshot, report: {
    ...old.report, currentSourceInventorySha256: officialModelUpdateReleaseSource.normalizedInventorySha256,
    currentRawSourceInventorySha256: sha(JSON.stringify(raw)), rawSourceInventoryMatchesCapture: sha(JSON.stringify(raw)) === old.report.capturedRawSourceInventorySha256,
    baseSourceInventorySha256: base.officialModelUpdateReleaseSource.normalizedInventorySha256,
    atomicAiSubmissionRepairVerified: true, exactAtomicChangedSourcePaths: [...atomicSubmissionRepair.changedSourcePaths],
    preAtomicReleaseVerified: true, preAtomicGateSha256: preAtomicRelease.verifier.sha256, preAtomicManifestSha256: preAtomicRelease.manifest.sha256,
    onlyThreeNativeMetadataLiteralsChanged: true, otherSixNativeFixturesUnchanged: true,
    basePublicationPermissionInherited: false, sourceOnlyPublicationPermissionInherited: false, historicalPublicationPermissionInherited: false,
    publicationAuthorized: false, formalReleaseApproved: false, localReplacementAuthorized: false, versionChangeAuthorized: false,
    proposalOnly: true, sourceRepairApproved: false, atomicAiSubmissionRepairAuthorized: false,
  } };
}
export function inspectOfficialModelUpdateReleaseSnapshot(snapshot) { return check(snapshot, false); }
function pinned() {
  assert(digest(reviewedOfficialModelUpdateReleaseManifestSha256) && digest(reviewedAtomicSubmissionBeforeSha256), "Independent atomic 1.0.15 release review is not pinned; a proposal is not approval");
}
function approved(snapshot) {
  pinned(); assert.equal(sha(snapshot.manifestBytes), reviewedOfficialModelUpdateReleaseManifestSha256, "Independently reviewed atomic release manifest changed");
  const result = check(snapshot, true, reviewedAtomicSubmissionBeforeSha256);
  return { ...result, report: { ...result.report, publicationAuthorized: true, formalReleaseApproved: true,
    versionChangeAuthorized: true, proposalOnly: false, sourceRepairApproved: true, atomicAiSubmissionRepairAuthorized: true } };
}
export function verifyOfficialModelUpdateReleaseSnapshot(snapshot) { return approved(snapshot).report; }
export function projectReviewedOfficialModelUpdateReleaseSourceSnapshot(snapshot) { return approved(snapshot); }
function ordinaryBytes(root, name) {
  assert(typeof name === "string" && !path.isAbsolute(name) && !name.split(/[\\/]/).some(part => !part || part === "." || part === ".."));
  const absolute = path.resolve(root, name); assert(absolute.startsWith(path.resolve(root) + path.sep)); let cursor = path.parse(absolute).root;
  for (const part of path.relative(cursor, absolute).split(path.sep)) { cursor = path.join(cursor, part); const stat = fs.lstatSync(cursor);
    assert(!stat.isSymbolicLink() && (cursor === absolute ? stat.isFile() : stat.isDirectory())); assert.equal(fs.realpathSync(cursor), cursor); }
  return fs.readFileSync(absolute);
}
export function readOfficialModelUpdateReleaseSnapshot(root = repository, manifestBytes) {
  return { ...base.readOfficialModelUpdateReleaseSnapshot(root, manifestBytes),
    atomicBeforeBytes: ordinaryBytes(root, atomicSubmissionBeforePath), baseVerifierBytes: ordinaryBytes(root, preAtomicReleaseVerifierPath) };
}
export function proposeOfficialModelUpdateRelease(root = repository) {
  const snapshot = readOfficialModelUpdateReleaseSnapshot(root, Buffer.from("{}\n")), before = readAtomicSubmissionBefore(snapshot.atomicBeforeBytes);
  const native = nativeProjection(snapshot, before, false);
  const review = { ...before.baseReview, kind: "reviewed-official-model-atomic-submission-release-20261225",
    authorization: officialModelUpdateReleasePermissions, source: officialModelUpdateReleaseSource, baseRelease: preAtomicRelease,
    atomicBeforeFixture: { path: atomicSubmissionBeforePath, sha256: sha(snapshot.atomicBeforeBytes) },
    atomicRepair: atomicSubmissionRepair, nativeMetadata: native.metadata,
    current: { ...before.baseReview.current,
      files: Object.fromEntries(base.officialModelUpdateReleaseCurrentPaths.map(name => [name, fileDigest(name, snapshot.currentBytes[name])])),
      guard: { ...before.baseReview.current.guard, sha256: sha(snapshot.guardBytes) },
      nativeVerification: Object.fromEntries(base.officialModelUpdateReleaseNativePaths.map(name => [name, sha(snapshot.nativeBytes[name])])) } };
  const manifestBytes = Buffer.from(JSON.stringify(review, null, 2) + "\n");
  inspectOfficialModelUpdateReleaseSnapshot({ ...snapshot, manifestBytes });
  return { review, manifestSha256: sha(manifestBytes), beforeFixtureSha256: sha(snapshot.beforeBytes),
    atomicBeforeFixtureSha256: sha(snapshot.atomicBeforeBytes), proposalOnly: true, publicationAuthorized: false, localReplacementAuthorized: false };
}
export function auditCurrentReleasePackageTransition(root = repository) { return verifyOfficialModelUpdateReleaseSnapshot(readOfficialModelUpdateReleaseSnapshot(root)); }
export function verifyCurrentReviewedReleasePackageManifest(bytes) {
  // The complete NEW source/atomic/native/base chain must approve first. Do not
  // call the old package helper: it reads the canonical manifest path itself.
  const snapshot = readOfficialModelUpdateReleaseSnapshot(repository), approval = verifyOfficialModelUpdateReleaseSnapshot(snapshot);
  assert(Buffer.from(bytes).equals(Buffer.from(snapshot.currentBytes["package.json"])), "Caller package differs from the fully approved current snapshot");
  const pkg = JSON.parse(utf8(bytes));
  assert.equal(pkg.version, "1.0.15");
  return { version: "1.0.15", package: pkg, build: pkg.build, packageSha256: sha(bytes),
    publicationAuthorized: approval.publicationAuthorized, formalReleaseApproved: approval.formalReleaseApproved,
    atomicAiSubmissionRepairVerified: approval.atomicAiSubmissionRepairVerified, localReplacementAuthorized: false };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { assert.equal(process.argv.length, 3); assert(["--verify", "--propose"].includes(process.argv[2]));
    console.log(JSON.stringify(process.argv[2] === "--propose" ? proposeOfficialModelUpdateRelease() : auditCurrentReleasePackageTransition(), null, 2)); }
  catch (error) { console.error(error.stack); process.exitCode = 1; }
}
