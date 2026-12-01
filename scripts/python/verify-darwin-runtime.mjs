import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
const require = createRequire(import.meta.url), script = fileURLToPath(import.meta.url), root = path.resolve(path.dirname(script), "../..");
const { AiDarwinPythonRuntime } = require(path.join(root, "dist-electron/main/ai/darwin-python-runtime.js"));
const { DARWIN_PYTHON_RECIPE: recipe } = require(path.join(root, "dist-electron/main/ai/darwin-python-archive.js"));
const { AiPythonCache } = require(path.join(root, "dist-electron/main/ai/python-cache.js"));
const workerPath = path.join(root, "dist-electron/main/ai/darwin-python-worker.js"), archiveRoot = path.join(root, ".python-build/downloads");

async function probe(temporary) {
  const results = [];
  for (const target of Object.keys(recipe.targets)) {
    const state = path.join(temporary, target); fs.mkdirSync(state, { mode: 0o700 });
    const runtime = new AiDarwinPythonRuntime(state, { arch: target.slice(7), workerPath, archiveRoot });
    let ticks = 0, maximumTickMs = 0, previous = performance.now();
    const timer = setInterval(() => { const now = performance.now(); ticks++; maximumTickMs = Math.max(maximumTickMs, now - previous); previous = now; }, 10);
    const began = performance.now();
    try {
      assert.throws(() => runtime.resolve(), /尚未准备/);
      await runtime.prepare(new AbortController().signal); const preparedMs = performance.now() - began;
      const selected = runtime.resolve(); assert.equal(selected.source, "managed-cache"); assert.equal(selected.version, recipe.version);
      assert.ok(selected.executable.startsWith(state + path.sep));
      const verified = performance.now(); await runtime.prepare(new AbortController().signal); const reverifiedMs = performance.now() - verified;
      assert.ok(ticks > 0, "the parent event loop must continue during preparation");
      const notice = path.join(state, "python-runtime-cache", recipe.releaseTag, target, "python/lib/python3.14/LICENSE.txt");
      fs.chmodSync(notice, 0o600); fs.writeFileSync(notice, "fixture tampering, never production files");
      await assert.rejects(runtime.prepare(new AbortController().signal), /完整性/);
      assert.throws(() => runtime.resolve(), /尚未准备/);
      assert.equal(fs.readFileSync(notice, "utf8"), "fixture tampering, never production files");
      const cache = new AiPythonCache(state), snapshot = await cache.inspect();
      assert.equal(snapshot.environments, 1); assert.equal(snapshot.staging, 0); assert.ok(snapshot.bytes > 50000000);
      // Isolated rename transport, NOT proof of actual macOS Trash behavior.
      let recycleCalls = 0;
      await runtime.maintain(signal => cache.recycle(snapshot.token, signal, async () => true, async directory => {
        assert.equal(directory, path.join(state, "python-runtime-cache")); recycleCalls++;
        fs.renameSync(directory, path.join(state, "fixture-recycled-environment"));
      }));
      assert.equal(recycleCalls, 1); assert.equal((await cache.inspect()).exists, false); assert.throws(() => runtime.resolve(), /尚未准备/);
      assert.equal(fs.readFileSync(path.join(state, "fixture-recycled-environment", recipe.releaseTag, target, "python/lib/python3.14/LICENSE.txt"), "utf8"), "fixture tampering, never production files");
      await runtime.prepare(new AbortController().signal); assert.equal(runtime.resolve().source, "managed-cache");
      await runtime.prepare(new AbortController().signal); assert.notEqual(fs.readFileSync(notice, "utf8"), "fixture tampering, never production files");
      results.push({ target, archiveSha256: recipe.targets[target].archiveSha256, preparedMs: Math.round(preparedMs), reverifiedMs: Math.round(reverifiedMs),
        parentEventLoopTicks: ticks, observedMaximumTickMs: Math.round(maximumTickMs), changedStdlibRejectedWithoutRepair: true,
        explicitPrivateCacheResetAndFreshPinnedRebuild: true, recycleAdapter: "isolated-rename-not-os-trash" });
    } finally { clearInterval(timer); await runtime.shutdown(); }
  }
  // Cancel during actual filesystem staging, not just before thread startup.
  const state = path.join(temporary, "cancel-during-staging"); fs.mkdirSync(state, { mode: 0o700 });
  const runtime = new AiDarwinPythonRuntime(state, { arch: "arm64", workerPath, archiveRoot }), abort = new AbortController();
  const parent = path.join(state, "python-runtime-cache", recipe.releaseTag);
  let observedStaging = false;
  const watch = setInterval(() => {
    if (fs.existsSync(parent) && fs.readdirSync(parent).some(name => name.startsWith(".darwin-arm64-staging-"))) { observedStaging = true; abort.abort(); }
  }, 5);
  const timeout = setTimeout(() => abort.abort(), 15000);
  try {
    await assert.rejects(runtime.prepare(abort.signal), /已停止/); assert.equal(observedStaging, true);
    assert.throws(() => runtime.resolve(), /尚未准备/);
    const cache = new AiPythonCache(state), snapshot = await cache.inspect(); assert.ok(snapshot.staging >= 1);
    await runtime.maintain(signal => cache.recycle(snapshot.token, signal, async () => true, async directory => {
      assert.equal(directory, path.join(state, "python-runtime-cache")); fs.renameSync(directory, path.join(state, "fixture-recycled-incomplete"));
    }));
    assert.equal((await cache.inspect()).exists, false);
  } finally { clearInterval(watch); clearTimeout(timeout); await runtime.shutdown(); }
  return { host: process.versions.electron ? "electron-as-node" : "node", version: process.versions.electron ?? process.versions.node, results,
    actualStagingCancellationAndExitObserved: true, explicitIncompleteStagingReset: true, nativeTrashVerified: false,
    pythonExecuted: false, macDeviceVerified: false, packagedAssetsAvailable: false, distributionReady: false };
}

if (process.argv[2] === "--electron-child") {
  // This process never imports Electron app/main, userData, credentials or IPC.
  assert.equal(process.env.ELECTRON_RUN_AS_NODE, "1"); assert.equal(process.argv.length, 4);
  const temporary = path.resolve(process.argv[3]);
  assert.equal(path.dirname(temporary), fs.realpathSync(os.tmpdir())); assert.match(path.basename(temporary), /^xinying-darwin-runtime-probe-/);
  const state = path.join(temporary, "electron"); fs.mkdirSync(state, { mode: 0o700 });
  console.log(JSON.stringify(await probe(state)));
} else {
  assert.equal(process.argv.length, 2, "This fixed-source local verifier accepts no arguments");
  const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-darwin-runtime-probe-")); fs.chmodSync(temporary, 0o700);
  try {
    const state = path.join(temporary, "node"); fs.mkdirSync(state, { mode: 0o700 });
    const node = await probe(state), executable = require("electron");
    const env = { ELECTRON_RUN_AS_NODE: "1", PATH: "" };
    for (const key of ["SystemRoot", "WINDIR", "COMSPEC", "PATHEXT", "TEMP", "TMP"]) if (process.env[key]) env[key] = process.env[key];
    const electron = await new Promise((resolve, reject) => {
      const child = spawn(executable, [script, "--electron-child", temporary], { cwd: root, env, shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      let stdout = "", stderr = "", failure;
      child.stdout.on("data", bytes => { stdout += bytes; }); child.stderr.on("data", bytes => { stderr += bytes; });
      child.once("error", error => { failure = error; });
      child.once("close", code => {
        if (failure || code !== 0) { reject(failure ?? Error(`Isolated Electron probe exit ${code}: ${stderr.slice(0, 2000)}`)); return; }
        try { resolve(JSON.parse(stdout.trim())); } catch (error) { reject(error); }
      });
    });
    const report = { verifiedAt: new Date().toISOString(), scope: "Actual fixed Mac archive preparation/verification/cancellation under Node and isolated Electron on the current host; NOT Mac native execution or installation", hosts: [node, electron],
      realApi: false, realPlatform: false, paidGeneration: false, productionMainStarted: false };
    fs.mkdirSync(path.join(root, "test-results"), { recursive: true });
    fs.writeFileSync(path.join(root, "test-results/ai-darwin-python-runtime.json"), JSON.stringify(report, null, 2) + "\n");
    console.log(JSON.stringify(report, null, 2));
  } finally {
    assert.equal(path.dirname(temporary), fs.realpathSync(os.tmpdir())); assert.match(path.basename(temporary), /^xinying-darwin-runtime-probe-/);
    await fs.promises.rm(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}
