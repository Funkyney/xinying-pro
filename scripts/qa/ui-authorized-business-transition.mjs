import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { projectNativeWindowPresentation } from "./ui-window-presentation-contract.mjs";
import { rendererApiReferences } from "./ui-renderer-api-inventory.mjs";
import { auditDependencyChanges } from "./opensource-ui-audit.mjs";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const transitionManifestPath = "scripts/qa/ui-models-covers-transition-20261214.json";
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const validHash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const businessPath = name => /^(?:src\/(?:core|main|shared|cli)\/)[A-Za-z0-9_./-]+\.(?:ts|json)$/.test(name) && !name.split("/").includes("..");
const unchangedNativeLines = [
  'import { HomeCoverService } from "./home-cover-service";',
  'import { registerHomeCoverIpc, registerHomeCoverProtocol } from "./home-cover-ipc";',
  'import { HOME_COVER_SCHEME } from "../shared/home-cover";',
  '  { scheme: HOME_COVER_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },',
  'let homeCover: HomeCoverService | null = null;',
  'let removeHomeCoverIpc: (() => void) | null = null;',
  '  if (homeCover) removeHomeCoverIpc = registerHomeCoverIpc(mainWindow, homeCover, { devUrl: process.env.VITE_DEV_SERVER_URL, activity: appActivity });',
  '    removeHomeCoverIpc?.(); removeHomeCoverIpc = null;',
  '  homeCover = new HomeCoverService(path.join(createAppPaths().dataDir, "home-cover"));',
  '  registerHomeCoverProtocol(protocol, homeCover);',
];

/** Original strict native decoration helper is unchanged. Remove exactly the
 * ten newly authorized cover composition lines, then prove every legacy main
 * byte still projects to the immutable pre-UI baseline. No broad AST erasure. */
export function projectAuthorizedCoverMain(bytes) {
  let text = Buffer.isBuffer(bytes) ? bytes.toString("utf8") : String(bytes);
  for (const line of unchangedNativeLines) {
    const matches = [...text.matchAll(new RegExp(`^${line.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\r?\\n`, "gm"))];
    assert.equal(matches.length, 1, "Each exact authorized cover-main composition line must occur once");
    text = text.slice(0, matches[0].index) + text.slice(matches[0].index + matches[0][0].length);
  }
  return projectNativeWindowPresentation(Buffer.from(text));
}

/** Pure negative-testable contract. Exact before/after hashes are an explicit
 * authorized feature transition, never a waiver for arbitrary business drift. */
export function verifyAuthorizedBusinessSnapshot({ manifest, baselineId, baselineBytes, businessBytes, packageBytes, apiCounts }) {
  assert.equal(manifest.schemaVersion, 1); assert.equal(manifest.kind, "authorized-models-covers-business-transition");
  assert.equal(manifest.authorizedFeatures.join("|"), "scoped-official-model-catalog|local-home-cover-settings");
  const anchor = manifest.baselines.find(item => item.id === baselineId);
  assert(anchor && validHash(anchor.sha256), "An exact immutable original baseline anchor is required");
  assert.equal(sha(baselineBytes), anchor.sha256, "Original baseline evidence bytes changed; do not recapture it");
  const before = JSON.parse(baselineBytes.toString("utf8"));
  assert.equal(Object.keys(before.business).length, anchor.businessFiles, "Original inventory count changed");
  assert.deepEqual(anchor.folders, baselineId === "floating" ? ["src/core", "src/main", "src/shared", "src/cli"] : ["src/core", "src/main", "src/shared"]);
  const inScope = name => anchor.folders.some(folder => name.startsWith(`${folder}/`));
  const changed = Object.entries(manifest.changed), added = Object.entries(manifest.added);
  assert.equal(changed.length, 17); assert.equal(added.length, 7);
  for (const [name, item] of [...changed, ...added]) {
    assert(businessPath(name), "Transition entries must be exact ordinary business source paths");
    assert(validHash(item.afterSha256) && typeof item.reason === "string" && item.reason.length >= 20 && item.reason.length < 1000, `Missing exact hash or reason: ${name}`);
    assert(["scoped-official-model-catalog", "local-home-cover-settings", "shared-feature-ipc"].includes(item.feature), `Unknown authorized feature: ${name}`);
  }
  const expected = [...Object.keys(before.business), ...added.filter(([name]) => inScope(name)).map(([name]) => name)].sort();
  assert.deepEqual(Object.keys(businessBytes).sort(), expected, "Business source added/removed outside the exact authorized transition");
  const authorizedChangedFiles = [], authorizedAddedFiles = [], unchanged = [];
  for (const name of Object.keys(before.business)) {
    const item = manifest.changed[name];
    if (item) {
      assert.equal(item.beforeSha256, before.business[name], `Transition does not start at the original baseline: ${name}`);
      assert.equal(sha(businessBytes[name]), item.afterSha256, `Authorized business source drifted after review: ${name}`);
      if (name === "src/main/main.ts") assert.equal(sha(Buffer.from(projectAuthorizedCoverMain(businessBytes[name]))), before.business[name], "Legacy main changed beyond exact native decorations and cover composition");
      authorizedChangedFiles.push(name);
    } else { assert.equal(sha(businessBytes[name]), before.business[name], `Unrelated original business source changed: ${name}`); unchanged.push(name); }
  }
  for (const [name, item] of changed) assert(Object.hasOwn(before.business, name) && inScope(name), `Changed-file waiver does not correspond to this old baseline: ${name}`);
  for (const [name, item] of added.filter(([name]) => inScope(name))) {
    assert(!Object.hasOwn(before.business, name), `An added file already existed in the old baseline: ${name}`);
    assert.equal(sha(businessBytes[name]), item.afterSha256, `Authorized new source drifted after review: ${name}`); authorizedAddedFiles.push(name);
  }
  for (const name of ["package.json", "package-lock.json"]) assert.equal(sha(packageBytes[name]), manifest.packages[name], `Package/dependency bytes changed during this feature transition: ${name}`);
  if (baselineId === "floating") for (const [name, hash] of Object.entries(before.packages)) assert.equal(sha(packageBytes[name]), hash, `Original Floating package bytes changed: ${name}`);
  const originalApis = before.apis ?? before.rendererApiReferences;
  assert.equal(Object.keys(originalApis).length, 247);
  assert.equal(originalApis["window.xinying.generationProgress.stop"], 2); assert.equal(originalApis["window.xinying.references.mediaUrl"], 16);
  const expectedApis = { ...originalApis, "window.xinying.generationProgress.stop": 1, "window.xinying.references.mediaUrl": 19 };
  assert.deepEqual(apiCounts, expectedApis, "Unrelated legacy renderer IPC ownership/count changed");
  return { id: baselineId, baselineFiles: Object.keys(before.business).length, currentFiles: Object.keys(businessBytes).length,
    unchangedBusinessFiles: unchanged.length, authorizedChangedFiles: authorizedChangedFiles.sort(), authorizedAddedFiles: authorizedAddedFiles.sort(),
    rendererApiChanges: ["window.xinying.generationProgress.stop", "window.xinying.references.mediaUrl"], packagesUnchanged: true, baselineBytesUnchanged: true };
}

function ordinary(file, directory = false) {
  const stat = fs.lstatSync(file);
  assert(!stat.isSymbolicLink() && (directory ? stat.isDirectory() : stat.isFile()) && fs.realpathSync(file) === file, "Transition verifier refuses links or nonordinary source files");
  return stat;
}
function walk(directory) {
  ordinary(directory, true);
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => { const file = path.join(directory, entry.name); ordinary(file, entry.isDirectory()); return entry.isDirectory() ? walk(file) : [file]; });
}
export function auditAuthorizedBusinessTransition(root = repository) {
  root = path.resolve(root); ordinary(root, true);
  const manifestFile = path.join(root, transitionManifestPath); ordinary(manifestFile);
  const manifestBytes = fs.readFileSync(manifestFile), manifest = JSON.parse(manifestBytes.toString("utf8"));
  assert.deepEqual(Object.keys(manifest.historicalGateSources).sort(), ["scripts/floating-ui-baseline.mjs", "scripts/ui-liquid-baseline.mjs", "scripts/qa/ui-window-presentation-contract.mjs", "scripts/qa/opensource-ui-audit.mjs"].sort());
  for (const [name, expected] of Object.entries(manifest.historicalGateSources)) {
    const file = path.join(root, name); ordinary(file); assert(validHash(expected));
    assert.equal(sha(fs.readFileSync(file)), expected, `Historical strict gate source changed: ${name}`);
  }
  const business = Object.fromEntries(["src/core", "src/main", "src/shared", "src/cli"].flatMap(folder => walk(path.join(root, folder))).map(file => [path.relative(root, file).split(path.sep).join("/"), fs.readFileSync(file)]));
  const packageBytes = Object.fromEntries(["package.json", "package-lock.json"].map(name => { ordinary(path.join(root, name)); return [name, fs.readFileSync(path.join(root, name))]; }));
  const apiCounts = {};
  for (const file of walk(path.join(root, "src/renderer")).filter(file => /\.[jt]sx?$/.test(file))) for (const api of rendererApiReferences(fs.readFileSync(file, "utf8"), file)) apiCounts[api] = (apiCounts[api] ?? 0) + 1;
  assert.deepEqual(manifest.baselines.map(item => item.id).sort(), ["floating", "liquid", "suite"]);
  const baselines = manifest.baselines.map(anchor => {
    assert(/^artifacts\/(?:floating-ui-integration-20261213\/baseline|(?:ui-liquid|suite-ui)-20261213\/source-baseline)\.json$/.test(anchor.path));
    const file = path.join(root, anchor.path); ordinary(file);
    const scope = Object.fromEntries(Object.entries(business).filter(([name]) => anchor.folders.some(folder => name.startsWith(`${folder}/`))));
    return verifyAuthorizedBusinessSnapshot({ manifest, baselineId: anchor.id, baselineBytes: fs.readFileSync(file), businessBytes: scope, packageBytes, apiCounts });
  });
  const historicalUiDependencies = auditDependencyChanges(root);
  assert.equal(historicalUiDependencies.oldDirectDeclarationsUnchanged, true);
  assert.equal(historicalUiDependencies.addedEntriesAttributedToSelectedUi, true);
  return { schemaVersion: 1, kind: "authorized-models-covers-business-transition", baselines, manifestSha256: sha(manifestBytes), onlyEnumeratedBusinessChanges: true, dependenciesUnchanged: true };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { assert.deepEqual(process.argv.slice(2), ["--verify"], "Use --verify; this verifier never captures or writes evidence"); console.log(JSON.stringify(auditAuthorizedBusinessTransition(), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
