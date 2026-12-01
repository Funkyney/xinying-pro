import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), evidence = path.join(repo, "test-results");
fs.mkdirSync(evidence, { recursive: true });
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-composer-concurrency-")), content = path.join(temporary, "content"); fs.mkdirSync(content);
const source = path.join(content, "script.txt"); fs.writeFileSync(source, "仅供本机并发测试的脚本原件。\r\n不发送模型、不上传心影。\n");
const hash = bytes => createHash("sha256").update(bytes).digest("hex"), originalHash = hash(fs.readFileSync(source));
const reportPath = path.join(evidence, "ai-composer-concurrency.json"), attemptPath = path.join(evidence, "ai-composer-concurrency-attempt.json"), attemptId = randomUUID(), startedAt = new Date().toISOString();
fs.writeFileSync(attemptPath, JSON.stringify({ attemptId, startedAt, status: "running", temporary }, null, 2));
const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" }, checks = [], screenshots = [];
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
let application, child, exited, output = "", closed = false, shutdown = false;
try {
  application = await electron.launch({ args: [path.join(repo, "scripts/fixtures/ai-composer-concurrency.cjs"), repo, temporary], cwd: temporary, env });
  child = application.process(); child.once("close", () => { closed = true; });
  const record = chunk => { output = (output + String(chunk)).slice(-32_768); }; child.stdout?.on("data", record); child.stderr?.on("data", record);
  exited = new Promise((resolve, reject) => child.once("exit", (code, signal) => signal || code !== 0 ? reject(Error(`Isolated Electron exited ${code}/${signal}\n${output}`)) : resolve({ code, signal })));
  void exited.catch(() => undefined);
  const page = await application.firstWindow(); page.setDefaultTimeout(12_000); const errors = []; page.on("pageerror", error => errors.push(error.message));
  const initial = await application.evaluate(async () => {
    const deadline = Date.now() + 12_000;
    while (!globalThis.fixture) { if (Date.now() > deadline) throw Error("Isolated fixture not ready"); await new Promise(resolve => setTimeout(resolve, 10)); }
    return globalThis.fixture.initial();
  });
  const stats = () => application.evaluate(() => globalThis.fixture.stats());
  const hold = (kind, id = initial.first, before = false) => application.evaluate((_, { kind, id, before }) => globalThis.fixture.hold(kind, id, before), { kind, id, before });
  const release = (kind, error) => application.evaluate((_, { kind, error }) => globalThis.fixture.release(kind, error), { kind, error });
  const held = kind => application.evaluate(async (_, kind) => {
    const deadline = Date.now() + 12_000;
    while (!globalThis.fixture.stats().holding.includes(kind)) { if (Date.now() > deadline) throw Error(`Expected held ${kind}`); await new Promise(resolve => setTimeout(resolve, 10)); }
  }, kind);
  const click = name => page.getByRole("button", { name, exact: true }).click();
  const openChat = name => page.getByLabel("AI 对话历史", { exact: true }).getByRole("button", { name, exact: true }).click();
  const waitPrompt = text => page.waitForFunction(text => {
    const node = document.querySelector('#ai-director-prompt'); return node && !node.disabled && node.value === text;
  }, text);
  const paint = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const barrier = async () => { await page.evaluate(() => window.xinying.ai.status()); await paint(); };
  const flush = async () => {
    const id = await application.evaluate(() => globalThis.fixture.startFlush());
    const result = await application.evaluate(async (_, id) => {
      const deadline = Date.now() + 12_000;
      while (!globalThis.fixture.flushResult(id)) { if (Date.now() > deadline) throw Error("Draft flush timed out"); await new Promise(resolve => setTimeout(resolve, 10)); }
      return globalThis.fixture.flushResult(id);
    }, id);
    assert.equal(result.ok, true); await application.evaluate((_, id) => globalThis.fixture.cancelFlush(id), id); await paint();
  };
  await click("更多"); await click("AI 导演"); await openChat("第一段导演创作");
  const prompt = page.getByRole("textbox", { name: "给 AI 导演的消息", exact: true }), skill = page.getByRole("combobox", { name: "本次对话 Skill", exact: true });
  await waitPrompt("第一段初稿");
  assert.equal(await prompt.inputValue(), "第一段初稿");

  await hold("read", initial.second); await openChat("第二段导演创作"); await held("read");
  const firstDraft = "  切换等待期间继续写完第一段\n保留素材说明。\n", secondDraft = "第二段自己的导演提示词";
  await prompt.fill(firstDraft); await release("read");
  await page.waitForFunction(() => document.querySelector('#ai-director-prompt').value === "第二段初稿");
  await prompt.fill(secondDraft); await flush();
  assert.equal((await stats()).first.draft, firstDraft); assert.equal((await stats()).second.draft, secondDraft);
  checks.push("late outgoing edits are persisted to their own chat before switching; next chat cannot replace their pending draft");

  await openChat("第一段导演创作"); await waitPrompt(firstDraft); await hold("read"); await openChat("第一段导演创作"); await held("read");
  const reloadedDraft = "同一对话回读期间写入并已落库的新版\n  空格保留。";
  await prompt.fill(reloadedDraft); await flush(); await release("read"); await barrier();
  assert.equal(await prompt.inputValue(), reloadedDraft);
  checks.push("delayed same-chat snapshot cannot replace a new local draft even after that draft has already been saved");

  await hold("draft", initial.first, true); await prompt.fill("正在写入中的旧稿"); await held("draft");
  const finalDraft = "  退出保存期间补完的最终提示词\n最后一个字不能丢。\n"; await prompt.fill(finalDraft);
  const flushId = await application.evaluate(() => globalThis.fixture.startFlush());
  await page.waitForFunction(() => document.querySelector('#root').inert);
  await release("draft");
  const flushed = await application.evaluate(async (_, id) => {
    const deadline = Date.now() + 12_000;
    while (!globalThis.fixture.flushResult(id)) { if (Date.now() > deadline) throw Error("In-flight draft did not drain"); await new Promise(resolve => setTimeout(resolve, 10)); }
    return globalThis.fixture.flushResult(id);
  }, flushId);
  assert.equal(flushed.ok, true); assert.equal((await stats()).first.draft, finalDraft);
  await application.evaluate((_, id) => globalThis.fixture.cancelFlush(id), flushId); await paint();
  checks.push("production quit-draft request waits for both the in-flight write and the last edit; only then acknowledges success");

  await hold("target"); await page.locator('.ai-target-summary').click();
  await page.getByRole("combobox", { name: "AI 导演目标项目", exact: true }).selectOption(initial.targetProject); await held("target");
  const pick = async () => { await page.locator('.ai-attachment-picker summary').click(); await click("添加文件／图片"); };
  await hold("attachment"); await pick(); await held("attachment");
  await page.getByTitle("重命名导演对话", { exact: true }).click(); await page.getByRole("textbox", { name: "对话名称", exact: true }).fill("第一段 · 已确认名称");
  await click("保存名称"); await release("attachment"); await page.getByLabel("待发送附件", { exact: true }).waitFor();
  assert.equal(await page.getByTitle("重命名导演对话", { exact: true }).textContent(), "第一段 · 已确认名称");
  await page.getByRole("button", { name: "移除附件 script.txt", exact: true }).click();
  checks.push("a committed attachment receipt delayed past rename updates only attachment fields, not the new title");

  await hold("skill"); await skill.selectOption("__none"); await held("skill"); await pick();
  await page.getByLabel("待发送附件", { exact: true }).waitFor(); await click("切换本地文件工作区"); await click("撤销授权");
  await page.getByRole("button", { name: "撤销授权", exact: true }).waitFor({ state: "detached" });
  await release("skill"); await page.waitForFunction(() => document.querySelector('[aria-label="本次对话 Skill"]').value === "__none");
  assert.equal(await page.getByLabel("待发送附件", { exact: true }).count(), 1); assert.equal(await page.locator('.ai-file-list').count(), 0);
  assert.equal((await stats()).first.workspace, null); assert.equal(await prompt.inputValue(), finalDraft);
  checks.push("late Skill receipt preserves new attachment, revoked workspace and exact composer; does not restore permissions");
  await release("target"); await barrier();
  assert.equal(await page.getByTitle("重命名导演对话", { exact: true }).textContent(), "第一段 · 已确认名称");
  assert.equal(await skill.inputValue(), "__none"); assert.equal(await page.getByLabel("待发送附件", { exact: true }).count(), 1);
  assert.equal(await page.getByRole("button", { name: "撤销授权", exact: true }).count(), 0); assert.equal(await prompt.inputValue(), finalDraft);
  assert.equal((await stats()).first.projectId, initial.targetProject); assert.equal((await stats()).first.targetRevision, 1);
  checks.push("committed target selection updates only target fields after its delayed receipt, preserving newer title, Skill, attachment, revoked grant and exact composer");

  for (const error of [undefined, "旧 Skill 回执失败"]) {
    await hold("skill"); await skill.selectOption(""); await held("skill"); await skill.selectOption("__none");
    await barrier(); await release("skill", error); await barrier();
    assert.equal(await skill.inputValue(), "__none"); assert.equal((await stats()).first.skillName, null);
    assert.equal(await page.getByRole("alert").count(), 0);
  }
  checks.push("older successful or failed Skill receipt cannot undo the latest saved selection or report a stale error");

  await hold("draft", initial.first, true); await prompt.fill(`${finalDraft}临时补字`); await prompt.fill(finalDraft);
  await page.locator('.ai-target-summary').click(); await page.getByRole("combobox", { name: "AI 导演目标项目", exact: true }).selectOption(""); await held("draft");
  await click("总览"); await page.locator('#ai-director-prompt').waitFor({ state: "detached" }); await release("draft"); await barrier();
  assert.equal((await stats()).targetChanges, 1); assert.equal((await stats()).first.projectId, initial.targetProject);
  await click("更多"); await click("AI 导演"); await waitPrompt(finalDraft);
  checks.push("leaving the director while beforeChange is waiting for SQLite prevents the old picker from starting a target mutation later");

  await page.locator('.ai-target-summary').click(); await hold("target-read");
  await page.getByRole("button", { name: "刷新 AI 导演心影会话", exact: true }).click(); await held("target-read");
  await click("总览"); await page.locator('#ai-director-prompt').waitFor({ state: "detached" }); await release("target-read"); await barrier();
  assert.equal((await stats()).sessionQueries, 0);
  await click("更多"); await click("AI 导演"); await waitPrompt(finalDraft);
  await click("切换本地文件工作区");
  checks.push("leaving during the local target refresh prevents a subsequent remote session-query IPC from being started");

  for (const theme of ["light", "dark"]) {
    if (await page.evaluate(() => document.documentElement.dataset.theme) !== theme) {
      const more = page.getByRole("button", { name: "更多", exact: true });
      for (let i = 0; i < 2 && await more.getAttribute("aria-expanded") !== "true"; i++) await more.click();
      await click(theme === "dark" ? "夜间模式" : "日间模式"); await more.click();
    }
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all(document.getAnimations().filter(animation => animation.playState === "running" && animation.effect?.getComputedTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => undefined)));
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    const box = await prompt.evaluate(node => {
      const rect = node.getBoundingClientRect(), hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return { visible: node.checkVisibility({ checkOpacity: true }), topmost: hit === node, x: rect.x, y: rect.y, width: rect.width, height: rect.height, viewportWidth: innerWidth, viewportHeight: innerHeight };
    });
    assert.ok(box.visible && box.topmost && box.x >= 0 && box.y >= 0 && box.x + box.width <= box.viewportWidth && box.y + box.height <= box.viewportHeight, JSON.stringify(box));
    const file = `ai-composer-concurrency-${theme}.png`, data = await application.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
    fs.writeFileSync(path.join(evidence, file), Buffer.from(data, "base64")); screenshots.push({ file, ...box });
  }
  await flush(); await page.reload(); await click("更多"); await click("AI 导演"); await waitPrompt(finalDraft);
  assert.equal(await prompt.inputValue(), finalDraft); assert.equal(await skill.inputValue(), "__none");
  assert.equal(await page.getByLabel("待发送附件", { exact: true }).count(), 1); await openChat("第二段导演创作"); await waitPrompt(secondDraft); assert.equal(await prompt.inputValue(), secondDraft);
  await flush(); const final = await application.evaluate(() => globalThis.fixture.shutdown()); shutdown = true;
  assert.deepEqual(final.first, final.before.first); assert.deepEqual(final.second, final.before.second);
  assert.equal(final.first.draft, finalDraft); assert.equal(final.second.draft, secondDraft); assert.equal(final.first.workspace, null);
  assert.equal(final.first.projectId, initial.targetProject); assert.equal(final.before.targetChanges, 1); assert.equal(final.before.sessionQueries, 0); assert.equal(final.workbenchUnchanged, true);
  assert.equal(final.first.draftAttachments.length, 1); assert.equal(final.before.jobs, 0); assert.equal(final.before.network, 0);
  assert.equal(final.before.subprocesses, 0); assert.equal(final.before.generationAttempts, 0); assert.deepEqual(errors, []); assert.equal(hash(fs.readFileSync(source)), originalHash);
  await application.close(); await exited; assert.equal(child.exitCode, 0);
  const files = ["scripts/fixtures/ai-composer-concurrency.cjs", "scripts/verify-ai-composer-concurrency.mjs", "src/renderer/AiDirectorPage.tsx", "src/renderer/AiGenerationTargetPicker.tsx", "dist/index.html", "dist-electron/main/preload.js", "dist-electron/main/ai/ipc.js", "dist-electron/main/ai/store.js", "dist-electron/main/ai/generation-target.js",
    ...fs.readdirSync(path.join(repo, "dist/assets")).filter(name => /\.(js|css)$/.test(name)).map(name => `dist/assets/${name}`)];
  const report = { attemptId, startedAt, verifiedAt: new Date().toISOString(), scope: "compiled production renderer, sandbox preload, trusted IPC and real SQLite writes/reopen; only native file choice and IPC latency/failure are fixtures; no production main", checks, screenshots,
    buildHashes: Object.fromEntries(files.map(file => [file, hash(fs.readFileSync(path.join(repo, file)))])), stats: { mutations: final.before.mutations, targetChanges: final.before.targetChanges, sessionQueries: final.before.sessionQueries, jobs: 0, network: 0, subprocesses: 0, generationAttempts: 0, runtime: final.before.runtime },
    sourceUnchanged: true, workbenchUnchanged: final.workbenchUnchanged, sqliteReopened: true, exitCode: child.exitCode, temporary, liveModelVerified: false, livePlatformVerified: false };
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
  fs.writeFileSync(attemptPath, JSON.stringify({ attemptId, startedAt, status: "passed", reportSha256: hash(fs.readFileSync(reportPath)), temporary }, null, 2));
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
} catch (error) {
  fs.writeFileSync(attemptPath, JSON.stringify({ attemptId, startedAt, status: "failed", error: String(error.stack ?? error), output, temporary }, null, 2)); throw error;
} finally {
  if (application && !closed) {
    if (!shutdown) await application.evaluate(async () => { await globalThis.fixture?.shutdown(); }).catch(() => undefined);
    await application.close().catch(() => undefined);
  }
  // Keep synthetic profiles and failed evidence. Never access installed data.
}
