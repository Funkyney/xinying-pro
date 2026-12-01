import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

// Local fixture acceptance only. This never installs or launches production
// main, authenticates, publishes, or performs a real model/platform request.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
assert.equal(process.argv.length, 3, "Usage: verify-ai-preview.mjs <local-preview-output-directory>");
assert.equal(process.platform, "win32", "This acceptance runner is Windows-only");
const output = fs.realpathSync(path.resolve(process.argv[2]));
const names = fs.readdirSync(output).filter(name => /^Xinying-Pro-0\.5\.0-local\.ai-client\.\d+-win-x64\.exe$/.test(name));
assert.equal(names.length, 1, "Require one explicit local AI preview installer, never a production release");
const installer = path.join(output, names[0]), unpacked = path.join(output, "win-unpacked");
const executable = path.join(unpacked, "心影Pro.exe"), asar = path.join(unpacked, "resources/app.asar");
const sha256 = async file => {
  const digest = createHash("sha256");
  for await (const bytes of fs.createReadStream(file)) digest.update(bytes);
  return digest.digest("hex");
};
const identity = async () => Object.fromEntries(await Promise.all(Object.entries({ installer, executable, asar }).map(async ([name, file]) => {
  const stat = fs.lstatSync(file); assert.ok(stat.isFile() && !stat.isSymbolicLink());
  return [name, { bytes: stat.size, sha256: await sha256(file) }];
})));
const original = await identity();
const evidence = fs.mkdtempSync(path.join(output, "verification-"));
const manifest = { schema: 1, status: "incomplete", startedAt: new Date().toISOString(), installer: names[0],
  packageDirectory: unpacked, identity: original, verified: [],
  scope: "Five local fixture probes; package EXE/ASAR/media/Python/private engine plus copied-host packaged UI. Not actual API access, Seedance creative quality, speech recognition, paid generation, installation, production startup, update or Mac acceptance.",
  productionMainStarted: false, realServiceCalls: 0 };
const record = () => fs.writeFileSync(path.join(evidence, "manifest.json"), JSON.stringify(manifest, null, 2));
const env = { PATH: "" };
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
// Playwright's Windows launcher needs cmd.exe in its parent process. Expose
// only the OS launcher directory here; each packaged probe and UI app still
// constructs its own empty-PATH environment, without external credentials.
assert.ok(env.SystemRoot && path.isAbsolute(env.SystemRoot));
env.PATH = path.join(env.SystemRoot, "System32"); env.ComSpec = path.join(env.PATH, "cmd.exe");
const probes = [
  ["media", "scripts/media/verify-packaged.mjs", [unpacked]],
  ["python", "scripts/python/verify-packaged.mjs", [unpacked]],
  ["audio", "scripts/verify-ai-audio-packaged.mjs", [unpacked]],
  ["director", "scripts/verify-ai-packaged-conversation.mjs", [unpacked]],
  ["audio-ui", "scripts/verify-ai-audio-ui.mjs", ["--packaged", unpacked]],
];
record();
try {
  for (const [name, script, args] of probes) {
    const started = Date.now(); process.stderr.write(`Verifying ${name} against the same local package...\n`);
    const result = await promisify(execFile)(process.execPath, [path.join(repo, script), ...args],
      { cwd: repo, env, windowsHide: true, timeout: 180_000, maxBuffer: 2 * 1024 * 1024 });
    const report = JSON.parse(result.stdout.trim());
    if (name === "audio-ui") {
      assert.equal(report.packagedAsarRendererPreloadIpc, true); assert.equal(report.actualPackagedExecutableCopy, true);
      assert.equal(report.originalPackageUnchanged, true); assert.equal(report.currentCompiledSourceMatched, true);
      assert.equal(report.paidCalls, 0); assert.equal(report.heartUploads, 0); assert.equal(report.screenshots.length, 8);
      const screenshots = path.join(evidence, "screenshots"); fs.mkdirSync(screenshots);
      for (const file of report.screenshots) {
        assert.equal(path.dirname(file), path.join(repo, "test-results"));
        assert.match(path.basename(file), /^ai-audio-packaged-(?:settings-)?(?:1440|1120)-(?:light|dark)\.png$/);
        const destination = path.join(screenshots, path.basename(file));
        fs.copyFileSync(file, destination, fs.constants.COPYFILE_EXCL);
        assert.equal(await sha256(destination), await sha256(file));
      }
    } else if (name === "audio") {
      assert.equal(report.currentSourceMatched, true); assert.equal(report.actualPrivateCodexEngine, true);
      assert.equal(report.fullSampleOrderVerified, true); assert.equal(report.packageUnchanged, true);
      assert.equal(report.paidCalls, 0);
    } else {
      assert.equal(report.ok, true);
      assert.equal(name === "director" ? report.productionMainStarted : report.originalProductionMainStarted, false);
    }
    fs.writeFileSync(path.join(evidence, `${name}.json`), result.stdout, { flag: "wx" });
    manifest.verified.push({ name, milliseconds: Date.now() - started, report: `${name}.json`, exitCode: 0 }); record();
  }
  assert.deepEqual(await identity(), original, "Verification must not modify the installer or package");
  manifest.status = "fixture-verified"; manifest.finishedAt = new Date().toISOString(); record();
  process.stdout.write(`${JSON.stringify({ evidenceDirectory: evidence, ...manifest }, null, 2)}\n`);
} catch (error) {
  manifest.error = error instanceof Error ? error.message.slice(0, 2000) : "Local preview verification failed";
  manifest.finishedAt = new Date().toISOString(); record(); throw error;
}
