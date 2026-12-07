import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { _electron as electron } from "playwright-core";
import { waitForSnapshot } from "./lib/wait-for-snapshot.mjs";
import { assertFileHashes, createAttemptArchive, fileHashes } from "./lib/verifier-evidence.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-plan-thumbnails-")), content = path.join(temporary, "content"); fs.mkdirSync(content);
const archive = createAttemptArchive(repo, "ai-plan-thumbnails", { attemptId: randomUUID(), startedAt: new Date().toISOString(), temporary });
archive.attempt({ status: "running" });
const sourceHashes = fileHashes(repo, ["src/renderer/AiGenerationPlanPanel.tsx", "src/renderer/AiPlanMaterialThumbnail.tsx", "src/renderer/AiPlanSortableMaterial.tsx", "src/renderer/AiGenerationMaterialPreview.tsx", "src/renderer/ai-director.css", "src/main/ai/generation-plan.ts", "src/shared/ai-contracts.ts", "scripts/fixtures/ai-plan-material-preview.cjs", "dist/index.html", "dist-electron/main/ai/generation-plan.js",
  ...fs.readdirSync(path.join(repo, "dist/assets")).filter(file => /\.(js|css)$/.test(file)).map(file => `dist/assets/${file}`)]);
await sharp({ create: { width: 720, height: 1280, channels: 3, background: "#387c98" } }).composite([{ input: Buffer.from('<svg width="720" height="1280"><circle cx="360" cy="320" r="145" fill="#eac099"/><rect x="165" y="490" width="390" height="650" rx="120" fill="#d2e8de"/></svg>') }]).png().toFile(path.join(content, "参考.png"));
await sharp({ create: { width: 900, height: 600, channels: 3, background: "#729566" } }).composite([{ input: Buffer.from('<svg width="900" height="600"><circle cx="450" cy="300" r="160" fill="#f1d9a4"/></svg>') }]).png().toFile(path.join(content, "替换.png"));
const media = JSON.parse(fs.readFileSync(path.join(repo, "tests/fixtures/ai-media.json"), "utf8")); fs.writeFileSync(path.join(content, "动作.mp4"), Buffer.from(media.portraitAudio1, "base64"));
const wav = Buffer.alloc(32044); wav.write("RIFF"); wav.writeUInt32LE(wav.length - 8, 4); wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(16000, 24); wav.writeUInt32LE(32000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(32000, 40); fs.writeFileSync(path.join(content, "声音.wav"), wav);
const originals = fileHashes(content, fs.readdirSync(content));
const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" }; for (const key of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[key]) env[key] = process.env[key];
let app, error, shutdown = false, report;
const screenshots = [], checks = [];
try {
  app = await electron.launch({ args: [path.join(repo, "scripts/fixtures/ai-plan-material-preview.cjs"), repo, temporary], cwd: temporary, env });
  const page = await app.firstWindow(); page.setDefaultTimeout(12000); await page.setViewportSize({ width: 1440, height: 1000 });
  const errors = []; page.on("pageerror", value => errors.push(value.message));
  const initial = await waitForSnapshot(() => app.evaluate(() => globalThis.fixture?.initial() ?? null), value => value !== null, { label: "isolated thumbnail fixture" });
  const stats = () => app.evaluate(() => globalThis.fixture.stats());
  await page.getByRole("button", { name: "更多", exact: true }).click(); await page.getByRole("button", { name: "AI 导演", exact: true }).click();
  const panel = page.getByRole("region", { name: "可编辑生成方案", exact: true }), tray = panel.getByRole("list", { name: "生成方案素材", exact: true }); await tray.waitFor();
  const images = tray.locator(".ai-plan-thumbnail img"); await waitForSnapshot(() => images.count(), value => value === 2, { label: "actual image and video thumbnails decoded" });
  assert.equal(await tray.locator("video,audio").count(), 0); assert.equal(await panel.locator('[aria-label$="用途"]').count(), 0);
  assert.equal((await stats()).previewCalls, 0); assert.equal((await stats()).thumbnailCalls, 2);
  checks.push("real image worker and FFmpeg create lazy thumbnails; no full preview, media player, model or platform calls");
  const opacity = item => item.evaluate(node => Number(getComputedStyle(node).opacity));
  for (const [theme, width, height] of [["light", 1440, 1000], ["dark", 1060, 760]]) {
    await page.setViewportSize({ width, height }); await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    await tray.scrollIntoViewIfNeeded(); await page.evaluate(() => { document.activeElement?.blur(); }); await page.mouse.move(400, 80);
    const controls = tray.locator(".ai-plan-material-visual").first();
    await waitForSnapshot(() => opacity(controls.locator(".ai-plan-material-remove")), value => value === 0, { label: "resting controls hidden" });
    const bounds = await tray.locator(".ai-plan-material-visual").evaluateAll(nodes => nodes.map(node => { const rect = node.getBoundingClientRect(); return { width: rect.width, height: rect.height, y: rect.y }; }));
    assert.ok(bounds.every(item => Math.abs(item.width - 112) < 1 && Math.abs(item.height - 112) < 1 && item.y === bounds[0].y));
    const overflow = await tray.evaluate(node => ({ client: node.clientWidth, scroll: node.scrollWidth, sidebar: node.closest(".ai-plan-sidebar").clientWidth, window: document.documentElement.scrollWidth <= innerWidth }));
    assert.ok(overflow.client <= overflow.sidebar && overflow.window);
    await controls.hover(); await waitForSnapshot(() => opacity(controls.locator(".ai-plan-material-remove")), value => value === 1, { label: "hover controls visible" });
    const buttons = await controls.locator(".ai-plan-material-action").evaluateAll(nodes => nodes.map(node => { const rect = node.getBoundingClientRect(); return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }; }));
    assert.ok(buttons[0].x < buttons[1].x && buttons[0].y === buttons[1].y && buttons.every(item => item.width >= 30 && item.height >= 30));
    const file = path.join(archive.directory, `materials-${theme}.png`); await page.screenshot({ path: file, animations: "disabled" }); screenshots.push(file);
    await controls.getByRole("button", { name: "预览素材1", exact: true }).focus(); await page.mouse.move(400, 80);
    assert.equal(await opacity(controls.locator(".ai-plan-material-remove")), 1);
    await page.emulateMedia({ reducedMotion: "reduce", contrast: "more" });
    assert.equal(await controls.locator(".ai-plan-material-remove").evaluate(node => getComputedStyle(node).transitionDuration), "0s");
    await page.emulateMedia({ reducedMotion: "no-preference", contrast: "no-preference" });
  }
  checks.push("equal 112px horizontal tiles in light/dark narrow layouts; hover and keyboard-focus actions, correct corners, contrast and reduced-motion fallback");
  await page.setViewportSize({ width: 1440, height: 1000 });
  const fullPreview = page.locator(".ai-plan-material-preview:visible");
  const open = index => tray.getByRole("button", { name: `预览素材${index}`, exact: true }).click();
  const back = async () => { await page.getByRole("button", { name: "关闭素材预览", exact: true }).click(); await page.getByRole("tab", { name: "生成方案", exact: true }).click(); };
  await open(1); await fullPreview.locator("img").waitFor(); assert.ok((await fullPreview.getAttribute("class")).includes("docked")); assert.equal(await fullPreview.getAttribute("role"), "region"); await back();
  await app.evaluate(() => globalThis.fixture.pick(["替换.png"])); await tray.locator(".ai-plan-material-visual").first().hover(); await tray.getByRole("button", { name: "替换素材1", exact: true }).click();
  await waitForSnapshot(() => tray.locator('[aria-label="素材1路径"]').inputValue(), value => value === path.join(content, "替换.png"), { label: "replacement stays in first slot" });
  assert.equal((await stats()).plan.revision, 1); assert.equal((await stats()).plan.manifest.materials[0].path, initial.plan.manifest.materials[0].path);
  await open(1); await fullPreview.locator("img").waitFor(); assert.ok((await fullPreview.textContent()).includes("未保存的本地草稿")); assert.ok((await fullPreview.textContent()).includes("替换.png")); await back();
  checks.push("thumbnail click opens the right-side preview; replacement is immediately viewable through the exact draft source without saving, uploading or changing the saved plan");
  await tray.locator(".ai-plan-material-visual").nth(2).hover(); await tray.getByRole("button", { name: "移除素材3", exact: true }).click(); assert.equal(await tray.locator(":scope > li").count(), 2);
  await app.evaluate(() => globalThis.fixture.pick(["声音.wav", "参考.png", "替换.png", "参考.png"])); await panel.getByRole("button", { name: "添加本地素材", exact: true }).click();
  await waitForSnapshot(() => tray.locator(":scope > li").count(), value => value === 6, { label: "native add and duplicate references" });
  const overflow = await tray.evaluate(node => ({ client: node.clientWidth, scroll: node.scrollWidth, page: document.documentElement.scrollWidth, window: innerWidth })); assert.ok(overflow.scroll > overflow.client && overflow.page <= overflow.window);
  const thumb = tray.getByRole("button", { name: "预览素材1", exact: true }); await thumb.focus(); await page.keyboard.press("ArrowRight");
  assert.equal(await tray.getByRole("button", { name: "预览素材2", exact: true }).evaluate(node => node === document.activeElement), true);
  await panel.getByRole("button", { name: "保存方案", exact: true }).click();
  await panel.getByRole("alert").waitFor(); assert.ok((await panel.getByRole("alert").textContent()).includes("重复")); assert.equal((await stats()).plan.revision, 1);
  for (const index of [6, 5]) {
    await tray.getByRole("button", { name: `预览素材${index}`, exact: true }).focus();
    await tray.getByRole("button", { name: `移除素材${index}`, exact: true }).click();
  }
  await panel.getByRole("button", { name: "保存方案", exact: true }).click();
  const saved = await waitForSnapshot(stats, value => value.plan.revision === 2, { label: "new order persisted through production IPC" });
  assert.deepEqual(saved.plan.manifest.materials.map(item => path.basename(item.path)), ["动作.mp4", "替换.png", "声音.wav", "参考.png"]);
  assert.equal(saved.plan.manifest.prompt, initial.plan.manifest.prompt); assert.deepEqual(saved.workbench, initial.workbench);
  checks.push("remove never deletes originals; native add, horizontal overflow and keyboard reorder persist exact order and prompt bytes; duplicate sources remain separate editable tiles but cannot bypass existing save validation");
  await page.reload(); await page.getByRole("button", { name: "更多", exact: true }).click(); await page.getByRole("button", { name: "AI 导演", exact: true }).click(); await tray.waitFor();
  assert.deepEqual(await tray.locator("input").evaluateAll(nodes => nodes.map(node => node.value.split(/[\\/]/).at(-1))), ["动作.mp4", "替换.png", "声音.wav", "参考.png"]);
  await waitForSnapshot(stats, value => value.pendingPreviews === 0, { label: "all thumbnail processes settled" });
  const final = await stats(); assert.equal(final.network, 0); assert.equal(final.generationAttempts, 0); assert.equal(final.rejectedProcesses, 0); assert.equal(final.jobs, 0); assert.equal(final.references, 0); assert.deepEqual(errors, []);
  assertFileHashes(content, originals); assertFileHashes(repo, sourceHashes);
  const reopened = await app.evaluate(() => globalThis.fixture.shutdown()); shutdown = true; assert.deepEqual(reopened, final.plan);
  report = { ok: true, checks, screenshots, sourceHashes, originalFilesUnchanged: true, sqliteReopened: true, stats: { thumbnailCalls: final.thumbnailCalls, previewCalls: final.previewCalls, jobs: 0, network: 0 }, scope: "actual isolated Electron renderer/preload/IPC/local decoders/SQLite; synthetic media only, no live model or generation" };
} catch (cause) {
  error = cause;
  if (app) for (const [index, page] of app.windows().entries()) await page.screenshot({ path: path.join(archive.directory, `failure-${index}.png`) }).catch(() => undefined);
} finally {
  if (app) { if (!shutdown) await app.evaluate(() => globalThis.fixture.shutdown()).catch(() => undefined); await app.close(); }
}
if (error) { archive.attempt({ status: "failed", error: String(error.stack ?? error), screenshots }); throw error; }
const reportSha256 = archive.report(report); archive.attempt({ status: "passed", reportSha256 });
process.stdout.write(JSON.stringify({ reportPath: archive.reportFile, checks, screenshots }, null, 2));
