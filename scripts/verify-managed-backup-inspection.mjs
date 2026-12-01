import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), evidence = path.join(repo, "test-results"), attemptId = randomUUID();
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-backup-inspection-native-")), directory = path.join(evidence, `managed-backup-inspection-${attemptId}`);
fs.mkdirSync(directory, { recursive: true });
const startedAt = new Date().toISOString(), reportFile = path.join(evidence, "managed-backup-inspection.json"), attemptFile = path.join(evidence, "managed-backup-inspection-attempt.json");
const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex"), screenshots = [], geometry = [];
const files = ["src/shared/managed-backup.ts", "src/shared/ipc.ts", "src/main/preload.ts", "src/main/managed-backup-ipc.ts", "src/main/managed-data-backup.ts", "src/main/managed-inspection-runner.ts", "src/main/managed-inspection-worker.ts", "src/main/app-activity.ts", "src/main/app-quit.ts", "src/renderer/ManagedBackupSettings.tsx", "src/renderer/ai-director.css", "tests/managed-backup-ipc.test.ts", "tests/managed-backup-ui.test.ts", "tests/managed-backup-inspection.test.ts", "tests/managed-inspection-runner.test.ts", "tests/app-activity.test.ts", "scripts/fixtures/managed-backup-inspection.cjs", "scripts/verify-managed-backup-inspection.mjs", "package.json", "package-lock.json", "dist/index.html", "dist-electron/main/preload.js", "dist-electron/main/managed-backup-ipc.js", "dist-electron/main/managed-data-backup.js", "dist-electron/main/managed-inspection-runner.js", "dist-electron/main/managed-inspection-worker.js", "dist-electron/main/app-activity.js", "dist-electron/main/app-quit.js", "node_modules/better-sqlite3/prebuilds/win32-x64.node", ...fs.readdirSync(path.join(repo, "dist/assets")).filter(name => /\.(css|js)$/.test(name)).map(name => `dist/assets/${name}`)];
const bindings = () => Object.fromEntries(files.map(file => [file, hash(path.join(repo, file))]));
const attempt = (status, extra = {}) => { const raw = JSON.stringify({ attemptId, startedAt, temporary, status, ...extra }, null, 2); fs.writeFileSync(attemptFile, raw); fs.writeFileSync(path.join(directory, "attempt.json"), raw); };
const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" }; for (const key of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[key]) env[key] = process.env[key];
let application, child, closed = false, output = "", stage = "launch"; const cancellationScenarios = []; attempt("running");
const openMore = async page => { const button = page.getByRole("button", { name: "更多", exact: true }); for (let i = 0; i < 2 && await button.getAttribute("aria-expanded") !== "true"; i++) await button.click(); await page.getByRole("region", { name: "更多功能", exact: true }).waitFor(); };
const openSettings = async page => { await openMore(page); await page.getByRole("button", { name: "设置", exact: true }).click(); };
const settledPaint = page => page.evaluate(async () => {
  await document.fonts.ready;
  await Promise.all(document.getAnimations().filter(animation => animation.playState === "running" && animation.effect?.getComputedTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => undefined)));
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
});
try {
  const before = bindings();
  application = await electron.launch({ args: [path.join(repo, "scripts/fixtures/managed-backup-inspection.cjs"), repo, temporary], cwd: temporary, env }); child = application.process();
  const exit = new Promise((resolve, reject) => { child.once("error", reject); child.once("close", (code, signal) => { closed = true; resolve({ code, signal }); }); });
  const record = chunk => { output = (output + String(chunk)).slice(-32768); }; child.stdout?.on("data", record); child.stderr?.on("data", record);
  const page = await application.firstWindow(); page.setDefaultTimeout(15000); const errors = []; page.on("pageerror", error => errors.push(error.message));
  await page.waitForFunction(() => location.protocol === "file:" && Boolean(window.xinying));
  await openSettings(page);
  const section = page.locator("details").filter({ has: page.locator("summary", { hasText: /^托管资料备份$/ }) });
  assert.equal(await section.getAttribute("open"), null); await section.locator("summary").click();
  const inspect = page.getByRole("button", { name: "选择已有备份并核对…", exact: true }), review = page.getByRole("region", { name: "已有备份核对", exact: true });
  // This Playwright build treats an async waitForFunction predicate's Promise
  // as truthy before its false result. Await each real IPC snapshot explicitly.
  const waitState = async phase => {
    const deadline = Date.now() + 15000;
    while (true) {
      const state = await page.evaluate(() => window.xinying.backup.inspectionState());
      if (state.phase === phase) return state;
      assert.ok(Date.now() < deadline, `Expected ${phase}, observed ${state.phase}`);
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  };
  await inspect.click(); await page.waitForFunction(() => document.querySelector('[aria-label="托管资料备份设置"]').getAttribute("aria-busy") === "false");
  assert.equal((await application.evaluate(() => globalThis.fixture.stats())).workers.length, 0);
  await application.evaluate(() => globalThis.fixture.select("v2")); await inspect.click(); await waitState("passed");
  await review.getByText("备份核对通过；不代表完整恢复或可以直接启用。", { exact: true }).waitFor(); assert.equal(await page.getByRole("dialog").count(), 0);
  for (const [width, height] of [[1440, 1000], [1120, 760]]) for (const theme of ["light", "dark"]) {
    await application.evaluate(({ BrowserWindow }, value) => BrowserWindow.getAllWindows()[0].setContentSize(value.width, value.height), { width, height });
    if (await page.evaluate(() => document.documentElement.dataset.theme) !== theme) { await openMore(page); await page.getByRole("button", { name: theme === "dark" ? "夜间模式" : "日间模式", exact: true }).click(); await page.getByRole("button", { name: "更多", exact: true }).click(); }
    await page.waitForFunction(value => document.documentElement.dataset.theme === value, theme); await inspect.scrollIntoViewIfNeeded();
    await settledPaint(page);
    const box = await section.evaluate(element => { const rect = element.getBoundingClientRect(), buttons = [...element.querySelectorAll("button")].map(button => { const r = button.getBoundingClientRect(); return { x: r.x, width: r.width, height: r.height, viewport: innerWidth }; }); return { client: element.clientWidth, scroll: element.scrollWidth, x: rect.x, width: rect.width, viewport: innerWidth, buttons }; });
    assert.ok(box.scroll <= box.client + 1); assert.ok(box.buttons.every(item => item.height >= 32 && item.x >= 0 && item.x + item.width <= item.viewport)); geometry.push({ width, height, theme, content: box });
    const filename = `review-${width}-${theme}.png`, data = await application.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
    fs.writeFileSync(path.join(directory, filename), Buffer.from(data, "base64")); screenshots.push(path.relative(evidence, path.join(directory, filename)));
    await review.scrollIntoViewIfNeeded(); await settledPaint(page);
    const tail = await review.locator("p").last().evaluate(element => {
      const rect = element.getBoundingClientRect(), hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, viewportWidth: innerWidth, viewportHeight: innerHeight, topmost: hit === element || element.contains(hit) };
    });
    assert.ok(tail.y >= 0 && tail.y + tail.height <= tail.viewportHeight && tail.topmost, JSON.stringify(tail)); geometry.push({ width, height, theme, reportTail: tail });
    const reportName = `coverage-${width}-${theme}.png`, reportImage = await application.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
    fs.writeFileSync(path.join(directory, reportName), Buffer.from(reportImage, "base64")); screenshots.push(path.relative(evidence, path.join(directory, reportName)));
  }
  await application.evaluate(() => globalThis.fixture.select("v1")); await inspect.click(); await waitState("passed"); await review.getByText(/此旧格式不含选定界面恢复草稿/).waitFor();
  await application.evaluate(() => globalThis.fixture.select("corrupt")); await inspect.click(); await waitState("failed"); await review.getByRole("alert").waitFor(); assert.equal(await page.getByRole("list", { name: "备份覆盖范围" }).count(), 0);
  for (const mode of ["stop", "collapse", "reload", "leave"]) {
    stage = `cancel-${mode}`;
    await application.evaluate(() => { globalThis.fixture.select("v2"); globalThis.fixture.hold(); }); await inspect.click();
    await waitState("checking");
    let stats = await application.evaluate(() => globalThis.fixture.stats()); assert.equal(stats.holding, true); assert.equal(stats.frozen, false); assert.equal(stats.inspectionActive, 1); assert.ok(stats.active >= 1);
    await application.evaluate(() => globalThis.fixture.otherOperation());
    if (mode === "stop") await page.getByRole("button", { name: "停止核对", exact: true }).click();
    if (mode === "collapse") await section.locator("summary").click();
    if (mode === "reload") await page.reload();
    if (mode === "leave") { await openMore(page); await page.getByRole("button", { name: "总览", exact: true }).click(); }
    await waitState("cancelled"); stats = await application.evaluate(() => globalThis.fixture.stats()); assert.equal(stats.inspectionActive, 0); assert.equal(stats.holding, false); assert.equal(stats.frozen, false); assert.ok(stats.workers.every(item => item.exited));
    // A dashboard refresh may be admitted concurrently. Only the quit barrier
    // below proves global idle; do not label a read check app-wide quiescence.
    cancellationScenarios.push({ mode, inspectionActive: stats.inspectionActive, appActiveAtObservation: stats.active, frozen: stats.frozen });
    if (mode === "collapse") await section.locator("summary").click();
    if (["reload", "leave"].includes(mode)) { await openSettings(page); await section.locator("summary").click(); }
  }
  stage = "actual-worker-cancel"; await application.evaluate(() => globalThis.fixture.verifyRealCancellation());
  assert.deepEqual(errors, []);
  stage = "actual-worker-quit"; await application.evaluate(() => globalThis.fixture.quitAtActualProgress());
  await inspect.click().catch(error => { if (!/closed|destroyed/.test(String(error))) throw error; });
  let watchdog;
  const terminal = await Promise.race([exit, new Promise((_, reject) => { watchdog = setTimeout(() => reject(Error("Fixture quit did not settle within 25 seconds")), 25000); })]).finally(() => clearTimeout(watchdog));
  assert.deepEqual(terminal, { code: 0, signal: null }, output);
  const result = JSON.parse(fs.readFileSync(path.join(temporary, "completed.json"), "utf8")); assert.equal(result.heldCancelled, 4); assert.equal(result.otherOperations, 4); assert.equal(result.active, 0);
  assert.deepEqual(bindings(), before);
  const screenshotHashes = Object.fromEntries(screenshots.map(file => [file, hash(path.join(evidence, file))]));
  const report = { attemptId, startedAt, verifiedAt: new Date().toISOString(), temporary, scope: "Actual built renderer, sandbox preload, trusted IPC, read-only worker, SQLite and exit drain; synthetic archives and native picker only. Not complete recovery, API/platform or installation acceptance.", ...result, closed, exit: terminal, cancellationScenarios, screenshots, screenshotHashes, geometry, buildHashes: before, realModelCalls: 0, platformCalls: 0, productionMainStarted: false, installerChanged: false };
  const raw = JSON.stringify(report, null, 2); fs.writeFileSync(reportFile, raw); fs.writeFileSync(path.join(directory, "report.json"), raw); attempt("passed", { finishedAt: new Date().toISOString(), reportSha256: hash(reportFile) }); process.stdout.write(raw + "\n");
} catch (error) {
  const traceFile = path.join(temporary, "inspection-trace.jsonl"), trace = fs.existsSync(traceFile) ? fs.readFileSync(traceFile, "utf8") : "";
  attempt("failed", { finishedAt: new Date().toISOString(), output, closed, stage, cancellationScenarios, trace, error: String(error.stack ?? error) }); process.stderr.write(`Diagnostics retained at ${temporary}\n${output}\n${trace}\n`); throw error;
} finally {
  if (application && child?.exitCode === null && !closed) await application.evaluate(() => globalThis.fixture?.cleanup()).catch(() => undefined);
  if (application && child?.exitCode === null && !closed) await application.close().catch(() => undefined);
}
// Preserve every attempt, archive and diagnostic directory.
