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
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-create-receipt-runtime-"));
const archive = createAttemptArchive(repo, "official-create-receipt", { attemptId: randomUUID(), startedAt: new Date().toISOString(), temporary });
archive.attempt({ status: "running" });
const inputs = ["src/main/official-mcp/create-receipt.ts", "src/main/official-mcp/service.ts", "src/main/official-mcp/plan.ts", "src/main/official-mcp/image-plan.ts",
  "src/shared/generation-receipt-target.ts", "dist-electron/shared/generation-receipt-target.js",
  "src/main/official-mcp/request-contract.ts", "src/main/official-mcp/reconciliation.ts", "src/main/job-worker.ts", "src/core/service.ts", "src/core/database.ts",
  "dist-electron/main/official-mcp/create-receipt.js", "dist-electron/main/official-mcp/service.js", "dist-electron/main/official-mcp/plan.js", "dist-electron/main/official-mcp/image-plan.js",
  "dist-electron/main/official-mcp/request-contract.js", "dist-electron/main/official-mcp/reconciliation.js", "dist-electron/main/job-worker.js", "dist-electron/core/service.js", "dist-electron/core/database.js",
  "tests/official-create-receipt.test.ts", "tests/official-create-receipt-check.test.ts", "tests/ai-generation-submission.test.ts", "scripts/fixtures/official-create-receipt.cjs",
  "scripts/verify-official-create-receipt.mjs", "scripts/lib/verifier-evidence.mjs", "package.json", "package-lock.json"];
const before = fileHashes(repo, inputs), env = { PATH: "", ELECTRON_RUN_AS_NODE: "1", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
let output = "", errors = "", timedOut = false;
try {
  const child = spawn(require("electron"), [path.join(repo, "scripts/fixtures/official-create-receipt.cjs"), repo, temporary], { cwd: temporary, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  const timeout = setTimeout(() => { timedOut = true; child.kill(); }, 55_000);
  let exit;
  try {
    child.stdout.on("data", chunk => { output = (output + chunk).slice(-32_768); }); child.stderr.on("data", chunk => { errors = (errors + chunk).slice(-32_768); });
    exit = await new Promise((resolve, reject) => { child.once("error", reject); child.once("close", (code, signal) => resolve({ code, signal })); });
  } finally { clearTimeout(timeout); }
  fs.writeFileSync(path.join(archive.directory, "stdout.log"), output); fs.writeFileSync(path.join(archive.directory, "stderr.log"), errors);
  let result = null; try { result = JSON.parse(output.trim()); } catch { /* Keep the failed fixture and its database. */ }
  const after = fileHashes(repo, inputs), inputsUnchanged = JSON.stringify(before) === JSON.stringify(after);
  const report = { verifiedAt: new Date().toISOString(), exit, timedOut, result, inputsUnchanged, hashes: before,
    scope: "Compiled production service/shared worker/real SQLite under isolated Electron RunAsNode; synthetic response contracts and account only. Not live official acceptance, UI, packaged installation, or full goal completion." };
  const reportSha256 = archive.report(report);
  assertFileHashes(repo, before); assert.equal(timedOut, false); assert.equal(exit.code, 0, errors); assert.equal(result?.ok, true);
  assert.equal(result.results.length, 20); assert.ok(result.runtime.electron);
  for (const shape of ["id", "avp_event_id", "both"]) {
    const cases = result.results.filter(row => row.eventShape === shape);
    assert.equal(cases.length, 6); assert.equal(cases.filter(row => row.status === "running").length, 5);
    assert.ok(cases.every(row => row.identifiersPersisted && row.reopenWithoutReplay && row.durableIntentBeforeCreate));
  }
  for (const shape of ["conflicting", "malformed"]) {
    const cases = result.results.filter(row => row.eventShape === shape);
    assert.equal(cases.length, 1); assert.equal(cases[0].status, "needs-human");
    assert.equal(cases[0].reads, 0); assert.equal(cases[0].rejectedAmbiguousIdentifiers, true);
  }
  for (const name of ["networkCalls", "processStarts", "webCalls", "advisorCalls", "liveModelCalls", "livePlatformDispatches"]) assert.equal(result[name], 0);
  archive.attempt({ status: "passed", finishedAt: new Date().toISOString(), reportSha256 });
  process.stdout.write(`${JSON.stringify({ report: path.join(archive.directory, "report.json"), reportSha256, exit, timedOut, result, inputsUnchanged }, null, 2)}\n`);
} catch (error) {
  fs.writeFileSync(path.join(archive.directory, "stdout.log"), output); fs.writeFileSync(path.join(archive.directory, "stderr.log"), errors);
  archive.attempt({ status: "failed", finishedAt: new Date().toISOString(), timedOut, error: String(error) });
  process.stderr.write(`Retained receipt fixture: ${temporary}\n`); throw error;
}
