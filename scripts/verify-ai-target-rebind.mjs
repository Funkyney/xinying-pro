import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-rebind-ui-"));
const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP", "DISPLAY", "XAUTHORITY"]) if (process.env[name]) env[name] = process.env[name];
let application, page;
try {
  application = await electron.launch({ args: [path.join(repo, "scripts/fixtures/ai-target-rebind.cjs"), repo, temporary], cwd: temporary, env });
  page = await application.firstWindow(); page.setDefaultTimeout(12000);
  const errors = []; page.on("pageerror", error => errors.push(error.message));
  await page.getByRole("navigation", { name: "工作空间导航", exact: true }).getByRole("button", { name: "AI 导演", exact: true }).click();
  await page.getByLabel("AI 对话历史", { exact: true }).getByRole("button", { name: "继续使用原来的导演对话", exact: true }).click();
  const before = await application.evaluate(() => globalThis.fixture.stats());
  assert.equal(before.jobs.length, 0); assert.equal(before.plan.target.remoteProjectId, "remote-a");
  const prompt = page.getByRole("textbox", { name: "生成方案提示词", exact: true });
  await prompt.waitFor({ state: "visible" });
  await page.locator(".page-stage-director").evaluate(async node => { await Promise.all(node.getAnimations().map(animation => animation.finished.catch(() => {}))); });
  assert.equal(await prompt.isEnabled(), true);
  const edited = `${await prompt.inputValue()}\n尚未保存的修改，也要跟随绑定。`;
  // Native text selection across thousands of auto-sized lines is unreliable
  // in a hidden test window. Send the same native value/input event as typing;
  // binding and generation below still use real, visible Playwright clicks.
  await prompt.evaluate((node, value) => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(node, value);
    node.dispatchEvent(new Event("input", { bubbles: true }));
  }, edited);
  // Floating Director keeps its shared generation target in the real header
  // disclosure; do not click a hidden legacy navigation or change app state.
  await page.locator('summary[aria-label="导演更多选项"]').click();
  await page.locator(".ai-target-summary").click();
  await page.getByRole("combobox", { name: "选择心影空间", exact: true }).selectOption("space-b");
  await page.locator(".project-target-projects").getByRole("button", { name: /新选的 MCP 项目 B/ }).click();
  await page.locator(".project-target-picker").waitFor({ state: "detached" });
  await page.waitForFunction(() => document.querySelector(".ai-target-summary")?.textContent.includes("新选的 MCP 项目 B") && !document.querySelector(".ai-target-summary")?.disabled);
  const bound = await application.evaluate(() => globalThis.fixture.stats());
  assert.equal(bound.conversation.id, before.conversation.id); assert.equal(bound.plan.target.remoteProjectId, "remote-b");
  assert.equal(bound.plan.target.sessionId, "session-b"); assert.equal(bound.plan.manifest.prompt, edited);
  assert.equal(await prompt.inputValue(), edited);
  assert.equal(await page.getByRole("textbox", { name: "给 AI 导演的消息", exact: true }).inputValue(), "保留输入框中的文字");
  assert.deepEqual(bound.messages, before.messages); assert.deepEqual(bound.sibling, bound.siblingBefore);
  assert.deepEqual(bound.original, bound.originalBefore); assert.deepEqual(bound.selected, bound.selectedBefore);
  assert.equal(bound.current, bound.selected.id); assert.equal(bound.jobs.length, 0); assert.deepEqual([bound.network, bound.subprocesses, bound.dialogs, bound.remoteSwitches], [0, 0, 0, 1]);
  const agent = process.argv.includes("--agent");
  if (agent) await application.evaluate(() => globalThis.fixture.requestGeneration());
  else await page.locator(".ai-generation-plan").getByRole("button", { name: "生成视频", exact: true }).click();
  await page.getByRole("button", { name: "再生成一批", exact: true }).waitFor();
  const submitted = await application.evaluate(() => globalThis.fixture.stats());
  assert.equal(submitted.jobs.length, 1); assert.equal(submitted.jobs[0].promptSnapshot, edited);
  assert.equal(new URL(submitted.jobs[0].parameters.platformUrl).searchParams.get("projectId"), "remote-b");
  assert.equal(submitted.submission.successBoundary, "heart-generating");
  assert.deepEqual([submitted.network, submitted.subprocesses, submitted.dialogs, submitted.remoteSwitches], [0, 0, 0, 1]);
  assert.deepEqual(errors, []);
  const evidence = path.join(repo, agent ? "test-results/ai-direct-generation-ui.json" : "test-results/ai-target-rebind-ui.json"); fs.mkdirSync(path.dirname(evidence), { recursive: true });
  await page.screenshot({ path: evidence.replace(/\.json$/, ".png") });
  fs.writeFileSync(evidence, JSON.stringify({ ok: true, checkedAt: new Date().toISOString(), actualRendererPreloadIpc: true,
    originalChatPreserved: true, unsavedPlanPreserved: true, siblingUnchanged: true, projectClickDoesNotGenerate: true, automaticallyFollowsSharedTarget: true,
    longPromptCharacters: edited.length, clickWithoutSecondDialog: true, agentRequestWithoutNativeDialog: agent, correctSubmissionTarget: true, paidCalls: false,
    officialReceipt: "synthetic fixture, not a live generation test" }, null, 2));
  console.log(JSON.stringify({ ok: true, evidence }));
} catch (error) {
  const diagnostic = await page?.evaluate(() => {
    const input = document.querySelector('[aria-label="生成方案提示词"]');
    return { disabled: input?.matches(":disabled"), readOnly: input?.readOnly, active: document.querySelector('[role="tab"][aria-selected="true"]')?.textContent,
      ancestors: input ? [...function* () { for (let node = input; node; node = node.parentElement) yield node; }()].map(node => ({ tag: node.tagName, className: node.className, inert: node.inert, hidden: node.hidden, visibility: getComputedStyle(node).visibility, display: getComputedStyle(node).display })) : [] };
  }).catch(() => null);
  if (page) { const target = path.join(repo, "test-results/ai-target-rebind-failure.png"); fs.mkdirSync(path.dirname(target), { recursive: true }); await page.screenshot({ path: target }).catch(() => {}); }
  throw Error(`${String(error.message).slice(0, 180)}\n${JSON.stringify(diagnostic)}`);
} finally {
  if (application) { await application.evaluate(() => globalThis.fixture?.shutdown()).catch(() => {}); await application.close().catch(() => {}); }
  assert.equal(path.dirname(temporary), fs.realpathSync(os.tmpdir())); assert.ok(path.basename(temporary).startsWith("xinying-rebind-ui-"));
  await fs.promises.rm(temporary, { recursive: true, force: true, maxRetries: 12, retryDelay: 100 });
}
