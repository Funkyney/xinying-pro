import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), evidence = path.join(repo, "test-results");
fs.mkdirSync(evidence, { recursive: true });
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-reply-retry-native-")), content = path.join(temporary, "content");
fs.mkdirSync(content); const source = path.join(content, "script.txt");
fs.writeFileSync(source, "只供本机重试回复验证；此附件不能因重试被读取或发送。\r\n");
const hash = bytes => createHash("sha256").update(bytes).digest("hex"), originalHash = hash(fs.readFileSync(source));
const reportPath = path.join(evidence, "ai-reply-retry.json"), attemptPath = path.join(evidence, "ai-reply-retry-attempt.json");
const attemptId = randomUUID(), startedAt = new Date().toISOString(), checks = [], screenshots = [];
fs.writeFileSync(attemptPath, JSON.stringify({ attemptId, startedAt, status: "running", temporary }, null, 2));
const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
let application, child, exited, output = "", closed = false, shutdown = false;
try {
  application = await electron.launch({ args: [path.join(repo, "scripts/fixtures/ai-composer-concurrency.cjs"), repo, temporary, "send"], cwd: temporary, env });
  child = application.process(); child.once("close", () => { closed = true; });
  const record = chunk => { output = (output + String(chunk)).slice(-32_768); };
  child.stdout?.on("data", record); child.stderr?.on("data", record);
  exited = new Promise((resolve, reject) => child.once("exit", (code, signal) => signal || code !== 0 ? reject(Error(`Isolated Electron exited ${code}/${signal}\n${output}`)) : resolve({ code, signal })));
  void exited.catch(() => undefined);
  const page = await application.firstWindow(); page.setDefaultTimeout(12_000);
  const errors = []; page.on("pageerror", error => errors.push(error.message));
  const initial = await application.evaluate(async () => {
    const deadline = Date.now() + 12_000;
    while (!globalThis.fixture) { if (Date.now() > deadline) throw Error("Isolated fixture not ready"); await new Promise(resolve => setTimeout(resolve, 10)); }
    return globalThis.fixture.initial();
  });
  const stats = () => application.evaluate(() => globalThis.fixture.stats());
  const waitStats = (field, value) => application.evaluate(async (_, { field, value }) => {
    const deadline = Date.now() + 12_000;
    while (globalThis.fixture.stats()[field] !== value) { if (Date.now() > deadline) throw Error(`Expected ${field}=${value}`); await new Promise(resolve => setTimeout(resolve, 10)); }
  }, { field, value });
  const hold = kind => application.evaluate((_, { kind, id }) => globalThis.fixture.hold(kind, id), { kind, id: initial.first });
  const held = kind => application.evaluate(async (_, kind) => {
    const deadline = Date.now() + 12_000;
    while (!globalThis.fixture.stats().holding.includes(kind)) { if (Date.now() > deadline) throw Error(`Expected held ${kind}`); await new Promise(resolve => setTimeout(resolve, 10)); }
  }, kind);
  const release = kind => application.evaluate((_, kind) => globalThis.fixture.release(kind), kind);
  const click = name => page.getByRole("button", { name, exact: true }).click();
  const paint = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const flush = async () => {
    const id = await application.evaluate(() => globalThis.fixture.startFlush());
    const result = await application.evaluate(async (_, id) => {
      const deadline = Date.now() + 12_000;
      while (!globalThis.fixture.flushResult(id)) { if (Date.now() > deadline) throw Error("Draft flush timed out"); await new Promise(resolve => setTimeout(resolve, 10)); }
      return globalThis.fixture.flushResult(id);
    }, id);
    assert.equal(result.ok, true); await application.evaluate((_, id) => globalThis.fixture.cancelFlush(id), id); await paint();
  };
  await click("更多"); await click("AI 导演");
  await page.getByLabel("AI 对话历史", { exact: true }).getByRole("button", { name: "第一段导演创作", exact: true }).click();
  const prompt = page.getByRole("textbox", { name: "给 AI 导演的消息", exact: true });
  const transcript = page.getByRole("log", { name: "对话内容", exact: true });
  await page.waitForFunction(() => document.querySelector('#ai-director-prompt')?.value === "第一段初稿");
  await prompt.fill("请继续上一段创作；原任务不能自动重放。"); await click("发送"); await waitStats("sendReceipts", 1);
  await application.evaluate(() => { globalThis.fixture.delta("第一次回复的已到达部分。"); globalThis.fixture.fail(); });
  await page.getByRole("button", { name: "重试回复", exact: true }).waitFor();
  const failed = (await stats()).messages.at(-1);
  assert.equal(failed.role, "assistant"); assert.equal(failed.status, "failed"); assert.match(failed.text, /第一次回复/);
  assert.match(await page.locator('.ai-reply-retry').textContent(), /不执行工具或重复生成.*模型 API 费用.*草稿保留/s);
  checks.push("a real service failed-turn notification retains the original partial reply and exposes one explicit answer-only retry with cost and draft guidance");

  await page.getByLabel("添加对话附件", { exact: true }).click(); await click("添加文件／图片");
  await page.getByRole("button", { name: "移除附件 script.txt", exact: true }).waitFor();
  const nextDraft = "  下一条未发送草稿\n保留空白与附件。\n"; await prompt.fill(nextDraft); await flush();
  const beforeRetry = (await stats()).first;
  assert.equal(beforeRetry.workspace.cloudAnalysis, false); assert.equal(beforeRetry.draftAttachments.length, 1);
  await transcript.evaluate(node => { node.scrollTop = node.scrollHeight; }); await paint();
  for (const theme of ["light", "dark"]) {
    if (await page.evaluate(() => document.documentElement.dataset.theme) !== theme) {
      const more = page.getByRole("button", { name: "更多", exact: true });
      for (let index = 0; index < 2 && await more.getAttribute("aria-expanded") !== "true"; index++) await more.click();
      await click(theme === "dark" ? "夜间模式" : "日间模式"); await more.click();
    }
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all(document.getAnimations().filter(animation => animation.playState === "running" && animation.effect?.getComputedTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => undefined)));
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    const boxes = await page.evaluate(() => [document.querySelector('.ai-reply-retry > button'), document.querySelector('#ai-director-prompt')].map(node => {
      const rect = node.getBoundingClientRect(), hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return { visible: node.checkVisibility({ checkOpacity: true }), topmost: hit === node || node.contains(hit), x: rect.x, y: rect.y, width: rect.width, height: rect.height, viewportWidth: innerWidth, viewportHeight: innerHeight };
    }));
    for (const box of boxes) assert.ok(box.visible && box.topmost && box.x >= 0 && box.y >= 0 && box.x + box.width <= box.viewportWidth && box.y + box.height <= box.viewportHeight, JSON.stringify(box));
    const file = `ai-reply-retry-${theme}.png`, data = await application.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
    fs.writeFileSync(path.join(evidence, file), Buffer.from(data, "base64")); screenshots.push({ file, boxes });
  }

  await hold("turn"); await hold("retry");
  await page.evaluate(() => {
    const button = document.querySelector('.ai-reply-retry > button');
    button.dispatchEvent(new MouseEvent("click", { bubbles: true })); button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  await held("turn"); assert.equal((await stats()).retryAttempts, 1); assert.equal((await stats()).rpcTurns, 2);
  const duringRetry = (await stats()).first;
  assert.equal(duringRetry.draft, nextDraft); assert.equal(duringRetry.draftVersion, beforeRetry.draftVersion);
  assert.deepEqual(duringRetry.draftAttachments, beforeRetry.draftAttachments);
  const finalDraft = "  重试等待期间继续编辑的下一条\n最后一个字。\n"; await prompt.fill(finalDraft); await flush();
  const pending = (await stats()).first; await release("turn"); await waitStats("retryReceipts", 1);
  const toolDenials = [];
  for (const [name, args] of [["read_file", { path: source }], ["save_text", { path: path.join(content, "must-not-exist.txt"), text: "forbidden" }], ["request_generation", { revision: 1 }]]) {
    const result = await application.evaluate((_, { name, args }) => globalThis.fixture.tool(name, args), { name, args });
    assert.equal(result.isError, true); assert.match(result.content[0].text, /仅重试回复/); toolDenials.push({ name, message: result.content[0].text });
  }
  assert.equal(fs.existsSync(path.join(content, "must-not-exist.txt")), false);
  checks.push("same-frame double click admits exactly one new retry turn; pending attachments are neither consumed nor analysed without cloud permission, and MCP reads, writes and generation are rejected before execution");

  await application.evaluate(() => { globalThis.fixture.delta("重新回答已完成，没有重放工具或生成。"); globalThis.fixture.complete(); });
  await release("retry"); await page.waitForFunction(() => !document.querySelector('.ai-conversations button:disabled')); await paint();
  assert.equal(await prompt.inputValue(), finalDraft);
  const after = await stats();
  assert.deepEqual(after.messages.find(item => item.id === failed.id), failed);
  assert.equal(after.messages.at(-2).replyRetryOf, failed.id); assert.equal(after.messages.at(-1).status, "completed");
  assert.equal(after.first.draft, finalDraft); assert.equal(after.first.draftVersion, pending.draftVersion);
  assert.deepEqual(after.first.draftAttachments, pending.draftAttachments); assert.equal(after.first.title, beforeRetry.title);
  assert.equal(await page.getByRole("button", { name: "重试回复", exact: true }).count(), 0);
  assert.match(await transcript.textContent(), /重新回答已完成/);
  checks.push("late retry acceptance preserves the newer exact composer/version, attachment IDs and title; the failed original remains unchanged and the completed new reply has explicit retry provenance");

  const stale = await page.evaluate(async ({ conversationId, messageId }) => {
    try { await window.xinying.ai.retryReply(conversationId, messageId); return "unexpected acceptance"; }
    catch (error) { return String(error.message); }
  }, { conversationId: initial.first, messageId: failed.id });
  assert.notEqual(stale, "unexpected acceptance"); await waitStats("retryFailures", 1);
  assert.equal((await stats()).rpcTurns, 2); assert.equal((await stats()).sendAttempts, 1);
  checks.push("a stale original message retry is refused by trusted IPC/service without another RPC turn or an automatic send");

  await page.reload(); await click("更多"); await click("AI 导演");
  await page.waitForFunction(text => document.querySelector('#ai-director-prompt')?.value === text, finalDraft);
  await page.getByRole("button", { name: "移除附件 script.txt", exact: true }).waitFor();
  assert.match(await transcript.textContent(), /重新回答已完成/); await flush();
  const final = await application.evaluate(() => globalThis.fixture.shutdown()); shutdown = true;
  assert.deepEqual(final.first, final.before.first); assert.deepEqual(final.second, final.before.second); assert.deepEqual(final.messages, final.before.messages);
  assert.equal(final.first.draft, finalDraft); assert.equal(final.first.draftVersion, pending.draftVersion);
  assert.deepEqual(final.first.draftAttachments, pending.draftAttachments); assert.equal(final.messages.length, 64);
  assert.equal(final.messages.filter(item => item.replyRetryOf).length, 1);
  assert.equal(final.before.jobs, 0); assert.equal(final.before.network, 0); assert.equal(final.before.subprocesses, 0); assert.equal(final.before.generationAttempts, 0);
  assert.equal(hash(fs.readFileSync(source)), originalHash); assert.deepEqual(errors, []);
  checks.push("renderer reload plus actual SQLite shutdown/reopen retain the exact next draft, attachment and all 64 messages; source bytes unchanged, no jobs/network/subprocess/paid generation");
  await application.close(); await exited; assert.equal(child.exitCode, 0);
  const files = ["scripts/fixtures/ai-composer-concurrency.cjs", "scripts/verify-ai-reply-retry.mjs", "src/renderer/AiDirectorPage.tsx", "src/renderer/ai-director.css", "src/renderer/ai-conversation-events.ts", "src/main/ai/service.ts", "src/main/ai/store.ts", "src/main/ai/ipc.ts", "src/main/ai/tool-server.ts", "src/main/preload.ts", "src/shared/ipc.ts", "src/shared/ai-contracts.ts", "dist/index.html", "dist-electron/main/preload.js", "dist-electron/main/ai/ipc.js", "dist-electron/main/ai/service.js", "dist-electron/main/ai/store.js", "dist-electron/main/ai/tool-server.js",
    ...fs.readdirSync(path.join(repo, "dist/assets")).filter(name => /\.(js|css)$/.test(name)).map(name => `dist/assets/${name}`)];
  const report = { attemptId, startedAt, verifiedAt: new Date().toISOString(), scope: "compiled renderer, sandbox preload, trusted IPC, actual AiDirectorService/tool server and SQLite reopen; picker and in-memory RPC/provider are fixtures; no production main or actual engine/model/platform",
    checks, screenshots, toolDenials, buildHashes: Object.fromEntries(files.map(file => [file, hash(fs.readFileSync(path.join(repo, file)))])),
    stats: { sendAttempts: final.before.sendAttempts, sendReceipts: final.before.sendReceipts, retryAttempts: final.before.retryAttempts, retryReceipts: final.before.retryReceipts, retryFailures: final.before.retryFailures, inMemoryRpcTurns: final.before.rpcTurns, messages: final.messages.length, jobs: 0, network: 0, subprocesses: 0, generationAttempts: 0, runtime: final.before.runtime },
    sourceUnchanged: true, sqliteReopened: true, exitCode: child.exitCode, temporary, liveModelVerified: false, liveEngineVerified: false, livePlatformVerified: false };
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
  // Keep synthetic profiles/evidence; never inspect installed credentials/data.
}
