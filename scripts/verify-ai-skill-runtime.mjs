import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), require = createRequire(import.meta.url);
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-skill-import-runtime-"));
const evidence = path.join(repo, "test-results"), attemptId = randomUUID(), startedAt = new Date().toISOString();
const directory = path.join(evidence, `ai-skill-runtime-${attemptId}`); fs.mkdirSync(directory, { recursive: true });
const reportFile = path.join(evidence, "ai-skill-runtime.json"), attemptFile = path.join(evidence, "ai-skill-runtime-attempt.json");
const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const attempt = (status, extra = {}) => { const data = JSON.stringify({ attemptId, startedAt, status, temporary, ...extra }, null, 2); fs.writeFileSync(attemptFile, data); fs.writeFileSync(path.join(directory, "attempt.json"), data); };
const files = ["src/main/ai/public-reference.ts", "dist-electron/main/ai/public-reference.js", "src/main/ai/workspace-scripts.ts", "src/main/ai/script-runtime-diagnostics.ts", "src/main/ai/workspace.ts", "src/main/ai/directory-read-session.ts", "src/main/ai/tool-server.ts", "src/main/ai/skills.ts", "src/main/ai/skill-dependency-resolution.ts", "src/main/ai/python-runtime.ts", "src/shared/ai-contracts.ts", "src/renderer/AiScriptRunner.tsx",
  "tests/ai-workspace-scripts.test.ts", "tests/ai-script-runtime-diagnostics.test.ts", "tests/ai-script-runner.test.ts", "scripts/fixtures/ai-skill-runtime.cjs", "scripts/verify-ai-skill-runtime.mjs", "package.json", "package-lock.json",
  "dist-electron/main/ai/workspace-scripts.js", "dist-electron/main/ai/script-runtime-diagnostics.js", "dist-electron/main/ai/workspace.js", "dist-electron/main/ai/directory-read-session.js", "dist-electron/main/ai/tool-server.js", "dist-electron/main/ai/skills.js", "dist-electron/main/ai/skill-dependency-resolution.js", "dist-electron/main/ai/python-runtime.js",
  "node_modules/better-sqlite3/prebuilds/win32-x64.node", "node_modules/better-sqlite3/package.json"];
const bindings = () => Object.fromEntries(files.map(file => [file, hash(path.join(repo, file))]));
files.push("src/main/ai/skill-python-imports.ts", "dist-electron/main/ai/skill-python-imports.js", "tests/ai-skill-python-imports.test.ts", "tests/ai-skill-resolution.test.ts", "tests/ai-skill-resolution-ui.test.ts");
files.push("src/main/ai/skill-node-imports.ts", "dist-electron/main/ai/skill-node-imports.js", "tests/ai-skill-node-imports.test.ts", "node_modules/@babel/parser/lib/index.js", "node_modules/@babel/parser/package.json", "node_modules/@babel/parser/LICENSE");
const env = { PATH: "", ELECTRON_RUN_AS_NODE: "1", XINYING_DISABLE_AUTO_UPDATE: "1", OPENAI_API_KEY: "FIXTURE_ONLY_NEVER_A_REAL_API_KEY" };
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
let child, closed = false, stdout = "", stderr = "", watchdog; attempt("running");
try {
  const before = bindings();
  child = spawn(require("electron"), [path.join(repo, "scripts/fixtures/ai-skill-runtime.cjs"), repo, temporary], { cwd: temporary, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  const completion = new Promise((resolve, reject) => { child.once("error", reject); child.once("close", (code, signal) => { closed = true; resolve({ code, signal }); }); });
  watchdog = setTimeout(() => { if (!closed) child.kill(); }, 45_000);
  child.stdout.on("data", chunk => { stdout = (stdout + chunk).slice(-64 * 1024); }); child.stderr.on("data", chunk => { stderr = (stderr + chunk).slice(-32 * 1024); });
  const exit = await completion; assert.deepEqual(exit, { code: 0, signal: null }, stderr); assert.deepEqual(bindings(), before);
  const result = JSON.parse(stdout.trim()); assert.ok(result.runtime.electron); assert.equal(result.runtime.python, "3.14.10");
  assert.equal(result.imports.length, 9); assert.equal(result.confirmations, 9); assert.equal(result.processes.length, 16);
  assert.equal(result.lookups.length, 7); assert.equal(result.pythonTopLevelCandidatesCanStillFailActualImports, true); assert.equal(result.nodeReferencesCanStillFailActualImports, true);
  for (const [script, name, failure] of [["broken.py", "fixture_python_broken", "missing-module"], ["native.py", "fixture_py_native", "native-load"]]) {
    assert.ok(result.lookups.find(item => item.script === script).pythonImports.modules.some(item => item.name === name && item.state === "located"));
    assert.equal(result.imports.find(item => item.name === script).kind, failure);
  }
  for (const [script, name, failure] of [["broken.cjs", "fixture-broken", "missing-module"], ["native.cjs", "fixture-native-broken", "native-load"], ["interface.mjs", "fixture-dual", "module-interface"]]) {
    const reference = result.lookups.find(item => item.script === script).nodeImports.modules.find(item => item.name === name);
    assert.ok(reference); assert.equal(script.endsWith(".mjs") ? reference.esm : reference.commonjs, "located");
    assert.equal(result.imports.find(item => item.name === script).kind, failure);
  }
  assert.ok(result.processes.every(item => item.closed)); assert.equal(result.liveProcesses, 0);
  for (const name of ["networkCalls", "forbiddenProcesses", "installCommands", "engineStarts", "realModelCalls", "platformCalls"]) assert.equal(result[name], 0, name);
  for (const name of ["sourcePreserved", "installedSkillPreserved", "repoNativePackagePreserved", "sameRequestNotReplayed", "sqliteReopened", "draftPreserved", "cloudPermissionEnforced", "currentTurnReadEnforced"]) assert.equal(result[name], true, name);
  const report = { attemptId, startedAt, verifiedAt: new Date().toISOString(), scope: "Actual compiled Skill manager, read-only resolver, controlled MCP, confirmed script runner and SQLite under Electron RunAsNode / managed Windows Python. Synthetic adjacent packages plus repo-owned better-sqlite3 native copy. Invalid binary fixtures prove loader failure, not a real ABI mismatch diagnosis; not arbitrary dependencies, Mac, live APIs or creative acceptance.",
    ...result, buildHashes: before, closed, exit, temporary, productionMainStarted: false, installerChanged: false, liveApiVerified: false, livePlatformVerified: false };
  const serialized = JSON.stringify(report, null, 2); fs.writeFileSync(reportFile, serialized); fs.writeFileSync(path.join(directory, "report.json"), serialized);
  attempt("passed", { finishedAt: new Date().toISOString(), reportSha256: hash(reportFile) }); process.stdout.write(serialized + "\n");
} catch (error) {
  attempt("failed", { finishedAt: new Date().toISOString(), closed, stdout, stderr, error: String(error.stack ?? error) });
  process.stderr.write(`Retained synthetic diagnostic directory: ${temporary}\n`); throw error;
} finally { if (watchdog) clearTimeout(watchdog); }
// Preserve all attempts and new synthetic files, including failed executions.
