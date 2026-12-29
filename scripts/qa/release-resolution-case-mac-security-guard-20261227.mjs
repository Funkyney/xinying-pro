import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { auditCurrentReleasePackageTransition, verifyCurrentReviewedReleasePackageManifest } from "./release-resolution-case-mac-approval-20261227.mjs";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const reviewedElectronVersion = "43.9.2";
export const reviewedMediumPackages = Object.freeze([
  "@electron/asar", "@electron/universal", "app-builder-lib", "dmg-builder", "electron-builder",
  "electron-builder-squirrel-windows", "electron-winstaller", "glob", "minimatch", "rimraf", "temp",
]);
export const reviewedMediumAdvisories = Object.freeze({
  glob: Object.freeze(["GHSA-c6wh-w8c3-cv3g"]),
  minimatch: Object.freeze(["GHSA-g3hv-75wg-m249", "GHSA-c859-jr93-m5j4"]),
});
// Current live inventory, independently reviewed for this release. Keep the
// broader historical package ban below for actual packaged-runtime scanning.
export const reviewedResidualAuditPackages = Object.freeze([
  "@electron/universal", "app-builder-lib", "dmg-builder", "electron-builder",
  "electron-builder-squirrel-windows", "minimatch",
]);
export const reviewedResidualAuditAdvisories = Object.freeze({
  minimatch: Object.freeze(["GHSA-g3hv-75wg-m249", "GHSA-c859-jr93-m5j4"]),
});
const reviewed = new Set(reviewedMediumPackages);
const sha = value => createHash("sha256").update(value).digest("hex");
const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const nodePattern = /^(?:node_modules\/(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+)(?:\/node_modules\/(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+)*$/;
const nodeName = name => name.slice(name.lastIndexOf("node_modules/") + 13);
const auditCache = new Map();
const guardedManagers = new WeakSet(), guardedPackagers = new WeakSet();

/** Resolve npm's nested packages, including peers. A dev flag is NOT proof that
 * a package is absent from the runtime graph. Optional peers may be missing. */
export function productionDependencyClosure(pkg, lock) {
  assert(record(pkg) && record(lock?.packages) && record(lock.packages[""]), "A complete lockfile is required");
  const resolve = (owner, name) => {
    assert(/^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/.test(name), "Invalid dependency name");
    for (;;) {
      const candidate = `${owner ? `${owner}/` : ""}node_modules/${name}`;
      if (Object.hasOwn(lock.packages, candidate)) return candidate;
      if (!owner) return null;
      const index = owner.lastIndexOf("/node_modules/"); owner = index < 0 ? "" : owner.slice(0, index);
    }
  };
  const queue = [], reached = new Set();
  const append = (owner, item) => {
    for (const field of ["dependencies", "optionalDependencies", "peerDependencies"]) {
      assert(item[field] === undefined || record(item[field]), "Invalid dependency declaration");
      for (const name of Object.keys(item[field] ?? {})) {
        const candidate = resolve(owner, name);
        const optional = field === "optionalDependencies" || Object.hasOwn(item.optionalDependencies ?? {}, name)
          || (field === "peerDependencies" && item.peerDependenciesMeta?.[name]?.optional === true);
        assert(candidate || optional, `Required production dependency is missing: ${name}`);
        if (candidate) queue.push(candidate);
      }
    }
  };
  append("", pkg);
  for (let index = 0; index < queue.length; index++) {
    const name = queue[index]; if (reached.has(name)) continue;
    assert(nodePattern.test(name) && record(lock.packages[name]) && !lock.packages[name].link, "Linked/invalid production lock node");
    reached.add(name); append(name, lock.packages[name]);
  }
  return reached;
}

/** Pure, fail-closed audit policy. This is a narrow temporary acceptance of
 * reviewed BUILD risks, not a repair, general severity waiver or dev shortcut. */
export function verifyReleaseAudit(audit, pkg, lock, auditExitCode) {
  assert(auditExitCode === 0 || auditExitCode === 1, "npm audit failed rather than reporting findings");
  assert(record(audit) && !audit.error && audit.auditReportVersion === 2 && record(audit.vulnerabilities), "Invalid/incomplete npm audit JSON");
  const counts = audit.metadata?.vulnerabilities;
  assert(record(counts), "Missing audit severity totals");
  for (const key of ["info", "low", "moderate", "high", "critical", "total"]) assert(Number.isSafeInteger(counts[key]) && counts[key] >= 0, "Invalid audit severity totals");
  assert.equal(counts.high, 0, "High vulnerabilities block release");
  assert.equal(counts.critical, 0, "Critical vulnerabilities block release");
  assert.equal(counts.low + counts.info, 0, "Only the explicitly reviewed moderate findings can be accepted");
  const entries = Object.entries(audit.vulnerabilities);
  // This frozen release still has these known findings. A blank/partial report
  // is not evidence that they were fixed, nor permission to claim zero risk.
  assert.deepEqual(entries.map(([name]) => name).sort(), [...reviewedResidualAuditPackages].sort(), "The complete reviewed moderate audit inventory is required");
  assert.equal(counts.total, entries.length, "Audit finding totals disagree");
  assert.equal(counts.moderate, entries.length, "Audit moderate totals disagree");
  assert.equal(auditExitCode, entries.length ? 1 : 0, "npm audit status and JSON disagree");
  const dependencies = audit.metadata?.dependencies;
  assert(record(dependencies), "Missing complete audit dependency metadata");
  for (const key of ["prod", "dev", "optional", "peer", "peerOptional", "total"]) assert(Number.isSafeInteger(dependencies[key]) && dependencies[key] >= 0, "Invalid audit dependency metadata");
  assert.equal(dependencies.total, Object.keys(lock.packages).length - 1, "Audit dependency inventory differs from the reviewed lock");
  const production = productionDependencyClosure(pkg, lock), advisories = new Set(), nodes = new Set();
  for (const [name, item] of entries) {
    assert(reviewed.has(name) && item.name === name && item.severity === "moderate", `Unreviewed vulnerability/package: ${name}`);
    assert(Array.isArray(item.nodes) && item.nodes.length > 0 && new Set(item.nodes).size === item.nodes.length, "Missing/duplicate vulnerable lock nodes");
    const expectedNodes = name === "minimatch" ? ["node_modules/@electron/universal/node_modules/minimatch", "node_modules/minimatch"] : [`node_modules/${name}`];
    assert.deepEqual([...item.nodes].sort(), expectedNodes.sort(), "Unknown/incomplete reviewed vulnerable nodes");
    for (const node of item.nodes) {
      assert(typeof node === "string" && nodePattern.test(node) && nodeName(node) === name && record(lock.packages[node]), "Unknown vulnerable lock node");
      assert(!lock.packages[node].link && !production.has(node), `Vulnerable package is production-reachable: ${name}`);
      nodes.add(node);
    }
    assert(Array.isArray(item.via) && item.via.length > 0, "Missing advisory provenance");
    for (const via of item.via) {
      if (typeof via === "string") {
        assert(reviewed.has(via) && Object.hasOwn(audit.vulnerabilities, via), "Unknown/incomplete transitive advisory");
      } else {
        assert(record(via) && via.name === name && via.severity === "moderate", "Unknown direct advisory");
        const id = typeof via.url === "string" && /^https:\/\/github\.com\/advisories\/(GHSA-[a-z0-9-]+)$/.exec(via.url)?.[1];
        assert(id && reviewedResidualAuditAdvisories[name]?.includes(id), "Unreviewed GHSA blocks release");
        advisories.add(id);
      }
    }
  }
  // Reject forged cycles containing no reviewed underlying advisory.
  const resolves = (name, visited = new Set()) => {
    if (visited.has(name)) return false;
    visited = new Set([...visited, name]);
    return audit.vulnerabilities[name].via.some(via => typeof via !== "string" || resolves(via, visited));
  };
  for (const [name] of entries) assert(resolves(name), "Advisory chain has no reviewed GHSA");
  assert.deepEqual([...advisories].sort(), Object.values(reviewedResidualAuditAdvisories).flat().sort(), "The complete reviewed GHSA inventory is required");
  assert.equal(lock.packages["node_modules/electron"]?.version, reviewedElectronVersion, "The reviewed Electron runtime is required");
  return { accepted: true, high: 0, critical: 0, residualModerate: entries.length, residualPackages: entries.map(([name]) => name).sort(),
    advisories: [...advisories].sort(), vulnerableBuildNodes: [...nodes].sort(), productionReachableVulnerabilities: 0,
    risk: entries.length ? "Reviewed moderate build-tool vulnerabilities remain; guarded, NOT fixed." : "No reported vulnerabilities in this audit snapshot." };
}

/** Check both the spelled path and its actual nearest-existing ancestor. This
 * also catches safe-looking children of a redirected brace-containing path. */
export function assertSafeBuildPath(candidate, label = "build path") {
  const clean = value => assert(typeof value === "string" && value.length > 0 && value.length < 32768 && !/[{}\p{Cc}]/u.test(value), `Unsafe ${label}: braces/control characters are forbidden`);
  clean(candidate); assert(path.isAbsolute(candidate), `Absolute ${label} required`);
  const absolute = path.resolve(candidate); clean(absolute);
  let nearest = absolute;
  for (;;) {
    try { fs.lstatSync(nearest); break; }
    catch (error) { if (error.code !== "ENOENT") throw error; const parent = path.dirname(nearest); assert.notEqual(parent, nearest, `No existing ancestor for ${label}`); nearest = parent; }
  }
  const realAncestor = fs.realpathSync.native(nearest); clean(realAncestor);
  const realCandidate = path.resolve(realAncestor, path.relative(nearest, absolute)); clean(realCandidate);
  return { absolute, nearestExisting: nearest, realAncestor, realCandidate };
}

function fileSets(value) {
  if (value === undefined || value === null) return [];
  const result = [];
  for (const entry of Array.isArray(value) ? value : [value]) {
    const item = typeof entry === "string" ? { filter: [entry] } : entry;
    assert(record(item) && Object.keys(item).every(key => ["from", "to", "filter"].includes(key)), "Unreviewed file matcher options");
    const normalized = { from: item.from === "." ? "" : item.from ?? "", to: item.to === "." ? "" : item.to ?? "",
      filter: item.filter === undefined ? [] : Array.isArray(item.filter) ? item.filter : [item.filter] };
    assert(typeof normalized.from === "string" && typeof normalized.to === "string" && normalized.filter.every(filter => typeof filter === "string"), "Invalid file matcher");
    const previous = result.at(-1);
    if (!normalized.from && !normalized.to && previous && !previous.from && !previous.to) previous.filter.push(...normalized.filter);
    else result.push(normalized);
  }
  return result;
}

/** Pure comparison against the independently hash-approved source build. */
export function verifyReleaseConfiguration(reviewedBuild, effective, context) {
  assert(record(reviewedBuild) && record(effective), "Reviewed/effective build configuration required");
  assert.deepEqual(reviewedBuild.win?.target, [{ target: "nsis", arch: ["x64"] }], "Only reviewed Windows NSIS x64 is allowed");
  assert.deepEqual(reviewedBuild.mac?.target, [{ target: "dmg", arch: ["universal"] }, { target: "zip", arch: ["universal"] }], "Only reviewed macOS universal DMG/ZIP is allowed");
  for (const scope of [null, "win", "mac", "linux", "nsis", "dmg"]) {
    const before = scope ? reviewedBuild[scope] ?? {} : reviewedBuild, after = scope ? effective[scope] ?? {} : effective;
    for (const name of ["files", "extraFiles", "extraResources"]) assert.deepEqual(fileSets(after[name]), fileSets(before[name]), `Unreviewed ${scope ?? "root"}.${name} matchers`);
    for (const name of ["asar", "asarUnpack", "x64ArchFiles", "singleArchFiles", "mergeASARs", "extraMetadata", "includeSubNodeModules", "disableDefaultIgnoredFiles"]) assert.deepEqual(after[name], before[name], `Unreviewed ${scope ?? "root"}.${name}`);
    if (scope === "mac" || scope === "win") assert.deepEqual(after.target, before.target, "Unreviewed installer targets");
  }
  assert.equal(effective.electronDist, undefined, "Unreviewed Electron distribution override");
  assert(effective.electronVersion === undefined || effective.electronVersion === reviewedElectronVersion, "Unreviewed Electron version override");
  assert.deepEqual(effective.electronDownload, reviewedBuild.electronDownload, "Unreviewed Electron download configuration");
  assert.equal(effective.asar, true, "Production ASAR is required");
  assert.deepEqual(effective.directories?.output, reviewedBuild.directories?.output, "Unreviewed output override");
  const normalized = value => {
    const result = structuredClone(value);
    result.directories = { buildResources: "build", ...result.directories };
    for (const scope of [result, ...["win", "mac", "linux", "nsis", "dmg"].map(key => result[key]).filter(Boolean)]) {
      for (const field of ["files", "extraFiles", "extraResources"]) scope[field] = fileSets(scope[field]);
    }
    return result;
  };
  const before = normalized(reviewedBuild), after = normalized(effective);
  // The release workflow's only non-source config changes are these exact
  // signing settings. Hooks, project layout, app identity and ALL other keys
  // remain frozen, not just the handful of familiar matcher properties.
  const signing = { sign: "scripts/macos/sign-native-only.cjs", identity: "-",
    entitlements: "scripts/macos/entitlements-adhoc.plist", entitlementsInherit: "scripts/macos/entitlements-adhoc.plist" };
  for (const [key, allowed] of Object.entries(signing)) {
    if (after.mac?.[key] === before.mac?.[key]) continue;
    assert.equal(after.mac?.[key], allowed, `Unreviewed macOS signing override: ${key}`);
    if (Object.hasOwn(before.mac, key)) after.mac[key] = before.mac[key]; else delete after.mac[key];
  }
  if (after.electronVersion === reviewedElectronVersion && before.electronVersion === undefined) delete after.electronVersion;
  assert.deepEqual(after, before, "Unreviewed effective release configuration (including hooks/project layout)");
  assert(context.platform === "win32" || context.platform === "darwin", "Unreviewed release platform");
  const targets = context.targets?.map(target => typeof target === "string" ? target : target.name).sort();
  assert.deepEqual(targets, context.platform === "win32" ? ["nsis"] : ["dmg", "zip"], "Actual release targets must not include Squirrel/other formats");
  if (context.platform === "win32") assert(context.arch === 1 || context.arch === "x64", "Windows release must be x64");
  else assert(context.arch === 4 || context.arch === "universal"
    || ((context.arch === 1 || context.arch === "x64") && context.appOutDir?.endsWith("-x64-temp"))
    || ((context.arch === 3 || context.arch === "arm64") && context.appOutDir?.endsWith("-arm64-temp")), "macOS release must be universal, not a standalone thin build");
  return true;
}

function ordinaryJson(file) {
  assertSafeBuildPath(path.resolve(file), "JSON input");
  const stat = fs.lstatSync(file); assert(stat.isFile() && !stat.isSymbolicLink() && stat.size <= 8 * 1024 * 1024, "Ordinary bounded JSON required");
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function cachePaths(root, config, env = process.env) {
  const user = os.homedir(), local = env.LOCALAPPDATA || path.join(user, "AppData", "Local");
  const cache = process.platform === "win32" ? local : process.platform === "darwin" ? path.join(user, "Library", "Caches") : env.XDG_CACHE_HOME || path.join(user, ".cache");
  return { project: root, cwd: process.cwd(), temporary: os.tmpdir(),
    npmCache: env.npm_config_cache || (process.platform === "win32" ? path.join(local, "npm-cache") : path.join(user, ".npm")),
    electronCache: env.ELECTRON_CACHE || path.join(cache, "electron"), builderCache: env.ELECTRON_BUILDER_CACHE || path.join(cache, "electron-builder"),
    output: path.resolve(root, config.directories.output),
    ...Object.fromEntries(["TEMP", "TMP", "TMPDIR", "APP_BUILDER_TMP_DIR", "XDG_CACHE_HOME"].filter(key => env[key]).map(key => [key, path.resolve(env[key])])) };
}

async function liveAudit(root, pkg, lock, lockHash) {
  const key = `${root}:${lockHash}`;
  if (auditCache.has(key)) return auditCache.get(key);
  const npm = process.env.npm_execpath;
  assert(npm && path.basename(npm) === "npm-cli.js", "Run release packaging through npm/npx with its actual npm CLI");
  assertSafeBuildPath(path.resolve(npm), "npm CLI");
  let stdout, status = 0;
  try { ({ stdout } = await promisify(execFile)(process.execPath, [npm, "audit", "--json", "--ignore-scripts"], { cwd: root, windowsHide: true, timeout: 120_000, maxBuffer: 8 * 1024 * 1024 })); }
  catch (error) { assert.equal(error.code, 1, "npm audit could not complete"); stdout = error.stdout; status = 1; }
  assert.equal(sha(fs.readFileSync(path.join(root, "package-lock.json"))), lockHash, "Lock changed during npm audit");
  const report = verifyReleaseAudit(JSON.parse(stdout), pkg, lock, status); auditCache.set(key, report); return report;
}

async function checkBuildContext(context) {
  assert.equal(context?.electronPlatformName, "darwin", "Only the separately authorized macOS release may use this guard");
  const packager = context?.packager, info = packager?.info, root = path.resolve(packager?.projectDir ?? info?.projectDir ?? "");
  assert(packager && info && root === repository, "The actual release project/packager is required");
  const config = packager.config;
  const paths = { ...cachePaths(root, config), appOutput: context.appOutDir, buildOutput: context.outDir };
  for (const [label, candidate] of Object.entries(paths)) assertSafeBuildPath(candidate, label);
  const packageBytes = fs.readFileSync(path.join(root, "package.json"));
  const source = verifyCurrentReviewedReleasePackageManifest(packageBytes); // Exact current patch approval chained to the unchanged security stage.
  const transition = auditCurrentReleasePackageTransition(root);
  verifyReleaseConfiguration(source.build, config, { platform: context.electronPlatformName, arch: context.arch, targets: context.targets, appOutDir: context.appOutDir });
  assert.equal(info.framework?.version, reviewedElectronVersion, "Builder must use the reviewed Electron runtime");
  const manager = info.tempDirManager;
  assert(manager && typeof manager.getTempFile === "function" && typeof info.stageDirPathCustomizer === "function", "Actual temporary/stage path managers required");
  assertSafeBuildPath(await manager.rootTempDir, "actual builder temporary root");
  for (const entry of manager.tempFiles ?? []) assertSafeBuildPath(entry.path, "existing builder temporary/stage path");
  if (!guardedManagers.has(manager)) {
    const getTempFile = manager.getTempFile;
    manager.getTempFile = async function (...args) { const candidate = await getTempFile.apply(this, args); assertSafeBuildPath(candidate, "new builder temporary/stage path"); return candidate; };
    guardedManagers.add(manager);
  }
  if (!guardedPackagers.has(info)) {
    const customize = info.stageDirPathCustomizer;
    info.stageDirPathCustomizer = function (...args) { const candidate = customize.apply(this, args); assertSafeBuildPath(candidate, "actual installer stage"); return candidate; };
    guardedPackagers.add(info);
  }
  for (const target of context.targets) assertSafeBuildPath(info.stageDirPathCustomizer(target, packager, context.arch), "installer stage");
  const lockBytes = fs.readFileSync(path.join(root, "package-lock.json")), lock = JSON.parse(lockBytes);
  const audit = await liveAudit(root, source.package, lock, sha(lockBytes));
  return { root, packageSha256: source.packageSha256, lockSha256: transition.currentPackageHashes["package-lock.json"], audit };
}

export async function guardBeforePack(context) {
  const result = await checkBuildContext(context);
  console.log(JSON.stringify({ releaseSecurity: "before-pack", ...result.audit, packageSha256: result.packageSha256, lockSha256: result.lockSha256 }));
  return result;
}

function assertNoBuildPayload(entry) {
  const normalized = entry.replaceAll("\\", "/").replace(/^\/+/, "");
  for (const name of reviewedMediumPackages) assert(!normalized.split(`node_modules/${name}`).some((suffix, index) => index > 0 && (suffix === "" || suffix.startsWith("/"))), `Reviewed vulnerable build package shipped: ${name}`);
}

/** Actual on-disk/ASAR inventory; never infer absence from dev=true, package
 * declarations or electron-builder's requested file filters. No app is run. */
export async function auditPackagedRuntime(resources) {
  assertSafeBuildPath(path.resolve(resources), "packaged resources");
  assert(fs.lstatSync(resources).isDirectory(), "Actual resources directory required");
  const asar = await import("@electron/asar"), inventory = [], archives = [], seen = new Set();
  const root = fs.realpathSync.native(resources), within = candidate => candidate === root || candidate.startsWith(root + path.sep);
  const add = (location, data, container) => {
    assert(record(data) && (data.name === undefined || typeof data.name === "string"), "Invalid packaged package manifest");
    assert(!reviewed.has(data.name), `Reviewed vulnerable build package shipped: ${data.name}`);
    // Nested {"type":"module"} scopes are not separate npm packages, but are
    // still inventoried; their directory paths cannot conceal a banned package.
    inventory.push({ container, path: location, name: data.name ?? null, version: typeof data.version === "string" ? data.version : null });
  };
  const walk = directory => {
    const real = fs.realpathSync.native(directory); assert(within(real), "Packaged resource symlink escapes resources");
    if (seen.has(real)) return; seen.add(real);
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name), relative = path.relative(resources, file).split(path.sep).join("/"); assertNoBuildPayload(relative);
      const stat = fs.statSync(file); assert(within(fs.realpathSync.native(file)), "Packaged resource link escapes resources");
      if (stat.isDirectory()) walk(file);
      else if (entry.name.toLowerCase() === "package.json") add(relative, ordinaryJson(file), "resources");
      else if (entry.name.toLowerCase().endsWith(".asar")) archives.push(file);
    }
  };
  walk(resources);
  assert(archives.includes(path.join(resources, "app.asar")), "Actual app.asar is required");
  for (const archive of archives) {
    const entries = asar.listPackage(archive); assert(entries.length > 0 && entries.length <= 200_000, "Invalid/unbounded ASAR inventory");
    for (const name of entries) {
      assertNoBuildPayload(name);
      const normalized = name.replaceAll("\\", "/").replace(/^\/+/, "");
      if (path.posix.basename(normalized).toLowerCase() !== "package.json") continue;
      const bytes = asar.extractFile(archive, normalized.split("/").join(path.sep)); assert(bytes && bytes.length <= 8 * 1024 * 1024, "Invalid packaged manifest");
      add(normalized, JSON.parse(bytes.toString("utf8")), path.relative(resources, archive).split(path.sep).join("/"));
    }
  }
  assert(inventory.some(item => item.container === "app.asar" && item.name === "xinying-director"), "App package identity missing");
  assert(inventory.some(item => item.path === "dsh-mobile/package.json" && item.name === "dsh-mobile"), "Actual mobile runtime inventory missing");
  assert(inventory.some(item => item.path.startsWith("dsh-mobile/node_modules/")), "Mobile dependency inventory is empty");
  inventory.sort((a, b) => `${a.container}:${a.path}`.localeCompare(`${b.container}:${b.path}`));
  return { actualPackageInventory: inventory, packageInventorySha256: sha(JSON.stringify(inventory)), packageManifests: inventory.length,
    appAsarManifests: inventory.filter(item => item.container === "app.asar").length,
    mobileManifests: inventory.filter(item => item.path.startsWith("dsh-mobile/")).length,
    reviewedVulnerableBuildPackagesShipped: 0, checkedArchives: archives.length };
}

export async function guardAfterPack(context) {
  const before = await checkBuildContext(context);
  const resources = context.packager.getResourcesDir(context.appOutDir);
  const report = await auditPackagedRuntime(resources);
  const { actualPackageInventory: _inventory, ...summary } = report;
  console.log(JSON.stringify({ releaseSecurity: "after-pack", ...summary, residualModerate: before.audit.residualModerate, risk: before.audit.risk }));
  return report;
}

export function verifyActualElectronVersion(value) {
  assert.equal(String(value).trim(), `v${reviewedElectronVersion}`, "Actual packaged Electron binary differs from the reviewed security runtime");
  return reviewedElectronVersion;
}

async function main(args) {
  assert.deepEqual(args.filter((_, index) => index % 2 === 0), ["--audit-file", "--audit-exit-code"], "Usage: --audit-file <npm-audit.json> --audit-exit-code <status>");
  assert.equal(args.length, 4);
  const source = verifyCurrentReviewedReleasePackageManifest(fs.readFileSync(path.join(repository, "package.json")));
  auditCurrentReleasePackageTransition(repository);
  for (const [label, candidate] of Object.entries(cachePaths(repository, source.build))) assertSafeBuildPath(candidate, label);
  const lock = ordinaryJson(path.join(repository, "package-lock.json"));
  const report = verifyReleaseAudit(ordinaryJson(path.resolve(args[1])), source.package, lock, Number(args[3]));
  console.log(JSON.stringify({ releaseSecurity: "npm-audit", ...report }, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => { console.error(`Release security guard: ${error.message}`); process.exitCode = 1; });
}
