import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

// Same-package EXE, ASAR service and private engine. Never production main,
// installed data, actual provider credentials, external APIs or installers.
assert.equal(process.argv.length, 3, "Usage: verify-ai-packaged-context-compaction.mjs <local-preview-output-directory>");
assert.equal(process.platform, "win32");
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const output = fs.realpathSync(path.resolve(process.argv[2]));
const names = fs.readdirSync(output).filter(name => /^Xinying-Pro-0\.5\.0-local\.ai-client\.\d+-win-x64\.exe$/.test(name));
assert.equal(names.length, 1, "Require one explicit local AI preview installer, never a production release");
const version = names[0].slice("Xinying-Pro-".length, -"-win-x64.exe".length);
const executable = path.join(output, "win-unpacked/心影Pro.exe"), asar = path.join(output, "win-unpacked/resources/app.asar");
const hash = async file => { const digest = createHash("sha256"); for await (const bytes of fs.createReadStream(file)) digest.update(bytes); return digest.digest("hex"); };
const identity = async () => Object.fromEntries(await Promise.all(Object.entries({ installer: path.join(output, names[0]), executable, asar }).map(async ([name, file]) => {
  const stat = fs.lstatSync(file); assert.ok(stat.isFile() && !stat.isSymbolicLink()); return [name, { bytes: stat.size, sha256: await hash(file) }];
})));
const before = await identity();
const fixture = path.join(repo, "scripts/fixtures/ai-context-compaction.cjs");
const fixtureSha256 = await hash(fixture), verifierSha256 = await hash(fileURLToPath(import.meta.url));
const attemptId = randomUUID(), startedAt = new Date().toISOString();
const evidence = path.join(output, "context-compaction-" + attemptId); fs.mkdirSync(evidence);
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-context-compaction-runtime-"));
const record = (status, fields = {}) => fs.writeFileSync(path.join(evidence, "attempt.json"), JSON.stringify({ attemptId, startedAt, status, version, temporary, ...fields }, null, 2));
const env = { PATH: "", ELECTRON_RUN_AS_NODE: "1", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
let child, closed = false, stdout = "", stderr = "", watchdog;
record("running", { identity: before });
try {
  child = spawn(executable, [fixture, repo, temporary, asar, executable], { cwd: temporary, env, shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  const completion = new Promise((resolve, reject) => { child.once("error", reject); child.once("close", (code, signal) => { closed = true; resolve({ code, signal }); }); });
  watchdog = setTimeout(() => { if (!closed) child.kill(); }, 55_000);
  child.stdout.on("data", bytes => { stdout = (stdout + bytes).slice(-256 * 1024); });
  child.stderr.on("data", bytes => { stderr = (stderr + bytes).slice(-32 * 1024); });
  const exit = await completion; assert.deepEqual(exit, { code: 0, signal: null }, stderr);
  const result = JSON.parse(stdout.trim());
  for (const field of ["actualPackagedModules", "actualPackagedEngine", "actualPrivateEngine", "maintenanceUsageRecorded", "localHistoryDraftAttachmentsPlanPreserved", "fullSkillReloadedAfterCompaction", "sameThreadResumedAfterCancellation", "sqliteReopened", "sourcePreserved"]) assert.equal(result[field], true, field);
  assert.equal(result.compiledRoot, asar); assert.equal(result.executable, executable);
  assert.equal(result.fixtureModelRequests, 6); assert.equal(result.explicitCompactions, 2); assert.equal(result.abortedProvider, 1);
  assert.deepEqual(result.nativeEvents, ["item/started", "item/completed", "item/started"]);
  assert.equal(result.processes.length, 2); assert.ok(result.processes.every(item => item.closed));
  for (const field of ["liveProcesses", "actualToolCalls", "unexpectedFetches", "forbiddenProcesses", "realModelCalls", "platformCalls", "paidGenerations"]) assert.equal(result[field], 0, field);
  for (const [relative, expected] of Object.entries(result.compiledModuleHashes)) {
    assert.ok(relative.startsWith("dist-electron" + path.sep) && !relative.includes(".."));
    assert.equal(await hash(path.join(repo, relative)), expected, "Stale actual loaded package module: " + relative);
  }
  assert.deepEqual(await identity(), before); assert.equal(await hash(fixture), fixtureSha256);
  assert.equal(await hash(fileURLToPath(import.meta.url)), verifierSha256);
  const report = { ok: true, attemptId, startedAt, verifiedAt: new Date().toISOString(), version, identity: before, fixtureSha256, verifierSha256,
    scope: "Actual local preview EXE + ASAR director service/bridge/SQLite + same-package private App Server. Six synthetic Responses verify explicit compaction, cancellation, same-thread continuation, full synthetic Skill reload and preserved local data. Not production UI, real API quality, measured savings, official generation, installation or Mac acceptance.",
    ...result, exit, closed, installedProfileRead: false, credentialsRead: false };
  fs.writeFileSync(path.join(evidence, "report.json"), JSON.stringify(report, null, 2), { flag: "wx" });
  record("passed", { finishedAt: new Date().toISOString(), reportSha256: await hash(path.join(evidence, "report.json")) });
  console.log(JSON.stringify({ evidenceDirectory: evidence, ...report }, null, 2));
} catch (error) {
  record("failed", { finishedAt: new Date().toISOString(), closed, stdout, stderr, error: String(error.stack ?? error) }); throw error;
} finally { if (watchdog) clearTimeout(watchdog); }
