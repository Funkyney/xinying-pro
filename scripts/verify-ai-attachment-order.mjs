import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { _electron as electron } from "playwright-core";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), attemptId = randomUUID(), startedAt = new Date().toISOString();
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-attachment-order-")), content = path.join(temporary, "content"); fs.mkdirSync(content);
const evidence = path.join(repo, "test-results"), screenshotDirectory = path.join(evidence, `ai-attachment-order-${attemptId}`); fs.mkdirSync(screenshotDirectory, { recursive: true });
const reportPath = path.join(evidence, "ai-attachment-order.json"), attemptPath = path.join(evidence, "ai-attachment-order-attempt.json");
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const attempt = (status, extra = {}) => { const record = JSON.stringify({ attemptId, startedAt, status, temporary, ...extra }, null, 2); fs.writeFileSync(attemptPath, record); fs.writeFileSync(path.join(screenshotDirectory, "attempt.json"), record); };
const files = ["scripts/fixtures/ai-attachment-order.cjs", "scripts/verify-ai-attachment-order.mjs", "src/main/ai/attachments.ts", "src/main/ai/ipc.ts", "src/main/ai/service.ts", "src/main/ai/store.ts", "src/main/preload.ts", "src/shared/ai-contracts.ts", "src/shared/ipc.ts", "src/renderer/AiChatAttachments.tsx", "src/renderer/AiChatPromptInput.tsx", "src/renderer/AiChatAttachmentThumbnail.tsx", "src/renderer/ai-attachment-mentions.ts", "src/renderer/AiDirectorPage.tsx", "src/renderer/ai-director.css", "tests/ai-attachment-mentions.test.ts", "tests/ai-attachments.test.ts", "tests/ai-attachment-order-ipc.test.ts", "tests/ai-director-ui.test.ts", "dist/index.html", "dist-electron/main/ai/attachments.js", "dist-electron/main/ai/ipc.js", "dist-electron/main/preload.js", "dist-electron/shared/ipc.js",
  ...fs.readdirSync(path.join(repo, "dist/assets")).filter(name => /\.(js|css)$/.test(name)).map(name => `dist/assets/${name}`)];
const bindings = () => Object.fromEntries(files.map(file => [file, hash(fs.readFileSync(path.join(repo, file)))]));
const before = bindings(), originalHashes = {}, checks = [], screenshots = [];
const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
let application, page, child, terminal, closed = false, shutdown = false, output = "";
attempt("running");
try {
  for (const [name, background] of [["first.png", "#b48e67"], ["second.png", "#427c91"]]) await sharp({ create: { width: 80, height: 120, channels: 3, background } }).png().toFile(path.join(content, name));
  fs.writeFileSync(path.join(content, "script.txt"), "\ufeff镜头1：原文、素材身份及顺序不能混淆。\r\n");
  for (const name of fs.readdirSync(content)) originalHashes[name] = hash(fs.readFileSync(path.join(content, name)));
  application = await electron.launch({ args: [path.join(repo, "scripts/fixtures/ai-attachment-order.cjs"), repo, temporary], cwd: temporary, env });
  child = application.process(); terminal = new Promise(resolve => child.once("close", (code, signal) => { closed = true; resolve({ code, signal }); }));
  for (const stream of [child.stdout, child.stderr]) stream?.on("data", chunk => { output = (output + String(chunk)).slice(-32_768); });
  page = await application.firstWindow(); page.setDefaultTimeout(12_000); const errors = []; page.on("pageerror", error => errors.push(error.message));
  const initial = await application.evaluate(() => globalThis.fixture.initial());
  const enter = async () => { await page.getByRole("button", { name: "更多", exact: true }).click(); await page.getByRole("button", { name: "AI 导演", exact: true }).click(); await page.getByLabel("待发送附件", { exact: true }).waitFor(); };
  await enter();
  const pending = page.getByLabel("待发送附件", { exact: true }), ids = initial.attachments.map(item => item.id);
  const order = () => pending.locator(".ai-attachment-chip").evaluateAll(nodes => nodes.map(node => node.dataset.attachmentId));
  const waitOrder = async expected => {
    await page.waitForFunction(expected => JSON.stringify([...document.querySelectorAll('[aria-label="待发送附件"] .ai-attachment-chip')].map(node => node.dataset.attachmentId)) === JSON.stringify(expected), expected);
    await page.waitForFunction(() => document.querySelector('[aria-label="待发送附件"]')?.getAttribute("aria-busy") === "false");
  };
  const waitMotion = () => page.waitForFunction(() => { const node = document.querySelector(".ai-attachment-chip.is-dragging"); return node && Math.abs(new DOMMatrixReadOnly(getComputedStyle(node).transform).m41) > 10; });
  const paint = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.deepEqual(await order(), ids); assert.equal(await page.getByLabel("消息附件", { exact: true }).getByRole("button", { name: /^(拖动|前移|后移)附件/ }).count(), 0);
  const prompt = page.getByRole("textbox", { name: "给 AI 导演的消息", exact: true });
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="待发送附件"] .ai-attachment-thumbnail img').length === 2);
  assert.equal(await page.locator(".ai-attachment-scope, .ai-attachment-permission, .ai-attachment-sort-note").count(), 0);
  assert.deepEqual(await pending.locator(".ai-attachment-reference").allTextContents(), ["@图1", "@图2"]);
  await prompt.fill("使用 @"); await page.getByRole("listbox", { name: "引用已添加素材" }).waitFor();
  await page.keyboard.press("ArrowDown"); assert.match(await page.getByRole("listbox").getByRole("option", { selected: true }).innerText(), /@图2/);
  await page.keyboard.press("Enter"); assert.equal(await prompt.inputValue(), "使用 @图2 "); assert.equal(await prompt.evaluate(node => document.activeElement === node && node.selectionStart === node.value.length), true);
  assert.equal(await page.getByRole("listbox").count(), 0);
  await prompt.fill("保留 @ 后面的字"); await page.keyboard.press("Home"); await page.keyboard.press("ArrowRight"); await page.keyboard.press("ArrowRight"); await page.keyboard.press("ArrowRight"); await page.keyboard.press("ArrowRight");
  await page.getByRole("listbox").waitFor();
  await page.keyboard.press("ArrowUp"); assert.match(await page.getByRole("listbox").getByRole("option", { selected: true }).innerText(), /@content/);
  await page.keyboard.press("ArrowDown"); await page.keyboard.press("Enter"); assert.equal(await prompt.inputValue(), "保留 @图1 后面的字");
  await prompt.fill("@script"); await page.getByRole("listbox").getByRole("option").click(); assert.equal(await prompt.inputValue(), "@script.txt ");
  await prompt.fill("@"); await page.keyboard.press("Escape"); assert.equal(await page.getByRole("listbox").count(), 0); assert.equal(await prompt.inputValue(), "@");
  await prompt.fill(initial.draft ?? "保留提示词与素材身份，不调用模型。");
  checks.push("local image thumbnails use source-version checks; square labeled shelf has no permanent hints; actual up/down/Enter/Escape and filename completion preserve the prompt and caret without sending");
  await page.getByRole("button", { name: "后移附件 first.png", exact: true }).click(); await waitOrder([ids[1], ids[0], ids[2], ids[3]]);
  checks.push("arrow control commits exact native IPC/SQLite permutation; sent-message attachments have no reorder controls");
  const handle = page.getByRole("button", { name: "拖动附件 first.png", exact: true }); await handle.focus();
  await page.keyboard.press("Space"); await page.locator(".ai-attachment-chip.is-dragging").waitFor(); await paint(); await page.keyboard.press("ArrowLeft"); await waitMotion(); await page.keyboard.press("Space"); await waitOrder(ids);
  checks.push("actual keyboard sensor pickup/left/drop preserves identities and saves the exact order");
  await handle.hover(); await paint();
  const firstBox = await page.getByRole("button", { name: "拖动附件 first.png", exact: true }).boundingBox(), secondBox = await page.getByRole("button", { name: "拖动附件 second.png", exact: true }).boundingBox();
  assert.ok(firstBox && secondBox); await page.mouse.move(firstBox.x + firstBox.width / 2, firstBox.y + firstBox.height / 2); await page.mouse.down();
  await page.mouse.move(firstBox.x + firstBox.width / 2 + 8, firstBox.y + firstBox.height / 2); await page.locator(".ai-attachment-chip.is-dragging").waitFor(); await paint();
  await page.mouse.move(secondBox.x + secondBox.width / 2, secondBox.y + secondBox.height / 2, { steps: 12 });
  await page.waitForFunction(id => [...document.querySelectorAll('[role="status"]')].some(node => node.textContent.includes(`moved over droppable area ${id}`)), ids[1]);
  await page.mouse.up(); await waitOrder([ids[1], ids[0], ids[2], ids[3]]);
  checks.push("actual pointer drag follows the handle without preview-click or native file-drop side effects");
  const stable = await order(); await page.getByRole("button", { name: "拖动附件 first.png", exact: true }).focus();
  await page.keyboard.press("Space"); await page.locator(".ai-attachment-chip.is-dragging").waitFor(); await paint(); await page.keyboard.press("ArrowRight"); await waitMotion(); await page.keyboard.press("Escape"); assert.deepEqual(await order(), stable);
  await application.evaluate(() => globalThis.fixture.holdNext()); await page.getByRole("button", { name: "后移附件 first.png", exact: true }).click();
  assert.equal((await application.evaluate(() => globalThis.fixture.stats())).holding, true);
  assert.equal(await page.getByRole("button", { name: "移除附件 first.png", exact: true }).isDisabled(), true);
  const nextText = "  排序等待时继续写的提示词\n不能被旧回执覆盖。  "; await prompt.fill(nextText);
  await application.evaluate(() => globalThis.fixture.release()); await waitOrder([ids[1], ids[2], ids[0], ids[3]]); assert.equal(await prompt.inputValue(), nextText);
  checks.push("Escape cancels sorting; pending receipt disables duplicate edits but never overwrites newly typed text");
  const beforeDrift = await order(), drifted = await application.evaluate(() => globalThis.fixture.drift());
  await page.getByRole("button", { name: "前移附件 first.png", exact: true }).click(); await page.getByText(/附件草稿已变化，请重新查看后排序/).waitFor();
  assert.deepEqual(await order(), beforeDrift); assert.deepEqual((await application.evaluate(() => globalThis.fixture.stats())).conversation.draftAttachments, drifted.draftAttachments);
  checks.push("stale renderer snapshot cannot overwrite externally changed persisted order");
  await page.reload(); await enter(); await waitOrder(drifted.draftAttachments.map(item => item.id)); assert.equal(await prompt.inputValue(), nextText);
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const [width, height] of [[1440, 1000], [1120, 760]]) {
    await page.setViewportSize({ width, height });
    for (const theme of ["light", "dark"]) {
      if (await page.evaluate(() => document.documentElement.dataset.theme) !== theme) {
        const more = page.getByRole("button", { name: "更多", exact: true });
        if (await more.getAttribute("aria-expanded") !== "true") await more.click();
        await page.getByRole("button", { name: theme === "dark" ? "夜间模式" : "日间模式", exact: true }).click();
        if (await more.getAttribute("aria-expanded") === "true") await more.click();
      }
      await pending.evaluate(node => { node.scrollLeft = 0; });
      await page.evaluate(async () => { await document.fonts.ready; await Promise.all(document.getAnimations().filter(animation => animation.playState === "running" && animation.effect?.getComputedTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => undefined))); }); await paint();
      const geometry = await pending.evaluate(node => {
        const box = node.getBoundingClientRect(), composer = document.querySelector(".ai-composer").getBoundingClientRect(), tab = document.querySelector(".global-tabbar").getBoundingClientRect(), handle = node.querySelector(".ai-attachment-handle"), rect = handle.getBoundingClientRect(), hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        return { x: box.x, y: box.y, width: box.width, height: box.height, viewport: innerWidth, composerBottom: composer.bottom, tabTop: tab.top, scrollWidth: node.scrollWidth, clientWidth: node.clientWidth, visible: node.checkVisibility({ checkOpacity: true }), topmostHandle: hit === handle || handle.contains(hit), theme: document.documentElement.dataset.theme, colorScheme: document.documentElement.style.colorScheme };
      });
      assert.ok(geometry.visible && geometry.topmostHandle && geometry.theme === theme && geometry.x >= 0 && geometry.x + geometry.width <= width + 1 && geometry.composerBottom <= geometry.tabTop + 1, JSON.stringify(geometry));
      const tiles = await pending.locator(".ai-attachment-tile").evaluateAll(nodes => nodes.map(node => ({ width: node.clientWidth, height: node.clientHeight })));
      assert.equal(tiles.length, 2); assert.ok(tiles.every(tile => tile.width === tile.height && tile.width >= 72 && tile.width <= 88), JSON.stringify(tiles));
      await prompt.fill("参考 @"); await page.getByRole("listbox").waitFor();
      await page.keyboard.press("ArrowDown");
      const picker = await page.getByRole("listbox").boundingBox(); assert.ok(picker && picker.x >= 0 && picker.y >= 0 && picker.x + picker.width <= width + 1);
      await prompt.hover();
      assert.ok(await pending.locator(".ai-attachment-tile > button:not(.ai-attachment-open)").evaluateAll(nodes => nodes.every(node => getComputedStyle(node).opacity === "0")));
      await paint();
      const screenshot = path.join(screenshotDirectory, `${width}-${theme}.png`), pixels = await application.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
      fs.writeFileSync(screenshot, Buffer.from(pixels, "base64")); screenshots.push({ file: path.relative(repo, screenshot).replaceAll("\\", "/"), sha256: hash(fs.readFileSync(screenshot)), geometry });
      await page.keyboard.press("Escape"); await prompt.fill(nextText);
    }
  }
  const final = await application.evaluate(() => globalThis.fixture.stats());
  assert.equal(final.jobs, 0); assert.equal(final.network, 0); assert.equal(final.subprocesses, 0); assert.equal(final.confirmations, 0); assert.deepEqual(errors, []);
  assert.deepEqual(final.plan, JSON.parse(JSON.stringify(initial.plan))); assert.deepEqual(final.project, initial.project); assert.deepEqual(final.messages[0].attachments, initial.attachments);
  assert.equal(final.conversation.workspace.cloudAnalysis, false); assert.equal(final.conversation.workspace.platformUpload, false);
  for (const [name, digest] of Object.entries(originalHashes)) assert.equal(hash(fs.readFileSync(path.join(content, name))), digest);
  const reopened = await application.evaluate(() => globalThis.fixture.shutdown()); shutdown = true;
  assert.deepEqual(reopened.conversation, final.conversation); assert.deepEqual(reopened.plan, final.plan); assert.deepEqual(reopened.messages, final.messages);
  await application.close(); const exit = await terminal; assert.deepEqual(exit, { code: 0, signal: null }); assert.deepEqual(bindings(), before);
  const report = { attemptId, startedAt, verifiedAt: new Date().toISOString(), scope: "actual compiled renderer/sandbox preload/trusted IPC/SQLite with isolated synthetic data; no production main", checks, screenshots, buildHashes: before, originalHashes, originalsUnchanged: true, sentHistoryUnchanged: true, generationPlanUnchanged: true, workbenchUnchanged: true, sqliteReopened: true,
    stats: { acceptedReorders: final.accepted, jobs: final.jobs, network: final.network, subprocesses: final.subprocesses, confirmations: final.confirmations, runtime: final.runtime }, exit, temporary, liveApiVerified: false, livePlatformVerified: false };
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2)); attempt("passed", { reportSha256: hash(fs.readFileSync(reportPath)) }); process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
} catch (error) {
  let failureState;
  if (application && !closed) {
    failureState = await application.evaluate(() => globalThis.fixture?.stats()).catch(cause => ({ unreadable: String(cause) }));
    if (page && !page.isClosed()) {
      await page.screenshot({ path: path.join(screenshotDirectory, "failure.png") }).catch(() => undefined);
      failureState = { ...failureState, dom: await page.evaluate(() => ({ focus: document.activeElement?.outerHTML, chips: [...document.querySelectorAll('[aria-label="待发送附件"] .ai-attachment-chip')].map(node => ({ html: node.outerHTML, rect: node.getBoundingClientRect().toJSON() })), live: [...document.querySelectorAll('[role="status"]')].map(node => node.textContent) })).catch(() => null) };
    }
  }
  attempt("failed", { error: String(error.stack ?? error), output, failureState }); throw error;
}
finally {
  if (application && !closed) { if (!shutdown) await application.evaluate(async () => { await globalThis.fixture?.shutdown(); }).catch(() => undefined); await application.close().catch(() => undefined); }
  // Keep every small synthetic profile, screenshot and failure for diagnosis.
}
