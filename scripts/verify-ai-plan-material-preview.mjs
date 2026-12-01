import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { _electron as electron } from "playwright-core";
import { waitForSnapshot } from "./lib/wait-for-snapshot.mjs";
import { assertFileHashes, createAttemptArchive, fileHashes, sha256 } from "./lib/verifier-evidence.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), attemptId = randomUUID(), startedAt = new Date().toISOString();
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-plan-preview-")), content = path.join(temporary, "content"); fs.mkdirSync(content);
const archive = createAttemptArchive(repo, "ai-plan-material-preview", { attemptId, startedAt, temporary }); archive.attempt({ status: "running" });
const files = ["scripts/fixtures/ai-plan-material-preview.cjs", "scripts/verify-ai-plan-material-preview.mjs", "scripts/lib/verifier-evidence.mjs", "scripts/lib/wait-for-snapshot.mjs",
  "src/main/ai/generation-plan.ts", "src/main/ai/workspace.ts", "src/main/ai/media.ts", "src/main/ai/image-worker.ts", "src/main/ai/ipc.ts", "src/main/preload.ts", "src/shared/ipc.ts", "src/shared/ai-contracts.ts",
  "src/renderer/AiGenerationPlanPanel.tsx", "src/renderer/AiGenerationMaterialPreview.tsx", "src/renderer/ai-director.css", "tests/ai-generation-material-preview.test.ts", "tests/ai-generation-material-preview-ui.test.ts", "tests/ai-generation-material-preview-ipc.test.ts", "tests/fixtures/ai-media.json",
  "dist-electron/main/ai/generation-plan.js", "dist-electron/main/ai/workspace.js", "dist-electron/main/ai/media.js", "dist-electron/main/ai/image-worker.js", "dist-electron/main/ai/ipc.js", "dist-electron/main/preload.js", "dist-electron/shared/ipc.js", "dist/index.html",
  "node_modules/better-sqlite3/prebuilds/win32-x64.node", "vendor/media-tools/win32-x64/manifest.json", "vendor/media-tools/win32-x64/ffmpeg.exe", "vendor/media-tools/win32-x64/ffprobe.exe",
  ...fs.readdirSync(path.join(repo, "dist/assets")).filter(name => /\.(js|css)$/.test(name)).map(name => `dist/assets/${name}`)];
const screenshots = [], checks = []; let before;
const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" }; for (const key of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[key]) env[key] = process.env[key];
let application, child, exited, nativeExit, output = "", closed = false, shutdown = false, failure, report;
try {
  before = fileHashes(repo, files);
  await sharp({ create: { width: 720, height: 1280, channels: 3, background: "#387c98" } }).composite([{ input: Buffer.from('<svg width="720" height="1280"><circle cx="360" cy="320" r="145" fill="#eac099"/><rect x="165" y="490" width="390" height="650" rx="120" fill="#d2e8de"/></svg>') }]).png().toFile(path.join(content, "参考.png"));
  const fixtures = JSON.parse(fs.readFileSync(path.join(repo, "tests/fixtures/ai-media.json"), "utf8")); fs.writeFileSync(path.join(content, "动作.mp4"), Buffer.from(fixtures.portraitAudio1, "base64"));
  const wav = Buffer.alloc(44 + 32000); wav.write("RIFF"); wav.writeUInt32LE(wav.length - 8, 4); wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(16000, 24); wav.writeUInt32LE(32000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(32000, 40); fs.writeFileSync(path.join(content, "声音.wav"), wav);
  const originals = fileHashes(content, fs.readdirSync(content));
  application = await electron.launch({ args: [path.join(repo, "scripts/fixtures/ai-plan-material-preview.cjs"), repo, temporary], cwd: temporary, env }); child = application.process();
  exited = new Promise(resolve => child.once("close", (code, signal) => { closed = true; resolve({ code, signal }); }));
  const record = chunk => { output = (output + String(chunk)).slice(-32_768); }; child.stdout?.on("data", record); child.stderr?.on("data", record);
  const page = await application.firstWindow(); page.setDefaultTimeout(15_000); const errors = []; page.on("pageerror", error => errors.push(error.message));
  const initial = await waitForSnapshot(() => application.evaluate(() => globalThis.fixture?.initial() ?? null), value => value !== null, { label: "isolated material fixture ready" });
  await page.getByRole("button", { name: "更多", exact: true }).click(); await page.getByRole("button", { name: "AI 导演", exact: true }).click();
  await page.getByRole("textbox", { name: "生成方案提示词", exact: true }).waitFor();
  const stats = () => application.evaluate(() => globalThis.fixture.stats()), open = index => page.getByRole("button", { name: `预览素材${index + 1}`, exact: true }).click();
  const close = () => page.getByRole("button", { name: "关闭素材预览", exact: true }).click(), modal = page.getByRole("dialog");
  assert.equal((await stats()).previewCalls, 0); checks.push("no material reads or media subprocesses before explicit preview");
  for (const [theme, width, height] of [["light", 1200, 900], ["dark", 1040, 700]]) {
    await page.setViewportSize({ width, height }); await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme); await open(0);
    await modal.locator("img").waitFor(); await page.waitForFunction(() => { const image = document.querySelector('.ai-plan-material-preview img'); return image?.complete && image.naturalWidth > 0; });
    const pixels = await modal.locator("img").evaluate(image => ({ width: image.naturalWidth, height: image.naturalHeight, fit: getComputedStyle(image).objectFit }));
    assert.equal(pixels.fit, "contain"); assert.ok(Math.abs(pixels.width / pixels.height - 720 / 1280) < 0.001);
    const bounds = await modal.evaluate(node => { const rect = node.getBoundingClientRect(), close = node.querySelector("button").getBoundingClientRect(); return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, viewportWidth: innerWidth, viewportHeight: innerHeight, closeBottom: close.bottom, focused: node.contains(document.activeElement) }; });
    assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= bounds.viewportWidth && bounds.y + bounds.height <= bounds.viewportHeight && bounds.closeBottom <= bounds.viewportHeight && bounds.focused, JSON.stringify(bounds));
    const readability = await modal.evaluate(node => {
      const canvas = document.createElement("canvas"); canvas.width = canvas.height = 1;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      const rgba = color => { context.clearRect(0, 0, 1, 1); context.fillStyle = color; context.fillRect(0, 0, 1, 1); const value = [...context.getImageData(0, 0, 1, 1).data]; value[3] /= 255; return value; };
      const over = (foreground, background) => foreground.slice(0, 3).map((value, index) => value * foreground[3] + background[index] * (1 - foreground[3]));
      const luminance = color => color.map(value => { const channel = value / 255; return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4; }).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
      const style = getComputedStyle(node.querySelector(".ai-caption")), caption = rgba(style.color), surface = rgba(getComputedStyle(node).backgroundColor);
      caption[3] *= Number(style.opacity);
      const contrast = [[0, 0, 0], [255, 255, 255]].map(behind => { const background = over(surface, behind), foreground = over(caption, background), a = luminance(background), b = luminance(foreground); return (Math.max(a, b) + .05) / (Math.min(a, b) + .05); });
      const button = node.querySelector("button"), rect = button.getBoundingClientRect();
      return { minimumCaptionContrast: Math.min(...contrast), buttonWidth: rect.width, buttonHeight: rect.height, buttonRadius: getComputedStyle(button).borderRadius };
    });
    assert.ok(readability.minimumCaptionContrast >= 4.5, JSON.stringify(readability));
    assert.ok(readability.buttonWidth >= 40 && readability.buttonHeight >= 40 && readability.buttonRadius === "50%", JSON.stringify(readability));
    await page.keyboard.press("Tab");
    const keyboardClose = await modal.locator("button").evaluate(button => ({ focused: button === document.activeElement, outline: parseFloat(getComputedStyle(button).outlineWidth) }));
    assert.ok(keyboardClose.focused && keyboardClose.outline >= 2, JSON.stringify(keyboardClose));
    await page.evaluate(async () => { await document.fonts.ready; await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))); });
    const file = path.join(archive.directory, `material-preview-${theme}.png`), screenshot = await page.screenshot({ animations: "disabled" });
    const imageBounds = await modal.locator("img").boundingBox(); assert.ok(imageBounds);
    const pixel = await sharp(screenshot).extract({ left: Math.floor(imageBounds.x + 10), top: Math.floor(imageBounds.y + 10), width: 1, height: 1 }).removeAlpha().raw().toBuffer();
    assert.ok([56, 124, 152].every((value, index) => Math.abs(pixel[index] - value) <= 8), `Screenshot does not contain the rendered synthetic reference: ${[...pixel]}`);
    fs.writeFileSync(file, screenshot); screenshots.push({ file, sha256: sha256(screenshot), theme, bounds, readability, keyboardClose, referencePixel: [...pixel] });
    await page.emulateMedia({ contrast: "more" });
    const accessible = await modal.evaluate(node => { const panel = getComputedStyle(node), caption = getComputedStyle(node.querySelector(".ai-caption")); return { opacity: caption.opacity, backdropFilter: panel.backdropFilter, background: panel.backgroundColor }; });
    assert.equal(accessible.opacity, "1"); assert.equal(accessible.backdropFilter, "none");
    await page.emulateMedia({ contrast: "no-preference" }); await close();
  }
  checks.push("actual image worker decodes a portrait without cropping; fixed viewport modal fits light and small dark windows");
  checks.push("both themes provide at least 4.5:1 caption contrast over either extreme backdrop, a 40px round close target, keyboard focus and high-contrast fallback");
  await open(1); await modal.locator("img").waitFor(); await page.waitForFunction(() => { const image = document.querySelector('.ai-plan-material-preview img'); return image?.complete && image.naturalWidth > 0; }); assert.ok((await modal.textContent()).includes("视频第一张解码画面"));
  const video = await modal.locator("img").evaluate(image => ({ width: image.naturalWidth, height: image.naturalHeight })); assert.ok(Math.abs(video.width / video.height - 180 / 320) < 0.01);
  await close(); await open(2); await modal.getByText("仅查看规格，未播放、转写或分析声音。", { exact: true }).waitFor();
  assert.ok((await modal.textContent()).includes("1.0 秒")); assert.equal(await modal.locator("img,video,audio").count(), 0); await close();
  checks.push("real pinned FFprobe/FFmpeg decode the video first frame and audio metadata, without playback, transcription or audit");
  await application.evaluate(() => globalThis.fixture.holdImage()); await open(0);
  await waitForSnapshot(stats, value => value.heldImage && value.pendingPreviews === 1, { label: "actual pending material preview" });
  const next = await application.evaluate(() => globalThis.fixture.push()); await modal.waitFor({ state: "detached" });
  await application.evaluate(() => globalThis.fixture.releaseImage()); await waitForSnapshot(stats, value => value.pendingPreviews === 0, { label: "cancelled material preview settled" });
  assert.equal(await modal.count(), 0); assert.equal(await page.getByRole("textbox", { name: "生成方案提示词", exact: true }).inputValue(), next.manifest.prompt);
  checks.push("new plan closes and cancels the exact pending read; a late reply cannot reopen or overwrite the new plan");
  const refused = await page.evaluate(async id => { try { await window.xinying.ai.previewGenerationMaterial(id, { requestId: crypto.randomUUID(), revision: 1, materialIndex: 0 }); return false; } catch { return true; } }, initial.id); assert.equal(refused, true);
  await page.getByRole("button", { name: "下移素材1", exact: true }).click(); assert.equal(await page.getByRole("button", { name: "预览素材1", exact: true }).isDisabled(), true);
  checks.push("stale revisions and unsaved reordered indices cannot read a different material under an old approval");
  const final = await stats(); assert.deepEqual(final.workbench, initial.workbench); assert.equal(final.references, 0); assert.equal(final.jobs, 0);
  assert.equal(final.network, 0); assert.equal(final.rejectedProcesses, 0); assert.equal(final.generationAttempts, 0); assert.equal(final.activeProcesses, 0); assert.equal(final.pendingPreviews, 0);
  assert.equal(final.grant.cloudAnalysis, false); assert.equal(final.grant.platformUpload, false); assert.equal(final.previewCalls, 6); assert.equal(final.mediaProcesses.length, 3);
  assert.ok(final.mediaProcesses.every(item => item.closed && item.code === 0 && item.signal === null)); assert.deepEqual(errors, []); assertFileHashes(content, originals);
  const reopened = await application.evaluate(() => globalThis.fixture.shutdown()); shutdown = true; assert.deepEqual(reopened, final.plan);
  await application.close(); nativeExit = await exited; assert.deepEqual(nativeExit, { code: 0, signal: null });
  report = { scope: "actual compiled renderer, sandbox preload, trusted IPC, plan and workspace checks, image worker, pinned FFmpeg/FFprobe and SQLite reopen; isolated synthetic files only", checks, screenshots, buildHashes: before, stats: final,
    originalFilesUnchanged: true, sqliteReopened: true, productionMainStarted: false, liveModelVerified: false, livePlatformVerified: false, installedAppVerified: false, macVerified: false };
} catch (error) { failure = error; }
finally {
  if (application && !closed) {
    if (!shutdown) await application.evaluate(async () => { await globalThis.fixture?.shutdown(); }).catch(error => { failure ??= error; });
    await application.close().catch(error => { failure ??= error; });
  }
}
if (exited) { nativeExit = await exited; if (nativeExit.code !== 0 || nativeExit.signal) failure ??= Error(`Native fixture exit: ${JSON.stringify(nativeExit)}`); }
if (!failure) try { assertFileHashes(repo, before); } catch (error) { failure = error; }
if (failure) { archive.attempt({ status: "failed", error: String(failure.stack ?? failure), output, nativeExit }); throw failure; }
report.verifiedAt = new Date().toISOString(); report.nativeExit = nativeExit;
const reportSha256 = archive.report(report); archive.attempt({ status: "passed", reportSha256, nativeExit });
process.stdout.write(`${JSON.stringify({ attemptId, reportPath: archive.reportFile, reportSha256, temporary, stats: { previewCalls: report.stats.previewCalls, mediaProcesses: report.stats.mediaProcesses, runtime: report.stats.runtime }, checks, screenshots, nativeExit }, null, 2)}\n`);
