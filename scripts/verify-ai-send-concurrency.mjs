import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { _electron as electron } from "playwright-core";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), evidence = path.join(repo, "test-results");
fs.mkdirSync(evidence, { recursive: true });
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-send-concurrency-")), content = path.join(temporary, "content");
fs.mkdirSync(content); const source = path.join(content, "script.txt"); fs.writeFileSync(source, "只供本机发送并发验证，不调用模型、不上传心影。\r\n");
const hash = bytes => createHash("sha256").update(bytes).digest("hex"), originalHash = hash(fs.readFileSync(source));
const reportPath = path.join(evidence, "ai-send-concurrency.json"), attemptPath = path.join(evidence, "ai-send-concurrency-attempt.json"), attemptId = randomUUID(), startedAt = new Date().toISOString();
fs.writeFileSync(attemptPath, JSON.stringify({ attemptId, startedAt, status: "running", temporary }, null, 2));
const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" }, checks = [], screenshots = [];
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
let application, child, exited, output = "", closed = false, shutdown = false;
try {
  application = await electron.launch({ args: [path.join(repo, "scripts/fixtures/ai-composer-concurrency.cjs"), repo, temporary, "send"], cwd: temporary, env });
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
  const waitStats = (field, value) => application.evaluate(async (_, { field, value }) => {
    const deadline = Date.now() + 12_000;
    while (globalThis.fixture.stats()[field] !== value) { if (Date.now() > deadline) throw Error(`Expected ${field}=${value}`); await new Promise(resolve => setTimeout(resolve, 10)); }
  }, { field, value });
  const hold = kind => application.evaluate((_, { kind, id }) => globalThis.fixture.hold(kind, id), { kind, id: initial.first });
  const held = kind => application.evaluate(async (_, kind) => {
    const deadline = Date.now() + 12_000;
    while (!globalThis.fixture.stats().holding.includes(kind)) { if (Date.now() > deadline) throw Error(`Expected held ${kind}`); await new Promise(resolve => setTimeout(resolve, 10)); }
  }, kind);
  const release = (kind, error) => application.evaluate((_, { kind, error }) => globalThis.fixture.release(kind, error), { kind, error });
  const delta = text => application.evaluate((_, text) => globalThis.fixture.delta(text), text);
  const complete = () => application.evaluate(() => globalThis.fixture.complete());
  const click = name => page.getByRole("button", { name, exact: true }).click();
  const paint = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const settled = async () => { await page.waitForFunction(() => !document.querySelector('.ai-conversations button:disabled')); await paint(); };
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
  const prompt = page.getByRole("textbox", { name: "给 AI 导演的消息", exact: true }), transcript = page.getByRole("log", { name: "对话内容", exact: true });
  await page.waitForFunction(() => document.querySelector('#ai-director-prompt')?.value === "第一段初稿");
  const originalVersion = (await stats()).first.draftVersion;
  const versionWriteDenied = await page.evaluate(async id => {
    try { await window.xinying.ai.updateConversation(id, { draftVersion: "renderer-cannot-set-this" }); return false; }
    catch { return true; }
  }, initial.first);
  assert.equal(versionWriteDenied, true); assert.equal((await stats()).first.draftVersion, originalVersion);
  await click("加载更早的消息"); await page.waitForFunction(() => document.querySelectorAll('.ai-message').length === 60);
  assert.equal(await page.locator('.ai-message').count(), 60);

  const identical = "请继续这个镜头"; await prompt.fill(identical); await flush(); await hold("turn");
  await page.evaluate(() => {
    const form = document.querySelector('.ai-composer');
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  await held("turn"); assert.equal((await stats()).sendAttempts, 1);
  await prompt.fill(""); await prompt.fill(identical); await flush();
  await release("turn"); await waitStats("sendReceipts", 1); await settled();
  assert.equal(await prompt.inputValue(), identical); assert.equal((await stats()).first.draft, identical);
  await delta("第一轮完整回复"); await complete(); await page.getByRole("button", { name: "发送", exact: true }).waitFor();
  checks.push("same-render double submit enters trusted ai:send exactly once; a retyped identical next message survives the real service consuming the submitted draft");

  await hold("read"); await click("发送"); await held("read");
  const streamingText = "第二轮：已经流式到达的完整长回复，不能被旧SQLite快照截短。";
  await delta(streamingText); await paint(); assert.ok((await transcript.textContent()).includes(streamingText));
  await release("read"); await settled(); assert.equal(await prompt.inputValue(), "");
  assert.ok((await transcript.textContent()).includes(streamingText)); assert.ok((await transcript.textContent()).includes("已保存的历史 0"));
  assert.equal(await page.getByRole("button", { name: "停止", exact: true }).count(), 1);
  await complete(); await page.getByRole("button", { name: "发送", exact: true }).waitFor();
  checks.push("a delayed post-send SQLite snapshot cannot truncate delivered deltas or discard paginated history; ordinary consumed draft still clears");

  await prompt.fill("第三轮创作"); await hold("read"); await click("发送"); await held("read");
  const terminalText = "第三轮：已完成的最终导演方案。"; await delta(terminalText); await complete(); await paint();
  await page.getByTitle("重命名导演对话", { exact: true }).click();
  await page.getByRole("textbox", { name: "对话名称", exact: true }).fill("已确认的新导演片名"); await click("保存名称");
  await click("切换本地文件工作区"); await click("撤销授权");
  await page.getByRole("button", { name: "撤销授权", exact: true }).waitFor({ state: "detached" });
  const nextDraft = "  下一轮草稿保留原样\n与第三轮回执无关。\n"; await prompt.fill(nextDraft); await flush();
  await release("read"); await settled();
  assert.ok((await transcript.textContent()).includes(terminalText)); assert.ok((await transcript.textContent()).includes("已保存的历史 0"));
  assert.equal(await page.getByRole("button", { name: "停止", exact: true }).count(), 0); assert.equal(await prompt.inputValue(), nextDraft);
  assert.equal(await page.getByTitle("重命名导演对话", { exact: true }).textContent(), "已确认的新导演片名");
  assert.equal((await stats()).first.workspace, null); assert.equal(await page.locator('.ai-file-list').count(), 0);
  checks.push("terminal completion, renamed title, revoked workspace and new composer survive an older post-send snapshot without re-enabling streaming");

  await hold("read"); await click("发送"); await held("read"); await delta("第四轮已接受且完成。"); await complete();
  const pendingDraft = "本地刷新失败时也保留下一条"; await prompt.fill(pendingDraft); await flush();
  await release("read", "隔离夹具：本机读取失败"); await settled();
  assert.ok((await page.getByRole("status", { name: "AI 执行状态", exact: true }).textContent()).includes("回复请求已接受"));
  assert.ok((await page.getByRole("alert", { exact: true }).textContent()).includes("不要重复发送"));
  assert.equal(await prompt.inputValue(), pendingDraft); assert.equal((await stats()).sendAttempts, 4);
  checks.push("accepted send plus failed local refresh is labelled accepted/do-not-resend, retains next input and causes no automatic second request");

  await hold("turn"); await click("发送"); await held("turn");
  const retryDraft = "失败后由用户明确重试的下一段"; await prompt.fill(retryDraft); await flush();
  await release("turn", "隔离夹具：引擎未接受本轮请求"); await waitStats("sendFailures", 1); await settled();
  assert.equal(await prompt.inputValue(), retryDraft); assert.ok(!(await page.getByRole("alert", { exact: true }).textContent()).includes("回复请求已接受"));
  assert.equal((await stats()).sendAttempts, 5);
  await click("发送"); await waitStats("sendReceipts", 5); await settled(); assert.equal(await prompt.inputValue(), "");
  await delta("显式重试成功后的最终回复。"); await complete(); await page.getByRole("button", { name: "发送", exact: true }).waitFor();
  assert.equal((await stats()).sendAttempts, 6); assert.equal((await stats()).rpcTurns, 6);
  checks.push("failed turn startup preserves newer input and releases admission; only an explicit next click starts another in-memory turn");

  const navigationDraft = "离开页面前重新输入相同的下一条";
  await prompt.fill(navigationDraft); await flush(); const submittedVersion = (await stats()).first.draftVersion;
  await hold("turn"); await click("发送"); await held("turn");
  await prompt.fill(""); await prompt.fill(navigationDraft); await flush(); const beforeNavigation = await stats();
  assert.notEqual(beforeNavigation.first.draftVersion, submittedVersion);
  // Destroy the old JS context, not merely unmount React: its pending send
  // callback cannot re-save the new draft after the acceptance receipt.
  await page.goto("about:blank"); await release("turn"); await waitStats("sendReceipts", 6);
  const withoutRenderer = await stats();
  assert.equal(withoutRenderer.first.draft, navigationDraft); assert.equal(withoutRenderer.first.draftVersion, beforeNavigation.first.draftVersion);
  assert.equal(withoutRenderer.mutations, beforeNavigation.mutations);
  const reopenedPrefix = "页面重新打开后仍可查看的回复。"; await delta(reopenedPrefix);
  await page.goto(pathToFileURL(path.join(repo, "dist/index.html")).href); await click("更多"); await click("AI 导演");
  await page.waitForFunction(text => document.querySelector('#ai-director-prompt')?.value === text, navigationDraft);
  assert.equal(await prompt.inputValue(), navigationDraft); assert.equal((await stats()).sendAttempts, 7);
  checks.push("a newer identical draft/version survives acceptance while the original renderer context no longer exists, with zero renderer recovery writes; reopening restores it");

  await hold("read"); await page.getByLabel("AI 对话历史", { exact: true }).getByRole("button", { name: "已确认的新导演片名", exact: true }).click(); await held("read");
  const rereadSuffix = "同对话回读期间继续流式追加。"; await delta(rereadSuffix); await paint();
  await release("read"); await paint();
  assert.ok((await transcript.textContent()).includes(reopenedPrefix + rereadSuffix));
  assert.equal(await page.getByRole("button", { name: "停止", exact: true }).count(), 1);
  checks.push("a same-chat navigation read cannot rewind a newer live streaming tail");

  await page.getByLabel("AI 对话历史", { exact: true }).getByRole("button", { name: "第二段导演创作", exact: true }).click();
  await page.waitForFunction(() => document.querySelector('#ai-director-prompt')?.value === "第二段初稿");
  const injected = "数据库尚未落盘的片段。", afterRead = "目标读取之后补充的片段。";
  await application.evaluate((_, { id, text }) => globalThis.fixture.deltaAtRead(id, text), { id: initial.first, text: injected });
  await hold("read"); await page.getByLabel("AI 对话历史", { exact: true }).getByRole("button", { name: "已确认的新导演片名", exact: true }).click(); await held("read");
  const readProbe = (await stats()).readProbes.at(-1);
  assert.equal(readProbe.snapshot, reopenedPrefix + rereadSuffix + injected); assert.ok(!readProbe.persisted.includes(injected)); assert.ok(Number.isSafeInteger(readProbe.eventSequence));
  await delta(afterRead); await paint(); await release("read");
  await page.waitForFunction(text => document.querySelector('.ai-transcript')?.textContent.includes(text), reopenedPrefix + rereadSuffix + injected + afterRead);
  assert.equal(await prompt.inputValue(), navigationDraft);
  assert.equal((await transcript.textContent()).split(injected).length - 1, 1);
  assert.equal(await page.getByRole("button", { name: "停止", exact: true }).count(), 1);
  checks.push("trusted newest-page IPC overlays a proven unpersisted tail; destination events spanning its watermark are replayed once with no duplicate text");

  await hold("read"); await page.getByLabel("AI 对话历史", { exact: true }).getByRole("button", { name: "已确认的新导演片名", exact: true }).click(); await held("read");
  const finalSuffix = "迟到快照期间已完成。"; await delta(finalSuffix); await complete(); await release("read"); await paint();
  assert.ok((await transcript.textContent()).includes(reopenedPrefix + rereadSuffix + injected + afterRead + finalSuffix));
  assert.equal(await page.getByRole("button", { name: "停止", exact: true }).count(), 0);
  assert.equal(await page.getByRole("status", { name: "AI 执行状态", exact: true }).textContent(), "回复完成");
  assert.equal((await stats()).sendAttempts, 7); assert.equal((await stats()).sendReceipts, 6);
  checks.push("terminal completion and its status survive a held navigation snapshot; all extra synchronization uses local reads, not additional sends");

  const finalDraft = "  隔离验证完成，继续创作的本机草稿\n最后一个字。\n"; await prompt.fill(finalDraft); await flush();
  await click("加载更早的消息"); await page.waitForFunction(() => document.querySelectorAll('.ai-message').length === 74);
  assert.equal(await page.locator('.ai-message').count(), 74);
  await page.reload(); await click("更多"); await click("AI 导演");
  await page.waitForFunction(text => document.querySelector('#ai-director-prompt')?.value === text, finalDraft);
  await click("加载更早的消息"); await page.waitForFunction(() => document.querySelectorAll('.ai-message').length === 74);
  assert.equal(await page.locator('.ai-message').count(), 74);
  assert.ok((await transcript.textContent()).includes("显式重试成功后的最终回复。"));
  assert.equal(await page.getByTitle("重命名导演对话", { exact: true }).textContent(), "已确认的新导演片名");
  checks.push("renderer reload restores the persisted exact next draft, full paginated history, terminal replies and latest metadata");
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
    const box = await prompt.evaluate(node => {
      const rect = node.getBoundingClientRect(), hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return { visible: node.checkVisibility({ checkOpacity: true }), topmost: hit === node, x: rect.x, y: rect.y, width: rect.width, height: rect.height, viewportWidth: innerWidth, viewportHeight: innerHeight };
    });
    assert.ok(box.visible && box.topmost && box.x >= 0 && box.y >= 0 && box.x + box.width <= box.viewportWidth && box.y + box.height <= box.viewportHeight, JSON.stringify(box));
    const file = `ai-send-concurrency-${theme}.png`, data = await application.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
    fs.writeFileSync(path.join(evidence, file), Buffer.from(data, "base64")); screenshots.push({ file, ...box });
  }
  await flush(); const final = await application.evaluate(() => globalThis.fixture.shutdown()); shutdown = true;
  assert.deepEqual(final.first, final.before.first); assert.deepEqual(final.second, final.before.second); assert.deepEqual(final.messages, final.before.messages);
  assert.equal(final.first.draft, finalDraft); assert.equal(final.first.workspace, null); assert.equal(final.second.draft, "第二段初稿");
  assert.equal(final.messages.length, 74); assert.equal(final.messages.filter(message => message.role === "assistant" && message.status === "completed").length, 6);
  assert.equal(final.messages.filter(message => message.role === "assistant" && message.status === "failed").length, 1);
  assert.equal(final.before.jobs, 0); assert.equal(final.before.network, 0); assert.equal(final.before.subprocesses, 0); assert.equal(final.before.generationAttempts, 0);
  assert.deepEqual(errors, []); assert.equal(hash(fs.readFileSync(source)), originalHash);
  await application.close(); await exited; assert.equal(child.exitCode, 0);
  const files = ["scripts/fixtures/ai-composer-concurrency.cjs", "scripts/verify-ai-send-concurrency.mjs", "src/renderer/AiDirectorPage.tsx", "src/renderer/ai-conversation-events.ts", "src/main/ai/service.ts", "src/main/ai/ipc.ts", "src/shared/ai-contracts.ts", "dist/index.html", "dist-electron/main/preload.js", "dist-electron/main/ai/ipc.js", "dist-electron/main/ai/service.js", "dist-electron/main/ai/store.js",
    ...fs.readdirSync(path.join(repo, "dist/assets")).filter(name => /\.(js|css)$/.test(name)).map(name => `dist/assets/${name}`)];
  const report = { attemptId, startedAt, verifiedAt: new Date().toISOString(), scope: "compiled production renderer, sandbox preload, trusted IPC, actual AiDirectorService and SQLite persistence/reopen; native picker, RPC/bridge and latency/failure are isolated fixtures; no production main or actual engine",
    checks, screenshots, buildHashes: Object.fromEntries(files.map(file => [file, hash(fs.readFileSync(path.join(repo, file)))])),
    stats: { mutations: final.before.mutations, sendAttempts: final.before.sendAttempts, sendReceipts: final.before.sendReceipts, sendFailures: final.before.sendFailures, inMemoryRpcTurns: final.before.rpcTurns, messages: final.messages.length, unflushedReadProbes: final.before.readProbes, jobs: 0, network: 0, subprocesses: 0, generationAttempts: 0, runtime: final.before.runtime },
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
  // Retain synthetic profiles/evidence. Never inspect installed credentials/data.
}
