import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { build } from "vite";
import react from "@vitejs/plugin-react";

// Use the production navigation component in a disconnected browser harness.
// Never open an installed app, a real user profile, or an official endpoint.
const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outputDir = path.join(appDir, "test-results", "director-entry-20261204");
fs.mkdirSync(outputDir, { recursive: true });
const executablePath = [process.env.XINYING_TEST_BROWSER, "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Google/Chrome/Application/chrome.exe"].filter(Boolean).find(candidate => fs.existsSync(candidate));
assert.ok(executablePath, "A local Chromium browser is required");

let browser;
const staticDir = path.join(outputDir, "harness");
await build({ configFile: false, root: appDir, base: "/", plugins: [react()], logLevel: "error", build: { outDir: staticDir, emptyOutDir: false, rollupOptions: { input: path.join(appDir, "prototypes/ai-director-entry-20261204/live.html") } } });
const contentTypes = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml" };
const server = createServer((request, response) => {
  const target = path.resolve(staticDir, `.${decodeURIComponent(new URL(request.url, "http://127.0.0.1").pathname)}`);
  if (!target.startsWith(`${staticDir}${path.sep}`) || !fs.existsSync(target) || !fs.statSync(target).isFile()) { response.writeHead(404); response.end(); return; }
  response.writeHead(200, { "Content-Type": contentTypes[path.extname(target)] ?? "application/octet-stream" });
  response.end(fs.readFileSync(target));
});
try {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  process.stdout.write("Isolated UI server ready\n");
  const address = server.address();
  const origin = `http://127.0.0.1:${address.port}`;
  browser = await chromium.launch({ executablePath, headless: true, args: ["--disable-background-networking", "--disable-component-update"] });
  process.stdout.write("Isolated Chromium ready\n");
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.5 });
  page.setDefaultTimeout(15_000);
  const errors = [], blockedRequests = [];
  page.on("pageerror", error => { errors.push(error.message); process.stderr.write(`UI error: ${error.message}\n`); });
  await page.route("**/*", route => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    blockedRequests.push(new URL(route.request().url()).origin);
    return route.abort();
  });
  await page.goto(`${origin}/prototypes/ai-director-entry-20261204/live.html`, { waitUntil: "domcontentloaded", timeout: 20_000 });
  const director = page.getByRole("button", { name: "AI 导演", exact: true });
  const more = page.getByRole("button", { name: "更多", exact: true });
  await director.waitFor();
  process.stdout.write("Production navigation rendered\n");
  await page.evaluate(() => document.fonts.ready);

  const measure = () => page.evaluate(() => {
    const button = document.querySelector(".global-director-button");
    const bar = document.querySelector(".global-tabbar");
    const b = button.getBoundingClientRect(), r = bar.getBoundingClientRect();
    const light = document.querySelector(".global-director-material-light"), dark = document.querySelector(".global-director-material-dark");
    return {
      width: innerWidth, height: innerHeight, centered: Math.abs(b.x + b.width / 2 - innerWidth / 2) < 1,
      diameter: getComputedStyle(button).width, radius: getComputedStyle(button).borderRadius,
      compact: bar.classList.contains("compact"), theme: document.documentElement.dataset.theme,
      buttonBottom: b.bottom, labelBottom: document.querySelector(".global-director-label").getBoundingClientRect().bottom,
      hit: button.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)),
      lightOpacity: getComputedStyle(light).opacity, darkOpacity: getComputedStyle(dark).opacity,
      barLeft: r.left, barRight: r.right,
      labels: [...bar.querySelectorAll("button")].map(node => node.getAttribute("aria-label")),
      transform: getComputedStyle(button).transform,
    };
  });
  const check = (value) => {
    assert.equal(value.centered, true, `Director is not centered: ${JSON.stringify(value)}`);
    assert.equal(value.diameter, "60px");
    assert.equal(value.radius, "50%");
    assert.equal(value.hit, true);
    assert.ok(value.labelBottom <= value.height - 12, "Label is clipped by the viewport");
    assert.ok(value.barLeft >= 0 && value.barRight <= value.width, "Dock overflows the viewport");
  };

  const layouts = [];
  for (const width of [1920, 1440, 960, 640, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.mouse.move(0, 0);
    await page.waitForTimeout(230);
    const value = await measure(); check(value);
    assert.deepEqual(value.labels, ["总览", "生成工作台", "虚拟人像", "AI 导演", "结果库", "更多"]);
    layouts.push(value);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  const light = await measure();
  process.stdout.write("Responsive light layouts verified\n");
  assert.equal(light.lightOpacity, "1"); assert.equal(light.darkOpacity, "0");
  await page.screenshot({ path: path.join(outputDir, "light.png") });

  // Native keyboard activation must open the same existing route, without More.
  await director.focus(); await page.keyboard.press("Enter");
  await page.locator('[data-current-page="director"]').waitFor();
  assert.equal(await director.getAttribute("aria-current"), "page");
  assert.equal(await more.evaluate(node => node.classList.contains("active")), false);
  await more.click();
  const popover = page.getByRole("region", { name: "更多功能", exact: true });
  assert.equal(await popover.locator(".global-nav-popover-links button").count(), 5);
  assert.equal(await popover.getByRole("button", { name: "AI 导演", exact: true }).count(), 0);
  await popover.getByRole("button", { name: "夜间模式", exact: true }).click();
  await more.click(); await page.mouse.move(0, 0); await page.waitForTimeout(230);
  const dark = await measure(); check(dark);
  assert.equal(dark.theme, "dark"); assert.equal(dark.lightOpacity, "0"); assert.equal(dark.darkOpacity, "1");
  await page.screenshot({ path: path.join(outputDir, "dark.png") });

  await page.evaluate(() => window.directorEntryPreview.setPage("studio"));
  await page.locator('[data-current-page="studio"]').waitFor();
  const center = await director.boundingBox();
  await page.mouse.move(center.x + center.width / 2, center.y + center.height / 2);
  await page.mouse.down(); await page.waitForTimeout(180);
  const press = await director.evaluate(node => ({ transform: getComputedStyle(node).transform, light: getComputedStyle(node.querySelector(".global-director-press-light")).opacity }));
  assert.match(press.transform, /^matrix\(0\.96,/);
  assert.equal(press.light, "0.85");
  await page.mouse.move(0, 0); await page.mouse.up();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await director.hover(); await page.mouse.down();
  assert.equal(await director.evaluate(node => getComputedStyle(node).transform), "none");
  await page.mouse.move(0, 0); await page.mouse.up();
  await page.emulateMedia({ reducedMotion: "no-preference" });

  const compactLayouts = [];
  for (const current of ["studio", "director", "results", "settings"]) {
    await page.evaluate(value => { window.directorEntryPreview.setPage(value); window.directorEntryPreview.setCompact(true); }, current);
    await page.locator(".global-tabbar.compact").waitFor(); await page.waitForTimeout(230);
    const value = await measure(); check(value); assert.equal(value.labels.length, 3);
    compactLayouts.push(value);
    if (current === "director") await page.screenshot({ path: path.join(outputDir, "dark-compact.png") });
    await director.click();
    await page.locator('[data-current-page="director"]').waitFor();
    await page.locator(".global-tabbar:not(.compact)").waitFor();
  }

  // High contrast must not leave a white icon on a forced white surface.
  await page.emulateMedia({ forcedColors: "active" });
  const contrast = await director.evaluate(node => ({ material: getComputedStyle(node.querySelector(".global-director-material-dark")).display, color: getComputedStyle(node).color, background: getComputedStyle(node).backgroundColor, outline: getComputedStyle(node).borderWidth }));
  assert.equal(contrast.material, "none"); assert.notEqual(contrast.color, contrast.background); assert.equal(contrast.outline, "2px");
  assert.deepEqual(errors, []); assert.deepEqual(blockedRequests, []);
  const report = { ok: true, isolated: true, installedAppTouched: false, externalRequests: 0, layouts, light, dark, press, compactLayouts, contrast, screenshots: ["light.png", "dark.png", "dark-compact.png"].map(name => path.join(outputDir, name)) };
  fs.writeFileSync(path.join(outputDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
  process.exitCode = 1;
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
