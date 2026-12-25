import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { Readable } from "node:stream";
import { finished } from "node:stream/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

export const sourceRoot = "C:\\Users\\liam\\Documents\\Seedance导演\\xinying-director";
export const compiledRoot = "C:\\Users\\liam\\.codex\\worktrees\\release-1.0.6-verify\\xinying-director";
export const installRoot = "C:\\Users\\liam\\AppData\\Local\\Programs\\xinying-director";
export const artifactRoot = path.join(sourceRoot, "artifacts/material-detail-local-replacement-20261217");
export const candidateRoot = path.join(artifactRoot, "candidate");
export const manifestPath = path.join(artifactRoot, "build-manifest.json");
const script = fileURLToPath(import.meta.url);
const baseArchive = path.join(installRoot, "resources/app.asar");
const baseExe = path.join(installRoot, "心影Pro.exe");
const snapshotArchive = path.join(artifactRoot, "base/app.asar");
const snapshotExe = path.join(artifactRoot, "base/心影Pro.exe");
const candidateArchive = path.join(candidateRoot, "resources/app.asar");
const candidateExe = path.join(candidateRoot, "心影Pro.exe");
export const baseAsarSha256 = "2a39dd580ae33a30c9947f79624d45bce8612fad0ebef3a0b7caf09f9e092ff7";
export const sourceInventorySha256 = "1866b196b95b76698cb5464f0795e16dfe57047d30c5752683e04d01d7875a6f";
const mainNames = ["uploaded-material", "request-contract", "service", "native-material-constraints"];
const mainEntries = mainNames.flatMap(name => [`.js`, `.js.map`].map(ext => `dist-electron/main/official-mcp/${name}${ext}`));
const forbidden = new Set(["profile", "profiles", "user-data", "userdata", "session-data", ".codex", "auth.json", "cookies", "cookies-journal", "login data", "web data", "local state", "xinying.sqlite3", "xinying.sqlite3-wal", "xinying.sqlite3-shm"]);
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const hashFile = file => {
  const digest = createHash("sha256"), buffer = Buffer.allocUnsafe(1024 * 1024), handle = fs.openSync(file, "r");
  try { for (;;) { const count = fs.readSync(handle, buffer, 0, buffer.length, null); if (!count) break; digest.update(buffer.subarray(0, count)); } }
  finally { fs.closeSync(handle); }
  return digest.digest("hex");
};
const normalized = name => name.replaceAll("\\", "/").replace(/^\/+/, "");

export function assertSafeEntry(name) {
  assert(typeof name === "string" && name.length > 0 && name.length < 4096 && !/[\\:\u0000-\u001f]/.test(name)
    && !name.startsWith("/") && path.posix.normalize(name) === name, "Unsafe program archive path");
  assert(!name.split("/").some(part => !part || part === "." || part === ".." || /[. ]$/.test(part)
    || forbidden.has(part.toLowerCase()) || /^native-acceptance-/i.test(part)), "Profile/ambiguous archive path rejected before reading");
  return name;
}
function ordinary(file, directory = false) {
  const stat = fs.lstatSync(file);
  assert(!stat.isSymbolicLink() && (directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1), "Nonordinary program target");
  assert.equal(fs.realpathSync(file).toLowerCase(), path.resolve(file).toLowerCase(), "Linked program ancestor");
  return stat;
}
function ancestors(file, directory = false) {
  const absolute = path.resolve(file), root = path.parse(absolute).root; ordinary(root, true);
  let next = root; const parts = path.relative(root, absolute).split(path.sep);
  parts.forEach((part, index) => { next = path.join(next, part); ordinary(next, index < parts.length - 1 || directory); });
}
function child(root, name) {
  assertSafeEntry(name); const result = path.resolve(root, ...name.split("/"));
  assert(result.toLowerCase().startsWith(path.resolve(root).toLowerCase() + path.sep), "Program path escaped fixed root");
  return result;
}
function walk(root) {
  ancestors(root, true); const result = [];
  const visit = directory => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path.join(directory, entry.name), name = normalized(path.relative(root, file)); assertSafeEntry(name);
      assert(!entry.isSymbolicLink(), "Linked package file rejected"); ordinary(file, entry.isDirectory());
      if (entry.isDirectory()) visit(file); else result.push({ path: name, file, bytes: fs.statSync(file).size });
    }
  }; visit(root); return result;
}
function dependencies() {
  const require = createRequire(path.join(compiledRoot, "package.json"));
  const asar = require("@electron/asar"), resedit = require("resedit"), fuses = require("@electron/fuses");
  assert.equal(typeof asar.createPackageFromStreams, "function", "Reviewed ASAR streams API required");
  return { asar, resedit, fuses };
}
function entryRecords(asar, archive) {
  const seen = new Set();
  return asar.listPackage(archive).map(raw => {
    const name = assertSafeEntry(normalized(raw)), key = name.toLowerCase(); assert(!seen.has(key), "Case-colliding archive entry"); seen.add(key);
    const stat = asar.statFile(archive, path.normalize(name), false);
    assert(!stat.link && !stat.executable, "Symlink/executable header metadata cannot be silently changed on Windows");
    return { path: name, type: stat.files ? "directory" : "file", unpacked: Boolean(stat.unpacked), executable: Boolean(stat.executable), bytes: stat.size ?? 0 };
  });
}
function oldBytes(asar, name, record) {
  if (record.unpacked) { const file = child(`${baseArchive}.unpacked`, name); ancestors(file); return fs.readFileSync(file); }
  return asar.extractFile(snapshotArchive, path.normalize(name), false);
}
function resourceEntries(resedit, bytes) {
  const exe = resedit.NtExecutable.from(bytes); return resedit.NtExecutableResource.from(exe).entries;
}
const resourceRecord = entry => ({ type: entry.type, id: entry.id, lang: entry.lang, codepage: entry.codepage, sha256: sha(Buffer.from(entry.bin)) });
function integrityEntry(resedit, bytes, expected) {
  const entries = resourceEntries(resedit, bytes), matches = entries.filter(entry => entry.type === "INTEGRITY" && entry.id === "ELECTRONASAR");
  assert.equal(matches.length, 1, "Exactly one existing Electron ASAR integrity resource required");
  const value = JSON.parse(Buffer.from(matches[0].bin).toString("utf8"));
  assert.deepEqual(value, [{ file: "resources\\app.asar", alg: "SHA256", value: expected }], "Original executable integrity target/header hash differs");
  return { entries, bin: Buffer.from(matches[0].bin) };
}
export function patchIntegrityBytes(original, resource, oldHash, newHash) {
  assert(Buffer.isBuffer(original) && Buffer.isBuffer(resource));
  assert(/^[a-f0-9]{64}$/.test(oldHash) && /^[a-f0-9]{64}$/.test(newHash) && oldHash !== newHash, "Distinct canonical header hashes required");
  assert(original.length > 512 && original.toString("ascii", 0, 2) === "MZ", "PE executable required");
  const pe = original.readUInt32LE(60); assert(pe >= 64 && pe + 264 < original.length && original.readUInt32LE(pe) === 0x4550);
  assert.equal(original.readUInt16LE(pe + 4), 0x8664, "Exact x64 PE target required");
  const sections = original.readUInt16LE(pe + 6), optionalSize = original.readUInt16LE(pe + 20), optional = pe + 24;
  assert.equal(original.readUInt16LE(optional), 0x20b, "PE32+ target required");
  assert(sections > 0 && sections <= 96 && optionalSize >= 152 && optional + optionalSize + 40 * sections <= original.length);
  assert.equal(original.readUInt32LE(optional + 112 + 8 * 4), 0, "Signed executable must not be modified");
  assert.equal(original.readUInt32LE(optional + 112 + 8 * 4 + 4), 0, "Certificate table must be absent");
  const resourceSections = [];
  for (let i = 0; i < sections; i++) {
    const at = optional + optionalSize + 40 * i, label = original.toString("ascii", at, at + 8).replace(/\0.*$/, "");
    if (label === ".rsrc") resourceSections.push({ start: original.readUInt32LE(at + 20), size: original.readUInt32LE(at + 16) });
  }
  assert.equal(resourceSections.length, 1, "Unique PE resource section required");
  const occurrence = original.indexOf(resource); assert(occurrence >= 0 && original.indexOf(resource, occurrence + 1) === -1, "Integrity resource bytes must be unique");
  const range = resourceSections[0]; assert(occurrence >= range.start && occurrence + resource.length <= range.start + range.size && range.start + range.size <= original.length, "Integrity bytes outside resource section");
  const within = resource.indexOf(oldHash); assert(within >= 0 && resource.indexOf(oldHash, within + 1) === -1, "Exactly one header hash in the integrity resource required");
  const offset = occurrence + within, output = Buffer.from(original); output.write(newHash, offset, 64, "ascii");
  assert(original.subarray(0, offset).equals(output.subarray(0, offset)) && original.subarray(offset + 64).equals(output.subarray(offset + 64)), "Non-integrity executable byte changed");
  return { bytes: output, offset, length: 64, oldHeaderSha256: oldHash, newHeaderSha256: newHash, allOtherBytesIdentical: true };
}
async function sourceProof() {
  const module = await import(pathToFileURL(path.join(sourceRoot, "scripts/qa/material-detail-transition-20261217.mjs")).href);
  for (const root of [sourceRoot, compiledRoot]) {
    const proof = module.auditMaterialDetailBusinessTransition(root);
    assert.equal(proof.currentSourceInventorySha256, sourceInventorySha256); assert.equal(proof.currentSourceFiles, 542);
    assert.equal(proof.publicationAuthorized, false); assert.equal(proof.localReplacementAuthorized, false);
  }
  return { sourceInventorySha256, sourceFiles: 542, historicalProofUnchanged: true };
}
function compiledInputs() {
  const dist = walk(path.join(compiledRoot, "dist")).map(item => ({ ...item, path: `dist/${item.path}` }));
  assert(dist.length > 0 && dist.some(item => item.path === "dist/index.html"));
  const main = mainEntries.map(name => { const file = child(compiledRoot, name); ancestors(file); return { path: name, file, bytes: fs.statSync(file).size }; });
  return [...dist, ...main].map(item => ({ ...item, sha256: hashFile(item.file) }));
}
function publicCompiled(items) { return items.map(({ path: name, bytes, sha256 }) => ({ path: name, bytes, sha256 })).sort((a, b) => a.path.localeCompare(b.path)); }
function externalRuntimeInventory() {
  return walk(installRoot).filter(item => !["resources/app.asar", "心影Pro.exe"].includes(item.path)).map(item => {
    if (item.path.toLowerCase() === "debug.log") return { path: item.path, bytes: item.bytes, contentRead: false };
    return { path: item.path, bytes: item.bytes, sha256: hashFile(item.file) };
  });
}
function assertMetadata(asar, archive) {
  const bytes = asar.extractFile(archive, "package.json"), metadata = JSON.parse(bytes.toString("utf8"));
  assert.equal(metadata.name, "xinying-director"); assert.equal(metadata.version, "1.0.9"); assert.equal(metadata.main, "dist-electron/main/main.js");
  assert(!Object.keys(metadata).some(key => /preview|synthetic|fixture|validation/i.test(key)), "Normal production startup metadata required");
  return sha(bytes);
}
async function compareCandidate(asar, inputs) {
  const before = entryRecords(asar, snapshotArchive), after = entryRecords(asar, candidateArchive), inputMap = new Map(inputs.map(item => [item.path, item]));
  const expected = new Map(before.filter(item => item.type === "directory" || !item.path.startsWith("dist/")).map(item => [item.path, item]));
  for (const item of inputs) {
    const old = expected.get(item.path); assert(!old || old.type === "file" && !old.unpacked, "Compiled target cannot replace unpacked/link/directory");
    expected.set(item.path, { path: item.path, type: "file", bytes: item.bytes, unpacked: false, executable: false });
  }
  assert.deepEqual([...expected.keys()].sort(), after.map(item => item.path).sort(), "Unexpected archive entry addition or deletion");
  const unchangedEntries = [], changedEntries = [];
  for (const item of after) {
    assert.deepEqual(item, expected.get(item.path), `Archive flags/size differ: ${item.path}`);
    if (item.type === "directory") { unchangedEntries.push(item); continue; }
    const bytes = asar.extractFile(candidateArchive, path.normalize(item.path), false), hash = sha(bytes), replacement = inputMap.get(item.path);
    if (replacement) {
      assert.equal(hash, replacement.sha256, `Compiled candidate differs: ${item.path}`);
      const old = before.find(value => value.path === item.path);
      const previous = old?.type === "file" ? sha(oldBytes(asar, item.path, old)) : null;
      if (previous !== hash) changedEntries.push({ path: item.path, oldSha256: previous, newSha256: hash, bytes: bytes.length });
      else unchangedEntries.push({ ...item, sha256: hash });
    } else {
      assert.equal(hash, sha(oldBytes(asar, item.path, item)), `Unlisted archive byte changed: ${item.path}`);
      unchangedEntries.push({ ...item, sha256: hash });
    }
  }
  for (const item of before.filter(item => item.type === "file" && item.path.startsWith("dist/") && !inputMap.has(item.path)))
    changedEntries.push({ path: item.path, oldSha256: sha(oldBytes(asar, item.path, item)), newSha256: null, bytes: item.bytes });
  assert.equal(assertMetadata(asar, snapshotArchive), assertMetadata(asar, candidateArchive), "Package metadata changed");
  return { unchangedEntries, changedEntries, nativeUnpackedEntriesVerified: after.filter(item => item.type === "file" && item.unpacked).length };
}
export async function buildCandidate() {
  assert.equal(process.platform, "win32"); assert.equal(process.arch, "x64");
  ancestors(installRoot, true); ancestors(compiledRoot, true); ancestors(path.join(sourceRoot, "artifacts"), true);
  assert(!fs.existsSync(candidateRoot) && !fs.existsSync(manifestPath) && !fs.existsSync(path.dirname(snapshotArchive)), "Fresh candidate/base/evidence required; no overwrite");
  const proof = await sourceProof(), { asar, resedit, fuses } = dependencies();
  ancestors(baseArchive); ancestors(baseExe); assert.equal(hashFile(baseArchive), baseAsarSha256, "Installed base ASAR changed");
  const oldExe = fs.readFileSync(baseExe), exeBaseSha256 = sha(oldExe), oldHeader = sha(asar.getRawHeader(baseArchive).headerString);
  const integrity = integrityEntry(resedit, oldExe, oldHeader), fusesBefore = await fuses.getCurrentFuseWire(baseExe);
  const inputs = compiledInputs(), externalRuntimeFiles = externalRuntimeInventory();
  fs.mkdirSync(path.dirname(snapshotArchive), { recursive: true });
  fs.copyFileSync(baseArchive, snapshotArchive, fs.constants.COPYFILE_EXCL); fs.writeFileSync(snapshotExe, oldExe, { flag: "wx" });
  assert.equal(hashFile(snapshotArchive), baseAsarSha256); assert.equal(hashFile(snapshotExe), exeBaseSha256);
  const records = entryRecords(asar, snapshotArchive), replacements = new Map(inputs.map(item => [item.path, item]));
  const selected = records.filter(item => item.type === "directory" || !item.path.startsWith("dist/"));
  const names = new Set(selected.map(item => item.path));
  for (const input of inputs) if (!names.has(input.path)) selected.push({ path: input.path, type: "file", bytes: input.bytes, unpacked: false, executable: false });
  const streams = selected.map(item => {
    if (item.type === "directory") return { path: path.normalize(item.path), type: "directory", unpacked: item.unpacked };
    const replacement = replacements.get(item.path);
    assert(!replacement || !item.unpacked, "No replacement of native/unpacked input");
    return { path: path.normalize(item.path), type: "file", unpacked: item.unpacked,
      stat: { size: replacement?.bytes ?? item.bytes, mode: 0o100644 },
      streamGenerator: () => replacement ? fs.createReadStream(replacement.file) : Readable.from(oldBytes(asar, item.path, item)) };
  });
  fs.mkdirSync(path.dirname(candidateArchive), { recursive: true });
  const archiveStream = await asar.createPackageFromStreams(candidateArchive, streams); await finished(archiveStream);
  const newHeader = sha(asar.getRawHeader(candidateArchive).headerString), patched = patchIntegrityBytes(oldExe, integrity.bin, oldHeader, newHeader);
  fs.writeFileSync(candidateExe, patched.bytes, { flag: "wx" });
  const afterIntegrity = integrityEntry(resedit, patched.bytes, newHeader), fusesAfter = await fuses.getCurrentFuseWire(candidateExe);
  assert.deepEqual(fusesAfter, fusesBefore, "Executable fuses changed");
  assert.deepEqual(integrity.entries.filter(item => !(item.type === "INTEGRITY" && item.id === "ELECTRONASAR")).map(resourceRecord),
    afterIntegrity.entries.filter(item => !(item.type === "INTEGRITY" && item.id === "ELECTRONASAR")).map(resourceRecord), "Other executable resource changed");
  const comparison = await compareCandidate(asar, inputs);
  assert.deepEqual(publicCompiled(compiledInputs()), publicCompiled(inputs), "Compiled input changed during build");
  assert.equal(hashFile(baseArchive), baseAsarSha256); assert.equal(hashFile(baseExe), exeBaseSha256);
  assert.deepEqual(externalRuntimeInventory(), externalRuntimeFiles, "Non-target installed runtime changed during build"); await sourceProof();
  const manifest = { schemaVersion: 1, kind: "material-detail-local-replacement-20261217", builtAt: new Date().toISOString(), version: "1.0.9",
    sourceRoot, compiledRoot, installRoot, candidateRoot, candidateArchive, candidateExe, snapshotArchive, snapshotExe,
    builderSha256: hashFile(script), ...proof, baseAsarSha256, baseExeSha256: exeBaseSha256,
    asarSha256: hashFile(candidateArchive), exeSha256: hashFile(candidateExe), compiledFiles: publicCompiled(inputs), ...comparison,
    files: [{ path: "心影Pro.exe", previousSha256: exeBaseSha256, sha256: hashFile(candidateExe) },
      { path: "resources/app.asar", previousSha256: baseAsarSha256, sha256: hashFile(candidateArchive) }],
    externalRuntimeFiles, exeIntegrityPatch: { offset: patched.offset, length: 64, oldHeaderSha256: oldHeader, newHeaderSha256: newHeader,
      allOtherBytesIdentical: true, otherResourcesIdentical: true, fusesBefore, fusesAfter },
    authorization: { userRequest: "替换我检查下", localReplacementAuthorized: true, publicationAuthorized: false,
      allowedDeploymentFiles: ["心影Pro.exe", "resources/app.asar"], versionChangeAuthorized: false },
    localReplacementAuthorized: true, publicationAuthorized: false, profileReadOrCopied: false, installed: false, executableLaunched: false,
    realGenerations: 0, uploads: 0, securitySettingsChanged: false, runtimeOrVisualAcceptance: false, macTested: false };
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", { flag: "wx" });
  return verifyCandidate();
}
export async function verifyCandidate() {
  ancestors(manifestPath); const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  assert.equal(manifest.kind, "material-detail-local-replacement-20261217"); assert.equal(manifest.builderSha256, hashFile(script));
  for (const [key, value] of Object.entries({ sourceRoot, compiledRoot, installRoot, candidateRoot, candidateArchive, candidateExe, snapshotArchive, snapshotExe,
    sourceInventorySha256, baseAsarSha256 })) assert.equal(manifest[key], value, `Fixed candidate identity changed: ${key}`);
  assert.equal(manifest.version, "1.0.9"); assert.equal(manifest.localReplacementAuthorized, true); assert.equal(manifest.publicationAuthorized, false);
  assert.deepEqual(manifest.authorization, { userRequest: "替换我检查下", localReplacementAuthorized: true, publicationAuthorized: false,
    allowedDeploymentFiles: ["心影Pro.exe", "resources/app.asar"], versionChangeAuthorized: false });
  await sourceProof(); const { asar, resedit, fuses } = dependencies(), inputs = compiledInputs();
  assert.deepEqual(publicCompiled(inputs), manifest.compiledFiles); assert.equal(hashFile(snapshotArchive), baseAsarSha256);
  assert.equal(hashFile(snapshotExe), manifest.baseExeSha256); assert.equal(hashFile(candidateArchive), manifest.asarSha256); assert.equal(hashFile(candidateExe), manifest.exeSha256);
  assert.deepEqual(manifest.files, [{ path: "心影Pro.exe", previousSha256: manifest.baseExeSha256, sha256: manifest.exeSha256 },
    { path: "resources/app.asar", previousSha256: baseAsarSha256, sha256: manifest.asarSha256 }]);
  const oldExe = fs.readFileSync(snapshotExe), oldHeader = sha(asar.getRawHeader(snapshotArchive).headerString), newHeader = sha(asar.getRawHeader(candidateArchive).headerString);
  const originalIntegrity = integrityEntry(resedit, oldExe, oldHeader), patch = patchIntegrityBytes(oldExe, originalIntegrity.bin, oldHeader, newHeader);
  assert(patch.bytes.equals(fs.readFileSync(candidateExe)), "Candidate EXE differs outside the one reviewed integrity window");
  integrityEntry(resedit, patch.bytes, newHeader);
  assert.deepEqual(await fuses.getCurrentFuseWire(candidateExe), manifest.exeIntegrityPatch.fusesBefore);
  assert.deepEqual(manifest.exeIntegrityPatch.fusesBefore, manifest.exeIntegrityPatch.fusesAfter);
  const comparison = await compareCandidate(asar, inputs);
  for (const key of Object.keys(comparison)) assert.deepEqual(comparison[key], manifest[key], `Candidate verification record changed: ${key}`);
  assert.deepEqual(externalRuntimeInventory(), manifest.externalRuntimeFiles, "External installed runtime differs; never copy the candidate native files");
  return { verified: true, manifestPath, manifestSha256: hashFile(manifestPath), candidateRoot, installRoot, version: "1.0.9", sourceInventorySha256,
    asarSha256: manifest.asarSha256, exeSha256: manifest.exeSha256, changedArchiveEntries: comparison.changedEntries.length,
    unchangedArchiveEntries: comparison.unchangedEntries.length, unchangedEntriesVerified: comparison.unchangedEntries.length,
    nativeUnpackedEntriesVerified: comparison.nativeUnpackedEntriesVerified,
    localReplacementAuthorized: true, publicationAuthorized: false, installed: false, executableLaunched: false, profileReadOrCopied: false };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    assert.deepEqual(process.argv.slice(2).length, 1); const action = process.argv[2];
    assert(["--build", "--verify", "--manifest"].includes(action), "Use --build, --verify or --manifest; no installation/launch action exists");
    console.log(JSON.stringify(action === "--build" ? await buildCandidate() : await verifyCandidate(), null, 2));
  } catch (error) { console.error(error.stack); process.exitCode = 1; }
}
