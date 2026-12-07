import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { _electron as electron } from "playwright-core";
import { assertFileHashes, createAttemptArchive, fileHashes } from "./lib/verifier-evidence.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-conversation-feedback-"));
const archive = createAttemptArchive(repo, "conversation-selection-feedback", { attemptId: randomUUID(), startedAt: new Date().toISOString(), temporary });
archive.attempt({ status: "running" });
const hashes = fileHashes(repo, ["src/renderer/components/ProjectConversations.tsx", "src/renderer/App.tsx", "src/renderer/conversations.css", "dist-electron/main/preload.js", "dist-electron/main/ipc-handlers.js",
  "scripts/fixtures/conversation-selection-feedback.cjs", "scripts/verify-conversation-selection-feedback.mjs", "dist/index.html",
  ...fs.readdirSync(path.join(repo, "dist/assets")).filter(name => /\.(js|css)$/.test(name)).map(name => `dist/assets/${name}`)]);
const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const key of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[key]) env[key] = process.env[key];
let application, shutdown = false;
const screenshots = [], errors = [];
try {
  application = await electron.launch({ args: [path.join(repo, "scripts/fixtures/conversation-selection-feedback.cjs"), repo, temporary], cwd: temporary, env });
  const page = await application.firstWindow(); page.setDefaultTimeout(12_000); page.on("pageerror", error => errors.push(error.message));
  await page.locator(".dashboard-cover-card").click();
  const sidebar = page.getByRole("complementary", { name: "MCP 会话切换检查的对话" });
  const targets = sidebar.getByRole("group", { name: "MCP 生成目标" });
  const current = targets.getByRole("button", { name: /当前 MCP 对话/ });
  await current.click(); assert.equal((await application.evaluate(() => globalThis.fixture.stats())).attempts.length, 0);
  await targets.getByRole("button", { name: /已保存的 MCP 对话/ }).click();
  const issue = sidebar.getByRole("region", { name: "MCP 会话切换提示" });
  await issue.waitFor();
  assert.match(await issue.getByRole("status").textContent(), /暂未确认会话切换结果[\s\S]*本地绑定为 current-[\s\S]*远端切换结果尚未确认/);
  assert.equal(await current.getAttribute("aria-current"), null);
  assert.equal(await sidebar.getByRole("alert").count(), 0);
  assert.equal(await issue.locator("details").getAttribute("open"), null);
  assert.match(await targets.getByRole("button", { name: /已保存的 MCP 对话/ }).textContent(), /暂未核实/);
  for (const [theme, width, height] of [["light", 1440, 960], ["dark", 1080, 800]]) {
    await page.setViewportSize({ width, height });
    if (theme === "dark") {
      const more = page.getByRole("navigation", { name: "主要导航", exact: true }).getByRole("button", { name: "更多", exact: true });
      await more.click(); await page.locator(".global-nav-popover").getByRole("button", { name: "夜间模式", exact: true }).click(); await more.click();
    }
    await issue.scrollIntoViewIfNeeded(); await page.evaluate(() => document.fonts.ready);
    const colors = await issue.evaluate(node => ({ color: getComputedStyle(node).color, error: getComputedStyle(document.documentElement).getPropertyValue("--red").trim(), overflow: document.documentElement.scrollWidth > innerWidth }));
    assert.notEqual(colors.color, colors.error); assert.equal(colors.overflow, false);
    const screenshot = path.join(archive.directory, `${theme}-${width}.png`); await page.screenshot({ path: screenshot }); screenshots.push(screenshot);
  }
  await issue.locator("summary").click(); assert.match(await issue.textContent(), /核对原官方会话失败/); await issue.locator("summary").click();
  await issue.getByRole("button", { name: "重新核实所选会话", exact: true }).click();
  await page.waitForFunction(() => document.querySelector('[aria-label="MCP 会话切换提示"] button')?.disabled === false);
  const stats = await application.evaluate(() => globalThis.fixture.stats());
  assert.equal(stats.attempts.length, 2); assert.deepEqual(stats.attempts[0], stats.attempts[1]);
  assert.deepEqual({ ...stats, attempts: undefined }, { network: 0, subprocesses: 0, attempts: undefined, jobs: 0, promptPreserved: true, targetPreserved: true, materialsPreserved: true });
  assert.deepEqual(errors, []); assertFileHashes(repo, hashes);
  assert.equal(await application.evaluate(() => globalThis.fixture.shutdown()), "ok"); shutdown = true;
  archive.report({ ok: true, scope: "compiled renderer + production preload/IPC + synthetic SQLite and rejected MCP response; no live session continuation verified", hashes, screenshots, stats, errors });
  archive.attempt({ status: "passed" }); process.stdout.write(`${JSON.stringify({ ok: true, screenshots, evidence: archive.reportFile }, null, 2)}\n`);
} catch (error) {
  if (application) { const page = await application.firstWindow().catch(() => null); await page?.screenshot({ path: path.join(archive.directory, "failure.png") }).catch(() => undefined); }
  archive.attempt({ status: "failed", error: error instanceof Error ? error.stack : String(error) }); throw error;
} finally {
  if (application) { if (!shutdown) await application.evaluate(() => globalThis.fixture?.shutdown()).catch(() => undefined); await application.close(); }
}
