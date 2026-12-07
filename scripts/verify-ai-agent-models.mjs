import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { _electron as electron } from "playwright-core";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-agent-models-ui-"));
const evidence = path.join(repo, "test-results", `ai-agent-models-${randomUUID()}`);
fs.mkdirSync(evidence, { recursive: true });
const content = path.join(temporary, "content"); fs.mkdirSync(content);
await sharp({ create: { width: 320, height: 240, channels: 3, background: "#6599aa" } }).png().toFile(path.join(content, "reference.png"));
const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
let application, page, closed = false;
const stats = () => application.evaluate(() => new Promise(resolve => setImmediate(() => resolve(globalThis.fixture.stats()))));
try {
  application = await electron.launch({ args: [path.join(repo, "scripts/fixtures/ai-chat-delivery.cjs"), repo, temporary, "--chat-quick"], cwd: temporary, env });
  page = await application.firstWindow(); page.setDefaultTimeout(15_000);
  const errors = []; page.on("pageerror", error => errors.push(error.message));
  const enter = async () => {
    await page.getByRole("button", { name: "更多", exact: true }).click();
    await page.getByRole("button", { name: "AI 导演", exact: true }).click();
    await page.getByRole("combobox", { name: "生图模型", exact: true }).waitFor();
    await page.waitForFunction(() => document.querySelector('.ai-agent-models')?.disabled === false);
  };
  await enter();
  const image = page.getByRole("combobox", { name: "生图模型", exact: true });
  const video = page.getByRole("combobox", { name: "视频模型", exact: true });
  const prompt = page.getByRole("textbox", { name: "给 AI 导演的消息", exact: true });
  assert.equal(await page.getByRole("combobox", { name: "创作模式", exact: true }).count(), 0);
  assert.equal(await image.inputValue(), "Nanobanana 2.1 稳定版");
  assert.equal(await video.inputValue(), "Seedance 2.5 全能参考");
  const initial = await stats();
  await image.selectOption("MiniMax H3 Image");
  await page.waitForFunction(() => !document.querySelector('.ai-agent-models')?.disabled);
  await video.selectOption("Seedance 2.5 全能参考(海外版)");
  await page.waitForFunction(() => !document.querySelector('.ai-agent-models')?.disabled);
  const selected = await stats();
  assert.deepEqual(selected.conversation.generationModels, { imageModel: "MiniMax H3 Image", videoModel: "Seedance 2.5 全能参考(海外版)" });
  assert.equal(selected.conversation.generationModelsRevision, 3);
  assert.equal(await prompt.inputValue(), initial.conversation.draft);
  await page.getByLabel("更多导演参数", { exact: true }).click();
  await page.getByRole("combobox", { name: "本次对话 Skill", exact: true }).waitFor({ state: "visible" });
  await page.keyboard.press("Escape");
  // Exercise the open right-side dock: it is the narrowest regular layout.
  await page.getByRole("button", { name: "切换本地文件工作区", exact: true }).click();
  const screenshots = [], layouts = [];
  for (const [width, height] of [[1440, 1000], [1100, 800]]) {
    await page.setViewportSize({ width, height });
    for (const theme of ["light", "dark"]) {
      await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
      const layout = await page.locator(".ai-composer").evaluate(node => {
        const controls = [...node.querySelectorAll('.ai-attachment-picker > summary, .ai-agent-models select, .ai-composer-reasoning > summary, [role="switch"], .ai-composer-actions > button')].map(control => control.getBoundingClientRect());
        const centers = controls.map(rect => rect.top + rect.height / 2), bounds = node.getBoundingClientRect();
        return { sameLine: Math.max(...centers) - Math.min(...centers) <= 2, inside: controls.every(rect => rect.left >= bounds.left && rect.right <= bounds.right), overflow: node.scrollWidth > node.clientWidth, modelWidths: [...node.querySelectorAll('.ai-agent-models select')].map(control => control.getBoundingClientRect().width) };
      });
      layouts.push({ width, theme, ...layout });
      const screenshot = path.join(evidence, `${theme}-${width}.png`);
      await page.screenshot({ path: screenshot, animations: "disabled" }); screenshots.push(screenshot);
      assert.equal(layout.sameLine, true, JSON.stringify(layouts));
      assert.equal(layout.inside, true, JSON.stringify(layouts));
      assert.equal(layout.overflow, false, JSON.stringify(layouts));
      assert.ok(layout.modelWidths.every(value => value >= 85), "both model choices must remain usable");
    }
  }
  await page.reload(); await enter();
  assert.equal(await image.inputValue(), "MiniMax H3 Image");
  assert.equal(await video.inputValue(), "Seedance 2.5 全能参考(海外版)");
  assert.equal(await prompt.inputValue(), initial.conversation.draft);
  const final = await stats();
  assert.equal(final.jobs, 0); assert.equal(final.network, 0); assert.equal(final.subprocesses, 0); assert.equal(final.confirmations, 0);
  assert.deepEqual(final.conversation.workspace, initial.conversation.workspace); assert.deepEqual(errors, []);
  await application.evaluate(() => globalThis.fixture.shutdown()); await application.close(); closed = true;
  const report = { verifiedAt: new Date().toISOString(), scope: "isolated production renderer, preload, trusted IPC and SQLite; no engine, official service or generation", checks: ["one Agent, no quick-mode switch", "exact Banana 2.1 / Seedance 2.5 defaults", "human selections saved at revision 3", "draft retained", "Skill menu accessible", "model choices survive reload", "single-line toolbar with right dock at 1100/1440, light/dark"], screenshots, layouts, temporary, jobs: 0, network: 0, subprocesses: 0, realOfficialGenerationVerified: false };
  fs.writeFileSync(path.join(evidence, "report.json"), JSON.stringify(report, null, 2)); process.stdout.write(JSON.stringify(report, null, 2));
} catch (error) {
  await page?.screenshot({ path: path.join(evidence, "failure.png") }).catch(() => undefined);
  fs.writeFileSync(path.join(evidence, "failure.json"), JSON.stringify({ error: String(error.stack ?? error), temporary, diagnostic: application ? await stats().catch(() => undefined) : undefined }, null, 2));
  throw error;
} finally {
  if (application && !closed) { await application.evaluate(async () => globalThis.fixture?.shutdown()).catch(() => undefined); await application.close().catch(() => undefined); }
}
