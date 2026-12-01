import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
const require = createRequire(import.meta.url), script = fileURLToPath(import.meta.url), root = path.resolve(path.dirname(script), "../..");
const productFilename = "心影Pro fixture", resourcesRelative = path.join(`${productFilename}.app`, "Contents", "Resources");
// Electron's patched fs interprets app.asar as a virtual directory. Hash its
// container bytes with original-fs, without disabling ASAR for application code.
const hash = file => createHash("sha256").update((process.versions.electron ? require("original-fs") : fs).readFileSync(file)).digest("hex");
if (process.argv[2] === "--electron-child") {
  try {
  assert.equal(process.env.ELECTRON_RUN_AS_NODE, "1"); assert.equal(process.argv.length, 4);
  const temporary = path.resolve(process.argv[3]);
  assert.equal(path.dirname(temporary), fs.realpathSync(os.tmpdir())); assert.match(path.basename(temporary), /^xinying-darwin-asar-/);
  const resources = path.join(temporary, resourcesRelative), asar = path.join(resources, "app.asar"), before = hash(asar);
  // ONLY app code and its dependency closure from the isolated ASAR. Do not
  // import the repository implementation or override its default Worker path.
  const { AiDarwinPythonRuntime } = require(path.join(asar, "dist-electron/main/ai/darwin-python-runtime.js"));
  const results = [];
  for (const target of ["darwin-arm64", "darwin-x64"]) {
    const state = path.join(temporary, target); fs.mkdirSync(state, { mode: 0o700 });
    const runtime = new AiDarwinPythonRuntime(state, { arch: target.slice(7), resourcesPath: resources });
    try {
      await runtime.prepare(new AbortController().signal); const selected = runtime.resolve();
      assert.equal(selected.source, "managed-cache"); assert.ok(selected.executable.startsWith(state + path.sep));
      await runtime.prepare(new AbortController().signal); results.push({ target, preparedFromCopiedResourceArchives: true, defaultWorkerPath: true });
    } finally { await runtime.shutdown(); }
  }
  assert.equal(hash(asar), before);
  console.log(JSON.stringify({ host: "isolated-electron-as-node", electron: process.versions.electron, results, asarUnchanged: true,
    pythonExecuted: false, productionMainStarted: false, realApi: false, realPlatform: false, paidGeneration: false, macDeviceVerified: false, distributionReady: false }));
  } catch (error) { console.error(error.stack ?? String(error)); process.exitCode = 1; }
} else {
  assert.equal(process.argv.length, 2, "This fixed-source ASAR verifier accepts no arguments");
  const { readDarwinPythonResourcePlan, verifyDarwinPythonResources } = require(path.join(root, "dist-electron/main/ai/darwin-python-bundle.js"));
  const plan = await readDarwinPythonResourcePlan(path.join(root, ".python-build/downloads"));
  const bundle = path.join(root, "vendor/python-runtime-darwin/darwin-universal"); verifyDarwinPythonResources(bundle, plan);
  const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-darwin-asar-"));
  try {
    const context = { electronPlatformName: "darwin", arch: 4, appOutDir: temporary, packager: { projectDir: root, appInfo: { productFilename } } };
    await require(path.join(root, "scripts/python/before-pack.cjs"))(context);
    const input = path.join(temporary, "input"), resources = path.join(temporary, resourcesRelative); fs.mkdirSync(input); fs.mkdirSync(resources, { recursive: true });
    for (const relative of ["dist-electron/main/ai/darwin-python-runtime.js", "dist-electron/main/ai/darwin-python-worker.js", "dist-electron/main/ai/darwin-python-archive.js", "dist-electron/main/ai/cancellation.js", "dist-electron/shared/python-runtime-darwin.json"]) {
      const output = path.join(input, relative); fs.mkdirSync(path.dirname(output), { recursive: true }); fs.copyFileSync(path.join(root, relative), output, fs.constants.COPYFILE_EXCL);
    }
    // Copy the installed, locked tar dependency closure, preserving package
    // licenses; reject ambiguous duplicate names rather than resolving elsewhere.
    const packages = new Map(), queue = [{ name: "tar", parent: path.join(root, "package.json") }];
    while (queue.length) {
      const { name, parent } = queue.shift(), local = createRequire(parent);
      let directory = path.dirname(local.resolve(name));
      for (;;) {
        const file = path.join(directory, "package.json");
        if (fs.existsSync(file) && JSON.parse(fs.readFileSync(file, "utf8")).name === name) break;
        const next = path.dirname(directory); assert.notEqual(next, directory); directory = next;
      }
      if (packages.has(name)) { assert.equal(packages.get(name), directory); continue; }
      packages.set(name, directory);
      const metadata = JSON.parse(fs.readFileSync(path.join(directory, "package.json"), "utf8"));
      for (const dependency of Object.keys(metadata.dependencies ?? {})) queue.push({ name: dependency, parent: path.join(directory, "package.json") });
    }
    for (const [name, directory] of packages) {
      const destination = path.join(input, "node_modules", ...name.split("/")); fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.cpSync(directory, destination, { recursive: true, errorOnExist: true, force: false });
    }
    await require("@electron/asar").createPackage(input, path.join(resources, "app.asar"));
    fs.cpSync(bundle, path.join(resources, "python-runtime-darwin"), { recursive: true, errorOnExist: true, force: false });
    verifyDarwinPythonResources(path.join(resources, "python-runtime-darwin"), plan);
    await require(path.join(root, "scripts/python/after-pack.cjs"))(context);
    const env = { ELECTRON_RUN_AS_NODE: "1", PATH: "" };
    for (const name of ["SystemRoot", "WINDIR", "COMSPEC", "PATHEXT", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
    const result = await new Promise((resolve, reject) => {
      const child = spawn(require("electron"), [script, "--electron-child", temporary], { env, cwd: temporary, windowsHide: true, shell: false, stdio: ["ignore", "pipe", "pipe"] });
      let stdout = "", stderr = "", failure;
      child.stdout.on("data", bytes => { stdout += bytes; }); child.stderr.on("data", bytes => { stderr += bytes; }); child.once("error", error => { failure = error; });
      child.once("close", code => {
        if (failure || code !== 0) { reject(failure ?? Error(`ASAR probe failed (${code}): ${stderr.slice(-6500)}`)); return; }
        try { resolve(JSON.parse(stdout.trim())); } catch (error) { reject(error); }
      });
    });
    verifyDarwinPythonResources(path.join(resources, "python-runtime-darwin"), plan);
    await require(path.join(root, "scripts/python/after-pack.cjs"))(context);
    const report = { verifiedAt: new Date().toISOString(), scope: "Minimal real ASAR with production Mac worker/runtime/archive code and locked dependencies; copied real resources in .app/Contents/Resources and actual Python packaging hooks; Windows-host Electron only, not a Mac app build", actualPythonBeforeAfterPackHooks: true, ...result };
    const reports = path.join(root, "test-results"); fs.mkdirSync(reports, { recursive: true });
    if (fs.lstatSync(reports).isSymbolicLink() || fs.realpathSync(reports) !== reports) throw Error("Unexpected report directory");
    const reportFile = path.join(reports, "ai-darwin-python-asar.json");
    if (fs.existsSync(reportFile)) { const stat = fs.lstatSync(reportFile); if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) throw Error("Unexpected report identity"); }
    fs.writeFileSync(reportFile, JSON.stringify(report, null, 2) + "\n");
    console.log(JSON.stringify(report, null, 2));
  } finally {
    assert.equal(path.dirname(temporary), fs.realpathSync(os.tmpdir())); assert.match(path.basename(temporary), /^xinying-darwin-asar-/);
    await fs.promises.rm(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}
