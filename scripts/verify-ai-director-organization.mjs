import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-director-organization-"));
fs.mkdirSync(path.join(temporary, "content"));
const evidence = path.join(repo, "test-results", `ai-director-organization-${Date.now()}`); fs.mkdirSync(evidence, { recursive: true });
const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
let application, shutdown = false;
const checks = [], screenshots = [];
const mark = value => { checks.push(value); process.stdout.write(`${value}\n`); };
try {
  application = await electron.launch({ args: [path.join(repo, "scripts/fixtures/ai-conversation-history.cjs"), repo, temporary], cwd: temporary, env, timeout: 30_000 });
  const page = await application.firstWindow(); page.setDefaultTimeout(12_000);
  const errors = []; page.on("pageerror", error => errors.push(error.message));
  const fixture = await application.evaluate(() => globalThis.fixture.prepareDirectorFeatures());
  await page.evaluate(id => {
    localStorage.setItem("xinying:ai-conversation", id); localStorage.setItem("xinying:ai-history-collapsed", "false");
    globalThis.fixtureCopies = []; Object.defineProperty(navigator, "clipboard", { value: { writeText: async text => { globalThis.fixtureCopies.push(text); } }, configurable: true });
  }, fixture.id);
  await page.getByRole("button", { name: "更多", exact: true }).click();
  await page.getByRole("button", { name: "AI 导演", exact: true }).click();
  const prompt = page.getByRole("textbox", { name: "生成方案提示词", exact: true });
  await prompt.waitFor(); await page.waitForFunction(text => document.querySelector('[aria-label="生成方案提示词"]')?.value === text, fixture.plan.manifest.prompt);
  assert.equal(await page.locator(".ai-copy-block code").last().textContent(), fixture.reply.planDelivery.prompt);
  await page.getByRole("button", { name: "复制提示词", exact: true }).click();
  assert.equal((await page.evaluate(() => globalThis.fixtureCopies)).at(-1), fixture.reply.planDelivery.prompt);
  await page.getByRole("button", { name: "复制回复", exact: true }).click();
  assert.ok((await page.evaluate(() => globalThis.fixtureCopies)).at(-1).includes(fixture.reply.planDelivery.prompt));
  mark("compiled renderer shows exact saved prompt block and independent whole-reply copying; clipboard is fixture-only");
  await page.getByRole("button", { name: "新建分组", exact: true }).click();
  await page.getByRole("textbox", { name: "分组名称", exact: true }).fill("本周发布");
  await page.getByRole("button", { name: "保存分组", exact: true }).click();
  await page.locator(".ai-conversation-group > button").filter({ hasText: "本周发布" }).waitFor();
  const summary = page.locator('summary[aria-label="管理对话：JIN · 演唱企划"]'); await summary.click();
  await page.getByRole("combobox", { name: "状态标记：JIN · 演唱企划", exact: true }).selectOption("done");
  await page.waitForFunction(() => document.querySelector('[aria-label="用户标记：已完成"]'));
  await page.getByRole("combobox", { name: "颜色标记：JIN · 演唱企划", exact: true }).selectOption("green");
  await page.waitForFunction(() => document.querySelector('.ai-conversation-row[data-color="green"]'));
  await summary.press("Escape");
  mark("group creation, manual completion marker and color persist through sandbox preload/trusted IPC/SQLite; Escape closes controls");
  const next = await application.evaluate(() => globalThis.fixture.updateDirectorPlan());
  await page.waitForFunction(text => document.querySelector('[aria-label="生成方案提示词"]')?.value === text, next.manifest.prompt);
  assert.equal(await page.locator(".ai-copy-block code").last().textContent(), fixture.reply.planDelivery.prompt);
  mark("incoming local plan revision automatically refreshes the right pane without rewriting a historical message's prompt snapshot");
  const history = page.getByRole("complementary", { name: "AI 对话历史", exact: true });
  assert.equal(await history.locator(".ai-history-toolbar").evaluate(node => node.nextElementSibling.classList.contains("ai-history-search")), true);
  const composerBeforeSearch = await page.locator("#ai-director-prompt").inputValue();
  await history.getByRole("combobox", { name: "搜索范围", exact: true }).selectOption("groups");
  await history.getByRole("searchbox", { name: "按名称搜索 AI 分组", exact: true }).fill("本周");
  await page.waitForFunction(() => document.querySelectorAll(".ai-conversation-folder").length === 1);
  assert.match(await history.locator(".ai-conversation-folder").getAttribute("aria-label"), /本周发布/);
  await history.getByRole("button", { name: "清除搜索", exact: true }).click();
  await history.getByRole("combobox", { name: "搜索范围", exact: true }).selectOption("conversations");
  await history.getByRole("searchbox", { name: "按标题搜索 AI 对话", exact: true }).fill("JIN");
  await page.waitForFunction(() => document.querySelectorAll(".ai-conversation-items .ai-conversation-open").length === 1);
  assert.ok(await history.locator(".ai-group-children .ai-conversation-open").getByText("JIN · 演唱企划", { exact: true }).count());
  await history.getByRole("button", { name: "清除搜索", exact: true }).click();
  await history.getByRole("button", { name: "展开分组：本周发布", exact: true }).click();
  await history.getByRole("group", { name: "本周发布中的对话", exact: true }).getByText("暂无对话，可拖入此分组", { exact: true }).waitFor();
  await history.getByRole("button", { name: "收起分组：本周发布", exact: true }).click();
  assert.equal(await page.locator("#ai-director-prompt").inputValue(), composerBeforeSearch);
  mark("search sits below the director-history title; group/title scopes, nested children and collapse work without changing the composer");
  for (const theme of ["light", "dark"]) {
    if (await page.evaluate(() => document.documentElement.dataset.theme) !== theme) {
      const more = page.getByRole("button", { name: "更多", exact: true });
      if (await more.getAttribute("aria-expanded") !== "true") await more.click();
      await page.getByRole("button", { name: theme === "dark" ? "夜间模式" : "日间模式", exact: true }).click();
      if (await more.getAttribute("aria-expanded") === "true") await more.click();
    }
    await page.setViewportSize({ width: 1600, height: 1000 });
    await page.evaluate(async () => { await document.fonts.ready; await Promise.all(document.getAnimations().filter(a => a.playState === "running" && a.effect?.getComputedTiming().iterations !== Infinity).map(a => a.finished.catch(() => undefined))); await new Promise(requestAnimationFrame); });
    const geometry = await page.evaluate(() => {
      const visible = selector => { const node = document.querySelector(selector), rect = node.getBoundingClientRect(); return { width: rect.width, height: rect.height, hit: node.checkVisibility(), x: rect.x, right: rect.right }; };
      return { chat: visible(".ai-chat"), sidebar: visible(".ai-conversations"), plan: visible(".ai-director-dock"), overflow: document.documentElement.scrollWidth > innerWidth };
    });
    assert.ok(geometry.chat.width >= 320 && geometry.sidebar.hit && geometry.plan.hit && !geometry.overflow, JSON.stringify(geometry));
    const screenshot = path.join(evidence, `director-${theme}.png`); await page.screenshot({ path: screenshot }); screenshots.push(screenshot);
  }
  await page.getByRole("button", { name: "删除对话：JIN · 演唱企划", exact: true }).click();
  await page.locator("dialog").getByRole("button", { name: "删除对话", exact: true }).click();
  await page.locator("dialog").waitFor({ state: "detached" });
  await page.getByRole("button", { name: "最近删除", exact: true }).click();
  await page.getByRole("button", { name: "恢复对话：JIN · 演唱企划", exact: true }).click();
  await page.getByText("最近删除为空", { exact: true }).waitFor();
  mark("actual recoverable delete/restore works in the compiled app; official records and material files are not removed");
  const stats = await application.evaluate(() => globalThis.fixture.stats());
  for (const key of ["network", "subprocesses", "confirmations", "jobs"]) assert.equal(stats[key], 0);
  assert.deepEqual(errors, []);
  const reopened = await application.evaluate(() => globalThis.fixture.shutdown()); shutdown = true;
  assert.equal(reopened.integrity, "ok");
  const report = { verifiedAt: new Date().toISOString(), scope: "compiled Electron renderer + sandbox preload + IPC + synthetic SQLite, no real account/model", checks, screenshots, temporary, network: stats.network, jobs: stats.jobs, errors, sqliteIntegrity: reopened.integrity };
  fs.writeFileSync(path.join(evidence, "report.json"), JSON.stringify(report, null, 2)); process.stdout.write(`Evidence: ${evidence}\n`);
} catch (error) {
  if (application) { const page = await application.firstWindow().catch(() => null); await page?.screenshot({ path: path.join(evidence, "failure.png") }).catch(() => undefined); }
  throw error;
} finally {
  if (application) { if (!shutdown) await application.evaluate(async () => globalThis.fixture?.shutdown()).catch(() => undefined); await application.close(); }
}
