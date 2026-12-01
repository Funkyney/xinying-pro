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
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-directory-reader-runtime-"));
const attemptId = randomUUID(), startedAt = new Date().toISOString(), directory = path.join(repo, "test-results", `ai-directory-reader-${attemptId}`);
fs.mkdirSync(directory, { recursive: true });
const reportFile = path.join(repo, "test-results", "ai-directory-reader.json"), attemptFile = path.join(repo, "test-results", "ai-directory-reader-attempt.json");
const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const files = ["src/main/ai/public-reference.ts", "dist-electron/main/ai/public-reference.js", "src/main/ai/directory-read-session.ts", "src/main/ai/workspace.ts", "src/main/ai/file-search.ts", "src/main/ai/content-search.ts", "src/main/ai/tool-server.ts", "src/main/ai/store.ts", "src/main/ai/cancellation.ts", "src/core/database.ts", "src/shared/ai-contracts.ts",
  "tests/ai-directory-read-session.test.ts", "tests/ai-file-search.test.ts", "tests/ai-content-search.test.ts", "scripts/fixtures/ai-directory-reader.cjs", "scripts/verify-ai-directory-reader.mjs", "package.json", "package-lock.json",
  "dist-electron/main/ai/directory-read-session.js", "dist-electron/main/ai/workspace.js", "dist-electron/main/ai/file-search.js", "dist-electron/main/ai/content-search.js", "dist-electron/main/ai/tool-server.js", "dist-electron/main/ai/store.js", "dist-electron/core/database.js",
  "node_modules/better-sqlite3/prebuilds/win32-x64.node", "node_modules/better-sqlite3/package.json"];
const bindings = () => Object.fromEntries(files.map(file => [file, hash(path.join(repo, file))]));
const attempt = (status, extra = {}) => { const data = JSON.stringify({ attemptId, startedAt, status, temporary, ...extra }, null, 2); fs.writeFileSync(attemptFile, data); fs.writeFileSync(path.join(directory, "attempt.json"), data); };
const env = { PATH: "", ELECTRON_RUN_AS_NODE: "1", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
let child, closed = false, stdout = "", stderr = "", watchdog; attempt("running");
try {
  const before = bindings();
  child = spawn(require("electron"), [path.join(repo, "scripts/fixtures/ai-directory-reader.cjs"), repo, temporary], { cwd: temporary, env, shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  const completion = new Promise((resolve, reject) => { child.once("error", reject); child.once("close", (code, signal) => { closed = true; resolve({ code, signal }); }); });
  watchdog = setTimeout(() => { if (!closed) child.kill(); }, 55_000);
  child.stdout.on("data", chunk => { stdout = (stdout + chunk).slice(-96 * 1024); }); child.stderr.on("data", chunk => { stderr = (stderr + chunk).slice(-32 * 1024); });
  const exit = await completion; assert.deepEqual(exit, { code: 0, signal: null }, stderr); assert.deepEqual(bindings(), before);
  const result = JSON.parse(stdout.trim()); assert.ok(result.runtime.electron);
  assert.equal(result.filename.baseline.rawReads, 19_512); assert.equal(result.filename.optimized.rawReads, 3_001);
  assert.equal(result.filename.baseline.directoryOpens, 12); assert.equal(result.filename.optimized.directoryOpens, 1);
  assert.equal(result.body.optimized.directoryOpens, 1); assert.equal(result.body.optimized.rawReads, 752);
  assert.equal(result.continuationRequests, 30); assert.equal(result.actualMcpCalls, 2);
  for (const key of ["continuationReadersClosed", "localPermissionCannotGrantCloud", "originalBytesPreserved", "conversationAndDraftPreserved", "sqliteReopened"]) assert.equal(result[key], true, key);
  for (const key of ["liveDirectoryHandles", "networkCalls", "forbiddenProcesses", "realModelCalls", "platformCalls"]) assert.equal(result[key], 0, key);
  assert.equal(result.productionMainStarted, false);
  const report = { attemptId, startedAt, verifiedAt: new Date().toISOString(), scope: "Actual compiled workspace, filename/content search, controlled MCP and native SQLite under Windows Electron RunAsNode. Compare current request-scoped reader against reconstructed former reopen/skip scheduling, not an old installed binary. Wall-clock values are single synthetic observations without a timing-ratio assertion; not model/Token, official generation, UI, installation, update or Mac acceptance.",
    ...result, buildHashes: before, closed, exit, temporary, installerChanged: false };
  const serialized = JSON.stringify(report, null, 2); fs.writeFileSync(reportFile, serialized); fs.writeFileSync(path.join(directory, "report.json"), serialized);
  attempt("passed", { finishedAt: new Date().toISOString(), reportSha256: hash(reportFile) }); process.stdout.write(serialized + "\n");
} catch (error) {
  attempt("failed", { finishedAt: new Date().toISOString(), closed, stdout, stderr, error: String(error.stack ?? error) });
  process.stderr.write(`Preserved synthetic diagnostic directory: ${temporary}\n`); throw error;
} finally { if (watchdog) clearTimeout(watchdog); }
// Preserve every attempt and all newly created synthetic fixtures. No cleanup.
