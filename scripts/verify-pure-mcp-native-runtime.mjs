import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawn, execFileSync } from "node:child_process";
import { chromium } from "playwright-core";
import { packagedLayout } from "./packaging/package-layout.mjs";

// Unwrapped, unmodified EXE and production main on its existing owned preview
// profile. By default proves an unaccepted install prompt cannot block quit.
// Optional install mode still needs personal native confirmation; the script
// cannot approve or fake it. Never authenticates, selects a project, generates,
// reads credentials or deletes a profile. This is not a first-start probe.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
assert.equal(process.platform, "win32"); assert.ok(process.argv.length === 3 || process.argv.length === 4);
const mode = process.argv[3] ?? "--cancel-on-quit";
assert.ok(["--cancel-on-quit", "--pending-confirmation-quit", "--install-with-native-confirmation"].includes(mode));
const directory = fs.realpathSync(path.resolve(process.argv[2]));
assert.equal(path.dirname(path.dirname(directory)), path.join(repo, "test-results"));
assert.match(path.basename(path.dirname(directory)), /^pure-mcp-preview-[\w-]+$/);
assert.equal(path.basename(directory), "win-unpacked");
const layout = packagedLayout(directory); assert.equal(layout.localPreview, true); assert.equal(layout.metadata.version, "1.0.0");
assert.ok(process.env.APPDATA && process.env.SystemRoot);
const profile = path.join(fs.realpathSync(process.env.APPDATA), "xinying-pro-pure-mcp-local-preview");
assert.equal(fs.lstatSync(profile).isSymbolicLink(), false);
assert.deepEqual(JSON.parse(fs.readFileSync(path.join(profile, ".xinying-preview-profile.json"), "utf8")), { schemaVersion: 1, build: "pure-mcp-local-v1" });
const dataDir = path.join(profile, "data"), receiptFile = path.join(dataDir, "preview-browser.json");
const previous = fs.existsSync(receiptFile) ? JSON.parse(fs.readFileSync(receiptFile, "utf8")) : null;
const hash = async file => { const digest = createHash("sha256"); for await (const bytes of fs.createReadStream(file)) digest.update(bytes); return digest.digest("hex"); };
const identity = { executable: await hash(layout.executable), asar: await hash(layout.archive) };
const reportPath = path.join(path.dirname(directory), `pure-mcp-native-runtime-${mode.slice(2)}-${Date.now()}.json`);
assert.equal(fs.existsSync(reportPath), false, "Keep previous acceptance evidence; use a new package directory");
const runtimeRecipe = JSON.parse(fs.readFileSync(path.join(repo, "src/shared/official-runtime.json"), "utf8"));
const runtimeFile = path.join(dataDir, "official-runtime", runtimeRecipe.version, "win32-x64/ideaswork.exe");
const runtimeFingerprint = async () => {
  const stat = fs.lstatSync(runtimeFile, { throwIfNoEntry: false });
  if (!stat) return null;
  assert.equal(stat.isFile() && !stat.isSymbolicLink(), true);
  return { size: stat.size, sha256: await hash(runtimeFile), mtimeMs: stat.mtimeMs, ino: stat.ino };
};
const runtimeBefore = await runtimeFingerprint();
const env = { APPDATA: process.env.APPDATA, PATH: path.join(process.env.SystemRoot, "System32") };
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
const child = spawn(layout.executable, [], { cwd: directory, env, windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
let exited = false, stderr = "", browser, page, verifiedOwnership = false, normalQuit = false, stage = "starting", quitting, failure;
const progress = value => { stage = value; console.log(JSON.stringify({ stage, ownedPid: child.pid, mode, packageDirectory: directory })); };
child.stderr.on("data", bytes => { stderr = (stderr + bytes).slice(-4096); });
const closed = new Promise((resolve, reject) => { child.once("error", reject); child.once("close", (code, signal) => { exited = true; resolve({ code, signal }); }); });
async function wait(check, label) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    const value = await check(); if (value) return value;
    if (exited) throw Error(`Owned preview exited before ${label}; did not attach or stop another app`);
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw Error(`Timed out at ${label}; did not attach another endpoint`);
}
async function quit() {
  if (quitting) return quitting;
  quitting = (async () => {
    await page.evaluate(() => window.xinying.lifecycle.requestQuit());
    let timer;
    try { assert.deepEqual(await Promise.race([closed, new Promise((_resolve, reject) => { timer = setTimeout(() => reject(Error("Owned preview did not quit normally")), 20000); })]), { code: 0, signal: null }); normalQuit = true; }
    finally { clearTimeout(timer); }
  })();
  return quitting;
}
async function waitForConfirmationObservation() {
  // Operator inspects the actual native dialog without approving it. This is
  // test coordination, NOT approval; the marker is never sent to the app.
  console.log("Observe the actual native install confirmation, then send CONFIRMATION_OBSERVED on stdin. Do not click Install for cancel-on-quit mode.");
  let input = "", timer, onData;
  try {
    await new Promise((resolve, reject) => {
      onData = chunk => {
        input += chunk.toString();
        if (input.includes("\n")) input.trim() === "CONFIRMATION_OBSERVED" ? resolve() : reject(Error("Unexpected observation marker"));
      };
      process.stdin.on("data", onData); process.stdin.resume();
      timer = setTimeout(() => reject(Error("No native observation in 60 seconds; pending prompt is not a download")), 60000);
    });
  } finally { clearTimeout(timer); process.stdin.off("data", onData); process.stdin.pause(); }
}
try {
  progress("waiting-for-owned-preview");
  const receipt = await wait(() => { try { const value = JSON.parse(fs.readFileSync(receiptFile, "utf8")); return value.browserPath !== previous?.browserPath ? value : null; } catch { return null; } }, "new owned browser receipt");
  assert.ok(Number.isSafeInteger(receipt.port) && receipt.port >= 1024 && receipt.port <= 65535); assert.match(receipt.browserPath, /^\/devtools\/browser\/[\w-]+$/);
  assert.equal(exited, false);
  browser = await chromium.connectOverCDP(`ws://127.0.0.1:${receipt.port}${receipt.browserPath}`, { noDefaults: true, timeout: 5000 });
  const url = pathToFileURL(path.join(layout.archive, "dist/index.html")).href;
  page = await wait(() => browser.contexts().flatMap(context => context.pages()).find(value => value.url() === url), "exact packaged renderer");
  verifiedOwnership = true;
  await page.waitForFunction(() => Boolean(window.xinying?.officialMcp), undefined, { timeout: 10000 });
  const before = await page.evaluate(async () => ({ official: await window.xinying.officialMcp.status(), jobs: (await window.xinying.jobs.list()).length,
    projects: (await window.xinying.projects.list()).length, session: await window.xinying.session.status(),
    updater: await window.xinying.updates.state(), extension: await window.xinying.codexExtension.status() }));
  // Do not run a probe against a profile that has acquired real work.
  assert.equal(before.jobs, 0); assert.equal(before.projects, 0); assert.equal(before.official.connected, false);
  assert.equal(before.updater.status, "unsupported"); assert.equal(before.extension.state, "disabled");
  assert.equal(before.official.runtimeAvailable, Boolean(runtimeBefore), "Runtime availability must agree with the existing owned installation");
  if (runtimeBefore) {
    assert.equal(runtimeBefore.size, runtimeRecipe.platforms["windows-amd64"].size);
    assert.equal(runtimeBefore.sha256, runtimeRecipe.platforms["windows-amd64"].sha256);
  }
  const doctor = JSON.parse(execFileSync(layout.executable, [path.join(layout.archive, "dist-electron/cli/index.js"), "doctor"], {
    cwd: directory, env: { ...env, ELECTRON_RUN_AS_NODE: "1" }, windowsHide: true, encoding: "utf8", timeout: 10000,
  }));
  assert.equal(doctor.ok, true); assert.equal(doctor.data.dataDir, dataDir); assert.equal(doctor.data.databaseHealth, "ok");
  const startedAt = Date.now();
  await page.evaluate(() => {
    globalThis.__nativeRuntimeProbe = { state: "pending" };
    void window.xinying.officialMcp.installRuntime().then(value => { globalThis.__nativeRuntimeProbe = { state: "resolved", value }; }, () => { globalThis.__nativeRuntimeProbe = { state: "rejected" }; });
  });
  if (mode === "--pending-confirmation-quit") {
    progress("testing-pending-ipc-quit-without-claiming-native-dialog-visibility");
    // This deliberately narrower diagnostic does NOT supersede the retained
    // failed visible-dialog observation. It proves only the actual IPC drain.
  } else {
    progress("awaiting-native-confirmation-observation-not-downloading");
    await waitForConfirmationObservation();
  }
  const pending = await page.evaluate(async () => ({ probe: globalThis.__nativeRuntimeProbe, official: await window.xinying.officialMcp.status() }));
  assert.equal(pending.probe.state, "pending"); assert.equal(pending.official.busy, false); assert.equal(pending.official.runtimeAvailable, before.official.runtimeAvailable);
  let installed;
  if (mode === "--install-with-native-confirmation") {
    progress("waiting-for-personal-native-approval-and-pinned-download");
    await page.waitForFunction(() => globalThis.__nativeRuntimeProbe.state !== "pending", undefined, { timeout: 240000 });
    const result = await page.evaluate(() => globalThis.__nativeRuntimeProbe);
    assert.equal(result.state, "resolved"); installed = result.value;
    assert.equal(installed.runtimeAvailable, true); assert.equal(installed.connected, false); assert.equal(installed.busy, false);
  }
  const elapsedMs = Date.now() - startedAt;
  const after = await page.evaluate(async () => ({ jobs: (await window.xinying.jobs.list()).length, projects: (await window.xinying.projects.list()).length }));
  assert.deepEqual(after, { jobs: 0, projects: 0 });
  assert.equal(browser.contexts().flatMap(context => context.pages()).some(value => /^https?:/.test(value.url())), false);
  progress(installed ? "quitting-after-approved-install" : "quitting-with-unaccepted-native-confirmation");
  const quitStartedAt = Date.now();
  await quit(); await browser.close().catch(() => {}); browser = null;
  const quitElapsedMs = Date.now() - quitStartedAt;
  if (!installed) assert.deepEqual(await runtimeFingerprint(), runtimeBefore, "Unaccepted confirmation must not install or replace a Runtime");
  assert.equal(await hash(layout.executable), identity.executable); assert.equal(await hash(layout.archive), identity.asar);
  const report = { ok: true, packageDirectory: directory, identity, previewProfile: profile, checkedAt: new Date().toISOString(),
    unmodifiedExecutableAndProductionMain: true, noInjectedBootstrap: true, existingOwnedPreviewProfile: true, freshProfileVerified: false, mode,
    independentEndpointAndCliDatabase: true, noWebsiteTargets: true, updaterAndExternalCodexDisabled: true, normalNativeQuit: normalQuit,
    quitElapsedMs, nativeConfirmationObservedByOperator: mode !== "--pending-confirmation-quit", pendingConfirmationWasNotDownload: true,
    officialRuntime: { availableBefore: before.official.runtimeAvailable, availableAtLastStatus: installed?.runtimeAvailable ?? pending.official.runtimeAvailable, elapsedBeforeQuitMs: elapsedMs,
      actualAppPreloadAndIpc: true, pinnedDownloadAndBinaryVerified: Boolean(installed), installationApproved: Boolean(installed),
      pendingConfirmationIpcDrainedByNativeQuit: !installed, existingBinaryUnchanged: !installed, usedExternalCliOrCredentials: false },
    packageUnchanged: true, installedStableProfileInspected: false, appOwnOAuthVerified: false, realGenerationSubmitted: false,
    networkObservedFromProcessStart: false, oauthStillRequired: true };
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2)); progress("completed"); console.log(JSON.stringify(report));
} catch (error) {
  failure = { ok: false, stage, mode, identity, error: String(error), nativeConfirmationApprovedByScript: false, checkedAt: new Date().toISOString() };
  throw error;
} finally {
  // Never force-close a possible pre-existing app or a user-edited preview.
  if (verifiedOwnership && !exited && page) await quit().catch(() => { console.error(`Owned preview left running for safe manual inspection; pid=${child.pid}`); });
  if (browser) await browser.close().catch(() => {});
  if (failure) fs.writeFileSync(`${reportPath}.failed.json`, JSON.stringify({ ...failure, cleanup: { ownedPreviewExited: exited, normalNativeQuit: normalQuit } }, null, 2));
}
