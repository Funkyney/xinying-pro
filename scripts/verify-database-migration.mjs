import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

// Actual compiled stores and SQLite under Electron's runtime, without loading
// production main, installed data, model engines, browsers or network services.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-db-migration-runtime-"));
const require = createRequire(import.meta.url), executable = require("electron");
const fixture = path.join(repo, "scripts/fixtures/database-migration.cjs");
const env = { PATH: "", ELECTRON_RUN_AS_NODE: "1", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
let closed = false;
try {
  const child = spawn(executable, [fixture, repo, temporary], { cwd: temporary, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  let output = "", errors = "";
  child.stdout.on("data", chunk => { output += chunk; }); child.stderr.on("data", chunk => { errors += chunk; });
  const code = await new Promise((resolve, reject) => { child.once("error", reject); child.once("close", (code, signal) => { closed = true; if (signal) reject(Error(`Fixture exited with ${signal}`)); else resolve(code); }); });
  assert.equal(code, 0, errors); const result = JSON.parse(output.trim());
  assert.ok(result.runtime.electron); assert.equal(result.jobs, 0); assert.equal(result.networkCalls, 0); assert.equal(result.processStarts, 0);
  const files = ["dist-electron/core/database.js", "dist-electron/core/database-migration.js", "dist-electron/main/ai/service.js",
    ...["store", "creative-context", "workspace", "workspace-files", "workspace-scripts", "attachment-archive", "audio-transcription", "generation-target"].map(name => `dist-electron/main/ai/${name}.js`),
    "scripts/fixtures/database-migration.cjs", "scripts/verify-database-migration.mjs"];
  const buildHashes = Object.fromEntries(files.map(name => [name, createHash("sha256").update(fs.readFileSync(path.join(repo, name))).digest("hex")]));
  const report = { generatedAt: new Date().toISOString(), scope: "actual compiled SQLite/core/AI stores under Electron RunAsNode; fresh synthetic data only; production main, model subprocesses and network blocked; not full app backup or install/update acceptance", ...result, buildHashes };
  fs.mkdirSync(path.join(repo, "test-results"), { recursive: true });
  fs.writeFileSync(path.join(repo, "test-results/database-migration.json"), JSON.stringify(report, null, 2));
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
} finally {
  if (closed) {
    assert.equal(path.dirname(temporary), fs.realpathSync(os.tmpdir())); assert.match(path.basename(temporary), /^xinying-db-migration-runtime-/);
    fs.rmSync(temporary, { recursive: true, force: true });
  } else process.stderr.write(`Fixture handle not confirmed closed; retained ${temporary}\n`);
}
