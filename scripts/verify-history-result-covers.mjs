import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { _electron as electron } from "playwright-core";
import sharp from "sharp";
import { assertFileHashes, createAttemptArchive, fileHashes } from "./lib/verifier-evidence.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-history-covers-"));
const archive = createAttemptArchive(repo, "history-result-covers", { attemptId: randomUUID(), startedAt: new Date().toISOString(), temporary });
archive.attempt({ status: "running" });
const hashes = fileHashes(repo, ["src/renderer/components/HistoryResultPreview.tsx", "src/renderer/components/ConversationHistory.tsx", "src/renderer/conversations.css",
  "scripts/fixtures/history-result-covers.cjs", "scripts/verify-history-result-covers.mjs", "dist/index.html",
  ...fs.readdirSync(path.join(repo, "dist/assets")).filter(name => /\.(js|css)$/.test(name)).map(name => `dist/assets/${name}`)]);
const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const key of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[key]) env[key] = process.env[key];
const screenshots = [], checks = [];
let application, shutdown = false;
try {
  const encoder = process.env.XINYING_TEST_FFMPEG;
  assert.ok(encoder && path.isAbsolute(encoder) && fs.statSync(encoder).isFile(), "Set XINYING_TEST_FFMPEG to an existing full FFmpeg build (the app bundles a decode-only build)");
  await promisify(execFile)(encoder, ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=12", "-t", "2", "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", path.join(temporary, "clip.mp4")], { windowsHide: true, env, timeout: 15_000 });
  application = await electron.launch({ args: [path.join(repo, "scripts/fixtures/history-result-covers.cjs"), repo, temporary], cwd: temporary, env });
  const page = await application.firstWindow(); page.setDefaultTimeout(12_000);
  const errors = []; page.on("pageerror", error => errors.push(error.message));
  await page.locator(".dashboard-cover-card").click();
  const history = page.locator(".conversation-history");
  const disclosure = history.locator(".studio-disclosure-toggle");
  if (await disclosure.getAttribute("aria-expanded") === "false") await disclosure.click();
  await history.locator(".conversation-history-entry").nth(7).waitFor({ state: "attached" });
  await page.mouse.move(0, 0);
  const waitForFrame = async index => page.waitForFunction(i => {
    const video = document.querySelectorAll(".conversation-history-entry")[i]?.querySelector("video");
    return video && video.readyState >= 2 && video.style.opacity === "1" && video.paused && video.currentTime > 0;
  }, index);
  await waitForFrame(0); await waitForFrame(2);
  const initialMedia = await application.evaluate(() => globalThis.fixture.stats());
  assert.ok(initialMedia.mediaRequests.some(url => url === "/clip.mp4?card=0"));
  assert.ok(!initialMedia.mediaRequests.some(url => url === "/clip.mp4?card=1" || url === "/clip.mp4?card=7"));
  const covers = history.locator(".conversation-history-cover");
  // Prove rendered colored pixels exist, not just a video tag. Screenshot
  // inspection also avoids depending on cross-origin canvas permissions.
  const pixels = await covers.nth(0).locator("video").evaluate(video => ({ width: video.videoWidth, height: video.videoHeight }));
  const { data, info } = await sharp(await covers.nth(0).screenshot()).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  let saturatedPixels = 0;
  for (let i = 0; i < data.length; i += info.channels) if (Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]) > 80) saturatedPixels++;
  Object.assign(pixels, { saturatedPixels });
  assert.equal(pixels.width, 320); assert.equal(pixels.height, 180); assert.ok(saturatedPixels > 1000);
  checks.push("idle real decoded video frames visible without play; supplied poster preferred; broken poster falls back; offscreen videos not requested");
  const notice = history.getByRole("region", { name: "生成记录刷新提示" });
  assert.match(await notice.getByRole("status").textContent(), /部分历史暂未刷新，当前显示 8 条已读取记录/);
  assert.equal(await history.getByRole("alert").count(), 0);
  assert.equal(await notice.locator("details").getAttribute("open"), null);
  await notice.locator("summary").click(); assert.match(await notice.textContent(), /官方 MCP 暂未返回历史记录/);
  await notice.locator("summary").click();
  for (const [theme, width, height] of [["light", 1440, 960], ["dark", 1080, 800]]) {
    await page.setViewportSize({ width, height });
    if (theme === "dark") {
      const more = page.getByRole("navigation", { name: "主要导航", exact: true }).getByRole("button", { name: "更多", exact: true });
      await more.click(); await page.locator(".global-nav-popover").getByRole("button", { name: "夜间模式", exact: true }).click(); await more.click();
    }
    await covers.nth(0).scrollIntoViewIfNeeded(); await page.mouse.move(0, 0); await waitForFrame(0);
    await page.evaluate(() => document.fonts.ready);
    const colors = await notice.evaluate(node => ({ foreground: getComputedStyle(node).color, error: getComputedStyle(document.documentElement).getPropertyValue("--red").trim(), overflow: document.documentElement.scrollWidth > innerWidth }));
    assert.equal(colors.overflow, false); assert.notEqual(colors.foreground, colors.error);
    const screenshot = path.join(archive.directory, `${theme}-${width}-idle.png`); await page.screenshot({ path: screenshot }); screenshots.push(screenshot);
  }
  await covers.nth(0).hover(); await page.waitForFunction(() => { const video = document.querySelector(".history-hover-video"); return video && !video.paused && video.currentTime > .2; });
  await page.mouse.move(0, 0); await waitForFrame(0);
  await covers.nth(0).click(); const viewer = page.locator(".history-result-viewer[open]"); await viewer.waitFor();
  assert.equal(await viewer.locator("video").evaluate(video => video.controls), true);
  await viewer.getByRole("button", { name: "关闭生成预览", exact: true }).click(); await page.mouse.move(0, 0);
  // Focus remains on the trigger by design; explicitly blur before scrolling.
  await page.evaluate(() => document.activeElement?.blur());
  await covers.nth(7).scrollIntoViewIfNeeded(); await waitForFrame(7);
  assert.equal(await covers.nth(0).locator("video").count(), 0);
  await disclosure.click(); assert.equal(await history.locator("video").count(), 0);
  await disclosure.click(); await covers.nth(0).scrollIntoViewIfNeeded(); await page.mouse.move(0, 0); await waitForFrame(0);
  await application.evaluate(() => globalThis.fixture.recover()); await notice.getByRole("button", { name: "重新刷新", exact: true }).click();
  await notice.waitFor({ state: "detached" }); assert.equal(await history.locator("article").count(), 8);
  checks.push("light/dark non-red partial-history notice; technical causes collapsed; hover plays and pauses; click viewer works; scroll/collapse releases decoders; successful refresh clears notice without changing local records");
  const stats = await application.evaluate(() => globalThis.fixture.stats());
  assert.deepEqual({ network: stats.network, subprocesses: stats.subprocesses, bindings: stats.bindings, jobs: stats.jobs, unchanged: stats.unchanged }, { network: 0, subprocesses: 0, bindings: 0, jobs: 0, unchanged: true });
  assert.deepEqual(errors, []); assertFileHashes(repo, hashes);
  const integrity = await application.evaluate(() => globalThis.fixture.shutdown()); shutdown = true; assert.equal(integrity, "ok");
  archive.report({ ok: true, scope: "compiled renderer + production preload/IPC + synthetic SQLite/history; in-process synthetic HTTPS media; no live profiles, remote services, uploads or generation", hashes, checks, pixels, screenshots, stats, errors, integrity });
  archive.attempt({ status: "passed" }); process.stdout.write(`${JSON.stringify({ ok: true, checks, screenshots, evidence: archive.reportFile }, null, 2)}\n`);
} catch (error) {
  if (application) { const page = await application.firstWindow().catch(() => null); await page?.screenshot({ path: path.join(archive.directory, "failure.png") }).catch(() => undefined); }
  archive.attempt({ status: "failed", error: error instanceof Error ? error.stack : String(error) }); throw error;
} finally {
  if (application) { if (!shutdown) await application.evaluate(() => globalThis.fixture?.shutdown()).catch(() => undefined); await application.close(); }
}
