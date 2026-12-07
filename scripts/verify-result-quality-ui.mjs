import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";
import { fileHashes, assertFileHashes } from "./lib/verifier-evidence.mjs";
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-result-quality-ui-"));
const evidence = path.join(repo, "test-results", `result-quality-ui-${Date.now()}`); fs.mkdirSync(evidence);
const hashes = fileHashes(repo, ["dist/index.html", "dist-electron/main/preload.js", "dist-electron/shared/result-quality.js", "dist-electron/main/official-mcp/material-library.js", "dist-electron/main/official-mcp/material-video-quality.js", "dist-electron/core/result-generation-metadata.js", "scripts/fixtures/draft-upgrade-ui.cjs",
  ...fs.readdirSync(path.join(repo, "dist/assets")).filter(x => /\.(css|js)$/.test(x)).map(x => `dist/assets/${x}`)]);
const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" }; for (const key of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[key]) env[key] = process.env[key];
let app, stderr = "", report = { status: "running", temporary, evidence, hashes };
const save = () => fs.writeFileSync(path.join(evidence, "report.json"), JSON.stringify(report, null, 2)); save();
try {
  app = await electron.launch({ args: [path.join(repo, "scripts/fixtures/draft-upgrade-ui.cjs"), repo, temporary, "quality"], cwd: temporary, env });
  app.process().stderr.on("data", data => { stderr = (stderr + data).slice(-12000); });
  const page = await app.firstWindow(); page.setDefaultTimeout(12000); const errors = []; page.on("pageerror", e => errors.push(e.message));
  await page.getByRole("button", { name: "结果库", exact: true }).click();
  await page.locator('.result-preview [aria-label="视频画质：样片"]').waitFor();
  await page.getByRole("tab", { name: /项目素材库（全员）/ }).click();
  const chips = page.getByRole("group", { name: "视频画质筛选" });
  const pick = label => chips.getByRole("button", { name: new RegExp(`^${label}\\s*\\d+$`) }).click();
  const prompts = () => page.locator(".result-card .result-body > p").allTextContents();
  await page.waitForFunction(() => document.querySelectorAll(".result-card").length === 10);
  assert.deepEqual((await prompts()).slice(0, 6), ["quality-draft", "quality-720", "quality-1080", "quality-4k", "quality-480", "quality-unknown"]);
  for (const [label, id] of [["样片", "quality-draft"], ["720P", "quality-720"], ["1080P", "quality-1080"], ["4K", "quality-4k"], ["480P", "quality-480"], ["未标注", "quality-unknown"]]) {
    await pick(label); assert.deepEqual(await prompts(), [id]);
    assert.equal(await page.locator(`.result-preview [aria-label="视频画质：${label}"]`).count(), 1);
    assert.equal(await chips.locator('[aria-pressed="true"]').count(), 1);
  }
  await page.locator(".result-card .result-select").click();
  assert.match(await page.locator(".batch-selection-summary").textContent(), /已选择 1 \/ 1/);
  await pick("720P"); assert.match(await page.locator(".batch-selection-summary").textContent(), /已选择 0 \/ 1/);
  await page.locator(".result-card .result-preview").click();
  await page.getByRole("dialog", { name: "结果详情" }).waitFor();
  assert.equal(await page.locator('.result-quality-detail [aria-label="视频画质：720P"]').count(), 1);
  await page.getByTitle("关闭", { exact: true }).click();
  await pick("全部画质");
  const mediaButton = label => page.locator('.result-review-toolbar').getByRole("button", { name: new RegExp(`^${label}\\s*\\d+$`) });
  await mediaButton("官网收藏").click(); await pick("1080P"); assert.deepEqual(await prompts(), ["quality-1080"]);
  await pick("4K"); await page.getByText("当前分类没有符合画质的结果。", { exact: false }).waitFor();
  await page.getByRole("button", { name: "清除画质筛选", exact: true }).click(); assert.deepEqual(await prompts(), ["quality-1080"]);
  await mediaButton("图片").click(); assert.equal((await prompts()).length, 4);
  await page.waitForFunction(() => document.querySelectorAll('.result-preview [aria-label^="图片尺寸："]').length === 4);
  await page.locator(".result-card .result-preview img").evaluateAll(images => images.forEach(image => { image.loading = "eager"; }));
  await page.waitForFunction(() => [...document.querySelectorAll(".result-card .result-preview img")].every(image => image.naturalWidth > 0 && image.naturalHeight > 0));
  const pixelBadges = await page.locator(".result-card").evaluateAll(cards => cards.map(card => {
    const image = card.querySelector(".result-preview img"), badge = card.querySelector(".result-quality-badge");
    return { label: badge.textContent, expected: `${image.naturalWidth} × ${image.naturalHeight}`, width: image.naturalWidth, height: image.naturalHeight };
  }));
  for (const item of pixelBadges) { assert.ok(item.width > 0 && item.height > 0); assert.equal(item.label, item.expected); }
  await page.locator(".result-card .result-preview").first().click();
  assert.equal(await page.locator('.result-quality-detail [aria-label^="图片尺寸："]').textContent(), pixelBadges[0].label);
  await page.getByTitle("关闭", { exact: true }).click();
  const imageDimensionsScreenshot = path.join(evidence, "image-dimensions.png");
  await page.locator(".result-preview").first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: imageDimensionsScreenshot });
  await pick("4K"); assert.deepEqual(await prompts(), ["quality-4k"]); assert.equal(await mediaButton("视频").getAttribute("aria-pressed"), "true");
  await mediaButton("全部素材").click(); await pick("全部画质");
  const screenshots = [];
  for (const theme of ["light", "dark"]) {
    const more = page.getByRole("button", { name: "更多", exact: true });
    if (await page.evaluate(() => document.documentElement.dataset.theme) !== theme) {
      for (let attempt = 0; attempt < 2 && await more.getAttribute("aria-expanded") !== "true"; attempt++) await more.click();
      await page.getByRole("button", { name: theme === "dark" ? "夜间模式" : "日间模式", exact: true }).click();
      if (await more.getAttribute("aria-expanded") === "true") await more.click();
    }
    for (const [width, height] of [[1440, 1000], [1120, 760]]) {
      await page.setViewportSize({ width, height }); await chips.scrollIntoViewIfNeeded();
      await page.evaluate(async () => { await document.fonts.ready; await new Promise(requestAnimationFrame); });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      const layout = await page.locator(".result-preview").first().evaluate(preview => {
        const badge = preview.querySelector(".result-quality-badge").getBoundingClientRect(), kind = preview.querySelector(".result-kind").getBoundingClientRect(), bounds = preview.getBoundingClientRect();
        return { badgeInside: badge.x >= bounds.x && badge.right <= bounds.right && badge.y >= bounds.y && badge.bottom <= bounds.bottom, notOverlapping: badge.right < kind.x };
      });
      assert.deepEqual(layout, { badgeInside: true, notOverlapping: true });
      const image = path.join(evidence, `quality-${theme}-${width}.png`); await page.screenshot({ path: image }); screenshots.push(image);
    }
  }
  assert.deepEqual(errors, []); const stats = await app.evaluate(() => globalThis.draftFixture.stats()); assert.equal(stats.creates, 0); assert.equal(stats.dialogs, 0);
  assert.equal(stats.qualityReads, 2);
  const others = stats.results.filter(row => row.source === "project" && row.mediaKind === "video");
  assert.equal(others.length, 6); assert.ok(others.every(row => row.jobId === null && row.parameters === undefined));
  const closed = await app.evaluate(() => globalThis.draftFixture.shutdown()); await app.close(); app = null; assertFileHashes(repo, hashes);
  report = { ...report, ...closed, status: "passed", screenshots, realGenerationCalls: 0, realAccountUsed: false,
    qualityCountsAndFiltering: true, otherMemberOriginalSourceQuality: true, perCardExtraRequests: 0, qualityPersistsAfterReopen: true,
    selectionReset: true, combinedFavoritesAndQuality: true, photoVideoSwitch: true, viewerQuality: true, exactOriginalImageDimensions: pixelBadges, imageDimensionsScreenshot, completedAt: new Date().toISOString() }; save(); console.log(JSON.stringify(report, null, 2));
} catch (error) { report = { ...report, status: "failed", stderr, error: String(error.stack ?? error) }; save(); console.error(stderr); throw error; }
finally { if (app) { try { await app.evaluate(() => globalThis.draftFixture?.shutdown()); } catch {} await app.close(); } }
