import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { chromium } from "playwright-core";
import { build } from "vite";
import react from "@vitejs/plugin-react";

// Production React composer, synthetic host API only. No installed profile,
// directory access, cloud model, media upload, login or generation request.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const output = path.join(repo, "test-results", "ai-full-access-20261204"), staticDir = path.join(output, "harness");
fs.mkdirSync(output, { recursive: true });
await build({ configFile: false, root: repo, base: "/", plugins: [react()], logLevel: "error", build: { outDir: staticDir, emptyOutDir: false,
  rollupOptions: { input: path.join(repo, "scripts/fixtures/ai-conversation-management-ui.html") } } });
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };
const server = createServer((request, response) => {
  const file = path.resolve(staticDir, `.${decodeURIComponent(new URL(request.url, "http://127.0.0.1").pathname)}`);
  if (!file.startsWith(`${staticDir}${path.sep}`) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { response.writeHead(404); response.end(); return; }
  response.writeHead(200, { "content-type": types[path.extname(file)] ?? "application/octet-stream" }); response.end(fs.readFileSync(file));
});
let browser;
try {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const executablePath = [process.env.XINYING_TEST_BROWSER, "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].filter(Boolean).find(file => fs.existsSync(file)); assert.ok(executablePath);
  browser = await chromium.launch({ executablePath, headless: true, args: ["--disable-background-networking", "--disable-component-update"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.25 }); page.setDefaultTimeout(10000);
  const origin = `http://127.0.0.1:${server.address().port}`, errors = [], blocked = [];
  await page.route("**/*", route => { if (new URL(route.request().url()).origin === origin) return route.continue(); blocked.push(route.request().url()); return route.abort(); });
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(`${origin}/scripts/fixtures/ai-conversation-management-ui.html`);
  const toggle = page.getByRole("switch", { name: "完全访问", exact: true }), textarea = page.getByRole("textbox", { name: "给 AI 导演的消息", exact: true });
  await toggle.waitFor(); assert.equal(await toggle.getAttribute("aria-checked"), "false");
  const text = "素材在 N:\\AIDOL企划\\JIN歌曲演唱，请先查看女孩参考图并分析歌曲，再用 Seedance20 写提示词。";
  await textarea.fill(text); await page.screenshot({ path: path.join(output, "light-off.png") });
  await toggle.focus(); await page.keyboard.press("Space"); await page.getByText("当前对话已开启", { exact: true }).waitFor();
  assert.equal(await toggle.getAttribute("aria-checked"), "true"); assert.equal(await textarea.inputValue(), text);
  await page.screenshot({ path: path.join(output, "light-on.png") });
  for (const size of [{ width: 1440, height: 900 }, { width: 1024, height: 720 }, { width: 1280, height: 600 }]) {
    await page.setViewportSize(size);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const layout = await toggle.evaluate(node => { const r = node.getBoundingClientRect(), t = document.querySelector("textarea").getBoundingClientRect();
      return { hit: node.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)), height: r.height, within: r.bottom <= innerHeight, below: r.top > t.bottom }; });
    assert.equal(layout.hit && layout.within && layout.below && layout.height >= 32, true, JSON.stringify({ size, layout }));
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; document.documentElement.style.colorScheme = "dark"; });
  await page.screenshot({ path: path.join(output, "dark-on.png") });
  await page.getByRole("complementary", { name: "AI 对话历史", exact: true }).getByRole("button", { name: "城市街景 · 分镜讨论", exact: true }).click();
  assert.equal(await toggle.getAttribute("aria-checked"), "false");
  await page.getByRole("complementary", { name: "AI 对话历史", exact: true }).getByRole("button", { name: "新的导演对话", exact: true }).click();
  await page.getByText("当前对话已开启", { exact: true }).waitFor();
  await page.emulateMedia({ reducedMotion: "reduce", contrast: "more" });
  await toggle.click(); await page.getByText("未开启", { exact: true }).waitFor();
  assert.equal(await toggle.locator(".ai-access-track > span").evaluate(node => getComputedStyle(node).transitionDuration), "0s");
  const calls = await page.evaluate(() => window.conversationManagementFixture.calls);
  assert.deepEqual(calls.filter(x => x.action === "full-access").map(x => x.enabled), [true, false]);
  assert.deepEqual(errors, []); assert.deepEqual(blocked, []);
  fs.writeFileSync(path.join(output, "verification.json"), JSON.stringify({ passed: true, syntheticOnly: true, errors, externalRequests: blocked.length, calls }, null, 2));
  process.stdout.write("Full access composer verified: keyboard toggle, real-grant state, retained draft, chat isolation, light/dark, 3 desktop sizes, reduced motion; no external requests.\n");
} finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); }
