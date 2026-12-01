import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url), executable = require("electron");
fs.mkdirSync(path.join(repo, "test-results"), { recursive: true });
const directory = fs.mkdtempSync(path.join(repo, "test-results", "app-window-visibility-")), runId = randomUUID();
const files = ["src/main/app-window-visibility.ts", "src/main/main.ts", "dist-electron/main/app-window-visibility.js", "dist-electron/main/main.js", "tests/app-window-visibility.test.ts", "scripts/fixtures/app-window-visibility.cjs", "scripts/verify-app-window-visibility.mjs"];
const hashes = () => Object.fromEntries(files.map(file => [file, createHash("sha256").update(fs.readFileSync(path.join(repo, file))).digest("hex")]));
const inputs = hashes();
const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
const children = [], events = [], waiters = [];
function start(role, requestedCase = "") {
  const child = spawn(executable, [path.join(repo, "scripts/fixtures/app-window-visibility.cjs"), repo, directory, runId, role, requestedCase], { cwd: directory, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "", stderr = "", lineBuffer = "";
  child.stdout.on("data", chunk => {
    stdout += chunk; assert.ok(stdout.length < 64_000, "Unexpected fixture output volume");
    lineBuffer += chunk;
    while (lineBuffer.includes("\n")) {
      const newline = lineBuffer.indexOf("\n"), line = lineBuffer.slice(0, newline); lineBuffer = lineBuffer.slice(newline + 1);
      if (!line.startsWith("{")) continue;
      const event = JSON.parse(line); if (role !== "primary") continue;
      const waiter = waiters.shift(); if (waiter) waiter(event); else events.push(event);
    }
  });
  child.stderr.on("data", chunk => { stderr = (stderr + chunk).slice(-32_000); });
  const terminal = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code, signal) => resolve({ role, requestedCase, code, signal, stdout, stderr }));
  });
  const handle = { child, terminal }; children.push(handle); return handle;
}
async function nextEvent(primary) {
  if (events.length) return events.shift();
  let timeout;
  try {
    return await Promise.race([
      new Promise(resolve => waiters.push(resolve)),
      primary.terminal.then(result => { throw Error(`Primary exited before ready: ${JSON.stringify(result)}`); }),
      new Promise((_resolve, reject) => { timeout = setTimeout(() => reject(Error("Native fixture ready timeout; do not restart live handle")), 35_000); }),
    ]);
  } finally { clearTimeout(timeout); }
}
const primary = start("primary"), secondaryExits = [];
try {
  for (const expected of ["hidden", "visible", "minimized"]) {
    assert.deepEqual(await nextEvent(primary), { event: "ready", case: expected });
    const secondary = await start("secondary", expected).terminal;
    assert.equal(secondary.code, 0, secondary.stderr); assert.equal(secondary.signal, null);
    assert.match(secondary.stdout, /secondary-rejected/); secondaryExits.push({ case: expected, exitCode: secondary.code });
  }
  const terminal = await primary.terminal; assert.equal(terminal.code, 0, terminal.stderr); assert.equal(terminal.signal, null);
  assert.deepEqual(hashes(), inputs, "Test inputs changed while native fixture ran");
  const native = JSON.parse(fs.readFileSync(path.join(directory, "native-report.json"), "utf8"));
  assert.equal(native.observations.length, 3); assert.equal(native.networkCalls, 0);
  const report = { ...native, primaryExitCode: terminal.code, secondaryExits, sourceAndCompiledInputHashes: inputs, productionMainStarted: false, productionProfileRead: false, modelCalls: 0, officialCalls: 0, installedAppVerified: false };
  fs.writeFileSync(path.join(directory, "report.json"), JSON.stringify(report, null, 2), { flag: "wx" });
  process.stdout.write(`${JSON.stringify({ status: "native-fixture-verified", report: path.join(directory, "report.json"), cases: native.observations.map(item => item.case), allChildrenExitedZero: true })}\n`);
} catch (error) {
  process.stderr.write(`Retained isolated fixture evidence: ${directory}\n`); throw error;
} finally {
  // Never kill/restart any process. The owned empty fixture has its own finite
  // watchdog; retain evidence if a child has not reached an observed terminal.
  for (const handle of children) if (handle.child.exitCode === null && handle.child.signalCode === null) process.stderr.write(`Fixture child still live: ${handle.child.pid}\n`);
}
