import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { packagedLayout } from "./packaging/package-layout.mjs";

// One previously authorized local TEXT/PACKAGE copy via the app's public API
// and REAL native directory chooser. This does NOT choose/patch the dialog,
// install dependencies, run Skill scripts, copy secrets or configure an API.
assert.equal(process.platform, "win32"); assert.ok([3, 4].includes(process.argv.length));
const attempt = process.argv[3];
if (attempt !== undefined) assert.match(attempt, /^--attempt=[a-z][a-z0-9-]{0,63}$/);
const repo = fs.realpathSync.native(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."));
const directory = fs.realpathSync.native(path.resolve(process.argv[2]));
assert.equal(path.dirname(path.dirname(directory)), path.join(repo, "test-results"));
assert.match(path.basename(path.dirname(directory)), /^pure-mcp-preview-[\w-]+$/);
assert.equal(path.basename(directory), "win-unpacked"); assert.equal(packagedLayout(directory).localPreview, true);
const source = fs.realpathSync.native("C:/Users/liam/.codex/skills/seedance-20");
assert.ok(process.env.APPDATA);
const profile = fs.realpathSync.native(path.join(process.env.APPDATA, "xinying-pro-pure-mcp-local-preview"));
const read = file => JSON.parse(fs.readFileSync(file, "utf8"));
assert.deepEqual(read(path.join(profile, ".xinying-preview-profile.json")), { schemaVersion: 1, build: "pure-mcp-local-v1" });
const evidence = path.join(repo, `test-results/pure-mcp-app-skill-import-20261202${attempt ? `-${attempt.slice("--attempt=".length)}` : ""}`);
// A started attempt must be examined, not replayed into an update/backup.
fs.mkdirSync(evidence, { recursive: false });
const digest = value => createHash("sha256").update(value).digest("hex");
function inventory(root) {
  const entries = [];
  const walk = (folder, depth = 0) => {
    assert.ok(depth <= 24);
    const identity = fs.lstatSync(folder); assert.equal(identity.isDirectory() && !identity.isSymbolicLink(), true);
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      if ([".git", ".DS_Store", ".xinying-skill.json"].includes(entry.name)) continue;
      const file = path.join(folder, entry.name), stat = fs.lstatSync(file), relative = path.relative(root, file).replaceAll("\\", "/");
      assert.equal(stat.isSymbolicLink(), false); assert.ok(entries.length < 5000);
      if (stat.isDirectory()) { entries.push({ path: relative, directory: true }); walk(file, depth + 1); }
      else { assert.equal(stat.isFile(), true); entries.push({ path: relative, size: stat.size, sha256: digest(fs.readFileSync(file)) }); }
    }
  };
  walk(root); return entries.sort((a, b) => a.path.localeCompare(b.path));
}
const beforeTree = inventory(source), receiptFile = path.join(profile, "data/preview-browser.json"), receipt = read(receiptFile);
assert.ok(Number.isSafeInteger(receipt.port) && receipt.port >= 1024 && receipt.port <= 65535);
assert.match(receipt.browserPath, /^\/devtools\/browser\/[\w-]+$/);
const browser = await chromium.connectOverCDP(`ws://127.0.0.1:${receipt.port}${receipt.browserPath}`, { noDefaults: true, timeout: 5000 });
let started = false;
try {
  const suffix = path.sep + path.join("resources", "app.asar", "dist", "index.html");
  const pages = browser.contexts().flatMap(context => context.pages()).filter(page => {
    try {
      const url = new URL(page.url()); if (url.protocol !== "file:" || url.search || url.hash) return false;
      const file = fileURLToPath(url);
      return file.endsWith(suffix) && fs.realpathSync.native(file.slice(0, -suffix.length)) === directory;
    } catch { return false; }
  });
  assert.equal(pages.length, 1); assert.deepEqual(read(receiptFile), receipt);
  const page = pages[0];
  const state = () => page.evaluate(async () => {
    const ai = await window.xinying.ai.status(), official = await window.xinying.officialMcp.status(), skills = await window.xinying.ai.skills();
    return { aiConfigured: ai.configured, aiRunning: ai.running, skillNames: skills.map(skill => skill.name),
      officialConnected: official.connected, officialBusy: official.busy, projectId: official.remoteProjectId, sessionId: official.sessionId };
  });
  const before = await state();
  assert.equal(before.aiRunning, false); assert.equal(before.officialBusy, false); assert.deepEqual(before.skillNames, []);
  fs.writeFileSync(path.join(evidence, "intent.json"), JSON.stringify({ startedAt: new Date().toISOString(), source,
    packageDirectory: directory, before, sourceTreeSha256: digest(JSON.stringify(beforeTree)), request: "ai.importSkill(folder)",
    realNativePickerRequired: true, replayAllowed: false }, null, 2), { flag: "wx" });
  started = true;
  console.log(JSON.stringify({ stage: "requesting-real-native-directory-picker", source, evidence }));
  const imported = await page.evaluate(() => window.xinying.ai.importSkill("folder"));
  assert.ok(imported, "Native selection canceled; did not import");
  assert.equal(imported.name, "seedance-20"); assert.equal(imported.version, "6.6.0"); assert.equal(imported.enabled, true);
  assert.equal(fs.realpathSync.native(imported.source), source); assert.deepEqual(imported.missingReferences, []);
  const destination = fs.realpathSync.native(path.dirname(imported.path));
  assert.ok(destination.startsWith(profile + path.sep));
  assert.equal(destination.endsWith(path.sep + path.join("engine", "skills", "seedance-20")), true);
  assert.deepEqual(inventory(destination), beforeTree, "Installed local Skill must match every original file and empty directory");
  assert.deepEqual(inventory(source), beforeTree, "Original Skill changed");
  const after = await state();
  assert.deepEqual(after, { ...before, skillNames: ["seedance-20"] });
  const report = { verifiedAt: new Date().toISOString(), packageDirectory: directory, source, destination,
    name: imported.name, version: imported.version, enabled: imported.enabled,
    fileCount: beforeTree.filter(entry => !entry.directory).length, directoryCount: beforeTree.filter(entry => entry.directory).length,
    totalBytes: beforeTree.reduce((total, entry) => total + (entry.size ?? 0), 0),
    sourceTreeSha256: digest(JSON.stringify(beforeTree)), exactOriginalAndInstalledTreeMatch: true,
    sourceUnmodified: true, realPublicImportIpc: true, realNativeDirectorySelection: true, nativeDialogPatched: false,
    skillScriptsRequested: false, dependencyInstallationRequested: false, modelRequestsRequested: false, platformGenerationRequested: false,
    userAppRestarted: false, officialBindingAndAiConfigurationUnchanged: true, after,
    realAiCreativeWorkflowVerified: false };
  fs.writeFileSync(path.join(evidence, "report.json"), JSON.stringify(report, null, 2), { flag: "wx" });
  console.log(JSON.stringify(report));
} catch (error) {
  fs.writeFileSync(path.join(evidence, "failure.json"), JSON.stringify({ failedAt: new Date().toISOString(), importMayHaveStarted: started,
    error: String(error.message), noAutomaticReplay: true }, null, 2), { flag: "wx" });
  throw error;
} finally { await browser.close(); }
