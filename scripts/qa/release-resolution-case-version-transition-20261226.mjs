import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { gzipSync, gunzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { modelPatchSourceInventory, normalizeModelPatchSourceBytes } from "./model-patch-business-transition.mjs";
import * as predecessor from "./release-model-switch-version-transition-20261225.mjs";

export const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const resolutionCaseReleaseReviewPath = "scripts/qa/release-resolution-case-version-transition-20261226.json";
export const resolutionCaseReleaseBeforePath = "tests/fixtures/official-generation-resolution-case-release-before-20261226.json";
// Independently reviewed proposal and fixed-Git before bytes. Any subsequent
// change fails closed; --propose itself never grants release permission.
export const reviewedResolutionCaseReleaseManifestSha256 = "d5655ee4d716f97fdbc307a1eb106b2e803dc35a050f34d09c8c977ec3e01f5d";
export const reviewedResolutionCaseReleaseBeforeSha256 = "51a56c2da11baf92417b33d7205178a1ec9646454e2dd116de7c6de3754deec7";
export const expectedCurrentSourceFiles = 556;
export const resolutionCaseReleasePredecessor = Object.freeze({
  commit: "9a4a8eead1b99e796f0eae79217d5a97a3542628", version: "1.0.16", sourceFiles: 554,
  sourceInventorySha256: "92d18eca8a1bfa78f2ac507776868fec637de9fec5cd71f1aa9b6b483ecb5dea",
  gate: { path: "scripts/qa/release-model-switch-version-transition-20261225.mjs", sha256: "c7b200799c3e5ad2397ab693b9938d36e86ec09c5e09fee4d5d0625941763aee" },
  manifest: { path: "scripts/qa/release-model-switch-version-transition-20261225.json", sha256: "1d6d89f5e8711f60d8a901a5df19753cdceb43734723bed2a438381043bc0352" },
  guard: { path: "scripts/qa/release-model-switch-security-guard-20261225.mjs", sha256: "047b0820f664d2e325f147a27f587acb380d6cf436f60091de30692741a31298" },
});
export const resolutionCaseChangedSourcePaths = Object.freeze([
  "src/cli/director-run.ts", "src/core/job-diagnostics.ts", "src/core/official-accepted-recovery.ts",
  "src/main/ai/chat-generation-results.ts", "src/main/official-mcp/create-receipt.ts", "src/main/official-mcp/service.ts",
  "src/main/official-mcp/verified-generation-options.ts", "src/renderer/AiChatGeneration.tsx",
  "src/shared/ai-contracts.ts", "src/shared/job-diagnostics.ts",
].sort());
export const resolutionCaseAddedSourcePaths = Object.freeze([
  "src/shared/official-resolution.ts", "src/shared/official-resolution-reverification.ts",
].sort());
export const resolutionCaseReleaseCurrentPaths = predecessor.modelSwitchReleaseCurrentPaths;
export const resolutionCaseReleaseGuardPath = "scripts/qa/release-resolution-case-security-guard-20261226.mjs";
export const resolutionCaseReleaseNativePaths = Object.freeze([
  "scripts/fixtures/resolution-case-release-native-20261226.cjs", "scripts/verify-resolution-case-release-20261226.mjs",
].sort());
export const resolutionCaseReleasePermissions = Object.freeze({
  sourceRepairApproved: true, resolutionReceiptRepairAuthorized: true, publicationAuthorized: true, versionChangeAuthorized: true,
  localReplacementAuthorized: false, dependencyOrBuildPolicyChangesAuthorized: false, signingPolicyChangesAuthorized: false,
  credentialsOrProfileAccessAuthorized: false, generationOrUploadAuthorized: false, priorPermissionGrantsInherited: false,
  windowsReleaseAuthorized: true, macReleaseAuthorized: false,
});
export const resolutionCaseReleaseSecurityPolicy = Object.freeze({
  dependencyGraphAndLockNodesUnchanged: true, buildConfigurationAndSigningUnchanged: true,
  guardOnlyProofImportChanged: true, inheritedRuntimePackageBanUnchanged: true,
  highCriticalAndProductionReachabilityChecksUnchanged: true, nativePackageVerificationRequired: true,
});
const oldGate = "release-model-switch-version-transition-20261225.mjs", newGate = "release-resolution-case-version-transition-20261226.mjs";
const oldGuard = "release-model-switch-security-guard-20261225.mjs", newGuard = "release-resolution-case-security-guard-20261226.mjs";
export const resolutionCaseReleaseRouteInverses = Object.freeze({
  ".github/workflows/ci.yml": [
    { current: newGuard, previous: oldGuard, count: 1 }, { current: newGate, previous: oldGate, count: 1 },
    { current: "Verify the current resolution-receipt update and immutable historical release chain", previous: "Verify the current model-switch update and immutable historical release chain", count: 1 },
  ],
  ".github/workflows/release.yml": [
    { current: newGuard, previous: oldGuard, count: 1 }, { current: newGate, previous: oldGate, count: 1 },
    { current: "Verify the separately authorized 1.0.17 resolution-receipt update and preserved historical proof chain", previous: "Verify the separately authorized 1.0.16 model-switch update and preserved historical proof chain", count: 1 },
    { current: "verify-resolution-case-release-20261226.mjs", previous: "verify-model-switch-release-20261225.mjs", count: 1 },
  ],
  "scripts/packaging/after-pack.cjs": [{ current: newGuard, previous: oldGuard, count: 1 }],
  "scripts/packaging/before-pack.cjs": [{ current: newGuard, previous: oldGuard, count: 1 }],
});
const sha = value => createHash("sha256").update(value).digest("hex");
const keys = value => Object.keys(value).sort();
const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const digest = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const utf8 = bytes => { assert(bytes instanceof Uint8Array); const buffer = Buffer.from(bytes), text = buffer.toString("utf8"); assert(Buffer.from(text).equals(buffer), "Exact UTF-8 bytes required"); return text; };
const sourceName = name => typeof name === "string" && /^src\/(?:[A-Za-z0-9_.@ -]+\/)*[A-Za-z0-9_.@ -]+$/.test(name)
  && !name.split("/").some(part => part === "." || part === "..");
const currentDigest = (name, bytes) => sha(name === ".gitattributes" ? Buffer.from(utf8(bytes).replaceAll("\r\n", "\n")) : bytes);
const frozenBeforePaths = [...resolutionCaseReleaseCurrentPaths, resolutionCaseReleasePredecessor.gate.path,
  resolutionCaseReleasePredecessor.manifest.path, resolutionCaseReleasePredecessor.guard.path, ...resolutionCaseChangedSourcePaths].sort();
const sourcePath = ["predecessorSnapshot", "sourceSnapshot", "predecessorSnapshot", "releaseSnapshot", "historicalSnapshot", "historicalSnapshot", "compatibilitySnapshot", "releaseSnapshot", "repairSnapshot", "sourceBytes"];
const sourceBytes = snapshot => sourcePath.reduce((value, name) => value[name], snapshot);
const packageMap = "predecessorSnapshot.sourceSnapshot.predecessorSnapshot.releaseSnapshot.historicalSnapshot.historicalSnapshot";
const deepRelease = `${packageMap}.compatibilitySnapshot.releaseSnapshot`;
export const resolutionCaseReleaseProjectionMaps = Object.freeze({
  "predecessorSnapshot.currentBytes": [...resolutionCaseReleaseCurrentPaths],
  [`${packageMap}.packageBytes`]: ["package-lock.json", "package.json"],
  [`${deepRelease}.packageBytes`]: ["package-lock.json", "package.json"],
  [`${packageMap}.routingBytes`]: ["scripts/packaging/after-pack.cjs", "scripts/packaging/before-pack.cjs"],
  [`${deepRelease}.routingBytes`]: ["scripts/packaging/after-pack.cjs", "scripts/packaging/before-pack.cjs"],
  [`${deepRelease}.repairSnapshot.evidenceBytes`]: ["scripts/packaging/after-pack.cjs", "scripts/packaging/before-pack.cjs"],
  [`${packageMap}.workflowBytes`]: [".github/workflows/ci.yml", ".github/workflows/release.yml"],
});
const attributesPath = "predecessorSnapshot.sourceSnapshot.predecessorSnapshot.releaseSnapshot.historicalSnapshot.attributesBytes";
function ordinary(file, directory = false) {
  const info = fs.lstatSync(file); assert(!info.isSymbolicLink() && (directory ? info.isDirectory() : info.isFile()), "Ordinary proof input required");
  assert.equal(fs.realpathSync(file), path.resolve(file), "Proof input resolves elsewhere"); return info;
}
function read(root, name) {
  assert(typeof name === "string" && !path.isAbsolute(name) && !name.split(/[\\/]/).some(part => !part || part === "." || part === ".."));
  const file = path.resolve(root, name), resolved = path.resolve(root); assert(file.startsWith(resolved + path.sep));
  let cursor = path.parse(file).root;
  for (const part of path.relative(cursor, file).split(path.sep)) { cursor = path.join(cursor, part); ordinary(cursor, cursor !== file); }
  return fs.readFileSync(file);
}
function currentSources(root) {
  const result = {}, walk = directory => {
    ordinary(directory, true);
    for (const name of fs.readdirSync(directory).sort()) {
      const file = path.join(directory, name), info = fs.lstatSync(file);
      if (info.isDirectory()) walk(file);
      else { ordinary(file); const relative = path.relative(root, file).split(path.sep).join("/"); assert(sourceName(relative)); result[relative] = fs.readFileSync(file); }
    }
  };
  walk(path.join(root, "src")); return Object.fromEntries(keys(result).map(name => [name, result[name]]));
}
function inventory(value) {
  assert(record(value)); assert.deepEqual(Object.keys(value), keys(value));
  for (const [name, hash] of Object.entries(value)) assert(sourceName(name) && digest(hash), "Bounded exact source inventory required");
}
export function readResolutionCaseReleaseBefore(bytes, expectedHash) {
  if (expectedHash !== undefined) assert.equal(sha(bytes), expectedHash, "Independently reviewed 1.0.16 before fixture changed");
  const fixture = JSON.parse(utf8(bytes));
  assert.deepEqual(keys(fixture), ["baseline", "files", "kind", "provenance", "schemaVersion", "sourceInventory", "sourceRawInventory"]);
  assert.equal(fixture.schemaVersion, 1); assert.equal(fixture.kind, "fixed-git-resolution-case-release-before-20261226");
  assert.deepEqual(fixture.baseline, resolutionCaseReleasePredecessor);
  assert.equal(fixture.provenance, `git ls-tree and git cat-file --batch at ${resolutionCaseReleasePredecessor.commit}; never current HEAD/main or a recaptured working tree`);
  inventory(fixture.sourceInventory); inventory(fixture.sourceRawInventory);
  assert.equal(keys(fixture.sourceInventory).length, 554); assert.deepEqual(keys(fixture.sourceInventory), keys(fixture.sourceRawInventory));
  assert.equal(sha(JSON.stringify(fixture.sourceInventory)), resolutionCaseReleasePredecessor.sourceInventorySha256);
  assert.deepEqual(keys(fixture.files), frozenBeforePaths);
  const files = Object.fromEntries(frozenBeforePaths.map(name => {
    const item = fixture.files[name]; assert.deepEqual(keys(item), ["bytes", "encoding", "sha256", "size"]);
    assert.equal(item.encoding, "gzip+base64"); assert(digest(item.sha256));
    assert(Number.isSafeInteger(item.size) && item.size > 0 && item.size <= 8 * 1024 * 1024);
    assert(typeof item.bytes === "string" && item.bytes.length < 12 * 1024 * 1024);
    const packed = Buffer.from(item.bytes, "base64"); assert.equal(packed.toString("base64"), item.bytes);
    const raw = gunzipSync(packed, { maxOutputLength: 8 * 1024 * 1024 }); assert.equal(raw.length, item.size); assert.equal(sha(raw), item.sha256);
    if (sourceName(name)) { assert.equal(item.sha256, fixture.sourceRawInventory[name]); assert.equal(sha(normalizeModelPatchSourceBytes(name, raw)), fixture.sourceInventory[name]); }
    return [name, raw];
  }));
  for (const { path: name, sha256 } of [resolutionCaseReleasePredecessor.gate, resolutionCaseReleasePredecessor.manifest, resolutionCaseReleasePredecessor.guard]) assert.equal(sha(files[name]), sha256);
  return { fixture, files };
}
/** This one-time capture reads only fixed Git objects and the source tree. It
 * emits a proposal object and never writes a fixture, changes Git or releases. */
export function captureResolutionCaseReleaseBefore(root = repository) {
  const baseline = resolutionCaseReleasePredecessor, args = ["ls-tree", "-r", "-z", baseline.commit, "--", "src", ...frozenBeforePaths.filter(name => !sourceName(name))];
  const entries = execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 4 * 1024 * 1024 }).split("\0").filter(Boolean).map(line => {
    const match = line.match(/^(100644|100755) blob ([a-f0-9]{40})\t(.+)$/); assert(match, "Fixed Git tree contains a link or non-file");
    const [, , id, name] = match; assert(sourceName(name) || frozenBeforePaths.includes(name)); return { id, name };
  }).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  assert.equal(new Set(entries.map(item => item.name)).size, entries.length);
  const batch = execFileSync("git", ["cat-file", "--batch"], { cwd: root, input: entries.map(item => item.id + "\n").join(""), maxBuffer: 256 * 1024 * 1024 });
  let offset = 0; const blobs = {};
  for (const entry of entries) {
    const end = batch.indexOf(10, offset); assert(end >= offset); const header = batch.subarray(offset, end).toString("ascii").split(" ");
    assert.equal(header[0], entry.id); assert.equal(header[1], "blob"); const size = Number(header[2]); assert(Number.isSafeInteger(size) && size > 0 && size < 64 * 1024 * 1024);
    offset = end + 1; blobs[entry.name] = Buffer.from(batch.subarray(offset, offset + size)); assert.equal(blobs[entry.name].length, size);
    offset += size; assert.equal(batch[offset++], 10);
  }
  assert.equal(offset, batch.length);
  const beforeSources = Object.fromEntries(keys(blobs).filter(sourceName).map(name => [name, blobs[name]])), beforeInventory = modelPatchSourceInventory(beforeSources);
  assert.equal(keys(beforeInventory).length, 554); assert.equal(sha(JSON.stringify(beforeInventory)), baseline.sourceInventorySha256);
  const after = modelPatchSourceInventory(currentSources(path.resolve(root)));
  assert.deepEqual(keys(beforeInventory).filter(name => !Object.hasOwn(after, name)), [], "Source deletion is not authorized");
  assert.deepEqual(keys(beforeInventory).filter(name => beforeInventory[name] !== after[name]), resolutionCaseChangedSourcePaths);
  assert.deepEqual(keys(after).filter(name => !Object.hasOwn(beforeInventory, name)), resolutionCaseAddedSourcePaths);
  const files = Object.fromEntries(frozenBeforePaths.map(name => {
    const raw = blobs[name]; assert(raw instanceof Uint8Array); return [name, { encoding: "gzip+base64", sha256: sha(raw), size: raw.length, bytes: gzipSync(raw, { level: 9 }).toString("base64") }];
  }));
  const fixture = { schemaVersion: 1, kind: "fixed-git-resolution-case-release-before-20261226", baseline,
    provenance: `git ls-tree and git cat-file --batch at ${baseline.commit}; never current HEAD/main or a recaptured working tree`,
    sourceInventory: beforeInventory, sourceRawInventory: Object.fromEntries(keys(beforeSources).map(name => [name, sha(beforeSources[name])])), files };
  readResolutionCaseReleaseBefore(Buffer.from(JSON.stringify(fixture))); return fixture;
}
export function projectResolutionCaseReleaseRoute(bytes, inverses, before) {
  let text = utf8(bytes);
  for (const { current, previous, count } of inverses) { assert.equal(text.split(current).length - 1, count, "Exactly enumerated route literals required"); text = text.split(current).join(previous); }
  const projected = Buffer.from(text); assert(projected.equals(Buffer.from(before)), "Unreviewed route/configuration change outside the exact inverse"); return projected;
}
/** Exact successor of the predecessor's lexical version walker, scoped only
 * to 1.0.16/1.0.17. No JSON reserialization or dependency rewrite is allowed. */
export function rewriteResolutionCaseReleaseRootVersion(bytes, name, fromVersion, toVersion) {
  assert(["package.json", "package-lock.json"].includes(name));
  assert(["1.0.16", "1.0.17"].includes(fromVersion) && ["1.0.16", "1.0.17"].includes(toVersion) && fromVersion !== toVersion);
  const text = utf8(bytes); JSON.parse(text);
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
  let projected = text;
  for (const token of [...found.values()].sort((a, b) => b.start - a.start)) {
    assert.equal(token.value, fromVersion); assert.equal(text.slice(token.start, token.end), JSON.stringify(fromVersion));
    projected = projected.slice(0, token.start) + JSON.stringify(toVersion) + projected.slice(token.end);
  }
  return Buffer.from(projected);
}
function reviewShape(review) {
  assert.deepEqual(keys(review), ["added", "after", "authorization", "before", "beforeFixture", "changes", "current", "kind", "removed", "routing", "schemaVersion", "securityPolicy", "version"]);
  assert.equal(review.schemaVersion, 1); assert.equal(review.kind, "reviewed-resolution-case-release-20261226"); assert.equal(review.version, "1.0.17");
  assert.deepEqual(review.before, resolutionCaseReleasePredecessor); assert.deepEqual(review.authorization, resolutionCaseReleasePermissions);
  assert.deepEqual(review.securityPolicy, resolutionCaseReleaseSecurityPolicy); assert.deepEqual(review.routing, resolutionCaseReleaseRouteInverses);
  assert.deepEqual(keys(review.beforeFixture), ["path", "sha256"]); assert.equal(review.beforeFixture.path, resolutionCaseReleaseBeforePath); assert(digest(review.beforeFixture.sha256));
  assert.deepEqual(keys(review.after), ["sourceFiles", "sourceInventorySha256"]); assert.equal(review.after.sourceFiles, expectedCurrentSourceFiles); assert(digest(review.after.sourceInventorySha256));
  assert.deepEqual(keys(review.changes), resolutionCaseChangedSourcePaths); assert.deepEqual(keys(review.added), resolutionCaseAddedSourcePaths); assert.deepEqual(review.removed, []);
  for (const item of Object.values(review.changes)) { assert.deepEqual(keys(item), ["afterSha256", "beforeSha256"]); assert(digest(item.beforeSha256) && digest(item.afterSha256)); assert.notEqual(item.beforeSha256, item.afterSha256); }
  for (const item of Object.values(review.added)) { assert.deepEqual(keys(item), ["sha256"]); assert(digest(item.sha256)); }
  assert.deepEqual(keys(review.current), ["adapterRevision", "electronVersion", "files", "guard", "nativeVerification"]);
  assert.equal(review.current.adapterRevision, 6); assert.equal(review.current.electronVersion, "43.9.2");
  assert.deepEqual(keys(review.current.files), [...resolutionCaseReleaseCurrentPaths]); assert(Object.values(review.current.files).every(digest));
  assert.deepEqual(keys(review.current.guard), ["path", "sha256"]); assert.equal(review.current.guard.path, resolutionCaseReleaseGuardPath); assert(digest(review.current.guard.sha256));
  assert.deepEqual(keys(review.current.nativeVerification), resolutionCaseReleaseNativePaths); assert(Object.values(review.current.nativeVerification).every(digest));
}
function projectPredecessorSnapshot(actual, current, before, projectedSources) {
  const visited = [], sourceLocation = sourcePath.join(".");
  const visit = (value, location = "") => {
    if (location === sourceLocation) { visited.push(location); return projectedSources; }
    if (location === attributesPath) { assert(Buffer.from(value).equals(Buffer.from(current[".gitattributes"])), "Repeated current attributes disagree"); visited.push(location); return before[".gitattributes"]; }
    if (Object.hasOwn(resolutionCaseReleaseProjectionMaps, location)) {
      const result = { ...value }; assert(record(value));
      for (const name of resolutionCaseReleaseProjectionMaps[location]) { assert(value[name] instanceof Uint8Array && Buffer.from(value[name]).equals(Buffer.from(current[name])), "Repeated current release evidence disagrees"); result[name] = before[name]; }
      visited.push(location); return result;
    }
    if (value instanceof Uint8Array || !record(value)) return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, visit(item, location ? `${location}.${key}` : key)]));
  };
  const result = visit(actual); assert.deepEqual(visited.sort(), [...keys(resolutionCaseReleaseProjectionMaps), attributesPath, sourceLocation].sort()); return result;
}
function check(snapshot, expectedBeforeHash) {
  assert.deepEqual(keys(snapshot), ["beforeBytes", "manifestBytes", "newEvidenceBytes", "predecessorSnapshot", "predecessorVerifierBytes"]);
  const before = readResolutionCaseReleaseBefore(snapshot.beforeBytes, expectedBeforeHash), review = JSON.parse(utf8(snapshot.manifestBytes)); reviewShape(review);
  assert.equal(sha(snapshot.beforeBytes), review.beforeFixture.sha256); assert.equal(sha(snapshot.predecessorVerifierBytes), resolutionCaseReleasePredecessor.gate.sha256);
  assert(Buffer.from(snapshot.predecessorVerifierBytes).equals(before.files[resolutionCaseReleasePredecessor.gate.path]));
  assert(Buffer.from(snapshot.predecessorSnapshot.manifestBytes).equals(before.files[resolutionCaseReleasePredecessor.manifest.path]), "Frozen 1.0.16 manifest changed");
  assert(Buffer.from(snapshot.predecessorSnapshot.newEvidenceBytes[resolutionCaseReleasePredecessor.guard.path]).equals(before.files[resolutionCaseReleasePredecessor.guard.path]), "Frozen security guard changed");
  const current = snapshot.predecessorSnapshot.predecessorSnapshot.currentBytes; assert.deepEqual(keys(current), [...resolutionCaseReleaseCurrentPaths]);
  for (const name of resolutionCaseReleaseCurrentPaths) assert.equal(currentDigest(name, current[name]), review.current.files[name], `Current configuration changed: ${name}`);
  for (const name of ["package.json", "package-lock.json"]) {
    assert(rewriteResolutionCaseReleaseRootVersion(current[name], name, "1.0.17", "1.0.16").equals(before.files[name]), "Only three lexical root version tokens may change; dependencies/build policy must not change");
  }
  assert.equal(currentDigest(".gitattributes", current[".gitattributes"]), currentDigest(".gitattributes", before.files[".gitattributes"]));
  for (const [name, inverses] of Object.entries(resolutionCaseReleaseRouteInverses)) projectResolutionCaseReleaseRoute(current[name], inverses, before.files[name]);
  assert.deepEqual(keys(snapshot.newEvidenceBytes), [resolutionCaseReleaseGuardPath, ...resolutionCaseReleaseNativePaths].sort());
  assert.equal(sha(snapshot.newEvidenceBytes[resolutionCaseReleaseGuardPath]), review.current.guard.sha256);
  projectResolutionCaseReleaseRoute(snapshot.newEvidenceBytes[resolutionCaseReleaseGuardPath], [{ current: newGate, previous: oldGate, count: 1 }], before.files[resolutionCaseReleasePredecessor.guard.path]);
  for (const name of resolutionCaseReleaseNativePaths) assert.equal(sha(snapshot.newEvidenceBytes[name]), review.current.nativeVerification[name], "New native verifier/fixture bytes changed");
  const actualSources = sourceBytes(snapshot.predecessorSnapshot), normalized = modelPatchSourceInventory(actualSources);
  assert.equal(keys(normalized).length, expectedCurrentSourceFiles); assert.equal(sha(JSON.stringify(normalized)), review.after.sourceInventorySha256);
  assert.deepEqual(keys(before.fixture.sourceInventory).filter(name => !Object.hasOwn(normalized, name)), [], "Source deletion or rename is not authorized");
  assert.deepEqual(keys(before.fixture.sourceInventory).filter(name => before.fixture.sourceInventory[name] !== normalized[name]), resolutionCaseChangedSourcePaths);
  assert.deepEqual(keys(normalized).filter(name => !Object.hasOwn(before.fixture.sourceInventory, name)), resolutionCaseAddedSourcePaths);
  for (const name of resolutionCaseChangedSourcePaths) { assert.equal(review.changes[name].beforeSha256, before.fixture.sourceInventory[name]); assert.equal(review.changes[name].afterSha256, normalized[name]); }
  for (const name of resolutionCaseAddedSourcePaths) assert.equal(review.added[name].sha256, normalized[name]);
  const projectedSources = { ...actualSources, ...Object.fromEntries(resolutionCaseChangedSourcePaths.map(name => [name, before.files[name]])) };
  for (const name of resolutionCaseAddedSourcePaths) delete projectedSources[name];
  assert.deepEqual(modelPatchSourceInventory(projectedSources), before.fixture.sourceInventory, "Complete source inverse must recover the exact released 554/c27c inventory");
  const predecessorSnapshot = projectPredecessorSnapshot(snapshot.predecessorSnapshot, current, before.files, projectedSources);
  // Execute the unchanged, pinned 1.0.16 PURE full verifier. Its package helper
  // deliberately is not called: that helper would reread the current 1.0.17 root.
  const previous = predecessor.verifyModelSwitchReleaseSnapshot(predecessorSnapshot);
  assert.equal(previous.currentSourceFiles, 554); assert.equal(previous.currentSourceInventorySha256, resolutionCaseReleasePredecessor.sourceInventorySha256);
  assert.equal(previous.historicalReleaseChainVerified, true); assert.equal(previous.formalReleaseApproved, true);
  return { predecessorSnapshot, report: { ...previous, version: "1.0.17", fromVersion: "1.0.16", currentSourceFiles: expectedCurrentSourceFiles,
    currentSourceInventorySha256: review.after.sourceInventorySha256, currentPackageHashes: { ...review.current.files },
    exactChangedSourcePaths: [...resolutionCaseChangedSourcePaths], exactAddedSourcePaths: [...resolutionCaseAddedSourcePaths], exactRemovedSourcePaths: [],
    completeSourceInventoryVerified: true, predecessorReleaseVerified: true, predecessorCommit: resolutionCaseReleasePredecessor.commit,
    historicalReleaseChainVerified: true, signingAndSecurityPolicyUnchanged: true, dependencyGraphAndLockNodesUnchanged: true,
    fullActualLiveAuditRequired: true, nativePackageVerificationRequired: true, adapterRevision: 6, electronVersion: "43.9.2",
    releasePlatforms: ["win32-x64"], windowsOnlyRelease: true, macReleaseAuthorized: false,
    publicationAuthorized: false, formalReleaseApproved: false, localReplacementAuthorized: false, versionChangeAuthorized: false,
    sourceRepairApproved: false, resolutionReceiptRepairAuthorized: false, proposalOnly: true,
    sourceOnlyPublicationPermissionInherited: false, historicalPublicationPermissionInherited: false, basePublicationPermissionInherited: false,
    credentialsOrProfileAccessAuthorized: false, generationOrUploadAuthorized: false, userProfileRead: false, uploads: 0, generations: 0,
  } };
}
export function inspectResolutionCaseReleaseSnapshot(snapshot) { return check(snapshot); }
function approved(snapshot) {
  assert(digest(reviewedResolutionCaseReleaseManifestSha256) && digest(reviewedResolutionCaseReleaseBeforeSha256), "Independent 1.0.17 manifest/before review is not pinned; proposal is not release approval");
  assert.equal(sha(snapshot.manifestBytes), reviewedResolutionCaseReleaseManifestSha256, "Independently reviewed 1.0.17 manifest changed");
  const result = check(snapshot, reviewedResolutionCaseReleaseBeforeSha256);
  return { ...result, report: { ...result.report, publicationAuthorized: true, formalReleaseApproved: true, versionChangeAuthorized: true,
    sourceRepairApproved: true, resolutionReceiptRepairAuthorized: true, proposalOnly: false } };
}
export function readResolutionCaseReleaseSnapshot(root = repository, manifestBytes) {
  return { beforeBytes: read(root, resolutionCaseReleaseBeforePath), manifestBytes: manifestBytes ?? read(root, resolutionCaseReleaseReviewPath),
    predecessorVerifierBytes: read(root, resolutionCaseReleasePredecessor.gate.path), predecessorSnapshot: predecessor.readModelSwitchReleaseSnapshot(root),
    newEvidenceBytes: Object.fromEntries([resolutionCaseReleaseGuardPath, ...resolutionCaseReleaseNativePaths].sort().map(name => [name, read(root, name)])) };
}
export function verifyResolutionCaseReleaseSnapshot(snapshot = readResolutionCaseReleaseSnapshot()) { return approved(snapshot).report; }
export function projectReviewedResolutionCaseReleaseSourceSnapshot(snapshot = readResolutionCaseReleaseSnapshot()) { return approved(snapshot); }
export function proposeResolutionCaseRelease(root = repository) {
  const snapshot = readResolutionCaseReleaseSnapshot(root, Buffer.from("{}\n")), before = readResolutionCaseReleaseBefore(snapshot.beforeBytes), actual = modelPatchSourceInventory(sourceBytes(snapshot.predecessorSnapshot));
  const review = { schemaVersion: 1, kind: "reviewed-resolution-case-release-20261226", version: "1.0.17", before: resolutionCaseReleasePredecessor,
    authorization: resolutionCaseReleasePermissions, beforeFixture: { path: resolutionCaseReleaseBeforePath, sha256: sha(snapshot.beforeBytes) },
    changes: Object.fromEntries(resolutionCaseChangedSourcePaths.map(name => [name, { beforeSha256: before.fixture.sourceInventory[name], afterSha256: actual[name] }])),
    added: Object.fromEntries(resolutionCaseAddedSourcePaths.map(name => [name, { sha256: actual[name] }])), removed: [],
    after: { sourceFiles: expectedCurrentSourceFiles, sourceInventorySha256: sha(JSON.stringify(actual)) }, routing: resolutionCaseReleaseRouteInverses,
    securityPolicy: resolutionCaseReleaseSecurityPolicy, current: { adapterRevision: 6, electronVersion: "43.9.2",
      files: Object.fromEntries(resolutionCaseReleaseCurrentPaths.map(name => [name, currentDigest(name, snapshot.predecessorSnapshot.predecessorSnapshot.currentBytes[name])])),
      guard: { path: resolutionCaseReleaseGuardPath, sha256: sha(snapshot.newEvidenceBytes[resolutionCaseReleaseGuardPath]) },
      nativeVerification: Object.fromEntries(resolutionCaseReleaseNativePaths.map(name => [name, sha(snapshot.newEvidenceBytes[name])])) } };
  const manifestBytes = Buffer.from(JSON.stringify(review, null, 2) + "\n"); inspectResolutionCaseReleaseSnapshot({ ...snapshot, manifestBytes });
  return { review, manifestSha256: sha(manifestBytes), beforeFixtureSha256: sha(snapshot.beforeBytes), proposalOnly: true, publicationAuthorized: false, localReplacementAuthorized: false };
}
export function auditCurrentReleasePackageTransition(root = repository) { return verifyResolutionCaseReleaseSnapshot(readResolutionCaseReleaseSnapshot(root)); }
export function verifyCurrentReviewedReleasePackageManifest(bytes) {
  const snapshot = readResolutionCaseReleaseSnapshot(), approval = verifyResolutionCaseReleaseSnapshot(snapshot), current = snapshot.predecessorSnapshot.predecessorSnapshot.currentBytes["package.json"];
  assert(Buffer.from(bytes).equals(Buffer.from(current)), "Caller package differs from the fully approved 1.0.17 snapshot");
  const pkg = JSON.parse(utf8(bytes)); assert.equal(pkg.version, "1.0.17");
  return { version: "1.0.17", package: pkg, build: pkg.build, packageSha256: sha(bytes), publicationAuthorized: approval.publicationAuthorized,
    formalReleaseApproved: approval.formalReleaseApproved, localReplacementAuthorized: false };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { assert.equal(process.argv.length, 3); assert(["--capture-before", "--propose", "--verify"].includes(process.argv[2]));
    const result = process.argv[2] === "--capture-before" ? captureResolutionCaseReleaseBefore() : process.argv[2] === "--propose" ? proposeResolutionCaseRelease() : auditCurrentReleasePackageTransition();
    console.log(JSON.stringify(result, null, 2));
  } catch (error) { console.error(error.stack); process.exitCode = 1; }
}
