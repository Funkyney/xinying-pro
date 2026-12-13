import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import * as asar from "@electron/asar";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(import.meta.url);
const base = require("../../package.json");
const config = require("./local-ui-liquid.cjs");
const bootstrap = require("./ui-liquid-bootstrap.cjs");
const outputParent = path.join(repository, config.directories.output);
const output = path.join(outputParent, "win-unpacked");
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const relative = file => path.relative(output, file).split(path.sep).join("/");
const forbiddenNames = new Set([bootstrap.ROOT_FOLDER, "xinying-pro-pure-mcp-local-preview", bootstrap.OWNER_FILE]);

function ordinary(file, directory = false) {
  const stat = fs.lstatSync(file);
  assert.equal(stat.isSymbolicLink(), false, "Links are not accepted in a validation package");
  assert.equal(directory ? stat.isDirectory() : stat.isFile(), true, "Expected an ordinary package entry");
  if (directory) assert.equal(fs.realpathSync(file).toLocaleLowerCase("en-US"), path.resolve(file).toLocaleLowerCase("en-US"), "Package directory resolves elsewhere");
  return stat;
}

export function verifyConfiguration() {
  assert.equal(config.appId, `${base.build.appId}.ui.liquid.validation`);
  assert.equal(config.productName, "心影Pro UI 验收版");
  assert.equal(config.directories.output, "test-results/ui-liquid-20261213");
  assert.equal(config.publish, null);
  assert.equal(config.beforePack, base.build.beforePack);
  assert.equal(config.afterPack, base.build.afterPack);
  assert.deepEqual(config.extraResources, base.build.extraResources);
  assert.deepEqual(config.asarUnpack, base.build.asarUnpack);
  assert.deepEqual(config.win.extraResources, base.build.win.extraResources);
  assert.equal(config.extraMetadata.main, bootstrap.BOOTSTRAP_ENTRY);
  assert.equal(config.extraMetadata.xinyingLocalPreview, bootstrap.PREVIEW_BUILD);
  assert.equal(Object.hasOwn(config.extraMetadata, "version"), false);
  for (const pattern of base.build.files) assert(config.files.includes(pattern));
  return { sourceVersion: base.version, target: "win32-x64", output: config.directories.output, publish: "never" };
}

function walk(root, excludeForbidden = true) {
  ordinary(root, true);
  const files = [];
  for (const name of fs.readdirSync(root).sort()) {
    // Reject before descending; never inspect a validation/user profile.
    if (excludeForbidden) assert(!forbiddenNames.has(name), "Package already contains a profile; static verification stopped without opening it");
    const file = path.join(root, name);
    const stat = fs.lstatSync(file);
    assert.equal(stat.isSymbolicLink(), false, "Linked package entry rejected");
    if (stat.isDirectory()) files.push(...walk(file, excludeForbidden));
    else { ordinary(file); files.push(file); }
  }
  return files;
}

function assertWindowsX64Executable(file) {
  const fd = fs.openSync(file, "r");
  try {
    const header = Buffer.alloc(64);
    assert.equal(fs.readSync(fd, header, 0, 64, 0), 64);
    assert.equal(header.toString("ascii", 0, 2), "MZ");
    const offset = header.readUInt32LE(60);
    assert(offset >= 64 && offset < 1024 * 1024);
    const pe = Buffer.alloc(6);
    assert.equal(fs.readSync(fd, pe, 0, 6, offset), 6);
    assert.equal(pe.readUInt32LE(0), 0x4550);
    assert.equal(pe.readUInt16LE(4), 0x8664);
  } finally { fs.closeSync(fd); }
}

async function fileHash(file) {
  const digest = createHash("sha256");
  for await (const bytes of fs.createReadStream(file)) digest.update(bytes);
  return digest.digest("hex");
}

export async function verifyPackage() {
  const identity = verifyConfiguration();
  ordinary(outputParent, true);
  ordinary(output, true);
  // Inventory first rejects links and profile roots before any recursive hashing.
  const packageFiles = walk(output);
  const executable = path.join(output, `${config.productName}.exe`);
  ordinary(executable);
  assertWindowsX64Executable(executable);
  const archive = path.join(output, "resources/app.asar");
  ordinary(archive);
  const entries = new Set(asar.listPackage(archive).map(entry => entry.replace(/^[/\\]+/, "").replaceAll("\\", "/")));
  const metadata = JSON.parse(asar.extractFile(archive, "package.json").toString("utf8"));
  assert.equal(metadata.version, base.version);
  assert.equal(metadata.main, bootstrap.BOOTSTRAP_ENTRY);
  assert.equal(metadata.xinyingLocalPreview, bootstrap.PREVIEW_BUILD);
  const bootstrapBytes = asar.extractFile(archive, path.normalize(bootstrap.BOOTSTRAP_ENTRY));
  assert.equal(hash(bootstrapBytes), hash(fs.readFileSync(path.join(repository, bootstrap.BOOTSTRAP_ENTRY))));
  assert(entries.has(bootstrap.REAL_MAIN), "Real backend entry is missing");
  const licenseEntry = "dist/third-party/liquid-glass-LICENSE.txt";
  const licenseSha256 = "d2efc5797d974d50e4a7e6270bd6564be163ce3406d58398c5ddbc886e08d669";
  for (const file of ["src/renderer/vendor/liquid-glass/LICENSE", "public/third-party/liquid-glass-LICENSE.txt", licenseEntry]) {
    assert.equal(await fileHash(path.join(repository, file)), licenseSha256, `Pinned upstream MIT license differs: ${file}`);
  }
  assert(entries.has(licenseEntry), "Upstream MIT license missing from packaged renderer");
  assert.equal(hash(asar.extractFile(archive, path.normalize(licenseEntry))), licenseSha256, "Packaged upstream MIT license differs from original");

  const compiled = [];
  for (const sourceFolder of ["dist", "dist-electron", "config"]) {
    for (const file of walk(path.join(repository, sourceFolder), false)) {
      const entry = path.relative(repository, file).split(path.sep).join("/");
      assert(entries.has(entry), `Current application artifact missing: ${entry}`);
      const sourceHash = await fileHash(file);
      assert.equal(hash(asar.extractFile(archive, path.normalize(entry))), sourceHash, `Current application artifact differs: ${entry}`);
      compiled.push({ path: entry, sha256: sourceHash });
    }
  }

  const resources = path.join(output, "resources");
  for (const item of [...base.build.extraResources, ...base.build.win.extraResources]) {
    ordinary(path.join(resources, item.to), true);
  }
  // These imported modules only validate metadata, architecture and file hashes.
  // No binary, Electron entry, hook with copies/deletes, or network is executed.
  const media = require(path.join(repository, "dist-electron/main/ai/media-binaries.js"));
  const python = require(path.join(repository, "dist-electron/main/ai/python-runtime.js"));
  const mediaManifest = await media.verifyAiMediaBundle(path.join(resources, "media-tools"), "win32-x64");
  const pythonManifest = python.verifyAiPythonBundle(path.join(resources, "python-runtime"), "win32-x64");
  const dshRoot = path.join(resources, "dsh-mobile");
  ordinary(dshRoot, true);
  const dshLockSource = fs.readFileSync(path.join(repository, "vendor/dsh-mobile/package-lock.json"));
  assert.equal(await fileHash(path.join(dshRoot, "package-lock.json")), hash(dshLockSource));
  const dshLock = JSON.parse(dshLockSource);
  let dshDependencyCount = 0;
  for (const [entry, item] of Object.entries(dshLock.packages)) {
    if (!entry) continue;
    assert(entry.startsWith("node_modules/") && !entry.split("/").includes(".."));
    const metadataPath = path.join(dshRoot, entry, "package.json");
    ordinary(metadataPath);
    assert.equal(JSON.parse(fs.readFileSync(metadataPath, "utf8")).version, item.version, `DSH locked version differs: ${entry}`);
    dshDependencyCount += 1;
  }
  assert.equal(dshDependencyCount, 90);

  const files = [];
  for (const file of packageFiles) files.push({ path: relative(file), bytes: ordinary(file).size, sha256: await fileHash(file) });
  return {
    schemaVersion: 1,
    kind: "windows-ui-validation-package-static-manifest",
    createdAt: new Date().toISOString(),
    ...identity,
    appId: config.appId,
    productName: config.productName,
    main: metadata.main,
    previewBuild: metadata.xinyingLocalPreview,
    command: "npm exec --offline -- electron-builder --win --x64 --dir --config scripts/packaging/local-ui-liquid.cjs --publish never",
    checks: {
      staticChecksPassed: true,
      win32X64Executable: true,
      isolatedBootstrapMatchesSource: true,
      upstreamMitLicenseOriginalMatchesPackaged: true,
      compiledArtifactsMatchCurrentDist: compiled.length,
      productionHooksRetainedInConfiguration: true,
      productionHookExecution: "consult-separate-builder-exit-and-log-evidence",
      mediaBundleHashesAndArchitecture: mediaManifest.target,
      pythonBundleHashes: pythonManifest.target,
      dshLockMatchesSource: true,
      dshLockedDependencyVersions: dshDependencyCount,
      profileDirectoriesPresent: false,
      executableLaunchedByVerifier: false,
      accountOrGenerationActionsPerformed: false,
      windowsRuntimeAcceptance: "not-asserted-by-static-verifier",
      macBuiltOrAccepted: false,
      installedOrPublished: false,
    },
    limitations: [
      "Compiled byte equality is not a replacement for the separate business-source baseline audit.",
      "Static architecture checks do not execute native modules or prove Electron ABI/runtime compatibility.",
      "This manifest does not claim GUI, visual, account, MCP or generation acceptance.",
      "This Windows executable-adjacent isolation configuration is not an approved macOS package.",
    ],
    upstreamMitLicense: { path: licenseEntry, sha256: licenseSha256, matchesOriginal: true },
    compiledArtifacts: compiled,
    files,
  };
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === "--preflight") {
    console.log(JSON.stringify({ ...verifyConfiguration(), packageBuilt: false, configurationOnly: true }, null, 2));
    return;
  }
  assert.equal(args.length, 0, "Use --preflight for configuration-only checks, or no arguments after a successful build");
  const manifest = await verifyPackage();
  const manifestPath = path.join(outputParent, "ui-liquid-windows-manifest.json");
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", { flag: "wx" });
  console.log(JSON.stringify({ staticChecksPassed: true, files: manifest.files.length, manifest: path.relative(repository, manifestPath).split(path.sep).join("/") }, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
