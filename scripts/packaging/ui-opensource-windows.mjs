import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import * as asar from "@electron/asar";
import { auditBusinessSources, auditDependencyChanges, auditLiquiRegistry, liquiLicenseSha256 } from "../qa/opensource-ui-audit.mjs";

// Explicit commands only. Importing this module and --preflight never spawn,
// install, build, launch, change vendor dependencies, write evidence or publish.
const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(import.meta.url);
const base = require("../../package.json");
const config = require("./local-ui-opensource.cjs");
const original = require("./local-ui-suite.cjs");
const bootstrap = require("./ui-liquid-bootstrap.cjs");
const preflightRelative = "artifacts/ui-liquid-dsh-preflight-2PJy67";
const buildArgs = ["exec", "--offline", "--", "electron-builder", "--win", "--x64", "--dir", "--config", "scripts/packaging/local-ui-opensource.cjs", "--publish", "never"];
const legacyLicenseSha256 = "d2efc5797d974d50e4a7e6270bd6564be163ce3406d58398c5ddbc886e08d669";
const forbidden = new Set([bootstrap.ROOT_FOLDER, "xinying-pro-pure-mcp-local-preview", bootstrap.OWNER_FILE]);
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const relative = file => path.relative(repository, file).split(path.sep).join("/");
const fileDigest = file => sha256(fs.readFileSync(file));
const npmCli = path.join(path.dirname(process.execPath), "node_modules/npm/bin/npm-cli.js");

function ordinary(file, directory = false) {
  const stat = fs.lstatSync(file);
  assert(!stat.isSymbolicLink(), "Linked package/input entry rejected");
  assert(directory ? stat.isDirectory() : stat.isFile(), "Expected an ordinary package/input entry");
  if (directory) assert.equal(fs.realpathSync(file).toLocaleLowerCase("en-US"), path.resolve(file).toLocaleLowerCase("en-US"), "Directory resolves outside its explicit path");
  return stat;
}
function absent(file) {
  try { fs.lstatSync(file); return false; } catch (error) { if (error.code === "ENOENT") return true; throw error; }
}
function walk(directory, rejectProfiles = true) {
  ordinary(directory, true);
  return fs.readdirSync(directory).sort().flatMap(name => {
    if (rejectProfiles) assert(!forbidden.has(name), "Profile found: static inspection stopped before opening it");
    const file = path.join(directory, name), stat = fs.lstatSync(file);
    assert(!stat.isSymbolicLink(), "Linked directory/file rejected before descent");
    if (stat.isDirectory()) return walk(file, rejectProfiles);
    ordinary(file); return [file];
  });
}

export function verifyConfiguration() {
  assert.equal(config.appId, `${base.build.appId}.ui.opensource.validation`);
  assert.notEqual(config.appId, original.appId);
  assert.equal(config.productName, "心影Pro Open Source UI 验收版");
  assert.equal(config.directories.output, "test-results/ui-opensource-20261213");
  assert.equal(config.publish, null);
  for (const key of ["asar", "asarUnpack", "extraResources", "beforePack", "afterPack", "files", "mac", "win", "nsis", "npmRebuild", "electronDist", "extraMetadata"]) assert.deepEqual(config[key], original[key], `Original isolation/resources/hooks changed: ${key}`);
  assert.equal(config.beforePack, base.build.beforePack); assert.equal(config.afterPack, base.build.afterPack);
  assert.equal(config.extraMetadata.main, bootstrap.BOOTSTRAP_ENTRY);
  assert.equal(config.extraMetadata.xinyingLocalPreview, bootstrap.PREVIEW_BUILD);
  assert(!Object.hasOwn(config.extraMetadata, "version"));
  for (const pattern of base.build.files) assert(config.files.includes(pattern));
  return { sourceVersion: base.version, appId: config.appId, productName: config.productName, target: "win32-x64", output: config.directories.output, publish: "never" };
}

export function assertNewOutput(root = repository) {
  ordinary(root, true);
  const parent = path.join(root, "test-results"), output = path.join(parent, "ui-opensource-20261213");
  if (!absent(parent)) ordinary(parent, true);
  assert(absent(output), "Open Source acceptance output already exists; no build, delete or overwrite was attempted");
  return output;
}

export function discoverRendererAssets(dist = path.join(repository, "dist")) {
  ordinary(dist, true);
  const entry = path.join(dist, "index.html"); ordinary(entry);
  const references = [...fs.readFileSync(entry, "utf8").matchAll(/(?:src|href)=["']([^"']+)["']/g)].map(match => match[1])
    .filter(value => /^(?:\.\/|\/)?assets\//.test(value)).map(value => value.replace(/^(?:\.\/|\/)/, ""));
  assert(references.some(value => value.endsWith(".js")), "Current renderer JS entry is missing");
  assert(references.some(value => value.endsWith(".css")), "Current renderer CSS entry is missing");
  for (const value of references) {
    assert(!value.includes("\\") && !value.split("/").includes("..") && !/[?#]/.test(value), "Unsafe renderer asset reference");
    ordinary(path.join(dist, value));
  }
  return [...new Set(references)].sort().map(value => path.join(dist, value));
}

export function createBuildEnvironment(inherited, preflightRoot, logs) {
  const env = { ...inherited };
  for (const key of Object.keys(env)) if (/^npm_/i.test(key) || /^(NPM_TOKEN|NODE_AUTH_TOKEN|NODE_OPTIONS|GH_TOKEN|GITHUB_TOKEN|CSC_LINK|CSC_KEY_PASSWORD|WIN_CSC_LINK|WIN_CSC_KEY_PASSWORD|OPENAI_API_KEY|ANTHROPIC_API_KEY|GEMINI_API_KEY|GOOGLE_API_KEY|TYPESAFE_API_KEY)$/i.test(key)) delete env[key];
  return Object.assign(env, {
    npm_config_cache: path.join(preflightRoot, "npm-cache"), npm_config_logs_dir: logs,
    npm_config_offline: "true", npm_config_userconfig: path.join(preflightRoot, "empty-user.npmrc"),
    npm_config_globalconfig: path.join(preflightRoot, "empty-global.npmrc"), npm_config_update_notifier: "false",
  });
}

async function verifyCachedDsh() {
  const root = path.join(repository, preflightRelative); ordinary(root, true);
  const cache = path.join(root, "npm-cache"), content = path.join(cache, "_cacache"); ordinary(cache, true); ordinary(content, true);
  const reportFile = path.join(root, "report.json"); ordinary(reportFile);
  const report = JSON.parse(fs.readFileSync(reportFile, "utf8"));
  const lockFile = path.join(repository, "vendor/dsh-mobile/package-lock.json"), bytes = fs.readFileSync(lockFile), lock = JSON.parse(bytes);
  const packages = Object.entries(lock.packages).filter(([entry, value]) => entry && value.resolved);
  assert.equal(report.stage, "success"); assert.equal(report.exitCode, 0);
  assert.equal(report.dependencyLockSha256, sha256(bytes));
  assert.equal(report.cachedTarballs, packages.length); assert.equal(report.lockedTarballs, packages.length);
  for (const name of ["empty-user.npmrc", "empty-global.npmrc"]) {
    const file = path.join(root, name); ordinary(file); assert.equal(fs.readFileSync(file, "utf8"), "");
  }
  ordinary(npmCli);
  const npmRequire = createRequire(npmCli), cacache = npmRequire("cacache"), ssri = npmRequire("ssri");
  const versions = [];
  for (const [entry, value] of packages) {
    const url = new URL(value.resolved);
    assert.equal(url.origin, "https://registry.npmjs.org"); assert(!url.username && !url.password && !url.search && !url.hash);
    assert(url.pathname.endsWith(".tgz") && ssri.parse(value.integrity).sha512?.length && !value.hasInstallScript);
    // Read only the explicitly audited workspace cache, never default npm cache
    // or npm configuration. byDigest verifies content integrity without fetch.
    const tarball = await cacache.get.byDigest(content, value.integrity);
    assert(ssri.checkData(tarball, value.integrity), "Audited offline tarball differs from the lock");
    assert(entry.startsWith("node_modules/") && !entry.split("/").includes(".."));
    const metadataFile = path.join(repository, "vendor/dsh-mobile", entry, "package.json"); ordinary(metadataFile);
    const version = JSON.parse(fs.readFileSync(metadataFile, "utf8")).version;
    assert.equal(version, value.version); versions.push({ path: entry, version });
  }
  return { root, cachedTarballs: packages.length, dependencyLockSha256: sha256(bytes), vendorVersions: versions };
}

export function verifyLicenseSources(root = repository) {
  ordinary(root, true);
  return [
    { name: "Liqui Design", source: "src/renderer/liqui/LICENSE", public: "public/third-party/liqui-design-LICENSE.txt", packaged: "dist/third-party/liqui-design-LICENSE.txt", sha256: liquiLicenseSha256 },
    { name: "Archived comparison engine", source: "src/renderer/vendor/liquid-glass/LICENSE", public: "public/third-party/liquid-glass-LICENSE.txt", packaged: "dist/third-party/liquid-glass-LICENSE.txt", sha256: legacyLicenseSha256 },
  ].map(record => {
    for (const file of [record.source, record.public, record.packaged]) {
      const absolute = path.join(root, file); ordinary(absolute);
      assert.equal(fileDigest(absolute), record.sha256, `${record.name} original MIT license differs: ${file}`);
    }
    return record;
  });
}

export function verifyPackagedLicenses(archive, root = repository) {
  ordinary(archive);
  const licenses = verifyLicenseSources(root);
  const entries = new Set(asar.listPackage(archive).map(entry => entry.replace(/^[/\\]+/, "").replaceAll("\\", "/")));
  for (const license of licenses) {
    assert(entries.has(license.packaged), `Original MIT license is missing from asar: ${license.name}`);
    assert.equal(sha256(asar.extractFile(archive, path.normalize(license.packaged))), license.sha256, `Packaged MIT license differs: ${license.name}`);
  }
  return licenses;
}

export async function prepareBuildPlan() {
  const identity = verifyConfiguration(), output = assertNewOutput();
  const assets = discoverRendererAssets();
  const css = assets.filter(file => file.endsWith(".css")).map(file => fs.readFileSync(file, "utf8")).join("\n");
  assert(css.includes("suite-studio-columns") && css.includes("suite-sidebar") && /data-shell=["']?suite/.test(css), "Current dist does not contain the approved real Suite UI");
  assert(css.includes("product-button") && css.includes("liqui-glass") && css.includes("product-dock-tablist"), "Current dist does not contain the real selected Liqui controls");
  assert(/@layer\s+utilities\s*[{;]/.test(css), "Current dist is missing the layered utilities CSS fix; freeze a fresh approved renderer before packaging");
  const audits = { business: auditBusinessSources(), dependencies: auditDependencyChanges(), liquiRegistry: auditLiquiRegistry() };
  const licenses = verifyLicenseSources();
  const cache = await verifyCachedDsh();
  const fixed = ["package.json", "package-lock.json", "scripts/packaging/local-ui-opensource.cjs", "scripts/packaging/ui-opensource-windows.mjs", "scripts/packaging/local-ui-suite.cjs", "scripts/packaging/local-ui-liquid.cjs", bootstrap.BOOTSTRAP_ENTRY,
    "scripts/packaging/before-pack.cjs", "scripts/packaging/after-pack.cjs", "scripts/dsh-mobile/before-pack.cjs", "scripts/dsh-mobile/after-pack.cjs", "vendor/dsh-mobile/package-lock.json",
    "src/renderer/vendor/liquid-glass/LICENSE", "public/third-party/liquid-glass-LICENSE.txt", "src/renderer/liqui/LICENSE", "public/third-party/liqui-design-LICENSE.txt", "scripts/qa/opensource-ui-audit.mjs"];
  const inputs = [...new Set([...fixed.map(file => path.join(repository, file)), ...["dist", "dist-electron", "config"].flatMap(folder => walk(path.join(repository, folder)))])].sort();
  for (const file of inputs) ordinary(file);
  return { identity, output, cache, audits, licenses, assets: assets.map(relative), inputs: inputs.map(file => ({ path: relative(file), sha256: fileDigest(file) })), args: [...buildArgs] };
}

export async function buildPackage() {
  assert.equal(process.platform, "win32", "This isolated profile design is approved only for Windows acceptance");
  assert.equal(process.arch, "x64");
  const plan = await prepareBuildPlan();
  const artifactParent = path.join(repository, "artifacts"); ordinary(artifactParent, true);
  const evidence = fs.mkdtempSync(path.join(artifactParent, "ui-opensource-windows-build-"));
  const report = { schemaVersion: 1, ...plan.identity, command: `npm ${plan.args.join(" ")}`, startedAt: new Date().toISOString(), outputExistedBeforeBuild: false,
    cache: relative(path.join(plan.cache.root, "npm-cache")), cachedTarballsVerified: plan.cache.cachedTarballs,
    usedEmptyNpmUserAndGlobalConfigs: true, productionHooksSkipped: false, packageLaunched: false, installed: false, published: false,
    rendererAssets: plan.assets, sourceAuditsBefore: plan.audits, originalMitLicenses: plan.licenses, inputsBefore: plan.inputs, vendorDependenciesBefore: plan.cache.vendorVersions };
  const reportPath = path.join(evidence, "build-report.json"), save = () => fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + "\n");
  save();
  const parent = path.dirname(plan.output);
  if (absent(parent)) fs.mkdirSync(parent);
  ordinary(parent, true); assertNewOutput();
  fs.mkdirSync(plan.output); // exclusive reservation; never remove a failed/old package
  const log = fs.createWriteStream(path.join(evidence, "builder.log"), { flags: "wx" });
  console.log(`Open Source builder evidence: ${relative(evidence)}`);
  let exitCode;
  try {
    exitCode = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [npmCli, ...plan.args], { cwd: repository, env: createBuildEnvironment(process.env, plan.cache.root, evidence), windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      for (const stream of [child.stdout, child.stderr]) stream.on("data", bytes => { log.write(bytes); process.stdout.write(bytes); });
      child.on("error", reject); child.on("close", resolve);
    });
  } catch (error) { report.failure = { name: error.name, code: error.code || "BUILD_START_FAILED" }; throw error; }
  finally {
    await new Promise(resolve => log.end(resolve));
    report.completedAt = new Date().toISOString(); report.exitCode = exitCode ?? null;
    report.inputsAfter = plan.inputs.map(item => ({ path: item.path, sha256: fileDigest(path.join(repository, item.path)) }));
    report.sourceInputsUnchanged = report.inputsAfter.every((item, index) => item.sha256 === plan.inputs[index].sha256);
    save();
  }
  assert.equal(exitCode, 0, "Builder failed; partial output retained, not overwritten or removed");
  assert(report.sourceInputsUnchanged, "Frozen build inputs changed during packaging");
  return { evidence: relative(evidence), exitCode, sourceInputsUnchanged: report.sourceInputsUnchanged, packageLaunched: false, installed: false, published: false };
}

async function fileHash(file) {
  const digest = createHash("sha256"); for await (const bytes of fs.createReadStream(file)) digest.update(bytes); return digest.digest("hex");
}
function verifyPeX64(file) {
  const fd = fs.openSync(file, "r");
  try {
    const header = Buffer.alloc(64); assert.equal(fs.readSync(fd, header, 0, 64, 0), 64); assert.equal(header.toString("ascii", 0, 2), "MZ");
    const offset = header.readUInt32LE(60); assert(offset >= 64 && offset < 1024 * 1024);
    const pe = Buffer.alloc(6); assert.equal(fs.readSync(fd, pe, 0, 6, offset), 6); assert.equal(pe.readUInt32LE(0), 0x4550); assert.equal(pe.readUInt16LE(4), 0x8664);
  } finally { fs.closeSync(fd); }
}

export async function verifyPackage() {
  const identity = verifyConfiguration(), outputParent = path.join(repository, identity.output), output = path.join(outputParent, "win-unpacked");
  ordinary(outputParent, true); ordinary(output, true);
  const packageFiles = walk(output); // reject profiles/links before recursive hashes
  const executable = path.join(output, `${config.productName}.exe`); ordinary(executable); verifyPeX64(executable);
  const archive = path.join(output, "resources/app.asar"); ordinary(archive);
  const entries = new Set(asar.listPackage(archive).map(entry => entry.replace(/^[/\\]+/, "").replaceAll("\\", "/")));
  const metadata = JSON.parse(asar.extractFile(archive, "package.json").toString("utf8"));
  assert.equal(metadata.version, base.version); assert.equal(metadata.main, bootstrap.BOOTSTRAP_ENTRY); assert.equal(metadata.xinyingLocalPreview, bootstrap.PREVIEW_BUILD);
  assert.equal(sha256(asar.extractFile(archive, path.normalize(bootstrap.BOOTSTRAP_ENTRY))), fileDigest(path.join(repository, bootstrap.BOOTSTRAP_ENTRY)));
  assert(entries.has(bootstrap.REAL_MAIN), "Real backend entry is missing");
  const licenses = verifyPackagedLicenses(archive);
  const audits = { business: auditBusinessSources(), dependencies: auditDependencyChanges(), liquiRegistry: auditLiquiRegistry() };
  const compiled = [];
  discoverRendererAssets();
  for (const folder of ["dist", "dist-electron", "config"]) for (const file of walk(path.join(repository, folder))) {
    const entry = relative(file); assert(entries.has(entry), `Current application artifact is missing: ${entry}`);
    const digest = await fileHash(file); assert.equal(sha256(asar.extractFile(archive, path.normalize(entry))), digest, `Current artifact differs: ${entry}`);
    compiled.push({ path: entry, sha256: digest });
  }
  const resources = path.join(output, "resources");
  for (const item of [...base.build.extraResources, ...base.build.win.extraResources]) ordinary(path.join(resources, item.to), true);
  // Unchanged static metadata/hash validators; never load Electron/main/native
  // modules or invoke the production copy/install hooks from this verifier.
  const media = require(path.join(repository, "dist-electron/main/ai/media-binaries.js"));
  const python = require(path.join(repository, "dist-electron/main/ai/python-runtime.js"));
  const mediaManifest = await media.verifyAiMediaBundle(path.join(resources, "media-tools"), "win32-x64");
  const pythonManifest = python.verifyAiPythonBundle(path.join(resources, "python-runtime"), "win32-x64");
  const dsh = path.join(resources, "dsh-mobile"); ordinary(dsh, true);
  const lockBytes = fs.readFileSync(path.join(repository, "vendor/dsh-mobile/package-lock.json")), lock = JSON.parse(lockBytes);
  assert.equal(await fileHash(path.join(dsh, "package-lock.json")), sha256(lockBytes));
  let dependencyCount = 0;
  for (const [entry, value] of Object.entries(lock.packages)) {
    if (!entry) continue;
    assert(entry.startsWith("node_modules/") && !entry.split("/").includes(".."));
    const file = path.join(dsh, entry, "package.json"); ordinary(file); assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).version, value.version); dependencyCount++;
  }
  const files = [];
  for (const file of packageFiles) files.push({ path: path.relative(output, file).split(path.sep).join("/"), bytes: ordinary(file).size, sha256: await fileHash(file) });
  return { schemaVersion: 1, kind: "windows-opensource-ui-validation-package-static-manifest", createdAt: new Date().toISOString(), ...identity,
    main: metadata.main, previewBuild: metadata.xinyingLocalPreview, command: `npm ${buildArgs.join(" ")}`,
    checks: { staticChecksPassed: true, win32X64Executable: true, isolatedBootstrapMatchesSource: true, upstreamMitLicenseOriginalMatchesPackaged: true, liquiDesignOriginalMitLicenseMatchesSourcePublicDistAndAsar: true,
      compiledArtifactsMatchCurrentDist: compiled.length, productionHooksRetainedInConfiguration: true, productionHookExecution: "consult-separate-builder-exit-and-log-evidence",
      mediaBundleHashesAndArchitecture: mediaManifest.target, pythonBundleHashes: pythonManifest.target, dshLockMatchesSource: true, dshLockedDependencyVersions: dependencyCount,
      profileDirectoriesPresent: false, executableLaunchedByVerifier: false, accountOrGenerationActionsPerformed: false, windowsRuntimeAcceptance: "not-asserted-by-static-verifier", macBuiltOrAccepted: false, installedOrPublished: false },
    limitations: ["Static checks do not prove native ABI/runtime, GUI, visual, MCP or account/generation acceptance.", "The reused executable-adjacent Windows bootstrap is not an approved macOS profile design.", "Production hook execution must be proven separately by the builder report; business-source audit remains separate."],
    originalMitLicenses: licenses.map(license => ({ ...license, matchesOriginal: true, matchesPackaged: true })), sourceAudits: audits, compiledArtifacts: compiled, files };
}

async function main() {
  const args = process.argv.slice(2);
  assert(args.length === 1 && ["--preflight", "--build", "--verify"].includes(args[0]), "Use exactly one explicit action: --preflight (read-only), --build (after visual acceptance), or --verify (after build)");
  if (args[0] === "--preflight") {
    const plan = await prepareBuildPlan();
    console.log(JSON.stringify({ ...plan.identity, packageBuilt: false, readOnlyPreflight: true, outputAbsent: true, rendererAssets: plan.assets,
      frozenInputFiles: plan.inputs.length, originalMitLicensesVerified: plan.licenses.map(license => ({ name: license.name, sha256: license.sha256 })), businessSourceFilesUnchanged: plan.audits.business.files, exactDependencyAuditPassed: true, liquiRegistryAuditPassed: true, cachedDshTarballsVerified: plan.cache.cachedTarballs, cache: relative(path.join(plan.cache.root, "npm-cache")), emptyNpmUserAndGlobalConfigs: true,
      productionHooksRetained: true, buildExecuted: false, packageLaunched: false, installed: false, published: false, macBuiltOrAccepted: false }, null, 2));
  } else if (args[0] === "--build") console.log(JSON.stringify(await buildPackage(), null, 2));
  else {
    const manifest = await verifyPackage(), output = path.join(repository, config.directories.output, "ui-opensource-windows-manifest.json");
    fs.writeFileSync(output, JSON.stringify(manifest, null, 2) + "\n", { flag: "wx" });
    console.log(JSON.stringify({ staticChecksPassed: true, files: manifest.files.length, manifest: relative(output), executableLaunched: false }, null, 2));
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error.message); process.exitCode = 1; });
