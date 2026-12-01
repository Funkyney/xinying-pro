import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { createHash, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createAttemptArchive } from "./lib/verifier-evidence.mjs";

// Compiled service + SQLite + actual private engine; all model outputs are
// synthetic. Preserve every attempt. Never start production main or an installer.
assert.equal(process.argv.length, 2);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), require = createRequire(import.meta.url);
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-skill-invocation-runtime-"));
const attemptId = randomUUID(), archive = createAttemptArchive(repo, "ai-skill-invocation", { attemptId, temporary }), directory = archive.directory;
const startedAt = new Date().toISOString(), hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const files = ["src/main/ai/skill-invocation.ts", "src/main/ai/skills.ts", "src/main/ai/service.ts", "src/main/ai/tool-server.ts", "src/main/ai/runtime.ts", "src/main/ai/api-bridge.ts",
  "src/main/ai/thread-unload.ts", "dist-electron/main/ai/thread-unload.js",
  "tests/ai-thread-unload.test.ts", "tests/ai-engine.integration.test.ts",
  "dist-electron/main/ai/skill-invocation.js", "dist-electron/main/ai/skills.js", "dist-electron/main/ai/service.js", "dist-electron/main/ai/tool-server.js", "dist-electron/main/ai/runtime.js", "dist-electron/main/ai/api-bridge.js", "dist-electron/core/database.js",
  "scripts/fixtures/ai-skill-invocation.cjs", "scripts/verify-ai-skill-invocation.mjs", "scripts/lib/verifier-evidence.mjs", "tests/ai-skill-invocation.test.ts", "tests/ai-skill-reference-read.test.ts", "package.json", "package-lock.json"];
const bindings = () => Object.fromEntries(files.map(file => [file, hash(path.join(repo, file))])), before = bindings();
let closed = false, stdout = "", stderr = "";
const attempt = (status, extra = {}) => archive.attempt({ status, startedAt, ...extra });
attempt("running");
try {
  const env = { PATH: "", ELECTRON_RUN_AS_NODE: "1", XINYING_DISABLE_AUTO_UPDATE: "1" };
  for (const key of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[key]) env[key] = process.env[key];
  const child = spawn(require("electron"), [path.join(repo, "scripts/fixtures/ai-skill-invocation.cjs"), repo, temporary], { cwd: temporary, env, shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  const completion = new Promise((resolve, reject) => {
    child.once("error", reject); child.once("close", (code, signal) => { closed = true; signal ? reject(Error(`Fixture exited with ${signal}`)) : resolve(code); });
  });
  child.stdout.on("data", bytes => { stdout = (stdout + bytes).slice(-32 * 1024); }); child.stderr.on("data", bytes => { stderr = (stderr + bytes).slice(-32 * 1024); });
  assert.equal(await completion, 0, stderr); assert.equal(closed, true); assert.deepEqual(bindings(), before);
  const result = JSON.parse(stdout.trim());
  assert.equal(result.schemaVersion, 3); assert.equal(result.actualPrivateEngine, true); assert.equal(result.processStarts, 1); assert.equal(result.fixtureModelRequests, 20); assert.equal(result.fixtureToolCalls, 14);
  assert.deepEqual(result.automaticBodyOccurrences, [1, 1, 1]); assert.equal(result.automaticBodyReused, true);
  assert.equal(result.actualThreadUnloads, 3); assert.equal(result.engineExitCount, 1); assert.equal(result.privateEngineExits.length, 1);
  const exit = result.privateEngineExits[0]; assert.equal(exit.explicitShutdown, true);
  assert.ok(exit.code === 0 && exit.signal === null || exit.code === null && exit.signal === "SIGTERM");
  assert.equal(result.engineStops.length, 1); assert.equal(result.engineStops[0].explicitShutdown, true); assert.equal(result.engineStops[0].signal, "SIGTERM");
  for (const key of ["namedReferencesLoadedOnDemand", "namedChildNotNativelyEnabled", "namedReferencePagingVersionPreserved", "changedAndCrossResourceVersionsDenied", "syntheticInstalledResourceChangedAndRestored", "missingVersionAndUnselectedNamesDenied"]) assert.equal(result[key], true);
  for (const key of ["nestedAndRootInstructionsLoaded", "childLocalAndParentRelativeResources", "quotedSkillDoesNotLoadInstructions", "sameNativeThreadAndHistoryPreserved", "unloadBeforeResumeAndDispatch", "explicitOverridesSavedDefault", "unselectedResourcesDenied", "previousTurnResourceScopeReplaced", "rawMessagesPersistedAfterReopen", "originalsUnchanged"]) assert.equal(result[key], true);
  assert.equal(result.unexpectedFetches, 0); assert.equal(result.liveApiVerified, false); assert.equal(result.livePlatformVerified, false);
  const report = { attemptId, startedAt, generatedAt: new Date().toISOString(), temporary, closed, exitCode: 0,
    verification: "compiled service/SQLite/actual private Codex App Server with in-memory fixed-model responses and controlled MCP; not live API access, creative quality, real Skill dependency execution, official generation, UI, installation, updates or Mac", ...result, buildHashes: before };
  const reportSha256 = archive.report(report);
  attempt("passed", { finishedAt: new Date().toISOString(), reportSha256 });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
} catch (error) {
  attempt("failed", { finishedAt: new Date().toISOString(), closed, stdout, stderr, error: String(error) });
  process.stderr.write(`Preserved diagnostics: ${temporary}\n`); throw error;
}
