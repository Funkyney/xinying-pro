import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { gzipSync, gunzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { modelPatchSourceInventory, normalizeModelPatchSourceBytes } from "./model-patch-business-transition.mjs";
import * as predecessor from "./release-official-model-update-version-transition-20261224.mjs";

export const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const modelSwitchReleaseReviewPath = "scripts/qa/release-model-switch-version-transition-20261225.json";
export const modelSwitchReleaseBeforePath = "tests/fixtures/official-generation-model-switch-release-before-20261225.json";
// Independently reviewed proposal and fixed-Git before bytes. Any subsequent
// change fails closed; --propose itself never grants release permission.
export const reviewedModelSwitchReleaseManifestSha256 = "1d6d89f5e8711f60d8a901a5df19753cdceb43734723bed2a438381043bc0352";
export const reviewedModelSwitchReleaseBeforeSha256 = "3f20f5328c30bf8a99aa5a25de4d8344f3738017691f7d5687521a5004b4d47c";
export const expectedCurrentSourceFiles = 554;
export const modelSwitchReleasePredecessor = Object.freeze({
  commit: "16cfb2eb4f7c05f8e6fb0a768c24949b28b85bef", version: "1.0.15", sourceFiles: 551,
  sourceInventorySha256: "c27c2b1106d9ccc395827178c0e73ef1fc09a11e9db11041bf1ee4300d3ae3a7",
  gate: { path: "scripts/qa/release-official-model-update-version-transition-20261224.mjs", sha256: "a0dc04843dfc449a62694b57b63b8baab2733affd96a439ae1d10885fa7698bd" },
  manifest: { path: "scripts/qa/release-official-model-update-version-transition-20261224.json", sha256: "4020def23b7bc49a1e84ebe08a34ca87b886bb1d29de56aa90770a0c2d6e9d72" },
  guard: { path: "scripts/qa/release-official-model-update-security-guard-20261224.mjs", sha256: "5e5f501d612ef1085b850427c1d88cc08083dab66f738b503b98a10d89bd81fa" },
});
export const modelSwitchChangedSourcePaths = Object.freeze([
  "src/main/ai/generation-plan.ts", "src/main/ai/generation-submission.ts", "src/main/ai/service.ts", "src/main/ai/tool-server.ts",
  "src/main/official-mcp/generation-model-adapter.ts", "src/renderer/AiComposerModes.tsx", "src/renderer/AiDirectorPage.tsx",
  "src/renderer/AiGenerationPlanPanel.tsx", "src/renderer/AiImageQuickEdit.tsx", "src/renderer/App.tsx", "src/renderer/ai-director.css",
  "src/renderer/components/ImageResultEditor.tsx", "src/renderer/components/StudioParameters.tsx", "src/shared/ai-contracts.ts",
  "src/shared/ai-plan-references.ts", "src/shared/ai-quick-generation.ts", "src/shared/model-profiles.ts", "src/shared/project-draft.ts",
].sort());
export const modelSwitchAddedSourcePaths = Object.freeze([
  "src/main/ai/generation-submission-error.ts", "src/renderer/generation-model-adaptation-note.ts", "src/shared/generation-model-switch.ts",
].sort());
export const modelSwitchReleaseCurrentPaths = predecessor.officialModelUpdateReleaseCurrentPaths;
export const modelSwitchReleaseGuardPath = "scripts/qa/release-model-switch-security-guard-20261225.mjs";
export const modelSwitchReleaseNativePaths = Object.freeze([
  "scripts/fixtures/model-switch-release-native-20261225.cjs", "scripts/verify-model-switch-release-20261225.mjs",
].sort());
export const modelSwitchReleasePermissions = Object.freeze({
  sourceRepairApproved: true, modelSwitchAdaptationAuthorized: true, publicationAuthorized: true, versionChangeAuthorized: true,
  localReplacementAuthorized: false, dependencyOrBuildPolicyChangesAuthorized: false, signingPolicyChangesAuthorized: false,
  credentialsOrProfileAccessAuthorized: false, generationOrUploadAuthorized: false, priorPermissionGrantsInherited: false,
});
export const modelSwitchReleaseSecurityPolicy = Object.freeze({
  dependencyGraphAndLockNodesUnchanged: true, buildConfigurationAndSigningUnchanged: true,
  guardOnlyProofImportChanged: true, inheritedRuntimePackageBanUnchanged: true,
  highCriticalAndProductionReachabilityChecksUnchanged: true, nativePackageVerificationRequired: true,
});
const oldGate = "release-official-model-update-version-transition-20261224.mjs", newGate = "release-model-switch-version-transition-20261225.mjs";
const oldGuard = "release-official-model-update-security-guard-20261224.mjs", newGuard = "release-model-switch-security-guard-20261225.mjs";
export const modelSwitchReleaseRouteInverses = Object.freeze({
  ".github/workflows/ci.yml": [
    { current: newGuard, previous: oldGuard, count: 1 }, { current: newGate, previous: oldGate, count: 1 },
    { current: "Verify the current model-switch update and immutable historical release chain", previous: "Verify the current official model/protocol update and immutable historical release chain", count: 1 },
  ],
  ".github/workflows/release.yml": [
    { current: newGuard, previous: oldGuard, count: 1 }, { current: newGate, previous: oldGate, count: 1 },
    { current: "Verify the separately authorized 1.0.16 model-switch update and preserved historical proof chain", previous: "Verify the separately authorized 1.0.15 official model/protocol update and preserved historical proof chain", count: 1 },
    { current: "verify-model-switch-release-20261225.mjs", previous: "verify-official-model-update-release-20261224.mjs", count: 3 },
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
const frozenBeforePaths = [...modelSwitchReleaseCurrentPaths, modelSwitchReleasePredecessor.gate.path,
  modelSwitchReleasePredecessor.manifest.path, modelSwitchReleasePredecessor.guard.path, ...modelSwitchChangedSourcePaths].sort();
const sourcePath = ["sourceSnapshot", "predecessorSnapshot", "releaseSnapshot", "historicalSnapshot", "historicalSnapshot", "compatibilitySnapshot", "releaseSnapshot", "repairSnapshot", "sourceBytes"];
const sourceBytes = snapshot => sourcePath.reduce((value, name) => value[name], snapshot);
const packageMap = "sourceSnapshot.predecessorSnapshot.releaseSnapshot.historicalSnapshot.historicalSnapshot";
const deepRelease = `${packageMap}.compatibilitySnapshot.releaseSnapshot`;
export const modelSwitchReleaseProjectionMaps = Object.freeze({
  currentBytes: [...modelSwitchReleaseCurrentPaths],
  [`${packageMap}.packageBytes`]: ["package-lock.json", "package.json"],
  [`${deepRelease}.packageBytes`]: ["package-lock.json", "package.json"],
  [`${packageMap}.routingBytes`]: ["scripts/packaging/after-pack.cjs", "scripts/packaging/before-pack.cjs"],
  [`${deepRelease}.routingBytes`]: ["scripts/packaging/after-pack.cjs", "scripts/packaging/before-pack.cjs"],
  [`${deepRelease}.repairSnapshot.evidenceBytes`]: ["scripts/packaging/after-pack.cjs", "scripts/packaging/before-pack.cjs"],
  [`${packageMap}.workflowBytes`]: [".github/workflows/ci.yml", ".github/workflows/release.yml"],
});
const attributesPath = "sourceSnapshot.predecessorSnapshot.releaseSnapshot.historicalSnapshot.attributesBytes";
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
export function readModelSwitchReleaseBefore(bytes, expectedHash) {
  if (expectedHash !== undefined) assert.equal(sha(bytes), expectedHash, "Independently reviewed 1.0.15 before fixture changed");
  const fixture = JSON.parse(utf8(bytes));
  assert.deepEqual(keys(fixture), ["baseline", "files", "kind", "provenance", "schemaVersion", "sourceInventory", "sourceRawInventory"]);
  assert.equal(fixture.schemaVersion, 1); assert.equal(fixture.kind, "fixed-git-model-switch-release-before-20261225");
  assert.deepEqual(fixture.baseline, modelSwitchReleasePredecessor);
  assert.equal(fixture.provenance, `git ls-tree and git cat-file --batch at ${modelSwitchReleasePredecessor.commit}; never current HEAD/main or a recaptured working tree`);
  inventory(fixture.sourceInventory); inventory(fixture.sourceRawInventory);
  assert.equal(keys(fixture.sourceInventory).length, 551); assert.deepEqual(keys(fixture.sourceInventory), keys(fixture.sourceRawInventory));
  assert.equal(sha(JSON.stringify(fixture.sourceInventory)), modelSwitchReleasePredecessor.sourceInventorySha256);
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
  for (const { path: name, sha256 } of [modelSwitchReleasePredecessor.gate, modelSwitchReleasePredecessor.manifest, modelSwitchReleasePredecessor.guard]) assert.equal(sha(files[name]), sha256);
  return { fixture, files };
}
/** This one-time capture reads only fixed Git objects and the source tree. It
 * emits a proposal object and never writes a fixture, changes Git or releases. */
export function captureModelSwitchReleaseBefore(root = repository) {
  const baseline = modelSwitchReleasePredecessor, args = ["ls-tree", "-r", "-z", baseline.commit, "--", "src", ...frozenBeforePaths.filter(name => !sourceName(name))];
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
  assert.equal(keys(beforeInventory).length, 551); assert.equal(sha(JSON.stringify(beforeInventory)), baseline.sourceInventorySha256);
  const after = modelPatchSourceInventory(currentSources(path.resolve(root)));
  assert.deepEqual(keys(beforeInventory).filter(name => !Object.hasOwn(after, name)), [], "Source deletion is not authorized");
  assert.deepEqual(keys(beforeInventory).filter(name => beforeInventory[name] !== after[name]), modelSwitchChangedSourcePaths);
  assert.deepEqual(keys(after).filter(name => !Object.hasOwn(beforeInventory, name)), modelSwitchAddedSourcePaths);
  const files = Object.fromEntries(frozenBeforePaths.map(name => {
    const raw = blobs[name]; assert(raw instanceof Uint8Array); return [name, { encoding: "gzip+base64", sha256: sha(raw), size: raw.length, bytes: gzipSync(raw, { level: 9 }).toString("base64") }];
  }));
  const fixture = { schemaVersion: 1, kind: "fixed-git-model-switch-release-before-20261225", baseline,
    provenance: `git ls-tree and git cat-file --batch at ${baseline.commit}; never current HEAD/main or a recaptured working tree`,
    sourceInventory: beforeInventory, sourceRawInventory: Object.fromEntries(keys(beforeSources).map(name => [name, sha(beforeSources[name])])), files };
  readModelSwitchReleaseBefore(Buffer.from(JSON.stringify(fixture))); return fixture;
}
export function projectModelSwitchReleaseRoute(bytes, inverses, before) {
  let text = utf8(bytes);
  for (const { current, previous, count } of inverses) { assert.equal(text.split(current).length - 1, count, "Exactly enumerated route literals required"); text = text.split(current).join(previous); }
  const projected = Buffer.from(text); assert(projected.equals(Buffer.from(before)), "Unreviewed route/configuration change outside the exact inverse"); return projected;
}
/** Exact successor of the predecessor's lexical version walker, scoped only
 * to 1.0.15/1.0.16. No JSON reserialization or dependency rewrite is allowed. */
export function rewriteModelSwitchReleaseRootVersion(bytes, name, fromVersion, toVersion) {
  assert(["package.json", "package-lock.json"].includes(name));
  assert(["1.0.15", "1.0.16"].includes(fromVersion) && ["1.0.15", "1.0.16"].includes(toVersion) && fromVersion !== toVersion);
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
  assert.equal(review.schemaVersion, 1); assert.equal(review.kind, "reviewed-model-switch-release-20261225"); assert.equal(review.version, "1.0.16");
  assert.deepEqual(review.before, modelSwitchReleasePredecessor); assert.deepEqual(review.authorization, modelSwitchReleasePermissions);
  assert.deepEqual(review.securityPolicy, modelSwitchReleaseSecurityPolicy); assert.deepEqual(review.routing, modelSwitchReleaseRouteInverses);
  assert.deepEqual(keys(review.beforeFixture), ["path", "sha256"]); assert.equal(review.beforeFixture.path, modelSwitchReleaseBeforePath); assert(digest(review.beforeFixture.sha256));
  assert.deepEqual(keys(review.after), ["sourceFiles", "sourceInventorySha256"]); assert.equal(review.after.sourceFiles, expectedCurrentSourceFiles); assert(digest(review.after.sourceInventorySha256));
  assert.deepEqual(keys(review.changes), modelSwitchChangedSourcePaths); assert.deepEqual(keys(review.added), modelSwitchAddedSourcePaths); assert.deepEqual(review.removed, []);
  for (const item of Object.values(review.changes)) { assert.deepEqual(keys(item), ["afterSha256", "beforeSha256"]); assert(digest(item.beforeSha256) && digest(item.afterSha256)); assert.notEqual(item.beforeSha256, item.afterSha256); }
  for (const item of Object.values(review.added)) { assert.deepEqual(keys(item), ["sha256"]); assert(digest(item.sha256)); }
  assert.deepEqual(keys(review.current), ["adapterRevision", "electronVersion", "files", "guard", "nativeVerification"]);
  assert.equal(review.current.adapterRevision, 6); assert.equal(review.current.electronVersion, "43.9.2");
  assert.deepEqual(keys(review.current.files), [...modelSwitchReleaseCurrentPaths]); assert(Object.values(review.current.files).every(digest));
  assert.deepEqual(keys(review.current.guard), ["path", "sha256"]); assert.equal(review.current.guard.path, modelSwitchReleaseGuardPath); assert(digest(review.current.guard.sha256));
  assert.deepEqual(keys(review.current.nativeVerification), modelSwitchReleaseNativePaths); assert(Object.values(review.current.nativeVerification).every(digest));
}
function projectPredecessorSnapshot(actual, current, before, projectedSources) {
  const visited = [], sourceLocation = sourcePath.join(".");
  const visit = (value, location = "") => {
    if (location === sourceLocation) { visited.push(location); return projectedSources; }
    if (location === attributesPath) { assert(Buffer.from(value).equals(Buffer.from(current[".gitattributes"])), "Repeated current attributes disagree"); visited.push(location); return before[".gitattributes"]; }
    if (Object.hasOwn(modelSwitchReleaseProjectionMaps, location)) {
      const result = { ...value }; assert(record(value));
      for (const name of modelSwitchReleaseProjectionMaps[location]) { assert(value[name] instanceof Uint8Array && Buffer.from(value[name]).equals(Buffer.from(current[name])), "Repeated current release evidence disagrees"); result[name] = before[name]; }
      visited.push(location); return result;
    }
    if (value instanceof Uint8Array || !record(value)) return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, visit(item, location ? `${location}.${key}` : key)]));
  };
  const result = visit(actual); assert.deepEqual(visited.sort(), [...keys(modelSwitchReleaseProjectionMaps), attributesPath, sourceLocation].sort()); return result;
}
function check(snapshot, expectedBeforeHash) {
  assert.deepEqual(keys(snapshot), ["beforeBytes", "manifestBytes", "newEvidenceBytes", "predecessorSnapshot", "predecessorVerifierBytes"]);
  const before = readModelSwitchReleaseBefore(snapshot.beforeBytes, expectedBeforeHash), review = JSON.parse(utf8(snapshot.manifestBytes)); reviewShape(review);
  assert.equal(sha(snapshot.beforeBytes), review.beforeFixture.sha256); assert.equal(sha(snapshot.predecessorVerifierBytes), modelSwitchReleasePredecessor.gate.sha256);
  assert(Buffer.from(snapshot.predecessorVerifierBytes).equals(before.files[modelSwitchReleasePredecessor.gate.path]));
  assert(Buffer.from(snapshot.predecessorSnapshot.manifestBytes).equals(before.files[modelSwitchReleasePredecessor.manifest.path]), "Frozen 1.0.15 manifest changed");
  assert(Buffer.from(snapshot.predecessorSnapshot.guardBytes).equals(before.files[modelSwitchReleasePredecessor.guard.path]), "Frozen security guard changed");
  const current = snapshot.predecessorSnapshot.currentBytes; assert.deepEqual(keys(current), [...modelSwitchReleaseCurrentPaths]);
  for (const name of modelSwitchReleaseCurrentPaths) assert.equal(currentDigest(name, current[name]), review.current.files[name], `Current configuration changed: ${name}`);
  for (const name of ["package.json", "package-lock.json"]) {
    assert(rewriteModelSwitchReleaseRootVersion(current[name], name, "1.0.16", "1.0.15").equals(before.files[name]), "Only three lexical root version tokens may change; dependencies/build policy must not change");
  }
  assert.equal(currentDigest(".gitattributes", current[".gitattributes"]), currentDigest(".gitattributes", before.files[".gitattributes"]));
  for (const [name, inverses] of Object.entries(modelSwitchReleaseRouteInverses)) projectModelSwitchReleaseRoute(current[name], inverses, before.files[name]);
  assert.deepEqual(keys(snapshot.newEvidenceBytes), [modelSwitchReleaseGuardPath, ...modelSwitchReleaseNativePaths].sort());
  assert.equal(sha(snapshot.newEvidenceBytes[modelSwitchReleaseGuardPath]), review.current.guard.sha256);
  projectModelSwitchReleaseRoute(snapshot.newEvidenceBytes[modelSwitchReleaseGuardPath], [{ current: newGate, previous: oldGate, count: 1 }], before.files[modelSwitchReleasePredecessor.guard.path]);
  for (const name of modelSwitchReleaseNativePaths) assert.equal(sha(snapshot.newEvidenceBytes[name]), review.current.nativeVerification[name], "New native verifier/fixture bytes changed");
  const actualSources = sourceBytes(snapshot.predecessorSnapshot), normalized = modelPatchSourceInventory(actualSources);
  assert.equal(keys(normalized).length, expectedCurrentSourceFiles); assert.equal(sha(JSON.stringify(normalized)), review.after.sourceInventorySha256);
  assert.deepEqual(keys(before.fixture.sourceInventory).filter(name => !Object.hasOwn(normalized, name)), [], "Source deletion or rename is not authorized");
  assert.deepEqual(keys(before.fixture.sourceInventory).filter(name => before.fixture.sourceInventory[name] !== normalized[name]), modelSwitchChangedSourcePaths);
  assert.deepEqual(keys(normalized).filter(name => !Object.hasOwn(before.fixture.sourceInventory, name)), modelSwitchAddedSourcePaths);
  for (const name of modelSwitchChangedSourcePaths) { assert.equal(review.changes[name].beforeSha256, before.fixture.sourceInventory[name]); assert.equal(review.changes[name].afterSha256, normalized[name]); }
  for (const name of modelSwitchAddedSourcePaths) assert.equal(review.added[name].sha256, normalized[name]);
  const projectedSources = { ...actualSources, ...Object.fromEntries(modelSwitchChangedSourcePaths.map(name => [name, before.files[name]])) };
  for (const name of modelSwitchAddedSourcePaths) delete projectedSources[name];
  assert.deepEqual(modelPatchSourceInventory(projectedSources), before.fixture.sourceInventory, "Complete source inverse must recover the exact released 551/c27c inventory");
  const predecessorSnapshot = projectPredecessorSnapshot(snapshot.predecessorSnapshot, current, before.files, projectedSources);
  // Execute the unchanged, pinned 1.0.15 PURE full verifier. Its package helper
  // deliberately is not called: that helper would reread the current 1.0.16 root.
  const previous = predecessor.verifyOfficialModelUpdateReleaseSnapshot(predecessorSnapshot);
  assert.equal(previous.currentSourceFiles, 551); assert.equal(previous.currentSourceInventorySha256, modelSwitchReleasePredecessor.sourceInventorySha256);
  assert.equal(previous.historicalReleaseChainVerified, true); assert.equal(previous.formalReleaseApproved, true);
  return { predecessorSnapshot, report: { ...previous, version: "1.0.16", fromVersion: "1.0.15", currentSourceFiles: expectedCurrentSourceFiles,
    currentSourceInventorySha256: review.after.sourceInventorySha256, currentPackageHashes: { ...review.current.files },
    exactChangedSourcePaths: [...modelSwitchChangedSourcePaths], exactAddedSourcePaths: [...modelSwitchAddedSourcePaths], exactRemovedSourcePaths: [],
    completeSourceInventoryVerified: true, predecessorReleaseVerified: true, predecessorCommit: modelSwitchReleasePredecessor.commit,
    historicalReleaseChainVerified: true, signingAndSecurityPolicyUnchanged: true, dependencyGraphAndLockNodesUnchanged: true,
    fullActualLiveAuditRequired: true, nativePackageVerificationRequired: true, adapterRevision: 6, electronVersion: "43.9.2",
    publicationAuthorized: false, formalReleaseApproved: false, localReplacementAuthorized: false, versionChangeAuthorized: false,
    sourceRepairApproved: false, modelSwitchAdaptationAuthorized: false, proposalOnly: true,
    sourceOnlyPublicationPermissionInherited: false, historicalPublicationPermissionInherited: false, basePublicationPermissionInherited: false,
    credentialsOrProfileAccessAuthorized: false, generationOrUploadAuthorized: false, userProfileRead: false, uploads: 0, generations: 0,
  } };
}
export function inspectModelSwitchReleaseSnapshot(snapshot) { return check(snapshot); }
function approved(snapshot) {
  assert(digest(reviewedModelSwitchReleaseManifestSha256) && digest(reviewedModelSwitchReleaseBeforeSha256), "Independent 1.0.16 manifest/before review is not pinned; proposal is not release approval");
  assert.equal(sha(snapshot.manifestBytes), reviewedModelSwitchReleaseManifestSha256, "Independently reviewed 1.0.16 manifest changed");
  const result = check(snapshot, reviewedModelSwitchReleaseBeforeSha256);
  return { ...result, report: { ...result.report, publicationAuthorized: true, formalReleaseApproved: true, versionChangeAuthorized: true,
    sourceRepairApproved: true, modelSwitchAdaptationAuthorized: true, proposalOnly: false } };
}
export function readModelSwitchReleaseSnapshot(root = repository, manifestBytes) {
  return { beforeBytes: read(root, modelSwitchReleaseBeforePath), manifestBytes: manifestBytes ?? read(root, modelSwitchReleaseReviewPath),
    predecessorVerifierBytes: read(root, modelSwitchReleasePredecessor.gate.path), predecessorSnapshot: predecessor.readOfficialModelUpdateReleaseSnapshot(root),
    newEvidenceBytes: Object.fromEntries([modelSwitchReleaseGuardPath, ...modelSwitchReleaseNativePaths].sort().map(name => [name, read(root, name)])) };
}
export function verifyModelSwitchReleaseSnapshot(snapshot = readModelSwitchReleaseSnapshot()) { return approved(snapshot).report; }
export function projectReviewedModelSwitchReleaseSourceSnapshot(snapshot = readModelSwitchReleaseSnapshot()) { return approved(snapshot); }
export function proposeModelSwitchRelease(root = repository) {
  const snapshot = readModelSwitchReleaseSnapshot(root, Buffer.from("{}\n")), before = readModelSwitchReleaseBefore(snapshot.beforeBytes), actual = modelPatchSourceInventory(sourceBytes(snapshot.predecessorSnapshot));
  const review = { schemaVersion: 1, kind: "reviewed-model-switch-release-20261225", version: "1.0.16", before: modelSwitchReleasePredecessor,
    authorization: modelSwitchReleasePermissions, beforeFixture: { path: modelSwitchReleaseBeforePath, sha256: sha(snapshot.beforeBytes) },
    changes: Object.fromEntries(modelSwitchChangedSourcePaths.map(name => [name, { beforeSha256: before.fixture.sourceInventory[name], afterSha256: actual[name] }])),
    added: Object.fromEntries(modelSwitchAddedSourcePaths.map(name => [name, { sha256: actual[name] }])), removed: [],
    after: { sourceFiles: expectedCurrentSourceFiles, sourceInventorySha256: sha(JSON.stringify(actual)) }, routing: modelSwitchReleaseRouteInverses,
    securityPolicy: modelSwitchReleaseSecurityPolicy, current: { adapterRevision: 6, electronVersion: "43.9.2",
      files: Object.fromEntries(modelSwitchReleaseCurrentPaths.map(name => [name, currentDigest(name, snapshot.predecessorSnapshot.currentBytes[name])])),
      guard: { path: modelSwitchReleaseGuardPath, sha256: sha(snapshot.newEvidenceBytes[modelSwitchReleaseGuardPath]) },
      nativeVerification: Object.fromEntries(modelSwitchReleaseNativePaths.map(name => [name, sha(snapshot.newEvidenceBytes[name])])) } };
  const manifestBytes = Buffer.from(JSON.stringify(review, null, 2) + "\n"); inspectModelSwitchReleaseSnapshot({ ...snapshot, manifestBytes });
  return { review, manifestSha256: sha(manifestBytes), beforeFixtureSha256: sha(snapshot.beforeBytes), proposalOnly: true, publicationAuthorized: false, localReplacementAuthorized: false };
}
export function auditCurrentReleasePackageTransition(root = repository) { return verifyModelSwitchReleaseSnapshot(readModelSwitchReleaseSnapshot(root)); }
export function verifyCurrentReviewedReleasePackageManifest(bytes) {
  const snapshot = readModelSwitchReleaseSnapshot(), approval = verifyModelSwitchReleaseSnapshot(snapshot), current = snapshot.predecessorSnapshot.currentBytes["package.json"];
  assert(Buffer.from(bytes).equals(Buffer.from(current)), "Caller package differs from the fully approved 1.0.16 snapshot");
  const pkg = JSON.parse(utf8(bytes)); assert.equal(pkg.version, "1.0.16");
  return { version: "1.0.16", package: pkg, build: pkg.build, packageSha256: sha(bytes), publicationAuthorized: approval.publicationAuthorized,
    formalReleaseApproved: approval.formalReleaseApproved, localReplacementAuthorized: false };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { assert.equal(process.argv.length, 3); assert(["--capture-before", "--propose", "--verify"].includes(process.argv[2]));
    const result = process.argv[2] === "--capture-before" ? captureModelSwitchReleaseBefore() : process.argv[2] === "--propose" ? proposeModelSwitchRelease() : auditCurrentReleasePackageTransition();
    console.log(JSON.stringify(result, null, 2));
  } catch (error) { console.error(error.stack); process.exitCode = 1; }
}
