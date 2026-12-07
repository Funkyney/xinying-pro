import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { chromium } from "playwright-core";
import { build } from "vite";
import react from "@vitejs/plugin-react";

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const output = path.join(appDir, "test-results", "ai-conversation-management-20261204"), staticDir = path.join(output, "harness");
fs.mkdirSync(output, { recursive: true });
await build({ configFile: false, root: appDir, base: "/", plugins: [react()], logLevel: "error", build: { outDir: staticDir, emptyOutDir: false, rollupOptions: { input: path.join(appDir, "scripts/fixtures/ai-conversation-management-ui.html") } } });
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };
const server = createServer((request, response) => {
  const target = path.resolve(staticDir, `.${decodeURIComponent(new URL(request.url, "http://127.0.0.1").pathname)}`);
  if (!target.startsWith(`${staticDir}${path.sep}`) || !fs.existsSync(target) || !fs.statSync(target).isFile()) { response.writeHead(404); response.end(); return; }
  response.writeHead(200, { "content-type": types[path.extname(target)] ?? "application/octet-stream" }); response.end(fs.readFileSync(target));
});
let browser;
try {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const executablePath = [process.env.XINYING_TEST_BROWSER, "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].filter(Boolean).find(file => fs.existsSync(file));
  assert.ok(executablePath);
  browser = await chromium.launch({ executablePath, headless: true, args: ["--disable-background-networking", "--disable-component-update"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.5 });
  page.setDefaultTimeout(10000);
  const origin = `http://127.0.0.1:${server.address().port}`, errors = [], blocked = [];
  await page.route("**/*", route => { if (new URL(route.request().url()).origin === origin) return route.continue(); blocked.push(route.request().url()); return route.abort(); });
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(`${origin}/scripts/fixtures/ai-conversation-management-ui.html`);
  const sidebar = page.getByRole("complementary", { name: "AI 对话历史", exact: true });
  await sidebar.locator(".ai-conversation-row").nth(6).waitFor();
  await page.screenshot({ path: path.join(output, "light.png") });
  for (const size of [{ width: 1440, height: 900 }, { width: 1024, height: 720 }, { width: 1280, height: 600 }]) {
    await page.setViewportSize(size);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const historyToggle = page.getByRole("button", { name: "对话历史", exact: true });
    if (await historyToggle.getAttribute("aria-expanded") === "false") await historyToggle.click();
    await sidebar.waitFor({ state: "visible" });
    for (const label of ["删除对话：新的导演对话", "最近删除", "新建导演对话", "管理"]) {
      const target = label.startsWith("删除") ? sidebar.getByRole("button", { name: label, exact: true }) : sidebar.getByRole("button", { name: label, exact: true });
      await target.scrollIntoViewIfNeeded();
      assert.equal(await target.evaluate(node => { const r = node.getBoundingClientRect(); return r.width >= 30 && r.height >= 30 && node.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); }), true, `${label} is not hittable at ${size.width}x${size.height}`);
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  const textarea = page.getByRole("textbox", { name: "给 AI 导演的消息", exact: true });
  await textarea.fill("删除前自动保存的最新草稿");
  await sidebar.getByRole("button", { name: "删除对话：新的导演对话", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "删除这个对话？", exact: true });
  await dialog.waitFor(); assert.equal(await dialog.getByRole("button", { name: "取消", exact: true }).evaluate(node => document.activeElement === node), true);
  await page.screenshot({ path: path.join(output, "confirm.png") });
  await page.keyboard.press("Escape"); await dialog.waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => window.conversationManagementFixture.calls.filter(call => call.action === "remove").length), 0);
  await sidebar.getByRole("button", { name: "删除对话：新的导演对话", exact: true }).click(); await dialog.getByRole("button", { name: "删除对话", exact: true }).click();
  await sidebar.getByText("已将 1 个对话移到最近删除", { exact: true }).waitFor();
  assert.equal(await textarea.inputValue(), "保留原来的草稿");
  assert.equal(await page.evaluate(() => window.conversationManagementFixture.records.find(row => row.conversation.id === "fixture-0").conversation.draft), "删除前自动保存的最新草稿");
  await sidebar.getByRole("button", { name: "最近删除", exact: true }).click();
  await sidebar.getByRole("button", { name: "恢复对话：新的导演对话", exact: true }).click();
  await sidebar.getByText("最近删除为空", { exact: true }).waitFor();
  await sidebar.getByRole("button", { name: "返回对话", exact: true }).click();
  await sidebar.getByRole("button", { name: "管理", exact: true }).click();
  await sidebar.getByRole("checkbox", { name: "选择对话：城市街景 · 分镜讨论", exact: true }).check();
  await sidebar.getByRole("checkbox", { name: "选择对话：角色动作 · 提示词草稿", exact: true }).check();
  await page.screenshot({ path: path.join(output, "batch.png") });
  await sidebar.getByRole("button", { name: "删除所选", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "删除对话", exact: true }).click();
  await sidebar.getByText("已将 2 个对话移到最近删除", { exact: true }).waitFor();
  await sidebar.getByRole("button", { name: "完成", exact: true }).click();
  await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; document.documentElement.style.colorScheme = "dark"; });
  await page.screenshot({ path: path.join(output, "dark.png") });
  await page.emulateMedia({ reducedMotion: "reduce", contrast: "more" });
  await sidebar.getByRole("button", { name: "删除对话：夏日篮球 · 产品创意", exact: true }).click();
  await page.getByRole("dialog").waitFor();
  assert.equal(await page.getByRole("dialog").evaluate(node => getComputedStyle(node).backdropFilter), "none");
  await page.keyboard.press("Escape");
  assert.deepEqual(errors, []); assert.deepEqual(blocked, []);
  const calls = await page.evaluate(() => window.conversationManagementFixture.calls);
  assert.equal(calls.filter(call => call.action === "remove").length, 2); assert.equal(calls.filter(call => call.action === "restore").length, 1);
  assert.equal(calls.filter(call => call.action === "create").length, 0);
  fs.writeFileSync(path.join(output, "verification.json"), JSON.stringify({ passed: true, syntheticOnly: true, externalRequests: blocked.length, errors, calls }, null, 2));
  process.stdout.write("Conversation UI verified: single/batch delete, restore, draft preservation, focus/Escape, light/dark, 3 desktop layouts; no external requests.\n");
} finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); }
