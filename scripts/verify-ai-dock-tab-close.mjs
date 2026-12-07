import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { _electron as electron } from "playwright-core";

// Isolated production renderer/preload/IPC only. Synthetic accepted receipts;
// closing previews must never submit, upload, generate or change permissions.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-dock-tab-close-"));
const content = path.join(temporary, "content"), evidence = path.join(repo, "test-results", `ai-dock-tab-close-${randomUUID()}`);
fs.mkdirSync(content); fs.mkdirSync(evidence, { recursive: true });
for (const [name, background] of [["reference.png", "#c4dfce"], ["second.png", "#a2c5e1"]]) {
  await sharp({ create: { width: 960, height: 540, channels: 3, background } }).png().toFile(path.join(content, name));
}
const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const originals = Object.fromEntries(fs.readdirSync(content).map(name => [name, hash(path.join(content, name))]));
const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
let application, page, closed = false;
const errors = [];
try {
  application = await electron.launch({ args: [path.join(repo, "scripts/fixtures/ai-chat-delivery.cjs"), repo, temporary, "--chat-reedit", "--chat-image-edit"], cwd: temporary, env });
  page = await application.firstWindow(); page.setDefaultTimeout(15_000); page.on("pageerror", error => errors.push(error.message));
  await page.getByRole("button", { name: "更多", exact: true }).click(); await page.getByRole("button", { name: "AI 导演", exact: true }).click();
  const composer = page.getByRole("textbox", { name: "给 AI 导演的消息", exact: true });
  await composer.waitFor(); await page.waitForFunction(() => !document.querySelector("#ai-director-prompt")?.disabled);
  await application.evaluate(() => globalThis.fixture.begin()); await page.getByText(/图片 · 正在生成/).waitFor();
  await application.evaluate(() => globalThis.fixture.finish()); await page.getByText(/2 个结果已进入结果库/).waitFor();
  const before = await application.evaluate(() => globalThis.fixture.editState());
  const cards = page.locator(".ai-chat-result-grid .ai-chat-result"), dock = page.locator(".ai-director-dock"), tabs = dock.getByRole("tablist");
  const names = await cards.locator("footer > span").allTextContents(); assert.equal(names.length, 2);
  const open = index => cards.nth(index).getByRole("button", { name: /^查看 / }).click();
  const close = name => tabs.getByRole("button", { name: `关闭 ${name}`, exact: true }).click();
  const selected = async name => {
    await page.waitForFunction(value => document.querySelector('.ai-director-dock [role="tab"][aria-selected="true"]')?.textContent === value, name);
    assert.equal(await dock.isVisible(), true); assert.equal(await tabs.getByRole("tab", { name, exact: true }).getAttribute("aria-selected"), "true");
  };
  const quickPrompt = dock.getByRole("textbox", { name: "图片修改要求", exact: true });
  await open(0); await quickPrompt.fill("保留这份快捷改图草稿，不提交。");
  await open(1); await close(names[0]); await selected(names[1]);
  assert.equal(await tabs.getByRole("tab", { name: names[0], exact: true }).count(), 0);
  await open(0); assert.equal(await quickPrompt.inputValue(), "保留这份快捷改图草稿，不提交。");
  await close(names[0]); await selected(names[1]); // Closing the active last tab selects its left neighbour.
  await open(0); await tabs.getByRole("tab", { name: names[1], exact: true }).click();
  await close(names[1]); await selected(names[0]); // Closing the active middle tab selects its right neighbour.
  await cards.nth(0).getByRole("button", { name: "重新编辑", exact: true }).click();
  const editorPrompt = dock.getByRole("textbox", { name: "重新编辑提示词", exact: true });
  await editorPrompt.fill("完整编辑的未提交草稿，也不能因关闭其他标签丢失。");
  await open(1); await close(names[1]); await selected(`编辑 · ${names[0]}`);
  assert.equal(await editorPrompt.inputValue(), "完整编辑的未提交草稿，也不能因关闭其他标签丢失。");
  await close(`编辑 · ${names[0]}`); await selected(names[0]);
  await cards.nth(0).getByRole("button", { name: "重新编辑", exact: true }).click();
  assert.equal(await editorPrompt.inputValue(), "完整编辑的未提交草稿，也不能因关闭其他标签丢失。");
  await dock.getByRole("button", { name: "收起编辑", exact: true }).click(); await selected(names[0]);
  await close(names[0]); await selected("备忘");
  for (const name of ["生成方案", "文件", "项目素材", "备忘"]) assert.equal(await tabs.getByRole("tab", { name, exact: true }).count(), 1);
  await open(0); await page.getByRole("button", { name: "收起右侧工作区", exact: true }).click();
  assert.equal(await dock.isHidden(), true);
  await open(1); await selected(names[1]); assert.equal(await tabs.getByRole("tab", { name: names[0], exact: true }).count(), 1);
  await page.waitForFunction(() => { const image = document.querySelector('.ai-director-dock .ai-chat-result-expanded img'); return image?.complete && image.naturalWidth > 0; });
  const screenshot = path.join(evidence, "surviving-tabs.png"); await page.screenshot({ path: screenshot, animations: "disabled" });
  const after = await application.evaluate(() => globalThis.fixture.editState());
  assert.deepEqual(after, before); for (const [name, digest] of Object.entries(originals)) assert.equal(hash(path.join(content, name)), digest);
  assert.deepEqual(errors, []); assert.equal(after.network, 0); assert.equal(after.subprocesses, 0);
  await application.evaluate(() => globalThis.fixture.shutdown()); await application.close(); closed = true;
  const report = { ok: true, verifiedAt: new Date().toISOString(), scope: "isolated compiled production Electron renderer/preload/IPC; synthetic accepted image receipts only",
    checks: ["close inactive tab preserves selected tab", "close active tab chooses right then left surviving neighbour", "last dynamic tab returns to pinned pane without collapsing dock", "full re-edit and quick-edit drafts survive other tab closure and reopening", "explicit editor return still selects its own source image", "only collapse hides the dock; reopening keeps surviving tabs", "no new tasks, confirmations, uploads, external network or permission/plan/source changes"],
    screenshot, temporary, realOfficialGenerationVerified: false };
  fs.writeFileSync(path.join(evidence, "report.json"), JSON.stringify(report, null, 2)); process.stdout.write(JSON.stringify(report, null, 2));
} catch (error) {
  await page?.screenshot({ path: path.join(evidence, "failure.png") }).catch(() => undefined);
  fs.writeFileSync(path.join(evidence, "failure.json"), JSON.stringify({ error: String(error.stack ?? error), temporary, errors }, null, 2)); throw error;
} finally {
  if (application && !closed) { await application.evaluate(async () => globalThis.fixture?.shutdown()).catch(() => undefined); await application.close().catch(() => undefined); }
}
