import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { _electron as electron } from "playwright-core";
import { assertFileHashes, createAttemptArchive, fileHashes } from "./lib/verifier-evidence.mjs";

// Production renderer/preload/IPC, isolated SQLite, synthetic read outcomes.
// The native login-completed EVENT is synthetic, not actual OAuth acceptance.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-conversation-feedback-"));
const archive = createAttemptArchive(repo, "website-history-login-state", { attemptId: randomUUID(), startedAt: new Date().toISOString(), temporary });
archive.attempt({ status: "running" });
const hashes = fileHashes(repo, ["src/renderer/components/ProjectConversations.tsx", "src/renderer/components/WebsiteHistoryBrowser.tsx", "src/renderer/website-history-access.ts",
  "src/renderer/components/WebsiteHistoryReadNotice.tsx", "src/renderer/conversations.css", "dist-electron/main/preload.js", "dist-electron/main/ipc-handlers.js",
  "scripts/fixtures/conversation-selection-feedback.cjs", "scripts/fixtures/website-history-login-state.cjs", "scripts/verify-website-history-login-state.mjs", "dist/index.html",
  ...fs.readdirSync(path.join(repo, "dist/assets")).filter(name => /\.(js|css)$/.test(name)).map(name => `dist/assets/${name}`)]);
const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const key of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[key]) env[key] = process.env[key];
let application, shutdown = false;
const screenshots = [], errors = [];
const sidebarMetrics = [];
async function measureSidebar(sidebar) {
  const value = await sidebar.evaluate(node => {
    const bounds = node.getBoundingClientRect(), list = node.querySelector('.project-conversation-rows'), hint = node.querySelector('.project-conversations-footnote');
    const listBox = list.getBoundingClientRect(), hintBox = hint.getBoundingClientRect(), style = getComputedStyle(node);
    const navigation = document.querySelector('.global-tabbar').getBoundingClientRect();
    return { windowWidth: innerWidth, windowHeight: innerHeight, sidebarHeight: bounds.height, listHeight: listBox.height,
      listScrollable: list.scrollHeight > list.clientHeight, hintCount: node.querySelectorAll('.project-conversations-footnote').length,
      hintLines: hintBox.height / parseFloat(getComputedStyle(hint).lineHeight),
      hintAtBottom: Math.abs(bounds.bottom - parseFloat(style.paddingBottom) - hintBox.bottom) < 2,
      listAboveHint: listBox.bottom <= hintBox.top, sidebarFits: bounds.bottom <= innerHeight,
      horizontalOverflow: node.scrollWidth > node.clientWidth + 1,
      hintOverlapsNavigation: hintBox.right > navigation.left && hintBox.left < navigation.right && hintBox.bottom > navigation.top && hintBox.top < navigation.bottom };
  });
  assert.equal(value.hintCount, 1); assert.ok(value.hintLines < 3, 'The footer must stay brief');
  assert.equal(value.hintAtBottom, true); assert.equal(value.listAboveHint, true); assert.equal(value.sidebarFits, true);
  assert.equal(value.listScrollable, true); assert.equal(value.horizontalOverflow, false);
  assert.equal(value.hintOverlapsNavigation, false, 'The footer must not be covered by floating navigation');
  assert.ok(value.listHeight >= 160, 'Too little space remains for conversations');
  if (value.windowWidth > 800 && value.windowHeight >= 850) assert.ok(value.listHeight >= value.sidebarHeight * .6);
  await sidebar.locator('.project-conversation-rows').evaluate(node => { node.scrollTop = node.scrollHeight; });
  const reachable = await sidebar.evaluate(node => {
    const list = node.querySelector('.project-conversation-rows').getBoundingClientRect();
    const last = node.querySelector('[aria-label="官网历史来源"]').lastElementChild.getBoundingClientRect();
    return last.bottom <= list.bottom + 1 && last.top >= list.top;
  });
  assert.equal(reachable, true, 'The final history row must be reachable by scrolling');
  await sidebar.locator('.project-conversation-rows').evaluate(node => { node.scrollTop = 0; });
  sidebarMetrics.push(value);
}
try {
  application = await electron.launch({ args: [path.join(repo, "scripts/fixtures/website-history-login-state.cjs"), repo, temporary], cwd: temporary, env });
  const page = await application.firstWindow(); page.setDefaultTimeout(10_000); page.on("pageerror", error => errors.push(error.message));
  await page.locator(".dashboard-cover-card").click();
  const sidebar = page.getByRole("complementary", { name: "MCP 会话切换检查的对话" });
  await sidebar.locator('.website-history-access [data-state="login-required"]').waitFor();
  const placement = await sidebar.evaluate(node => {
    const targets = node.querySelector('.project-mcp-conversations').getBoundingClientRect();
    const history = node.querySelector('.project-website-history').getBoundingClientRect();
    const search = node.querySelector('.project-conversation-search').getBoundingClientRect();
    const access = node.querySelector('.website-history-access').getBoundingClientRect();
    return { searchBeforeMcp: search.bottom <= targets.top, historyBelowMcp: history.top >= targets.bottom,
      entryInsideHistory: access.top >= history.top && access.bottom <= history.bottom };
  });
  assert.deepEqual(placement, { searchBeforeMcp: true, historyBelowMcp: true, entryInsideHistory: true });
  const category = sidebar.getByRole('button', { name: 'MCP 生成目标', exact: true });
  await category.click();
  assert.equal(await category.getAttribute('aria-expanded'), 'false');
  assert.equal(await sidebar.locator('.website-history-access button').isVisible(), true);
  await category.click();
  assert.equal(await sidebar.getByRole("alert").count(), 0);
  const before = await application.evaluate(() => globalThis.fixture.stats());
  await application.evaluate(() => globalThis.fixture.websiteLoginCompleted());
  await page.waitForFunction(() => document.querySelector(".dashboard-cover-card"));
  const after = await application.evaluate(() => globalThis.fixture.stats());
  assert.ok(after.website.historyReads > before.website.historyReads, "Mounted picker did not refresh on the native event");
  await page.locator(".dashboard-cover-card").click();
  await sidebar.locator('.website-history-access [data-state="authenticated"]').waitFor();
  assert.equal(await sidebar.getByRole("button", { name: "登录／查看官网历史", exact: true }).count(), 0);
  await application.evaluate(() => globalThis.fixture.websiteRowCount(24));
  await sidebar.getByRole('button', { name: '刷新对话', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('.project-website-history [aria-label="官网历史来源"] > button').length === 24);
  await measureSidebar(sidebar);
  const layout = path.join(archive.directory, 'light-history-below-mcp.png'); await sidebar.screenshot({ path: layout }); screenshots.push(layout);
  const historyToggle = sidebar.getByRole('button', { name: '官网历史', exact: true });
  const beforeCollapse = await application.evaluate(() => globalThis.fixture.stats());
  await historyToggle.click();
  assert.equal(await historyToggle.getAttribute('aria-expanded'), 'false');
  assert.equal(await sidebar.locator('.project-website-history-body').isVisible(), false);
  assert.equal(await sidebar.locator('.project-mcp-conversations').isVisible(), true);
  const folded = path.join(archive.directory, 'light-history-collapsed.png'); await sidebar.screenshot({ path: folded }); screenshots.push(folded);
  await historyToggle.press('Enter');
  assert.equal(await historyToggle.getAttribute('aria-expanded'), 'true');
  assert.equal(await sidebar.locator('.project-website-history-body').isVisible(), true);
  assert.deepEqual(await application.evaluate(() => globalThis.fixture.stats()), beforeCollapse, 'Collapsing must not bind, generate or re-read history');
  await sidebar.getByRole("button", { name: "查看官网历史", exact: true }).click();
  const history = page.getByRole("dialog", { name: "官网历史浏览", exact: true });
  await history.locator('[data-state="authenticated"]').waitFor();
  assert.equal(await history.getByRole("button", { name: "登录官网历史", exact: true }).count(), 0);
  await application.evaluate(() => globalThis.fixture.websiteScenario("history-failed"));
  await history.getByRole("button", { name: "刷新官网对话", exact: true }).click();
  await history.getByRole("status").filter({ hasText: "官网已登录，但历史记录暂时读取失败" }).waitFor();
  await history.locator('[data-state="authenticated"]').waitFor();
  assert.equal(await history.getByRole("button", { name: "登录官网历史", exact: true }).count(), 0);
  assert.equal(await history.getByRole("alert").count(), 0);
  const light = path.join(archive.directory, "light-logged-in-history-failed.png"); await page.screenshot({ path: light }); screenshots.push(light);
  await history.getByRole("button", { name: "关闭官网历史", exact: true }).click();
  const more = page.getByRole("navigation", { name: "主要导航", exact: true }).getByRole("button", { name: "更多", exact: true });
  await more.click(); await page.locator(".global-nav-popover").getByRole("button", { name: "夜间模式", exact: true }).click(); await more.click();
  await sidebar.getByRole("button", { name: "刷新对话", exact: true }).click();
  await sidebar.getByRole("status").filter({ hasText: "官网已登录，但历史记录暂时读取失败" }).waitFor();
  await sidebar.locator('.website-history-access [data-state="authenticated"]').waitFor();
  assert.equal(await sidebar.getByRole("alert").count(), 0);
  const dark = path.join(archive.directory, "dark-sidebar-history-failed.png"); await page.screenshot({ path: dark }); screenshots.push(dark);
  await application.evaluate(() => globalThis.fixture.websiteScenario("unknown"));
  await sidebar.getByRole("button", { name: "刷新对话", exact: true }).click();
  await sidebar.locator('.website-history-access [data-state="unknown"]').waitFor();
  assert.equal(await sidebar.getByText("官网已登录 · 各项目共用", { exact: true }).count(), 0);
  await application.evaluate(() => globalThis.fixture.websiteScenario("login-required"));
  await sidebar.getByRole("button", { name: "刷新对话", exact: true }).click();
  await sidebar.locator('.website-history-access [data-state="login-required"]').waitFor();
  assert.equal(await sidebar.getByRole("alert").count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await application.evaluate(() => globalThis.fixture.websiteScenario('authenticated'));
  await sidebar.getByRole('button', { name: '刷新对话', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('.project-website-history [aria-label="官网历史来源"] > button').length === 24);
  for (const size of [{ width: 1024, height: 720 }, { width: 760, height: 640 }]) {
    await application.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(size.width, size.height), size);
    await page.waitForFunction(size => innerWidth === size.width && innerHeight === size.height, size);
    await measureSidebar(sidebar);
    const screenshot = path.join(archive.directory, `dark-sidebar-${size.width}x${size.height}.png`); await page.screenshot({ path: screenshot }); screenshots.push(screenshot);
  }
  const stats = await application.evaluate(() => globalThis.fixture.stats());
  assert.deepEqual(stats.attempts, []); assert.equal(stats.network, 0); assert.equal(stats.subprocesses, 0); assert.equal(stats.jobs, 0);
  for (const key of ["promptPreserved", "targetPreserved", "materialsPreserved"]) assert.equal(stats[key], true);
  assert.deepEqual(errors, []); assertFileHashes(repo, hashes);
  assert.equal(await application.evaluate(() => globalThis.fixture.shutdown()), "ok"); shutdown = true;
  archive.report({ ok: true, scope: "Production renderer/preload with synthetic website IPC outcomes and synthetic native login-completed event; not real website login acceptance", historyPlacement: placement, historyVisibleWhenMcpCollapsed: true, websiteHistoryIndependentKeyboardCollapse: true, sidebarMetrics, hashes, screenshots, stats, errors });
  archive.attempt({ status: "passed" }); console.log(JSON.stringify({ ok: true, screenshots, evidence: archive.reportFile }));
} catch (error) {
  if (application) { const page = await application.firstWindow().catch(() => null); await page?.screenshot({ path: path.join(archive.directory, "failure.png") }).catch(() => undefined); }
  archive.attempt({ status: "failed", error: String(error.stack ?? error) }); throw error;
} finally {
  if (application) { if (!shutdown) await application.evaluate(() => globalThis.fixture?.shutdown()).catch(() => undefined); await application.close(); }
}
