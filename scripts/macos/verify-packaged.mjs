import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import assert from "node:assert/strict";

assert.equal(process.platform, "darwin", "This probe must execute on an actual Mac host");
assert.equal(process.argv.length, 3, "Usage: node verify-packaged.mjs <app-bundle>");
const bundle = path.resolve(process.argv[2]);
const executable = path.join(bundle, "Contents/MacOS/心影Pro");
const resources = path.join(bundle, "Contents/Resources");
const sourceVersion = JSON.parse(fs.readFileSync(path.resolve("package.json"), "utf8")).version;
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-macos-packaged-"));
fs.chmodSync(temporary, 0o700);
try {
  const result = await promisify(execFile)(executable,
    [fileURLToPath(new URL("probe-packaged.cjs", import.meta.url)), resources, temporary, sourceVersion], {
      cwd: temporary, timeout: 180_000, maxBuffer: 2 * 1024 * 1024,
      env: { ELECTRON_RUN_AS_NODE: "1", PATH: "/usr/bin:/bin", ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}) },
    });
  const report = JSON.parse(result.stdout.trim());
  assert.equal(report.ok, true); assert.equal(report.arch, process.arch);
  console.log(JSON.stringify(report, null, 2));
} finally {
  assert.equal(path.dirname(temporary), fs.realpathSync(os.tmpdir()));
  assert.ok(path.basename(temporary).startsWith("xinying-macos-packaged-"));
  await fs.promises.rm(temporary, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
}
