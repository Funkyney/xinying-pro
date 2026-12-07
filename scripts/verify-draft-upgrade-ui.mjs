import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";
import { fileHashes, assertFileHashes } from "./lib/verifier-evidence.mjs";
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-draft-upgrade-ui-")), evidence = path.join(repo, "test-results", `draft-upgrade-ui-${Date.now()}`); fs.mkdirSync(evidence);
const hashes = fileHashes(repo, ["dist/index.html", "dist-electron/main/preload.js", "dist-electron/main/ipc-handlers.js", "dist-electron/main/official-mcp/service.js", "dist-electron/main/official-mcp/draft-upgrade.js", "dist-electron/core/service.js", "dist-electron/core/database.js", "dist-electron/shared/job-presentation.js", "scripts/fixtures/draft-upgrade-ui.cjs", ...fs.readdirSync(path.join(repo, "dist/assets")).filter(x => /\.(css|js)$/.test(x)).map(x => `dist/assets/${x}`)]);
const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" }; for (const key of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[key]) env[key] = process.env[key];
let app, stderr = "", report = { status: "running", temporary, evidence, hashes }; const save = () => fs.writeFileSync(path.join(evidence, "report.json"), JSON.stringify(report, null, 2)); save();
try {
  app = await electron.launch({ args: [path.join(repo, "scripts/fixtures/draft-upgrade-ui.cjs"), repo, temporary], cwd: temporary, env });
  app.process().stderr.on("data", data => { stderr = (stderr + data).slice(-12000); });
  const page = await app.firstWindow(); page.setDefaultTimeout(12000); const errors = []; page.on("pageerror", e => errors.push(e.message));
  await page.getByRole("button", { name: "结果库", exact: true }).click();
  const card = page.locator(".result-card").filter({ has: page.locator('summary[aria-label="样片升级"]') }).first();
  await card.locator('summary[aria-label="样片升级"]').click();
  await card.getByRole("button", { name: "样片升级到4K", exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('[aria-disabled="true"][aria-label="样片升级"]'));
  const cancelled = await app.evaluate(() => globalThis.draftFixture.stats()); assert.equal(cancelled.creates, 0); assert.equal(cancelled.jobs.length, 1); assert.equal(cancelled.dialogs, 1);
  await app.evaluate(() => globalThis.draftFixture.approve());
  await card.locator('summary[aria-label="样片升级"]').click();
  const screenshots = [];
  for (const theme of ["light", "dark"]) {
    const more = page.getByRole("button", { name: "更多", exact: true });
    if (await page.evaluate(() => document.documentElement.dataset.theme) !== theme) {
      // A collapsed bar's first click expands the bar; its second opens More.
      for (let attempt = 0; attempt < 2 && await more.getAttribute("aria-expanded") !== "true"; attempt++) await more.click();
      assert.equal(await more.getAttribute("aria-expanded"), "true");
      await page.getByRole("button", { name: theme === "dark" ? "夜间模式" : "日间模式", exact: true }).click();
      if (await more.getAttribute("aria-expanded") === "true") await more.click();
    }
    for (const [width, height] of [[1440, 1000], [1120, 760]]) {
      await page.setViewportSize({ width, height }); await page.evaluate(async () => { await document.fonts.ready; await new Promise(requestAnimationFrame); });
      const action = card.getByRole("button", { name: "样片升级到4K", exact: true }); await action.scrollIntoViewIfNeeded(); assert.equal(await action.isVisible(), true);
      const bounds = await action.boundingBox(); assert.ok(bounds && bounds.y >= 80 && bounds.y + bounds.height < height - 90, "Upgrade action must not sit behind floating tabs");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      const image = path.join(evidence, `draft-menu-${theme}-${width}.png`); await page.screenshot({ path: image }); screenshots.push(image);
    }
  }
  await card.getByRole("button", { name: "样片升级到4K", exact: true }).click();
  await card.getByText("4K · 升级排队中", { exact: true }).waitFor();
  await page.getByText("1 项样片升级中", { exact: true }).waitFor();
  assert.equal(await card.locator("progress").count(), 0, "Unknown progress must not invent a percentage");
  const started = await app.evaluate(() => globalThis.draftFixture.start()); assert.equal(started.status, "running");
  await card.getByText("4K · 升级中", { exact: true }).waitFor();
  assert.equal(await card.locator("progress").count(), 0);
  await page.getByRole("button", { name: "结果库", exact: true }).click();
  await page.getByRole("button", { name: "总览", exact: true }).click();
  await page.getByRole("button", { name: "结果库", exact: true }).click();
  await card.getByText("4K · 升级中", { exact: true }).waitFor();
  await page.reload(); await page.getByRole("button", { name: "结果库", exact: true }).click();
  await card.getByText("4K · 升级中", { exact: true }).waitFor();
  await app.evaluate(() => globalThis.draftFixture.progress(42));
  await card.getByText("42%", { exact: true }).waitFor(); assert.equal(await card.locator("progress").getAttribute("value"), "42");
  for (const theme of ["light", "dark"]) {
    const more = page.getByRole("button", { name: "更多", exact: true });
    if (await page.evaluate(() => document.documentElement.dataset.theme) !== theme) {
      for (let attempt = 0; attempt < 2 && await more.getAttribute("aria-expanded") !== "true"; attempt++) await more.click();
      await page.getByRole("button", { name: theme === "dark" ? "夜间模式" : "日间模式", exact: true }).click();
      if (await more.getAttribute("aria-expanded") === "true") await more.click();
    }
    for (const [width, height] of [[1440, 1000], [1120, 760]]) {
      await page.setViewportSize({ width, height });
      await page.getByLabel("结果卡片大小").focus(); await page.getByLabel("结果卡片大小").press("Home");
      const status = card.locator(".draft-upgrade-status"); await status.scrollIntoViewIfNeeded();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      const geometry = await status.evaluate(element => { const box = element.getBoundingClientRect(); return { width: box.width, content: element.scrollWidth, client: element.clientWidth }; });
      assert.ok(geometry.width > 0 && geometry.content <= geometry.client + 1, "Status must fit the smallest result card");
      const image = path.join(evidence, `draft-progress-${theme}-${width}.png`); await page.screenshot({ path: image, animations: "disabled" }); screenshots.push(image);
    }
  }
  const completed = await app.evaluate(() => globalThis.draftFixture.run()); assert.equal(completed.status, "completed");
  await card.getByText("4K · 升级完成", { exact: true }).waitFor();
  assert.equal(await page.locator(".draft-upgrade-summary").count(), 0);
  await card.locator(".result-preview").click();
  await page.getByRole("dialog", { name: "结果详情" }).getByText("4K · 升级完成", { exact: true }).waitFor();
  await page.getByTitle("关闭", { exact: true }).click();
  await card.locator('summary[aria-label="样片升级"]').click(); await card.getByRole("button", { name: "样片升级到4K", exact: true }).click();
  await card.getByText("4K · 升级完成", { exact: true }).waitFor();
  const stats = await app.evaluate(() => globalThis.draftFixture.stats()); assert.equal(stats.creates, 1); assert.equal(stats.dialogs, 2); assert.equal(stats.results.filter(r => r.source === "personal").length, 2);
  await page.getByRole("tab", { name: /项目素材库（全员）/ }).click();
  await page.waitForFunction(() => document.querySelectorAll(".result-card").length === 4);
  assert.deepEqual(await page.locator(".result-card .result-body > p").allTextContents(), ["newer-utc", "older-offset", "unknown-hundred", "unknown-nine"]);
  assert.equal(await page.locator(".result-body").getByText("时间未提供", { exact: true }).count(), 2);
  assert.deepEqual(errors, []); const closed = await app.evaluate(() => globalThis.draftFixture.shutdown()); await app.close(); app = null;
  assertFileHashes(repo, hashes); report = { ...report, ...closed, status: "passed", screenshots, completedAt: new Date().toISOString(), nativeCancelVerified: true,
    duplicateCreatePrevented: true, mixedTimezoneAndMissingTimestampOrderVerified: true, queuedRunningCompletedFeedback: true,
    localDashboardAutomaticUpdates: true, stateSurvivesPageSwitchAndReload: true, syntheticStoredProgress: true, unknownProgressNotInvented: true,
    resultViewerSharesStatus: true, realGenerationCalls: 0, realAccountUsed: false }; save(); console.log(JSON.stringify(report, null, 2));
} catch (error) { report = { ...report, status: "failed", stderr, error: String(error.stack ?? error) }; save(); console.error(stderr); throw error; }
finally { if (app) { try { await app.evaluate(() => globalThis.draftFixture?.shutdown()); } catch {} await app.close(); } }
