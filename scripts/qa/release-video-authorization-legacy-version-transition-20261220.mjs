import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { modelPatchSourceInventory, normalizeModelPatchSourceBytes } from "./model-patch-business-transition.mjs";
import { readModelDisplayNameReleaseSnapshot, verifyModelDisplayNameReleaseSnapshot,
  verifyCurrentReviewedReleasePackageManifest as verifyPreviousPackage } from "./release-model-display-name-version-transition-20261220.mjs";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const releaseVideoAuthorizationLegacyTransitionPath = "scripts/qa/release-video-authorization-legacy-version-transition-20261220.json";
export const videoAuthorizationLegacyBeforePath = "tests/fixtures/video-authorization-legacy-before-20261220.json";
// A proposal never approves itself. Pin only after separate exact-byte review.
export const reviewedReleaseVideoAuthorizationLegacyManifestSha256 = "29e9bdfd22c115c44649dfb125ae96776f888e86ad08b0bf9463ebcb37dbffe2";
export const expectedVideoAuthorizationLegacyReleaseVersion = "1.0.14";
export const videoAuthorizationLegacySourceInventorySha256 = "c5e97c3b09a8843134083135e1a394f984984186a4202b8561b955e0fc91f007";
export const videoAuthorizationLegacyChangedPaths = Object.freeze([
  "src/cli/director-run.ts", "src/core/job-diagnostics.ts", "src/core/service.ts", "src/core/video-reference-authorization.ts",
  "src/main/ai/generation-plan.ts", "src/main/ai/plan-delivery.ts", "src/main/ai/service.ts", "src/main/ai/tool-server.ts",
  "src/main/official-mcp/portrait-review.ts", "src/main/official-mcp/project-directory.ts", "src/main/official-mcp/service.ts",
  "src/renderer/AiGenerationPlanPanel.tsx", "src/renderer/components/VideoAuthorizationStatus.tsx",
  "src/shared/portrait-review-status.ts", "src/shared/video-reference-authorization.ts",
]);
export const videoAuthorizationLegacyNativeVerificationPaths = Object.freeze([
  "scripts/fixtures/video-authorization-legacy-material-detail-release-20261220.cjs",
  "scripts/fixtures/video-authorization-legacy-video-reference-release-20261220.cjs",
  "scripts/fixtures/video-authorization-legacy-model-compatibility-release-20261220.cjs",
  "scripts/fixtures/video-authorization-legacy-model-display-name-release-20261220.cjs",
  "scripts/fixtures/video-authorization-legacy-release-20261220.cjs",
  "scripts/fixtures/video-legacy-local-20261220.cjs",
  "scripts/verify-video-authorization-legacy-release-20261220.mjs",
].sort());
export const videoAuthorizationLegacyOfficialDeclarationPaths = Object.freeze([
  "tests/fixtures/official-portrait-owner-declaration-20261220.json",
]);
const beforeSourceInventory = "af24c34820e35979bc6d69fb7ad4d9d4069e3729baa0462781f0e06c26c4d7bf";
const beforeFixtureSha256 = "78451a4f35ecf362874da2e023cb0123a0dc08ff4c0bb039e12506cc6fdb0162";
const previousVerifier = { path: "scripts/qa/release-model-display-name-version-transition-20261220.mjs", sha256: "b549da2cb90932e6312211216c23bae6355f1d483a49e0acf7c4bf55c6663908" };
const previousManifest = { path: "scripts/qa/release-model-display-name-version-transition-20261220.json", sha256: "982c1e2109d483f9bcf05ae6e88cf38fb6bd03ac9f9e96e0817b3f0cd64bf192" };
const previousPackages = Object.freeze({ "package.json": "8ef756378256bb83751e7928015ddcf46a0249d3fd8ea4ac3f337d5778ffca12", "package-lock.json": "14bfbc56de26d0da4489c26a174c969da8d3fb5e4b7414a320fd7bc8b54c4400" });
const currentGuard = "scripts/qa/release-video-authorization-legacy-security-guard-20261220.mjs";
const hooks = ["scripts/packaging/before-pack.cjs", "scripts/packaging/after-pack.cjs"].sort();
const workflows = [".github/workflows/ci.yml", ".github/workflows/release.yml"];
const attributesBeforeSha256 = "a018006eb808a24a2acbab377694e791c1a834b8fb641eb6703fa4e03ec60285";
const requiredAttributes = ["/tests/fixtures/official-portrait-owner-declaration-20261220.json -text", "/tests/fixtures/video-authorization-legacy-before-20261220.json -text"];
const workflowInverses = {
  ".github/workflows/ci.yml": [
    { current: "release-video-authorization-legacy-security-guard-20261220.mjs", previous: "release-model-display-name-security-guard-20261220.mjs", count: 1 },
    { current: "release-video-authorization-legacy-version-transition-20261220.mjs", previous: "release-model-display-name-version-transition-20261220.mjs", count: 1 },
    { current: "Verify the current video-authorization legacy repair and immutable historical release chain", previous: "Verify the current model-display-name repair and immutable historical release chain", count: 1 },
  ],
  ".github/workflows/release.yml": [
    { current: "release-video-authorization-legacy-security-guard-20261220.mjs", previous: "release-model-display-name-security-guard-20261220.mjs", count: 1 },
    { current: "release-video-authorization-legacy-version-transition-20261220.mjs", previous: "release-model-display-name-version-transition-20261220.mjs", count: 1 },
    { current: "Verify the separately authorized 1.0.14 video-authorization legacy repair and preserved historical proof chain", previous: "Verify the separately authorized 1.0.13 model-display-name repair and preserved historical proof chain", count: 1 },
    { current: "verify-video-authorization-legacy-release-20261220.mjs", previous: "verify-model-display-name-release-20261220.mjs", count: 3 },
  ],
};
const permissions = { publicationAuthorized: true, localReplacementAuthorized: false, versionChangeAuthorized: true,
  dependencyOrBuildPolicyChangesAuthorized: false, priorPermissionGrantsInherited: false,
  credentialsOrProfileAccessAuthorized: false, generationOrUploadAuthorized: false };
const changes = Object.freeze({
  "src/cli/director-run.ts": ["e87fe248181bcfb2b10790b9b8a840c9258a0d119647c5273118d287159fb957", "c2997c302771c4fb6352754c281896d03cfb64085c305e27adb6c473b6154fdd"],
  "src/core/job-diagnostics.ts": ["09415ed47d709f2bf5cda4607970943fa4d4016e44ab6590addce9ea5175ade8", "ba68db2da73ca2df4f9cfbc1c573f1d2e5742c925489b1d9ca73e952db379350"],
  "src/core/service.ts": ["7b88d8d81dc050cb4611bbf697605dddbb2c7622817e4fe2001153595f2ce8a9", "0522b437fe05fa44980204d2512ec88da7900d06e0e506aa01e0f73e3932f752"],
  "src/core/video-reference-authorization.ts": ["e99b68d47bf6edb9ec2bc30c54281b9fd6742b37c1acdbc47ec65a05daf29da1", "71eb2927228ff00ed3dfd50aeeaecbf6f947b84ac125ea425cbd11e0a2610fef"],
  "src/main/ai/generation-plan.ts": ["f09a3b09824a4d2366bb646c36ca1d8359901b84e20f621289f4b1977d18c475", "ad126b4eba3818d46952f05b16dc33fc9fa5415e4f9e7668905c089cdaf9ef71"],
  "src/main/ai/plan-delivery.ts": ["500a83effab14f765e33d486f2c0524d9826ebe84cef0cbd7aab5d930b974fc8", "a0d69ca4044a6a32475d192a040696aad4ff311c3d53054eb622419e72ed0504"],
  "src/main/ai/service.ts": ["22c7d0a89a3c9dc63e033add346341074692e065ad72ef31a25b419fb0e129b4", "d18fb5ff9d3e1d8ad5aaf2d12d8ccc68a5774c63a8f6d80c672862c0aecaef45"],
  "src/main/ai/tool-server.ts": ["0f1b98f29cb4646b8137cef751a6aa9b22dacab1cb32ca7ed2c6a5b3c67f3f6b", "e2138293ae1fa2675465af105246a72fcdd21d2eff1ff8a0307c556bb26215c2"],
  "src/main/official-mcp/portrait-review.ts": ["f1ada745cd68fac2dbfce586a94c115995a34fe033957f81347a42cfdcd3b8e9", "956fe27e97e337c65747c2b3e232e402b236ec08d3bf22a0654667da2f6ea6db"],
  "src/main/official-mcp/project-directory.ts": ["933700eae8cd6ce0c6c1e86e82fb577a56e715805650c0648cb07a29037ff648", "91613262030f41080d995883d61158a6072e2042b6b33ab3ddd5793a44759390"],
  "src/main/official-mcp/service.ts": ["9ddb810fc72cb2f7d28b0af134da00f14bde5fb0d2230f7a2fd5cb45d0a4b872", "7b9c24889754c1207802747b8250b65aff48aee5f4d2a86ac716a29547e6b1f4"],
  "src/renderer/AiGenerationPlanPanel.tsx": ["ec48febf42ca3a95783266663eb54954f8742fc00e17ea9847415b558eecfc73", "c32f98fbcf9834647778e84b4d641a8ff6252957eb466e7a20e217daf1e7b5b1"],
  "src/renderer/components/VideoAuthorizationStatus.tsx": ["cbe683215d6a7529797dfb045771102fa76548fbb577e5cd80bc472152383c7c", "1429a14e99422539f74e1012fb0fe3ceac04d3cef1b123d45ff9867b4457ba96"],
  "src/shared/portrait-review-status.ts": ["fb3a78638809cb5d25aff0195dd9ecf79bd53fca46f77abfc78de0a62f56b5ed", "edf39b25fed38adaa3e4b05450ce40cf1f14f1fa818720328424b52f9f4308b2"],
  "src/shared/video-reference-authorization.ts": ["8b7a0b5e20b51435c3438b9a95edc8f6b399ba7ef47397784b3aeef4af2486be", "ceb9fa3e7c56f20f154041e435aeac0bd5395e6ed3d6217eb2f38013324819d0"],
});
const sha = bytes => createHash("sha256").update(bytes).digest("hex"), keys = value => Object.keys(value).sort();
const digest = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const sourceBytes = snapshot => snapshot.historicalSnapshot.compatibilitySnapshot.releaseSnapshot.repairSnapshot.sourceBytes;
const packageBytes = snapshot => snapshot.historicalSnapshot.packageBytes;
const targets = name => name === "package.json" ? [["version"]] : [["version"], ["packages", "", "version"]];
const attributeDigest = bytes => {
  const raw = Buffer.from(bytes), text = raw.toString("utf8"); assert(raw.equals(Buffer.from(text, "utf8")), "Attributes must remain valid UTF-8");
  return sha(Buffer.from(text.replaceAll("\r\n", "\n")));
};
// Exact lexical root tokens, not JSON reserialization or global substitution.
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
  for (const token of found.values()) { assert.equal(token.value, expectedVideoAuthorizationLegacyReleaseVersion); assert.equal(text.slice(token.start, token.end), JSON.stringify(token.value)); }
  return { text, tokens: [...found.values()] };
}
export function projectVideoAuthorizationLegacyPackages(bytesByName) {
  assert.deepEqual(keys(bytesByName), keys(previousPackages));
  return Object.fromEntries(Object.keys(previousPackages).map(name => {
    const { text, tokens } = versionTokens(bytesByName[name], name); let projected = text;
    for (const token of tokens.sort((a, b) => b.start - a.start)) projected = projected.slice(0, token.start) + '"1.0.13"' + projected.slice(token.end);
    const bytes = Buffer.from(projected); assert.equal(sha(bytes), previousPackages[name], "Only the three root-version tokens may change"); return [name, bytes];
  }));
}
function priorReview(snapshot) {
  assert.equal(sha(snapshot.manifestBytes), previousManifest.sha256, "Historical 1.0.13 release manifest changed");
  return JSON.parse(Buffer.from(snapshot.manifestBytes).toString("utf8"));
}
function reviewed(bytes) {
  bytes ??= readOrdinary(repository, releaseVideoAuthorizationLegacyTransitionPath);
  assert(digest(reviewedReleaseVideoAuthorizationLegacyManifestSha256), "Separate 1.0.14 publication review is not yet pinned");
  assert.equal(sha(bytes), reviewedReleaseVideoAuthorizationLegacyManifestSha256, "Separately reviewed release manifest changed");
  const review = JSON.parse(Buffer.from(bytes).toString("utf8"));
  assert.deepEqual(keys(review), ["authorization", "current", "kind", "previous", "schemaVersion", "source", "version"]);
  assert.equal(review.schemaVersion, 1); assert.equal(review.kind, "reviewed-video-authorization-legacy-release-20261220");
  assert.equal(review.version, expectedVideoAuthorizationLegacyReleaseVersion); assert.deepEqual(review.authorization, permissions);
  assert.deepEqual(review.source, { sourceFiles: 544, sourceInventorySha256: videoAuthorizationLegacySourceInventorySha256, previousSourceInventorySha256: beforeSourceInventory,
    changes, beforeFixture: { path: videoAuthorizationLegacyBeforePath, sha256: beforeFixtureSha256 } });
  assert.deepEqual(review.previous, { verifier: previousVerifier, manifest: previousManifest, packages: previousPackages, publicationPermissionInherited: false });
  assert.deepEqual(keys(review.current), ["attributesSha256", "guard", "hooks", "nativeVerification", "officialDeclarations", "packages", "workflows"]);
  assert.deepEqual(keys(review.current.packages), keys(previousPackages)); assert.deepEqual(keys(review.current.hooks), hooks);
  assert.deepEqual(keys(review.current.workflows), workflows); assert.deepEqual(keys(review.current.nativeVerification), videoAuthorizationLegacyNativeVerificationPaths);
  assert.deepEqual(keys(review.current.officialDeclarations), videoAuthorizationLegacyOfficialDeclarationPaths);
  assert(digest(review.current.attributesSha256));
  for (const name of workflows) assert.deepEqual(review.current.workflows[name].inverse, workflowInverses[name]);
  assert.equal(review.current.guard.path, currentGuard); assert(digest(review.current.guard.sha256)); return review;
}
function projectRoute(bytes, inverse, expectedHash) {
  let text = Buffer.from(bytes).toString("utf8"); assert(Buffer.from(text).equals(Buffer.from(bytes)));
  for (const change of inverse) {
    assert.deepEqual(keys(change), ["count", "current", "previous"]);
    assert(typeof change.current === "string" && change.current && typeof change.previous === "string" && change.previous);
    assert(Number.isSafeInteger(change.count) && change.count > 0 && change.count < 100);
    assert.equal(text.split(change.current).length - 1, change.count, "Exact reviewed routing replacement count required"); text = text.split(change.current).join(change.previous);
  }
  const lf = text.replaceAll("\r\n", "\n"), result = [Buffer.from(text), Buffer.from(lf), Buffer.from(lf.replaceAll("\n", "\r\n"))].find(value => sha(value) === expectedHash);
  assert(result, "Routing changes exceed the exact reviewed inverse"); return result;
}
function projectAttributes(bytes, expectedCurrent) {
  assert.equal(attributeDigest(bytes), expectedCurrent, "Unreviewed fixture attributes changed");
  let text = Buffer.from(bytes).toString("utf8").replaceAll("\r\n", "\n");
  for (const rule of requiredAttributes) { assert.equal(text.split(rule + "\n").length - 1, 1); text = text.replace(rule + "\n", ""); }
  assert.equal(sha(Buffer.from(text)), attributesBeforeSha256, "Only the two reviewed fixture -text attributes may be added"); return Buffer.from(text);
}
function previousSources(bytes) {
  assert.equal(sha(bytes), beforeFixtureSha256); const fixture = JSON.parse(Buffer.from(bytes).toString("utf8"));
  assert.deepEqual(keys(fixture), ["files", "kind", "schemaVersion", "sourceInventorySha256", "version"]);
  assert.equal(fixture.schemaVersion, 1); assert.equal(fixture.kind, "video-authorization-legacy-1.0.13-before-source-bytes"); assert.equal(fixture.version, "1.0.13");
  assert.equal(fixture.sourceInventorySha256, beforeSourceInventory); assert.deepEqual(keys(fixture.files), videoAuthorizationLegacyChangedPaths);
  return Object.fromEntries(videoAuthorizationLegacyChangedPaths.map(name => {
    const item = fixture.files[name]; assert.deepEqual(keys(item), ["bytes", "encoding", "sha256", "size"]); assert.equal(item.encoding, "gzip+base64");
    assert(Number.isSafeInteger(item.size) && item.size > 0 && item.size < 4 * 1024 * 1024);
    const decoded = gunzipSync(Buffer.from(item.bytes, "base64"), { maxOutputLength: 4 * 1024 * 1024 });
    assert.equal(decoded.length, item.size); assert.equal(sha(decoded), item.sha256); assert.equal(sha(normalizeModelPatchSourceBytes(name, decoded)), changes[name][0]); return [name, decoded];
  }));
}
function verifySnapshot(snapshot, review) {
  assert.deepEqual(keys(snapshot), ["beforeBytes", "guardBytes", "historicalSnapshot", "manifestBytes", "nativeBytes", "officialBytes", "previousVerifierBytes"]);
  const actual = snapshot.historicalSnapshot, oldReview = priorReview(actual), prior = actual.historicalSnapshot;
  assert.equal(sha(snapshot.previousVerifierBytes), previousVerifier.sha256, "Unchanged 1.0.13 verifier required");
  const attributes = projectAttributes(actual.attributesBytes, review.current.attributesSha256);
  const packages = projectVideoAuthorizationLegacyPackages(packageBytes(actual));
  for (const [name, hash] of Object.entries(review.current.packages)) assert.equal(sha(packageBytes(actual)[name]), hash, "Unreviewed current package bytes");
  assert.equal(sha(snapshot.guardBytes), review.current.guard.sha256); assert.equal(sha(actual.guardBytes), oldReview.current.guard.sha256);
  const inverseGuard = projectRoute(snapshot.guardBytes, [{ current: "./release-video-authorization-legacy-version-transition-20261220.mjs", previous: "./release-model-display-name-version-transition-20261220.mjs", count: 1 }], oldReview.current.guard.sha256);
  assert(inverseGuard.equals(Buffer.from(actual.guardBytes)), "All security policy bytes must match the predecessor after the proof-import inverse");
  const projectedHooks = {}, projectedWorkflows = {};
  for (const name of hooks) { const entry = review.current.hooks[name]; assert.equal(entry.beforeSha256, oldReview.current.hooks[name].afterSha256);
    assert.equal(sha(prior.routingBytes[name]), entry.afterSha256); projectedHooks[name] = projectRoute(prior.routingBytes[name], [{ current: "release-video-authorization-legacy-security-guard-20261220.mjs", previous: "release-model-display-name-security-guard-20261220.mjs", count: 1 }], entry.beforeSha256); }
  for (const name of workflows) { const entry = review.current.workflows[name]; assert.equal(entry.beforeSha256, oldReview.current.workflows[name].afterSha256);
    assert.equal(sha(prior.workflowBytes[name]), entry.afterSha256); projectedWorkflows[name] = projectRoute(prior.workflowBytes[name], entry.inverse, entry.beforeSha256); }
  for (const [field, expected] of [["nativeBytes", review.current.nativeVerification], ["officialBytes", review.current.officialDeclarations]]) {
    assert.deepEqual(keys(snapshot[field]), keys(expected)); for (const [name, hash] of Object.entries(expected)) assert.equal(sha(snapshot[field][name]), hash, `Reviewed declaration/native verifier changed: ${name}`);
  }
  const currentSources = sourceBytes(actual), inventory = modelPatchSourceInventory(currentSources);
  assert.equal(keys(inventory).length, 544); assert.equal(sha(JSON.stringify(inventory)), videoAuthorizationLegacySourceInventorySha256, "Complete 544-source current inventory changed");
  const oldSources = { ...currentSources, ...previousSources(snapshot.beforeBytes) };
  for (const name of videoAuthorizationLegacyChangedPaths) assert.equal(inventory[name], changes[name][1]);
  assert.equal(sha(JSON.stringify(modelPatchSourceInventory(oldSources))), beforeSourceInventory, "Only the fifteen fixed source changes may be inverted");
  const release = prior.compatibilitySnapshot.releaseSnapshot;
  for (const name of Object.keys(previousPackages)) assert(Buffer.from(release.packageBytes[name]).equals(Buffer.from(prior.packageBytes[name])));
  for (const name of hooks) {
    assert(Buffer.from(release.routingBytes[name]).equals(Buffer.from(prior.routingBytes[name])), "Repeated actual release hook differs before projection");
    assert(Buffer.from(release.repairSnapshot.evidenceBytes[name]).equals(Buffer.from(prior.routingBytes[name])), "Repeated actual release hook evidence differs before projection");
  }
  const historicalSnapshot = { ...actual, attributesBytes: attributes, historicalSnapshot: { ...prior, packageBytes: packages,
    routingBytes: { ...prior.routingBytes, ...projectedHooks }, workflowBytes: projectedWorkflows,
    compatibilitySnapshot: { ...prior.compatibilitySnapshot, releaseSnapshot: { ...release, packageBytes: packages,
      routingBytes: { ...release.routingBytes, ...projectedHooks }, repairSnapshot: { ...release.repairSnapshot, sourceBytes: oldSources,
        evidenceBytes: { ...release.repairSnapshot.evidenceBytes, ...projectedHooks } } } } } };
  const historical = verifyModelDisplayNameReleaseSnapshot(historicalSnapshot);
  assert.equal(historical.currentSourceFiles, 544); assert.equal(historical.version, "1.0.13");
  return { version: expectedVideoAuthorizationLegacyReleaseVersion, fromVersion: "1.0.13", formalReleaseApproved: true, historicalOnly: false,
    videoAuthorizationLegacySourceRepairVerified: true, completeSourceInventoryVerified: true, currentSourceFiles: 544,
    videoAuthorizationLegacySourceInventorySha256, changedSourceFiles: [...videoAuthorizationLegacyChangedPaths], historicalProofUnchanged: true,
    sourceRepairPublicationPermissionInherited: false, publicationPermissionInherited: false, onlyThreeRootVersionTokensChanged: true,
    exactCurrentPackageBytesVerified: true, currentPackageHashes: review.current.packages, dependencyBytesUnchangedFromReviewedSecurityStage: true,
    fullActualLiveAuditRequired: true, advisoryWaived: false, signingAndSecurityPolicyUnchanged: true, nativePackageVerificationRequired: true,
    publicationAuthorized: true, localReplacementAuthorized: false, installationAndPublicationAuthorized: false,
    userProfileRead: false, generationOrUploadPerformed: false, historicalSnapshot };
}
export function verifyVideoAuthorizationLegacyReleaseSnapshot(snapshot) { return verifySnapshot(snapshot, reviewed(snapshot.manifestBytes)); }
export function projectReviewedVideoAuthorizationLegacyReleaseSnapshot(snapshot) {
  const { historicalSnapshot, ...report } = verifyVideoAuthorizationLegacyReleaseSnapshot(snapshot); return { report, historicalSnapshot };
}
function readOrdinary(root, name) {
  assert(typeof name === "string" && !path.isAbsolute(name) && !name.split(/[\\/]/).some(part => !part || part === "." || part === ".."));
  const absolute = path.resolve(root, name); assert(absolute.startsWith(path.resolve(root) + path.sep)); let current = path.parse(absolute).root;
  for (const part of path.relative(current, absolute).split(path.sep)) { current = path.join(current, part); const info = fs.lstatSync(current);
    assert(!info.isSymbolicLink() && (current === absolute ? info.isFile() : info.isDirectory())); assert.equal(fs.realpathSync(current), current); }
  return fs.readFileSync(absolute);
}
export function readVideoAuthorizationLegacyReleaseSnapshot(root = repository, manifestBytes) {
  const read = name => readOrdinary(root, name);
  return { manifestBytes: manifestBytes ?? read(releaseVideoAuthorizationLegacyTransitionPath), beforeBytes: read(videoAuthorizationLegacyBeforePath), guardBytes: read(currentGuard),
    historicalSnapshot: readModelDisplayNameReleaseSnapshot(root), previousVerifierBytes: read(previousVerifier.path),
    nativeBytes: Object.fromEntries(videoAuthorizationLegacyNativeVerificationPaths.map(name => [name, read(name)])),
    officialBytes: Object.fromEntries(videoAuthorizationLegacyOfficialDeclarationPaths.map(name => [name, read(name)])) };
}
/** Read-only proposal: no pin changes, package execution, profile or API access. */
export function proposeVideoAuthorizationLegacyRelease(root = repository) {
  const historical = readModelDisplayNameReleaseSnapshot(root), oldReview = priorReview(historical), read = name => readOrdinary(root, name), prior = historical.historicalSnapshot;
  projectVideoAuthorizationLegacyPackages(packageBytes(historical));
  const review = { schemaVersion: 1, kind: "reviewed-video-authorization-legacy-release-20261220", version: expectedVideoAuthorizationLegacyReleaseVersion,
    authorization: permissions, source: { sourceFiles: 544, sourceInventorySha256: videoAuthorizationLegacySourceInventorySha256, previousSourceInventorySha256: beforeSourceInventory,
      changes, beforeFixture: { path: videoAuthorizationLegacyBeforePath, sha256: beforeFixtureSha256 } },
    previous: { verifier: previousVerifier, manifest: previousManifest, packages: previousPackages, publicationPermissionInherited: false },
    current: { packages: Object.fromEntries(Object.entries(packageBytes(historical)).map(([name, bytes]) => [name, sha(bytes)])),
      guard: { path: currentGuard, sha256: sha(read(currentGuard)) }, attributesSha256: attributeDigest(historical.attributesBytes),
      hooks: Object.fromEntries(hooks.map(name => [name, { beforeSha256: oldReview.current.hooks[name].afterSha256, afterSha256: sha(prior.routingBytes[name]) }])),
      workflows: Object.fromEntries(workflows.map(name => [name, { beforeSha256: oldReview.current.workflows[name].afterSha256, afterSha256: sha(prior.workflowBytes[name]), inverse: workflowInverses[name] }])),
      nativeVerification: Object.fromEntries(videoAuthorizationLegacyNativeVerificationPaths.map(name => [name, sha(read(name))])),
      officialDeclarations: Object.fromEntries(videoAuthorizationLegacyOfficialDeclarationPaths.map(name => [name, sha(read(name))])) } };
  const manifestBytes = Buffer.from(JSON.stringify(review, null, 2) + "\n"); verifySnapshot(readVideoAuthorizationLegacyReleaseSnapshot(root, manifestBytes), review);
  return { review, manifestSha256: sha(manifestBytes), publicationAuthorized: false, proposalOnly: true };
}
export function auditCurrentReleasePackageTransition(root = repository) {
  const { historicalSnapshot: _historical, ...report } = verifyVideoAuthorizationLegacyReleaseSnapshot(readVideoAuthorizationLegacyReleaseSnapshot(root)); return report;
}
export function verifyCurrentReviewedReleasePackageManifest(bytes) {
  const review = reviewed(); assert.equal(sha(bytes), review.current.packages["package.json"]);
  const { text, tokens } = versionTokens(bytes, "package.json"), token = tokens[0];
  const previousBytes = Buffer.from(text.slice(0, token.start) + '"1.0.13"' + text.slice(token.end)); assert.equal(sha(previousBytes), previousPackages["package.json"]);
  const previous = verifyPreviousPackage(previousBytes); return { ...previous, version: expectedVideoAuthorizationLegacyReleaseVersion,
    package: JSON.parse(Buffer.from(bytes).toString("utf8")), packageSha256: sha(bytes), publicationAuthorized: true, localReplacementAuthorized: false };
}
export function readReviewedVideoAuthorizationLegacyHistoricalSnapshot(root = repository) {
  const old = readModelDisplayNameReleaseSnapshot(root), inventory = modelPatchSourceInventory(sourceBytes(old));
  if (JSON.parse(Buffer.from(packageBytes(old)["package.json"]).toString("utf8")).version === "1.0.13" && sha(JSON.stringify(inventory)) === beforeSourceInventory) {
    verifyModelDisplayNameReleaseSnapshot(old); return old;
  }
  return projectReviewedVideoAuthorizationLegacyReleaseSnapshot(readVideoAuthorizationLegacyReleaseSnapshot(root)).historicalSnapshot;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { assert.equal(process.argv.length, 3); assert(["--verify", "--propose"].includes(process.argv[2]));
    console.log(JSON.stringify(process.argv[2] === "--propose" ? proposeVideoAuthorizationLegacyRelease() : auditCurrentReleasePackageTransition(), null, 2)); }
  catch (error) { console.error(error.stack); process.exitCode = 1; }
}
