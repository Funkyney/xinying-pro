import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { _electron as electron } from "playwright-core";
import { fileHashes, assertFileHashes } from "./lib/verifier-evidence.mjs";

// Real Electron UI, preload, IPC, core and SQLite. Existing outputs and native
// choices are synthetic; network, AI engines and paid generation are forbidden.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-conversation-media-ui-"));
const content = path.join(temporary, "content"), evidence = path.join(repo, "test-results", `ai-conversation-media-${randomUUID()}`);
fs.mkdirSync(content); fs.mkdirSync(evidence, { recursive: true });
for (const [name, background] of [["reference.png", "#b4d9cb"], ["second.png", "#a2b9dd"]]) await sharp({ create: { width: 960, height: 540, channels: 3, background } }).png().toFile(path.join(content, name));
const hashes = fileHashes(repo, ["src/renderer/AiConversationMedia.tsx", "src/renderer/AiDirectorPage.tsx", "src/renderer/AiChatResultEditor.tsx", "src/main/ai/conversation-media.ts", "src/main/ai/chat-generation-results.ts", "src/main/ai/ipc.ts", "src/main/preload.ts", "src/shared/ipc.ts", "src/renderer/ai-director.css", "scripts/fixtures/ai-chat-delivery.cjs", "scripts/verify-ai-conversation-media.mjs", "dist-electron/main/ai/conversation-media.js", "dist-electron/main/preload.js", "dist/index.html", ...fs.readdirSync(path.join(repo, "dist/assets")).filter(file => /\.(js|css)$/.test(file)).map(file => `dist/assets/${file}`)]);
const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" }; for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
let application, page, closed = false; const screenshots = [], errors = [];
try {
  application = await electron.launch({ args: [path.join(repo, "scripts/fixtures/ai-chat-delivery.cjs"), repo, temporary, "--chat-references", "--chat-reedit", "--conversation-media"], cwd: temporary, env });
  page = await application.firstWindow(); page.setDefaultTimeout(15_000); page.on("pageerror", error => errors.push(error.message));
  const enter = async () => { await page.getByRole("button", { name: "更多", exact: true }).click(); await page.getByRole("button", { name: "AI 导演", exact: true }).click(); await page.getByRole("textbox", { name: "给 AI 导演的消息", exact: true }).waitFor(); };
  await enter(); await application.evaluate(() => globalThis.fixture.begin()); await application.evaluate(() => globalThis.fixture.finish());
  await page.waitForFunction(() => document.querySelectorAll(".ai-chat-result-grid .ai-chat-result").length === 54);
  const history = await application.evaluate(() => globalThis.fixture.seedMediaHistory()); assert.equal(history.hiddenFromLatest, true);
  await page.reload(); await enter();
  const composer = page.getByRole("textbox", { name: "给 AI 导演的消息", exact: true }), draft = "保留这条待发送消息；定位旧结果不应丢稿。"; await composer.fill(draft);
  assert.equal(await page.locator(`.ai-message[data-message-id="${history.deliveryId}"]`).count(), 0);
  await page.getByRole("button", { name: "切换对话素材", exact: true }).click();
  const gallery = page.getByRole("region", { name: "对话素材", exact: true }), cards = gallery.locator(".ai-conversation-media-card");
  await page.waitForFunction(() => document.querySelectorAll(".ai-conversation-media-card").length === 48);
  await page.waitForFunction(() => [...document.querySelectorAll(".ai-conversation-media-cover img")].slice(0, 4).every(img => img.complete && img.naturalWidth > 0));
  const initial = await application.evaluate(() => globalThis.fixture.stats()); assert.equal(initial.network, 0); assert.equal(initial.subprocesses, 0); assert.equal(initial.confirmations, 0);
  // Compact grid, fully visible composer and square thumbnails in both themes.
  for (const [width, height] of [[1440, 1000], [1120, 760]]) {
    await page.setViewportSize({ width, height });
    for (const theme of ["light", "dark"]) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; document.documentElement.style.colorScheme = theme; }, theme);
      await gallery.evaluate(node => { node.closest(".ai-file-sidebar").scrollTop = 0; });
      const dimensions = await gallery.evaluate(node => ({ width: node.clientWidth, scroll: node.scrollWidth, covers: [...node.querySelectorAll(".ai-conversation-media-cover")].slice(0, 4).map(item => { const box = item.getBoundingClientRect(); return { width: box.width, height: box.height }; }) }));
      assert.ok(dimensions.scroll <= dimensions.width + 2, `Gallery overflow at ${width}`); assert.ok(dimensions.covers.every(box => Math.abs(box.width - box.height) < 1));
      assert.ok(await composer.evaluate(node => { const box = node.getBoundingClientRect(); return box.y >= 0 && box.bottom <= innerHeight && node.checkVisibility(); }));
      const file = path.join(evidence, `${width}-${theme}.png`); await page.screenshot({ path: file, animations: "disabled" }); screenshots.push(file);
    }
  }
  await gallery.getByRole("button", { name: "加载更多素材", exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll(".ai-conversation-media-card").length === 54);
  const ids = await cards.evaluateAll(nodes => nodes.map(node => node.querySelector('[aria-label^="查看 "]').getAttribute("aria-label"))); assert.equal(new Set(ids).size, 54);
  await page.evaluate(() => { window.conversationMediaDrag = []; document.addEventListener("drop", event => { if (event.dataTransfer.types.includes("application/x-xinying-chat-image")) window.conversationMediaDrag.push({ trusted: event.isTrusted, types: [...event.dataTransfer.types], payload: JSON.parse(event.dataTransfer.getData("application/x-xinying-chat-image")) }); }, true); });
  await gallery.evaluate(node => { node.closest(".ai-file-sidebar").scrollTop = 0; });
  await cards.first().locator(".ai-conversation-media-cover").dragTo(page.locator(".ai-composer"));
  await page.waitForFunction(() => document.querySelectorAll(".ai-attachment-chip").length === 1);
  const imported = await application.evaluate(() => globalThis.fixture.stats()), attachment = imported.conversation.draftAttachments[0], source = imported.results.find(result => result.id === attachment.generatedResult.resultId);
  const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex"); assert.equal(hash(attachment.path), hash(source.outputPath));
  const drag = await page.evaluate(() => window.conversationMediaDrag); assert.equal(drag.length, 1); assert.equal(drag[0].trusted, true); assert.deepEqual(Object.keys(drag[0].payload).sort(), ["conversationId", "resultId", "submissionId"]);
  await cards.first().getByRole("button", { name: /^定位消息 / }).click();
  await page.locator(`.ai-message[data-message-id="${history.deliveryId}"].ai-message-located`).waitFor();
  assert.equal(await composer.inputValue(), draft); await page.getByRole("button", { name: "返回最新对话", exact: true }).click();
  await page.getByText("历史上下文 180", { exact: true }).waitFor(); assert.equal(await composer.inputValue(), draft);
  // Clicking opens the existing preview with quick-edit; full editor submits
  // through its chat-owned host journal and collects completed outputs here.
  await cards.first().getByRole("button", { name: /^查看 / }).click();
  await page.getByRole("region", { name: "直接修改当前图片" }).waitFor();
  await page.getByRole("tab", { name: "对话素材", exact: true }).click();
  await cards.first().getByRole("button", { name: /^重新编辑 / }).click();
  const editor = page.locator(".ai-chat-result-editor"); await editor.getByRole("textbox", { name: "重新编辑提示词", exact: true }).fill("一张日落海报，简洁构图，不加文字。");
  await editor.getByLabel("独立任务数", { exact: true }).fill("1"); await application.evaluate(() => globalThis.fixture.setEditApproval(true));
  await editor.getByRole("button", { name: "提交生成 1 条", exact: true }).click(); await editor.getByText(/已加入 1 条新任务/).waitFor();
  await application.evaluate(() => globalThis.fixture.finishFullEdit());
  await page.getByRole("tab", { name: "对话素材", exact: true }).click();
  await page.waitForFunction(() => document.querySelector(".ai-conversation-media h2 small")?.textContent === "55");
  const final = await application.evaluate(() => globalThis.fixture.stats()); assert.equal(final.jobs, 2); assert.equal(final.confirmations, 1); assert.equal(final.network, 0); assert.equal(final.subprocesses, 0);
  assert.deepEqual(final.plan, imported.plan); assert.deepEqual(final.conversation.workspace, initial.conversation.workspace); assert.equal(await composer.inputValue(), draft);
  assert.deepEqual(errors, []); assertFileHashes(repo, hashes);
  const persisted = await application.evaluate(() => globalThis.fixture.shutdown()); assert.equal(persisted.conversation.draft, draft);
  await application.close(); closed = true;
  const report = { verifiedAt: new Date().toISOString(), scope: "isolated production Electron renderer/preload/IPC/core/SQLite, synthetic result batches", checks: ["54 old artifacts beyond latest 50 messages", "48-per-page stable grid", "1120/1440px light/dark square layout", "trusted native ID-only drag", "exact original bytes", "old-message location and return preserve draft", "preview and quick-edit panel", "full reedit output joins chat media automatically", "no real model/platform requests"], screenshots, hashes, temporary, network: final.network, subprocesses: final.subprocesses, realGeneration: false };
  fs.writeFileSync(path.join(evidence, "report.json"), JSON.stringify(report, null, 2)); process.stdout.write(JSON.stringify(report, null, 2));
} catch (error) {
  await page?.screenshot({ path: path.join(evidence, "failure.png") }).catch(() => undefined);
  const alerts = await page?.locator('[role="alert"]').allTextContents().catch(() => []); fs.writeFileSync(path.join(evidence, "failure.json"), JSON.stringify({ error: String(error.stack ?? error), temporary, alerts, errors }, null, 2)); throw error;
} finally { if (application && !closed) { await application.evaluate(async () => globalThis.fixture?.shutdown()).catch(() => undefined); await application.close().catch(() => undefined); } }
