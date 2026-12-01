import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), attemptId = randomUUID(), startedAt = new Date().toISOString();
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-file-search-runtime-")), content = path.join(temporary, "content"), selected = path.join(content, "000-selected");
fs.mkdirSync(content); fs.mkdirSync(selected);
for (let index = 0; index < 5_301; index++) fs.writeFileSync(path.join(content, `reference-${String(index).padStart(5, "0")}.txt`), `original reference ${index}`);
for (let index = 0; index < 301; index++) fs.writeFileSync(path.join(selected, `selected-${String(index).padStart(3, "0")}.txt`), `selected original ${index}`);
const original = path.join(content, "notes.txt"); fs.writeFileSync(original, "本机查找，不发送给模型或平台。\r\n");
const evidence = path.join(repo, "test-results"), directory = path.join(evidence, `ai-file-search-${attemptId}`); fs.mkdirSync(directory, { recursive: true });
const reportPath = path.join(evidence, "ai-file-search.json"), attemptPath = path.join(evidence, "ai-file-search-attempt.json");
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const originals = () => hash(Buffer.from(JSON.stringify([content, selected].flatMap(folder => fs.readdirSync(folder).filter(name => fs.statSync(path.join(folder, name)).isFile()).map(name => [path.relative(content, path.join(folder, name)), hash(fs.readFileSync(path.join(folder, name)))])))));
const originalHash = originals();
const attempt = (status, extra = {}) => { const record = JSON.stringify({ attemptId, startedAt, status, temporary, ...extra }, null, 2); fs.writeFileSync(attemptPath, record); fs.writeFileSync(path.join(directory, "attempt.json"), record); };
const files = ["scripts/fixtures/ai-file-search.cjs", "scripts/verify-ai-file-search.mjs", "src/main/ai/file-search.ts", "src/main/ai/workspace.ts", "src/main/ai/tool-server.ts", "src/main/ai/ipc.ts", "src/main/preload.ts", "src/shared/ai-contracts.ts", "src/shared/ipc.ts", "src/renderer/AiWorkspacePanel.tsx", "src/renderer/ai-director.css", "tests/ai-file-search.test.ts", "tests/ai-file-search-ipc.test.ts", "tests/ai-director-ui.test.ts", "tests/ai-tool-server.test.ts", "dist/index.html", "dist-electron/main/ai/file-search.js", "dist-electron/main/ai/workspace.js", "dist-electron/main/ai/tool-server.js", "dist-electron/main/ai/ipc.js", "dist-electron/main/preload.js", "dist-electron/shared/ipc.js",
  ...fs.readdirSync(path.join(repo, "dist/assets")).filter(name => /\.(js|css)$/.test(name)).map(name => `dist/assets/${name}`)];
const bindings = () => Object.fromEntries(files.map(file => [file, hash(fs.readFileSync(path.join(repo, file)))])), before = bindings(), checks = [], screenshots = [];
const mark = value => { checks.push(value); process.stdout.write(`${value}\n`); };
const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" }; for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
let application, page, child, terminal, closed = false, shutdown = false, output = "";
attempt("running");
try {
  application = await electron.launch({ args: [path.join(repo, "scripts/fixtures/ai-file-search.cjs"), repo, temporary], cwd: temporary, env });
  child = application.process(); terminal = new Promise(resolve => child.once("close", (code, signal) => { closed = true; resolve({ code, signal }); }));
  for (const stream of [child.stdout, child.stderr]) stream?.on("data", chunk => { output = (output + String(chunk)).slice(-32_768); });
  page = await application.firstWindow(); page.setDefaultTimeout(12_000); const errors = []; page.on("pageerror", error => errors.push(error.message));
  const initial = await application.evaluate(() => globalThis.fixture.initial()); await page.evaluate(id => localStorage.setItem("xinying:ai-conversation", id), initial.id);
  const native = await page.evaluate(async ({ id, content }) => {
    const first = await window.xinying.ai.searchFilesPage(id, { query: "does-not-exist", path: content }); const pages = [first];
    while (pages.at(-1).nextCursor) pages.push(await window.xinying.ai.searchFilesPage(id, { query: "does-not-exist", cursor: pages.at(-1).nextCursor }));
    return pages;
  }, { id: initial.id, content });
  assert.ok(native[0].totalScannedEntries > 0 && native[0].totalScannedEntries <= 5_000); assert.ok(native[0].nextCursor); assert.equal(native.at(-1).totalScannedEntries, 5_604); assert.equal(native.at(-1).truncated, false);
  mark("actual sandbox preload/trusted IPC/SQLite continuation reaches all 5604 accessible entries after the old 5000 cap, with no model or platform request");
  const toolFirst = (await application.evaluate((_electron, input) => globalThis.fixture.tool(input), { query: "selected-", path: selected })).result;
  assert.notEqual(toolFirst.isError, true, JSON.stringify(toolFirst)); const toolPage = JSON.parse(toolFirst.content[0].text); assert.equal(toolPage.files.length, 100);
  const toolFinal = await application.evaluate(async (_electron, first) => {
    const pages = [first]; while (pages.at(-1).nextCursor) {
      const response = await globalThis.fixture.tool({ query: "selected-", cursor: pages.at(-1).nextCursor }); if (response.result.isError) throw Error(response.result.content[0].text); pages.push(JSON.parse(response.result.content[0].text));
    } return pages;
  }, toolPage);
  assert.equal(new Set(toolFinal.flatMap(result => result.files.map(file => file.path))).size, 301); assert.equal(toolFinal.at(-1).truncated, false);
  const localCursor = await page.evaluate(async ({ id, content }) => (await window.xinying.ai.searchFilesPage(id, { query: "reference-", path: content })).nextCursor, { id: initial.id, content });
  assert.equal((await application.evaluate((_electron, input) => globalThis.fixture.tool(input), { query: "reference-", cursor: localCursor })).result.isError, true);
  mark("actual controlled MCP discovers all 301 scoped files and rejects a cursor borrowed from another conversation/local permission channel");
  const enter = async () => { await page.getByRole("button", { name: "更多", exact: true }).click(); await page.getByRole("button", { name: "AI 导演", exact: true }).click(); await page.getByRole("textbox", { name: "给 AI 导演的消息", exact: true }).waitFor(); };
  await enter(); await page.getByRole("button", { name: "切换本地文件工作区", exact: true }).click();
  const search = page.getByRole("textbox", { name: "搜索工作区文件", exact: true }), prompt = page.getByRole("textbox", { name: "给 AI 导演的消息", exact: true }), list = page.getByLabel("文件列表", { exact: true });
  await search.fill("reference-"); await page.getByRole("button", { name: "搜索", exact: true }).click(); await page.getByRole("button", { name: "继续搜索", exact: true }).waitFor();
  assert.equal(await list.getByRole("button").count(), 100); await page.getByRole("button", { name: "继续搜索", exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="文件列表"] button').length === 200);
  const loaded = await list.getByRole("button").allTextContents(); assert.equal(new Set(loaded).size, 200);
  await page.getByRole("button", { name: "刷新文件目录", exact: true }).click(); await list.getByRole("button", { name: "000-selected 文件夹", exact: true }).click();
  await page.getByLabel("文件名搜索范围", { exact: true }).selectOption("directory"); await search.fill("selected-"); await page.getByRole("button", { name: "搜索", exact: true }).click();
  await page.waitForFunction(() => document.querySelector('[aria-label="文件名搜索进度"]')?.textContent.includes("找到 100 项"));
  const scopedRead = (await application.evaluate(() => globalThis.fixture.stats())).reads.at(-1); assert.equal(scopedRead.input.path, selected); assert.equal(scopedRead.cloud, false);
  mark("rendered file panel appends unique matches and scopes to the browsed child directory without granting cloud analysis or changing the active workspace");
  await application.evaluate(() => globalThis.fixture.hold("held-search")); await search.fill("held-search"); await page.getByRole("button", { name: "搜索", exact: true }).click();
  await application.evaluate(async () => { const until = Date.now() + 5_000; while (!globalThis.fixture.stats().holding) { if (Date.now() > until) throw Error("held search did not reach its actual IPC gate"); await new Promise(resolve => setImmediate(resolve)); } });
  assert.equal((await application.evaluate(() => globalThis.fixture.stats())).holding, true);
  const editedDraft = "  文件搜索期间保留的新草稿\n不改变生成方案。  "; await prompt.fill(editedDraft); await search.fill("selected-"); await application.evaluate(() => globalThis.fixture.release());
  await page.getByRole("button", { name: "搜索", exact: true }).waitFor({ state: "visible" });
  await page.waitForFunction(() => document.querySelector('[aria-label="文件列表"]')?.getAttribute("aria-busy") === "false");
  assert.equal(await page.getByLabel("文件名搜索进度", { exact: true }).count(), 0); assert.equal(await prompt.inputValue(), editedDraft);
  await page.getByRole("button", { name: "搜索", exact: true }).click(); await page.getByRole("button", { name: "继续搜索", exact: true }).waitFor();
  mark("a genuinely held older native IPC response cannot overwrite a changed search or newly typed director draft");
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
      await page.evaluate(async () => { await document.fonts.ready; await Promise.all(document.getAnimations().filter(animation => animation.playState === "running" && animation.effect?.getComputedTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => undefined))); });
      await paint();
      const geometry = await search.evaluate(node => {
        const rect = node.getBoundingClientRect(), scope = document.querySelector('[aria-label="文件名搜索范围"]').getBoundingClientRect(), composer = document.querySelector(".ai-composer").getBoundingClientRect(), tab = document.querySelector(".global-tabbar").getBoundingClientRect();
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, visible: node.checkVisibility({ checkOpacity: true }), hit: document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) === node, scopeRight: scope.right, composerBottom: composer.bottom, tabTop: tab.top, theme: document.documentElement.dataset.theme };
      });
      assert.ok(geometry.visible && geometry.hit && geometry.x >= 0 && geometry.x + geometry.width <= width && geometry.scopeRight <= width && geometry.composerBottom <= geometry.tabTop + 1 && geometry.theme === theme, JSON.stringify(geometry));
      const screenshot = path.join(directory, `${width}-${theme}.png`), pixels = await application.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
      fs.writeFileSync(screenshot, Buffer.from(pixels, "base64")); screenshots.push({ file: path.relative(repo, screenshot).replaceAll("\\", "/"), sha256: hash(fs.readFileSync(screenshot)), geometry });
      if (width === 1120) {
        const continuation = page.getByRole("button", { name: "继续搜索", exact: true }); await continuation.scrollIntoViewIfNeeded();
        await paint();
        const continuationGeometry = await continuation.evaluate(node => { const rect = node.getBoundingClientRect(), region = document.querySelector(".ai-file-sidebar").getBoundingClientRect(); return { x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom, regionTop: region.top, regionBottom: region.bottom, hit: document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) === node }; });
        assert.ok(continuationGeometry.hit && continuationGeometry.y >= continuationGeometry.regionTop && continuationGeometry.bottom <= continuationGeometry.regionBottom && continuationGeometry.x >= 0 && continuationGeometry.right <= width, JSON.stringify(continuationGeometry));
        const continued = path.join(directory, `${width}-${theme}-continuation.png`), continuationPixels = await application.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
        fs.writeFileSync(continued, Buffer.from(continuationPixels, "base64")); screenshots.push({ file: path.relative(repo, continued).replaceAll("\\", "/"), sha256: hash(fs.readFileSync(continued)), geometry: continuationGeometry });
      }
    }
  }
  await page.getByRole("button", { name: "切换本地文件工作区", exact: true }).click(); await page.getByRole("button", { name: "切换本地文件工作区", exact: true }).click();
  await page.reload(); await enter(); await page.waitForFunction(value => document.querySelector("#ai-director-prompt")?.value === value, editedDraft);
  const final = await application.evaluate(() => globalThis.fixture.stats());
  assert.deepEqual(final.current.messages, initial.original.messages); assert.deepEqual(final.current.generationPlan, initial.original.generationPlan); assert.deepEqual(final.current.conversation.workspace, initial.original.conversation.workspace); assert.deepEqual(final.workbench, initial.workbench);
  for (const key of ["jobs", "network", "subprocesses", "confirmations"]) assert.equal(final[key], 0); assert.deepEqual(errors, []); assert.equal(originals(), originalHash);
  const reopened = await application.evaluate(() => globalThis.fixture.shutdown()); shutdown = true; assert.deepEqual(reopened.current, final.current); assert.deepEqual(reopened.workbench, final.workbench); assert.equal(reopened.integrity, "ok");
  await application.close(); const exit = await terminal; assert.deepEqual(exit, { code: 0, signal: null }); assert.deepEqual(bindings(), before);
  const report = { attemptId, startedAt, verifiedAt: new Date().toISOString(), scope: "compiled renderer/sandbox preload/trusted IPC/actual controlled MCP/SQLite with 5604 synthetic entries; no production main or real API", checks, screenshots, buildHashes: before, originalsUnchanged: true, originalHash, messagesUnchanged: true, generationPlanUnchanged: true, workspaceGrantUnchanged: true, workbenchUnchanged: true, draftPersisted: true, sqliteReopened: true,
    stats: { rootEntries: 5303, totalAccessibleEntries: 5604, firstPageScannedEntries: native[0].scannedEntries, scopedMatches: 301, nativeReads: final.reads.length, jobs: final.jobs, network: final.network, subprocesses: final.subprocesses, confirmations: final.confirmations, runtime: final.runtime }, exit, temporary, liveApiVerified: false, livePlatformVerified: false };
  const serialized = JSON.stringify(report, null, 2); fs.writeFileSync(reportPath, serialized); fs.writeFileSync(path.join(directory, "report.json"), serialized);
  attempt("passed", { reportSha256: hash(fs.readFileSync(reportPath)) }); process.stdout.write(`${serialized}\n`);
} catch (error) {
  let failureState;
  if (application && !closed) {
    failureState = await application.evaluate(() => globalThis.fixture?.stats()).catch(cause => ({ unreadable: String(cause) }));
    if (page && !page.isClosed()) { await page.screenshot({ path: path.join(directory, "failure.png") }).catch(() => undefined); failureState = { ...failureState, dom: await page.evaluate(() => ({ search: document.querySelector('[aria-label="搜索工作区文件"]')?.outerHTML, progress: document.querySelector('[aria-label="文件名搜索进度"]')?.textContent, errors: [...document.querySelectorAll('[role="alert"]')].map(node => node.textContent) })).catch(() => null) }; }
  }
  attempt("failed", { error: String(error.stack ?? error), output, failureState }); throw error;
} finally {
  if (application && !closed) { if (!shutdown) await application.evaluate(async () => { await globalThis.fixture?.shutdown(); }).catch(() => undefined); await application.close().catch(() => undefined); }
  // Preserve isolated synthetic profiles and every attempt, including failures.
}
