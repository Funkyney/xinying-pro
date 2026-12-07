import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { packagedLayout } from "./packaging/package-layout.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (process.argv.length !== 3) throw Error("Usage: node scripts/verify-ai-packaged-conversation.mjs <win-unpacked-directory>");
assert.equal(process.platform, "win32", "This packaged director probe is currently Windows-only");
const directory = fs.realpathSync(path.resolve(process.argv[2]));
const { executable, resources } = packagedLayout(directory);
assert.ok(fs.statSync(executable).isFile()); assert.ok(fs.statSync(path.join(resources, "app.asar")).isFile());
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-conversation-"));
const sha256 = async file => {
  const hash = createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
};
const attemptId = randomUUID(), startedAt = new Date().toISOString();
const evidence = path.join(root, "test-results", `ai-packaged-conversation-${attemptId}`);
fs.mkdirSync(evidence, { recursive: false });
const latestReport = path.join(root, "test-results/ai-packaged-conversation.json");
if (fs.existsSync(latestReport)) fs.copyFileSync(latestReport, path.join(evidence, "previous-latest.json"), fs.constants.COPYFILE_EXCL);
const writeAttempt = (status, extra = {}) => fs.writeFileSync(path.join(evidence, "attempt.json"),
  JSON.stringify({ attemptId, startedAt, status, temporary, packageDirectory: directory, ...extra }, null, 2));
const identity = async () => ({ executable: await sha256(executable), asar: await sha256(path.join(resources, "app.asar")) });
const packageHashes = await identity();
const sourceFiles = ["scripts/verify-ai-packaged-conversation.mjs", "scripts/fixtures/ai-packaged-conversation.cjs",
  "scripts/fixtures/ai-conversation-generation.cjs", "scripts/fixtures/ai-conversation-assertions.cjs",
  "scripts/fixtures/ai-creative-workflow-assertions.cjs", "scripts/fixtures/ai-preview-updater.cjs"];
const sourceHashes = Object.fromEntries(await Promise.all(sourceFiles.map(async file => [file, await sha256(path.join(root, file))])));
writeAttempt("running", { packageHashes, sourceHashes });
try {
  const env = { ELECTRON_RUN_AS_NODE: "1", PATH: "" };
  for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
  const invocation = promisify(execFile)(executable,
    [path.join(root, "scripts/fixtures/ai-packaged-conversation.cjs"), resources, temporary],
    { cwd: temporary, env, windowsHide: true, timeout: 120_000, maxBuffer: 2 * 1024 * 1024 });
  const closed = new Promise(resolve => invocation.child.once("close", (code, signal) => resolve({ code, signal })));
  const { stdout } = await invocation, childExit = await closed;
  assert.deepEqual(childExit, { code: 0, signal: null });
  const result = JSON.parse(stdout.trim());
  assert.equal(result.ok, true); assert.equal(result.actualBundledEngine, true);
  assert.equal(result.productionMainStarted, false); assert.equal(result.liveGenerationVerified, false);
  assert.equal(result.creativeWorkflow.fixtureOnlySkill, true); assert.equal(result.creativeWorkflow.creativeQualityVerified, false);
  assert.equal(result.resources.creativeWorkflowReopened, true); assert.equal(result.resources.projectMediaWorkflowReopened, true);
  assert.deepEqual(await identity(), packageHashes, "Verification must not alter the package");
  for (const [file, hash] of Object.entries(sourceHashes)) assert.equal(await sha256(path.join(root, file)), hash, `Verification source changed: ${file}`);
  const report = { schemaVersion: 2, attemptId, startedAt, ...result, packageDirectory: directory, verifiedAt: new Date().toISOString(),
    packageHashes, sourceHashes, packageUnchanged: true, childExit, temporary,
    verificationScope: "Actual packaged executable/ASAR/SQLite/Sharp/private Codex engine; full synthetic Skill/files/images/prompt/three-task plan/replay and project-original workflow; synthetic model, native UI surfaces and platform; no install, production main, live download or paid generation" };
  const reportBytes = JSON.stringify(report, null, 2);
  fs.writeFileSync(path.join(evidence, "report.json"), reportBytes, { flag: "wx" });
  fs.writeFileSync(latestReport, reportBytes);
  writeAttempt("passed", { finishedAt: new Date().toISOString(), reportSha256: await sha256(path.join(evidence, "report.json")), childExit });
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  writeAttempt("failed", { finishedAt: new Date().toISOString(), error: String(error.stack ?? error),
    exitCode: error.code, signal: error.signal, output: String(error.stderr ?? "").slice(-32_768), packageHashes, sourceHashes });
  throw error;
}
// Retain this fresh synthetic profile and success/failure evidence. Never
// inspect or clean installed profiles, external credentials or other probes.
