import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { pureMcpPreviewLayout } from "./packaging/pure-mcp-preview-layout.mjs";

// Read-only DOM verification of the exact user-authorized, already-switched
// local preview. No navigation, input, theme changes, API calls or profile copy.
assert.equal(process.argv.length, 3);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const layout = pureMcpPreviewLayout(process.argv[2], repo);
const profile = path.join(process.env.APPDATA, "xinying-pro-pure-mcp-local-preview");
const marker = JSON.parse(fs.readFileSync(path.join(profile, ".xinying-preview-profile.json"), "utf8"));
assert.deepEqual(marker, { schemaVersion: 1, build: "pure-mcp-local-v1" });
const receipt = JSON.parse(fs.readFileSync(path.join(profile, "data/preview-browser.json"), "utf8"));
assert.ok(Number.isInteger(receipt.port) && receipt.port >= 1024 && receipt.port <= 65535);
assert.match(receipt.browserPath, /^\/devtools\/browser\/[\w-]+$/);
const browser = await chromium.connectOverCDP(`ws://127.0.0.1:${receipt.port}${receipt.browserPath}`, { noDefaults: true, timeout: 5000 });
try {
  const pages = browser.contexts().flatMap(value => value.pages()).filter(page => {
    try { return fileURLToPath(page.url()) === path.join(layout.archive, "dist/index.html"); } catch { return false; }
  });
  assert.equal(pages.length, 1, "Exact updated preview renderer missing");
  const page = pages[0];
  await page.locator(".global-director-button").waitFor();
  const ui = await page.evaluate(() => {
    const button = document.querySelector(".global-director-button"), bar = document.querySelector(".global-tabbar");
    const box = button.getBoundingClientRect(), dock = bar.getBoundingClientRect();
    return {
      theme: document.documentElement.dataset.theme,
      centered: Math.abs(box.x + box.width / 2 - innerWidth / 2) < 1,
      diameter: getComputedStyle(button).width, radius: getComputedStyle(button).borderRadius,
      lightOpacity: getComputedStyle(document.querySelector(".global-director-material-light")).opacity,
      darkOpacity: getComputedStyle(document.querySelector(".global-director-material-dark")).opacity,
      enabled: !button.disabled, hit: button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)),
      labels: [...bar.querySelectorAll("button")].map(node => node.getAttribute("aria-label")),
      clip: { x: Math.max(0, dock.x - 12), y: Math.max(0, box.top - 8), width: Math.min(innerWidth, dock.width + 24), height: innerHeight - Math.max(0, box.top - 8) },
    };
  });
  assert.equal(ui.centered, true); assert.equal(ui.diameter, "60px"); assert.equal(ui.radius, "50%");
  assert.equal(ui.enabled, true); assert.equal(ui.hit, true);
  assert.equal(ui.lightOpacity, ui.theme === "light" ? "1" : "0");
  assert.equal(ui.darkOpacity, ui.theme === "dark" ? "1" : "0");
  assert.ok(ui.labels.includes("AI 导演"));
  const screenshot = path.join(layout.outputRoot, "director-entry-live.png");
  await page.screenshot({ path: screenshot, clip: ui.clip });
  const report = { ok: true, packageDirectory: layout.directory, checkedAt: new Date().toISOString(), readOnlyDomCheck: true, officialCalls: 0, themeChanged: false, ui, screenshot };
  fs.writeFileSync(path.join(layout.outputRoot, "director-entry-live.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
} finally { await browser.close(); }
