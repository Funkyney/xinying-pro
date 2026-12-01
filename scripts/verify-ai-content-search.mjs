import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), attemptId = randomUUID(), startedAt = new Date().toISOString();
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-content-search-runtime-")), content = path.join(temporary, "content"), selected = path.join(content, "000-selected");
fs.mkdirSync(content); fs.mkdirSync(selected);
for (let index = 0; index < 5_301; index++) fs.writeFileSync(path.join(content, `reference-${String(index).padStart(5, "0")}.png`), `synthetic opaque reference ${index}`);
fs.writeFileSync(path.join(selected, "script.txt"), Array.from({ length: 230 }, (_, index) => `目标镜头 ${index + 1}：保留素材编号和原文。`).join("\r\n"));
fs.writeFileSync(path.join(content, "notes.txt"), "本机查找，不发送给模型或平台。\r\n");
const evidence = path.join(repo, "test-results"), directory = path.join(evidence, `ai-content-search-${attemptId}`); fs.mkdirSync(directory, { recursive: true });
const reportPath = path.join(evidence, "ai-content-search.json"), attemptPath = path.join(evidence, "ai-content-search-attempt.json");
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const originals = () => hash(Buffer.from(JSON.stringify([content, selected].flatMap(folder => fs.readdirSync(folder).filter(name => fs.statSync(path.join(folder, name)).isFile()).map(name => [path.relative(content, path.join(folder, name)), hash(fs.readFileSync(path.join(folder, name)))])))));
const originalHash = originals();
const attempt = (status, extra = {}) => { const record = JSON.stringify({ attemptId, startedAt, status, temporary, ...extra }, null, 2); fs.writeFileSync(attemptPath, record); fs.writeFileSync(path.join(directory, "attempt.json"), record); };
const files = ["scripts/fixtures/ai-file-search.cjs", "scripts/verify-ai-content-search.mjs", "src/main/ai/content-search.ts", "src/main/ai/workspace.ts", "src/main/ai/tool-server.ts", "src/main/ai/ipc.ts", "src/main/preload.ts", "src/shared/ai-contracts.ts", "src/shared/ipc.ts", "src/renderer/AiWorkspacePanel.tsx", "src/renderer/ai-director.css", "tests/ai-content-search.test.ts", "tests/ai-content-search-ipc.test.ts", "tests/ai-director-ui.test.ts", "tests/ai-tool-server.test.ts", "dist/index.html", "dist-electron/main/ai/content-search.js", "dist-electron/main/ai/workspace.js", "dist-electron/main/ai/tool-server.js", "dist-electron/main/ai/ipc.js", "dist-electron/main/preload.js", "dist-electron/shared/ipc.js",
  ...fs.readdirSync(path.join(repo, "dist/assets")).filter(name => /\.(js|css)$/.test(name)).map(name => `dist/assets/${name}`)];
const bindings = () => Object.fromEntries(files.map(file => [file, hash(fs.readFileSync(path.join(repo, file)))])), before = bindings(), checks = [], screenshots = [];
const mark = value => { checks.push(value); process.stdout.write(`${value}\n`); };
const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" }; for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
let application, page, child, terminal, closed = false, shutdown = false, output = "";
attempt("running");
try {
  application = await electron.launch({ args: [path.join(repo, "scripts/fixtures/ai-file-search.cjs"), repo, temporary, "content"], cwd: temporary, env });
  child = application.process(); terminal = new Promise(resolve => child.once("close", (code, signal) => { closed = true; resolve({ code, signal }); }));
  for (const stream of [child.stdout, child.stderr]) stream?.on("data", chunk => { output = (output + String(chunk)).slice(-32_768); });
  page = await application.firstWindow(); page.setDefaultTimeout(12_000); const errors = []; page.on("pageerror", error => errors.push(error.message));
  const initial = await application.evaluate(() => globalThis.fixture.initial()); await page.evaluate(id => localStorage.setItem("xinying:ai-conversation", id), initial.id);
  const native = await page.evaluate(async ({ id, content }) => {
    const pages = [await window.xinying.ai.searchContentPage(id, { query: "唯一不存在", path: content })];
    while (pages.at(-1).nextCursor) {
      if (pages.length > 10) throw Error("unexpected continuation loop");
      pages.push(await window.xinying.ai.searchContentPage(id, { query: "唯一不存在", cursor: pages.at(-1).nextCursor }));
    }
    return pages;
  }, { id: initial.id, content });
  assert.ok(native[0].scannedEntries > 0 && native[0].scannedEntries <= 5_000); assert.ok(native[0].nextCursor);
  assert.equal(native.at(-1).totalScannedEntries, 5_304); assert.equal(native.at(-1).totalScannedFiles, 2); assert.equal(native.at(-1).totalSkippedFiles, 5_301); assert.equal(native.at(-1).truncated, false);
  mark("actual sandbox preload/trusted IPC/SQLite content search continues beyond 5000 metadata entries, with unsupported image bodies excluded");
  const toolPages = await application.evaluate(async (_electron, selected) => {
    const pages = []; let cursor;
    do {
      const response = (await globalThis.fixture.tool({ query: "目标", path: selected, ...(cursor ? { cursor } : {}) })).result;
      if (response.isError) throw Error(response.content[0].text); const page = JSON.parse(response.content[0].text); pages.push(page); cursor = page.nextCursor;
      if (pages.length > 5) throw Error("unexpected MCP continuation loop");
    } while (cursor);
    return pages;
  }, selected);
  assert.deepEqual(toolPages.map(result => result.matches.length), [100, 100, 30]); assert.equal(toolPages.at(-1).totalScannedFiles, 1);
  assert.deepEqual(toolPages.flatMap(result => result.matches.map(match => match.line)), Array.from({ length: 230 }, (_, index) => index + 1));
  const localCursor = await page.evaluate(async ({ id, selected }) => (await window.xinying.ai.searchContentPage(id, { query: "目标", path: selected })).nextCursor, { id: initial.id, selected });
  assert.equal((await application.evaluate((_electron, input) => globalThis.fixture.tool(input), { query: "目标", path: selected, cursor: localCursor })).result.isError, true);
  mark("actual controlled MCP returns all 230 ordered script lines across three pages and rejects a local cursor from another conversation/channel");
  const enter = async () => { await page.getByRole("button", { name: "更多", exact: true }).click(); await page.getByRole("button", { name: "AI 导演", exact: true }).click(); await page.getByRole("textbox", { name: "给 AI 导演的消息", exact: true }).waitFor(); };
  await enter(); await page.getByRole("button", { name: "切换本地文件工作区", exact: true }).click();
  const search = page.getByRole("textbox", { name: "搜索工作区文件", exact: true }), prompt = page.getByRole("textbox", { name: "给 AI 导演的消息", exact: true }), results = page.getByLabel("文本内容搜索结果", { exact: true });
  await page.getByLabel("文件搜索方式", { exact: true }).selectOption("content"); await search.fill("目标"); await page.getByRole("button", { name: "搜索", exact: true }).click(); await page.getByRole("button", { name: "继续搜索", exact: true }).waitFor();
  assert.equal(await results.getByRole("button").count(), 100); assert.equal(await page.getByLabel("文件列表", { exact: true }).count(), 0);
  await page.getByRole("button", { name: "继续搜索", exact: true }).click(); await page.waitForFunction(() => document.querySelectorAll('[aria-label="文本内容搜索结果"] button').length === 200);
  assert.equal(new Set(await results.getByRole("button").allTextContents()).size, 200);
  await page.getByRole("button", { name: "刷新文件目录", exact: true }).click(); await page.getByLabel("文件列表", { exact: true }).getByRole("button", { name: "000-selected 文件夹", exact: true }).click();
  await page.getByLabel("正文搜索范围", { exact: true }).selectOption("directory"); await page.getByRole("button", { name: "搜索", exact: true }).click(); await page.getByRole("button", { name: "继续搜索", exact: true }).waitFor();
  const scopedRead = (await application.evaluate(() => globalThis.fixture.stats())).reads.at(-1); assert.equal(scopedRead.input.path, selected); assert.equal(scopedRead.cloud, false);
  mark("rendered content panel appends unique file/line matches, removes the empty filename list and scopes to the browsed folder without granting cloud access");
  await application.evaluate(() => globalThis.fixture.hold("held-search")); await search.fill("held-search"); await page.getByRole("button", { name: "搜索", exact: true }).click();
  await application.evaluate(async () => { const until = Date.now() + 5_000; while (!globalThis.fixture.stats().holding) { if (Date.now() > until) throw Error("native content search did not reach its actual IPC gate"); await new Promise(resolve => setImmediate(resolve)); } });
  const editedDraft = "  正文搜索期间保留的新草稿\n不改变生成方案及素材顺序。  "; await prompt.fill(editedDraft); await search.fill("目标"); await application.evaluate(() => globalThis.fixture.release());
  await page.waitForFunction(() => !document.querySelector('.ai-file-search button[type="submit"]').disabled);
  assert.equal(await page.getByLabel("正文搜索进度", { exact: true }).count(), 0); assert.equal(await prompt.inputValue(), editedDraft);
  await page.getByRole("button", { name: "搜索", exact: true }).click(); await page.getByRole("button", { name: "继续搜索", exact: true }).waitFor();
  await page.evaluate(id => window.xinying.ai.stopWorkspaceOperations(id), initial.id);
  await page.getByRole("button", { name: "继续搜索", exact: true }).click(); await page.getByRole("button", { name: "重新搜索", exact: true }).waitFor();
  assert.equal(await results.getByRole("button").count(), 100); assert.ok((await page.getByRole("alert").allTextContents()).some(text => text.includes("游标")));
  await page.getByRole("button", { name: "重新搜索", exact: true }).click(); await page.getByRole("button", { name: "继续搜索", exact: true }).waitFor();
  assert.equal(await results.getByRole("button").count(), 100);
  mark("a held native IPC response cannot replace a changed query/draft; stopped continuation preserves prior rows and requires an explicit fresh search");
  await page.emulateMedia({ reducedMotion: "reduce" });
  const paint = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  for (const [width, height] of [[1440, 1000], [1120, 760]]) {
    await page.setViewportSize({ width, height });
    for (const theme of ["light", "dark"]) {
      if (await page.evaluate(() => document.documentElement.dataset.theme) !== theme) {
        const more = page.getByRole("button", { name: "更多", exact: true }); if (await more.getAttribute("aria-expanded") !== "true") await more.click();
        await page.getByRole("button", { name: theme === "dark" ? "夜间模式" : "日间模式", exact: true }).click(); if (await more.getAttribute("aria-expanded") === "true") await more.click();
      }
      await search.scrollIntoViewIfNeeded();
      await page.evaluate(async () => { await document.fonts.ready; await Promise.all(document.getAnimations().filter(animation => animation.playState === "running" && animation.effect?.getComputedTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => undefined))); }); await paint();
      const geometry = await search.evaluate(node => {
        const rect = node.getBoundingClientRect(), scope = document.querySelector('[aria-label="正文搜索范围"]').getBoundingClientRect(), composer = document.querySelector(".ai-composer").getBoundingClientRect(), tab = document.querySelector(".global-tabbar").getBoundingClientRect();
        return { x: rect.x, y: rect.y, width: rect.width, visible: node.checkVisibility({ checkOpacity: true }), hit: document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) === node, scopeRight: scope.right, composerBottom: composer.bottom, tabTop: tab.top, theme: document.documentElement.dataset.theme };
      });
      assert.ok(geometry.visible && geometry.hit && geometry.x >= 0 && geometry.x + geometry.width <= width && geometry.scopeRight <= width && geometry.composerBottom <= geometry.tabTop + 1 && geometry.theme === theme, JSON.stringify(geometry));
      const screenshot = path.join(directory, `${width}-${theme}.png`), pixels = await application.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
      fs.writeFileSync(screenshot, Buffer.from(pixels, "base64")); screenshots.push({ file: path.relative(repo, screenshot).replaceAll("\\", "/"), sha256: hash(fs.readFileSync(screenshot)), geometry });
      if (width === 1120) {
        const continuation = page.getByRole("button", { name: "继续搜索", exact: true }); await continuation.scrollIntoViewIfNeeded(); await paint();
        const bounds = await continuation.evaluate(node => { const rect = node.getBoundingClientRect(), region = document.querySelector(".ai-file-sidebar").getBoundingClientRect(); return { x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom, regionTop: region.top, regionBottom: region.bottom, hit: document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) === node }; });
        assert.ok(bounds.hit && bounds.y >= bounds.regionTop && bounds.bottom <= bounds.regionBottom && bounds.x >= 0 && bounds.right <= width, JSON.stringify(bounds));
        const continued = path.join(directory, `${width}-${theme}-continuation.png`), pixels = await application.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
        fs.writeFileSync(continued, Buffer.from(pixels, "base64")); screenshots.push({ file: path.relative(repo, continued).replaceAll("\\", "/"), sha256: hash(fs.readFileSync(continued)), geometry: bounds });
      }
    }
  }
  await results.getByRole("button").first().click(); await page.getByLabel("本地文件预览", { exact: true }).waitFor();
  assert.ok((await page.getByLabel("本地文件预览", { exact: true }).textContent()).includes("目标镜头 230"));
  await page.reload(); await enter(); await page.waitForFunction(value => document.querySelector("#ai-director-prompt")?.value === value, editedDraft);
  const final = await application.evaluate(() => globalThis.fixture.stats());
  assert.deepEqual(final.current.messages, initial.original.messages); assert.deepEqual(final.current.generationPlan, initial.original.generationPlan); assert.deepEqual(final.current.conversation.workspace, initial.original.conversation.workspace); assert.deepEqual(final.workbench, initial.workbench);
  for (const key of ["jobs", "network", "subprocesses", "confirmations"]) assert.equal(final[key], 0); assert.deepEqual(errors, []); assert.equal(originals(), originalHash);
  const reopened = await application.evaluate(() => globalThis.fixture.shutdown()); shutdown = true; assert.deepEqual(reopened.current, final.current); assert.deepEqual(reopened.workbench, final.workbench); assert.equal(reopened.integrity, "ok");
  await application.close(); const exit = await terminal; assert.deepEqual(exit, { code: 0, signal: null }); assert.deepEqual(bindings(), before);
  mark("local result opens the complete script; messages/plan/grant/workbench and source bytes are unchanged, draft survives reload and SQLite reopening");
  const report = { attemptId, startedAt, verifiedAt: new Date().toISOString(), scope: "compiled renderer/sandbox preload/trusted IPC/controlled MCP/SQLite with 5304 synthetic entries and one 230-line script; no production main or real API", checks, screenshots, buildHashes: before, originalsUnchanged: true, originalHash, messagesUnchanged: true, generationPlanUnchanged: true, workspaceGrantUnchanged: true, workbenchUnchanged: true, draftPersisted: true, sqliteReopened: true,
    stats: { totalAccessibleEntries: 5304, firstPageScannedEntries: native[0].scannedEntries, scopedMatchPages: toolPages.map(result => result.matches.length), nativeReads: final.reads.length, jobs: final.jobs, network: final.network, subprocesses: final.subprocesses, confirmations: final.confirmations, runtime: final.runtime }, exit, temporary, liveApiVerified: false, livePlatformVerified: false };
  const serialized = JSON.stringify(report, null, 2); fs.writeFileSync(reportPath, serialized); fs.writeFileSync(path.join(directory, "report.json"), serialized);
  attempt("passed", { reportSha256: hash(fs.readFileSync(reportPath)) }); process.stdout.write(`${serialized}\n`);
} catch (error) {
  let failureState;
  if (application && !closed) {
    failureState = await application.evaluate(() => globalThis.fixture?.stats()).catch(cause => ({ unreadable: String(cause) }));
    if (page && !page.isClosed()) { await page.screenshot({ path: path.join(directory, "failure.png") }).catch(() => undefined); failureState = { ...failureState, dom: await page.evaluate(() => ({ progress: document.querySelector('[aria-label="正文搜索进度"]')?.textContent, errors: [...document.querySelectorAll('[role="alert"]')].map(node => node.textContent) })).catch(() => null) }; }
  }
  attempt("failed", { error: String(error.stack ?? error), output, failureState }); throw error;
} finally {
  if (application && !closed) { if (!shutdown) await application.evaluate(async () => { await globalThis.fixture?.shutdown(); }).catch(() => undefined); await application.close().catch(() => undefined); }
  // Retain isolated synthetic profiles and every attempt, including failures.
}
