import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { Readable } from "node:stream";
import { finished } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { auditOfficialModelUpdateSource, repository, sha256 } from "../qa/official-model-update-source-transition-20261223.mjs";
// Only generic immutable inventory/integrity helpers are reused. No previous
// diagnostic candidate permission, build function, manifest or pin is borrowed.
import { hashFile, programInventory, verifyProgramDelta } from "./local-model-display-name-20261219.mjs";
import { assertSafeEntry, patchIntegrityBytes } from "./material-detail-local-replacement-20261217.mjs";

export const compiledRoot = "C:\\Users\\liam\\.codex\\worktrees\\official-receipt-audit-20261223\\xinying-director";
export const installRoot = "C:\\Users\\liam\\AppData\\Local\\Programs\\xinying-director";
export const artifactRoot = path.join(repository, "artifacts/local-official-model-update-20261223");
export const baseRoot = path.join(artifactRoot, "base-program");
export const candidateRoot = path.join(artifactRoot, "candidate");
export const manifestPath = path.join(artifactRoot, "build-manifest.json");
export const modelUpdateBaseReviewPath = "scripts/qa/local-official-model-update-base-20261223.json";
export const modelUpdateBuildApprovalPath = "scripts/qa/local-official-model-update-build-approval-20261223.json";
export const modelUpdateSourceVerifierPath = "scripts/qa/official-model-update-source-transition-20261223.mjs";
// Independently reviewed base, source-only proof and separate local-build
// grant. These exact pins do not permit installation, publication or I/O.
export const reviewedOfficialModelUpdateBaseManifestSha256 = "917e2422c3e6aed93ec32d7cafa53520f48796b36623741fe612bc15947b75eb";
export const reviewedOfficialModelUpdateBuildApprovalSha256 = "e9fd199aa283bd44eebc3de8f28c6431081bda44e83f57ccf79724b983ac544b";
export const reviewedOfficialModelUpdateSourceVerifierSha256 = "b882681e98bd2c7b1ba756809c6945ee3ece369d81cfecddab56817ce6776ff0";
export const sourceBaselineVersion = "1.0.14";
export const installedVersion = "1.0.13";
export const candidateVersion = "1.0.13";
export const expectedInstalledProgramFiles = 3768;
export const modelUpdatePermissions = Object.freeze({ candidateBuildApproved: false, localReplacementAuthorized: false, publicationAuthorized: false,
  versionChangeAuthorized: false, credentialsOrProfileAccessAuthorized: false, generationOrUploadAuthorized: false });
const approvedBuildPermissions = Object.freeze({ ...modelUpdatePermissions, candidateBuildApproved: true });
const script = fileURLToPath(import.meta.url);
const unchangedHelpers = {
  "scripts/packaging/local-model-display-name-20261219.mjs": "0f1b7f0d461b7bed4877a40cff359f05ed183eb30f792d87dc51c77adad3d01c",
  "scripts/packaging/material-detail-local-replacement-20261217.mjs": "149c17eb49adebf810aa42e6503ddf4d369d982526944a4416439dd622dbbbbb",
};
const keys = value => Object.keys(value).sort();
const digest = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const sort = (a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
const compiled = name => name === "dist" || name.startsWith("dist/") || name === "dist-electron" || name.startsWith("dist-electron/");
export function verifyOfficialModelUpdateCandidatePins(pins) {
  assert.deepEqual(keys(pins), ["baseManifestSha256", "buildApprovalSha256", "sourceVerifierSha256"]);
  for (const name of keys(pins)) assert(digest(pins[name]), `Independent model-update ${name} review is not pinned; no candidate action is authorized`);
  return true;
}
function assertCandidatePins() {
  verifyOfficialModelUpdateCandidatePins({ baseManifestSha256: reviewedOfficialModelUpdateBaseManifestSha256,
    buildApprovalSha256: reviewedOfficialModelUpdateBuildApprovalSha256, sourceVerifierSha256: reviewedOfficialModelUpdateSourceVerifierSha256 });
}
function ordinary(file, directory = false) {
  const stat = fs.lstatSync(file);
  assert(!stat.isSymbolicLink() && (directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1));
  assert.equal(fs.realpathSync.native(file).toLowerCase(), path.resolve(file).toLowerCase(), "Linked program/build path rejected");
  return stat;
}
function child(root, name) {
  assertSafeEntry(name); const result = path.resolve(root, ...name.split("/"));
  assert(result.toLowerCase().startsWith(path.resolve(root).toLowerCase() + path.sep));
  let parent = path.dirname(result);
  while (parent.length >= path.resolve(root).length) {
    ordinary(parent, true); if (parent.toLowerCase() === path.resolve(root).toLowerCase()) break;
    parent = path.dirname(parent);
  }
  return result;
}
function assertHelpers() {
  for (const [name, hash] of Object.entries(unchangedHelpers)) assert.equal(hashFile(path.join(repository, name)), hash, "Historical generic helper changed");
}
function dependencies() {
  assertHelpers(); const require = createRequire(path.join(compiledRoot, "package.json"));
  return { asar: require("@electron/asar"), resedit: require("resedit"), fuses: require("@electron/fuses") };
}
function identity(asar, root) {
  const bytes = asar.extractFile(path.join(root, "resources/app.asar"), "package.json"), value = JSON.parse(bytes);
  assert.equal(value.name, "xinying-director"); assert.equal(value.version, candidateVersion); assert.equal(value.main, "dist-electron/main/main.js");
  assert(!Object.keys(value).some(key => /preview|synthetic|fixture|validation/i.test(key)));
  return { name: value.name, version: value.version, main: value.main, appPackageSha256: sha256(bytes) };
}
export function summarizeOfficialModelUpdateBase(inventory, packageIdentity) {
  return { fileCount: inventory.length, inventorySha256: sha256(JSON.stringify(inventory)),
    asarSha256: inventory.find(item => item.path === "resources/app.asar")?.sha256,
    exeSha256: inventory.find(item => item.path === "心影Pro.exe")?.sha256, packageIdentity };
}
export function verifyOfficialModelUpdateProgramDelta(before, after) { return verifyProgramDelta(before, after); }
export function inspectBase() {
  assertHelpers();
  const asar = createRequire(path.join(repository, "package.json"))("@electron/asar"), before = programInventory(installRoot);
  assert.equal(before.length, expectedInstalledProgramFiles, "Installed complete program inventory differs; independent review required");
  const packageIdentity = identity(asar, installRoot);
  assert.deepEqual(programInventory(installRoot), before, "Installed program changed during read-only inspection");
  return { sourceBaselineVersion, installedVersion, candidateVersion, baseProgram: summarizeOfficialModelUpdateBase(before, packageIdentity),
    installedSourceCorrespondence: "not-established-by-package-version", readOnly: true, profileReadOrCopied: false, uploads: 0, generations: 0 };
}
export function verifyOfficialModelUpdateBaseReview(review) {
  assert.deepEqual(keys(review), ["authorization", "baseProgram", "candidateVersion", "installRoot", "installedSourceCorrespondence", "installedVersion", "kind", "schemaVersion", "sourceBaselineVersion", "version"]);
  assert.equal(review.schemaVersion, 1); assert.equal(review.kind, "official-model-update-installed-base-20261223");
  assert.equal(review.version, candidateVersion); assert.equal(review.sourceBaselineVersion, sourceBaselineVersion);
  assert.equal(review.installedVersion, installedVersion); assert.equal(review.candidateVersion, candidateVersion); assert.equal(review.installRoot, installRoot);
  assert.equal(review.installedSourceCorrespondence, "not-established-by-package-version", "Package version cannot prove the installed source baseline");
  assert.deepEqual(review.authorization, modelUpdatePermissions);
  assert.deepEqual(keys(review.baseProgram), ["asarSha256", "exeSha256", "fileCount", "inventorySha256", "packageIdentity"]);
  assert.equal(review.baseProgram.fileCount, expectedInstalledProgramFiles);
  for (const key of ["asarSha256", "exeSha256", "inventorySha256"]) assert(digest(review.baseProgram[key]));
  const packageIdentity = review.baseProgram.packageIdentity;
  assert.deepEqual(keys(packageIdentity), ["appPackageSha256", "main", "name", "version"]);
  assert.equal(packageIdentity.name, "xinying-director"); assert.equal(packageIdentity.version, installedVersion);
  assert.equal(packageIdentity.main, "dist-electron/main/main.js"); assert(digest(packageIdentity.appPackageSha256));
  return review;
}
export function proposeOfficialModelUpdateBase(inspected = inspectBase()) {
  const review = verifyOfficialModelUpdateBaseReview({ schemaVersion: 1, kind: "official-model-update-installed-base-20261223", version: candidateVersion,
    sourceBaselineVersion: inspected.sourceBaselineVersion, installedVersion: inspected.installedVersion, candidateVersion: inspected.candidateVersion,
    installRoot, installedSourceCorrespondence: inspected.installedSourceCorrespondence, authorization: { ...modelUpdatePermissions }, baseProgram: inspected.baseProgram });
  return { review, manifestSha256: sha256(JSON.stringify(review, null, 2) + "\n"), proposalOnly: true,
    ...modelUpdatePermissions, profileReadOrCopied: false, launched: false, installed: false, uploads: 0, generations: 0 };
}
function readBaseReview() {
  assert(digest(reviewedOfficialModelUpdateBaseManifestSha256), "Independent model-update installed-base review is not pinned; building is not authorized");
  const file = child(repository, modelUpdateBaseReviewPath); ordinary(file); const bytes = fs.readFileSync(file);
  assert.equal(sha256(bytes), reviewedOfficialModelUpdateBaseManifestSha256, "Independent installed-base review changed");
  return { review: verifyOfficialModelUpdateBaseReview(JSON.parse(bytes.toString("utf8"))), manifestSha256: sha256(bytes) };
}
/** Pure shape verification is not approval: only readBuildApproval() can read
 * the separately pinned grant, and no old diagnostic grant is accepted. */
export function verifyOfficialModelUpdateBuildApproval(review, baseReviewSha256) {
  assert.deepEqual(keys(review), ["authorization", "baseReviewSha256", "candidateVersion", "kind", "schemaVersion", "sourceBaselineVersion"]);
  assert.equal(review.schemaVersion, 1); assert.equal(review.kind, "official-model-update-candidate-build-approval-20261223");
  assert.equal(review.sourceBaselineVersion, sourceBaselineVersion); assert.equal(review.candidateVersion, candidateVersion);
  assert(digest(baseReviewSha256)); assert.equal(review.baseReviewSha256, baseReviewSha256);
  assert.deepEqual(review.authorization, approvedBuildPermissions); return review;
}
export function proposeOfficialModelUpdateBuildApproval(baseReviewSha256) {
  assert(digest(baseReviewSha256), "Exact independently proposed base digest required");
  const review = { schemaVersion: 1, kind: "official-model-update-candidate-build-approval-20261223", sourceBaselineVersion, candidateVersion,
    baseReviewSha256, authorization: { ...modelUpdatePermissions } };
  return { review, manifestSha256: sha256(JSON.stringify(review, null, 2) + "\n"), proposalOnly: true,
    ...modelUpdatePermissions, profileReadOrCopied: false, launched: false, installed: false, uploads: 0, generations: 0 };
}
function readBuildApproval(baseReviewSha256) {
  assert(digest(reviewedOfficialModelUpdateBuildApprovalSha256), "Independent model-update candidate build approval is not pinned; no build is authorized");
  const file = child(repository, modelUpdateBuildApprovalPath); ordinary(file); const bytes = fs.readFileSync(file);
  assert.equal(sha256(bytes), reviewedOfficialModelUpdateBuildApprovalSha256, "Independent candidate build approval changed");
  return { review: verifyOfficialModelUpdateBuildApproval(JSON.parse(bytes.toString("utf8")), baseReviewSha256), manifestSha256: sha256(bytes) };
}
function sourceProof() {
  assert(digest(reviewedOfficialModelUpdateSourceVerifierSha256), "Model-update source verifier is not independently pinned");
  const file = child(repository, modelUpdateSourceVerifierPath); ordinary(file);
  assert.equal(hashFile(file), reviewedOfficialModelUpdateSourceVerifierSha256, "Model-update source verifier changed");
  const proof = auditOfficialModelUpdateSource(repository); ordinary(compiledRoot, true);
  assert.deepEqual(auditOfficialModelUpdateSource(compiledRoot), proof);
  assert.equal(proof.version, sourceBaselineVersion); assert.equal(proof.candidateBuildApproved, false);
  for (const name of ["localReplacementAuthorized", "publicationAuthorized", "versionChangeAuthorized", "credentialsOrProfileAccessAuthorized", "generationOrUploadAuthorized"]) assert.equal(proof[name], false);
  return proof;
}
export function prepareBuildTree() {
  assertCandidatePins();
  const base = readBaseReview(), approval = readBuildApproval(base.manifestSha256), proof = sourceProof();
  return { ready: true, readOnly: true, sourceCopied: false, compiledRoot, changedSources: [...proof.exactChangedSources], addedSources: [...proof.exactAddedSources],
    sourceInventorySha256: proof.currentSourceInventorySha256, baseReviewSha256: base.manifestSha256, buildApprovalSha256: approval.manifestSha256,
    ...approvedBuildPermissions, profileReadOrCopied: false, uploads: 0, generations: 0 };
}
function copyTree(source, target) {
  ordinary(source, true); assert(!fs.existsSync(target));
  assert(path.resolve(target).toLowerCase().startsWith(path.resolve(artifactRoot).toLowerCase() + path.sep), "Copy target must stay inside this new model-update artifact");
  ordinary(path.dirname(target), true); fs.mkdirSync(target);
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    assert(!entry.isSymbolicLink()); assertSafeEntry(entry.name);
    const from = child(source, entry.name), to = child(target, entry.name); ordinary(from, entry.isDirectory());
    if (entry.isDirectory()) copyTree(from, to); else fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
  }
}
function archiveEntries(asar, archive) {
  const seen = new Set();
  return asar.listPackage(archive).map(raw => {
    const name = assertSafeEntry(raw.replaceAll("\\", "/").replace(/^\/+/, "")); assert(!seen.has(name.toLowerCase())); seen.add(name.toLowerCase());
    const stat = asar.statFile(archive, path.normalize(name), false); assert(!stat.link && !stat.executable, "Archive link/executable flags must not change");
    return { path: name, type: stat.files ? "directory" : "file", unpacked: Boolean(stat.unpacked), executable: Boolean(stat.executable), bytes: stat.size ?? 0 };
  }).sort(sort);
}
function compiledInputs() {
  const inputs = [];
  const visit = (directory, name) => {
    ordinary(directory, true); inputs.push({ path: name, type: "directory", bytes: 0 });
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = child(directory, entry.name), relative = `${name}/${entry.name}`; assertSafeEntry(relative); ordinary(file, entry.isDirectory());
      if (entry.isDirectory()) visit(file, relative); else inputs.push({ path: relative, type: "file", bytes: fs.statSync(file).size, file, sha256: hashFile(file) });
    }
  };
  for (const name of ["dist", "dist-electron"]) visit(path.join(compiledRoot, name), name);
  assert(inputs.some(item => item.path === "dist/index.html") && inputs.some(item => item.path === "dist-electron/main/main.js")); return inputs.sort(sort);
}
const publicInputs = inputs => inputs.map(({ file: _file, ...item }) => item);
function archiveBytes(asar, root, item) {
  if (item.unpacked) { const file = child(path.join(root, "resources/app.asar.unpacked"), item.path); ordinary(file); return fs.readFileSync(file); }
  return asar.extractFile(path.join(root, "resources/app.asar"), path.normalize(item.path), false);
}
function integrity(resedit, bytes, headerHash) {
  const entries = resedit.NtExecutableResource.from(resedit.NtExecutable.from(bytes)).entries;
  const matches = entries.filter(item => item.type === "INTEGRITY" && item.id === "ELECTRONASAR"); assert.equal(matches.length, 1);
  const bin = Buffer.from(matches[0].bin); assert.deepEqual(JSON.parse(bin.toString("utf8")), [{ file: "resources\\app.asar", alg: "SHA256", value: headerHash }]); return bin;
}
function compareArchive(asar, inputs) {
  const before = archiveEntries(asar, path.join(baseRoot, "resources/app.asar")), after = archiveEntries(asar, path.join(candidateRoot, "resources/app.asar"));
  const expected = new Map(before.filter(item => !compiled(item.path)).map(item => [item.path, item])), replacements = new Map(inputs.map(item => [item.path, item]));
  for (const item of inputs) expected.set(item.path, { path: item.path, type: item.type, bytes: item.bytes, unpacked: false, executable: false });
  assert.deepEqual(after.map(item => item.path), [...expected.keys()].sort()); let compiledFiles = 0, unchangedArchiveFiles = 0;
  for (const item of after) {
    assert.deepEqual(item, expected.get(item.path)); if (item.type === "directory") continue;
    const replacement = replacements.get(item.path), actual = sha256(archiveBytes(asar, candidateRoot, item));
    if (replacement) { assert.equal(actual, replacement.sha256, `Compiled bytes differ: ${item.path}`); compiledFiles++; }
    else { assert.equal(actual, sha256(archiveBytes(asar, baseRoot, item)), `Noncompiled archive entry changed: ${item.path}`); unchangedArchiveFiles++; }
  }
  assert.deepEqual(identity(asar, candidateRoot), identity(asar, baseRoot));
  return { completeCompiledFiles: compiledFiles, unchangedArchiveFiles, archiveEntries: after.length };
}
export async function buildCandidate() {
  // All independent permission gates precede any filesystem write.
  assertCandidatePins();
  const base = readBaseReview(), approval = readBuildApproval(base.manifestSha256), proof = sourceProof();
  assert.equal(process.platform, "win32"); assert.equal(process.arch, "x64"); assert(!fs.existsSync(artifactRoot), "Fresh artifact required; never overwrite a backup");
  const before = programInventory(installRoot), inputs = compiledInputs(), { asar, resedit, fuses } = dependencies();
  assert.deepEqual(summarizeOfficialModelUpdateBase(before, identity(asar, installRoot)), base.review.baseProgram);
  ordinary(path.dirname(artifactRoot), true); fs.mkdirSync(artifactRoot); ordinary(artifactRoot, true);
  copyTree(installRoot, baseRoot); assert.deepEqual(programInventory(baseRoot), before); assert.deepEqual(programInventory(installRoot), before); copyTree(baseRoot, candidateRoot);
  const originalExe = fs.readFileSync(path.join(baseRoot, "心影Pro.exe")), oldHeader = sha256(asar.getRawHeader(path.join(baseRoot, "resources/app.asar")).headerString);
  const oldResource = integrity(resedit, originalExe, oldHeader), fusesBefore = await fuses.getCurrentFuseWire(path.join(baseRoot, "心影Pro.exe"));
  const records = archiveEntries(asar, path.join(baseRoot, "resources/app.asar")).filter(item => !compiled(item.path));
  records.push(...inputs.map(item => ({ path: item.path, type: item.type, bytes: item.bytes, unpacked: false, executable: false }))); records.sort(sort);
  const replacements = new Map(inputs.map(item => [item.path, item]));
  const streams = records.map(item => item.type === "directory" ? { path: path.normalize(item.path), type: "directory", unpacked: item.unpacked }
    : { path: path.normalize(item.path), type: "file", unpacked: item.unpacked, stat: { size: item.bytes, mode: 0o100644 },
      streamGenerator: () => replacements.has(item.path) ? fs.createReadStream(replacements.get(item.path).file) : Readable.from(archiveBytes(asar, baseRoot, item)) });
  const archive = path.join(candidateRoot, "resources/app.asar"); await finished(await asar.createPackageFromStreams(archive, streams));
  const newHeader = sha256(asar.getRawHeader(archive).headerString), patch = patchIntegrityBytes(originalExe, oldResource, oldHeader, newHeader);
  fs.writeFileSync(path.join(candidateRoot, "心影Pro.exe"), patch.bytes); integrity(resedit, patch.bytes, newHeader);
  assert.deepEqual(await fuses.getCurrentFuseWire(path.join(candidateRoot, "心影Pro.exe")), fusesBefore);
  const comparison = compareArchive(asar, inputs), after = programInventory(candidateRoot); verifyProgramDelta(before, after);
  assert.deepEqual(programInventory(installRoot), before); assert.deepEqual(publicInputs(compiledInputs()), publicInputs(inputs)); assert.deepEqual(sourceProof(), proof);
  const manifest = { schemaVersion: 1, kind: "local-official-model-update-program-20261223", sourceBaselineVersion, installedVersion, candidateVersion,
    version: candidateVersion, builtAt: new Date().toISOString(), sourceRoot: repository, compiledRoot, installRoot, baseRoot, candidateRoot,
    builderSha256: hashFile(script), sourceVerifierSha256: reviewedOfficialModelUpdateSourceVerifierSha256, proof,
    baseReviewSha256: base.manifestSha256, buildApprovalSha256: approval.manifestSha256, reviewedBaseProgram: base.review.baseProgram,
    installedSourceCorrespondence: base.review.installedSourceCorrespondence, baseInventory: before, candidateInventory: after, compiledInventory: publicInputs(inputs), ...comparison,
    integrityPatch: { offset: patch.offset, length: patch.length, oldHeaderSha256: oldHeader, newHeaderSha256: newHeader, allOtherExecutableBytesIdentical: true, fusesUnchanged: true },
    ...approvedBuildPermissions, profileReadOrCopied: false, installed: false, launched: false, uploads: 0, generations: 0 };
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", { flag: "wx" }); return verifyCandidate();
}
export async function verifyCandidate() {
  assertCandidatePins();
  const base = readBaseReview(), approval = readBuildApproval(base.manifestSha256), proof = sourceProof();
  ordinary(manifestPath); const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  assert.equal(manifest.kind, "local-official-model-update-program-20261223"); assert.equal(manifest.version, candidateVersion);
  for (const [name, value] of Object.entries({ sourceBaselineVersion, installedVersion, candidateVersion, sourceRoot: repository, compiledRoot, installRoot, baseRoot, candidateRoot })) assert.equal(manifest[name], value);
  assert.equal(manifest.builderSha256, hashFile(script)); assert.equal(manifest.sourceVerifierSha256, reviewedOfficialModelUpdateSourceVerifierSha256);
  assert.equal(manifest.baseReviewSha256, base.manifestSha256); assert.equal(manifest.buildApprovalSha256, approval.manifestSha256);
  assert.deepEqual(manifest.proof, proof); assert.deepEqual(manifest.reviewedBaseProgram, base.review.baseProgram);
  assert.equal(manifest.installedSourceCorrespondence, base.review.installedSourceCorrespondence);
  for (const [name, value] of Object.entries({ ...approvedBuildPermissions, profileReadOrCopied: false, installed: false, launched: false, uploads: 0, generations: 0 })) assert.equal(manifest[name], value);
  const before = programInventory(baseRoot), after = programInventory(candidateRoot);
  assert.deepEqual(before, manifest.baseInventory); assert.deepEqual(after, manifest.candidateInventory); verifyProgramDelta(before, after);
  const inputs = compiledInputs(); assert.deepEqual(publicInputs(inputs), manifest.compiledInventory);
  const { asar, resedit, fuses } = dependencies(), comparison = compareArchive(asar, inputs);
  assert.deepEqual(summarizeOfficialModelUpdateBase(before, identity(asar, baseRoot)), base.review.baseProgram);
  for (const [name, value] of Object.entries(comparison)) assert.equal(manifest[name], value);
  const originalExe = fs.readFileSync(path.join(baseRoot, "心影Pro.exe")), oldHeader = sha256(asar.getRawHeader(path.join(baseRoot, "resources/app.asar")).headerString);
  const newHeader = sha256(asar.getRawHeader(path.join(candidateRoot, "resources/app.asar")).headerString);
  const patch = patchIntegrityBytes(originalExe, integrity(resedit, originalExe, oldHeader), oldHeader, newHeader);
  assert(patch.bytes.equals(fs.readFileSync(path.join(candidateRoot, "心影Pro.exe")))); integrity(resedit, patch.bytes, newHeader);
  assert.deepEqual(manifest.integrityPatch, { offset: patch.offset, length: patch.length, oldHeaderSha256: oldHeader, newHeaderSha256: newHeader, allOtherExecutableBytesIdentical: true, fusesUnchanged: true });
  assert.deepEqual(await fuses.getCurrentFuseWire(path.join(baseRoot, "心影Pro.exe")), await fuses.getCurrentFuseWire(path.join(candidateRoot, "心影Pro.exe")));
  return { verified: true, kind: manifest.kind, version: candidateVersion, candidateRoot, manifestPath, manifestSha256: hashFile(manifestPath),
    programFiles: after.length, changedProgramFiles: ["resources/app.asar", "心影Pro.exe"], sourceInventorySha256: proof.currentSourceInventorySha256,
    sourceBaselineVersion, installedVersion, candidateVersion, baseReviewSha256: base.manifestSha256, buildApprovalSha256: approval.manifestSha256,
    ...comparison, ...approvedBuildPermissions, profileReadOrCopied: false, installed: false, launched: false, uploads: 0, generations: 0 };
}
if (process.argv[1] && path.resolve(process.argv[1]) === script) {
  try {
    assert.equal(process.argv.length, 3); const action = process.argv[2];
    assert(["--inspect-base", "--propose-base", "--prepare-build", "--build", "--verify"].includes(action));
    const result = action === "--inspect-base" ? inspectBase() : action === "--propose-base" ? proposeOfficialModelUpdateBase()
      : action === "--prepare-build" ? prepareBuildTree() : action === "--build" ? await buildCandidate() : await verifyCandidate();
    console.log(JSON.stringify(result, null, 2));
  } catch (error) { console.error(error.stack); process.exitCode = 1; }
}
