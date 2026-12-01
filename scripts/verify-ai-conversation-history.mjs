import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), attemptId = randomUUID(), startedAt = new Date().toISOString();
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-conversation-history-")), content = path.join(temporary, "content"); fs.mkdirSync(content);
const evidence = path.join(repo, "test-results"), directory = path.join(evidence, `ai-conversation-history-${attemptId}`); fs.mkdirSync(directory, { recursive: true });
const reportPath = path.join(evidence, "ai-conversation-history.json"), attemptPath = path.join(evidence, "ai-conversation-history-attempt.json");
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const attempt = (status, extra = {}) => { const record = JSON.stringify({ attemptId, startedAt, status, temporary, ...extra }, null, 2); fs.writeFileSync(attemptPath, record); fs.writeFileSync(path.join(directory, "attempt.json"), record); };
const files = ["scripts/fixtures/ai-conversation-history.cjs", "scripts/verify-ai-conversation-history.mjs", "src/main/ai/conversation-history.ts", "src/main/ai/store.ts", "src/main/ai/ipc.ts", "src/main/preload.ts", "src/shared/ai-contracts.ts", "src/shared/ipc.ts", "src/renderer/AiConversationHistory.tsx", "src/renderer/AiDirectorPage.tsx", "src/renderer/ai-director.css", "tests/ai-conversation-history.test.ts", "tests/ai-conversation-history-ipc.test.ts", "tests/ai-director-ui.test.ts", "dist/index.html", "dist-electron/main/ai/conversation-history.js", "dist-electron/main/ai/store.js", "dist-electron/main/ai/ipc.js", "dist-electron/main/preload.js", "dist-electron/shared/ipc.js",
  ...fs.readdirSync(path.join(repo, "dist/assets")).filter(name => /\.(js|css)$/.test(name)).map(name => `dist/assets/${name}`)];
const bindings = () => Object.fromEntries(files.map(file => [file, hash(fs.readFileSync(path.join(repo, file)))])), before = bindings(), checks = [], screenshots = [];
const mark = value => { checks.push(value); process.stdout.write(`${value}\n`); };
const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
let application, page, child, terminal, closed = false, shutdown = false, output = "";
attempt("running");
try {
  const original = path.join(content, "notes.txt"); fs.writeFileSync(original, "\ufeff本轮只检查历史访问，不读取、上传或改写这份原件。\r\n"); const originalHash = hash(fs.readFileSync(original));
  application = await electron.launch({ args: [path.join(repo, "scripts/fixtures/ai-conversation-history.cjs"), repo, temporary], cwd: temporary, env });
  child = application.process(); terminal = new Promise(resolve => child.once("close", (code, signal) => { closed = true; resolve({ code, signal }); }));
  for (const stream of [child.stdout, child.stderr]) stream?.on("data", chunk => { output = (output + String(chunk)).slice(-32_768); });
  page = await application.firstWindow(); page.setDefaultTimeout(12_000); const errors = []; page.on("pageerror", error => errors.push(error.message));
  const initial = await application.evaluate(() => globalThis.fixture.initial()); assert.equal(initial.expectedIds.length, 237); assert.ok(initial.recentBytes < initial.legacyBytes / 20);
  await page.evaluate(id => localStorage.setItem("xinying:ai-conversation", id), initial.id);
  const enter = async () => { await page.getByRole("button", { name: "更多", exact: true }).click(); await page.getByRole("button", { name: "AI 导演", exact: true }).click(); await page.getByRole("textbox", { name: "给 AI 导演的消息", exact: true }).waitFor(); };
  await enter();
  const search = page.getByRole("searchbox", { name: "按标题搜索 AI 对话", exact: true }), results = page.getByLabel("对话搜索结果", { exact: true }), prompt = page.getByRole("textbox", { name: "给 AI 导演的消息", exact: true });
  await page.waitForFunction(value => document.querySelector("#ai-director-prompt")?.value === value, initial.original.conversation.draft);
  await page.getByRole("button", { name: "对话历史", exact: true }).click(); assert.equal(await search.evaluate(node => node === document.activeElement), true);
  await page.waitForFunction(() => document.querySelector('[aria-label="对话搜索结果"]')?.getAttribute("aria-busy") === "false");
  assert.equal(await results.locator("button:not(.ai-history-more)").count(), 50); assert.equal(await page.locator(".ai-conversation-current").getByRole("button", { name: initial.original.conversation.title, exact: true }).count(), 1);
  mark("restores the remembered 237th chat with its draft/messages/plan through native IPC; old 200-row list excludes it; history action exposes and focuses search");
  for (let count = 0; count < 4; count++) {
    await results.getByRole("button", { name: "加载更早的对话", exact: true }).click();
    await page.waitForFunction(() => document.querySelector('[aria-label="对话搜索结果"]')?.getAttribute("aria-busy") === "false");
  }
  const titles = await results.locator("button:not(.ai-history-more)").allTextContents(); assert.equal(titles.length, 237); assert.equal(new Set(titles).size, 237);
  const nativeIds = await page.evaluate(async () => {
    const ids = []; let cursor;
    do { const page = await window.xinying.ai.conversationHistory({ cursor }); ids.push(...page.items.map(item => item.id)); cursor = page.nextCursor ?? undefined; } while (cursor);
    return ids;
  });
  assert.deepEqual(nativeIds, initial.expectedIds); mark("all five bounded pages reachable, identical timestamps have deterministic ID order, no duplicates or missing older conversations");
  await search.fill("最早的宣传片");
  await page.waitForFunction(() => document.querySelector('[aria-label="对话搜索结果"]')?.textContent === "最早的宣传片 · 保留创作");
  assert.equal(await prompt.inputValue(), initial.original.conversation.draft);
  await application.evaluate(() => globalThis.fixture.hold("过时条件")); await search.fill("过时条件");
  await page.waitForFunction(() => document.querySelector('[aria-label="对话搜索结果"]')?.getAttribute("aria-busy") === "true");
  const newDraft = "  搜索与翻页期间写下的新导演提示\n不能被迟到回执覆盖。  "; await prompt.fill(newDraft);
  await search.fill("宣传片"); await page.waitForFunction(() => document.querySelector('[aria-label="对话搜索结果"]')?.getAttribute("aria-busy") === "false");
  assert.equal((await application.evaluate(() => globalThis.fixture.stats())).holding, true); await application.evaluate(() => globalThis.fixture.release());
  assert.equal(await search.inputValue(), "宣传片"); assert.equal(await results.locator("button:not(.ai-history-more)").count(), 50); assert.equal(await prompt.inputValue(), newDraft);
  mark("global literal title search does not change the active chat; newer query and typed draft survive an actually held older IPC receipt");
  const destinationTitle = (await results.locator("button:not(.ai-history-more)").allTextContents())[0];
  await results.getByRole("button", { name: destinationTitle, exact: true }).click();
  await page.waitForFunction(title => document.querySelector('[title="重命名导演对话"]')?.textContent === title, destinationTitle);
  assert.equal((await application.evaluate(() => globalThis.fixture.stats())).old.conversation.draft, newDraft);
  await search.fill("最早的宣传片"); await results.getByRole("button", { name: initial.original.conversation.title, exact: true }).click();
  await page.waitForFunction(value => document.querySelector("#ai-director-prompt")?.value === value, newDraft); await page.getByRole("button", { name: "对话历史", exact: true }).click();
  await page.locator('[title="重命名导演对话"]').click();
  await page.getByLabel("对话名称", { exact: true }).fill("旧创作已找回 · 继续拍摄"); await page.getByRole("button", { name: "保存名称", exact: true }).click();
  await page.waitForFunction(() => document.querySelector('[title="重命名导演对话"]')?.textContent === "旧创作已找回 · 继续拍摄");
  assert.equal(await prompt.inputValue(), newDraft); assert.equal(await results.getByText("没有匹配的对话标题", { exact: true }).count(), 1);
  await page.getByRole("button", { name: "清除搜索", exact: true }).click();
  await page.waitForFunction(() => document.querySelector('[aria-label="对话搜索结果"]')?.getAttribute("aria-busy") === "false");
  mark("outgoing draft flushed before navigation; old chat reopened with exact new text; confirmed rename updates membership without touching the composer");
  await page.reload(); await enter(); await page.waitForFunction(value => document.querySelector("#ai-director-prompt")?.value === value, newDraft); await page.getByRole("button", { name: "对话历史", exact: true }).click();
  assert.equal(await page.locator('[title="重命名导演对话"]').textContent(), "旧创作已找回 · 继续拍摄");
  await page.emulateMedia({ reducedMotion: "reduce" });
  const paint = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  for (const [width, height] of [[1440, 1000], [1120, 760]]) {
    await page.setViewportSize({ width, height });
    for (const theme of ["light", "dark"]) {
      if (await page.evaluate(() => document.documentElement.dataset.theme) !== theme) {
        const more = page.getByRole("button", { name: "更多", exact: true }); if (await more.getAttribute("aria-expanded") !== "true") await more.click();
        await page.getByRole("button", { name: theme === "dark" ? "夜间模式" : "日间模式", exact: true }).click(); if (await more.getAttribute("aria-expanded") === "true") await more.click();
      }
      await page.evaluate(async () => { await document.fonts.ready; await Promise.all(document.getAnimations().filter(animation => animation.playState === "running" && animation.effect?.getComputedTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => undefined))); }); await paint();
      const geometry = await search.evaluate(node => {
        const rect = node.getBoundingClientRect(), hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2), composer = document.querySelector(".ai-composer").getBoundingClientRect(), tab = document.querySelector(".global-tabbar").getBoundingClientRect();
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, visible: node.checkVisibility({ checkOpacity: true }), hit: hit === node, composerBottom: composer.bottom, tabTop: tab.top, theme: document.documentElement.dataset.theme };
      });
      assert.ok(geometry.visible && geometry.hit && geometry.theme === theme && geometry.x >= 0 && geometry.x + geometry.width <= width && geometry.composerBottom <= geometry.tabTop + 1, JSON.stringify(geometry));
      const screenshot = path.join(directory, `${width}-${theme}.png`), pixels = await application.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
      fs.writeFileSync(screenshot, Buffer.from(pixels, "base64")); screenshots.push({ file: path.relative(repo, screenshot).replaceAll("\\", "/"), sha256: hash(fs.readFileSync(screenshot)), geometry });
    }
  }
  const final = await application.evaluate(() => globalThis.fixture.stats()); assert.equal(final.otherRowsUnchanged, true); assert.deepEqual(final.old.messages, initial.original.messages); assert.deepEqual(final.old.generationPlan, initial.original.generationPlan); assert.deepEqual(final.old.conversation.workspace, initial.original.conversation.workspace); assert.deepEqual(final.workbench, initial.workbench);
  for (const key of ["jobs", "network", "subprocesses", "confirmations"]) assert.equal(final[key], 0); assert.deepEqual(errors, []); assert.equal(hash(fs.readFileSync(original)), originalHash);
  const reopened = await application.evaluate(() => globalThis.fixture.shutdown()); shutdown = true; assert.deepEqual(reopened.old, final.old); assert.equal(reopened.integrity, "ok");
  await application.close(); const exit = await terminal; assert.deepEqual(exit, { code: 0, signal: null }); assert.deepEqual(bindings(), before);
  const report = { attemptId, startedAt, verifiedAt: new Date().toISOString(), scope: "actual compiled renderer/sandbox preload/trusted IPC/SQLite with 237 synthetic conversations; no production main", checks, screenshots, buildHashes: before, originalHash, originalsUnchanged: true, otherConversationsUnchanged: true, messagesUnchanged: true, generationPlanUnchanged: true, workbenchUnchanged: true, sqliteReopened: true,
    stats: { conversations: initial.expectedIds.length, historyReads: final.reads.length, recentMetadataBytes: initial.recentBytes, legacyListBytes: initial.legacyBytes, jobs: final.jobs, network: final.network, subprocesses: final.subprocesses, confirmations: final.confirmations, runtime: final.runtime }, exit, temporary, liveApiVerified: false, livePlatformVerified: false };
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2)); attempt("passed", { reportSha256: hash(fs.readFileSync(reportPath)) }); process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
} catch (error) {
  let failureState;
  if (application && !closed) {
    failureState = await application.evaluate(() => globalThis.fixture?.stats()).catch(cause => ({ unreadable: String(cause) }));
    if (page && !page.isClosed()) {
      await page.screenshot({ path: path.join(directory, "failure.png") }).catch(() => undefined);
      failureState = { ...failureState, dom: await page.evaluate(() => ({ title: document.querySelector('[title="重命名导演对话"]')?.textContent, search: document.querySelector('[aria-label="按标题搜索 AI 对话"]')?.outerHTML, list: document.querySelector('[aria-label="对话搜索结果"]')?.textContent, errors: [...document.querySelectorAll('[role="alert"]')].map(node => node.textContent) })).catch(() => null) };
    }
  }
  attempt("failed", { error: String(error.stack ?? error), output, failureState }); throw error;
} finally {
  if (application && !closed) { if (!shutdown) await application.evaluate(async () => { await globalThis.fixture?.shutdown(); }).catch(() => undefined); await application.close().catch(() => undefined); }
  // Preserve all isolated synthetic profiles, attempts and failure diagnostics.
}
