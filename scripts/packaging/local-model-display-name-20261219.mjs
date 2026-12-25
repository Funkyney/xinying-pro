import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { Readable } from "node:stream";
import { finished } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { auditLocalModelDisplayName, proposeLocalModelDisplayName, repository, sha256 } from "../qa/local-model-display-name-20261219.mjs";
import { assertSafeEntry, patchIntegrityBytes } from "./material-detail-local-replacement-20261217.mjs";

export const beforeRoot = "C:\\Users\\liam\\.codex\\worktrees\\release-1.0.12-verify\\xinying-director";
export const baseRoot = path.join(beforeRoot, "release/win-unpacked");
export const compiledRoot = "C:\\Users\\liam\\.codex\\worktrees\\local-model-display-name-20261219\\xinying-director";
export const artifactRoot = path.join(repository, "artifacts/local-model-display-name-20261219");
export const candidateRoot = path.join(artifactRoot, "candidate");
export const manifestPath = path.join(artifactRoot, "build-manifest.json");
const script = fileURLToPath(import.meta.url);
const oldIntegrityHelper = path.join(repository, "scripts/packaging/material-detail-local-replacement-20261217.mjs");
const oldIntegrityHelperSha256 = "149c17eb49adebf810aa42e6503ddf4d369d982526944a4416439dd622dbbbbb";
const changedProgramPaths = ["resources/app.asar", "心影Pro.exe"];
const normalized = value => value.split(path.sep).join("/");
const sort = (a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0;

export function hashFile(file) {
  const hash = createHash("sha256"), buffer = Buffer.allocUnsafe(1024 * 1024), descriptor = fs.openSync(file, "r");
  try { for (;;) { const count = fs.readSync(descriptor, buffer, 0, buffer.length, null); if (!count) break; hash.update(buffer.subarray(0, count)); } }
  finally { fs.closeSync(descriptor); }
  return hash.digest("hex");
}
function ordinary(file, directory = false) {
  const stat = fs.lstatSync(file); assert(!stat.isSymbolicLink() && (directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1), "Only ordinary, unlinked program files are allowed");
  assert.equal(fs.realpathSync.native(file).toLowerCase(), path.resolve(file).toLowerCase(), "Program path has a linked ancestor"); return stat;
}
function ancestors(file, directory = false) {
  const absolute = path.resolve(file); let item = path.parse(absolute).root; ordinary(item, true);
  const parts = path.relative(item, absolute).split(path.sep);
  parts.forEach((part, index) => { item = path.join(item, part); ordinary(item, index !== parts.length - 1 || directory); });
}
function child(root, name) {
  assertSafeEntry(name); const result = path.resolve(root, ...name.split("/"));
  assert(result.toLowerCase().startsWith(path.resolve(root).toLowerCase() + path.sep)); return result;
}
function walk(root) {
  ancestors(root, true); const items = [];
  const visit = directory => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name), name = assertSafeEntry(normalized(path.relative(root, file)));
      assert(!entry.isSymbolicLink(), "No linked package entries"); const stat = ordinary(file, entry.isDirectory());
      items.push({ path: name, file, type: entry.isDirectory() ? "directory" : "file", bytes: entry.isDirectory() ? 0 : stat.size });
      if (entry.isDirectory()) visit(file);
    }
  }; visit(root); return items.sort(sort);
}
export function programInventory(root) { return walk(root).filter(item => item.type === "file").map(({ path: name, file, bytes }) => ({ path: name, bytes, sha256: hashFile(file) })); }
export function verifyProgramDelta(before, after) {
  assert.deepEqual(before.map(item => item.path), after.map(item => item.path), "Candidate program inventory added or removed an entry");
  const changed = [];
  for (let index = 0; index < before.length; index++) {
    if (!changedProgramPaths.includes(before[index].path)) assert.deepEqual(after[index], before[index], `Non-target program bytes changed: ${before[index].path}`);
    else { assert.notEqual(after[index].sha256, before[index].sha256, "Each of the two declared program targets must actually change"); changed.push(before[index].path); }
  }
  assert.deepEqual(changed, changedProgramPaths); return changed;
}
function dependencies() {
  const require = createRequire(path.join(beforeRoot, "package.json"));
  assert.equal(hashFile(oldIntegrityHelper), oldIntegrityHelperSha256, "Reviewed unsigned-PE integrity helper changed");
  return { asar: require("@electron/asar"), resedit: require("resedit"), fuses: require("@electron/fuses") };
}
function archiveEntries(asar, archive) {
  const names = new Set();
  return asar.listPackage(archive).map(raw => {
    const name = assertSafeEntry(raw.replaceAll("\\", "/").replace(/^\/+/, "")), key = name.toLowerCase();
    assert(!names.has(key), "Case-colliding ASAR entries"); names.add(key);
    const stat = asar.statFile(archive, path.normalize(name), false);
    assert(!stat.link && !stat.executable, "Executable or linked ASAR entry cannot be silently changed");
    return { path: name, type: stat.files ? "directory" : "file", unpacked: Boolean(stat.unpacked), bytes: stat.size ?? 0, executable: Boolean(stat.executable) };
  }).sort(sort);
}
const compiled = name => name === "dist" || name.startsWith("dist/") || name === "dist-electron" || name.startsWith("dist-electron/");
function compiledInputs() {
  return ["dist", "dist-electron"].flatMap(name => [{ path: name, type: "directory", bytes: 0 }, ...walk(path.join(compiledRoot, name)).map(item => ({ ...item, path: `${name}/${item.path}` }))])
    .map(item => ({ path: item.path, type: item.type, bytes: item.bytes, ...(item.type === "file" ? { file: item.file, sha256: hashFile(item.file) } : {}) })).sort(sort);
}
const publicCompiled = inputs => inputs.map(({ file: _file, ...item }) => item);
function archiveBytes(asar, root, record) {
  if (record.unpacked) { const file = child(path.join(root, "resources/app.asar.unpacked"), record.path); ancestors(file); return fs.readFileSync(file); }
  return asar.extractFile(path.join(root, "resources/app.asar"), path.normalize(record.path), false);
}
function packageIdentity(asar, root) {
  const bytes = asar.extractFile(path.join(root, "resources/app.asar"), "package.json"), metadata = JSON.parse(bytes);
  assert.equal(metadata.name, "xinying-director"); assert.equal(metadata.version, "1.0.12"); assert.equal(metadata.main, "dist-electron/main/main.js");
  assert(!Object.keys(metadata).some(key => /preview|synthetic|fixture|validation/i.test(key)), "Normal production application identity required"); return sha256(bytes);
}
function integrity(resedit, bytes, expected) {
  const executable = resedit.NtExecutable.from(bytes), entries = resedit.NtExecutableResource.from(executable).entries;
  const matches = entries.filter(entry => entry.type === "INTEGRITY" && entry.id === "ELECTRONASAR"); assert.equal(matches.length, 1);
  const bin = Buffer.from(matches[0].bin); assert.deepEqual(JSON.parse(bin.toString("utf8")), [{ file: "resources\\app.asar", alg: "SHA256", value: expected }]); return bin;
}
function assertBase(inventory, proof) {
  assert.equal(inventory.length, proof.baseProgram.fileCount); assert.equal(sha256(JSON.stringify(inventory)), proof.baseProgram.inventorySha256, "Full released program inventory differs");
  for (const [name, field] of [["resources/app.asar", "asarSha256"], ["心影Pro.exe", "exeSha256"]]) assert.equal(inventory.find(item => item.path === name)?.sha256, proof.baseProgram[field]);
}
export function inspectBase() {
  const inventory = programInventory(baseRoot);
  return { fileCount: inventory.length, inventorySha256: sha256(JSON.stringify(inventory)),
    asarSha256: inventory.find(item => item.path === "resources/app.asar")?.sha256, exeSha256: inventory.find(item => item.path === "心影Pro.exe")?.sha256 };
}
function compareArchive(asar, inputs) {
  const before = archiveEntries(asar, path.join(baseRoot, "resources/app.asar"));
  const after = archiveEntries(asar, path.join(candidateRoot, "resources/app.asar"));
  const inputMap = new Map(inputs.map(item => [item.path, item]));
  const expected = new Map(before.filter(item => !compiled(item.path)).map(item => [item.path, item]));
  for (const item of inputs) expected.set(item.path, { path: item.path, type: item.type, bytes: item.bytes, unpacked: false, executable: false });
  assert.deepEqual(after.map(item => item.path), [...expected.keys()].sort(), "Unexpected ASAR entry addition or removal");
  let unchangedFiles = 0, compiledFiles = 0;
  for (const item of after) {
    assert.deepEqual(item, expected.get(item.path), `ASAR flags or size changed: ${item.path}`); if (item.type === "directory") continue;
    const actual = sha256(archiveBytes(asar, candidateRoot, item)), replacement = inputMap.get(item.path);
    if (replacement) { assert.equal(actual, replacement.sha256, `Compiled ASAR bytes differ: ${item.path}`); compiledFiles++; }
    else { assert.equal(actual, sha256(archiveBytes(asar, baseRoot, item)), `Unlisted ASAR bytes changed: ${item.path}`); unchangedFiles++; }
  }
  assert.equal(packageIdentity(asar, candidateRoot), packageIdentity(asar, baseRoot));
  return { unchangedArchiveFiles: unchangedFiles, completeCompiledFiles: compiledFiles, archiveEntries: after.length };
}

export async function buildCandidate() {
  assert.equal(process.platform, "win32"); assert.equal(process.arch, "x64");
  assert(!fs.existsSync(artifactRoot), "Fresh local candidate directory required; never overwrite an existing proof or candidate");
  const proof = auditLocalModelDisplayName(repository, beforeRoot), baseInventory = programInventory(baseRoot); assertBase(baseInventory, proof);
  assert.deepEqual(auditLocalModelDisplayName(compiledRoot, beforeRoot), proof, "Compiled tree differs from the fully reviewed current source");
  const inputs = compiledInputs(); assert(inputs.some(item => item.path === "dist/index.html")); assert(inputs.some(item => item.path === "dist-electron/main/main.js"));
  const { asar, resedit, fuses } = dependencies(), baseArchive = path.join(baseRoot, "resources/app.asar"), baseExe = path.join(baseRoot, "心影Pro.exe");
  const originalExe = fs.readFileSync(baseExe), beforeHeader = sha256(asar.getRawHeader(baseArchive).headerString), resource = integrity(resedit, originalExe, beforeHeader);
  const fusesBefore = await fuses.getCurrentFuseWire(baseExe); packageIdentity(asar, baseRoot);
  fs.mkdirSync(candidateRoot, { recursive: true });
  for (const item of walk(baseRoot)) {
    const destination = child(candidateRoot, item.path);
    if (item.type === "directory") fs.mkdirSync(destination, { recursive: true });
    else fs.copyFileSync(item.file, destination, fs.constants.COPYFILE_EXCL);
  }
  const selected = archiveEntries(asar, baseArchive).filter(item => !compiled(item.path));
  selected.push(...inputs.map(item => ({ path: item.path, type: item.type, bytes: item.bytes, unpacked: false, executable: false })));
  selected.sort(sort); const inputMap = new Map(inputs.map(item => [item.path, item]));
  const streams = selected.map(item => item.type === "directory" ? { path: path.normalize(item.path), type: "directory", unpacked: item.unpacked }
    : { path: path.normalize(item.path), type: "file", unpacked: item.unpacked, stat: { size: item.bytes, mode: 0o100644 },
      streamGenerator: () => inputMap.has(item.path) ? fs.createReadStream(inputMap.get(item.path).file) : Readable.from(archiveBytes(asar, baseRoot, item)) });
  const candidateArchive = path.join(candidateRoot, "resources/app.asar");
  await finished(await asar.createPackageFromStreams(candidateArchive, streams));
  const afterHeader = sha256(asar.getRawHeader(candidateArchive).headerString), patch = patchIntegrityBytes(originalExe, resource, beforeHeader, afterHeader);
  fs.writeFileSync(path.join(candidateRoot, "心影Pro.exe"), patch.bytes); integrity(resedit, patch.bytes, afterHeader);
  assert.deepEqual(await fuses.getCurrentFuseWire(path.join(candidateRoot, "心影Pro.exe")), fusesBefore);
  const comparison = compareArchive(asar, inputs), afterInventory = programInventory(candidateRoot); verifyProgramDelta(baseInventory, afterInventory);
  assert.deepEqual(publicCompiled(compiledInputs()), publicCompiled(inputs), "Compiled inputs changed during candidate construction");
  assertBase(programInventory(baseRoot), proof); assert.deepEqual(auditLocalModelDisplayName(repository, beforeRoot), proof);
  const manifest = { schemaVersion: 1, kind: "local-model-display-name-program-20261219", version: "1.0.12", builtAt: new Date().toISOString(),
    builderSha256: hashFile(script), proof, baseRoot, candidateRoot, compiledRoot, sourceRoot: repository,
    baseInventory, candidateInventory: afterInventory, compiledInventory: publicCompiled(inputs), ...comparison,
    integrityPatch: { offset: patch.offset, length: patch.length, oldHeaderSha256: beforeHeader, newHeaderSha256: afterHeader, allOtherExecutableBytesIdentical: true, fusesUnchanged: true },
    localReplacementAuthorized: true, publicationAuthorized: false, profileReadOrCopied: false, installed: false, launched: false, uploads: 0, generations: 0 };
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", { flag: "wx" }); return verifyCandidate();
}
export async function verifyCandidate() {
  ancestors(manifestPath); const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  assert.equal(manifest.kind, "local-model-display-name-program-20261219"); assert.equal(manifest.version, "1.0.12"); assert.equal(manifest.builderSha256, hashFile(script));
  for (const [name, expected] of Object.entries({ baseRoot, candidateRoot, compiledRoot, sourceRoot: repository })) assert.equal(manifest[name], expected);
  assert.equal(manifest.localReplacementAuthorized, true); assert.equal(manifest.publicationAuthorized, false); assert.equal(manifest.profileReadOrCopied, false); assert.equal(manifest.installed, false);
  const proof = auditLocalModelDisplayName(repository, beforeRoot); assert.deepEqual(manifest.proof, proof);
  assert.deepEqual(auditLocalModelDisplayName(compiledRoot, beforeRoot), proof, "Compiled source tree no longer matches the reviewed repair");
  const before = programInventory(baseRoot), after = programInventory(candidateRoot); assertBase(before, proof);
  assert.deepEqual(before, manifest.baseInventory); assert.deepEqual(after, manifest.candidateInventory); verifyProgramDelta(before, after);
  const inputs = compiledInputs(); assert.deepEqual(publicCompiled(inputs), manifest.compiledInventory);
  const { asar, resedit, fuses } = dependencies(); const comparison = compareArchive(asar, inputs);
  for (const [field, value] of Object.entries(comparison)) assert.equal(manifest[field], value);
  const beforeExe = fs.readFileSync(path.join(baseRoot, "心影Pro.exe")), beforeHeader = sha256(asar.getRawHeader(path.join(baseRoot, "resources/app.asar")).headerString);
  const afterHeader = sha256(asar.getRawHeader(path.join(candidateRoot, "resources/app.asar")).headerString);
  const patched = patchIntegrityBytes(beforeExe, integrity(resedit, beforeExe, beforeHeader), beforeHeader, afterHeader);
  assert(patched.bytes.equals(fs.readFileSync(path.join(candidateRoot, "心影Pro.exe"))), "Candidate executable differs outside its reviewed ASAR-integrity resource");
  assert.deepEqual(await fuses.getCurrentFuseWire(path.join(baseRoot, "心影Pro.exe")), await fuses.getCurrentFuseWire(path.join(candidateRoot, "心影Pro.exe")));
  integrity(resedit, patched.bytes, afterHeader);
  return { verified: true, kind: manifest.kind, version: manifest.version, manifestPath, manifestSha256: hashFile(manifestPath), candidateRoot,
    programFiles: after.length, changedProgramFiles: changedProgramPaths, ...comparison, sourceInventorySha256: proof.currentSourceInventorySha256,
    localReplacementAuthorized: true, publicationAuthorized: false, installed: false, launched: false, profileReadOrCopied: false, generations: 0, uploads: 0 };
}
if (process.argv[1] && path.resolve(process.argv[1]) === script) {
  try {
    assert.equal(process.argv.length, 3); const action = process.argv[2];
    assert(["--inspect-base", "--propose", "--build", "--verify"].includes(action));
    const report = action === "--inspect-base" ? inspectBase() : action === "--propose" ? proposeLocalModelDisplayName(repository, beforeRoot, inspectBase()) : action === "--build" ? await buildCandidate() : await verifyCandidate();
    console.log(JSON.stringify(report, null, 2));
  } catch (error) { console.error(error.stack); process.exitCode = 1; }
}
