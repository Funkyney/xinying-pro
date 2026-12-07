import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { _electron as electron } from "playwright-core";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-image-quick-edit-"));
const content = path.join(temporary, "content"), evidence = path.join(repo, "test-results", `ai-image-quick-edit-${randomUUID()}`);
fs.mkdirSync(content); fs.mkdirSync(evidence, { recursive: true });
for (const [name, background] of [["reference.png", "#c4dfce"], ["second.png", "#a2c5e1"]]) {
  await sharp({ create: { width: 960, height: 540, channels: 3, background } }).png().toFile(path.join(content, name));
}
const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const originals = Object.fromEntries(fs.readdirSync(content).map(name => [name, hash(path.join(content, name))]));
const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
let application, page, closed = false;
const screenshots = [], errors = [];
try {
  application = await electron.launch({ args: [path.join(repo, "scripts/fixtures/ai-chat-delivery.cjs"), repo, temporary, "--chat-reedit", "--chat-image-edit"], cwd: temporary, env });
  page = await application.firstWindow(); page.setDefaultTimeout(15_000); page.on("pageerror", error => errors.push(error.message));
  const enter = async () => {
    await page.getByRole("button", { name: "更多", exact: true }).click(); await page.getByRole("button", { name: "AI 导演", exact: true }).click();
    await page.getByRole("textbox", { name: "给 AI 导演的消息", exact: true }).waitFor();
    await page.waitForFunction(() => !document.querySelector("#ai-director-prompt")?.disabled);
  };
  await enter(); await application.evaluate(() => globalThis.fixture.begin()); await page.getByText(/图片 · 正在生成/).waitFor();
  await application.evaluate(() => globalThis.fixture.finish()); await page.getByText(/2 个结果已进入结果库/).waitFor();
  const before = await application.evaluate(() => globalThis.fixture.editState());
  const sourceState = await application.evaluate(() => globalThis.fixture.stats());
  const selectedId = sourceState.messages.find(message => message.generationDelivery?.results.length === 2).generationDelivery.results[0].id;
  const selectedOriginal = sourceState.results.find(result => result.id === selectedId);
  const selectedHash = hash(selectedOriginal.outputPath);
  await page.locator(".ai-chat-result-grid .ai-chat-result").first().getByRole("button", { name: /^查看 / }).click();
  const form = page.getByRole("region", { name: "直接修改当前图片" });
  // A section with aria-label is a native region; no paid action on preview.
  await form.getByRole("textbox", { name: "图片修改要求" }).waitFor();
  await form.getByRole("textbox", { name: "图片修改要求" }).fill("衣服改为黑色西装，人物、姿势和背景保持不变。");
  await form.getByLabel("改图模型", { exact: true }).selectOption("Seedream 5.5");
  const draft = () => page.evaluate(() => JSON.parse(localStorage.getItem(Object.keys(localStorage).find(key => key.startsWith("xinying:chat-image-quick-edit:")))));
  const initialDraft = await draft();
  // Closing a preview unmounts it: preserve exact prompt/model/request.
  await page.getByRole("tab", { name: "生成方案", exact: true }).click();
  await page.locator(".ai-chat-result-grid .ai-chat-result").first().getByRole("button", { name: /^查看 / }).click();
  assert.deepEqual(await draft(), initialDraft);
  for (const [width, height] of [[1440, 1000], [1120, 760]]) {
    await page.setViewportSize({ width, height });
    for (const theme of ["light", "dark"]) {
      await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
      await form.getByRole("textbox", { name: "图片修改要求" }).scrollIntoViewIfNeeded();
      const geometry = await form.evaluate(node => ({ width: node.clientWidth, scrollWidth: node.scrollWidth,
        controls: [...node.querySelectorAll("textarea, select, button")].map(child => ({ width: child.getBoundingClientRect().width, right: child.getBoundingClientRect().right, left: child.getBoundingClientRect().left })) }));
      assert.ok(geometry.width > 200 && geometry.scrollWidth <= geometry.width + 2, JSON.stringify(geometry));
      assert.ok(geometry.controls.every(control => control.width > 30 && control.left >= 0 && control.right <= width), JSON.stringify(geometry));
      const screenshot = path.join(evidence, `${width}-${theme}.png`); await page.screenshot({ path: screenshot, animations: "disabled" }); screenshots.push(screenshot);
    }
  }
  // Actual image-contract rejection: stop before paid dialog/enqueue.
  await application.evaluate(() => globalThis.fixture.setImageEditBlocked(true));
  await form.getByRole("button", { name: "生成修改版", exact: true }).click();
  await form.getByRole("alert").filter({ hasText: "不支持此参考图规格" }).waitFor();
  assert.equal((await application.evaluate(() => globalThis.fixture.editState())).jobs.length, 1);
  assert.equal((await application.evaluate(() => globalThis.fixture.editState())).editDialogs.length, 0);
  await form.getByRole("button", { name: "核对原提交（不重提）", exact: true }).click();
  await form.getByText("已核对：没有提交生成。", { exact: false }).waitFor();
  await application.evaluate(() => globalThis.fixture.setImageEditBlocked(false));
  await form.getByLabel("改图模型", { exact: true }).selectOption("Nanobanana 2.1 稳定版");
  await form.getByRole("button", { name: "生成修改版", exact: true }).click(); await form.getByText("已取消，未生成。", { exact: true }).waitFor();
  assert.equal((await application.evaluate(() => globalThis.fixture.editState())).jobs.length, 1);
  await application.evaluate(() => globalThis.fixture.setEditApproval(true));
  await form.getByRole("button", { name: "生成修改版", exact: true }).evaluate(node => { node.click(); node.click(); });
  await form.getByText("已提交，进度和新图会显示在聊天及结果库。原图保持不变。", { exact: true }).waitFor();
  const after = await application.evaluate(() => globalThis.fixture.editState());
  assert.equal(after.jobs.length, 2); assert.equal(after.editDialogs.length, 2);
  const added = after.jobs.find(job => job.id !== before.jobs[0].id); assert.ok(added);
  assert.equal(added.prompt, initialDraft.prompt); assert.equal(added.parameters.modelName, "Nanobanana 2.1 稳定版");
  assert.equal(added.parameters.autoPortraitAudit, true); assert.equal(added.parameters.networkEnabled, false);
  const detail = await application.evaluate(() => globalThis.fixture.imageEditState());
  const reference = detail.references.find(job => job.id === added.id).refs;
  assert.equal(reference.length, 1); assert.equal(reference[0].sha256, selectedHash);
  assert.equal(hash(reference[0].filePath), selectedHash);
  assert.equal(reference[0].resultEditOriginal.resultId, selectedId); assert.equal(added.parameters.materialOrder.length, 1);
  assert.deepEqual(after.project, before.project); assert.deepEqual(after.plan, before.plan); assert.deepEqual(after.conversation, before.conversation);
  await application.evaluate(() => globalThis.fixture.finishImageEdit());
  await page.getByText(/1 个结果已进入结果库/).waitFor();
  const delivered = await application.evaluate(() => globalThis.fixture.stats());
  assert.equal(delivered.results.length, 3); assert.equal(delivered.messages.filter(message => message.imageEdit).length, 1);
  await page.reload(); await enter(); await page.getByText(/1 个结果已进入结果库/).waitFor();
  assert.equal((await application.evaluate(() => globalThis.fixture.editState())).jobs.length, 2);
  for (const [name, digest] of Object.entries(originals)) assert.equal(hash(path.join(content, name)), digest);
  assert.equal(after.network, 0); assert.equal(after.subprocesses, 0); assert.deepEqual(errors, []);
  await application.evaluate(() => globalThis.fixture.shutdown()); await application.close(); closed = true;
  const report = { verifiedAt: new Date().toISOString(), scope: "isolated compiled Electron renderer/preload/trusted IPC/core/SQLite; synthetic official preflight and receipts only", checks: ["click chat image → direct preview edit", "model + prompt + exact selected original only, not old references", "preflight refusal before paid dialog/enqueue", "cancel, double-click dedupe, new job immutable snapshot", "chat and result library delivery", "close/reopen draft and reload durable results", "plan, composer, source files and grants unchanged", "two sizes/themes without horizontal clipping"], screenshots, temporary, realOfficialGenerationVerified: false, network: after.network, subprocesses: after.subprocesses };
  fs.writeFileSync(path.join(evidence, "report.json"), JSON.stringify(report, null, 2)); process.stdout.write(JSON.stringify(report, null, 2));
} catch (error) {
  await page?.screenshot({ path: path.join(evidence, "failure.png") }).catch(() => undefined);
  fs.writeFileSync(path.join(evidence, "failure.json"), JSON.stringify({ error: String(error.stack ?? error), temporary, errors }, null, 2)); throw error;
} finally {
  if (application && !closed) { await application.evaluate(async () => globalThis.fixture?.shutdown()).catch(() => undefined); await application.close().catch(() => undefined); }
}
