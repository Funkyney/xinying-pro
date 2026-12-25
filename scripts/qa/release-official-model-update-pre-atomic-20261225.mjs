import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { modelPatchSourceInventory } from "./model-patch-business-transition.mjs";
import { readOfficialModelUpdateSourceSnapshot, projectReviewedOfficialModelUpdateSourceSnapshot } from "./official-model-update-source-transition-20261223.mjs";
import { verifyCurrentReviewedReleasePackageManifest as verifyPreviousPackage } from "./release-video-authorization-legacy-version-transition-20261220.mjs";
import { productionDependencyClosure } from "./release-video-authorization-legacy-security-guard-20261220.mjs";

export const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const officialModelUpdateReleaseReviewPath = "scripts/qa/release-official-model-update-version-transition-20261224.json";
export const officialModelUpdateReleaseBeforePath = "tests/fixtures/official-model-update-release-before-20261224.json";
export const officialModelUpdateReleaseLockPatchPath = "scripts/qa/release-official-model-update-lock-patch-20261224.json";
// Independently reviewed exact source, security-patch and release routing
// transition. Approval does not inherit installation or execution authority.
export const reviewedOfficialModelUpdateReleaseManifestSha256 = "d4cae4ab4d854f65b5874b02a7a7c938b9e50398af63144737ff98e82de4d63b";
export const reviewedOfficialModelUpdateReleaseBeforeSha256 = "257591e4b3eba355a500d60e6c8c691365f9dff301a71fae0e5515b894bffa12";
export const officialModelUpdateReleaseVersion = "1.0.15";
export const officialModelUpdateReleaseSource = Object.freeze({ sourceFiles: 551,
  normalizedInventorySha256: "3254e904f915354d469f2e2e2d47b8ca97b3caedd460e8767fd3b6b0d157b136",
  byteExactInventorySha256: "87e6f1f861862daba1290537763d53b6cc7be0f870058aa7837234706136db60" });
export const officialModelUpdateReleasePermissions = Object.freeze({ publicationAuthorized: true, localReplacementAuthorized: false,
  versionChangeAuthorized: true, dependencyOrBuildPolicyChangesAuthorized: false, priorPermissionGrantsInherited: false,
  dependencySecurityPatchAuthorized: true, currentResidualAuditPolicyReviewAuthorized: true,
  credentialsOrProfileAccessAuthorized: false, generationOrUploadAuthorized: false });
export const officialModelUpdateReleaseNativePaths = Object.freeze([
  "scripts/fixtures/model-update-release-material-detail-20261224.cjs", "scripts/fixtures/model-update-release-material-library-20261224.cjs",
  "scripts/fixtures/model-update-release-video-reference-20261224.cjs", "scripts/fixtures/model-update-release-model-compatibility-20261224.cjs",
  "scripts/fixtures/model-update-release-model-display-name-20261224.cjs", "scripts/fixtures/model-update-release-video-authorization-legacy-20261224.cjs",
  "scripts/fixtures/model-update-release-native-20261224.cjs", "scripts/verify-official-model-update-release-20261224.mjs",
].sort());
const sourceProof = Object.freeze({
  verifier: { path: "scripts/qa/official-model-update-source-transition-20261223.mjs", sha256: "b882681e98bd2c7b1ba756809c6945ee3ece369d81cfecddab56817ce6776ff0" },
  manifest: { path: "scripts/qa/official-model-update-source-transition-20261223.json", sha256: "c8ca460a117f6c8c9bfb4eefc0ea010167ca7f5b058c6b495110a99b2ab3a50c" },
  beforeFixture: { path: "tests/fixtures/official-model-update-source-before-20261223.json", sha256: "5c2c2eb50e6ec81cf90a0320b6ac3205145884726c68dd3e063f726f2f4adc17" },
  diagnosticSourceFiles: 545, diagnosticSourceInventorySha256: "6ca356dfee228c84fc507095895544a4f851981a532aab6b8f5bfd02282a66f1",
  publicationPermissionInherited: false,
});
const previousGuard = "scripts/qa/release-video-authorization-legacy-security-guard-20261220.mjs";
const currentGuard = "scripts/qa/release-official-model-update-security-guard-20261224.mjs";
const packagePaths = ["package-lock.json", "package.json"], hooks = ["scripts/packaging/after-pack.cjs", "scripts/packaging/before-pack.cjs"];
const workflows = [".github/workflows/ci.yml", ".github/workflows/release.yml"];
export const officialModelUpdateReleaseCurrentPaths = Object.freeze([".gitattributes", ...packagePaths, ...hooks, ...workflows].sort());
const beforePaths = [...officialModelUpdateReleaseCurrentPaths, previousGuard].sort();
const oldGuardBase = "release-video-authorization-legacy-security-guard-20261220.mjs", newGuardBase = "release-official-model-update-security-guard-20261224.mjs";
const oldGateBase = "release-video-authorization-legacy-version-transition-20261220.mjs", newGateBase = "release-official-model-update-version-transition-20261224.mjs";
export const officialModelUpdateReleaseRouteInverses = Object.freeze({
  ".github/workflows/ci.yml": [
    { current: newGuardBase, previous: oldGuardBase, count: 1 }, { current: newGateBase, previous: oldGateBase, count: 1 },
    { current: "Verify the current official model/protocol update and immutable historical release chain", previous: "Verify the current video-authorization legacy repair and immutable historical release chain", count: 1 },
  ],
  ".github/workflows/release.yml": [
    { current: newGuardBase, previous: oldGuardBase, count: 1 }, { current: newGateBase, previous: oldGateBase, count: 1 },
    { current: "Verify the separately authorized 1.0.15 official model/protocol update and preserved historical proof chain", previous: "Verify the separately authorized 1.0.14 video-authorization legacy repair and preserved historical proof chain", count: 1 },
    { current: "verify-official-model-update-release-20261224.mjs", previous: "verify-video-authorization-legacy-release-20261220.mjs", count: 3 },
  ],
  "scripts/packaging/after-pack.cjs": [{ current: newGuardBase, previous: oldGuardBase, count: 1 }],
  "scripts/packaging/before-pack.cjs": [{ current: newGuardBase, previous: oldGuardBase, count: 1 }],
});
export const officialModelUpdateReleaseAttributeRules = Object.freeze([
  "/tests/fixtures/official-model-update-source-before-20261223.json -text",
  "/tests/fixtures/official-model-update-release-before-20261224.json -text",
]);
const residualAuditInsertion = `// Current live inventory, independently reviewed for this release. Keep the
// broader historical package ban below for actual packaged-runtime scanning.
export const reviewedResidualAuditPackages = Object.freeze([
  "@electron/universal", "app-builder-lib", "dmg-builder", "electron-builder",
  "electron-builder-squirrel-windows", "minimatch",
]);
export const reviewedResidualAuditAdvisories = Object.freeze({
  minimatch: Object.freeze(["GHSA-g3hv-75wg-m249", "GHSA-c859-jr93-m5j4"]),
});
const reviewed = new Set(reviewedMediumPackages);`;
export const officialModelUpdateReleaseGuardInverse = Object.freeze([
  { current: `./${newGateBase}`, previous: `./${oldGateBase}`, count: 1 },
  { current: residualAuditInsertion, previous: "const reviewed = new Set(reviewedMediumPackages);", count: 1 },
  { current: "[...reviewedResidualAuditPackages].sort()", previous: "[...reviewedMediumPackages].sort()", count: 1 },
  { current: "reviewedResidualAuditAdvisories[name]?.includes(id)", previous: "reviewedMediumAdvisories[name]?.includes(id)", count: 1 },
  { current: "Object.values(reviewedResidualAuditAdvisories).flat().sort()", previous: "Object.values(reviewedMediumAdvisories).flat().sort()", count: 1 },
]);
export const officialModelUpdateReleaseSecurityPolicy = Object.freeze({
  exactDependencySecurityPatchOnly: true, advisory: "GHSA-wp8c-jm64-5g84",
  patchedVersion14LockSha256: "c079c69cf266d9d108110af9661679da7e07303d8637035776edb800ffc676bb",
  changedLockNodes: ["node_modules/entities", "node_modules/parse5"], lockNodeCount: 809, lockNodeCountIncludesRoot: true, addedLockNodes: [], removedLockNodes: [],
  currentResidualAuditPackages: ["@electron/universal", "app-builder-lib", "dmg-builder", "electron-builder", "electron-builder-squirrel-windows", "minimatch"],
  currentResidualAuditAdvisories: ["GHSA-c859-jr93-m5j4", "GHSA-g3hv-75wg-m249"],
  originalElevenPackageRuntimeBanUnchanged: true, highCriticalAndProductionReachabilityChecksUnchanged: true,
  fullLiveAuditRequired: true, signingPackagingPolicyUnchanged: true, guardInverse: officialModelUpdateReleaseGuardInverse,
});
const sha = bytes => createHash("sha256").update(bytes).digest("hex"), keys = value => Object.keys(value).sort();
const digest = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const record = value => value && typeof value === "object" && !Array.isArray(value) && !(value instanceof Uint8Array);
const sourceBytes = snapshot => snapshot.predecessorSnapshot.releaseSnapshot.historicalSnapshot.historicalSnapshot.compatibilitySnapshot.releaseSnapshot.repairSnapshot.sourceBytes;
function utf8(bytes) { assert(bytes instanceof Uint8Array); const text = Buffer.from(bytes).toString("utf8"); assert(Buffer.from(text).equals(Buffer.from(bytes)), "Exact UTF-8 bytes required"); return text; }
// .gitattributes is itself a normal Git text file. Preserve the predecessor's
// sole CRLF→LF allowance for it; all protected config/route hashes stay raw.
const currentFileDigest = (name, bytes) => sha(name === ".gitattributes" ? Buffer.from(utf8(bytes).replaceAll("\r\n", "\n")) : bytes);
function sortedInventory(value) {
  assert(record(value)); assert.deepEqual(Object.keys(value), keys(value));
  for (const [name, hash] of Object.entries(value)) assert(/^src\/(?:[A-Za-z0-9_.@ -]+\/)*[A-Za-z0-9_.@ -]+$/.test(name)
    && !name.split("/").some(part => part === "." || part === ".." || /[. ]$/.test(part)) && digest(hash));
}
export function readOfficialModelUpdateReleaseBefore(bytes, expectedHash) {
  if (expectedHash !== undefined) assert.equal(sha(bytes), expectedHash, "Independently reviewed release-before fixture changed");
  const fixture = JSON.parse(utf8(bytes)); assert.deepEqual(keys(fixture), ["files", "kind", "schemaVersion", "source", "version"]);
  assert.equal(fixture.schemaVersion, 1); assert.equal(fixture.kind, "official-model-update-1.0.14-release-before-bytes"); assert.equal(fixture.version, "1.0.14");
  assert.deepEqual(keys(fixture.source), ["byteExactInventory", "byteExactInventorySha256", "normalizedInventory", "normalizedInventorySha256", "sourceFiles"]);
  const source = fixture.source; sortedInventory(source.normalizedInventory); sortedInventory(source.byteExactInventory);
  assert.deepEqual(keys(source.normalizedInventory), keys(source.byteExactInventory));
  assert.equal(source.sourceFiles, 551); assert.equal(keys(source.normalizedInventory).length, 551);
  assert.equal(source.normalizedInventorySha256, officialModelUpdateReleaseSource.normalizedInventorySha256);
  assert.equal(source.byteExactInventorySha256, officialModelUpdateReleaseSource.byteExactInventorySha256);
  assert.equal(sha(JSON.stringify(source.normalizedInventory)), source.normalizedInventorySha256);
  assert.equal(sha(JSON.stringify(source.byteExactInventory)), source.byteExactInventorySha256);
  assert.deepEqual(keys(fixture.files), beforePaths);
  const files = Object.fromEntries(beforePaths.map(name => {
    const item = fixture.files[name]; assert.deepEqual(keys(item), ["bytes", "encoding", "sha256", "size"]); assert.equal(item.encoding, "gzip+base64");
    assert(digest(item.sha256) && Number.isSafeInteger(item.size) && item.size > 0 && item.size <= 8 * 1024 * 1024);
    assert(typeof item.bytes === "string" && item.bytes.length < 12 * 1024 * 1024);
    const raw = gunzipSync(Buffer.from(item.bytes, "base64"), { maxOutputLength: 8 * 1024 * 1024 });
    assert.equal(raw.length, item.size); assert.equal(sha(raw), item.sha256); return [name, raw];
  }));
  // These are unchanged, previously pinned 1.0.14 release bytes, not a newly
  // invented predecessor. The complete historical gate verifies them again.
  assert.equal(sha(files["package.json"]), "7b792d94c66f639e0a08b33d61b48ec4930dc54b316e0c033aa35fc9fcb25a1a");
  assert.equal(sha(files["package-lock.json"]), "3c6e4e1d14d41b2ea5a50f99ff45a3275b23bcc061210346fac8b92de0c98b7b");
  assert.equal(sha(files[previousGuard]), "ccbc19403a13868f257889e316cca1f143eff901d50788a73b6e34c7ed104899");
  return { fixture, files };
}
// A lexical JSON walker identifies only the three root version values. It
// rejects duplicate keys and escaped/reformatted target tokens, preserving all
// dependency, build, signing, hooks and whitespace bytes outside those tokens.
function versionTokens(bytes, name, expectedVersion) {
  assert(packagePaths.includes(name)); const text = utf8(bytes); JSON.parse(text);
  const targets = name === "package.json" ? [["version"]] : [["version"], ["packages", "", "version"]];
  const wanted = new Set(targets.map(parts => JSON.stringify(parts))), found = new Map(); let index = 0;
  const whitespace = () => { while (index < text.length && /\s/.test(text[index])) index++; };
  const string = () => { const start = index++; assert.equal(text[start], '"'); while (index < text.length) {
    if (text[index] === "\\") { index += 2; continue; } if (text[index++] === '"') return JSON.parse(text.slice(start, index)); } assert.fail("Unterminated JSON string"); };
  const value = parts => {
    whitespace(); const start = index, key = JSON.stringify(parts);
    if (text[index] === "{") { index++; whitespace(); const seen = new Set(); while (text[index] !== "}") {
      const property = string(); assert(!seen.has(property), "Duplicate package JSON key"); seen.add(property); whitespace(); assert.equal(text[index++], ":");
      value([...parts, property]); whitespace(); if (text[index] !== ",") break; index++; whitespace(); } assert.equal(text[index++], "}"); }
    else if (text[index] === "[") { index++; whitespace(); let item = 0; while (text[index] !== "]") { value([...parts, item++]); whitespace(); if (text[index] !== ",") break; index++; whitespace(); } assert.equal(text[index++], "]"); }
    else if (text[index] === '"') string(); else while (index < text.length && !/[\s,}\]]/.test(text[index])) index++;
    if (wanted.has(key)) found.set(key, { start, end: index, value: JSON.parse(text.slice(start, index)) });
  };
  value([]); whitespace(); assert.equal(index, text.length); assert.equal(found.size, wanted.size);
  for (const token of found.values()) { assert.equal(token.value, expectedVersion); assert.equal(text.slice(token.start, token.end), JSON.stringify(expectedVersion)); }
  return { text, tokens: [...found.values()] };
}
export function rewriteOfficialModelUpdateReleaseRootVersion(bytes, name, fromVersion, toVersion) {
  assert(["1.0.14", "1.0.15"].includes(fromVersion) && ["1.0.14", "1.0.15"].includes(toVersion) && fromVersion !== toVersion);
  const { text, tokens } = versionTokens(bytes, name, fromVersion); let projected = text;
  for (const token of tokens.sort((a, b) => b.start - a.start)) projected = projected.slice(0, token.start) + JSON.stringify(toVersion) + projected.slice(token.end);
  return Buffer.from(projected);
}
export function readOfficialModelUpdateReleaseLockPatch(bytes) {
  const patch = JSON.parse(utf8(bytes));
  assert.deepEqual(keys(patch), ["addedNodes", "advisory", "beforeLockSha256", "changedNodes", "kind", "lockNodeCount", "officialMetadata", "patchedVersion14LockSha256", "removedNodes", "schemaVersion", "version"]);
  assert.equal(patch.schemaVersion, 1); assert.equal(patch.kind, "official-model-update-release-parse5-security-patch-20261224"); assert.equal(patch.version, "1.0.15");
  assert.equal(patch.advisory, officialModelUpdateReleaseSecurityPolicy.advisory); assert.equal(patch.beforeLockSha256, "3c6e4e1d14d41b2ea5a50f99ff45a3275b23bcc061210346fac8b92de0c98b7b");
  assert.equal(patch.patchedVersion14LockSha256, officialModelUpdateReleaseSecurityPolicy.patchedVersion14LockSha256);
  assert.equal(patch.lockNodeCount, 809); assert.deepEqual(patch.addedNodes, []); assert.deepEqual(patch.removedNodes, []);
  assert.deepEqual(patch.changedNodes.map(item => item.path), officialModelUpdateReleaseSecurityPolicy.changedLockNodes);
  const expected = { "node_modules/entities": ["8.0.0", "9.0.0"], "node_modules/parse5": ["8.0.1", "8.1.1"] };
  for (const item of patch.changedNodes) {
    assert.deepEqual(keys(item), ["after", "afterRaw", "before", "beforeRaw", "path"]);
    for (const [index, side] of ["before", "after"].entries()) {
      const raw = item[`${side}Raw`]; assert.deepEqual(keys(raw), ["entryBlock", "sha256"]); assert(digest(raw.sha256)); assert.equal(sha(raw.entryBlock), raw.sha256);
      assert(raw.entryBlock.startsWith(`    ${JSON.stringify(item.path)}: {\n`) && raw.entryBlock.endsWith("    },\n"));
      assert.deepEqual(JSON.parse(`{${raw.entryBlock.trim().slice(0, -1)}}`), { [item.path]: item[side] });
      assert.equal(item[side].version, expected[item.path][index]); assert.equal(item[side].dev, true);
    }
  }
  assert.deepEqual(patch.changedNodes[1].before.dependencies, { entities: "^8.0.0" }); assert.deepEqual(patch.changedNodes[1].after.dependencies, { entities: "^9.0.0" });
  assert.deepEqual(patch.officialMetadata.map(item => item.name), ["parse5", "entities"]);
  for (const metadata of patch.officialMetadata) {
    const node = patch.changedNodes.find(item => item.path === `node_modules/${metadata.name}`).after;
    assert.deepEqual(keys(metadata), ["dependencies", "engines", "integrity", "license", "name", "resolved", "version"]);
    for (const field of ["version", "resolved", "integrity", "license"]) assert.equal(metadata[field], node[field]);
    assert.deepEqual(metadata.dependencies, node.dependencies ?? {}); assert.deepEqual(metadata.engines, node.engines ?? null);
    assert.equal(metadata.resolved, `https://registry.npmjs.org/${metadata.name}/-/${metadata.name}-${metadata.version}.tgz`);
  }
  return patch;
}
export function projectOfficialModelUpdateReleasePackages(current, before, patchBytes) {
  assert.deepEqual(keys(current), packagePaths); assert.deepEqual(keys(before), packagePaths);
  const patch = readOfficialModelUpdateReleaseLockPatch(patchBytes);
  return Object.fromEntries(packagePaths.map(name => {
    let projected = rewriteOfficialModelUpdateReleaseRootVersion(current[name], name, "1.0.15", "1.0.14");
    if (name === "package-lock.json") {
      assert.equal(sha(projected), patch.patchedVersion14LockSha256, "Only the separately reviewed two-node security patch may accompany root version changes");
      const original = JSON.parse(utf8(before[name])), patched = JSON.parse(utf8(projected));
      assert.deepEqual(keys(original.packages), keys(patched.packages)); assert.equal(keys(patched.packages).length, patch.lockNodeCount);
      for (const item of patch.changedNodes) { assert.deepEqual(original.packages[item.path], item.before); assert.deepEqual(patched.packages[item.path], item.after); }
      const production = productionDependencyClosure(JSON.parse(utf8(current["package.json"])), patched);
      for (const item of patch.changedNodes) assert(!production.has(item.path), "The dev-only security patch must not alter a production-reachable package");
      let text = utf8(projected);
      for (const item of patch.changedNodes) { assert.equal(text.split(item.afterRaw.entryBlock).length - 1, 1, "Exact complete security-patch node bytes required"); text = text.replace(item.afterRaw.entryBlock, item.beforeRaw.entryBlock); }
      projected = Buffer.from(text);
    }
    assert(projected.equals(Buffer.from(before[name])), "Only the three root-version tokens and two exact security-patch nodes may change"); return [name, projected];
  }));
}
export function projectOfficialModelUpdateReleaseRoute(bytes, inverse, before) {
  let text = utf8(bytes);
  for (const change of inverse) { assert.deepEqual(keys(change), ["count", "current", "previous"]);
    assert(typeof change.current === "string" && change.current && typeof change.previous === "string" && change.previous);
    assert(Number.isSafeInteger(change.count) && change.count > 0 && change.count < 100);
    assert.equal(text.split(change.current).length - 1, change.count, "Exact reviewed route replacement count required"); text = text.split(change.current).join(change.previous); }
  const projected = Buffer.from(text); assert(projected.equals(Buffer.from(before)), "Route changes exceed the exact reviewed inverse"); return projected;
}
export function projectOfficialModelUpdateReleaseAttributes(current, before) {
  const expected = utf8(before).replaceAll("\r\n", "\n") + officialModelUpdateReleaseAttributeRules.join("\n") + "\n";
  assert.equal(utf8(current).replaceAll("\r\n", "\n"), expected, "Only the two appended -text rules and predecessor CRLF normalization are authorized"); return Buffer.from(before);
}
function reviewShape(review) {
  assert.deepEqual(keys(review), ["authorization", "beforeFixture", "current", "kind", "lockPatch", "routing", "schemaVersion", "securityPolicy", "source", "sourceOnlyProof", "version"]);
  assert.equal(review.schemaVersion, 1); assert.equal(review.kind, "reviewed-official-model-protocol-update-release-20261224"); assert.equal(review.version, officialModelUpdateReleaseVersion);
  assert.deepEqual(review.authorization, officialModelUpdateReleasePermissions); assert.deepEqual(review.source, officialModelUpdateReleaseSource); assert.deepEqual(review.sourceOnlyProof, sourceProof);
  assert.deepEqual(keys(review.beforeFixture), ["path", "sha256"]); assert.equal(review.beforeFixture.path, officialModelUpdateReleaseBeforePath); assert(digest(review.beforeFixture.sha256));
  assert.deepEqual(keys(review.lockPatch), ["path", "sha256"]); assert.equal(review.lockPatch.path, officialModelUpdateReleaseLockPatchPath); assert(digest(review.lockPatch.sha256));
  assert.deepEqual(review.securityPolicy, officialModelUpdateReleaseSecurityPolicy);
  assert.deepEqual(review.routing, { inverses: officialModelUpdateReleaseRouteInverses, appendedAttributes: officialModelUpdateReleaseAttributeRules });
  assert.deepEqual(keys(review.current), ["adapterRevision", "electronVersion", "files", "guard", "nativeVerification"]);
  assert.equal(review.current.adapterRevision, 6); assert.equal(review.current.electronVersion, "43.9.2"); assert.deepEqual(keys(review.current.files), officialModelUpdateReleaseCurrentPaths);
  assert.deepEqual(keys(review.current.guard), ["path", "sha256"]); assert.equal(review.current.guard.path, currentGuard); assert(digest(review.current.guard.sha256));
  assert.deepEqual(keys(review.current.nativeVerification), officialModelUpdateReleaseNativePaths);
  for (const hash of [...Object.values(review.current.files), ...Object.values(review.current.nativeVerification)]) assert(digest(hash));
}
const packageMapPath = "predecessorSnapshot.releaseSnapshot.historicalSnapshot.historicalSnapshot";
const deepReleasePath = `${packageMapPath}.compatibilitySnapshot.releaseSnapshot`;
const projectedMapPaths = Object.freeze({
  [`${packageMapPath}.packageBytes`]: packagePaths, [`${deepReleasePath}.packageBytes`]: packagePaths,
  [`${packageMapPath}.routingBytes`]: hooks, [`${deepReleasePath}.routingBytes`]: hooks, [`${deepReleasePath}.repairSnapshot.evidenceBytes`]: hooks,
  [`${packageMapPath}.workflowBytes`]: workflows,
});
const attributesPath = "predecessorSnapshot.releaseSnapshot.historicalSnapshot.attributesBytes";
function projectActualSnapshot(actual, currentFiles, beforeFiles) {
  const visited = [];
  const visit = (value, location = "") => {
    if (location === attributesPath) { assert(Buffer.from(value).equals(Buffer.from(currentFiles[".gitattributes"]))); visited.push(location); return beforeFiles[".gitattributes"]; }
    if (Object.hasOwn(projectedMapPaths, location)) {
      const paths = projectedMapPaths[location]; assert(record(value)); const result = { ...value };
      for (const name of paths) { assert(value[name] instanceof Uint8Array && Buffer.from(value[name]).equals(Buffer.from(currentFiles[name])), "Repeated actual package/route evidence differs before projection"); result[name] = beforeFiles[name]; }
      visited.push(location); return result;
    }
    if (value instanceof Uint8Array || !record(value)) return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, visit(item, location ? `${location}.${key}` : key)]));
  };
  const result = visit(actual); assert.deepEqual(visited.sort(), [...keys(projectedMapPaths), attributesPath].sort()); return result;
}
function checkSnapshot(snapshot, review, expectedBeforeHash) {
  reviewShape(review); assert.deepEqual(keys(snapshot), ["beforeBytes", "currentBytes", "guardBytes", "lockPatchBytes", "manifestBytes", "nativeBytes", "sourceSnapshot", "sourceVerifierBytes"]);
  assert.equal(sha(snapshot.beforeBytes), review.beforeFixture.sha256); const before = readOfficialModelUpdateReleaseBefore(snapshot.beforeBytes, expectedBeforeHash);
  assert.equal(sha(snapshot.lockPatchBytes), review.lockPatch.sha256, "Independently reviewed security-patch bytes changed");
  assert.equal(sha(snapshot.sourceVerifierBytes), sourceProof.verifier.sha256, "The immutable source-only verifier must not change");
  assert.equal(sha(snapshot.sourceSnapshot.manifestBytes), sourceProof.manifest.sha256); assert.equal(sha(snapshot.sourceSnapshot.beforeBytes), sourceProof.beforeFixture.sha256);
  assert.deepEqual(keys(snapshot.currentBytes), officialModelUpdateReleaseCurrentPaths); assert.deepEqual(keys(snapshot.nativeBytes), officialModelUpdateReleaseNativePaths);
  for (const [name, hash] of Object.entries(review.current.files)) assert.equal(currentFileDigest(name, snapshot.currentBytes[name]), hash, `Unreviewed current release file: ${name}`);
  for (const [name, hash] of Object.entries(review.current.nativeVerification)) assert.equal(sha(snapshot.nativeBytes[name]), hash, `Unreviewed native verification bytes: ${name}`);
  assert.equal(sha(snapshot.guardBytes), review.current.guard.sha256); projectOfficialModelUpdateReleaseRoute(snapshot.guardBytes, officialModelUpdateReleaseGuardInverse, before.files[previousGuard]);
  projectOfficialModelUpdateReleasePackages(Object.fromEntries(packagePaths.map(name => [name, snapshot.currentBytes[name]])), Object.fromEntries(packagePaths.map(name => [name, before.files[name]])), snapshot.lockPatchBytes);
  for (const name of [...hooks, ...workflows]) projectOfficialModelUpdateReleaseRoute(snapshot.currentBytes[name], officialModelUpdateReleaseRouteInverses[name], before.files[name]);
  projectOfficialModelUpdateReleaseAttributes(snapshot.currentBytes[".gitattributes"], before.files[".gitattributes"]);
  const sources = sourceBytes(snapshot.sourceSnapshot), normalized = modelPatchSourceInventory(sources);
  const raw = Object.fromEntries(Object.keys(sources).sort().map(name => [name, sha(sources[name])]));
  assert.deepEqual(normalized, before.fixture.source.normalizedInventory, "All 551 normalized source bytes remain frozen");
  // The before raw inventory is immutable evidence, not a platform-specific
  // checkout requirement. modelPatchSourceInventory applies only the already
  // reviewed, extension-aware CRLF→LF rule; all other source bytes remain exact.
  const rawSourceInventoryMatchesCapture = sha(JSON.stringify(raw)) === officialModelUpdateReleaseSource.byteExactInventorySha256;
  const historicalSourceSnapshot = projectActualSnapshot(snapshot.sourceSnapshot, snapshot.currentBytes, before.files);
  const source = projectReviewedOfficialModelUpdateSourceSnapshot(historicalSourceSnapshot);
  assert.equal(source.report.currentSourceFiles, 551); assert.equal(source.report.currentSourceInventorySha256, officialModelUpdateReleaseSource.normalizedInventorySha256);
  assert.equal(source.report.diagnosticSourceFiles, 545); assert.equal(source.report.predecessorDiagnosticRepairVerified, true);
  assert.equal(source.report.publicationAuthorized, false); assert.equal(source.report.localReplacementAuthorized, false);
  return { historicalSourceSnapshot, report: { version: officialModelUpdateReleaseVersion, fromVersion: "1.0.14", currentSourceFiles: 551,
    currentSourceInventorySha256: officialModelUpdateReleaseSource.normalizedInventorySha256, currentRawSourceInventorySha256: sha(JSON.stringify(raw)),
    capturedRawSourceInventorySha256: officialModelUpdateReleaseSource.byteExactInventorySha256,
    adapterRevision: 6, electronVersion: "43.9.2", completeSourceInventoryVerified: true, rawSourceInventoryMatchesCapture,
    onlyPreviouslyReviewedSourceEolNormalization: true, diagnosticPredecessorVerified: true, diagnosticSourceFiles: 545,
    historicalReleaseChainVerified: true, sourceOnlyPublicationPermissionInherited: false, historicalPublicationPermissionInherited: false,
    onlyThreeRootVersionTokensAndExactTwoNodeSecurityPatchChanged: true, dependencySecurityPatchVerified: true,
    currentResidualAuditPolicyIndependentlyReviewed: true, exactCurrentPackageBytesVerified: true,
    currentPackageHashes: Object.fromEntries(packagePaths.map(name => [name, review.current.files[name]])),
    dependencyBytesOutsideExactSecurityPatchUnchanged: true, fullActualLiveAuditRequired: true, advisoryWaived: false,
    signingAndSecurityPolicyUnchanged: true, nativePackageVerificationRequired: true, localReplacementAuthorized: false,
    credentialsOrProfileAccessAuthorized: false, generationOrUploadAuthorized: false, sourceRepairApproved: true } };
}
/** Pure consistency/proposal validation never lends the prior source-only or
 * local candidate's build, install or publication capabilities. */
export function inspectOfficialModelUpdateReleaseSnapshot(snapshot) {
  const result = checkSnapshot(snapshot, JSON.parse(utf8(snapshot.manifestBytes)));
  return { ...result, report: { ...result.report, proposalOnly: true, formalReleaseApproved: false, publicationAuthorized: false, versionChangeAuthorized: false } };
}
function pinned() { assert(digest(reviewedOfficialModelUpdateReleaseManifestSha256) && digest(reviewedOfficialModelUpdateReleaseBeforeSha256), "Independent 1.0.15 release review is not pinned; a proposal is not approval"); }
function approved(snapshot) {
  pinned(); assert.equal(sha(snapshot.manifestBytes), reviewedOfficialModelUpdateReleaseManifestSha256, "Independently reviewed 1.0.15 manifest changed");
  const result = checkSnapshot(snapshot, JSON.parse(utf8(snapshot.manifestBytes)), reviewedOfficialModelUpdateReleaseBeforeSha256);
  return { ...result, report: { ...result.report, proposalOnly: false, formalReleaseApproved: true, publicationAuthorized: true, versionChangeAuthorized: true } };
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
  const read = name => ordinaryBytes(root, name);
  return { manifestBytes: manifestBytes ?? read(officialModelUpdateReleaseReviewPath), beforeBytes: read(officialModelUpdateReleaseBeforePath), guardBytes: read(currentGuard),
    lockPatchBytes: read(officialModelUpdateReleaseLockPatchPath), sourceVerifierBytes: read(sourceProof.verifier.path), sourceSnapshot: readOfficialModelUpdateSourceSnapshot(root),
    currentBytes: Object.fromEntries(officialModelUpdateReleaseCurrentPaths.map(name => [name, read(name)])),
    nativeBytes: Object.fromEntries(officialModelUpdateReleaseNativePaths.map(name => [name, read(name)])) };
}
export function proposeOfficialModelUpdateRelease(root = repository) {
  const snapshot = readOfficialModelUpdateReleaseSnapshot(root, Buffer.from("{}\n"));
  const review = { schemaVersion: 1, kind: "reviewed-official-model-protocol-update-release-20261224", version: officialModelUpdateReleaseVersion,
    authorization: officialModelUpdateReleasePermissions, source: officialModelUpdateReleaseSource, sourceOnlyProof: sourceProof,
    beforeFixture: { path: officialModelUpdateReleaseBeforePath, sha256: sha(snapshot.beforeBytes) },
    lockPatch: { path: officialModelUpdateReleaseLockPatchPath, sha256: sha(snapshot.lockPatchBytes) }, securityPolicy: officialModelUpdateReleaseSecurityPolicy,
    routing: { inverses: officialModelUpdateReleaseRouteInverses, appendedAttributes: officialModelUpdateReleaseAttributeRules },
    current: { adapterRevision: 6, electronVersion: "43.9.2", files: Object.fromEntries(officialModelUpdateReleaseCurrentPaths.map(name => [name, currentFileDigest(name, snapshot.currentBytes[name])])),
      guard: { path: currentGuard, sha256: sha(snapshot.guardBytes) }, nativeVerification: Object.fromEntries(officialModelUpdateReleaseNativePaths.map(name => [name, sha(snapshot.nativeBytes[name])])) } };
  const manifestBytes = Buffer.from(JSON.stringify(review, null, 2) + "\n"); inspectOfficialModelUpdateReleaseSnapshot({ ...snapshot, manifestBytes });
  return { review, manifestSha256: sha(manifestBytes), beforeFixtureSha256: sha(snapshot.beforeBytes), proposalOnly: true, publicationAuthorized: false, localReplacementAuthorized: false };
}
export function auditCurrentReleasePackageTransition(root = repository) { return verifyOfficialModelUpdateReleaseSnapshot(readOfficialModelUpdateReleaseSnapshot(root)); }
export function verifyCurrentReviewedReleasePackageManifest(bytes) {
  pinned(); const reviewBytes = ordinaryBytes(repository, officialModelUpdateReleaseReviewPath); assert.equal(sha(reviewBytes), reviewedOfficialModelUpdateReleaseManifestSha256);
  const review = JSON.parse(utf8(reviewBytes)); reviewShape(review); assert.equal(sha(bytes), review.current.files["package.json"]);
  const before = readOfficialModelUpdateReleaseBefore(ordinaryBytes(repository, officialModelUpdateReleaseBeforePath), reviewedOfficialModelUpdateReleaseBeforeSha256);
  const previousBytes = rewriteOfficialModelUpdateReleaseRootVersion(bytes, "package.json", "1.0.15", "1.0.14"); assert(previousBytes.equals(before.files["package.json"]));
  const previous = verifyPreviousPackage(previousBytes); return { ...previous, version: officialModelUpdateReleaseVersion,
    package: JSON.parse(utf8(bytes)), packageSha256: sha(bytes), publicationAuthorized: true, localReplacementAuthorized: false };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { assert.equal(process.argv.length, 3); assert(["--verify", "--propose"].includes(process.argv[2]));
    console.log(JSON.stringify(process.argv[2] === "--propose" ? proposeOfficialModelUpdateRelease() : auditCurrentReleasePackageTransition(), null, 2)); }
  catch (error) { console.error(error.stack); process.exitCode = 1; }
}
