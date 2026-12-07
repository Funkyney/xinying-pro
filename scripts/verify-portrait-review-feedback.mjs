import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";
import { createAppPaths } from "../dist-electron/core/paths.js";
import { XinyingDatabase } from "../dist-electron/core/database.js";
import { XinyingService } from "../dist-electron/core/service.js";

// Actual renderer/preload/IPC/SQLite. Isolated temporary fixture only. No real
// OAuth, remote API, registration, production main or installed profile.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-portrait-feedback-"));
const paths = createAppPaths(temporary), db = new XinyingDatabase(paths.databasePath), core = new XinyingService(db, paths);
const project = core.createProject({ name: "隔离人像状态验证", platformProjectId: "fixture-catalog", platformWorkspaceId: "fixture-team",
  platformUrl: "https://blueaivideo.com/avpAgent?projectId=fixture-project&sessionId=fixture-session" });
const source = path.join(temporary, "synthetic.png");
fs.writeFileSync(source, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"));
const portrait = core.addPortraits([source], true)[0], queued = core.submitPortraitReview(portrait.id, project.id);
const attempt = { state: "sending", materialId: 101 };
core.recordJobExecutionState(queued.id, { executionEngine: "official-mcp", officialPortraitAttempt: attempt },
  { status: "needs-human", automationStage: "attention", platformTaskId: `official-portrait-pending:${queued.id}`,
    errorCode: "OFFICIAL_MCP_REJECTED", errorMessage: "官方注册被拒绝，具体原因待核实" });
const original = core.getJob(queued.id); db.close();
const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
let app;
try {
  app = await electron.launch({ args: [path.join(repo, "scripts/fixtures/official-mcp-ui.cjs"), repo, temporary], cwd: temporary, env });
  await app.firstWindow();
  await app.evaluate(() => globalThis.officialFixtureHost.initialize());
  const page = await (async () => { for (const page of app.windows()) if (await page.evaluate(() => Boolean(window.xinying)).catch(() => false)) return page; })();
  assert.ok(page); page.setDefaultTimeout(10_000);
  const errors = []; page.on("pageerror", error => errors.push(error.message));
  const nav = page.getByRole("button", { name: "虚拟人像", exact: true });
  if (!await nav.isVisible()) await page.getByRole("button", { name: "更多", exact: true }).click();
  await nav.click();
  const card = page.locator(".portrait-card").filter({ hasText: "synthetic" });
  await card.getByText("提交待核实", { exact: true }).waitFor();
  assert.equal(await card.getByText("queued", { exact: true }).count(), 0);
  await card.getByRole("button", { name: "查看处理详情", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "人像授权处理详情" });
  await dialog.getByText("尚未取得正式审核编号", { exact: true }).waitFor();
  assert.ok((await dialog.innerText()).includes("不会重复注册"));
  assert.equal(await card.getByRole("button", { name: "自动上传并授权", exact: true }).count(), 0);
  assert.deepEqual(await page.evaluate(id => window.xinying.jobs.status(id), queued.id), original);
  const screenshot = path.join(repo, "test-results/portrait-review-feedback-ui.png"); await page.screenshot({ path: screenshot });
  await dialog.getByRole("button", { name: "关闭", exact: true }).click();
  assert.deepEqual(errors, []);
  const shutdown = await app.evaluate(() => globalThis.officialFixtureHost.shutdown());
  assert.deepEqual([shutdown.network, shutdown.subprocesses, shutdown.externalBrowsers], [0, 0, 0]);
  await app.close(); app = undefined;
  const report = { ok: true, rendererPreloadIpcSqlite: true, originalStaleCardProjected: true, detailsReadOnly: true,
    registrationIntentUnchanged: true, noAutomaticRetry: true, realNetwork: 0, screenshot, fixtureDirectory: temporary };
  fs.writeFileSync(path.join(repo, "test-results/portrait-review-feedback-ui.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
} finally { if (app) await app.close(); }
