import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID, createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createRequire } from "node:module";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), require = createRequire(import.meta.url);
const evidence = path.join(root, "test-results", "official-transport-reset-" + randomUUID()); fs.mkdirSync(evidence);
const record = value => fs.writeFileSync(path.join(evidence, "attempt.json"), JSON.stringify(value, null, 2));
record({ status: "running" });
try {
  const env = { ELECTRON_RUN_AS_NODE: "1", PATH: "" };
  for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
  const invocation = promisify(execFile)(require("electron"), [path.join(root, "scripts/fixtures/official-transport-reset.cjs"), root],
    { cwd: root, env, windowsHide: true, timeout: 20_000, maxBuffer: 128 * 1024 });
  const closed = new Promise(resolve => invocation.child.once("close", (code, signal) => resolve({ code, signal })));
  const { stdout } = await invocation, exit = await closed; assert.deepEqual(exit, { code: 0, signal: null });
  const report = JSON.parse(stdout.trim()); assert.equal(report.ok, true);
  for (const [name, expected] of Object.entries(report.sourceHashes)) assert.equal(createHash("sha256").update(fs.readFileSync(path.join(root, name))).digest("hex"), expected);
  const result = { ...report, evidenceDirectory: evidence, exit,
    scope: "Compiled transport in actual Electron Node mode with real local HTTP JSON/SSE cancellation. Not installed APP, real OAuth, official context recovery, generation, model or Mac acceptance." };
  const bytes = JSON.stringify(result, null, 2);
  fs.writeFileSync(path.join(evidence, "report.json"), bytes, { flag: "wx" }); fs.writeFileSync(path.join(root, "test-results/official-transport-reset.json"), bytes);
  record({ status: "passed", verifiedAt: report.verifiedAt }); console.log(bytes);
} catch (error) { record({ status: "failed", error: String(error.stack ?? error), output: String(error.stderr ?? "").slice(-8192) }); throw error; }
