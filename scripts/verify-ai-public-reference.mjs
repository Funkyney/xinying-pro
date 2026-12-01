import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

assert.equal(process.argv.length, 2);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), require = createRequire(import.meta.url);
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-public-reference-runtime-"));
const attemptId = randomUUID(), startedAt = new Date().toISOString(), directory = path.join(repo, "test-results", `ai-public-reference-${attemptId}`);
fs.mkdirSync(directory, { recursive: true });
const reportFile = path.join(repo, "test-results", "ai-public-reference.json"), attemptFile = path.join(repo, "test-results", "ai-public-reference-attempt.json");
const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const files = ["src/main/ai/public-reference.ts", "src/main/ai/service.ts", "src/main/ai/ipc.ts", "src/main/ai/tool-server.ts", "src/main/ai/api-bridge.ts", "src/main/ai/runtime.ts", "src/main/ai/security.ts", "src/main/ai/cancellation.ts", "src/shared/ai-contracts.ts",
  "tests/ai-public-reference.test.ts", "tests/ai-public-reference-ipc.test.ts", "tests/ai-tool-server.test.ts", "scripts/fixtures/ai-public-reference.cjs", "scripts/verify-ai-public-reference.mjs", "package.json", "package-lock.json",
  "dist-electron/main/ai/public-reference.js", "dist-electron/main/ai/service.js", "dist-electron/main/ai/ipc.js", "dist-electron/main/ai/tool-server.js", "dist-electron/main/ai/api-bridge.js", "dist-electron/main/ai/runtime.js", "dist-electron/main/ai/security.js", "dist-electron/main/ai/cancellation.js", "dist-electron/main/ai/store.js", "dist-electron/core/database.js",
  "node_modules/better-sqlite3/prebuilds/win32-x64.node", "node_modules/better-sqlite3/package.json"];
const bindings = () => Object.fromEntries(files.map(file => [file, hash(path.join(repo, file))]));
const attempt = (status, extra = {}) => { const data = JSON.stringify({ attemptId, startedAt, status, temporary, ...extra }, null, 2); fs.writeFileSync(attemptFile, data); fs.writeFileSync(path.join(directory, "attempt.json"), data); };
const env = { PATH: "", ELECTRON_RUN_AS_NODE: "1", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
let child, closed = false, stdout = "", stderr = "", watchdog; attempt("running");
try {
  const before = bindings();
  child = spawn(require("electron"), [path.join(repo, "scripts/fixtures/ai-public-reference.cjs"), repo, temporary], { cwd: temporary, env, shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  const completion = new Promise((resolve, reject) => { child.once("error", reject); child.once("close", (code, signal) => { closed = true; resolve({ code, signal }); }); });
  watchdog = setTimeout(() => { if (!closed) child.kill(); }, 55_000);
  child.stdout.on("data", chunk => { stdout = (stdout + chunk).slice(-64 * 1024); }); child.stderr.on("data", chunk => { stderr = (stderr + chunk).slice(-32 * 1024); });
  const exit = await completion; assert.deepEqual(exit, { code: 0, signal: null }, stderr); assert.deepEqual(bindings(), before);
  const result = JSON.parse(stdout.trim()); assert.ok(result.runtime.electron); assert.equal(result.actualPrivateEngine, true);
  for (const [key, count] of Object.entries({ fixtureModelRequests: 9, actualMcpToolCalls: 5, registeredTools: 28, syntheticConfirmations: 5, syntheticDnsResolutions: 4, syntheticPageReads: 3 })) assert.equal(result[key], count, key);
  assert.equal(result.processes.length, 1); assert.ok(result.processes.every(item => item.closed)); assert.equal(result.liveProcesses, 0);
  for (const key of ["approvedReferenceReachedModel", "denialNoNetwork", "privateRedirectBlocked", "interruptedApprovalDiscarded", "nextTurnRecovered", "sameThreadPreserved", "noLocalPermissionGranted", "sourcePreserved", "sqliteReopened"]) assert.equal(result[key], true, key);
  for (const key of ["unexpectedFetches", "forbiddenProcesses", "jobs", "scriptsExecuted", "platformCalls", "realModelCalls"]) assert.equal(result[key], 0, key);
  const report = { attemptId, startedAt, verifiedAt: new Date().toISOString(), scope: "Actual compiled director, private Codex App Server, bridge, controlled MCP, public-reference reader and SQLite. Synthetic model/DNS/page/approval responses validate tool plumbing, refusal, private redirect and cancellation; not live HTTPS/DNS, a real human click, current sources, model/API access, generation, installation or Mac.",
    ...result, buildHashes: before, closed, exit, temporary, installerChanged: false };
  const serialized = JSON.stringify(report, null, 2); fs.writeFileSync(reportFile, serialized); fs.writeFileSync(path.join(directory, "report.json"), serialized);
  attempt("passed", { finishedAt: new Date().toISOString(), reportSha256: hash(reportFile) }); process.stdout.write(serialized + "\n");
} catch (error) {
  attempt("failed", { finishedAt: new Date().toISOString(), closed, stdout, stderr, error: String(error.stack ?? error) });
  process.stderr.write(`Preserved synthetic diagnostic directory: ${temporary}\n`); throw error;
} finally { if (watchdog) clearTimeout(watchdog); }
// Preserve all attempts and new synthetic files; no historical cleanup.
