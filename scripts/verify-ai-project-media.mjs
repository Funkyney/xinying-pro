import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { _electron as electron } from "playwright-core";
import { waitForSnapshot } from "./lib/wait-for-snapshot.mjs";
import { assertFileHashes, createAttemptArchive, fileHashes, sha256 } from "./lib/verifier-evidence.mjs";

// Fresh synthetic profile only. Never starts production main, an AI engine,
// platform requests, paid generation, or reads installed application data.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), attemptId = randomUUID();
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-project-media-"));
const content = path.join(temporary, "content"); fs.mkdirSync(content);
await sharp({ create: { width: 240, height: 360, channels: 3, background: "#c59a72" } }).png().toFile(path.join(content, "产品参考.png"));
const screenshots = [], reportFile = path.join(repo, "test-results/ai-project-media.json"), attemptFile = path.join(repo, "test-results/ai-project-media-attempt.json"), startedAt = new Date().toISOString();
const archive = createAttemptArchive(repo, "ai-project-media", { attemptId, startedAt, temporary }); archive.attempt({ status: "running" });
const files = ["src/main/ai/project-media.ts", "src/main/ai/result-original.ts", "src/main/ai/service.ts", "src/main/ai/ipc.ts", "src/main/preload.ts", "src/shared/ai-contracts.ts", "src/shared/ipc.ts",
  "src/renderer/AiProjectMediaPicker.tsx", "src/renderer/AiDirectorPage.tsx", "src/renderer/ai-director.css", "scripts/fixtures/ai-project-media.cjs", "scripts/verify-ai-project-media.mjs", "scripts/lib/wait-for-snapshot.mjs", "tests/verifier-snapshot-wait.test.ts", "scripts/lib/verifier-evidence.mjs", "tests/verifier-evidence.test.ts",
  "dist/index.html", "dist-electron/main/ai/project-media.js", "dist-electron/main/ai/result-original.js", "dist-electron/main/ai/service.js", "dist-electron/main/ai/ipc.js", "dist-electron/main/preload.js",
  ...fs.readdirSync(path.join(repo, "dist/assets")).filter(file => /\.(js|css)$/.test(file)).map(file => `dist/assets/${file}`)];
const before = fileHashes(repo, files), env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
let app, exited, failure, evidence, nativeExit, output = "", shutdown = false;
try {
  app = await electron.launch({ args: [path.join(repo, "scripts/fixtures/ai-project-media.cjs"), repo, temporary], cwd: temporary, env });
  const nativeProcess = app.process(); exited = new Promise(resolve => nativeProcess.once("close", (code, signal) => resolve({ code, signal })));
  const record = chunk => { output = (output + String(chunk)).slice(-32_768); }; nativeProcess.stdout?.on("data", record); nativeProcess.stderr?.on("data", record);
  const page = await app.firstWindow(), errors = []; page.setDefaultTimeout(12_000); page.on("pageerror", error => errors.push(error.message));
  await page.getByRole("button", { name: "更多", exact: true }).click(); await page.getByRole("button", { name: "AI 导演", exact: true }).click();
  await page.locator('[title="重命名导演对话"]').filter({ hasText: "已有结果继续创作" }).waitFor();
  const prompt = page.getByLabel("给 AI 导演的消息"), text = "  延续已有成片，保持人物与素材顺序。\n这段导演草稿不得消失。  "; await prompt.fill(text);
  await page.getByLabel("添加对话附件", { exact: true }).click(); await page.getByRole("button", { name: "工作台素材／已有结果", exact: true }).click();
  const picker = page.getByRole("region", { name: "引用项目素材", exact: true }); await picker.getByLabel("选择产品参考.png", { exact: true }).check();
  await picker.getByRole("button", { name: "已有结果", exact: true }).click(); await picker.getByLabel("选择成片原图.png", { exact: true }).check();
  assert.equal(await picker.getByLabel("选择未下载的成片.png", { exact: true }).isDisabled(), true);
  await picker.getByRole("button", { name: "复制并引用 2 项", exact: true }).click();
  await picker.getByRole("button", { name: "复制并引用 2 项", exact: true }).waitFor({ state: "visible" });
  await page.waitForFunction(() => globalThis.xinying && !document.querySelector('.ai-project-media button')?.disabled);
  assert.equal((await app.evaluate(() => globalThis.projectMediaFixture.stats())).pickers, 1);
  assert.equal((await app.evaluate(() => globalThis.projectMediaFixture.stats())).conversation.draftAttachments?.length ?? 0, 0);
  await app.evaluate(() => globalThis.projectMediaFixture.accept());
  await picker.getByRole("button", { name: "复制并引用 2 项", exact: true }).click();
  await picker.getByText("已复制原件并加入对话附件；尚未发送给模型，未上传心影或生成。", { exact: true }).waitFor();
  assert.equal(await prompt.inputValue(), text);
  const stats = await app.evaluate(() => globalThis.projectMediaFixture.stats());
  assert.equal(stats.conversation.draftAttachments.length, 2); assert.equal(stats.copiesInWorkspace, true); assert.equal(stats.pickers, 2);
  assert.deepEqual(stats.copyHashes, [stats.originalHashes[0], stats.originalHashes[1]]); assert.equal(stats.conversation.workspace.cloudAnalysis, false); assert.equal(stats.conversation.workspace.platformUpload, false);
  assert.deepEqual([stats.network, stats.subprocesses, stats.generationAttempts, stats.jobs], [0, 0, 0, 0]);
  // The result catalog itself never downloads. A cancelled native destination
  // chooser causes zero synthetic requests; an explicit stalled download can
  // be stopped through the production preload/IPC and leaves no attachment.
  const download = picker.getByRole("button", { name: "下载并引用远程成片原图.png", exact: true });
  assert.equal(stats.downloadRequests, 0); await app.evaluate(() => globalThis.projectMediaFixture.reject()); await download.click();
  await page.waitForFunction(() => !document.querySelector('.ai-project-media-search button').disabled);
  assert.equal((await app.evaluate(() => globalThis.projectMediaFixture.stats())).downloadRequests, 0);
  await app.evaluate(() => { globalThis.projectMediaFixture.accept(); globalThis.projectMediaFixture.stall(); }); await download.click();
  await waitForSnapshot(() => page.evaluate(async () => window.xinying.ai.conversation((await window.xinying.ai.conversations())[0].id)),
    view => view.conversation.draftAttachments.length === 2, { label: "unchanged attachments during held download" });
  await picker.getByRole("button", { name: "停止下载", exact: true }).waitFor();
  await assert.doesNotReject(async () => { for (let n = 0; n < 100; n++) { if ((await app.evaluate(() => globalThis.projectMediaFixture.downloadState())).downloadReading) return; await page.waitForTimeout(20); } throw Error("Synthetic reader was not entered"); });
  await picker.getByRole("button", { name: "停止下载", exact: true }).click(); await page.waitForFunction(() => !document.querySelector('.ai-project-media-search button').disabled);
  const stopped = await app.evaluate(() => globalThis.projectMediaFixture.stats()); assert.equal(stopped.downloadRequests, 1); assert.equal(stopped.downloadCancelled, 1); assert.equal(stopped.conversation.draftAttachments.length, 2);
  assert.equal(fs.readdirSync(content).some(name => name.startsWith(".xinying")), false);
  await app.evaluate(() => globalThis.projectMediaFixture.complete()); await download.click();
  await picker.getByText("已下载原件并加入对话附件；结果库原记录未修改，尚未发送给模型，未上传心影或生成。", { exact: true }).waitFor();
  const downloaded = await app.evaluate(() => globalThis.projectMediaFixture.stats());
  assert.equal(downloaded.conversation.draftAttachments.length, 3); assert.equal(downloaded.downloadRequests, 2); assert.equal(downloaded.downloadCancelled, 1);
  assert.equal(downloaded.copyHashes[2], stats.originalHashes[1]); assert.equal(downloaded.resultsUnchanged, true); assert.equal(await prompt.inputValue(), text);
  // The privileged endpoint accepts IDs/tokens only, never a renderer path.
  assert.equal(await page.evaluate(async id => { try { await window.xinying.ai.referenceProjectMedia(id, [{ kind: "result", id: "fixture-result", token: "a".repeat(64), path: "not-allowed" }]); return false; } catch { return true; } }, stats.conversation.id), true);
  for (const [width, height] of [[1440, 1000], [1120, 760]]) {
    await page.setViewportSize({ width, height });
    for (const theme of ["light", "dark"]) {
      if (await page.evaluate(() => document.documentElement.dataset.theme) !== theme) {
        const more = page.getByRole("button", { name: "更多", exact: true }); await more.click();
        await page.getByRole("button", { name: theme === "dark" ? "夜间模式" : "日间模式", exact: true }).click(); await more.click();
      }
      await page.evaluate(async () => { await Promise.all(document.getAnimations().filter(animation => animation.playState === "running" && animation.effect?.getComputedTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => undefined))); await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))); });
      await picker.evaluate(node => { node.parentElement.scrollTop = node.parentElement.scrollHeight; });
      const box = await prompt.evaluate(node => { const rect = node.getBoundingClientRect(); return { x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom, width: rect.width, visible: node.checkVisibility(), topmost: document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) === node, viewportWidth: innerWidth, viewportHeight: innerHeight }; });
      assert.ok(box.visible && box.topmost && box.x >= 0 && box.y >= 0 && box.right <= box.viewportWidth && box.bottom <= box.viewportHeight, JSON.stringify(box));
      const image = path.join(temporary, `project-media-${width}-${theme}.png`); await page.screenshot({ path: image }); screenshots.push(image);
    }
  }
  await picker.getByRole("button", { name: "收起", exact: true }).click();
  const name = stats.conversation.draftAttachments[0].name;
  await page.getByRole("button", { name: `预览附件 ${name}`, exact: true }).click(); await page.locator(".ai-attachment-preview img").waitFor();
  assert.equal(await page.locator(".ai-attachment-preview img").evaluate(image => image.complete && image.naturalWidth > 0), true);
  await page.reload(); await page.getByRole("button", { name: "更多", exact: true }).click(); await page.getByRole("button", { name: "AI 导演", exact: true }).click();
  await page.getByRole("button", { name: `预览附件 ${name}`, exact: true }).waitFor(); assert.equal(await prompt.inputValue(), text);
  const finalStats = await app.evaluate(() => globalThis.projectMediaFixture.stats()); assert.deepEqual([finalStats.network, finalStats.subprocesses, finalStats.generationAttempts, finalStats.jobs], [0, 0, 0, 0]);
  const persistence = await app.evaluate(() => globalThis.projectMediaFixture.shutdown()); shutdown = true; assert.equal(persistence.sqliteReopened, true); assert.equal(persistence.attachments, 3); assert.deepEqual(errors, []);
  evidence = { attemptId, outcome: "passed", verifiedAt: new Date().toISOString(), temporary, screenshots, originalProjectUnchanged: stats.originalProjectUnchanged,
    referencesUnchanged: stats.referencesUnchanged, originalsUnchanged: stats.originalsUnchanged, copied: 2, downloaded: 1, cancelledDownloads: 1, syntheticDownloadRequests: 2, pickers: downloaded.pickers, resultsUnchanged: true, exactOrderAndBytes: true, sqliteReopened: true,
    draftPreserved: true, cloudAnalysis: false, platformUpload: false, network: 0, subprocesses: 0, generationAttempts: 0, jobs: 0, realModel: false, realPlatform: false };
} catch (error) { failure = error; }
finally {
  if (app) {
    if (!shutdown) await app.evaluate(async () => { await globalThis.projectMediaFixture?.shutdown(); }).catch(error => { failure ??= error; });
    await app.close().catch(error => { failure ??= error; }); nativeExit = await exited;
    if (nativeExit.code !== 0 || nativeExit.signal) failure ??= Error(`Native fixture exit: ${JSON.stringify(nativeExit)}`);
    if (evidence) evidence.nativeExit = nativeExit;
  }
}
if (!failure) try { assertFileHashes(repo, before); } catch (error) { failure = error; }
if (failure) { archive.attempt({ status: "failed", error: String(failure.stack ?? failure), nativeExit, output }); throw failure; }
evidence.hashes = before; evidence.verifiedAt = new Date().toISOString(); evidence.screenshotHashes = Object.fromEntries(screenshots.map(file => [file, sha256(fs.readFileSync(file))]));
const reportSha256 = archive.report(evidence); archive.attempt({ status: "passed", reportSha256, nativeExit });
console.log(JSON.stringify({ ...evidence, reportFile }, null, 2));
