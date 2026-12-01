import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-official-contract-runtime-"));
const require = createRequire(import.meta.url), executable = require("electron");
const env = { PATH: "", ELECTRON_RUN_AS_NODE: "1", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
const reportFile = path.join(repo, "test-results/official-request-contract.json"), attemptFile = path.join(repo, "test-results/official-request-contract-attempt.json");
const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
fs.mkdirSync(path.dirname(reportFile), { recursive: true });
const startedAt = new Date().toISOString(), attemptId = randomUUID(), directory = path.join(repo, `test-results/official-request-contract-${attemptId}`); let closed = false, output = "", errors = "";
fs.mkdirSync(directory);
const attempt = (status, extra = {}) => { const record = JSON.stringify({ attemptId, status, startedAt, temporary, ...extra }, null, 2); fs.writeFileSync(attemptFile, record); fs.writeFileSync(path.join(directory, "attempt.json"), record); };
const files = ["dist-electron/main/official-mcp/create-receipt.js", "src/main/official-mcp/create-receipt.ts", "tests/official-create-receipt.test.ts",
  "src/shared/generation-options.ts", "dist-electron/shared/generation-options.js",
  "src/main/official-mcp/prompt-contract.ts", "dist-electron/main/official-mcp/prompt-contract.js", "tests/official-prompt-contract.test.ts",
  "src/main/official-mcp/material-contract.ts", "dist-electron/main/official-mcp/material-contract.js", "tests/official-material-contract.test.ts",
  "dist-electron/main/official-mcp/request-contract.js", "dist-electron/main/official-mcp/service.js", "dist-electron/main/official-mcp/plan.js", "dist-electron/main/official-mcp/image-plan.js", "dist-electron/main/official-mcp/boolean-options.js",
  "src/main/official-mcp/request-contract.ts", "src/main/official-mcp/service.ts", "src/main/official-mcp/plan.ts", "src/main/official-mcp/image-plan.ts", "src/main/official-mcp/boolean-options.ts",
  "tests/official-mcp-boolean-options.test.ts", "tests/official-mcp-plan.test.ts", "tests/official-mcp-service.test.ts", "tests/official-mcp-image.test.ts", "tests/official-mcp-request-contract.test.ts", "tests/official-property-projection.test.ts", "tests/official-scalar-union.test.ts", "tests/official-exact-union.test.ts",
  "dist-electron/main/official-mcp/model-inspection.js", "src/main/official-mcp/model-inspection.ts", "tests/official-model-inspection.test.ts",
  "scripts/fixtures/official-request-contract.cjs", "scripts/verify-official-request-contract.mjs",
  "dist-electron/core/service.js", "dist-electron/core/database.js", "dist-electron/main/job-worker.js", "scripts/fixtures/official-request-contract.cjs", "scripts/verify-official-request-contract.mjs", "package.json", "package-lock.json"];
const bindings = () => Object.fromEntries(files.map(name => [name, hash(path.join(repo, name))])), before = bindings();
attempt("running");
try {
  const child = spawn(executable, [path.join(repo, "scripts/fixtures/official-request-contract.cjs"), repo, temporary], { cwd: temporary, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  const completion = new Promise((resolve, reject) => {
    child.once("error", reject); child.once("close", (code, signal) => { closed = true; if (signal) reject(Error(`Fixture exited with ${signal}`)); else resolve(code); });
  });
  child.stdout.on("data", chunk => { output = (output + chunk).slice(-16 * 1024); }); child.stderr.on("data", chunk => { errors = (errors + chunk).slice(-16 * 1024); });
  assert.equal(await completion, 0, errors);
  assert.equal(closed, true); assert.deepEqual(bindings(), before);
  const result = JSON.parse(output.trim());
  assert.ok(result.runtime.electron); assert.equal(result.networkCalls, 0); assert.equal(result.processStarts, 0); assert.equal(result.livePlatformDispatches, 0);
  assert.equal(result.knownFailuresWithoutPaidCheckpoint, 39); assert.equal(result.preUploadRejections, 31); assert.equal(result.ambiguousToolContractsRejectedBeforeUpload, 4);
  assert.equal(result.promptModelPreUploadRejections, 6); assert.equal(result.unicodePromptBodiesPreserved, 2);
  assert.equal(result.materialModelPreUploadRejections, 8);
  assert.equal(result.fixtureDispatches, 12); assert.equal(result.confirmedFixtures, 11);
  assert.equal(result.referencedPropertySubmissions, 4); assert.equal(result.referencedContractDriftRejections, 3);
  assert.equal(result.scalarUnionPropertySubmissions, 4); assert.equal(result.invalidScalarUnionRejectedBeforeUpload, true);
  assert.equal(result.exactMixedUnionSubmissions, 4); assert.equal(result.invalidMixedUnionRejectedBeforeUpload, true);
  assert.equal(result.ambiguousUnionIdentitiesRejectedBeforeUpload, true); assert.equal(result.mixedUnionDriftRejectedAfterUpload, true);
  assert.equal(result.earlyRoutesBeforeMetadata, 10); assert.equal(result.earlyRoutePendingAndLockedGuardsPreserved, true);
  assert.equal(result.earlyRouteSnapshotsPreservedAfterReopen, true);
  assert.equal(result.createFirstRejectedBeforeModel, 5); assert.equal(result.createFirstModelChecksStillRequired, 3);
  assert.equal(result.createFirstCachedDocumentsReused, true); assert.equal(result.createFirstSnapshotsPreservedAfterReopen, true);
  assert.equal(result.disabledToggleContractRejections, 6);
  for (const name of ["changedDefaultRejectedAfterUpload", "explicitFalseDraftPersistedAfterReopen", "originalsUnchanged",
    "composedRootRequestPreservesNetworkAuditOrder", "rootReferenceWithoutUploadAccepted", "ambiguousComposedDefaultsRejectedBeforeUpload"]) assert.equal(result[name], true);
  const report = { attemptId, startedAt, generatedAt: new Date().toISOString(), verification: "compiled production official service/shared worker/SQLite under Electron RunAsNode; isolated synthetic contracts and upload receipts, not real OAuth/model/platform generation, UI, installation or updates", ...result, buildHashes: before, closed, exitCode: 0, temporary, liveApiVerified: false, livePlatformVerified: false };
  fs.writeFileSync(reportFile, JSON.stringify(report, null, 2));
  fs.writeFileSync(path.join(directory, "report.json"), JSON.stringify(report, null, 2));
  attempt("passed", { finishedAt: new Date().toISOString(), reportSha256: hash(reportFile) });
  // Preserve every isolated database, source fixture and failed attempt.
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
} catch (error) {
  attempt("failed", { finishedAt: new Date().toISOString(), closed, stdout: output, stderr: errors, error: String(error) });
  process.stderr.write(`Retained synthetic diagnostic directory: ${temporary}\n`); throw error;
}
