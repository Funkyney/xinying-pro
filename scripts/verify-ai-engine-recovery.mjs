import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), require = createRequire(import.meta.url);
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-engine-recovery-"));
const attemptId = randomUUID(), startedAt = new Date().toISOString(), evidence = path.join(repo, "test-results");
const directory = path.join(evidence, `ai-engine-recovery-${attemptId}`); fs.mkdirSync(directory, { recursive: true });
const reportFile = path.join(evidence, "ai-engine-recovery.json"), attemptFile = path.join(evidence, "ai-engine-recovery-attempt.json");
const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const files = ["src/main/managed-data-backup.ts", "dist-electron/main/managed-data-backup.js", "src/main/ai/runtime.ts", "dist-electron/main/ai/runtime.js", "src/main/ai/service.ts", "dist-electron/main/ai/service.js", "src/main/ai/store.ts", "dist-electron/main/ai/store.js", "src/main/ai/rpc.ts", "dist-electron/main/ai/rpc.js", "src/main/ai/api-bridge.ts", "dist-electron/main/ai/api-bridge.js", "src/core/recovery-hold.ts", "dist-electron/core/recovery-hold.js", "src/core/database.ts", "dist-electron/core/database.js", "scripts/fixtures/ai-engine-recovery.cjs", "scripts/verify-ai-engine-recovery.mjs", "package.json", "package-lock.json"];
files.push("src/main/managed-engine-recovery.ts", "dist-electron/main/managed-engine-recovery.js", "node_modules/better-sqlite3/prebuilds/win32-x64.node", "node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe");
files.push("tests/managed-engine-recovery.test.ts", "tests/managed-data-backup.test.ts", "dist-electron/main/ai/isolated-turn.js", "src/main/ai/isolated-turn.ts");
const bindings = () => Object.fromEntries(files.map(file => [file, hash(path.join(repo, file))]));
const attempt = (status, extra = {}) => { const raw = JSON.stringify({ attemptId, startedAt, temporary, status, ...extra }, null, 2); fs.writeFileSync(attemptFile, raw); fs.writeFileSync(path.join(directory, "attempt.json"), raw); };
const env = { PATH: "", ELECTRON_RUN_AS_NODE: "1", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
let closed = false, stdout = "", stderr = "", watchdog; attempt("running");
try {
  const before = bindings();
  const child = spawn(require("electron"), [path.join(repo, "scripts/fixtures/ai-engine-recovery.cjs"), repo, temporary], { cwd: temporary, env, shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  const completion = new Promise((resolve, reject) => { child.once("error", reject); child.once("close", (code, signal) => { closed = true; resolve({ code, signal }); }); });
  watchdog = setTimeout(() => { if (!closed) child.kill(); }, 55_000);
  child.stdout.on("data", chunk => { stdout = (stdout + chunk).slice(-64 * 1024); }); child.stderr.on("data", chunk => { stderr = (stderr + chunk).slice(-32 * 1024); });
  const exit = await completion; assert.deepEqual(exit, { code: 0, signal: null }, stderr); assert.deepEqual(bindings(), before);
  const result = JSON.parse(stdout.trim());
  assert.equal(result.read.ok, true); assert.equal(result.resume.ok, true);
  assert.equal(result.requests, 2); assert.equal(result.processClosures.length, 2); assert.ok(result.processClosures.every(item => item.closed));
  for (const name of ["originalUnavailable", "originalPreserved", "candidatePreservedDuringProbe", "archivePreserved", "draftPreserved", "paidReceiptPreserved", "candidateHeld", "runtimeHoldEnforced"]) assert.equal(result[name], true, name);
  assert.equal(result.networkCalls, 0); assert.equal(result.jobs, 0); assert.equal(result.continuation.priorMessagesActuallySent, true);
  const report = { attemptId, startedAt, verifiedAt: new Date().toISOString(), scope: "Actual compiled backup/stage and owned App Server, synthetic provider only; separate disposable engine copy, never activate the recovery candidate. Not full restore, real API or installation acceptance.", ...result, buildHashes: before, closed, exit, realModelCalls: 0, platformCalls: 0, productionMainStarted: false, installerChanged: false };
  const raw = JSON.stringify(report, null, 2); fs.writeFileSync(reportFile, raw); fs.writeFileSync(path.join(directory, "report.json"), raw);
  attempt("passed", { finishedAt: new Date().toISOString(), reportSha256: hash(reportFile) }); process.stdout.write(raw + "\n");
} catch (error) {
  attempt("failed", { finishedAt: new Date().toISOString(), closed, stdout, stderr, error: String(error.stack ?? error) });
  process.stderr.write(`Preserved synthetic diagnostic directory: ${temporary}\n`); throw error;
} finally { if (watchdog) clearTimeout(watchdog); }
// Preserve every attempt and all fixture directories.
