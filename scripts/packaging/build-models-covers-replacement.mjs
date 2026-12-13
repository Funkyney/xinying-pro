import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import * as asar from "@electron/asar";
import { createBuildEnvironment, featureSourceAudit, frozenInputsUnchanged, verifyCachedDsh, verifyCompiledFeatures } from "./ui-models-covers-windows.mjs";
import { verifyLicenseSources, verifyPackagedLicenses } from "./ui-opensource-windows.mjs";
export { frozenInputsUnchanged };

// Explicit build/static verification only. Never install, launch an executable,
// open a user profile, migrate credentials, submit generation or publish.
export const sourceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(import.meta.url), base = require("../../package.json");
export function selectNormalBuildVariant(argv) {
  const selected = argv.filter(value => value === "--models-adaptation");
  assert(selected.length <= 1, "Select the normal model-adaptation variant at most once");
  return selected.length ? { name: "models-adaptation", configPath: "scripts/packaging/local-models-adaptation-replacement.cjs", output: "test-results/local-models-adaptation-replacement-20261214" }
    : { name: "models-covers", configPath: "scripts/packaging/local-models-covers-replacement.cjs", output: "test-results/local-models-covers-replacement-20261214" };
}
const variant = selectNormalBuildVariant(process.argv), configPath = variant.configPath;
const scriptPath = "scripts/packaging/build-models-covers-replacement.mjs";
const config = require(path.join(sourceRoot, configPath));
const args = ["exec", "--offline", "--", "electron-builder", "--win", "--x64", "--dir", "--config", configPath, "--publish", "never"];
const npm = path.join(path.dirname(process.execPath), "node_modules/npm/bin/npm-cli.js");
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const sha = file => digest(fs.readFileSync(file));
const relative = file => path.relative(sourceRoot, file).replaceAll("\\", "/");
const forbiddenNames = new Set(["models-covers-validation-profile-20261214", ".xinying-models-covers-validation-owner.json", "ui-validation-profile", ".xinying-ui-validation-owner.json",
  "xinying-pro-pure-mcp-local-preview", ".xinying-preview-profile.json", "xinying.sqlite3", "xinying.sqlite3-wal", "xinying.sqlite3-shm", "auth.json", "Cookies", "Cookies-journal", "Login Data", "Web Data"].map(name => name.toLowerCase()));

function ordinary(file, directory = false) {
  const stat = fs.lstatSync(file);
  assert(!stat.isSymbolicLink() && (directory ? stat.isDirectory() : stat.isFile()), "Expected ordinary normal-package/input target");
  assert.equal(fs.realpathSync(file).toLowerCase(), path.resolve(file).toLowerCase(), "Normal-package/input resolves outside its exact path");
  return stat;
}
function absent(file) {
  try { fs.lstatSync(file); return false; } catch (error) { if (error.code === "ENOENT") return true; throw error; }
}
function walk(directory) {
  ordinary(directory, true);
  return fs.readdirSync(directory).sort().flatMap(name => {
    assert(!forbiddenNames.has(name.toLowerCase()) && !/^native-acceptance-/i.test(name), "Profile or synthetic root found; stopped before opening its contents");
    const file = path.join(directory, name), stat = fs.lstatSync(file); assert(!stat.isSymbolicLink(), "Linked normal-package/input rejected before descent");
    return stat.isDirectory() ? walk(file) : [file];
  });
}

export function assertNormalMetadata(metadata) {
  assert.equal(metadata.name, base.name); assert.equal(metadata.version, base.version); assert.equal(metadata.main, base.main);
  for (const key of Object.keys(metadata)) assert(!/preview|synthetic|fixture|validation|xinyingModelsCovers/i.test(key), "Acceptance/synthetic metadata cannot enter a normal package");
  return true;
}

export function verifyNormalConfiguration() {
  assert.equal(config.appId, base.build.appId); assert.equal(config.productName, base.build.productName); assert.equal(base.main, "dist-electron/main/main.js");
  assert.equal(config.extraMetadata.main, base.main); assert(!Object.hasOwn(config.extraMetadata, "version")); assert.equal(config.publish, null);
  assertNormalMetadata({ ...base, ...config.extraMetadata });
  for (const key of ["files", "mac", "asar", "asarUnpack", "extraResources", "beforePack", "afterPack", "nsis"]) assert.deepEqual(config[key], base.build[key], `Production resource/hook changed: ${key}`);
  assert.deepEqual(config.win, { ...base.build.win, signExecutable: false }); assert.equal(config.npmRebuild, false);
  assert.equal(config.electronDist, path.join(sourceRoot, "node_modules/electron/dist"));
  assert.equal(config.directories.output, variant.output);
  return { sourceRoot, output: config.directories.output, variant: variant.name, appId: config.appId, productName: config.productName, version: base.version,
    main: base.main, target: "win32-x64", normalUserDataProfile: true, previewBootstrap: false, installed: false, published: false };
}

export function assertNewNormalOutput(root = sourceRoot) {
  ordinary(root, true); const parent = path.join(root, "test-results"), output = path.join(root, config.directories.output);
  if (!absent(parent)) ordinary(parent, true);
  assert(absent(output), "Normal candidate output already exists; no overwrite, delete, build or installation attempted"); return output;
}

export function assertNormalPackageEntries(input) {
  const entries = [...input].map(name => name.replace(/^[/\\]+/, "").replaceAll("\\", "/").replace(/\/+$/, ""));
  for (const name of entries) {
    const parts = name.split("/");
    assert(["dist", "dist-electron", "config", "node_modules", "package.json"].includes(parts[0]), "Source QA/bootstrap or unexpected root entered the normal package");
    assert(!parts.some(part => !part || part === "." || part === ".." || forbiddenNames.has(part.toLowerCase()) || /^native-acceptance-/i.test(part)), "Profile/synthetic package entry rejected before extraction");
  }
  assert(entries.includes(base.main)); assert(entries.includes("package.json")); return new Set(entries);
}

export function captureSourceInputs(root = sourceRoot) {
  const fixed = ["package.json", "package-lock.json", configPath, scriptPath,
    "scripts/packaging/local-models-covers-replacement.cjs",
    "scripts/packaging/ui-models-covers-windows.mjs", "scripts/packaging/local-models-covers.cjs", "scripts/packaging/models-covers-bootstrap.cjs", "scripts/packaging/ui-opensource-windows.mjs",
    "scripts/qa/ui-authorized-business-transition.mjs", "scripts/qa/ui-models-covers-transition-20261214.json", "scripts/qa/opensource-ui-audit.mjs",
    "scripts/packaging/before-pack.cjs", "scripts/packaging/after-pack.cjs", "vendor/dsh-mobile/package-lock.json"];
  if (variant.name === "models-adaptation") fixed.push("scripts/qa/model-adaptation-business-transition.mjs", "scripts/qa/model-adaptation-transition-20261214.json",
    "tests/fixtures/official-generation-models-20261214.json", "tests/fixtures/official-generation-create-20261214.json", "tests/fixtures/official-generation-upload-20261214.json");
  const files = [...new Set([...fixed.map(name => path.join(root, name)),
    ...["src", "dist", "dist-electron", "config", "scripts/media", "scripts/python", "scripts/ai-engine", "scripts/dsh-mobile"].flatMap(name => walk(path.join(root, name)))])].sort();
  return files.map(file => { ordinary(file); return { path: path.relative(root, file).replaceAll("\\", "/"), sha256: sha(file) }; });
}

export async function prepareNormalBuildPlan() {
  const identity = verifyNormalConfiguration(), output = assertNewNormalOutput();
  const sourceAudits = featureSourceAudit(), renderer = verifyCompiledFeatures(), licenses = verifyLicenseSources(), cache = await verifyCachedDsh(), sourceInputs = captureSourceInputs();
  return { identity, output, sourceAudits, renderer, licenses, cache, sourceInputs, args: [...args] };
}

export function assertBuildProof({ proof, report, reportBytes, currentInputs }) {
  assert.equal(proof.schemaVersion, 1); assert.equal(proof.kind, "normal-models-covers-build-proof"); assert.equal(proof.output, config.directories.output);
  assert(/^artifacts\/models-covers-normal-build-[A-Za-z0-9]+\/build-report\.json$/.test(proof.reportPath), "Normal build report must remain in its new evidence root");
  assert.equal(proof.reportSha256, digest(reportBytes), "Normal build report hash changed");
  assert.deepEqual(JSON.parse(reportBytes.toString("utf8")), report, "Normal build report object does not match its hashed bytes");
  assert.equal(report.kind, "normal-models-covers-local-build"); assert.equal(report.output, config.directories.output); assert.equal(report.version, base.version);
  assert.equal(report.sourceRoot, sourceRoot); assert.equal(report.normalUserDataProfile, true); assert.equal(report.previewBootstrap, false);
  assert.equal(report.appId, base.build.appId); assert.equal(report.productName, base.build.productName); assert.equal(report.main, base.main);
  assert.equal(report.exitCode, 0); assert.equal(report.sourceInputsUnchanged, true); assert.equal(report.profileReadOrCopied, false);
  assert.equal(report.executableLaunched, false); assert.equal(report.installed, false); assert.equal(report.published, false);
  assert.equal(report.realGenerations, 0); assert.equal(report.uploads, 0);
  if (variant.name === "models-adaptation") {
    assert.equal(report.variant, variant.name);
    for (const name of ["sourceAuditsBefore", "sourceAuditsAfter"]) assert.equal(report[name]?.businessTransition?.kind, "authorized-model-adaptation-business-transition", "Normal adaptation proof requires its explicit second-stage business gate");
  }
  assert(frozenInputsUnchanged(report.inputsBefore, report.inputsAfter), "Normal build input inventory changed");
  assert(frozenInputsUnchanged(report.inputsAfter, currentInputs), "Normal build evidence is stale relative to current source/compiled inventory");
  return true;
}

export async function buildNormalPackage() {
  assert.equal(process.platform, "win32"); assert.equal(process.arch, "x64");
  const plan = await prepareNormalBuildPlan(), artifactParent = path.join(sourceRoot, "artifacts"); ordinary(artifactParent, true); ordinary(npm);
  const evidence = fs.mkdtempSync(path.join(artifactParent, "models-covers-normal-build-")), reportPath = path.join(evidence, "build-report.json");
  const report = { schemaVersion: 1, kind: "normal-models-covers-local-build", ...plan.identity, command: `npm ${args.join(" ")}`, startedAt: new Date().toISOString(),
    inputsBefore: plan.sourceInputs, sourceAuditsBefore: plan.sourceAudits, compiledFeatureEvidence: plan.renderer, originalMitLicenses: plan.licenses,
    cache: relative(plan.cache.root), cachedDshTarballsVerified: plan.cache.cachedTarballs, productionHooksRetained: true, productionHooksSkipped: false,
    usedEmptyNpmUserAndGlobalConfigs: true, profileReadOrCopied: false, executableLaunched: false, realGenerations: 0, uploads: 0, realOnlineTested: false, macTested: false };
  const save = () => fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + "\n"); save();
  const parent = path.dirname(plan.output); if (absent(parent)) fs.mkdirSync(parent); ordinary(parent, true); assertNewNormalOutput(); fs.mkdirSync(plan.output);
  const log = fs.createWriteStream(path.join(evidence, "builder.log"), { flags: "wx" }); let exitCode;
  try {
    exitCode = await new Promise((resolve, reject) => {
      const env = createBuildEnvironment(process.env, plan.cache.root, evidence); env.ELECTRON_BUILDER_OFFLINE = "true";
      const child = spawn(process.execPath, [npm, ...args], { cwd: sourceRoot, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      for (const stream of [child.stdout, child.stderr]) stream.on("data", bytes => { log.write(bytes); process.stdout.write(bytes); });
      child.once("error", reject); child.once("close", resolve);
    });
  } catch (error) { report.failure = { name: error.name, code: error.code || "BUILD_START_FAILED" }; throw error; }
  finally {
    await new Promise(resolve => log.end(resolve)); report.finishedAt = new Date().toISOString(); report.exitCode = exitCode ?? null;
    try { report.inputsAfter = captureSourceInputs(); report.sourceInputsUnchanged = frozenInputsUnchanged(plan.sourceInputs, report.inputsAfter); }
    catch (error) { report.sourceInputsUnchanged = false; report.inputFreezeCheckError = { name: error.name, code: error.code || "INPUT_INVENTORY_CHECK_FAILED" }; }
    save();
  }
  assert.equal(exitCode, 0, "Normal build failed; partial candidate preserved without overwrite/removal"); assert(report.sourceInputsUnchanged, "Normal build inputs changed during packaging");
  report.sourceAuditsAfter = featureSourceAudit(); save();
  const proof = { schemaVersion: 1, kind: "normal-models-covers-build-proof", output: config.directories.output, reportPath: relative(reportPath), reportSha256: sha(reportPath) };
  fs.writeFileSync(path.join(plan.output, "normal-build-proof.json"), JSON.stringify(proof, null, 2) + "\n", { flag: "wx" });
  return { built: true, output: relative(plan.output), evidence: relative(evidence), sourceInputsUnchanged: true, normalUserDataProfile: true, profileReadOrCopied: false, executableLaunched: false, installed: false, published: false };
}

async function fileHash(file) { const hash = createHash("sha256"); for await (const bytes of fs.createReadStream(file)) hash.update(bytes); return hash.digest("hex"); }
function verifyPeX64(file) {
  const fd = fs.openSync(file, "r");
  try {
    const head = Buffer.alloc(64); assert.equal(fs.readSync(fd, head, 0, 64, 0), 64); assert.equal(head.toString("ascii", 0, 2), "MZ");
    const offset = head.readUInt32LE(60); assert(offset >= 64 && offset < 1024 * 1024); const pe = Buffer.alloc(6);
    assert.equal(fs.readSync(fd, pe, 0, 6, offset), 6); assert.equal(pe.readUInt32LE(0), 0x4550); assert.equal(pe.readUInt16LE(4), 0x8664);
  } finally { fs.closeSync(fd); }
}

export async function verifyNormalPackage() {
  const identity = verifyNormalConfiguration(), parent = path.join(sourceRoot, identity.output), output = path.join(parent, "win-unpacked"); ordinary(parent, true); ordinary(output, true);
  const proofPath = path.join(parent, "normal-build-proof.json"); ordinary(proofPath); const proof = JSON.parse(fs.readFileSync(proofPath, "utf8"));
  assert(/^artifacts\/models-covers-normal-build-[A-Za-z0-9]+\/build-report\.json$/.test(proof.reportPath), "Unrecognized normal build evidence path");
  const reportPath = path.join(sourceRoot, proof.reportPath); ordinary(path.dirname(reportPath), true); ordinary(reportPath);
  const reportBytes = fs.readFileSync(reportPath), report = JSON.parse(reportBytes), sourceInputs = captureSourceInputs();
  assertBuildProof({ proof, report, reportBytes, currentInputs: sourceInputs });
  const packageFiles = walk(output), executable = path.join(output, `${identity.productName}.exe`), archive = path.join(output, "resources/app.asar"); ordinary(executable); ordinary(archive); verifyPeX64(executable);
  const entries = assertNormalPackageEntries(asar.listPackage(archive)), metadata = JSON.parse(asar.extractFile(archive, "package.json").toString("utf8")); assertNormalMetadata(metadata);
  const sourceAudits = featureSourceAudit(), renderer = verifyCompiledFeatures(), licenses = verifyPackagedLicenses(archive), compiled = [];
  for (const file of ["dist", "dist-electron", "config"].flatMap(name => walk(path.join(sourceRoot, name)))) {
    const name = relative(file), hash = await fileHash(file); assert(entries.has(name), `Normal package artifact missing: ${name}`);
    assert.equal(digest(asar.extractFile(archive, path.normalize(name))), hash, `Normal compiled artifact differs: ${name}`); compiled.push({ path: name, sha256: hash });
  }
  const resources = path.join(output, "resources"); for (const item of [...base.build.extraResources, ...base.build.win.extraResources]) ordinary(path.join(resources, item.to), true);
  const media = require(path.join(sourceRoot, "dist-electron/main/ai/media-binaries.js")), python = require(path.join(sourceRoot, "dist-electron/main/ai/python-runtime.js"));
  const mediaManifest = await media.verifyAiMediaBundle(path.join(resources, "media-tools"), "win32-x64"), pythonManifest = python.verifyAiPythonBundle(path.join(resources, "python-runtime"), "win32-x64");
  const dsh = path.join(resources, "dsh-mobile"), lockBytes = fs.readFileSync(path.join(sourceRoot, "vendor/dsh-mobile/package-lock.json")), lock = JSON.parse(lockBytes); ordinary(dsh, true);
  assert.equal(await fileHash(path.join(dsh, "package-lock.json")), digest(lockBytes)); let dependencyCount = 0;
  for (const [name, value] of Object.entries(lock.packages)) { if (!name) continue; assert(name.startsWith("node_modules/") && !name.split("/").includes("..")); const file = path.join(dsh, name, "package.json"); ordinary(file); assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).version, value.version); dependencyCount++; }
  const files = []; for (const file of packageFiles) files.push({ path: path.relative(output, file).replaceAll("\\", "/"), sha256: await fileHash(file), bytes: ordinary(file).size });
  return { schemaVersion: 1, kind: "normal-models-covers-local-package", ...identity, verifiedAt: new Date().toISOString(), staticChecksPassed: true,
    exeSha256: await fileHash(executable), asarSha256: await fileHash(archive), files, runtimeFiles: files.filter(file => file.path !== `${identity.productName}.exe` && file.path !== "resources/app.asar"),
    compiled, compiledCount: compiled.length, sourceInputs, sourceInputsUnchanged: true, buildProof: { reportPath: proof.reportPath, reportSha256: proof.reportSha256 },
    sourceAudits, compiledFeatureEvidence: renderer, originalMitLicenses: licenses, mediaBundleTarget: mediaManifest.target, pythonBundleTarget: pythonManifest.target, dshLockedDependencyVersions: dependencyCount,
    profileReadOrCopied: false, executableLaunched: false, realGenerations: 0, uploads: 0, realOnlineTested: false, runtimeOrVisualAcceptance: false, macTested: false,
    limitations: ["This verifies a normal-profile local candidate, not a completed installation/replacement.", "Any partial runtime replacement requires a separate exact inventory/hash comparison against the chosen install directory.", "No user profile, credentials or API configuration is opened or copied; Mac and real online generation are untested."] };
}

async function main() {
  const actions = process.argv.slice(2).filter(value => value !== "--models-adaptation"); assert(actions.length === 1 && ["--preflight", "--build", "--verify"].includes(actions[0]), "Use exactly --preflight, --build or --verify, optionally --models-adaptation; this script never installs or launches");
  if (actions[0] === "--preflight") { const plan = await prepareNormalBuildPlan(); console.log(JSON.stringify({ ...plan.identity, readOnly: true, outputAbsent: true, sourceAudits: plan.sourceAudits, renderer: plan.renderer, cachedDshTarballsVerified: plan.cache.cachedTarballs, frozenInputs: plan.sourceInputs.length, profileReadOrCopied: false, executableLaunched: false }, null, 2)); }
  else if (actions[0] === "--build") console.log(JSON.stringify(await buildNormalPackage(), null, 2));
  else { const report = await verifyNormalPackage(), file = path.join(sourceRoot, config.directories.output, "normal-package-manifest.json"); fs.writeFileSync(file, JSON.stringify(report, null, 2) + "\n", { flag: "wx" }); console.log(JSON.stringify({ staticChecksPassed: true, normalUserDataProfile: true, compiledCount: report.compiledCount, files: report.files.length, manifest: relative(file), installed: false, published: false, executableLaunched: false }, null, 2)); }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error.message); process.exitCode = 1; });
