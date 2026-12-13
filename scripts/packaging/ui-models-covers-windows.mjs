import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import * as asar from "@electron/asar";
import { auditDependencyChanges, auditLiquiRegistry } from "../qa/opensource-ui-audit.mjs";
import { auditAuthorizedBusinessTransition } from "../qa/ui-authorized-business-transition.mjs";
import { auditModelAdaptationBusinessTransition } from "../qa/model-adaptation-business-transition.mjs";
import { discoverRendererAssets, verifyLicenseSources, verifyPackagedLicenses } from "./ui-opensource-windows.mjs";

// Explicit Windows acceptance-only commands. Import and --preflight never write,
// build, start an executable, install, read account data or contact a service.
const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(import.meta.url), base = require("../../package.json");
export function selectBuildVariant(argv) {
  const selected = argv.filter(value => value === "--revision-r2" || value === "--revision-r3" || value === "--models-adaptation");
  assert(selected.length <= 1, "Select one acceptance revision at most once");
  return selected[0] === "--models-adaptation" ? { revision: "models-adaptation", configPath: "scripts/packaging/local-models-adaptation.cjs", appIdSuffix: ".models-adaptation", productName: "心影Pro 模型适配隔离验收", output: "test-results/models-adaptation-20261214" }
    : selected[0] === "--revision-r3" ? { revision: "r3", configPath: "scripts/packaging/local-models-covers-r3.cjs", appIdSuffix: ".r3", productName: "心影Pro 封面动效验收 R3", output: "test-results/ui-models-covers-20261214-r3" }
    : selected[0] === "--revision-r2" ? { revision: "r2", configPath: "scripts/packaging/local-models-covers-r2.cjs", appIdSuffix: ".r2", productName: "心影Pro 模型与封面体验版 R2", output: "test-results/ui-models-covers-20261214-r2" }
    : { revision: "initial", configPath: "scripts/packaging/local-models-covers.cjs", appIdSuffix: "", productName: "心影Pro 模型与封面体验版", output: "test-results/ui-models-covers-20261214" };
}
const variant = selectBuildVariant(process.argv), configPath = variant.configPath;
const config = require(path.join(repository, configPath)), bootstrap = require("./models-covers-bootstrap.cjs");
const scriptPath = "scripts/packaging/ui-models-covers-windows.mjs";
const cacheRelative = "artifacts/ui-liquid-dsh-preflight-2PJy67";
const args = ["exec", "--offline", "--", "electron-builder", "--win", "--x64", "--dir", "--config", configPath, "--publish", "never"];
const npm = path.join(path.dirname(process.execPath), "node_modules/npm/bin/npm-cli.js");
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const sha = file => digest(fs.readFileSync(file));
const relative = file => path.relative(repository, file).replaceAll("\\", "/");
const forbiddenNames = new Set([bootstrap.ROOT_FOLDER, bootstrap.OWNER_FILE, "ui-validation-profile", ".xinying-ui-validation-owner.json",
  "xinying-pro-pure-mcp-local-preview", ".xinying-preview-profile.json", "xinying.sqlite3", "xinying.sqlite3-wal", "xinying.sqlite3-shm",
  "auth.json", "Cookies", "Cookies-journal", "Login Data", "Web Data"].map(name => name.toLowerCase()));

function ordinary(file, directory = false) {
  const stat = fs.lstatSync(file);
  assert(!stat.isSymbolicLink() && (directory ? stat.isDirectory() : stat.isFile()), "Expected an ordinary package/input target");
  assert.equal(fs.realpathSync(file).toLowerCase(), path.resolve(file).toLowerCase(), "Package/input resolves outside its exact path");
  return stat;
}
function absent(file) {
  try { fs.lstatSync(file); return false; } catch (error) { if (error.code === "ENOENT") return true; throw error; }
}
function walk(directory) {
  ordinary(directory, true);
  return fs.readdirSync(directory).sort().flatMap(name => {
    assert(!forbiddenNames.has(name.toLowerCase()) && !/^native-acceptance-/i.test(name), "Profile or synthetic root found; stopped before opening it");
    const file = path.join(directory, name), stat = fs.lstatSync(file);
    assert(!stat.isSymbolicLink(), "Linked package/input target rejected before descent");
    return stat.isDirectory() ? walk(file) : [file];
  });
}

export function verifyConfiguration() {
  assert.equal(config.appId, `${base.build.appId}.models.covers.validation.20261214${variant.appIdSuffix}`);
  assert.equal(config.productName, variant.productName);
  assert.equal(config.directories.output, variant.output);
  assert.equal(config.publish, null); assert(!Object.hasOwn(config.extraMetadata, "version"));
  assert.equal(config.extraMetadata.main, bootstrap.BOOTSTRAP_ENTRY);
  assert.equal(config.extraMetadata.xinyingLocalPreview, bootstrap.PREVIEW_BUILD);
  assert.equal(config.extraMetadata.xinyingModelsCoversValidation, bootstrap.VALIDATION_BUILD);
  if (variant.revision !== "initial") assert.equal(config.extraMetadata.xinyingModelsCoversRevision, variant.revision);
  else assert(!Object.hasOwn(config.extraMetadata, "xinyingModelsCoversRevision"));
  for (const key of ["asar", "asarUnpack", "extraResources", "beforePack", "afterPack", "nsis"]) assert.deepEqual(config[key], base.build[key], `Production runtime/hook changed: ${key}`);
  assert.deepEqual(config.files, [...base.build.files, bootstrap.BOOTSTRAP_ENTRY]);
  assert.deepEqual(config.mac, { ...base.build.mac, files: [...base.build.mac.files, bootstrap.BOOTSTRAP_ENTRY] });
  assert.deepEqual(config.win, { ...base.build.win, signAndEditExecutable: false });
  assert.equal(config.npmRebuild, false); assert.equal(config.electronDist, path.join(repository, "node_modules/electron/dist"));
  return { sourceVersion: base.version, revision: variant.revision, appId: config.appId, productName: config.productName, output: config.directories.output, target: "win32-x64", publish: "never" };
}

export function assertNewOutput(root = repository) {
  ordinary(root, true);
  const parent = path.join(root, "test-results"), output = path.join(root, config.directories.output);
  if (!absent(parent)) ordinary(parent, true);
  assert(absent(output), "Models/covers acceptance output already exists; no overwrite, deletion or build attempted");
  return output;
}

export function createBuildEnvironment(inherited, cache, logs) {
  const env = {};
  for (const key of Object.keys(inherited)) {
    if (/^(?:npm_|CODEX_|DSH_|XINYING_|VITE_|OPENAI_|ANTHROPIC_|GEMINI_|GOOGLE_|TYPESAFE_|CSC_|WIN_CSC_)/i.test(key)
      || /(?:API[_-]?KEY|TOKEN|SECRET|PASSWORD|COOKIE|AUTHORIZATION)/i.test(key)
      || /^(?:NODE_OPTIONS|ELECTRON_RUN_AS_NODE|ELECTRON_EXTRA_LAUNCH_ARGS)$/i.test(key)) continue;
    env[key] = inherited[key];
  }
  return Object.assign(env, {
    npm_config_cache: path.join(cache, "npm-cache"), npm_config_logs_dir: logs, npm_config_offline: "true",
    npm_config_userconfig: path.join(cache, "empty-user.npmrc"), npm_config_globalconfig: path.join(cache, "empty-global.npmrc"), npm_config_update_notifier: "false",
  });
}

export function featureSourceAudit(root = repository) {
  // This feature changes real backend/shared contracts. Do NOT invoke the old
  // UI-only hash gate and ignore its failure: verify its immutable baselines via
  // the exact authorized transition, and retain dependency/registry gates.
  return { businessTransition: variant.revision === "models-adaptation" ? auditModelAdaptationBusinessTransition(root) : auditAuthorizedBusinessTransition(root), dependencies: auditDependencyChanges(root), liquiRegistry: auditLiquiRegistry(root) };
}

export function assertPackageEntries(input) {
  const entries = [...input].map(entry => entry.replace(/^[/\\]+/, "").replaceAll("\\", "/").replace(/\/+$/, ""));
  for (const name of entries) {
    const parts = name.split("/");
    assert(["dist", "dist-electron", "config", "node_modules", "scripts", "package.json"].includes(parts[0]), "Unexpected package root entry outside the explicit files contract");
    assert(!parts.some(part => !part || part === "." || part === ".." || forbiddenNames.has(part.toLowerCase()) || /^native-acceptance-/i.test(part)), "Packaged profile/synthetic target rejected before extraction");
    assert(!name.startsWith("scripts/") || name === "scripts" || name === "scripts/packaging" || name === bootstrap.BOOTSTRAP_ENTRY,
      "Source-only QA helper or unexpected script entered the package");
    assert(!/^(?:artifacts|test-results|tests|prototypes)(?:\/|$)/.test(name), "Source QA/evidence data entered the package");
  }
  assert(entries.includes(bootstrap.BOOTSTRAP_ENTRY)); assert(entries.includes(bootstrap.REAL_MAIN));
  return new Set(entries);
}

export function verifyCompiledFeatures(root = repository) {
  const assets = discoverRendererAssets(path.join(root, "dist"));
  const css = assets.filter(file => file.endsWith(".css")).map(file => fs.readFileSync(file, "utf8")).join("\n");
  const js = assets.filter(file => file.endsWith(".js")).map(file => fs.readFileSync(file, "utf8")).join("\n");
  assert(css.includes("floating-context-sidebar") && css.includes("floating-studio-dock"), "Real Floating layout CSS is absent");
  assert(/\.dataset\.design\s*=\s*([\x22\x27\x60])floating\1/.test(js), "Real Floating renderer entry is absent");
  for (const literal of ["generation-models:status", "generation-models:refresh", "generation-models:configure", "首页封面", "生成模型管理"]) assert(js.includes(literal), `Current renderer feature missing: ${literal}`);
  const required = ["dist-electron/main/home-cover-service.js", "dist-electron/main/home-cover-ipc.js", "dist-electron/shared/home-cover.js",
    "dist-electron/main/official-mcp/generation-model-catalog.js", "dist-electron/shared/generation-model-catalog.js"];
  for (const name of required) ordinary(path.join(root, name));
  const main = fs.readFileSync(path.join(root, bootstrap.REAL_MAIN), "utf8");
  assert(main.includes("home-cover-service") && main.includes("registerHomeCoverIpc") && main.includes("registerHomeCoverProtocol"), "Current real home-cover backend is not compiled");
  return { rendererAssets: assets.map(file => path.relative(root, file).replaceAll("\\", "/")), realFloatingLayout: true, modelAndCoverModules: required, realBackendEntry: bootstrap.REAL_MAIN, sourceCompilationProof: "consult-separate-build-evidence" };
}

export async function verifyCachedDsh() {
  const root = path.join(repository, cacheRelative); ordinary(root, true);
  const content = path.join(root, "npm-cache/_cacache"); ordinary(content, true);
  const report = JSON.parse(fs.readFileSync(path.join(root, "report.json"), "utf8"));
  const lockBytes = fs.readFileSync(path.join(repository, "vendor/dsh-mobile/package-lock.json")), lock = JSON.parse(lockBytes);
  assert.equal(report.stage, "success"); assert.equal(report.exitCode, 0); assert.equal(report.dependencyLockSha256, digest(lockBytes));
  for (const name of ["empty-user.npmrc", "empty-global.npmrc"]) { ordinary(path.join(root, name)); assert.equal(fs.readFileSync(path.join(root, name), "utf8"), ""); }
  ordinary(npm);
  const npmRequire = createRequire(npm), cacache = npmRequire("cacache"), ssri = npmRequire("ssri");
  const versions = [];
  for (const [entry, value] of Object.entries(lock.packages)) {
    if (!entry || !value.resolved) continue;
    const url = new URL(value.resolved);
    assert.equal(url.origin, "https://registry.npmjs.org"); assert(!url.username && !url.password && !url.search && !url.hash && url.pathname.endsWith(".tgz") && !value.hasInstallScript);
    assert(ssri.parse(value.integrity).sha512?.length); assert(ssri.checkData(await cacache.get.byDigest(content, value.integrity), value.integrity));
    assert(entry.startsWith("node_modules/") && !entry.split("/").includes(".."));
    const file = path.join(repository, "vendor/dsh-mobile", entry, "package.json"); ordinary(file);
    assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).version, value.version); versions.push({ path: entry, version: value.version });
  }
  assert.equal(report.cachedTarballs, versions.length); assert.equal(report.lockedTarballs, versions.length);
  return { root, cachedTarballs: versions.length, dependencyLockSha256: digest(lockBytes), vendorVersions: versions };
}

export function captureFrozenInputs() {
  const fixed = ["package.json", "package-lock.json", "scripts/packaging/local-models-covers.cjs", configPath, scriptPath, bootstrap.BOOTSTRAP_ENTRY,
    "scripts/qa/ui-authorized-business-transition.mjs", "scripts/qa/ui-models-covers-transition-20261214.json", "scripts/qa/opensource-ui-audit.mjs",
    "scripts/packaging/ui-opensource-windows.mjs", "scripts/packaging/before-pack.cjs", "scripts/packaging/after-pack.cjs",
    "scripts/dsh-mobile/before-pack.cjs", "scripts/dsh-mobile/after-pack.cjs", "vendor/dsh-mobile/package-lock.json"];
  if (variant.revision === "models-adaptation") fixed.push("scripts/qa/model-adaptation-business-transition.mjs", "scripts/qa/model-adaptation-transition-20261214.json",
    "tests/fixtures/official-generation-models-20261214.json", "tests/fixtures/official-generation-create-20261214.json", "tests/fixtures/official-generation-upload-20261214.json");
  const files = [...new Set([...fixed.map(name => path.join(repository, name)),
    ...["src", "dist", "dist-electron", "config", "scripts/media", "scripts/python", "scripts/ai-engine", "scripts/dsh-mobile"].flatMap(name => walk(path.join(repository, name)))])].sort();
  return files.map(file => { ordinary(file); return { path: relative(file), sha256: sha(file) }; });
}

export function frozenInputsUnchanged(before, after) {
  return before.length === after.length && before.every((item, index) => item.path === after[index].path && item.sha256 === after[index].sha256);
}

export async function prepareBuildPlan() {
  const identity = verifyConfiguration(), output = assertNewOutput();
  const audits = featureSourceAudit(), renderer = verifyCompiledFeatures(), licenses = verifyLicenseSources(), cache = await verifyCachedDsh();
  const inputs = captureFrozenInputs();
  return { identity, output, audits, renderer, licenses, cache, inputs, args: [...args] };
}

export async function buildPackage() {
  assert.equal(process.platform, "win32", "This profile design is approved for Windows acceptance only"); assert.equal(process.arch, "x64");
  const plan = await prepareBuildPlan(), artifactParent = path.join(repository, "artifacts"); ordinary(artifactParent, true);
  const evidence = fs.mkdtempSync(path.join(artifactParent, "models-covers-windows-build-"));
  const report = { schemaVersion: 1, kind: "windows-models-covers-validation-build", ...plan.identity, startedAt: new Date().toISOString(), command: `npm ${args.join(" ")}`,
    outputExistedBeforeBuild: false, productionHooksRetained: true, productionHooksSkipped: false, usedEmptyNpmUserAndGlobalConfigs: true,
    cache: relative(plan.cache.root), cachedTarballsVerified: plan.cache.cachedTarballs, sourceAuditsBefore: plan.audits, compiledFeatureEvidence: plan.renderer,
    inputsBefore: plan.inputs, accountDataCopied: false, packageLaunched: false, installed: false, published: false, macBuiltOrTested: false, realOnlineTested: false, realGenerations: 0, uploads: 0 };
  const reportPath = path.join(evidence, "build-report.json"), save = () => fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + "\n"); save();
  const parent = path.dirname(plan.output); if (absent(parent)) fs.mkdirSync(parent); ordinary(parent, true); assertNewOutput(); fs.mkdirSync(plan.output);
  const log = fs.createWriteStream(path.join(evidence, "builder.log"), { flags: "wx" }); let exitCode;
  try {
    exitCode = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [npm, ...args], { cwd: repository, env: createBuildEnvironment(process.env, plan.cache.root, evidence), windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      for (const stream of [child.stdout, child.stderr]) stream.on("data", bytes => { log.write(bytes); process.stdout.write(bytes); });
      child.once("error", reject); child.once("close", resolve);
    });
  } catch (error) { report.failure = { name: error.name, code: error.code || "BUILD_START_FAILED" }; throw error; }
  finally {
    await new Promise(resolve => log.end(resolve)); report.finishedAt = new Date().toISOString(); report.exitCode = exitCode ?? null;
    try {
      report.inputsAfter = captureFrozenInputs();
      report.sourceInputsUnchanged = frozenInputsUnchanged(plan.inputs, report.inputsAfter);
    } catch (error) {
      report.sourceInputsUnchanged = false; report.inputFreezeCheckError = { name: error.name, code: error.code || "INPUT_INVENTORY_CHECK_FAILED" };
    }
    save();
  }
  assert.equal(exitCode, 0, "Builder failed; partial output retained without overwrite or removal"); assert(report.sourceInputsUnchanged, "Frozen compiled/build inputs changed during packaging");
  report.sourceAuditsAfter = featureSourceAudit(); save();
  return { evidence: relative(evidence), output: relative(plan.output), exitCode, sourceInputsUnchanged: true, installed: false, published: false, packageLaunched: false };
}

async function fileHash(file) {
  const hash = createHash("sha256"); for await (const chunk of fs.createReadStream(file)) hash.update(chunk); return hash.digest("hex");
}
function verifyPeX64(file) {
  const fd = fs.openSync(file, "r");
  try {
    const head = Buffer.alloc(64); assert.equal(fs.readSync(fd, head, 0, 64, 0), 64); assert.equal(head.toString("ascii", 0, 2), "MZ");
    const offset = head.readUInt32LE(60); assert(offset >= 64 && offset < 1024 * 1024);
    const pe = Buffer.alloc(6); assert.equal(fs.readSync(fd, pe, 0, 6, offset), 6); assert.equal(pe.readUInt32LE(0), 0x4550); assert.equal(pe.readUInt16LE(4), 0x8664);
  } finally { fs.closeSync(fd); }
}

export async function verifyPackage() {
  const identity = verifyConfiguration(), parent = path.join(repository, identity.output), output = path.join(parent, "win-unpacked"); ordinary(parent, true); ordinary(output, true);
  const packageFiles = walk(output); // Reject profile names before opening them.
  const executable = path.join(output, `${config.productName}.exe`); ordinary(executable); verifyPeX64(executable);
  const archive = path.join(output, "resources/app.asar"); ordinary(archive);
  const entries = assertPackageEntries(asar.listPackage(archive));
  const metadata = JSON.parse(asar.extractFile(archive, "package.json").toString("utf8"));
  assert.equal(metadata.version, base.version); assert.equal(metadata.main, bootstrap.BOOTSTRAP_ENTRY);
  assert.equal(metadata.xinyingLocalPreview, bootstrap.PREVIEW_BUILD); assert.equal(metadata.xinyingModelsCoversValidation, bootstrap.VALIDATION_BUILD);
  if (variant.revision !== "initial") assert.equal(metadata.xinyingModelsCoversRevision, variant.revision);
  assert.equal(digest(asar.extractFile(archive, path.normalize(bootstrap.BOOTSTRAP_ENTRY))), sha(path.join(repository, bootstrap.BOOTSTRAP_ENTRY)));
  const audits = featureSourceAudit(), renderer = verifyCompiledFeatures(), licenses = verifyPackagedLicenses(archive), compiled = [];
  for (const file of ["dist", "dist-electron", "config"].flatMap(name => walk(path.join(repository, name)))) {
    const name = relative(file); assert(entries.has(name), `Missing current application artifact: ${name}`);
    const hash = await fileHash(file); assert.equal(digest(asar.extractFile(archive, path.normalize(name))), hash, `Current packaged artifact differs: ${name}`); compiled.push({ path: name, sha256: hash });
  }
  const resources = path.join(output, "resources");
  for (const item of [...base.build.extraResources, ...base.build.win.extraResources]) ordinary(path.join(resources, item.to), true);
  const media = require(path.join(repository, "dist-electron/main/ai/media-binaries.js")), python = require(path.join(repository, "dist-electron/main/ai/python-runtime.js"));
  const mediaManifest = await media.verifyAiMediaBundle(path.join(resources, "media-tools"), "win32-x64"), pythonManifest = python.verifyAiPythonBundle(path.join(resources, "python-runtime"), "win32-x64");
  const dsh = path.join(resources, "dsh-mobile"), lockBytes = fs.readFileSync(path.join(repository, "vendor/dsh-mobile/package-lock.json")), lock = JSON.parse(lockBytes); ordinary(dsh, true);
  assert.equal(await fileHash(path.join(dsh, "package-lock.json")), digest(lockBytes)); let dependencies = 0;
  for (const [name, value] of Object.entries(lock.packages)) {
    if (!name) continue; assert(name.startsWith("node_modules/") && !name.split("/").includes(".."));
    const file = path.join(dsh, name, "package.json"); ordinary(file); assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).version, value.version); dependencies++;
  }
  const files = [];
  for (const file of packageFiles) files.push({ path: path.relative(output, file).replaceAll("\\", "/"), bytes: ordinary(file).size, sha256: await fileHash(file) });
  return { schemaVersion: 1, kind: "windows-models-covers-validation-static-manifest", createdAt: new Date().toISOString(), ...identity,
    executable: relative(executable), profile: `new owned ${bootstrap.ROOT_FOLDER} next to this executable; no production profiles read or copied`,
    checks: { staticChecksPassed: true, win32X64Executable: true, bootstrapMatchesSource: true, noSourceQaOrSyntheticDataPackaged: true,
      compiledArtifactsMatchCurrentDist: compiled.length, mediaBundleTarget: mediaManifest.target, pythonBundleTarget: pythonManifest.target, dshLockedDependencyVersions: dependencies,
      productionHooksRetained: true, productionHookExecution: "consult-separate-builder-evidence", profileDirectoriesPresent: false,
      executableLaunchedByVerifier: false, installedOrPublished: false, realGenerations: 0, uploads: 0,
      windowsRuntimeAndVisualAcceptance: "not-asserted-by-static-verifier", macBuiltOrTested: false, realOnlineTested: false },
    limitations: ["Static checks do not prove runtime ABI, visual behavior, actual official declarations or generation success.",
      "This Windows executable-adjacent profile bootstrap is not approved for macOS; Mac is unbuilt and untested.",
      "Read-only synthetic native UI acceptance is separate and is not bundled. No real uploads or paid generations are tested."],
    sourceAudits: audits, compiledFeatureEvidence: renderer, originalMitLicenses: licenses, compiledArtifacts: compiled, files };
}

async function main() {
  const actions = process.argv.slice(2).filter(value => value !== "--revision-r2" && value !== "--revision-r3" && value !== "--models-adaptation");
  assert(actions.length === 1 && ["--preflight", "--build", "--verify"].includes(actions[0]), "Use one explicit action: --preflight, --build (after source freeze), or --verify; optionally --revision-r2, --revision-r3 or --models-adaptation");
  if (actions[0] === "--preflight") {
    const plan = await prepareBuildPlan();
    console.log(JSON.stringify({ ...plan.identity, readOnly: true, outputAbsent: true, sourceAudits: plan.audits, renderer: plan.renderer, frozenInputs: plan.inputs.length,
      cachedDshTarballsVerified: plan.cache.cachedTarballs, packageBuilt: false, packageLaunched: false, installed: false, published: false, macBuiltOrTested: false, realOnlineTested: false }, null, 2));
  } else if (actions[0] === "--build") console.log(JSON.stringify(await buildPackage(), null, 2));
  else {
    const report = await verifyPackage(), file = path.join(repository, config.directories.output, "models-covers-windows-manifest.json");
    fs.writeFileSync(file, JSON.stringify(report, null, 2) + "\n", { flag: "wx" });
    console.log(JSON.stringify({ staticChecksPassed: true, files: report.files.length, manifest: relative(file), packageLaunched: false, installed: false, published: false }, null, 2));
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error.message); process.exitCode = 1; });
