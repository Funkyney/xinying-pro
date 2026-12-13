import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";

// Actual renderer/preload/trusted IPC/SQLite/attachments. Only native clipboard
// CONTENTS are synthetic; never read/change the desktop clipboard, keys, model,
// official account, production profile or existing conversations.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-clipboard-ui-"));
const content = path.join(temporary, "content"); fs.mkdirSync(content);
const files = ["script.txt", "reference.png", "物料文件夹"].map(name => path.join(content, name));
fs.writeFileSync(files[0], "本机粘贴验收，不发送模型或心影。");
fs.writeFileSync(files[1], Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZVAAAAABJRU5ErkJggg==", "base64"));
fs.mkdirSync(files[2]);
const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
// Linux CI launches this UI check under Xvfb; retain only its display routing,
// not the runner's broader environment or any configured model credentials.
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP", "DISPLAY", "XAUTHORITY"]) if (process.env[name]) env[name] = process.env[name];
let application, shutDown = false;
try {
  application = await electron.launch({ args: [path.join(repo, "scripts/fixtures/ai-composer-concurrency.cjs"), repo, temporary, "clipboard"], cwd: temporary, env });
  const page = await application.firstWindow(); page.setDefaultTimeout(12000);
  const errors = []; page.on("pageerror", error => errors.push(error.message));
  await page.getByRole("navigation", { name: "工作空间导航", exact: true }).getByRole("button", { name: "AI 导演", exact: true }).click();
  await page.getByLabel("AI 对话历史", { exact: true }).getByRole("button", { name: "第一段导演创作", exact: true }).click();
  const prompt = page.getByRole("textbox", { name: "给 AI 导演的消息", exact: true }); await prompt.waitFor();
  await application.evaluate((_, files) => globalThis.fixture.clipboard(files), files);
  const paste = () => prompt.evaluate(element => {
    const event = new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: new DataTransfer() });
    element.dispatchEvent(event); return event.defaultPrevented;
  });
  assert.equal(await paste(), true);
  await page.getByRole("button", { name: "移除附件 物料文件夹", exact: true }).waitFor();
  let stats = await application.evaluate(() => globalThis.fixture.stats());
  assert.deepEqual(stats.first.draftAttachments.map(x => x.path), files);
  assert.deepEqual(stats.second.draftAttachments ?? [], []);
  assert.equal(await prompt.inputValue(), "第一段初稿");
  assert.equal(stats.first.workspace.cloudAnalysis, false); assert.equal(stats.first.workspace.platformUpload, false);
  assert.equal(await paste(), true);
  await page.getByRole("status").filter({ hasText: "正在准备附件原件" }).waitFor({ state: "hidden" });
  stats = await application.evaluate(() => globalThis.fixture.stats()); assert.equal(stats.first.draftAttachments.length, 3);
  const beforeText = await application.evaluate(() => globalThis.fixture.clipboard());
  assert.equal(await prompt.evaluate(element => {
    const data = new DataTransfer(); data.setData("text/plain", "正常粘贴的文字");
    const event = new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }); element.dispatchEvent(event); return event.defaultPrevented;
  }), false);
  assert.deepEqual(await application.evaluate(() => globalThis.fixture.clipboard()), beforeText);
  await application.evaluate((_, files) => globalThis.fixture.clipboard(files), [files[0], path.join(content, "missing.pdf")]);
  await paste(); await page.locator(".ai-error").waitFor();
  stats = await application.evaluate(() => globalThis.fixture.stats()); assert.deepEqual(stats.first.draftAttachments.map(x => x.path), files);
  assert.deepEqual([stats.network, stats.subprocesses, stats.jobs, stats.generationAttempts], [0, 0, 0, 0]); assert.deepEqual(errors, []);
  const evidence = path.join(repo, "test-results/ai-clipboard-ui.json");
  fs.mkdirSync(path.dirname(evidence), { recursive: true });
  const persisted = await application.evaluate(() => globalThis.fixture.shutdown()); shutDown = true;
  assert.deepEqual(persisted.first.draftAttachments.map(x => x.path), files);
  fs.writeFileSync(evidence, JSON.stringify({ ok: true, checkedAt: new Date().toISOString(), orderedAttachments: 3, duplicatePasteDeduplicated: true,
    textPasteUntouched: true, permissionsUnchanged: true, invalidBatchAtomic: true, persistedAfterReopen: true,
    actualRendererPreloadIpc: true, nativeClipboardContents: "synthetic", systemClipboardTouched: false, paidCalls: false }, null, 2));
  console.log(JSON.stringify({ ok: true, evidence }));
} finally {
  if (application) { if (!shutDown) await application.evaluate(() => globalThis.fixture?.shutdown()).catch(() => {}); await application.close().catch(() => {}); }
  assert.equal(path.dirname(temporary), fs.realpathSync(os.tmpdir())); assert.ok(path.basename(temporary).startsWith("xinying-clipboard-ui-"));
  await fs.promises.rm(temporary, { recursive: true, force: true, maxRetries: 12, retryDelay: 100 });
}
