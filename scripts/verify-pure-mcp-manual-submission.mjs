import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";
import { createAppPaths } from "../dist-electron/core/paths.js";
import { XinyingDatabase } from "../dist-electron/core/database.js";
import { XinyingService } from "../dist-electron/core/service.js";

// Actual renderer/preload/trusted IPC/core/SQLite, with an injected post-commit
// lost response. Two real owned Electron processes. No OAuth, real network,
// Runtime, worker submission, installed or interactive preview profile access.
assert.equal(process.env.XINYING_SMOKE_EXECUTABLE, undefined);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-manual-submission-ui-"));
const paths = createAppPaths(temporary), database = new XinyingDatabase(paths.databasePath), core = new XinyingService(database, paths);
const project = core.createProject({ name: "手动提交恢复验收", mode: "text-to-video", prompt: "固定机位拍摄海浪。", networkEnabled: false,
  platformProjectId: "fixture-catalog", platformWorkspaceId: "fixture-team", platformUrl: "https://blueaivideo.com/agentlab?projectId=fixture-project&sessionId=fixture-session" });
database.close();
const storageKey = `xinying:manual-submission:v1:${project.id}`;
const processes = [], shutdowns = [], errors = [], calls = [];
let app, terminal, page;
async function start(failOnce) {
  const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
  for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
  app = await electron.launch({ args: [path.join(repo, "scripts/fixtures/official-mcp-ui.cjs"), repo, temporary], cwd: temporary, env });
  processes.push(app.process().pid);
  terminal = new Promise(resolve => app.process().once("close", (code, signal) => resolve({ code, signal })));
  await app.firstWindow();
  await app.evaluate(async (_electron, failOnce) => {
    const host = globalThis.officialFixtureHost;
    host.load("main/job-worker").JobWorker.prototype.start = function () {}; // Queue recovery only; never try CREATE.
    const { XinyingService } = host.load("core/service"), original = XinyingService.prototype.submitManualGeneration;
    globalThis.manualFixture = { failOnce, calls: [], dialogs: 0 };
    _electron.dialog.showMessageBox = async () => {
      globalThis.manualFixture.dialogs++;
      throw Error("Direct generation must not open a confirmation dialog");
    };
    XinyingService.prototype.submitManualGeneration = function (projectId, count, request) {
      const state = globalThis.manualFixture;
      state.calls.push({ projectId, count, request });
      const batch = original.call(this, projectId, count, request);
      if (state.failOnce) { state.failOnce = false; throw Error("SYNTHETIC_RESPONSE_LOST_AFTER_QUEUE_COMMIT"); }
      return batch;
    };
    await host.initialize();
  }, failOnce);
  for (const candidate of app.windows()) if (await candidate.evaluate(() => Boolean(window.xinying)).catch(() => false)) page = candidate;
  assert.ok(page); page.setDefaultTimeout(10_000); page.on("pageerror", reason => errors.push(reason.message));
  await page.getByRole("button", { name: "生成工作台", exact: true }).click();
  await page.getByRole("button", { name: "提交生成", exact: true }).waitFor();
}
async function stop() {
  assert.equal(await app.evaluate(() => globalThis.manualFixture.dialogs), 0);
  calls.push(await app.evaluate(() => globalThis.manualFixture.calls));
  shutdowns.push(await app.evaluate(() => globalThis.officialFixtureHost.shutdown()));
  await app.close(); await terminal; app = undefined; page = undefined;
}
try {
  await start(true);
  await page.getByRole("spinbutton", { name: "生成条数", exact: true }).fill("2");
  await page.getByRole("button", { name: "提交生成", exact: true }).evaluate(button => { button.click(); button.click(); });
  await page.locator(".error-banner").filter({ hasText: "SYNTHETIC_RESPONSE_LOST_AFTER_QUEUE_COMMIT" }).waitFor();
  const intent = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), storageKey);
  assert.ok(intent.request.requestId); assert.equal(intent.count, 2);
  const originalJobs = await page.evaluate(() => window.xinying.jobs.list()); assert.equal(originalJobs.length, 2);
  assert.equal((await app.evaluate(() => globalThis.manualFixture.calls)).length, 1);
  await stop(); // Real app process exit, not merely re-render/unmount.
  await start(false); assert.notEqual(processes[0], processes[1]);
  await page.locator(".manual-submission-recovery").filter({ hasText: "上一批已入队，未重复提交" }).waitFor();
  assert.equal((await app.evaluate(() => globalThis.manualFixture.calls)).length, 0, "Restart must perform read-only recovery, not replay");
  assert.deepEqual(await page.evaluate(() => window.xinying.jobs.list()), originalJobs);
  assert.deepEqual(await page.evaluate(key => JSON.parse(localStorage.getItem(key)), storageKey), intent);
  const replay = await page.evaluate(({ id, intent }) => window.xinying.jobs.submit(id, intent.count, intent.request), { id: project.id, intent });
  assert.equal(replay.deduplicated, true); assert.deepEqual(replay.jobs.map(job => job.id).sort(), originalJobs.map(job => job.id).sort());
  assert.equal((await page.evaluate(() => window.xinying.jobs.list())).length, 2);
  const screenshot = path.join(repo, "test-results/pure-mcp-manual-submission-ui.png");
  await page.locator(".manual-submission-recovery").scrollIntoViewIfNeeded();
  await page.locator(".manual-submission-recovery").screenshot({ path: screenshot, animations: "disabled" });
  await page.getByRole("button", { name: "确认并清除恢复提示", exact: true }).click();
  assert.equal(await page.evaluate(key => localStorage.getItem(key), storageKey), null);
  const approval = await page.evaluate(id => window.xinying.jobs.preview(id), project.id);
  const abandoned = { version: 1, projectId: project.id, count: 2, request: { requestId: crypto.randomUUID(), snapshotDigest: approval.snapshotDigest } };
  await page.evaluate(({ key, intent }) => localStorage.setItem(key, JSON.stringify(intent)), { key: storageKey, intent: abandoned });
  await page.reload(); await page.getByRole("button", { name: "生成工作台", exact: true }).click();
  await page.getByRole("button", { name: "取消此次未入队请求", exact: true }).click();
  assert.equal(await page.evaluate(key => localStorage.getItem(key), storageKey), null);
  const rejection = await page.evaluate(async ({ id, intent }) => {
    try { await window.xinying.jobs.submit(id, intent.count, intent.request); return null; } catch (error) { return error.message; }
  }, { id: project.id, intent: abandoned });
  assert.match(rejection, /请求已取消/);
  assert.equal((await page.evaluate(() => window.xinying.jobs.list())).length, 2);
  await stop(); assert.deepEqual(errors, []);
  // The IPC handler resolves both the queued replay and abandoned request
  // before media preparation/core submission. Neither may enqueue again.
  assert.deepEqual(calls.map(items => items.length), [1, 0]);
  for (const state of shutdowns) assert.deepEqual([state.network, state.subprocesses, state.externalBrowsers], [0, 0, 0]);
  const reopened = new XinyingDatabase(paths.databasePath);
  try {
    const persisted = new XinyingService(reopened, paths);
    assert.equal(persisted.manualSubmissionState(project.id, 2, intent.request).state, "queued");
    assert.equal(persisted.manualSubmissionState(project.id, 2, abandoned.request).state, "abandoned");
    assert.equal(persisted.listJobs().length, 2);
  } finally { reopened.close(); }
  const report = { ok: true, temporary, screenshot, actualRendererPreloadIpcCoreAndSqlite: true, distinctOwnedElectronProcesses: processes,
    directSubmissionWithoutDialog: true, doubleClickOneQueuedBatch: true, injectedPostCommitResponseLoss: true, actualAppRestartReadOnlyRecovery: true,
    sameKeyReplaySameTwoJobs: true, atomicAbandonmentBlocksLateSubmit: true, durableReceiptsReopened: true,
    realNetwork: 0, paidCreates: 0, runtimeOrEngineProcesses: 0, productionMainStarted: false, userProfilesRead: false };
  fs.writeFileSync(path.join(repo, "test-results/pure-mcp-manual-submission-ui.json"), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report));
} finally {
  if (app) { await app.evaluate(() => globalThis.officialFixtureHost.shutdown?.()).catch(() => {}); await app.close().catch(() => {}); await terminal; }
}
