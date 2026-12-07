import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import sharp from "sharp";
import { _electron as electron } from "playwright-core";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-chat-quick-ui-"));
const evidence = path.join(repo, "test-results", `ai-chat-quick-${randomUUID()}`); fs.mkdirSync(evidence, { recursive: true });
const content = path.join(temporary, "content"); fs.mkdirSync(content);
await sharp({ create: { width: 320, height: 240, channels: 3, background: "#6599aa" } }).png().toFile(path.join(content, "reference.png"));
const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" }; for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
let application, page, closed = false;
// Inspector evaluation can interrupt a synchronous SQLite query. Defer fixture
// snapshots to a normal main-loop turn instead of re-entering the connection.
const stats = () => application.evaluate(() => new Promise(resolve => setImmediate(() => resolve(globalThis.fixture.stats()))));
try {
  application = await electron.launch({ args: [path.join(repo, "scripts/fixtures/ai-chat-delivery.cjs"), repo, temporary, "--chat-quick"], cwd: temporary, env });
  page = await application.firstWindow(); page.setDefaultTimeout(15_000); const errors = []; page.on("pageerror", error => errors.push(error.message));
  const enter = async () => { await page.getByRole("button", { name: "更多", exact: true }).click(); await page.getByRole("button", { name: "AI 导演", exact: true }).click(); await page.getByRole("textbox", { name: "给 AI 导演的消息", exact: true }).waitFor(); await page.waitForFunction(() => !document.querySelector("#ai-director-prompt")?.disabled); };
  await enter(); const initial = await stats();
  const modes = page.getByRole("combobox", { name: "创作模式", exact: true });
  const prompt = page.getByRole("textbox", { name: "给 AI 导演的消息", exact: true });
  const screenshots = [];
  const checkToolbar = async () => {
    const layout = await page.locator(".ai-composer").evaluate(node => {
      const controls = [...node.querySelectorAll('.ai-attachment-picker > summary, [aria-label="创作模式"], [aria-label="本次对话 Skill"], [aria-label="快捷生成模型"], [role="switch"], .ai-composer-actions > button')].map(control => control.getBoundingClientRect());
      const centers = controls.map(rect => rect.top + rect.height / 2), bounds = node.getBoundingClientRect();
      return { sameLine: Math.max(...centers) - Math.min(...centers) <= 2, inside: controls.every(rect => rect.left >= bounds.left && rect.right <= bounds.right), overflow: node.scrollWidth > node.clientWidth };
    });
    assert.deepEqual(layout, { sameLine: true, inside: true, overflow: false });
  };
  await page.getByRole("button", { name: "切换本地文件工作区", exact: true }).click();
  for (const [width, height] of [[1440, 1000], [1100, 800]]) {
    await page.setViewportSize({ width, height });
    for (const theme of ["light", "dark"]) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      await checkToolbar();
      const file = path.join(evidence, `agent-${theme}-${width}.png`); await page.screenshot({ path: file, animations: "disabled" }); screenshots.push(file);
    }
  }
  await page.getByRole("button", { name: "切换本地文件工作区", exact: true }).click();
  await modes.selectOption("text-image");
  await prompt.fill("快捷图片：蓝色天空下的一只橙色杯子");
  await page.getByRole("button", { name: "确认生成", exact: true }).click();
  await page.getByRole("status", { name: "AI 执行状态", exact: true }).filter({ hasText: "已取消生成" }).waitFor();
  const cancelled = await stats();
  assert.equal(cancelled.jobs, 0); assert.equal(cancelled.confirmations, 1); assert.equal(await prompt.inputValue(), "快捷图片：蓝色天空下的一只橙色杯子");
  await page.evaluate(async ({ id, messages }) => {
    const record = messages.find(item => item.quickGeneration);
    await window.xinying.ai.quickGenerate({ conversationId: id, requestId: record.id, text: record.text, attachmentIds: [], expectedRevision: 0, options: record.quickGeneration.options, personChecks: [] });
  }, cancelled);
  assert.equal((await stats()).confirmations, 1);
  // A changed explicit request is a new intent. The fixture approves only the
  // native dialog and produces synthetic receipts; no external worker runs.
  await application.evaluate(() => globalThis.fixture.allowGeneration());
  await prompt.fill("快捷图片：第二次明确请求，一只蓝色杯子");
  await page.getByRole("button", { name: "确认生成", exact: true }).first().click();
  await page.waitForFunction(() => document.querySelector("#ai-director-prompt")?.value === "");
  await application.evaluate(() => globalThis.fixture.drain());
  const submitted = await stats();
  assert.equal(submitted.jobs, 1); assert.equal(submitted.confirmations, 2);
  assert.equal(submitted.plan.manifest.prompt, "快捷图片：第二次明确请求，一只蓝色杯子");
  assert.equal(submitted.plan.manifest.settings.mode, "image-generation");
  await application.evaluate(() => globalThis.fixture.finish());
  await page.getByText(/2 个结果已进入结果库/).waitFor();
  assert.equal(await page.locator(".ai-chat-result-grid img").count(), 2);
  await modes.selectOption("video");
  await page.getByRole("combobox", { name: "快捷生成模型", exact: true }).selectOption("Seedance 2.5 全能参考(海外版)");
  await page.getByLabel("更多快捷生成参数", { exact: true }).click();
  await page.getByRole("combobox", { name: "快捷视频时长", exact: true }).selectOption("12");
  await page.keyboard.press("Escape");
  await prompt.fill("这里只检查视频参数，不生成");
  // Playwright's injected predicate treats a Promise as truthy before it
  // resolves. Poll resolved IPC snapshots here, never an async DOM predicate.
  const draftDeadline = Date.now() + 15_000;
  while ((await page.evaluate(async id => (await window.xinying.ai.conversation(id)).conversation.draft, initial.id)) !== "这里只检查视频参数，不生成") {
    assert.ok(Date.now() < draftDeadline, "new unsent draft must reach SQLite before reload");
    await delay(50);
  }
  const savedDraft = await stats();
  assert.equal(savedDraft.draftWrites.at(-1)?.draft, "这里只检查视频参数，不生成");
  for (const [width, height] of [[1440, 1000], [1100, 800]]) {
    await page.setViewportSize({ width, height });
    for (const theme of ["light", "dark"]) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      const file = path.join(evidence, `${theme}-${width}.png`); await page.screenshot({ path: file, animations: "disabled" }); screenshots.push(file);
      await checkToolbar();
    }
  }
  await page.reload(); await enter();
  await page.waitForFunction(() => document.querySelector("#ai-director-prompt")?.value === "这里只检查视频参数，不生成");
  assert.equal(await modes.inputValue(), "video");
  assert.equal(await page.getByRole("combobox", { name: "快捷生成模型", exact: true }).inputValue(), "Seedance 2.5 全能参考(海外版)");
  assert.equal(await prompt.inputValue(), "这里只检查视频参数，不生成");
  const final = await stats();
  assert.equal(final.jobs, 1); assert.equal(final.network, 0); assert.equal(final.subprocesses, 0); assert.deepEqual(final.conversation.workspace, initial.conversation.workspace); assert.deepEqual(errors, []);
  await application.evaluate(() => globalThis.fixture.shutdown()); await application.close(); closed = true;
  const report = { verifiedAt: new Date().toISOString(), scope: "actual isolated Electron renderer/preload/trusted IPC/SQLite/executor with native confirmation stubs and synthetic receipts/results", checks: ["no director API configured or engine launch", "cancel retains draft", "same request is never reapproved", "exact prompt and selected settings", "one accepted local batch", "chat and result library delivery", "domestic/overseas video menu", "per-chat settings and draft survive reload", "light/dark two sizes without horizontal overflow"], screenshots, temporary, network: final.network, subprocesses: final.subprocesses, jobs: final.jobs, realOfficialGenerationVerified: false };
  fs.writeFileSync(path.join(evidence, "report.json"), JSON.stringify(report, null, 2)); process.stdout.write(JSON.stringify(report, null, 2));
} catch (error) {
  await page?.screenshot({ path: path.join(evidence, "failure.png") }).catch(() => undefined);
  const diagnostic = application ? await stats().catch(() => undefined) : undefined;
  const renderer = await page?.evaluate(() => ({ remembered: localStorage.getItem("xinying:ai-conversation"), prompt: document.querySelector("#ai-director-prompt")?.value, alerts: [...document.querySelectorAll('[role="alert"]')].map(node => node.textContent) })).catch(() => undefined);
  fs.writeFileSync(path.join(evidence, "failure.json"), JSON.stringify({ error: String(error.stack ?? error), temporary, diagnostic, renderer }, null, 2)); throw error;
} finally { if (application && !closed) { await application.evaluate(async () => globalThis.fixture?.shutdown()).catch(() => undefined); await application.close().catch(() => undefined); } }
