import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
if (process.argv.length !== 3) throw new Error("Usage: node scripts/media/verify-packaged.mjs <unpacked-app-directory>");
const appDirectory = path.resolve(process.argv[2]);
const executable = process.platform === "darwin" ? path.join(appDirectory, "Contents/MacOS/心影Pro") : path.join(appDirectory, "心影Pro.exe");
const resources = process.platform === "darwin" ? path.join(appDirectory, "Contents/Resources") : path.join(appDirectory, "resources");
assert.ok(fs.statSync(executable).isFile()); assert.ok(fs.statSync(path.join(resources, "app.asar")).isFile());
const temporary = await fs.promises.mkdtemp(path.join(os.tmpdir(), "xinying-packaged-media-"));
try {
  const env = { ELECTRON_RUN_AS_NODE: "1", PATH: "" };
  for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
  const output = await promisify(execFile)(executable, [path.join(repo, "scripts/media/probe-packaged.cjs"), resources,
    temporary, path.join(repo, "tests/fixtures/ai-media.json")], { cwd: temporary, env, windowsHide: true, timeout: 60_000, maxBuffer: 1024 * 1024 });
  const result = JSON.parse(output.stdout.trim()); assert.equal(result.ok, true); assert.equal(result.originalProductionMainStarted, false);
  console.log(JSON.stringify(result, null, 2));
} finally {
  const absolute = path.resolve(temporary);
  if (path.dirname(absolute) !== path.resolve(os.tmpdir()) || !path.basename(absolute).startsWith("xinying-packaged-media-")) throw new Error("Unexpected fixture cleanup path");
  await fs.promises.rm(absolute, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
}
