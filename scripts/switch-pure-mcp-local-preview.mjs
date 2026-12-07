import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { chromium } from "playwright-core";
import { packagedLayout } from "./packaging/package-layout.mjs";
import { assertPreviewSwitchIdle } from "./lib/preview-switch-readiness.mjs";

// Run ONLY after a fresh user save/exit confirmation OR an explicit request
// to update the running local preview. The latter still uses the APP'S real
// draft-save/quit barrier; it is not a claim that the user already saved/exited.
// Exact owned preview, graceful quit only, offline SQLite copy, no credential
// reads, injection or stable-app access. Never kill/reload a running app.
assert.equal(process.platform, "win32");
assert.equal(process.argv.length, 5);
const userSaveExitConfirmed = process.argv[4] === "--user-confirmed-saved-and-exited";
const userRequestedLocalUpdate = process.argv[4] === "--user-requested-local-update";
assert.ok(userSaveExitConfirmed || userRequestedLocalUpdate, "A fresh user-authorized local switch is required");
const repo = fs.realpathSync.native(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."));
const owned = value => {
  const directory = fs.realpathSync.native(path.resolve(value));
  assert.equal(path.dirname(path.dirname(directory)), path.join(repo, "test-results"));
  assert.match(path.basename(path.dirname(directory)), /^pure-mcp-preview-[\w-]+$/);
  assert.equal(path.basename(directory), "win-unpacked");
  const layout = packagedLayout(directory); assert.equal(layout.localPreview, true); assert.equal(layout.metadata.version, "1.0.0");
  return { directory, ...layout };
};
const previous = owned(process.argv[2]), next = owned(process.argv[3]); assert.notEqual(previous.directory, next.directory);
const read = file => { const stat = fs.lstatSync(file); assert.ok(stat.isFile() && !stat.isSymbolicLink()); return JSON.parse(fs.readFileSync(file, "utf8")); };
const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
let evidence = path.join(path.dirname(next.directory), "authorized-switch.json");
if (fs.existsSync(evidence)) {
  const prior = read(evidence);
  assert.ok(prior.error && !prior.before && !prior.alreadyExited && !prior.launchedPid && !prior.normalQuitCompleted,
    "Do not replay a switch after any lifecycle action; inspect its evidence first");
  evidence = path.join(path.dirname(next.directory), `authorized-switch-${randomUUID()}.json`);
}
const report = { userSaveExitConfirmed, ...(userRequestedLocalUpdate ? { userRequestedLocalUpdate: true } : {}), previous: previous.directory, next: next.directory,
  identity: { executable: hash(next.executable), asar: hash(next.archive) }, startedAt: new Date().toISOString(),
  forceTerminate: false, installedStableAppChanged: false, credentialsReadOrExported: false, generated: false, published: false };
fs.writeFileSync(evidence, JSON.stringify(report, null, 2), { flag: "wx" });
const save = () => fs.writeFileSync(evidence, JSON.stringify(report, null, 2));
const processes = () => {
  const command = "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); @(Get-CimInstance Win32_Process | Where-Object { $_.Name -eq '心影Pro MCP 体验版.exe' } | Select-Object ProcessId,ExecutablePath) | ConvertTo-Json -Compress";
  const text = execFileSync("powershell.exe", ["-NoProfile", "-Command", command], { encoding: "utf8", windowsHide: true }).trim();
  const rows = text ? JSON.parse(text) : []; return Array.isArray(rows) ? rows : [rows];
};
const samePath = (a, b) => a?.toLowerCase() === b.toLowerCase();
assert.ok(process.env.APPDATA);
const profile = path.join(fs.realpathSync.native(process.env.APPDATA), "xinying-pro-pure-mcp-local-preview");
assert.equal(fs.lstatSync(profile).isSymbolicLink(), false);
assert.deepEqual(read(path.join(profile, ".xinying-preview-profile.json")), { schemaVersion: 1, build: "pure-mcp-local-v1" });
const endpointFile = path.join(profile, "data/preview-browser.json");
const attach = async directory => {
  const receipt = read(endpointFile);
  assert.ok(Number.isInteger(receipt.port) && receipt.port >= 1024 && receipt.port <= 65535);
  assert.match(receipt.browserPath, /^\/devtools\/browser\/[\w-]+$/);
  const browser = await chromium.connectOverCDP(`ws://127.0.0.1:${receipt.port}${receipt.browserPath}`, { noDefaults: true, timeout: 5000 });
  try {
    const suffix = path.sep + path.join("resources", "app.asar", "dist", "index.html");
    const pages = browser.contexts().flatMap(value => value.pages()).filter(page => {
      try { const url = new URL(page.url()); if (url.protocol !== "file:" || url.search || url.hash) return false;
        const file = fileURLToPath(url); return file.endsWith(suffix) && fs.realpathSync.native(file.slice(0, -suffix.length)) === directory;
      } catch { return false; }
    });
    assert.equal(pages.length, 1, "Exact owned renderer missing; did not request quit");
    assert.deepEqual(read(endpointFile), receipt); return { browser, page: pages[0] };
  } catch (error) { await browser.close(); throw error; }
};
const status = page => page.evaluate(async () => {
  const official = await window.xinying.officialMcp.status(), ai = await window.xinying.ai.status(), skills = await window.xinying.ai.skills();
  return { connected: official.connected, enabled: official.enabled, busy: official.busy, project: official.remoteProjectId,
    session: official.sessionId, runtimeAvailable: official.runtimeAvailable, aiConfigured: ai.configured, aiRunning: ai.running,
    ...(typeof ai.operationInProgress === "boolean" ? { aiOperationInProgress: ai.operationInProgress } : {}),
    skills: skills.map(value => ({ name: value.name, enabled: value.enabled, fileCount: value.fileCount })),
    projectIds: (await window.xinying.projects.list()).map(value => value.id),
    jobIds: (await window.xinying.jobs.list()).map(value => value.id) };
});
let browser;
try {
  const running = processes(); assert.ok(running.every(value => samePath(value.ExecutablePath, previous.executable)), "An unexpected preview is running; stop without touching it");
  if (running.length) {
    const target = await attach(previous.directory); browser = target.browser;
    report.before = await status(target.page); assertPreviewSwitchIdle(report.before);
    await target.page.evaluate(() => window.xinying.lifecycle.requestQuit());
    const deadline = Date.now() + 20000;
    while (processes().length && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 200));
    assert.equal(processes().length, 0, "Graceful exit did not finish; no force quit or replacement");
    await browser.close().catch(() => {}); browser = undefined; report.normalQuitCompleted = true;
  } else report.alreadyExited = true;
  const backup = path.join(path.dirname(next.directory), "saved-preview-sqlite"); fs.mkdirSync(backup);
  report.backups = [];
  for (const name of ["xinying.sqlite3", "xinying.sqlite3-wal", "xinying.sqlite3-shm"]) {
    const source = path.join(profile, "data", name); if (!fs.existsSync(source)) continue;
    const stat = fs.lstatSync(source); assert.ok(stat.isFile() && !stat.isSymbolicLink());
    assert.equal(processes().length, 0, "Preview restarted before backup; stopped");
    const destination = path.join(backup, name); fs.copyFileSync(source, destination, fs.constants.COPYFILE_EXCL);
    assert.equal(hash(source), hash(destination)); report.backups.push({ path: destination, bytes: stat.size, sha256: hash(destination) });
  }
  assert.ok(report.backups.some(value => value.path.endsWith("xinying.sqlite3"))); save();
  const env = { PATH: path.join(process.env.SystemRoot, "System32"), APPDATA: process.env.APPDATA };
  for (const key of ["SystemRoot", "WINDIR", "TEMP", "TMP", "LOCALAPPDATA", "USERPROFILE"]) if (process.env[key]) env[key] = process.env[key];
  const child = spawn(next.executable, [], { cwd: next.directory, env, windowsHide: false, detached: true, stdio: "ignore" });
  await new Promise((resolve, reject) => { child.once("spawn", resolve); child.once("error", reject); }); child.unref(); report.launchedPid = child.pid; save();
  const deadline = Date.now() + 25000; let target, lastError;
  while (Date.now() < deadline) {
    try { target = await attach(next.directory); break; } catch (error) { lastError = error; await new Promise(resolve => setTimeout(resolve, 200)); }
  }
  if (!target) throw lastError; browser = target.browser;
  await target.page.waitForFunction(() => Boolean(window.xinying?.officialMcp?.toolCatalog), undefined, { timeout: 10000 });
  report.after = await status(target.page);
  if (report.before) {
    for (const key of ["connected", "enabled", "project", "session", "runtimeAvailable", "aiConfigured", "skills", "projectIds", "jobIds"]) assert.deepEqual(report.after[key], report.before[key], `Preview ${key} changed`);
  }
  assert.ok(processes().every(value => samePath(value.ExecutablePath, next.executable)));
  report.ok = true; report.completedAt = new Date().toISOString(); save(); console.log(JSON.stringify({ ...report, evidence }));
} catch (error) { report.error = String(error); save(); throw error; }
finally { if (browser) await browser.close(); }
