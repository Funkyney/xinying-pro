import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { packagedLayout } from "../packaging/package-layout.mjs";
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."), args = process.argv.slice(2);
if (![1, 3].includes(args.length) || args.length === 3 && args[1] !== "--skill") throw new Error("Usage: verify-packaged.mjs <unpacked-app-directory> [--skill <authorized-seedance20-directory>]");
assert.equal(process.platform, "win32", "macOS managed Python is not verified by the Windows probe");
const app = path.resolve(args[0]), { resources, executable } = packagedLayout(app);
assert.ok(fs.statSync(executable).isFile()); assert.ok(fs.statSync(path.join(resources, "app.asar")).isFile());
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-packaged-python-"));
try {
  const env = { ELECTRON_RUN_AS_NODE: "1", PATH: "" };
  for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
  const output = await promisify(execFile)(executable, [path.join(repo, "scripts/python/probe-packaged.cjs"), resources, temporary, ...(args[2] ? [args[2]] : [])],
    { cwd: temporary, env, windowsHide: true, timeout: 60000, maxBuffer: 1024 * 1024 });
  const result = JSON.parse(output.stdout.trim()); assert.equal(result.ok, true); assert.equal(result.originalProductionMainStarted, false);
  console.log(JSON.stringify(result, null, 2));
} finally {
  assert.equal(path.dirname(temporary), os.tmpdir()); assert.ok(path.basename(temporary).startsWith("xinying-packaged-python-"));
  await fs.promises.rm(temporary, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
}
