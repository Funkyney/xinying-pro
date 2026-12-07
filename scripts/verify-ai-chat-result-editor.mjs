import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { _electron as electron } from "playwright-core";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dropMode = process.argv.includes("--drop");
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-chat-reedit-"));
const content = path.join(temporary, "content"), evidence = path.join(repo, "test-results", `ai-chat-reedit-${randomUUID()}`);
fs.mkdirSync(content); fs.mkdirSync(evidence, { recursive: true });
for (const [name, background] of [["reference.png", "#c4dfce"], ["second.png", "#a2c5e1"], ["third.png", "#e1a2b2"], ["fourth.png", "#e6cc83"]]) {
  await sharp({ create: { width: 960, height: 540, channels: 3, background } }).png().toFile(path.join(content, name));
}
const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const originals = Object.fromEntries(fs.readdirSync(content).map(name => [name, hash(path.join(content, name))]));
const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
let application, page, closed = false;
const screenshots = [], errors = [];
try {
  application = await electron.launch({ args: [path.join(repo, "scripts/fixtures/ai-chat-delivery.cjs"), repo, temporary, "--chat-reedit", ...(dropMode ? ["--chat-reedit-drop"] : [])], cwd: temporary, env });
  page = await application.firstWindow(); page.setDefaultTimeout(15_000); page.on("pageerror", error => errors.push(error.message));
  const enter = async () => {
    await page.getByRole("button", { name: "更多", exact: true }).click(); await page.getByRole("button", { name: "AI 导演", exact: true }).click();
    await page.getByRole("textbox", { name: "给 AI 导演的消息", exact: true }).waitFor();
    await page.waitForFunction(() => !document.querySelector("#ai-director-prompt")?.disabled);
  };
  await enter(); await application.evaluate(() => globalThis.fixture.begin()); await page.getByText(/图片 · 正在生成/).waitFor();
  await application.evaluate(() => globalThis.fixture.finish()); await page.getByText(/2 个结果已进入结果库/).waitFor();
  const initial = await application.evaluate(() => globalThis.fixture.editState());
  const first = page.locator(".ai-chat-result-grid .ai-chat-result").first();
  await first.getByRole("button", { name: "重新编辑", exact: true }).click();
  const editor = page.locator(".ai-chat-result-editor"), prompt = editor.getByRole("textbox", { name: "重新编辑提示词", exact: true });
  await prompt.waitFor(); assert.equal(await prompt.inputValue(), initial.jobs[0].prompt);
  const saved = () => page.evaluate(() => {
    const key = Object.keys(localStorage).find(value => value.startsWith("xinying:result-image-edit:v1:"));
    return { key, draft: key ? JSON.parse(localStorage.getItem(key)) : null };
  });
  const referenceNames = () => editor.locator(".image-edit-reference-name small").allTextContents();
  assert.deepEqual(await referenceNames(), ["second.png", "reference.png"]);
  const draftBefore = await saved(); assert.equal(draftBefore.draft.input.modelName, initial.jobs[0].parameters.modelName);
  const newPrompt = "  @图1 保持前景构图，@图2 只参考暖色调。\n只修改这份重新编辑草稿。";
  await prompt.fill(newPrompt); await editor.getByLabel("比例", { exact: true }).selectOption("1:1");
  await editor.getByLabel("分辨率", { exact: true }).selectOption("4K"); await editor.getByLabel("联网搜索", { exact: true }).check();
  await application.evaluate(() => globalThis.fixture.setEditPick(["third.png"]));
  await editor.getByRole("button", { name: "替换参考图 2", exact: true }).click();
  await page.waitForFunction(() => [...document.querySelectorAll(".ai-chat-result-editor .image-edit-reference-name small")].some(node => node.textContent === "third.png"));
  assert.deepEqual(await referenceNames(), ["second.png", "third.png"]);
  await application.evaluate(() => globalThis.fixture.setEditPick(["fourth.png"]));
  await editor.getByRole("button", { name: "添加参考图", exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll(".ai-chat-result-editor .image-edit-reference").length === 3);
  await editor.getByRole("button", { name: "移除参考图 1", exact: true }).click();
  await editor.getByRole("button", { name: "上移参考图 2", exact: true }).click();
  assert.deepEqual(await referenceNames(), ["fourth.png", "third.png"]);
  let expectedNames = ["fourth.png", "third.png"];
  if (dropMode) {
    const grid = page.locator(".ai-chat-result-grid");
    const outputs = await application.evaluate(() => globalThis.fixture.stats().results);
    const secondResult = outputs.find(result => result.outputUrl.endsWith("fixture-2.png"));
    const firstResult = outputs.find(result => result.outputUrl.endsWith("fixture-1.png"));
    assert.ok(secondResult && firstResult);
    // Native HTML5 drag invokes production onDragStart and uses only owned IDs.
    await editor.getByRole("button", { name: "移除参考图 1", exact: true }).click();
    await editor.getByRole("button", { name: "移除参考图 1", exact: true }).click();
    const dropzone = editor.getByLabel("重新编辑参考素材", { exact: true });
    await grid.getByRole("img", { name: secondResult.name, exact: true }).dragTo(dropzone);
    await editor.getByRole("status").filter({ hasText: "已追加 1 张参考图" }).waitFor();
    assert.deepEqual(await referenceNames(), [secondResult.name]);
    await grid.getByRole("img", { name: firstResult.name, exact: true }).dragTo(dropzone);
    await page.waitForFunction(() => document.querySelectorAll(".ai-chat-result-editor .image-edit-reference").length === 2);
    expectedNames = [secondResult.name, firstResult.name]; assert.deepEqual(await referenceNames(), expectedNames);
    assert.equal(await page.locator(".ai-chat-attachments").count(), 0);
    const screenshot = path.join(evidence, "chat-images-dropped.png"); await page.screenshot({ path: screenshot }); screenshots.push(screenshot);
    const imported = await application.evaluate(() => globalThis.fixture.editImports());
    assert.deepEqual(expectedNames.map(name => imported.find(item => item.name === name)?.sha256), [originals["second.png"], originals["reference.png"]]);
    assert.equal((await saved()).draft.input.requestId, draftBefore.draft.input.requestId);
  }
  const draftChanged = await saved(); assert.equal(draftChanged.draft.input.requestId, draftBefore.draft.input.requestId);
  await editor.getByRole("button", { name: "收起编辑", exact: true }).click(); await editor.waitFor({ state: "detached" });
  await page.locator(".ai-chat-result-expanded").getByRole("button", { name: "重新编辑", exact: true }).click();
  await prompt.waitFor(); assert.equal(await prompt.inputValue(), newPrompt); assert.deepEqual(await referenceNames(), expectedNames);
  assert.equal((await saved()).draft.input.requestId, draftBefore.draft.input.requestId);
  await editor.getByRole("button", { name: "收起编辑", exact: true }).click(); await editor.waitFor({ state: "detached" });
  await page.locator(".ai-chat-result-expanded").getByRole("button", { name: /^放大查看 / }).click();
  await page.getByRole("button", { name: "重新编辑此图片任务", exact: true }).click();
  await prompt.waitFor(); assert.equal(await prompt.inputValue(), newPrompt);
  assert.equal((await saved()).draft.input.requestId, draftBefore.draft.input.requestId);
  // Closing the source preview before its edit tab must not leave a blank dock.
  const sourceName = await first.locator("footer > span").innerText();
  await page.getByRole("button", { name: `关闭 ${sourceName}`, exact: true }).click();
  await editor.getByRole("button", { name: "收起编辑", exact: true }).click(); await editor.waitFor({ state: "detached" });
  assert.equal(await page.getByRole("tab", { name: "生成方案", exact: true }).getAttribute("aria-selected"), "true");
  await first.getByRole("button", { name: "重新编辑", exact: true }).click();
  await prompt.waitFor(); assert.equal(await prompt.inputValue(), newPrompt);
  assert.deepEqual(await referenceNames(), expectedNames);
  const beforeSubmit = await application.evaluate(() => globalThis.fixture.editState());
  assert.equal(beforeSubmit.jobs.length, 1); assert.deepEqual(beforeSubmit.project, initial.project); assert.deepEqual(beforeSubmit.plan, initial.plan);
  assert.equal(beforeSubmit.conversation.draft, initial.conversation.draft); assert.deepEqual(beforeSubmit.conversation.workspace, initial.conversation.workspace);
  for (const [width, height] of [[1440, 1000], [1120, 760]]) {
    await page.setViewportSize({ width, height });
    for (const theme of ["light", "dark"]) {
      await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme); await prompt.scrollIntoViewIfNeeded();
      const geometry = await editor.evaluate(node => {
        const bounds = node.getBoundingClientRect();
        return { width: node.clientWidth, scrollWidth: node.scrollWidth, height: node.clientHeight, scrollHeight: node.scrollHeight,
          overflow: [...node.querySelectorAll("*")].filter(child => child.getBoundingClientRect().right > bounds.left + node.clientWidth + 1).map(child => ({ tag: child.tagName, class: child.className, right: child.getBoundingClientRect().right - bounds.left, width: child.getBoundingClientRect().width })) };
      });
      assert.ok(geometry.width > 200 && geometry.scrollWidth <= geometry.width + 2, JSON.stringify(geometry));
      const screenshot = path.join(evidence, `${width}-${theme}.png`); await page.screenshot({ path: screenshot, animations: "disabled" }); screenshots.push(screenshot);
      await editor.getByLabel("图片模型", { exact: true }).scrollIntoViewIfNeeded();
      const parameters = path.join(evidence, `${width}-${theme}-parameters.png`); await page.screenshot({ path: parameters, animations: "disabled" }); screenshots.push(parameters);
    }
  }
  const submit = editor.getByRole("button", { name: "提交生成 1 条", exact: true });
  // Native confirm cancellation must leave the same durable request editable.
  await submit.click(); await editor.getByRole("alert").filter({ hasText: "已取消" }).waitFor();
  await page.waitForFunction(() => ![...document.querySelectorAll(".ai-chat-result-editor button")].find(node => node.textContent === "提交生成 1 条")?.disabled);
  assert.equal((await application.evaluate(() => globalThis.fixture.editState())).jobs.length, 1);
  assert.equal((await saved()).draft.input.requestId, draftBefore.draft.input.requestId);
  await application.evaluate(() => globalThis.fixture.setEditApproval(true));
  await submit.evaluate(node => { node.click(); node.click(); });
  await editor.getByRole("status").filter({ hasText: "已加入 1 条新任务" }).waitFor();
  const after = await application.evaluate(() => globalThis.fixture.editState());
  assert.equal(after.jobs.length, 2); assert.equal(after.editDialogs.length, 2);
  const added = after.jobs.find(job => job.id !== initial.jobs[0].id); assert.ok(added);
  assert.equal(added.prompt, newPrompt); assert.deepEqual(added.names, expectedNames);
  assert.equal(added.parameters.resolution, "4K"); assert.equal(added.parameters.aspectRatio, "1:1"); assert.equal(added.parameters.networkEnabled, true);
  assert.equal(added.parameters.modelName, initial.jobs[0].parameters.modelName); assert.equal(added.parameters.platformUrl, initial.jobs[0].parameters.platformUrl);
  assert.equal(added.presentation.origin, "reuse-edit"); assert.equal(added.presentation.category, "image");
  assert.deepEqual(after.jobs.find(job => job.id === initial.jobs[0].id), initial.jobs[0]);
  assert.deepEqual(after.project, initial.project); assert.deepEqual(after.plan, initial.plan);
  assert.equal(after.conversation.draft, initial.conversation.draft); assert.deepEqual(after.conversation.workspace, initial.conversation.workspace);
  assert.equal(after.network, 0); assert.equal(after.subprocesses, 0); assert.equal((await saved()).draft, null);
  await page.reload(); await enter(); await page.getByText(/2 个结果已进入结果库/).waitFor();
  assert.equal((await application.evaluate(() => globalThis.fixture.editState())).jobs.length, 2);
  for (const [name, digest] of Object.entries(originals)) assert.equal(hash(path.join(content, name)), digest);
  assert.deepEqual(errors, []);
  const reopened = await application.evaluate(() => globalThis.fixture.shutdown());
  assert.equal(reopened.conversation.draft, initial.conversation.draft);
  await application.close(); closed = true;
  const report = { verifiedAt: new Date().toISOString(), scope: "isolated compiled Electron renderer/preload/trusted IPC/existing result editor/core/SQLite; synthetic accepted image receipts, local picks and simulated native confirmation", checks: ["chat card, right preview and enlarged viewer open same library editor in dock", "exact original prompt/model/parameters/reference order", "replace preserving position, add, remove, reorder", ...(dropMode ? ["native chat-image drag to empty/populated re-edit reference area", "exact selected originals copied and hashed in drop order without composer mutation"] : []), "close/reopen restores durable draft and request", "native cancellation, explicit local enqueue and double-click dedupe", "new image/reuse-edit job has exact edited snapshot", "original image/job, project, plan, chat draft and grants unchanged", "two sizes/themes, no horizontal overflow", "reload/reopened SQLite and original hashes preserved"], screenshots, temporary, realOfficialGenerationVerified: false, network: after.network, subprocesses: after.subprocesses };
  fs.writeFileSync(path.join(evidence, "report.json"), JSON.stringify(report, null, 2)); process.stdout.write(JSON.stringify(report, null, 2));
} catch (error) {
  await page?.screenshot({ path: path.join(evidence, "failure.png") }).catch(() => undefined);
  fs.writeFileSync(path.join(evidence, "failure.json"), JSON.stringify({ error: String(error.stack ?? error), temporary, errors }, null, 2)); throw error;
} finally {
  if (application && !closed) { await application.evaluate(async () => globalThis.fixture?.shutdown()).catch(() => undefined); await application.close().catch(() => undefined); }
}
