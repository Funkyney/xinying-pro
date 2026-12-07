import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { _electron as electron } from "playwright-core";
import { assertFileHashes, createAttemptArchive, fileHashes } from "./lib/verifier-evidence.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-job-identity-"));
const archive = createAttemptArchive(repo, "job-identity-ui", { attemptId: randomUUID(), startedAt: new Date().toISOString(), temporary });
archive.attempt({ status: "running" });
const hashes = fileHashes(repo, ["src/renderer/App.tsx", "src/renderer/components/JobIdentity.tsx", "src/shared/job-presentation.ts", "src/core/database.ts", "src/core/service.ts", "scripts/fixtures/job-identity-ui.cjs", "dist/index.html", "dist-electron/main/preload.js", "dist-electron/core/database.js", "dist-electron/shared/job-presentation.js",
  ...fs.readdirSync(path.join(repo, "dist/assets")).filter(name => /\.(js|css)$/.test(name)).map(name => `dist/assets/${name}`)]);
const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const key of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[key]) env[key] = process.env[key];
const screenshots = [], checks = [];
let application, shutdown = false;
try {
  application = await electron.launch({ args: [path.join(repo, "scripts/fixtures/job-identity-ui.cjs"), repo, temporary], cwd: temporary, env });
  const page = await application.firstWindow(); page.setDefaultTimeout(12000);
  const errors = []; page.on("pageerror", error => errors.push(error.message));
  const tasks = await application.evaluate(() => globalThis.fixture.tasks);
  await page.getByRole("navigation", { name: "主要导航", exact: true }).getByRole("button", { name: "更多", exact: true }).click();
  await page.locator(".global-nav-popover").getByRole("button", { name: "任务队列", exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll("tr[data-job-id]").length === 8);
  const row = id => page.locator(`tr[data-job-id="${tasks[id]}"]`);
  for (const [name, category, method, origin] of [["aiImage", "图片生成", "文生图", "AI导演"], ["workbenchImage", "图片生成", "参考图生图", "工作台"],
    ["reuseImage", "图片生成", "参考图生图", "复用编辑"], ["reuseVideo", "视频生成", "全能参考", "复用编辑"], ["aiVideo", "视频生成", "文生视频", "AI导演"],
    ["automationVideo", "视频生成", "首尾帧", "自动化"], ["legacyUnknown", "生成任务", "方式未记录", "来源未记录"], ["upgrade", "样片升级", "样片高清升级", "样片升级"]]) {
    assert.equal(await row(name).locator(".job-type strong").textContent(), category);
    assert.equal(await row(name).locator(".job-type small").textContent(), method);
    assert.equal(await row(name).locator(".job-origin-badge").textContent(), origin);
  }
  checks.push("production lightweight dashboard IPC: image/video/post-processing types, generation methods, independent origins, and safe legacy unknown labels");
  const type = page.getByRole("combobox", { name: "任务类型", exact: true }), origin = page.getByRole("combobox", { name: "任务来源", exact: true }), search = page.getByRole("textbox", { name: "搜索任务", exact: true });
  await type.selectOption("image"); assert.equal(await page.locator("tr[data-job-id]").count(), 3);
  await origin.selectOption("ai-director"); assert.equal(await page.locator("tr[data-job-id]").count(), 1);
  assert.equal(await row("aiImage").count(), 1);
  await type.selectOption("all"); assert.equal(await page.locator("tr[data-job-id]").count(), 2);
  await origin.selectOption("all"); await search.fill("Nanobanana"); assert.equal(await page.locator("tr[data-job-id]").count(), 2);
  await search.fill("复用编辑"); assert.equal(await page.locator("tr[data-job-id]").count(), 2);
  await search.fill(""); await origin.selectOption("reuse-edit"); await type.selectOption("video"); assert.equal(await row("reuseVideo").count(), 1);
  await origin.selectOption("all"); await type.selectOption("all");
  checks.push("type/source intersection filters and model/source search use frozen metadata, not the reused project title");
  await row("aiImage").getByTitle("查看任务详情与事件", { exact: true }).click();
  const facts = page.locator(".job-identity-facts"); await facts.waitFor();
  assert.match(await facts.textContent(), /图片生成.*文生图.*AI导演.*Nanobanana 2.1 稳定版/);
  await page.locator(".job-detail-modal").getByRole("button", { name: "关闭", exact: true }).click();
  const dimensions = [];
  for (const [theme, width, height] of [["light", 1440, 960], ["dark", 1024, 768]]) {
    await page.setViewportSize({ width, height });
    if (await page.evaluate(() => document.documentElement.dataset.theme) !== theme) {
      const dock = page.getByRole("navigation", { name: "主要导航", exact: true });
      await dock.getByRole("button", { name: "更多", exact: true }).click();
      await page.locator(".global-nav-popover").getByRole("button", { name: theme === "dark" ? "夜间模式" : "日间模式", exact: true }).click();
      await dock.getByRole("button", { name: "更多", exact: true }).click();
    }
    await page.waitForFunction(theme => document.documentElement.dataset.theme === theme, theme);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(300);
    const geometry = await page.locator(".job-toolbar").evaluate(node => {
      const controls = [...node.querySelectorAll("input,select")].map(control => { const box = control.getBoundingClientRect(), styles = getComputedStyle(control); return { x: box.x, right: box.right, width: box.width, color: styles.color, background: styles.backgroundColor }; });
      const box = node.getBoundingClientRect(); return { left: box.left, right: box.right, controls, documentOverflow: document.documentElement.scrollWidth > innerWidth };
    });
    assert.equal(geometry.documentOverflow, false);
    assert.ok(geometry.controls.every(item => item.width > 70 && item.x >= geometry.left && item.right <= geometry.right + 1 && item.color !== item.background));
    const screenshot = path.join(archive.directory, `${theme}-${width}.png`); await page.screenshot({ path: screenshot }); screenshots.push(screenshot); dimensions.push({ theme, width, height, geometry });
  }
  checks.push("light 1440 / dark 1024: visible source badges, readable native filters, wrapped toolbar without page overflow; detail agrees with list");
  assert.equal((await page.locator(".jobs-page").textContent()).includes("PRIVATE_SNAPSHOT"), false);
  const stats = await application.evaluate(() => globalThis.fixture.stats());
  const { sqliteWriteCount, ...protectedStats } = stats;
  assert.deepEqual(protectedStats, { network: 0, subprocesses: 0, bindings: 0, dispatches: 0, jobs: 8, recordsUnchanged: true });
  assert.ok(Number.isInteger(sqliteWriteCount) && sqliteWriteCount >= 0);
  assert.deepEqual(errors, []); assertFileHashes(repo, hashes);
  const integrity = await application.evaluate(() => globalThis.fixture.shutdown()); shutdown = true; assert.equal(integrity, "ok");
  archive.report({ ok: true, scope: "compiled renderer + sandbox preload + production IPC/core with synthetic SQLite; no live profile, credentials or generation", hashes, checks, dimensions, screenshots, stats, errors, integrity });
  archive.attempt({ status: "passed" }); console.log(JSON.stringify({ ok: true, checks, screenshots, evidence: archive.reportFile }, null, 2));
} catch (error) {
  if (application) { const page = await application.firstWindow().catch(() => null); await page?.screenshot({ path: path.join(archive.directory, "failure.png") }).catch(() => undefined); }
  archive.attempt({ status: "failed", error: error instanceof Error ? error.message : String(error) }); throw error;
} finally {
  if (application) { if (!shutdown) await application.evaluate(() => globalThis.fixture?.shutdown()).catch(() => undefined); await application.close(); }
}
