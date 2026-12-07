import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { assertFileHashes, createAttemptArchive, fileHashes } from "./lib/verifier-evidence.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), require = createRequire(import.meta.url);
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-upload-content-runtime-"));
// A fresh, empty sibling fixture only: never use an installed app's profile.
// On MSIX Windows this logical path exercises the real AppData -> LocalCache
// mapping that an ordinary canonical temporary directory would miss.
const mappedDirectory = process.platform === "win32" && process.env.APPDATA
  ? fs.mkdtempSync(path.join(process.env.APPDATA, "xinying-portrait-directory-check-")) : undefined;
const archive = createAttemptArchive(repo, "official-upload-content", { attemptId: randomUUID(), startedAt: new Date().toISOString(), temporary, mappedDirectory });
archive.attempt({ status: "running" });
const inputs = ["src/main/official-mcp/service.ts", "src/main/official-mcp/plan.ts", "src/main/official-mcp/request-contract.ts", "src/main/official-mcp/create-receipt.ts",
  "src/main/official-mcp/upload-snapshot.ts", "src/main/official-mcp/portrait-image-upload.ts",
  "dist-electron/main/official-mcp/upload-snapshot.js", "dist-electron/main/official-mcp/portrait-image-upload.js",
  "src/shared/generation-receipt-target.ts", "dist-electron/shared/generation-receipt-target.js",
  "src/main/job-worker.ts", "src/core/service.ts", "src/core/database.ts", "src/core/paths.ts", "tests/official-mcp-service.test.ts",
  "dist-electron/main/official-mcp/service.js", "dist-electron/main/official-mcp/plan.js", "dist-electron/main/official-mcp/request-contract.js", "dist-electron/main/official-mcp/create-receipt.js",
  "dist-electron/main/job-worker.js", "dist-electron/core/service.js", "dist-electron/core/database.js", "dist-electron/core/paths.js",
  "scripts/fixtures/official-upload-content.cjs", "scripts/verify-official-upload-content.mjs", "scripts/lib/verifier-evidence.mjs", "package.json", "package-lock.json"];
const before = fileHashes(repo, inputs), env = { PATH: "", ELECTRON_RUN_AS_NODE: "1", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
let output = "", errors = "", timedOut = false;
try {
  const child = spawn(require("electron"), [path.join(repo, "scripts/fixtures/official-upload-content.cjs"), repo, temporary, ...(mappedDirectory ? [mappedDirectory] : [])], { cwd: temporary, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  const timeout = setTimeout(() => { timedOut = true; child.kill(); }, 55_000);
  let exit;
  try {
    child.stdout.on("data", chunk => { output = (output + chunk).slice(-32_768); }); child.stderr.on("data", chunk => { errors = (errors + chunk).slice(-32_768); });
    exit = await new Promise((resolve, reject) => { child.once("error", reject); child.once("close", (code, signal) => resolve({ code, signal })); });
  } finally { clearTimeout(timeout); }
  fs.writeFileSync(path.join(archive.directory, "stdout.log"), output); fs.writeFileSync(path.join(archive.directory, "stderr.log"), errors);
  let result = null; try { result = JSON.parse(output.trim()); } catch { /* Preserve every failed attempt and database. */ }
  const after = fileHashes(repo, inputs), inputsUnchanged = JSON.stringify(before) === JSON.stringify(after);
  const report = { verifiedAt: new Date().toISOString(), exit, timedOut, result, inputsUnchanged, hashes: before,
    scope: "Compiled production official service/shared worker/real synthetic filesystem/SQLite, reopened after each case. Runtime, OAuth, API contracts and receipts are synthetic. Not native Runtime Core, installed EXE, live official upload, paid generation or final acceptance." };
  const reportSha256 = archive.report(report);
  assertFileHashes(repo, before); assert.equal(timedOut, false); assert.equal(exit.code, 0, errors); assert.equal(result?.ok, true);
  assert.equal(result.results.length, mappedDirectory ? 8 : 7); assert.ok(result.runtime.electron);
  if (mappedDirectory) assert.equal(result.results.find(value => value.variant === "portrait-directory-mapping")?.originalUnchanged, true);
  for (const name of ["networkCalls", "processStarts", "webCalls", "advisorCalls", "liveModelCalls", "livePlatformDispatches"]) assert.equal(result[name], 0);
  archive.attempt({ status: "passed", finishedAt: new Date().toISOString(), reportSha256 });
  process.stdout.write(`${JSON.stringify({ report: path.join(archive.directory, "report.json"), reportSha256, exit, timedOut, result, inputsUnchanged }, null, 2)}\n`);
} catch (error) {
  fs.writeFileSync(path.join(archive.directory, "stdout.log"), output); fs.writeFileSync(path.join(archive.directory, "stderr.log"), errors);
  archive.attempt({ status: "failed", finishedAt: new Date().toISOString(), timedOut, error: String(error) });
  process.stderr.write(`Retained upload-content fixture: ${temporary}\n`); throw error;
}
