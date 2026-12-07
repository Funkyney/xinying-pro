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

assert.ok(process.argv.length === 2 || process.argv.length === 3 && process.argv[2] === "--aliases");
const aliases = process.argv[2] === "--aliases";
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), attemptId = randomUUID(), startedAt = new Date().toISOString();
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-plan-reference-sync-")), content = path.join(temporary, "content"); fs.mkdirSync(content);
const archive = createAttemptArchive(repo, "ai-plan-reference-sync", { attemptId, startedAt, temporary }); archive.attempt({ status: "running" });
const files = ["scripts/fixtures/ai-plan-reference-sync.cjs", "scripts/verify-ai-plan-reference-sync.mjs", "scripts/lib/verifier-evidence.mjs", "scripts/lib/wait-for-snapshot.mjs",
  "src/shared/ai-plan-references.ts", "src/shared/media.ts", "src/shared/ai-contracts.ts", "src/renderer/AiGenerationPlanPanel.tsx", "src/renderer/ai-director.css",
  "src/main/ai/generation-plan.ts", "src/main/ai/ipc.ts", "src/main/preload.ts", "tests/ai-plan-references.test.ts", "tests/ai-plan-reference-sync-ui.test.ts", "tests/ai-generation-plan-ui.test.ts", "tests/fixtures/ai-media.json",
  "dist-electron/shared/ai-plan-references.js", "dist-electron/shared/media.js", "dist-electron/main/ai/generation-plan.js", "dist-electron/main/ai/ipc.js", "dist-electron/main/preload.js", "dist/index.html",
  "node_modules/better-sqlite3/prebuilds/win32-x64.node", ...fs.readdirSync(path.join(repo, "dist/assets")).filter(name => /\.(js|css)$/.test(name)).map(name => `dist/assets/${name}`)];
const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" }; for (const key of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[key]) env[key] = process.env[key];
const screenshots = [], checks = []; let application, child, exited, nativeExit, before, output = "", closed = false, shutdown = false, failure, report;
try {
  before = fileHashes(repo, files);
  for (const [name, background] of [["产品.png", "#396a9e"], ["场景.png", "#608f73"]]) await sharp({ create: { width: 360, height: 640, channels: 3, background } }).png().toFile(path.join(content, name));
  const fixtures = JSON.parse(fs.readFileSync(path.join(repo, "tests/fixtures/ai-media.json"), "utf8")); fs.writeFileSync(path.join(content, "动作.mp4"), Buffer.from(fixtures.portraitAudio1, "base64"));
  const wav = Buffer.alloc(44 + 32000); wav.write("RIFF"); wav.writeUInt32LE(wav.length - 8, 4); wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(16000, 24); wav.writeUInt32LE(32000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(32000, 40); fs.writeFileSync(path.join(content, "声音.wav"), wav);
  const originals = fileHashes(content, fs.readdirSync(content));
  application = await electron.launch({ args: [path.join(repo, "scripts/fixtures/ai-plan-reference-sync.cjs"), repo, temporary, ...(aliases ? ["--aliases"] : [])], cwd: temporary, env }); child = application.process();
  exited = new Promise(resolve => child.once("close", (code, signal) => { closed = true; resolve({ code, signal }); }));
  const record = chunk => { output = (output + String(chunk)).slice(-32_768); }; child.stdout?.on("data", record); child.stderr?.on("data", record);
  const page = await application.firstWindow(); page.setDefaultTimeout(15_000); const errors = []; page.on("pageerror", error => errors.push(error.message));
  const initial = await waitForSnapshot(() => application.evaluate(() => globalThis.fixture?.initial() ?? null), value => value !== null, { label: "isolated reference-sync fixture ready" });
  const stats = () => application.evaluate(() => globalThis.fixture.stats());
  const editor = page.getByRole("textbox", { name: "生成方案提示词", exact: true }), preview = page.getByRole("region", { name: "引用编号同步预览", exact: true });
  const openDirector = async () => {
    if (!await editor.isVisible()) { await page.getByRole("button", { name: "更多", exact: true }).click(); await page.getByRole("button", { name: "AI 导演", exact: true }).click(); }
    await editor.waitFor();
  };
  const cache = () => page.evaluate(id => JSON.parse(localStorage.getItem(`xinying:ai-plan-draft:v1:${id}`) ?? "null"), initial.id);
  const move = async () => {
    const thumbnail = page.getByRole("button", { name: "预览素材1", exact: true });
    await waitForSnapshot(() => thumbnail.isDisabled(), disabled => !disabled, { label: "material editor idle after asynchronous Save" });
    const previous = JSON.stringify((await cache())?.input.materials ?? (await stats()).plan.manifest.materials);
    await thumbnail.focus(); await page.keyboard.press("ArrowRight");
    await waitForSnapshot(cache, value => Boolean(value && JSON.stringify(value.input.materials) !== previous), { label: "keyboard reorder persisted in recovery draft" });
  }, open = () => page.getByRole("button", { name: "预览同步引用编号", exact: true }).click();
  const expected = initial.plan.manifest.prompt.replace(/@(图|图片|Image)([12])/g, (_tag, kind, index) => `@${kind}${index === "1" ? "2" : "1"}`);
  await openDirector(); assert.equal(await stats().then(value => value.saves), 0); await move();
  assert.equal((await cache()).input.prompt, initial.plan.manifest.prompt); assert.deepEqual((await stats()).plan, initial.plan);
  checks.push("reordering preserves the exact saved prompt, BOM/CRLF, backend plan and original workbench until confirmation");
  for (const [theme, width, height] of [["light", 1200, 900], ["dark", 1040, 700]]) {
    await page.setViewportSize({ width, height }); await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme); await open();
    assert.equal(await preview.locator("pre").textContent(), expected); assert.equal(await preview.getByRole("listitem").count(), 2);
    const cached = await cache(); assert.equal(cached.input.prompt, initial.plan.manifest.prompt); assert.equal((await stats()).saves, 0);
    await preview.scrollIntoViewIfNeeded();
    // A tall preview cannot fit as one block in a small window. Scroll its
    // actions using the production sidebar's scroll padding; width alone
    // cannot prove they are not hidden behind the sticky Save/Generate bar.
    await preview.locator("footer").evaluate(node => node.scrollIntoView({ block: "end", inline: "nearest", behavior: "instant" }));
    await page.evaluate(async () => { await document.fonts.ready; await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))); });
    const bounds = await preview.evaluate(node => {
      const rect = node.getBoundingClientRect(), sidebar = node.closest(".ai-plan-sidebar").getBoundingClientRect(), sticky = node.closest(".ai-generation-plan").querySelector(".ai-plan-actions").getBoundingClientRect();
      const actions = [...node.querySelectorAll("button")].map(button => { const item = button.getBoundingClientRect(); return { x: item.x, y: item.y, width: item.width, right: item.right, bottom: item.bottom, height: item.height }; });
      return { x: rect.x, width: rect.width, right: rect.right, viewport: innerWidth, sidebarTop: sidebar.top, stickyTop: sticky.top, scrollWidth: node.scrollWidth, clientWidth: node.clientWidth, actions };
    });
    assert.ok(bounds.x >= 0 && bounds.right <= bounds.viewport && bounds.scrollWidth <= bounds.clientWidth + 1, JSON.stringify(bounds));
    assert.ok(bounds.actions.every(item => item.x >= 0 && item.right <= bounds.viewport && item.height >= 36 && item.y >= bounds.sidebarTop && item.bottom <= bounds.stickyTop - 4), JSON.stringify(bounds));
    const readability = await preview.locator(".ai-caption").evaluate(node => {
      const style = getComputedStyle(node); return { opacity: Number(style.opacity), fontSize: parseFloat(style.fontSize), color: style.color };
    });
    assert.ok(readability.opacity >= .85 && readability.fontSize >= 13, JSON.stringify(readability));
    const screenshot = await page.screenshot({ animations: "disabled" }), file = path.join(archive.directory, `reference-sync-${theme}.png`); fs.writeFileSync(file, screenshot);
    screenshots.push({ theme, file, sha256: sha256(screenshot), bounds, readability });
    await page.emulateMedia({ contrast: "more" }); assert.equal(await preview.locator(".ai-caption").evaluate(node => getComputedStyle(node).opacity), "1"); await page.emulateMedia({ contrast: "no-preference" });
    await page.getByRole("button", { name: "取消同步", exact: true }).click(); await preview.waitFor({ state: "detached" });
    assert.equal(await page.getByRole("button", { name: "预览同步引用编号", exact: true }).evaluate(node => node === document.activeElement), true);
    assert.equal(await page.getByRole("button", { name: "预览同步引用编号", exact: true }).evaluate(node => {
      const rect = node.getBoundingClientRect(), panel = node.closest(".ai-plan-sidebar").getBoundingClientRect(); return rect.top >= panel.top && rect.bottom <= panel.bottom;
    }), true);
    assert.deepEqual(await cache(), cached); assert.equal((await stats()).saves, 0);
  }
  checks.push("light/dark compiled renderer shows an exact, cancellable single-pass swap preview; paths wrap, actions scroll fully above the sticky plan footer and cancellation restores visible focus");
  await open(); await page.getByRole("button", { name: "确认同步编号", exact: true }).click(); await preview.waitFor({ state: "detached" });
  const applied = await cache(); assert.equal(applied.input.prompt, expected); assert.equal((await stats()).saves, 0);
  assert.equal(await editor.evaluate(node => node === document.activeElement), true); assert.equal(await page.getByRole("button", { name: "预览同步引用编号", exact: true }).isDisabled(), true);
  assert.equal(await page.getByRole("button", { name: "填入工作台", exact: true }).isDisabled(), true); assert.equal(await page.getByRole("button", { name: "确认生成", exact: true }).isDisabled(), true);
  await page.reload(); await openDirector(); assert.equal((await cache()).input.prompt, expected);
  assert.equal(await page.getByRole("button", { name: "预览同步引用编号", exact: true }).isDisabled(), true); assert.equal(await preview.count(), 0);
  checks.push("explicit confirmation changes only the recoverable local draft; actual renderer reload does not double-remap or authorize execution");
  await page.getByRole("button", { name: "保存方案", exact: true }).click();
  const saved = await waitForSnapshot(stats, value => value.plan.revision === 2, { label: "trusted IPC saves explicit synchronized proposal" });
  assert.equal(saved.saves, 1); assert.equal(saved.plan.manifest.prompt, expected); await waitForSnapshot(cache, value => value === null, { label: "explicit Save receipt clears only its recovery draft" });
  assert.deepEqual(saved.plan.manifest.materials.map(item => item.path), [initial.plan.manifest.materials[1].path, initial.plan.manifest.materials[0].path, ...initial.plan.manifest.materials.slice(2).map(item => item.path)]);
  assert.equal(saved.plan.manifest.count, initial.plan.manifest.count); assert.deepEqual(saved.plan.manifest.settings, initial.plan.manifest.settings); assert.deepEqual(saved.workbench, initial.workbench);
  checks.push("only explicit Save crosses preload/IPC into the production plan service and SQLite, retaining order, count, settings and untouched workbench");
  await move(); await page.getByRole("button", { name: "保存方案", exact: true }).click();
  const pendingReview = await waitForSnapshot(stats, value => value.plan.revision === 3 && Boolean(value.plan.referenceReview), { label: "unsynchronized Save retains original reference associations" });
  assert.equal(pendingReview.plan.manifest.prompt, expected); assert.equal(pendingReview.saves, 2);
  await waitForSnapshot(cache, value => value === null, { label: "pending review saved locally" });
  await page.reload(); await openDirector();
  assert.equal(await page.getByRole("button", { name: "确认生成", exact: true }).isDisabled(), true);
  assert.equal(await page.getByRole("button", { name: "填入工作台", exact: true }).isDisabled(), true);
  await page.getByRole("button", { name: "已逐项核对，确认当前引用", exact: true }).click();
  await waitForSnapshot(stats, value => value.plan.revision === 4 && !value.plan.referenceReview, { label: "human-only version-bound reference acknowledgment" });
  checks.push("saving an unresolved reorder cannot erase its reference review; renderer reload retains the block until explicit human IPC acknowledgment without upload or generation");
  await move(); await open(); assert.equal(await preview.locator("pre").textContent(), initial.plan.manifest.prompt);
  const pushed = await application.evaluate(() => globalThis.fixture.push()); await preview.waitFor({ state: "detached" });
  assert.equal(await page.getByRole("button", { name: "预览同步引用编号", exact: true }).isDisabled(), true); assert.equal((await cache()).input.prompt, expected);
  await page.getByRole("button", { name: "载入最新方案（放弃本地修改）", exact: true }).click();
  assert.equal(await editor.inputValue(), pushed.manifest.prompt); assert.equal(await cache(), null);
  checks.push("a new persisted baseline supports a second reorder, while a conflicting newer proposal discards its preview and keeps local text until explicit reload");
  const final = await stats(); assert.equal(final.saves, 3); assert.equal(final.network, 0); assert.equal(final.rejectedProcesses, 0); assert.equal(final.generationAttempts, 0); assert.equal(final.jobs, 0); assert.equal(final.references, 0);
  assert.equal(final.grant.cloudAnalysis, false); assert.equal(final.grant.platformUpload, false); assert.deepEqual(final.workbench, initial.workbench); assert.deepEqual(errors, []); assertFileHashes(content, originals);
  const reopened = await application.evaluate(() => globalThis.fixture.shutdown()); shutdown = true; assert.deepEqual(reopened.plan, final.plan); assert.deepEqual(reopened.workbench, initial.workbench);
  await application.close(); nativeExit = await exited; assert.deepEqual(nativeExit, { code: 0, signal: null });
  report = { scope: "actual compiled renderer, sandbox preload, trusted IPC, production generation-plan save, isolated synthetic mixed-media references, real renderer reload and SQLite reopen", referenceAliases: aliases, checks, screenshots, buildHashes: before, stats: final,
    originalFilesUnchanged: true, sqliteReopened: true, videoThumbnailStub: true, productionMainStarted: false, liveModelVerified: false, livePlatformVerified: false, installedAppVerified: false, macVerified: false };
} catch (error) { failure = error; }
finally {
  if (application && !closed) {
    if (!shutdown) await application.evaluate(async () => { await globalThis.fixture?.shutdown(); }).catch(error => { failure ??= error; });
    await application.close().catch(error => { failure ??= error; });
  }
}
if (exited) { nativeExit = await exited; if (nativeExit.code !== 0 || nativeExit.signal) failure ??= Error(`Native fixture exit: ${JSON.stringify(nativeExit)}`); }
if (!failure) try { assertFileHashes(repo, before); } catch (error) { failure = error; }
if (failure) { archive.attempt({ status: "failed", error: String(failure.stack ?? failure), output, nativeExit, buildHashes: before, screenshots }); throw failure; }
report.verifiedAt = new Date().toISOString(); report.nativeExit = nativeExit;
const reportSha256 = archive.report(report); archive.attempt({ status: "passed", reportSha256, nativeExit });
process.stdout.write(`${JSON.stringify({ attemptId, reportPath: archive.reportFile, reportSha256, temporary, checks, screenshots, nativeExit, stats: { saves: report.stats.saves, runtime: report.stats.runtime } }, null, 2)}\n`);
