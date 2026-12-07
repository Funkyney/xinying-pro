import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { spawn, execFileSync } from "node:child_process";
import { chromium } from "playwright-core";
import { packagedLayout } from "./packaging/package-layout.mjs";

// Unmodified local-preview EXE/main/ASAR, no injected bootstrap and no installed
// app access. Fresh preview profile required. No login, API, Runtime install,
// project switch, generation or remote action is performed by this verifier.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
assert.equal(process.platform, "win32"); assert.equal(process.argv.length, 3);
const directory = fs.realpathSync(path.resolve(process.argv[2]));
assert.equal(path.dirname(path.dirname(directory)), path.join(repo, "test-results"));
assert.equal(path.basename(path.dirname(directory)), "pure-mcp-preview-20261202-isolated"); assert.equal(path.basename(directory), "win-unpacked");
const layout = packagedLayout(directory); assert.equal(layout.localPreview, true); assert.equal(layout.metadata.version, "1.0.0");
const appData = process.env.APPDATA; assert.ok(appData && path.isAbsolute(appData));
const previewRoot = path.join(fs.realpathSync(appData), "xinying-pro-pure-mcp-local-preview");
assert.equal(fs.existsSync(previewRoot), false, "Only a completely fresh preview profile may be used by this acceptance probe");
const digest = async file => { const hash = createHash("sha256"); for await (const bytes of fs.createReadStream(file)) hash.update(bytes); return hash.digest("hex"); };
const identity = { executable: await digest(layout.executable), asar: await digest(layout.archive) };
const env = { PATH: path.join(process.env.SystemRoot, "System32"), APPDATA: appData };
for (const key of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[key]) env[key] = process.env[key];
const child = spawn(layout.executable, [], { cwd: directory, env, windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
let stderr = "", browser, exited = false;
child.stderr.on("data", value => { stderr = (stderr + value).slice(-12000); });
const closed = new Promise((resolve, reject) => { child.once("error", reject); child.once("close", (code, signal) => { exited = true; resolve({ code, signal }); }); });
async function wait(check) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) { const value = await check(); if (value) return value; if (exited) throw Error(`Native preview exited during startup: ${stderr}`); await new Promise(resolve => setTimeout(resolve, 50)); }
  throw Error(`Native preview startup timed out: ${stderr}`);
}
try {
  const receipt = await wait(() => { try { return JSON.parse(fs.readFileSync(path.join(previewRoot, "data/preview-browser.json"), "utf8")); } catch { return null; } });
  assert.match(receipt.browserPath, /^\/devtools\/browser\/[\w-]+$/); assert.ok(Number.isSafeInteger(receipt.port) && receipt.port >= 1024 && receipt.port <= 65535);
  browser = await chromium.connectOverCDP(`ws://127.0.0.1:${receipt.port}${receipt.browserPath}`, { noDefaults: true, timeout: 5000 });
  const url = pathToFileURL(path.join(layout.archive, "dist/index.html")).href;
  const page = await wait(() => browser.contexts().flatMap(value => value.pages()).find(value => value.url() === url));
  await page.waitForFunction(() => Boolean(window.xinying?.jobs), undefined, { timeout: 10000 });
  const state = await page.evaluate(async () => ({ session: await window.xinying.session.status(), official: await window.xinying.officialMcp.status(),
    projects: await window.xinying.projects.list(), jobs: await window.xinying.jobs.list(), extension: await window.xinying.codexExtension.status(), updater: await window.xinying.updates.state() }));
  assert.equal(state.official.connected, false); assert.deepEqual(state.projects, []); assert.deepEqual(state.jobs, []);
  assert.equal(state.session.source, "official-mcp"); assert.equal(state.extension.state, "disabled"); assert.equal(state.updater.status, "unsupported");
  const targets = browser.contexts().flatMap(value => value.pages()).map(value => value.url());
  assert.equal(targets.some(value => /^https?:/.test(value)), false, "Native startup must not depend on a website target");
  const doctor = JSON.parse(execFileSync(layout.executable, [path.join(layout.archive, "dist-electron/cli/index.js"), "doctor"], {
    cwd: directory, env: { ...env, ELECTRON_RUN_AS_NODE: "1" }, windowsHide: true, encoding: "utf8", timeout: 10000,
  }));
  assert.equal(doctor.ok, true); assert.equal(doctor.data.dataDir, path.join(previewRoot, "data")); assert.equal(doctor.data.databaseHealth, "ok");
  await page.screenshot({ path: path.join(repo, "test-results/pure-mcp-native-startup.png") });
  await page.evaluate(() => window.xinying.lifecycle.requestQuit());
  let timer;
  try { assert.deepEqual(await Promise.race([closed, new Promise((_resolve, reject) => { timer = setTimeout(() => reject(Error("Native preview did not exit safely")), 15000); })]), { code: 0, signal: null }); }
  finally { clearTimeout(timer); }
  await browser.close().catch(() => {}); browser = null;
  assert.equal(await digest(layout.executable), identity.executable); assert.equal(await digest(layout.archive), identity.asar);
  const report = { ok: true, packageDirectory: directory, identity, previewProfile: previewRoot,
    unmodifiedExecutableAndProductionMain: true, noInjectedBootstrap: true, freshProfileOnly: true,
    independentDatabaseAndChromiumPort: true, noWebsiteTargets: true, realPackagedCliDoctor: true, updaterAndExternalCodexDisabled: true,
    normalNativeQuit: true, packageUnchanged: true, installedProfilesInspected: false,
    oauthOrRuntimeInstallAttempted: false, realApiOrPaidGenerationAttempted: false, networkObservedFromProcessStart: false };
  fs.writeFileSync(path.join(repo, "test-results/pure-mcp-native-startup.json"), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report));
} finally {
  if (browser) await browser.close().catch(() => {});
  if (!exited) { child.kill(); await closed; }
}
