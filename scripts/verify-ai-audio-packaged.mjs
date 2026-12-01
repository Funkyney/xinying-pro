import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
assert.equal(process.argv.length, 3, "Usage: verify-ai-audio-packaged.mjs <local-preview-unpacked-directory>");
assert.equal(process.platform, "win32", "The full audio package probe has not been verified on Mac");
const directory = fs.realpathSync(path.resolve(process.argv[2]));
const executable = path.join(directory, "心影Pro.exe"), resources = path.join(directory, "resources"), asar = path.join(resources, "app.asar");
assert.ok(fs.statSync(executable).isFile()); assert.ok(fs.statSync(asar).isFile());
const sha256 = async file => {
  const hash = createHash("sha256");
  for await (const bytes of fs.createReadStream(file)) hash.update(bytes);
  return hash.digest("hex");
};
const before = { executable: await sha256(executable), asar: await sha256(asar) };
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-packaged-audio-"));
try {
  const env = { ELECTRON_RUN_AS_NODE: "1", PATH: "" };
  for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
  const { stdout } = await promisify(execFile)(executable,
    [path.join(repo, "scripts/verify-ai-audio.mjs"), "--packaged-resources", resources],
    { cwd: temporary, env, windowsHide: true, timeout: 120_000, maxBuffer: 1024 * 1024 });
  const result = JSON.parse(stdout.trim());
  assert.equal(result.actualPackagedExecutable, true); assert.equal(result.asarProductionModules, true); assert.equal(result.cleanPath, true);
  assert.equal(result.actualPrivateCodexEngine, true); assert.equal(result.actualBundledFfmpeg, true);
  assert.equal(result.fullSampleOrderVerified, true); assert.equal(result.cachedReceiptAfterSourceMoved, true);
  assert.equal(result.realSpeechRecognitionVerified, false); assert.equal(result.paidCalls, 0); assert.equal(result.productionMainLaunched, false);
  assert.equal(result.macDeviceVerified, false); assert.equal(result.creativeModel, "gpt-6.1-sol");
  // A successful older package is not evidence for the source being delivered.
  for (const [name, hash] of Object.entries(result.buildHashes)) assert.equal(hash,
    await sha256(path.join(repo, "dist-electron", name)), `Packaged production code is stale: ${name}`);
  const after = { executable: await sha256(executable), asar: await sha256(asar) };
  assert.deepEqual(after, before, "The probe must not mutate the package");
  const report = { ...result, packageDirectory: directory, packageHashes: before, packageUnchanged: true, currentSourceMatched: true,
    verifiedAt: new Date().toISOString(), verificationScope: "Actual packaged EXE/ASAR/private engine/SQLite/FFmpeg; model, transcription and approval are fixtures; no production main, installed user data, cloud model, install or paid generation" };
  fs.mkdirSync(path.join(repo, "test-results"), { recursive: true });
  fs.writeFileSync(path.join(repo, "test-results/ai-audio-packaged.json"), JSON.stringify(report, null, 2));
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
} finally {
  const absolute = path.resolve(temporary);
  assert.equal(path.dirname(absolute), path.resolve(os.tmpdir())); assert.ok(path.basename(absolute).startsWith("xinying-ai-packaged-audio-"));
  await fs.promises.rm(absolute, { recursive: true, force: true, maxRetries: 8, retryDelay: 60 });
}
