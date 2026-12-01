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
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-tool-policy-runtime-"));
const attemptId = randomUUID(), startedAt = new Date().toISOString(), directory = path.join(repo, "test-results", `ai-tool-policy-${attemptId}`);
fs.mkdirSync(directory, { recursive: true });
const reportFile = path.join(repo, "test-results", "ai-tool-policy.json"), attemptFile = path.join(repo, "test-results", "ai-tool-policy-attempt.json");
const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const files = ["src/main/ai/public-reference.ts", "dist-electron/main/ai/public-reference.js", "src/main/ai/api-bridge.ts", "src/main/ai/tool-server.ts", "src/main/ai/workspace.ts", "src/main/ai/directory-read-session.ts", "src/main/ai/service.ts", "src/main/ai/runtime.ts", "src/main/ai/cancellation.ts", "src/main/ai/security.ts", "src/shared/ai-contracts.ts",
  "src/main/ai/request-payload.ts", "src/main/ai/execution.ts", "src/renderer/AiExecutionDetails.tsx", "dist-electron/main/ai/request-payload.js", "dist-electron/main/ai/execution.js", "tests/ai-request-payload.test.ts", "tests/ai-execution.test.ts",
  "tests/ai-bridge.test.ts", "tests/ai-tool-server.test.ts", "tests/ai-engine.integration.test.ts", "tests/ai-creative-engine.test.ts", "scripts/fixtures/ai-tool-policy.cjs", "scripts/verify-ai-tool-policy.mjs", "package.json", "package-lock.json",
  "dist-electron/main/ai/api-bridge.js", "dist-electron/main/ai/tool-server.js", "dist-electron/main/ai/workspace.js", "dist-electron/main/ai/directory-read-session.js", "dist-electron/main/ai/service.js", "dist-electron/main/ai/runtime.js", "dist-electron/main/ai/cancellation.js", "dist-electron/main/ai/security.js", "dist-electron/main/ai/store.js", "dist-electron/core/database.js"];
const bindings = () => Object.fromEntries(files.map(file => [file, hash(path.join(repo, file))]));
const attempt = (status, extra = {}) => { const data = JSON.stringify({ attemptId, startedAt, status, temporary, ...extra }, null, 2); fs.writeFileSync(attemptFile, data); fs.writeFileSync(path.join(directory, "attempt.json"), data); };
const env = { PATH: "", ELECTRON_RUN_AS_NODE: "1", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
let child, closed = false, stdout = "", stderr = "", watchdog; attempt("running");
try {
  const before = bindings();
  child = spawn(require("electron"), [path.join(repo, "scripts/fixtures/ai-tool-policy.cjs"), repo, temporary], { cwd: temporary, env, shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  const completion = new Promise((resolve, reject) => { child.once("error", reject); child.once("close", (code, signal) => { closed = true; resolve({ code, signal }); }); });
  watchdog = setTimeout(() => { if (!closed) child.kill(); }, 55_000);
  child.stdout.on("data", chunk => { stdout = (stdout + chunk).slice(-64 * 1024); }); child.stderr.on("data", chunk => { stderr = (stderr + chunk).slice(-32 * 1024); });
  const exit = await completion; assert.deepEqual(exit, { code: 0, signal: null }, stderr); assert.deepEqual(bindings(), before);
  const result = JSON.parse(stdout.trim()); assert.ok(result.runtime.electron);
  assert.equal(result.actualPrivateEngine, true); assert.equal(result.fixtureModelRequests, 8); assert.equal(result.actualHistoryCompactions, 1); assert.equal(result.actualMcpToolCalls, 1);
  assert.equal(result.contentFreePayloadMetricsVerified, true); assert.equal(result.recordedPayloadRequests, 7);
  assert.equal(result.payloads.length, 8); assert.equal(result.requestShapes.length, 8);
  for (const [index, shape] of result.payloads.entries()) {
    assert.ok(Object.values(shape).every(value => Number.isSafeInteger(value) && value >= 0));
    assert.equal(shape.bytes, result.requestShapes[index].bytes); assert.equal(shape.toolDefinitions, result.requestShapes[index].toolDefinitions);
    assert.equal(shape.repeatedExactToolDefinitions, 0);
  }
  assert.equal(result.processes.length, 1); assert.ok(result.processes.every(item => item.closed)); assert.equal(result.liveProcesses, 0);
  for (const key of ["sameThreadPreserved", "catalogStableWhileIdle", "cachedToolsFilteredOnRetry", "normalToolsRestoredNextTurn", "providerToolCallBlockedBeforeMcp", "pendingDraftAndAttachmentsPreserved", "sourcePreserved", "sqliteReopened"]) assert.equal(result[key], true, key);
  for (const key of ["unexpectedFetches", "forbiddenProcesses", "jobs", "scriptsExecuted", "platformCalls", "realModelCalls"]) assert.equal(result[key], 0, key);
  const report = { attemptId, startedAt, verifiedAt: new Date().toISOString(), scope: "Actual compiled director, private Codex App Server, loopback bridge, controlled MCP and SQLite. Synthetic fixed-model provider responses validate cached tool filtering and answer-only retry, not real API/model permissions, creative quality, official generation, UI, installation, updates or Mac.",
    ...result, buildHashes: before, closed, exit, temporary, installerChanged: false };
  const serialized = JSON.stringify(report, null, 2); fs.writeFileSync(reportFile, serialized); fs.writeFileSync(path.join(directory, "report.json"), serialized);
  attempt("passed", { finishedAt: new Date().toISOString(), reportSha256: hash(reportFile) }); process.stdout.write(serialized + "\n");
} catch (error) {
  attempt("failed", { finishedAt: new Date().toISOString(), closed, stdout, stderr, error: String(error.stack ?? error) });
  process.stderr.write(`Preserved synthetic diagnostic directory: ${temporary}\n`); throw error;
} finally { if (watchdog) clearTimeout(watchdog); }
// Keep every successful/failed attempt and synthetic profile for inspection.
