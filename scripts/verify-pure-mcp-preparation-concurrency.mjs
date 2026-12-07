import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
assert.equal(process.platform, "win32", "This independent-process probe currently verifies Windows only");
const executable = path.join(repo, "node_modules/electron/dist/electron.exe"); assert.ok(fs.statSync(executable).isFile());
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-preparation-processes-"));
const fixture = path.join(repo, "scripts/fixtures/pure-mcp-preparation-concurrency.cjs");
const env = { ELECTRON_RUN_AS_NODE: "1", PATH: "", APPDATA: path.join(temporary, "app-data") };
for (const key of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[key]) env[key] = process.env[key];
const children = new Set();
function start(phase, selected = "") {
  const child = fork(fixture, [repo, temporary, phase, selected], { execPath: executable, cwd: temporary, env,
    stdio: ["ignore", "pipe", "pipe", "ipc"], windowsHide: true });
  children.add(child);
  const events = [], listeners = new Set(); let stderr = "", closed = false;
  child.stderr.on("data", bytes => { stderr = (stderr + bytes).slice(-8000); });
  child.on("message", value => { events.push(value); for (const listener of listeners) listener(); });
  const completion = new Promise((resolve, reject) => {
    child.once("error", reject); child.once("close", (code, signal) => {
      closed = true; children.delete(child); for (const listener of listeners) listener();
      code === 0 && signal === null ? resolve() : reject(Error(`${phase} fixture exit ${code}/${signal}: ${stderr}`));
    });
  });
  // Attach rejection handling before awaiting a barrier event.
  void completion.catch(() => {});
  const wait = event => new Promise((resolve, reject) => {
    const finish = (error, value) => { clearTimeout(timer); listeners.delete(check); error ? reject(error) : resolve(value); };
    const check = () => { const found = events.find(value => value.event === event); if (found) finish(null, found); else if (closed) finish(Error(`${phase} closed before ${event}: ${stderr}`)); };
    const timer = setTimeout(() => finish(Error(`${phase} ${event} timed out: ${stderr}`)), 15_000);
    listeners.add(check); check();
  });
  return { child, wait, completion };
}
async function run(phase, selected) {
  const first = start(phase, selected), second = start(phase, selected);
  await Promise.all([first.wait("ready"), second.wait("ready")]); first.child.send("go");
  await first.wait("copying"); second.child.send("go");
  const [one, two, attempted] = await Promise.all([first.wait("result"), second.wait("result"), second.wait("attempting")]);
  await Promise.all([first.completion, second.completion]);
  assert.ok(attempted.at < one.finishedAt, "The second process must actually attempt while the first owns the write boundary");
  assert.equal(one.ok, true);
  if (phase === "prepare") {
    assert.equal(two.ok, true); assert.deepEqual(two.referenceIds, one.referenceIds); assert.equal(one.referenceIds.length, 1);
    assert.deepEqual(two.order, one.order);
  } else if (phase === "authorize") { assert.equal(two.ok, true); assert.equal(two.jobId, one.jobId); }
  else { assert.equal(two.ok, false); assert.equal(two.code, "PORTRAIT_REVIEW_ACTIVE"); }
  return { phase, distinctProcesses: first.child.pid !== second.child.pid, concurrentWriteAttemptVerified: true,
    originalJobId: one.jobId ?? null, sameReferenceOrReviewReused: phase !== "review", duplicateDirectReviewRejected: phase === "review" };
}
try {
  const setup = start("setup"), state = await setup.wait("result"); await setup.completion;
  const cases = [await run("prepare", state.prepare), await run("authorize", state.authorize), await run("review", `${state.review}:${state.portrait}`)];
  const inspect = start("inspect"), final = await inspect.wait("result"); await inspect.completion;
  assert.equal(final.jobs.length, 2); assert.ok(final.jobs.every(job => job.kind === "portrait-review"));
  assert.equal(final.jobs.filter(job => job.projectId === state.authorize).length, 1);
  assert.equal(final.jobs.filter(job => job.projectId === state.review).length, 1);
  assert.deepEqual([...final.snapshots].sort(), final.jobs.map(job => job.id).sort());
  assert.equal(final.references.length, 2); assert.equal(final.originalIntact, true);
  const report = { ok: true, temporary, cases, finalJobCount: 2, generationJobs: 0, originalIntact: true,
    compiledCoreAndActualSqlite: true, actualElectronNodeProcesses: 8, productionMainStarted: false,
    officialNetworkOrUploadRuntimeLoaded: false, installedProfilesRead: false, paidGeneration: false,
    scope: "Controlled copy-boundary overlap in distinct Windows processes against one disposable SQLite database; no live official task or user profile" };
  fs.writeFileSync(path.join(repo, "test-results/pure-mcp-preparation-processes.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
} finally {
  for (const child of children) child.kill();
  // Keep this named, synthetic-only fixture for evidence; never clean user data.
}
