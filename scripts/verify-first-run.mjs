import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { packagedLayout } from "./packaging/package-layout.mjs";
import { auditPackagedRuntime, assertSafeBuildPath, verifyActualElectronVersion } from "./qa/release-security-guard.mjs";

assert.equal(process.argv.length, 3, "Usage: node scripts/verify-first-run.mjs <packaged-directory-or-app>");
const { executable, resources } = packagedLayout(path.resolve(process.argv[2]));
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-first-run-"));
const env = { ELECTRON_RUN_AS_NODE: "1", PATH: process.platform === "win32" ? "" : "/usr/bin:/bin" };
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP", "TMPDIR"]) if (process.env[name]) env[name] = process.env[name];
try {
  assertSafeBuildPath(temporary, "isolated first-run directory");
  const inventory = await auditPackagedRuntime(resources);
  // ELECTRON_RUN_AS_NODE avoids launching the product or opening a profile.
  // Its --version is NODE's version, so read Electron from the actual binary.
  const version = await promisify(execFile)(executable, ["--eval", 'process.stdout.write("v" + process.versions.electron)'],
    { cwd: temporary, env, windowsHide: true, timeout: 30_000, maxBuffer: 1024 });
  const electronVersion = verifyActualElectronVersion(version.stdout);
  const result = await promisify(execFile)(executable, [fileURLToPath(new URL("fixtures/first-run.cjs", import.meta.url)), resources, temporary],
    { cwd: temporary, env, windowsHide: true, timeout: 180_000, maxBuffer: 1024 * 1024 });
  const report = JSON.parse(result.stdout.trim()); assert.equal(report.ok, true); assert.equal(report.arch, process.arch);
  console.log(JSON.stringify({ ...report, electronVersion, releaseSecurity: { reviewedVulnerableBuildPackagesShipped: 0,
    packageManifests: inventory.packageManifests, packageInventorySha256: inventory.packageInventorySha256 } }, null, 2));
} finally {
  assert.equal(path.dirname(temporary), fs.realpathSync(os.tmpdir())); assert.ok(path.basename(temporary).startsWith("xinying-first-run-"));
  await fs.promises.rm(temporary, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
}
