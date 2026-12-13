import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export function selectRuntimeAuditPaths(argv = []) {
  assert(argv.filter(value => value === "--models-adaptation").length <= 1, "Select the fixed model adaptation audit at most once");
  const folder = argv.includes("--models-adaptation") ? "local-models-adaptation-replacement-20261214" : "local-models-covers-replacement-20261214";
  return Object.freeze({
    repositoryRoot: repository,
    sourceRoot: path.join(repository, "test-results", folder, "win-unpacked"),
    installRoot: "C:\\Users\\liam\\AppData\\Local\\Programs\\xinying-director",
    manifestPath: path.join(repository, "test-results", folder, "normal-package-manifest.json"),
    evidenceRoot: path.join(repository, "artifacts", folder),
  });
}
export const runtimeAuditPaths = selectRuntimeAuditPaths(process.argv.slice(2));
const deploy = new Set(["心影pro.exe", "resources/app.asar"]);
const markers = new Set(["version", "resources/default_app.asar"]);
const installOnly = new Set(["uninstall 心影pro.exe", "resources/app-update.yml", "resources/elevate.exe", "debug.log"]);
const sensitiveParts = new Set(["profile", "profiles", "user-data", "userdata", "session-data", ".codex", "codex-profile", "dsh-profile", "ui-validation-profile", "models-covers-validation-profile-20261214", "xinying-pro-pure-mcp-local-preview", "cookies", "cookies-journal", "local state", "login data", "web data", "auth.json", "xinying.sqlite3", "xinying.sqlite3-wal", "xinying.sqlite3-shm"]);
const same = (a, b) => process.platform === "win32" ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b);
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const relative = file => path.relative(repository, file).split(path.sep).join("/");
const validHash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
function safeRelative(name) {
  assert(typeof name === "string" && name && !/[\\:\u0000-\u001f]/.test(name) && !name.startsWith("/") && path.posix.normalize(name) === name, "Runtime manifest contains an unsafe path");
  assert(!name.split("/").some(part => !part || part === "." || part === ".." || /[. ]$/.test(part)), "Runtime path contains an ambiguous segment");
  assert(!name.split("/").some(part => sensitiveParts.has(part.toLowerCase()) || /^native-acceptance-/i.test(part)), "Profile/credential/database entry rejected before reading content");
  return name.toLowerCase();
}
function ordinary(file, directory = false) {
  const stat = fs.lstatSync(file);
  assert(!stat.isSymbolicLink() && (directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1), "Runtime path is not an ordinary unlinked file/directory");
  assert(same(fs.realpathSync(file), file), "Runtime path resolves through a link");
  return stat;
}
export function assertOrdinaryAncestors(file, directory = true) {
  const absolute = path.resolve(file), base = path.parse(absolute).root;
  let current = base; ordinary(base, true);
  const parts = path.relative(base, absolute).split(path.sep).filter(Boolean);
  parts.forEach((part, index) => { current = path.join(current, part); ordinary(current, index !== parts.length - 1 || directory); });
}
/** Metadata-only first pass; no bytes are read until BOTH complete inventories
 * are privacy-screened and all extra/missing paths have been rejected. */
export function indexRuntimeFiles(root) {
  root = path.resolve(root); assertOrdinaryAncestors(root, true);
  const files = [], names = new Set();
  const walk = directory => {
    ordinary(directory, true);
    for (const entry of fs.readdirSync(directory).sort()) {
      const file = path.join(directory, entry), name = path.relative(root, file).split(path.sep).join("/"), key = safeRelative(name);
      const stat = fs.lstatSync(file);
      assert(!stat.isSymbolicLink(), "Runtime link rejected before descent");
      if (stat.isDirectory()) walk(file);
      else {
        ordinary(file); assert(!names.has(key), "Runtime file case-collision rejected"); names.add(key);
        files.push({ path: name, bytes: stat.size, absolutePath: file, dev: stat.dev, ino: stat.ino, mtimeMs: stat.mtimeMs });
      }
    }
  };
  walk(root); return files.sort((a, b) => a.path.localeCompare(b.path));
}
const canonical = files => [...files].map(item => ({ path: item.path, bytes: item.bytes, sha256: item.sha256 })).sort((a, b) => a.path.localeCompare(b.path));
export function runtimeMetadataUnchanged(before, after) {
  const project = files => files.filter(item => item.path.toLowerCase() !== "debug.log").map(({ path: name, bytes, dev, ino, mtimeMs }) => ({ path: name, bytes, dev, ino, mtimeMs })).sort((a, b) => a.path.localeCompare(b.path));
  return JSON.stringify(project(before)) === JSON.stringify(project(after));
}
function mapFiles(files) {
  assert(Array.isArray(files), "Runtime inventory must be an array"); const result = new Map();
  for (const item of files) { const key = safeRelative(item.path); assert(!result.has(key), "Duplicate runtime manifest entry"); assert(Number.isSafeInteger(item.bytes) && item.bytes >= 0, "Invalid runtime byte length"); result.set(key, item); }
  return result;
}
export function validateRuntimeMetadata(sourceFiles, installedFiles, manifest) {
  const source = mapFiles(sourceFiles), installed = mapFiles(installedFiles), declared = mapFiles(manifest.files);
  assert.deepEqual([...source.keys()].sort(), [...declared.keys()].sort(), "Candidate inventory differs from its current normal-package manifest");
  assert(source.has("心影pro.exe") && source.has("resources/app.asar") && installed.has("心影pro.exe") && installed.has("resources/app.asar"), "Both deployment files must already exist as ordinary files");
  assert(!source.has("debug.log"), "Candidate must never contain an application debug log");
  for (const [key, item] of source) { assert.equal(item.bytes, declared.get(key).bytes, "Candidate size changed after package verification"); assert(installed.has(key) || markers.has(key), `Installed runtime is missing: ${item.path}`); }
  for (const [key, item] of installed) assert(source.has(key) || installOnly.has(key) || markers.has(key), `Unreviewed installed-only file rejected before reading content: ${item.path}`);
}
export async function hashIndexedRuntime(files, { installed = false } = {}) {
  const results = [];
  for (const item of files) {
    if (installed && item.path.toLowerCase() === "debug.log") { results.push({ path: item.path, bytes: item.bytes, sha256: null, contentRead: false, preserved: true, reason: "Installed debug log is metadata-only and never opened" }); continue; }
    const before = ordinary(item.absolutePath);
    assert(before.dev === item.dev && before.ino === item.ino && before.size === item.bytes && before.mtimeMs === item.mtimeMs, "Runtime changed after metadata indexing");
    const handle = await fs.promises.open(item.absolutePath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    try {
      const opened = await handle.stat(); assert(opened.dev === before.dev && opened.ino === before.ino && opened.size === before.size, "Runtime changed before hashing; no content read");
      const digest = createHash("sha256"), chunk = Buffer.allocUnsafe(1024 * 1024); let length = 0;
      for (;;) { const { bytesRead } = await handle.read(chunk, 0, chunk.length, null); if (!bytesRead) break; length += bytesRead; assert(length <= before.size, "Runtime grew during hashing"); digest.update(chunk.subarray(0, bytesRead)); }
      const after = await handle.stat(), current = ordinary(item.absolutePath);
      assert(length === before.size && after.size === before.size && after.mtimeMs === before.mtimeMs && current.dev === before.dev && current.ino === before.ino && current.mtimeMs === before.mtimeMs, "Runtime changed while hashing");
      results.push({ path: item.path, bytes: item.bytes, sha256: digest.digest("hex") });
    } finally { await handle.close(); }
  }
  return results;
}
export function compareRuntimeInventories(sourceFiles, installedFiles, manifest) {
  validateRuntimeMetadata(sourceFiles, installedFiles, manifest);
  const source = mapFiles(sourceFiles), installed = mapFiles(installedFiles), declared = mapFiles(manifest.files);
  for (const [key, item] of source) { assert(validHash(item.sha256)); assert.equal(item.sha256, declared.get(key).sha256, `Candidate content changed since verification: ${item.path}`); }
  for (const [key, item] of installed) assert(key === "debug.log" ? item.sha256 === null : validHash(item.sha256), "Installed runtime hash missing outside the unread debug log");
  const unexpectedDifferences = [], allowedDeploymentDifferences = [], matched = [], ignoredNonDeployMarkers = [], preservedInstalledOnly = [];
  for (const [key, item] of source) {
    const old = installed.get(key);
    if (markers.has(key)) { ignoredNonDeployMarkers.push({ path: item.path, sourceSha256: item.sha256, installedSha256: old?.sha256 ?? null }); continue; }
    assert(old && validHash(old.sha256), "Runtime content hash is missing");
    if (deploy.has(key)) { if (old.sha256 !== item.sha256) allowedDeploymentDifferences.push({ path: item.path, sourceSha256: item.sha256, installedSha256: old.sha256 }); }
    else if (old.sha256 !== item.sha256 || old.bytes !== item.bytes) unexpectedDifferences.push(item.path);
    else matched.push(item.path);
  }
  for (const [key, item] of installed) if (!source.has(key)) {
    if (markers.has(key)) ignoredNonDeployMarkers.push({ path: item.path, sourceSha256: null, installedSha256: item.sha256 });
    else preservedInstalledOnly.push(item.path);
  }
  assert.equal(unexpectedDifferences.length, 0, `Non-deployment runtime differences: ${unexpectedDifferences.join(", ")}`);
  assert.equal(source.get("心影pro.exe").sha256, manifest.exeSha256); assert.equal(source.get("resources/app.asar").sha256, manifest.asarSha256);
  return { allOtherRuntimeFilesIdentical: true, unexpectedDifferences, allowedDeploymentDifferences, matchedRuntimeFiles: matched.length, ignoredNonDeployMarkers, preservedInstalledOnly };
}

/** Fixed roots only. Writes one wx report in a NEW evidence run; never modifies
 * a program file, starts/stops an app, reads a profile, or installs anything. */
export async function auditModelsCoversRuntime() {
  const locations = runtimeAuditPaths;
  assert.equal(process.platform, "win32", "This local deployment audit is Windows-only");
  assertOrdinaryAncestors(path.dirname(locations.evidenceRoot), true); assertOrdinaryAncestors(locations.manifestPath, false);
  const manifestBytes = fs.readFileSync(locations.manifestPath), manifest = JSON.parse(manifestBytes.toString("utf8"));
  const packageJson = JSON.parse(fs.readFileSync(path.join(repository, "package.json"), "utf8"));
  assert.equal(manifest.kind, "normal-models-covers-local-package"); assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.staticChecksPassed, true); assert.equal(manifest.normalUserDataProfile, true); assert.equal(manifest.previewBootstrap, false);
  assert.equal(manifest.sourceInputsUnchanged, true); assert.equal(manifest.profileReadOrCopied, false); assert.equal(manifest.installed, false); assert.equal(manifest.published, false);
  assert.equal(manifest.appId, "com.liambao.xinyingdirector"); assert.equal(manifest.productName, "心影Pro"); assert.equal(manifest.main, "dist-electron/main/main.js"); assert.equal(manifest.version, packageJson.version);
  assert(same(manifest.sourceRoot, repository)); assert.equal(manifest.output, path.relative(repository, path.dirname(locations.sourceRoot)).split(path.sep).join("/"));
  assert(validHash(manifest.exeSha256) && validHash(manifest.asarSha256));
  const build = await import("./build-models-covers-replacement.mjs");
  const currentInputs = build.captureSourceInputs(repository); assert(build.frozenInputsUnchanged(manifest.sourceInputs, currentInputs), "Source/compiled/build inventory changed since package verification");
  assert(manifest.buildProof && /^artifacts\/models-covers-normal-build-[A-Za-z0-9]+\/build-report\.json$/.test(manifest.buildProof.reportPath) && validHash(manifest.buildProof.reportSha256), "Invalid frozen normal build proof");
  const proofPath = path.join(repository, manifest.buildProof.reportPath); assertOrdinaryAncestors(proofPath, false);
  const proofBytes = fs.readFileSync(proofPath); assert.equal(hash(proofBytes), manifest.buildProof.reportSha256, "Normal build proof changed");
  build.assertBuildProof({ proof: { schemaVersion: 1, kind: "normal-models-covers-build-proof", output: manifest.output, ...manifest.buildProof }, report: JSON.parse(proofBytes.toString("utf8")), reportBytes: proofBytes, currentInputs });
  const expectedRuntimeFiles = canonical(manifest.files.filter(item => !deploy.has(item.path.toLowerCase())));
  assert.deepEqual(canonical(manifest.runtimeFiles), expectedRuntimeFiles, "Normal manifest runtime inventory is incomplete");
  const sourceIndex = indexRuntimeFiles(locations.sourceRoot), installedIndex = indexRuntimeFiles(locations.installRoot);
  validateRuntimeMetadata(sourceIndex, installedIndex, manifest);
  const sourceFiles = await hashIndexedRuntime(sourceIndex), installedFiles = await hashIndexedRuntime(installedIndex, { installed: true });
  const comparison = compareRuntimeInventories(sourceFiles, installedFiles, manifest);
  const finalSourceIndex = indexRuntimeFiles(locations.sourceRoot), finalInstalledIndex = indexRuntimeFiles(locations.installRoot);
  validateRuntimeMetadata(finalSourceIndex, finalInstalledIndex, manifest);
  assert(runtimeMetadataUnchanged(sourceIndex, finalSourceIndex) && runtimeMetadataUnchanged(installedIndex, finalInstalledIndex), "Program inventory or content metadata changed during the runtime audit");
  assert.equal(hash(fs.readFileSync(locations.manifestPath)), hash(manifestBytes), "Package manifest changed during runtime audit");
  assert(build.frozenInputsUnchanged(manifest.sourceInputs, build.captureSourceInputs(repository)), "Source/compiled inventory changed during runtime audit");
  try { fs.mkdirSync(locations.evidenceRoot, { mode: 0o700 }); } catch (error) { if (error.code !== "EEXIST") throw error; }
  assertOrdinaryAncestors(locations.evidenceRoot, true);
  const run = fs.mkdtempSync(path.join(locations.evidenceRoot, "runtime-audit-")); ordinary(run, true);
  const reportFile = path.join(run, "independent-runtime-comparison.json");
  const find = (files, key) => files.find(item => item.path.toLowerCase() === key).sha256;
  const report = { schemaVersion: 1, kind: "fresh-models-covers-program-runtime-comparison", checkedAt: new Date().toISOString(),
    repositoryRoot: repository, sourceRoot: locations.sourceRoot, installRoot: locations.installRoot, manifestPath: locations.manifestPath, manifestSha256: hash(manifestBytes),
    sourceExeSha256: find(sourceFiles, "心影pro.exe"), sourceAsarSha256: find(sourceFiles, "resources/app.asar"), installedExeSha256: find(installedFiles, "心影pro.exe"), installedAsarSha256: find(installedFiles, "resources/app.asar"),
    ...comparison, sourceFiles, installedFiles, sourceInventorySha256: hash(JSON.stringify(canonical(sourceFiles))), installedInventorySha256: hash(JSON.stringify(canonical(installedFiles))),
    sourceAndCompiledFreezeVerifiedBeforeAndAfter: true, debugLogContentRead: false, profileReadOrCopied: false, programFilesWritten: 0, installed: false, launched: false, deletedFiles: 0 };
  fs.writeFileSync(reportFile, JSON.stringify(report, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  return { allOtherRuntimeFilesIdentical: true, reportPath: relative(reportFile), manifestSha256: report.manifestSha256, sourceFiles: sourceFiles.length, installedFiles: installedFiles.length, allowedDeploymentDifferences: comparison.allowedDeploymentDifferences.length };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const argv = process.argv.slice(2);
    assert.deepEqual(argv.filter(value => value !== "--models-adaptation"), ["--verify"], "Use --verify with optional --models-adaptation; no target overrides, deployment or app-launch options are accepted");
    selectRuntimeAuditPaths(argv);
    console.log(JSON.stringify(await auditModelsCoversRuntime(), null, 2));
  }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
