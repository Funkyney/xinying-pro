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
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-context-compaction-runtime-"));
const attemptId = randomUUID(), startedAt = new Date().toISOString(), directory = path.join(repo, "test-results", `ai-context-compaction-${attemptId}`);
fs.mkdirSync(directory, { recursive: true });
const reportFile = path.join(repo, "test-results", "ai-context-compaction.json"), attemptFile = path.join(repo, "test-results", "ai-context-compaction-attempt.json");
const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const files = ["src/main/ai/context-compaction.ts", "src/main/ai/service.ts", "src/main/ai/api-bridge.ts", "src/main/ai/tool-server.ts", "src/main/ai/runtime.ts", "src/main/ai/store.ts", "src/main/ai/execution.ts", "src/main/ai/cancellation.ts", "src/main/ai/ipc.ts", "src/main/preload.ts", "src/shared/ai-contracts.ts", "src/renderer/AiDirectorPage.tsx",
  "tests/ai-context-compaction.test.ts", "tests/ai-context-compaction-service.test.ts", "tests/ai-context-compaction-ipc.test.ts", "tests/ai-director-ui.test.ts", "scripts/fixtures/ai-context-compaction.cjs", "scripts/verify-ai-context-compaction.mjs", "package.json", "package-lock.json",
  ...["context-compaction", "service", "api-bridge", "tool-server", "runtime", "store", "execution", "cancellation", "rpc", "security", "skills"].map(name => `dist-electron/main/ai/${name}.js`)];
const bindings = () => Object.fromEntries(files.map(file => [file, hash(path.join(repo, file))]));
const attempt = (status, extra = {}) => { const data = JSON.stringify({ attemptId, startedAt, status, temporary, ...extra }, null, 2); fs.writeFileSync(attemptFile, data); fs.writeFileSync(path.join(directory, "attempt.json"), data); };
const env = { PATH: "", ELECTRON_RUN_AS_NODE: "1", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
let child, closed = false, stdout = "", stderr = "", watchdog; attempt("running");
try {
  const before = bindings();
  child = spawn(require("electron"), [path.join(repo, "scripts/fixtures/ai-context-compaction.cjs"), repo, temporary], { cwd: temporary, env, shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  const completion = new Promise((resolve, reject) => { child.once("error", reject); child.once("close", (code, signal) => { closed = true; resolve({ code, signal }); }); });
  watchdog = setTimeout(() => { if (!closed) child.kill(); }, 55_000);
  child.stdout.on("data", chunk => { stdout = (stdout + chunk).slice(-64 * 1024); }); child.stderr.on("data", chunk => { stderr = (stderr + chunk).slice(-32 * 1024); });
  const exit = await completion; assert.deepEqual(exit, { code: 0, signal: null }, stderr); assert.deepEqual(bindings(), before);
  const result = JSON.parse(stdout.trim()); assert.ok(result.runtime.electron); assert.equal(result.actualPrivateEngine, true); assert.equal(result.fixtureModelRequests, 6); assert.equal(result.explicitCompactions, 2);
  assert.equal(result.nativeEvents.filter(name => name === "item/completed").length, 1); assert.equal(result.abortedProvider, 1);
  for (const key of ["maintenanceUsageRecorded", "localHistoryDraftAttachmentsPlanPreserved", "fullSkillReloadedAfterCompaction", "sameThreadResumedAfterCancellation", "sqliteReopened", "sourcePreserved"]) assert.equal(result[key], true, key);
  assert.equal(result.processes.length, 2); assert.ok(result.processes.every(item => item.closed));
  for (const key of ["liveProcesses", "actualToolCalls", "unexpectedFetches", "forbiddenProcesses", "realModelCalls", "platformCalls", "paidGenerations"]) assert.equal(result[key], 0, key);
  const report = { attemptId, startedAt, verifiedAt: new Date().toISOString(), scope: "Actual compiled director service + private Codex App Server + bridge and SQLite; synthetic fixed-model provider validates explicit native compaction, conservation, usage, full Skill reload and owned cancellation. Not real API/model capability, production data, creative quality, official generation, UI, installer, Mac or measured live savings.", ...result, buildHashes: before, closed, exit, temporary };
  const serialized = JSON.stringify(report, null, 2); fs.writeFileSync(reportFile, serialized); fs.writeFileSync(path.join(directory, "report.json"), serialized);
  attempt("passed", { finishedAt: new Date().toISOString(), reportSha256: hash(reportFile) }); process.stdout.write(serialized + "\n");
} catch (error) {
  attempt("failed", { finishedAt: new Date().toISOString(), closed, stdout, stderr, error: String(error.stack ?? error) });
  process.stderr.write(`Preserved synthetic diagnostic directory: ${temporary}\n`); throw error;
} finally { if (watchdog) clearTimeout(watchdog); }
// Preserve each attempt, including failures, without touching installed data.
