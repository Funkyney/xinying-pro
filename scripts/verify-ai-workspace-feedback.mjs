import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";

// Reuse the controlled native host: production main, network, model launches,
// generation and native permission prompts are all forbidden by that fixture.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), attemptId = randomUUID(), startedAt = new Date().toISOString();
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-workspace-feedback-"));
const content = path.join(temporary, "content"); fs.mkdirSync(content);
const samples = {
  "01-正常脚本.txt": Buffer.from("本地异常恢复验收；原件不改变，不上传、不生成。\r\n"),
  "02-损坏文档.docx": Buffer.from("Intentionally corrupt synthetic DOCX."),
  "03-空文档.docx": Buffer.alloc(0),
  "04-超限文档.docx": Buffer.alloc(32 * 1024 * 1024 + 1),
};
for (const [name, bytes] of Object.entries(samples)) fs.writeFileSync(path.join(content, name), bytes, { flag: "wx" });
const directory = path.join(repo, "test-results", `ai-workspace-feedback-${attemptId}`); fs.mkdirSync(directory);
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const files = ["scripts/verify-ai-workspace-feedback.mjs", "scripts/fixtures/ai-file-search.cjs", "src/renderer/AiWorkspacePanel.tsx", "src/renderer/ai-director.css", "src/main/ai/workspace.ts", "src/main/ai/ipc.ts", "src/main/preload.ts", "tests/ai-director-ui.test.ts", "dist/index.html", "dist-electron/main/ai/workspace.js", "dist-electron/main/ai/ipc.js", "dist-electron/main/preload.js",
  ...fs.readdirSync(path.join(repo, "dist/assets")).filter(name => /\.(js|css)$/.test(name)).map(name => `dist/assets/${name}`)];
const bindings = () => Object.fromEntries(files.map(file => [file, hash(fs.readFileSync(path.join(repo, file)))])), before = bindings();
const originals = () => Object.fromEntries(Object.keys(samples).map(name => [name, hash(fs.readFileSync(path.join(content, name)))])), originalHashes = originals();
const checks = [], screenshots = [];
const mark = value => { checks.push(value); process.stdout.write(`${value}\n`); };
const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" }; for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
let application, page, terminal, closed = false, shutdown = false, output = "";
const record = (name, value) => fs.writeFileSync(path.join(directory, name), JSON.stringify(value, null, 2), { flag: "wx" });
record("started.json", { attemptId, startedAt, temporary, buildHashes: before, originalHashes });
try {
  application = await electron.launch({ args: [path.join(repo, "scripts/fixtures/ai-file-search.cjs"), repo, temporary], cwd: temporary, env });
  const child = application.process(); terminal = new Promise(resolve => child.once("close", (code, signal) => { closed = true; resolve({ code, signal }); }));
  for (const stream of [child.stdout, child.stderr]) stream?.on("data", chunk => { output = (output + String(chunk)).slice(-32_768); });
  page = await application.firstWindow(); page.setDefaultTimeout(12_000); const errors = []; page.on("pageerror", error => errors.push(error.message));
  const initial = await application.evaluate(() => globalThis.fixture.initial());
  await page.evaluate(id => localStorage.setItem("xinying:ai-conversation", id), initial.id);
  const enter = async () => { await page.getByRole("button", { name: "更多", exact: true }).click(); await page.getByRole("button", { name: "AI 导演", exact: true }).click(); await page.getByRole("textbox", { name: "给 AI 导演的消息", exact: true }).waitFor(); };
  await enter(); await page.getByRole("button", { name: "切换本地文件工作区", exact: true }).click();
  const list = page.getByLabel("文件列表", { exact: true }), prompt = page.getByRole("textbox", { name: "给 AI 导演的消息", exact: true });
  const draft = "  处理本地文件报错时继续写的导演草稿\n不得发送、上传或修改生成方案。  "; await prompt.fill(draft);
  const assertVisibleError = async pattern => {
    await page.waitForFunction(() => document.querySelector('.ai-file-panel [role="alert"]') && document.querySelector('[aria-label="文件列表"]')?.getAttribute("aria-busy") === "false");
    assert.match(await page.locator('.ai-file-panel [role="alert"]').innerText(), pattern);
    const geometry = await page.locator('.ai-file-panel [role="alert"]').evaluate(node => {
      const r = node.getBoundingClientRect(), sidebar = node.closest(".ai-file-sidebar"), s = sidebar.getBoundingClientRect(), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, sidebarTop: s.top, sidebarBottom: s.bottom, sidebarScroll: sidebar.scrollTop, hit: hit === node || node.contains(hit), viewportWidth: innerWidth };
    });
    assert.ok(geometry.top >= geometry.sidebarTop - 1 && geometry.bottom <= geometry.sidebarBottom + 1 && geometry.left >= 0 && geometry.right <= geometry.viewportWidth && geometry.hit, JSON.stringify(geometry));
    assert.equal(await prompt.inputValue(), draft); return geometry;
  };
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const [width, height] of [[1440, 1000], [1120, 760]]) {
    await page.setViewportSize({ width, height });
    for (const theme of ["light", "dark"]) {
      if (await page.evaluate(() => document.documentElement.dataset.theme) !== theme) {
        const more = page.getByRole("button", { name: "更多", exact: true }); if (await more.getAttribute("aria-expanded") !== "true") await more.click();
        await page.getByRole("button", { name: theme === "dark" ? "夜间模式" : "日间模式", exact: true }).click(); if (await more.getAttribute("aria-expanded") === "true") await more.click();
      }
      await page.evaluate(() => { document.querySelector(".ai-file-sidebar").scrollTop = 0; });
      await list.getByRole("button", { name: /02-损坏文档/ }).click();
      const geometry = await assertVisibleError(/文档不是有效的 Office 文件/);
      await page.evaluate(async () => { await document.fonts.ready; await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))); });
      const file = path.join(directory, `${width}-${theme}.png`); await page.screenshot({ path: file });
      screenshots.push({ file: path.relative(repo, file).replaceAll("\\", "/"), sha256: hash(fs.readFileSync(file)), theme, geometry });
    }
  }
  mark("compiled renderer reveals real local parser errors without manual scrolling in light/dark at 1440x1000 and 1120x760, including repeated identical failures");
  for (const name of [/03-空文档/, /04-超限文档/]) { await list.getByRole("button", { name }).click(); await assertVisibleError(/文档必须是非空普通文件，且不超过 32 MB/); }
  mark("empty and oversized reads fail visibly after previous parser errors, preserving the director draft");
  await list.getByRole("button", { name: /01-正常脚本/ }).click(); await page.getByLabel("本地文件预览", { exact: true }).waitFor();
  assert.match(await page.getByLabel("本地文件预览", { exact: true }).innerText(), /本地异常恢复验收/); assert.equal(await page.locator('.ai-file-panel [role="alert"]').count(), 0);
  await page.getByRole("button", { name: "关闭文件预览", exact: true }).click();
  await page.reload(); await enter(); await page.waitForFunction(value => document.querySelector("#ai-director-prompt")?.value === value, draft);
  const final = await application.evaluate(() => globalThis.fixture.stats());
  assert.deepEqual(final.current.messages, initial.original.messages); assert.deepEqual(final.current.generationPlan, initial.original.generationPlan); assert.deepEqual(final.current.conversation.workspace, initial.original.conversation.workspace); assert.deepEqual(final.workbench, initial.workbench);
  for (const key of ["jobs", "network", "subprocesses", "confirmations"]) assert.equal(final[key], 0); assert.deepEqual(errors, []); assert.deepEqual(originals(), originalHashes);
  const reopened = await application.evaluate(() => globalThis.fixture.shutdown()); shutdown = true;
  assert.deepEqual(reopened.current, final.current); assert.deepEqual(reopened.workbench, final.workbench); assert.equal(reopened.integrity, "ok");
  await application.close(); const exit = await terminal; assert.deepEqual(exit, { code: 0, signal: null }); assert.deepEqual(bindings(), before);
  mark("normal read recovery, reload, SQLite reopen and draft persistence pass; original files, plan, messages, permissions and workbench unchanged; model/platform/network/confirmation/subprocess counts zero");
  const report = { attemptId, startedAt, verifiedAt: new Date().toISOString(), scope: "isolated Electron compiled renderer/sandbox preload/trusted IPC/real local parsers and SQLite; synthetic documents and workspace grant; not production installed UI", checks, screenshots, buildHashes: before, originalsUnchanged: true, originalHashes, draftPersisted: true, sqliteReopened: true, runtime: final.runtime, exit, temporary, liveApiVerified: false, livePlatformVerified: false };
  record("report.json", report); process.stdout.write(JSON.stringify({ report: path.join(directory, "report.json"), checks: checks.length, screenshots: screenshots.length }, null, 2) + "\n");
} catch (error) {
  if (page && !page.isClosed()) await page.screenshot({ path: path.join(directory, "failure.png") }).catch(() => undefined);
  record("failed.json", { attemptId, startedAt, failedAt: new Date().toISOString(), error: String(error.stack ?? error), output }); throw error;
} finally {
  if (application && !closed) { if (!shutdown) await application.evaluate(async () => { await globalThis.fixture?.shutdown(); }).catch(() => undefined); await application.close().catch(() => undefined); }
  // Retain every synthetic file, isolated profile, screenshot and failed attempt.
}
