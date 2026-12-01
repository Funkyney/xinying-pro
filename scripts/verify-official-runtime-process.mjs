import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), require = createRequire(import.meta.url);
const attemptId = randomUUID(), temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-official-runtime-process-"));
const evidence = path.join(root, "test-results", `official-runtime-process-${attemptId}`); fs.mkdirSync(evidence);
const record = (status, extra = {}) => fs.writeFileSync(path.join(evidence, "attempt.json"), JSON.stringify({ attemptId, status, temporary, ...extra }, null, 2));
record("running");
try {
  const env = { ELECTRON_RUN_AS_NODE: "1", PATH: "" };
  for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
  const invocation = promisify(execFile)(require("electron"), [path.join(root, "scripts/fixtures/official-runtime-process.cjs"), root, temporary],
    { cwd: temporary, env, windowsHide: true, timeout: 30_000, maxBuffer: 256 * 1024 });
  const closed = new Promise(resolve => invocation.child.once("close", (code, signal) => resolve({ code, signal })));
  const { stdout } = await invocation, childExit = await closed;
  assert.deepEqual(childExit, { code: 0, signal: null });
  const report = JSON.parse(stdout.trim()); assert.equal(report.ok, true);
  for (const [file, expected] of Object.entries(report.sourceHashes)) {
    assert.equal(createHash("sha256").update(fs.readFileSync(path.join(root, file))).digest("hex"), expected, `Changed source: ${file}`);
  }
  const result = { attemptId, ...report, childExit, temporary,
    scope: "Actual compiled Pro-owned host, process runner and quit coordinator with real Electron Node child in official launcher/native topology; no official executable, credentials, platform, installed app, model or Mac execution" };
  const bytes = JSON.stringify(result, null, 2);
  fs.writeFileSync(path.join(evidence, "report.json"), bytes, { flag: "wx" });
  fs.writeFileSync(path.join(root, "test-results/official-runtime-process.json"), bytes);
  record("passed", { verifiedAt: result.verifiedAt }); console.log(bytes);
} catch (error) {
  record("failed", { error: String(error.stack ?? error), output: String(error.stderr ?? "").slice(-8192) }); throw error;
}
// Retain this attempt and its synthetic-only files. Never inspect live profiles.
