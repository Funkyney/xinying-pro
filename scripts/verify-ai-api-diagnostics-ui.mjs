import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { _electron as electron } from "playwright-core";
import { waitForSnapshot } from "./lib/wait-for-snapshot.mjs";
import { assertFileHashes, createAttemptArchive, fileHashes, sha256 } from "./lib/verifier-evidence.mjs";

// Fresh test host only. Production main is blocked, browser HTTP(S) is blocked,
// and model responses/native approval are explicit in-memory fixtures.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-api-diagnostics-ui-"));
const identity = { attemptId: randomUUID(), startedAt: new Date().toISOString(), temporary };
const archive = createAttemptArchive(root, "ai-api-diagnostics-ui", identity), screenshots = [], geometry = [], errors = [];
archive.attempt({ status: "running" });
const require = createRequire(import.meta.url), binary = require(path.join(root, "dist-electron/main/ai/security.js")).bundledCodexBinary();
const files = ["scripts/verify-ai-api-diagnostics-ui.mjs", "scripts/fixtures/ai-api-diagnostics-ui.cjs", "scripts/fixtures/ai-api-diagnostics.cjs", "scripts/lib/wait-for-snapshot.mjs", "scripts/lib/verifier-evidence.mjs", "tests/verifier-snapshot-wait.test.ts", "tests/verifier-evidence.test.ts",
  "src/main/ai/ipc.ts", "src/main/ai/service.ts", "src/main/ai/api-diagnostics.ts", "src/main/ai/api-bridge.ts", "src/main/ai/runtime.ts", "src/main/ai/isolated-turn.ts", "src/main/preload.ts", "src/renderer/AiApiDiagnosticsSettings.tsx", "src/shared/ai-api-diagnostics.ts",
  "dist/index.html", "dist-electron/main/preload.js", "dist-electron/main/ai/ipc.js", "dist-electron/main/ai/service.js", "dist-electron/main/ai/api-diagnostics.js", "dist-electron/main/ai/api-bridge.js", "dist-electron/main/ai/runtime.js", "dist-electron/main/ai/isolated-turn.js", path.relative(root, binary),
  ...fs.readdirSync(path.join(root, "dist/assets")).filter(name => /\.(js|css)$/.test(name)).map(name => `dist/assets/${name}`)];
const before = fileHashes(root, files);
let app, exited, failure, evidence, nativeExit, output = "", shutdown = false;
try {
  const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
  for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
  app = await electron.launch({ args: [path.join(root, "scripts/fixtures/ai-api-diagnostics-ui.cjs"), root, temporary], cwd: temporary, env });
  const child = app.process(); exited = new Promise(resolve => child.once("close", (code, signal) => resolve({ code, signal })));
  const record = chunk => { output = (output + String(chunk)).slice(-32_768); }; child.stdout?.on("data", record); child.stderr?.on("data", record);
  const page = await app.firstWindow(); page.setDefaultTimeout(15_000); page.on("pageerror", error => errors.push(error.message));
  await page.addStyleTag({ content: "*,*::before,*::after{transition-duration:0s!important;animation-duration:0s!important;scroll-behavior:auto!important}" });
  const more = page.getByRole("button", { name: "更多", exact: true });
  if (await page.locator(".global-tabbar").evaluate(node => node.classList.contains("compact"))) await more.click();
  if (await more.getAttribute("aria-expanded") !== "true") await more.click();
  await page.getByRole("button", { name: "设置", exact: true }).click();
  const panel = page.locator(".ai-api-diagnostics"); assert.equal(await panel.getAttribute("open"), null);
  assert.equal((await app.evaluate(() => globalThis.fixture.stats())).provider.total, 0);
  await panel.locator(":scope > summary").click(); const run = panel.getByRole("button", { name: "逐项验证 API（可能收费）", exact: true });
  await run.click(); await panel.getByRole("status").filter({ hasText: "已停止" }).waitFor();
  assert.equal((await app.evaluate(() => globalThis.fixture.stats())).provider.total, 0);
  await app.evaluate(() => globalThis.fixture.approve()); await run.click();
  await page.waitForFunction(() => document.querySelectorAll('.ai-api-diagnostics [data-status="passed"]').length === 5);
  await page.waitForFunction(() => !document.querySelector('.ai-api-diagnostics button').disabled);
  const success = await app.evaluate(() => globalThis.fixture.stats()); assert.equal(success.provider.total, 5); assert.equal(success.report.status, "completed");
  assert.deepEqual(success.provider.definitions, ["diagnostic_echo"]); assert.equal(success.conversations, 1); assert.equal(success.draft, "PRIVATE_USER_MATERIAL_DO_NOT_SEND"); assert.equal(success.jobs, 0);
  for (const [width, height] of [[1440, 1000], [1120, 760]]) for (const theme of ["light", "dark"]) {
    await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size), [width, height]);
    await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    await panel.locator(":scope > summary").scrollIntoViewIfNeeded();
    const top = path.join(archive.directory, `ai-api-diagnostics-${width}-${theme}-top.png`); await page.screenshot({ path: top, animations: "disabled" }); screenshots.push(top);
    await panel.locator("section > p").last().scrollIntoViewIfNeeded();
    const box = await panel.evaluate(node => ({ width: node.clientWidth, scrollWidth: node.scrollWidth })); assert.ok(box.scrollWidth <= box.width + 2); geometry.push({ width, height, theme, ...box });
    const bottom = path.join(archive.directory, `ai-api-diagnostics-${width}-${theme}-bottom.png`); await page.screenshot({ path: bottom, animations: "disabled" }); screenshots.push(bottom);
  }
  await app.evaluate(() => globalThis.fixture.mode("image-fail")); await run.click();
  await page.waitForFunction(() => document.querySelector('.ai-api-diagnostics [data-status="failed"] strong')?.textContent === "图片输入");
  await page.waitForFunction(() => !document.querySelector('.ai-api-diagnostics button').disabled);
  const failure = await app.evaluate(() => globalThis.fixture.stats()); assert.equal(failure.provider.total, 10); assert.equal(failure.report.steps.filter(step => step.status === "passed").length, 4);
  await panel.locator('[data-status="failed"]').scrollIntoViewIfNeeded();
  const failureScreenshot = path.join(archive.directory, "ai-api-diagnostics-image-failed.png"); await page.screenshot({ path: failureScreenshot, animations: "disabled" }); screenshots.push(failureScreenshot);
  await app.evaluate(() => globalThis.fixture.mode("stop")); await run.click();
  await page.waitForFunction(() => document.querySelector('.ai-api-diagnostics [data-status="running"]'));
  await waitForSnapshot(() => page.evaluate(() => window.xinying.ai.apiDiagnostics()), state => state.requests === 1, { label: "diagnostic request dispatch" });
  await panel.getByRole("button", { name: "停止验证", exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('.ai-api-diagnostics button').disabled);
  const stopped = await app.evaluate(() => globalThis.fixture.stats()); assert.equal(stopped.report.status, "cancelled"); assert.equal(stopped.provider.total, 11); assert.equal(stopped.dialogs, 4); assert.equal(stopped.jobs, 0);
  assert.equal(stopped.conversations, 1); assert.equal(stopped.draft, "PRIVATE_USER_MATERIAL_DO_NOT_SEND"); assert.deepEqual(errors, []);
  const persistence = await app.evaluate(() => globalThis.fixture.shutdown()); shutdown = true;
  assert.equal(persistence.sqliteReopened, true); assert.equal(persistence.processes.length, 3);
  assert.ok(persistence.processes.every(row => row.closed)); assert.equal(persistence.activeEngines, 0);
  evidence = { outcome: "passed", scope: "actual compiled renderer/preload/trusted IPC/service/private official engine/inert MCP; API and native approval are fixtures, no live account or paid generation", success, failure, stopped, persistence, geometry, screenshots,
    realModel: false, realPlatform: false, productionMainStarted: false };
} catch (error) { failure = error; }
finally {
  if (app) {
    if (!shutdown) await app.evaluate(async () => { await globalThis.fixture?.shutdown(); }).catch(error => { failure ??= error; });
    await app.close().catch(error => { failure ??= error; }); nativeExit = await exited;
    if (nativeExit.code !== 0 || nativeExit.signal) failure ??= Error(`Native fixture exit: ${JSON.stringify(nativeExit)}`);
  }
}
if (!failure) try { assertFileHashes(root, before); } catch (error) { failure = error; }
if (failure) { archive.attempt({ status: "failed", nativeExit, error: String(failure.stack ?? failure), output }); throw failure; }
evidence.verifiedAt = new Date().toISOString(); evidence.nativeExit = nativeExit; evidence.hashes = before;
evidence.screenshotHashes = Object.fromEntries(screenshots.map(file => [file, sha256(fs.readFileSync(file))]));
const reportSha256 = archive.report(evidence); archive.attempt({ status: "passed", reportSha256, nativeExit });
console.log(JSON.stringify({ reportFile: archive.reportFile, ...identity, verifiedAt: evidence.verifiedAt, requests: evidence.persistence.provider.total, processes: evidence.persistence.processes, nativeExit, screenshots, bindings: files.length }, null, 2));
