import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), evidence = path.join(repo, "test-results"); fs.mkdirSync(evidence, { recursive: true });
const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const key of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[key]) env[key] = process.env[key];
const outcomes = [], screenshots = [], geometry = [];
const stress = process.argv.includes("--cancel-stress"), startedAt = new Date().toISOString();
const reportPath = path.join(evidence, stress ? "managed-backup-cancel-stress.json" : "managed-backup-ui.json"), attemptPath = reportPath.replace(/\.json$/, "-attempt.json");
fs.writeFileSync(attemptPath, JSON.stringify({ startedAt, status: "running", stress }, null, 2));
const openMore = async page => {
  const more = page.getByRole("button", { name: "更多", exact: true });
  // Scrolling collapses the native-style bar. Its first click expands it,
  // rather than opening the menu; exercise that actual interaction too.
  for (let attempt = 0; attempt < 2 && await more.getAttribute("aria-expanded") !== "true"; attempt++) await more.click();
  await page.getByRole("region", { name: "更多功能", exact: true }).waitFor();
};
// A DOM node can exist while the glass sheet's entry animation is still at
// opacity 0. Native capturePage may otherwise capture the preceding frame.
// Observe the actual animation/paint, never force-finish it or disable motion.
const settledPaint = async page => {
  await page.evaluate(async () => {
    await document.fonts.ready;
    const finite = document.getAnimations().filter(animation => animation.playState === "running" && animation.effect?.getComputedTiming().iterations !== Infinity);
    await Promise.all(finite.map(animation => animation.finished.catch(() => undefined)));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
};
const capture = async (application, page, file, dialog) => {
  await settledPaint(page);
  if (dialog) {
    const bounds = await dialog.evaluate(element => {
      const rect = element.getBoundingClientRect(), backdrop = element.parentElement, button = element.querySelector("button");
      const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height,
        viewportWidth: innerWidth, viewportHeight: innerHeight,
        opacity: Number(getComputedStyle(element).opacity), backdropOpacity: Number(getComputedStyle(backdrop).opacity),
        visible: element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }),
        topmost: hit === element || element.contains(hit), outsideRoot: !document.getElementById("root").contains(element),
        focused: element.contains(document.activeElement), buttonHeight: button?.getBoundingClientRect().height ?? 0 };
    });
    assert.ok(bounds.visible && bounds.topmost && bounds.outsideRoot && bounds.focused, JSON.stringify(bounds));
    assert.ok(bounds.opacity >= .99 && bounds.backdropOpacity >= .99, JSON.stringify(bounds));
    assert.ok(bounds.buttonHeight >= 32, JSON.stringify(bounds));
    assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= bounds.viewportWidth && bounds.y + bounds.height <= bounds.viewportHeight, JSON.stringify(bounds));
    geometry.push({ file, ...bounds });
  }
  const data = await application.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
  fs.writeFileSync(path.join(evidence, file), Buffer.from(data, "base64")); screenshots.push(file);
};
for (const [iteration, mode] of (stress ? Array(5).fill("cancel") : ["success", "cancel", "draft-failure"]).entries()) {
  const tag = stress ? `cancel-stress-${iteration + 1}` : mode;
  const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-managed-backup-ui-")); let application, child, closed = false, verified = false, output = "";
  try {
    application = await electron.launch({ args: [path.join(repo, "scripts/fixtures/managed-backup-ui.cjs"), repo, temporary, mode], cwd: temporary, env }); child = application.process(); child.once("close", () => { closed = true; });
    const record = chunk => { output = (output + String(chunk)).slice(-16_384); }; child.stdout?.on("data", record); child.stderr?.on("data", record);
    // Observe the original handle from launch, not only after UI work. A crash
    // before the last click must be a terminal failure, not an infinite wait.
    const exited = new Promise((resolve, reject) => child.once("exit", (code, signal) => signal || code !== 0 ? reject(Error(`${mode} fixture exited ${code}/${signal}\n${output}`)) : resolve()));
    void exited.catch(() => undefined);
    const page = await application.firstWindow(); page.setDefaultTimeout(15_000); const errors = []; page.on("pageerror", error => errors.push(error.message));
    const recoverySeed = await application.evaluate(async () => {
      const deadline = Date.now() + 15_000;
      while (!globalThis.fixture) { if (Date.now() > deadline) throw Error("Synthetic fixture did not become ready"); await new Promise(resolve => setTimeout(resolve, 10)); }
      return globalThis.fixture.recoverySeed();
    });
    await page.waitForFunction(() => location.protocol === "file:" && Boolean(window.xinying));
    await page.evaluate(seed => { for (const [key, value] of Object.entries(seed)) localStorage.setItem(key, value);
      localStorage.setItem("xinying:portrait-compliance-v1", "confirmed"); localStorage.setItem("xinying:api-key", "synthetic-never-export"); }, recoverySeed);
    await page.getByRole("button", { name: "更多", exact: true }).click(); await page.getByRole("button", { name: "设置", exact: true }).click();
    const section = page.locator("details").filter({ has: page.locator("summary", { hasText: /^托管资料备份$/ }) });
    assert.equal(await section.getAttribute("open"), null); await section.locator("summary").click();
    const start = page.getByRole("button", { name: "选择位置，备份并退出…", exact: true });
    if (mode === "success") {
      for (const [width, height] of [[1440, 1000], [1120, 760]]) for (const theme of ["light", "dark"]) {
        await application.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(size.width, size.height), { width, height });
        if (await page.evaluate(() => document.documentElement.dataset.theme) !== theme) {
          await openMore(page);
          await page.getByRole("button", { name: theme === "dark" ? "夜间模式" : "日间模式", exact: true }).click();
          await page.getByRole("button", { name: "更多", exact: true }).click();
        }
        await page.waitForFunction(value => document.documentElement.dataset.theme === value && localStorage.getItem("xinying:theme") === value, theme);
        await start.scrollIntoViewIfNeeded();
        await capture(application, page, `managed-backup-settings-${width}-${theme}.png`);
        const bounds = await section.evaluate(element => ({ client: element.clientWidth, scroll: element.scrollWidth })); assert.ok(bounds.scroll <= bounds.client + 1); geometry.push({ width, height, theme, ...bounds });
      }
    }
    await start.click(); await page.waitForFunction(() => !document.querySelector('[aria-label="托管资料备份设置"]').getAttribute("aria-busy") || document.querySelector('[aria-label="托管资料备份设置"]').getAttribute("aria-busy") === "false");
    let stats = await application.evaluate(() => globalThis.fixture.stats()); assert.equal(stats.freezes, 0); assert.equal(stats.copies, 0);
    await application.evaluate(() => globalThis.fixture.choose(true)); await start.click();
    await page.waitForFunction(() => document.querySelector('[aria-label="托管资料备份设置"]').getAttribute("aria-busy") === "false");
    stats = await application.evaluate(() => globalThis.fixture.stats()); assert.equal(stats.freezes, 0); assert.equal(stats.copies, 0);
    await application.evaluate(() => globalThis.fixture.approve(true)); await start.click();
    if (mode === "draft-failure") {
      await page.getByRole("heading", { name: "备份未完成", exact: true }).waitFor();
      stats = await application.evaluate(() => globalThis.fixture.stats());
      assert.equal(stats.freezes, 0); assert.equal(stats.copies, 0); assert.equal(stats.frozen, false);
      assert.equal(await page.evaluate(() => document.getElementById("root").inert), false);
      await capture(application, page, "managed-backup-draft-failure.png", page.getByRole("dialog"));
      await page.getByRole("button", { name: "返回设置处理草稿", exact: true }).click();
      await page.getByRole("dialog").waitFor({ state: "detached" });
      assert.equal(await start.isEnabled(), true);
      await start.click();
    }
    await page.waitForFunction(() => document.getElementById("root").inert && Boolean(document.querySelector('[role="dialog"]')));
    await application.evaluate(async () => { const end = Date.now() + 15_000; while (!globalThis.fixture.stats().copying) { if (Date.now() > end) throw Error("Backup did not acquire its idle lease"); await new Promise(resolve => setTimeout(resolve, 10)); } });
    const dialog = page.getByRole("dialog"); assert.equal(await dialog.evaluate(element => document.getElementById("root").contains(element)), false);
    await capture(application, page, `managed-backup-${tag}-progress.png`, dialog);
    if (mode === "cancel") {
      await page.getByRole("button", { name: "取消备份…", exact: true }).click(); await page.getByRole("heading", { name: "备份未完成", exact: true }).waitFor();
      stats = await application.evaluate(() => globalThis.fixture.stats()); assert.equal(stats.finalized, 0); assert.equal(stats.frozen, true);
      await capture(application, page, `managed-backup-${tag}-failed.png`, dialog);
    }
    assert.deepEqual(errors, []);
    if (mode !== "cancel") await application.evaluate(() => globalThis.fixture.release()).catch(error => { if (!/closed|destroyed/.test(String(error))) throw error; });
    else await page.getByRole("button", { name: "退出心影Pro", exact: true }).click();
    await exited; outcomes.push({ ...JSON.parse(fs.readFileSync(path.join(temporary, "completed.json"), "utf8")), processExitCode: child.exitCode }); verified = true;
  } catch (error) {
    fs.writeFileSync(attemptPath, JSON.stringify({ startedAt, finishedAt: new Date().toISOString(), status: "failed", stress, mode, iteration, temporary, error: String(error), output }, null, 2));
    process.stderr.write(`${mode}: fixture verification failed; diagnostics retained at ${temporary}\n${output}\n`); throw error;
  } finally {
    if (application && child?.exitCode === null && !closed) await application.evaluate(async () => globalThis.fixture?.cleanup()).catch(() => undefined);
    if (application && child?.exitCode === null) await application.close();
    if ((!child || child.exitCode !== null) && verified) { assert.equal(path.dirname(temporary), fs.realpathSync(os.tmpdir())); assert.match(path.basename(temporary), /^xinying-managed-backup-ui-/); fs.rmSync(temporary, { recursive: true, force: true }); }
    else process.stderr.write(`Fixture ${child?.exitCode === null ? "not terminal" : "not verified"}; retained ${temporary}\n`);
  }
}
const files = ["dist/index.html", "dist-electron/main/preload.js", "dist-electron/main/managed-backup-ipc.js", "dist-electron/main/managed-backup-runner.js", "dist-electron/main/managed-backup-worker.js", "dist-electron/main/managed-data-backup.js", "dist-electron/main/app-quit.js", "dist-electron/main/app-activity.js", "dist-electron/main/renderer-quit.js", "dist-electron/shared/renderer-recovery.js", "scripts/fixtures/managed-backup-ui.cjs", "scripts/verify-managed-backup-ui.mjs", ...fs.readdirSync(path.join(repo, "dist/assets")).filter(name => /\.(css|js)$/.test(name)).map(name => `dist/assets/${name}`)];
const report = { generatedAt: new Date().toISOString(), stress, scope: "real native backup settings/portal/trusted IPC/shutdown lease/worker/SQLite; synthetic directories and native dialogs only; no production main, installer, user data or API; not complete recovery or Mac acceptance", outcomes, screenshots, geometry,
  buildHashes: Object.fromEntries(files.map(file => [file, createHash("sha256").update(fs.readFileSync(path.join(repo, file))).digest("hex")])) };
fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
fs.writeFileSync(attemptPath, JSON.stringify({ startedAt, finishedAt: new Date().toISOString(), status: "passed", stress, report: path.basename(reportPath), reportSha256: createHash("sha256").update(fs.readFileSync(reportPath)).digest("hex") }, null, 2));
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
