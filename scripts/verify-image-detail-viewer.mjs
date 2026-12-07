import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { _electron as electron } from "playwright-core";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-image-details-"));
const content = path.join(temporary, "content"), evidence = path.join(repo, "test-results", `image-details-${randomUUID()}`);
fs.mkdirSync(content); fs.mkdirSync(evidence, { recursive: true });
// Deliberately different thumbnail and original pixels so a thumbnail cannot
// accidentally satisfy the original-image acceptance checks.
await sharp(Buffer.from('<svg width="4000" height="2000"><defs><linearGradient id="g"><stop stop-color="#225c9c"/><stop offset="1" stop-color="#e8ad5d"/></linearGradient></defs><rect width="4000" height="2000" fill="url(#g)"/><circle cx="2000" cy="1000" r="650" fill="#e3ddd0"/><path d="M1200 1400L2000 300L2800 1400Z" fill="#27546e"/><text x="2000" y="1730" text-anchor="middle" font-size="120" fill="#172335">ORIGINAL 4000 × 2000</text></svg>')).png().toFile(path.join(content, "reference.png"));
await sharp({ create: { width: 200, height: 100, channels: 3, background: "#aab9d0" } }).png().toFile(path.join(content, "thumbnail.png"));
const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const originals = Object.fromEntries(["reference.png", "thumbnail.png"].map(name => [name, hash(path.join(content, name))]));
const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
let application, page, closed = false;
const screenshots = [], errors = [];
try {
  application = await electron.launch({ args: [path.join(repo, "scripts/fixtures/ai-chat-delivery.cjs"), repo, temporary, "--image-details"], cwd: temporary, env });
  page = await application.firstWindow(); page.setDefaultTimeout(15_000);
  page.on("pageerror", error => errors.push(error.message));
  await page.getByRole("button", { name: "更多", exact: true }).click();
  await page.getByRole("button", { name: "AI 导演", exact: true }).click();
  await page.getByRole("textbox", { name: "给 AI 导演的消息", exact: true }).waitFor();
  await page.waitForFunction(() => !document.querySelector("#ai-director-prompt")?.disabled);
  const initial = await application.evaluate(() => globalThis.fixture.stats());
  await application.evaluate(() => globalThis.fixture.begin());
  await page.getByText(/图片 · 正在生成/).waitFor();
  await application.evaluate(() => globalThis.fixture.finish());
  await page.getByText(/2 个结果已进入结果库/).waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll(".ai-chat-result-grid img")].length === 2 && [...document.querySelectorAll(".ai-chat-result-grid img")].every(img => img.complete && img.naturalWidth === 200));
  const first = page.locator(".ai-chat-result-grid .ai-chat-result").first();
  await first.getByRole("button", { name: /^查看 / }).click();
  const expanded = page.locator(".ai-chat-result-expanded"), trigger = expanded.getByRole("button", { name: /^放大查看 / });
  await expanded.locator("img").waitFor();
  const before = await application.evaluate(() => globalThis.fixture.stats());
  assert.ok(before.detailRequests.length > 0 && before.detailRequests.every(url => url.endsWith("fixture-thumb.png")), "Opening chat/right pane must not read the original");
  const selectedName = await first.locator("footer > span").innerText();
  const expectedOriginal = before.results.find(item => item.name === selectedName)?.outputUrl; assert.ok(expectedOriginal);
  const scroll = () => page.evaluate(() => [".ai-transcript", ".ai-director-dock"].map(selector => document.querySelector(selector)?.scrollTop ?? null));
  const scrollBefore = await scroll();
  await trigger.click();
  const viewer = page.locator("dialog.image-detail-viewer"), pixels = viewer.locator(".image-detail-pixels"), stage = viewer.locator(".image-detail-stage");
  await page.waitForFunction(() => document.querySelector(".image-detail-pixels")?.naturalWidth === 4000);
  assert.equal(await pixels.getAttribute("src"), expectedOriginal);
  assert.match(await viewer.locator("footer").innerText(), /原图 · 4000 × 2000/);
  assert.equal(await viewer.evaluate(node => node.matches(":modal")), true);
  const percentage = async () => parseInt(await viewer.locator("output").innerText(), 10);
  const fit = await percentage();
  const box = await stage.boundingBox(); assert.ok(box);
  await page.mouse.move(box.x + box.width * .7, box.y + box.height * .4);
  await page.mouse.wheel(0, -80);
  await page.waitForFunction(value => parseInt(document.querySelector(".image-detail-tools output").textContent, 10) > value, fit);
  assert.deepEqual(await scroll(), scrollBefore, "Wheel zoom must not scroll the underlying chat");
  await viewer.getByRole("button", { name: "按一比一像素查看", exact: true }).click();
  assert.equal(await percentage(), 100);
  const transform = () => pixels.evaluate(node => new DOMMatrix(getComputedStyle(node).transform).toJSON());
  const from = await transform();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down(); await page.mouse.move(box.x + box.width / 2 + 140, box.y + box.height / 2 + 80, { steps: 5 }); await page.mouse.up();
  const moved = await transform();
  assert.ok(Math.abs(moved.e - from.e - 140) < 2 && Math.abs(moved.f - from.f - 80) < 2, "Pointer capture pans the image");
  assert.equal(await stage.getAttribute("data-dragging"), "false");
  await page.keyboard.press("0"); assert.equal(await percentage(), fit);
  await stage.dblclick(); assert.equal(await percentage(), 100);
  await stage.dblclick(); assert.equal(await percentage(), fit);
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const [width, height] of [[1440, 1000], [1120, 760]]) {
    await page.setViewportSize({ width, height });
    for (const theme of ["light", "dark"]) {
      await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
      await viewer.getByRole("button", { name: "适应", exact: true }).click();
      const geometry = await viewer.evaluate(node => ({ width: node.clientWidth, scrollWidth: node.scrollWidth, height: node.clientHeight, scrollHeight: node.scrollHeight }));
      assert.ok(geometry.scrollWidth <= geometry.width + 2 && geometry.scrollHeight <= geometry.height + 2, JSON.stringify(geometry));
      const screenshot = path.join(evidence, `${width}-${theme}.png`);
      await page.screenshot({ path: screenshot, animations: "disabled" }); screenshots.push(screenshot);
    }
  }
  // Native dialog contains keyboard focus and Escape only dismisses the image.
  await page.keyboard.press("Tab");
  assert.equal(await viewer.evaluate(node => node.contains(document.activeElement)), true);
  await page.keyboard.press("Escape"); await viewer.waitFor({ state: "detached" });
  assert.equal(await expanded.isVisible(), true); assert.equal(await trigger.evaluate(node => node === document.activeElement), true);
  assert.equal(await page.getByRole("textbox", { name: "给 AI 导演的消息", exact: true }).inputValue(), initial.conversation.draft);
  await trigger.click(); await viewer.waitFor(); await viewer.getByRole("button", { name: "关闭大图查看", exact: true }).click();
  await viewer.waitFor({ state: "detached" });
  const stats = await application.evaluate(() => globalThis.fixture.stats());
  assert.equal(stats.jobs, 1); assert.equal(stats.results.length, 2); assert.equal(stats.saves, 0); assert.equal(stats.exports.length, 0);
  assert.equal(stats.network, 0); assert.equal(stats.subprocesses, 0); assert.equal(stats.confirmations, 0);
  assert.equal(stats.conversation.workspace.platformUpload, false); assert.equal(stats.conversation.draft, initial.conversation.draft);
  for (const [name, digest] of Object.entries(originals)) assert.equal(hash(path.join(content, name)), digest);
  assert.deepEqual(errors, []);
  const reopened = await application.evaluate(() => globalThis.fixture.shutdown());
  assert.equal(reopened.conversation.draft, initial.conversation.draft); assert.equal(reopened.messages.filter(message => message.generationDelivery).length, 1);
  await application.close(); closed = true;
  const report = { verifiedAt: new Date().toISOString(), scope: "isolated compiled Electron renderer/preload/trusted IPC/SQLite; synthetic image receipts and local HTTPS protocol fixture", checks: ["thumbnail first, exact original only on explicit enlarge", "actual 4000 × 2000 decode", "native top-layer dialog and focus containment/restore", "cursor wheel zoom without underlying scroll", "1:1, pointer capture pan, fit, double-click, keyboard and resize", "light/dark at two sizes with reduced motion", "no generation/upload/download/permission change or original modification", "draft and reopened SQLite preserved"], screenshots, temporary, network: stats.network, subprocesses: stats.subprocesses, realOfficialGenerationVerified: false, imageEditingVerified: false };
  fs.writeFileSync(path.join(evidence, "report.json"), JSON.stringify(report, null, 2)); process.stdout.write(JSON.stringify(report, null, 2));
} catch (error) {
  await page?.screenshot({ path: path.join(evidence, "failure.png") }).catch(() => undefined);
  fs.writeFileSync(path.join(evidence, "failure.json"), JSON.stringify({ error: String(error.stack ?? error), temporary, errors }, null, 2)); throw error;
} finally {
  if (application && !closed) { await application.evaluate(async () => globalThis.fixture?.shutdown()).catch(() => undefined); await application.close().catch(() => undefined); }
}
