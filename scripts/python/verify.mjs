import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."), require = createRequire(import.meta.url);
const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || !["--skill", "--target"].includes(args[0]))) throw new Error("Usage: verify.mjs [--skill <authorized-seedance20-directory> | --target win32-x64]");
const { aiPythonBundleTarget, verifyAiPythonBundle, AI_PYTHON_RECIPE } = require(path.join(repo, "dist-electron/main/ai/python-runtime.js"));
const target = args[0] === "--target" ? args[1] : aiPythonBundleTarget(process.platform, process.arch);
verifyAiPythonBundle(path.join(repo, "vendor/python-runtime"), target);
if (process.platform !== "win32") {
  assert.equal(args[0], "--target");
  console.log(JSON.stringify({ ok: true, target, python: AI_PYTHON_RECIPE.version, staticIntegrityOnly: true, pythonExecuted: false, hostPlatformRuntimeVerified: false }));
} else {
  await require("./before-pack.cjs")({ packager: { projectDir: repo }, electronPlatformName: "win32", arch: 1 });
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-python-proof-"));
  const previousPath = process.env.PATH;
  try {
    const resources = path.join(temporary, "独立应用", "resources");
    fs.mkdirSync(path.join(resources, "python-runtime"), { recursive: true });
    fs.cpSync(path.join(repo, "vendor/python-runtime", target), path.join(resources, "python-runtime", target), { recursive: true, errorOnExist: true });
    await require("./after-pack.cjs")({ packager: { projectDir: repo }, electronPlatformName: "win32", arch: 1, appOutDir: path.dirname(resources) });
    process.env.PATH = "";
    const result = await require("./probe.cjs")({ modules: path.join(repo, "dist-electron"), resources, temporary, skillSource: args[0] === "--skill" ? args[1] : undefined });
    console.log(JSON.stringify({ ...result, pythonPackagingGates: true }, null, 2));
  } finally {
    if (previousPath === undefined) delete process.env.PATH; else process.env.PATH = previousPath;
    assert.equal(path.dirname(temporary), os.tmpdir()); assert.ok(path.basename(temporary).startsWith("xinying-python-proof-"));
    await fs.promises.rm(temporary, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
  }
}
