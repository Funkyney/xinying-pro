import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { _electron as electron } from "playwright-core";
import { waitForSnapshot } from "./lib/wait-for-snapshot.mjs";
import { assertFileHashes, createAttemptArchive, fileHashes } from "./lib/verifier-evidence.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), evidence = path.join(repo, "test-results");
fs.mkdirSync(evidence, { recursive: true });
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-plan-concurrency-")), content = path.join(temporary, "content"); fs.mkdirSync(content);
const reportPath = path.join(evidence, "ai-plan-concurrency.json"), attemptPath = path.join(evidence, "ai-plan-concurrency-attempt.json"), attemptId = randomUUID(), startedAt = new Date().toISOString();
const archive = createAttemptArchive(repo, "ai-plan-concurrency", { attemptId, startedAt, temporary }); archive.attempt({ status: "running" });
const files = ["scripts/lib/verifier-evidence.mjs", "tests/verifier-evidence.test.ts", "scripts/lib/wait-for-snapshot.mjs", "tests/verifier-snapshot-wait.test.ts", "scripts/fixtures/ai-plan-concurrency.cjs", "scripts/verify-ai-plan-concurrency.mjs", "src/renderer/AiGenerationPlanPanel.tsx", "src/renderer/AiDirectorPage.tsx", "src/renderer/components/StudioParameters.tsx", "src/renderer/components/AdvancedGenerationControls.tsx", "src/shared/project-draft.ts", "src/shared/generation-options.ts", "src/main/ai/generation-plan.ts", "src/main/ai/tool-server.ts", "tests/project-draft.test.ts", "tests/studio-layout.test.ts", "tests/ai-generation-plan-ui.test.ts", "tests/ai-generation-plan.test.ts", "dist/index.html", "dist-electron/shared/project-draft.js", "dist-electron/main/preload.js", "dist-electron/main/ai/ipc.js", "dist-electron/main/ai/generation-plan.js", "dist-electron/main/ai/tool-server.js",
  ...fs.readdirSync(path.join(repo, "dist/assets")).filter(name => /\.(js|css)$/.test(name)).map(name => `dist/assets/${name}`)];
const before = fileHashes(repo, files);
const hash = bytes => createHash("sha256").update(bytes).digest("hex"), screenshots = [], checks = [];
const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
let application, child, exited, output = "", closed = false, shutdown = false, failure, report, nativeExit;
try {
  const originalHashes = {};
  for (const [name, background] of [["second.png", "#427c91"], ["first.png", "#b48e67"], ["picked-b.png", "#53674c"], ["picked-a.png", "#8c627c"]]) {
    const file = path.join(content, name); await sharp({ create: { width: 80, height: 120, channels: 3, background } }).png().toFile(file); originalHashes[name] = hash(fs.readFileSync(file));
  }
  application = await electron.launch({ args: [path.join(repo, "scripts/fixtures/ai-plan-concurrency.cjs"), repo, temporary], cwd: temporary, env });
  child = application.process();
  const record = chunk => { output = (output + String(chunk)).slice(-32_768); }; child.stdout?.on("data", record); child.stderr?.on("data", record);
  exited = new Promise(resolve => child.once("close", (code, signal) => { closed = true; resolve({ code, signal }); }));
  const page = await application.firstWindow(); page.setDefaultTimeout(12_000); const errors = []; page.on("pageerror", error => errors.push(error.message));
  const initial = await application.evaluate(async () => {
    const deadline = Date.now() + 12_000;
    while (!globalThis.fixture) { if (Date.now() > deadline) throw Error("Isolated fixture did not become ready"); await new Promise(resolve => setTimeout(resolve, 10)); }
    return globalThis.fixture.initial();
  });
  await page.getByRole("button", { name: "更多", exact: true }).click(); await page.getByRole("button", { name: "AI 导演", exact: true }).click();
  const panel = page.locator(".ai-generation-plan"), prompt = page.getByRole("textbox", { name: "生成方案提示词", exact: true }); await panel.waitFor();
  const click = name => page.getByRole("button", { name, exact: true }).click();
  const waitIdle = () => page.waitForFunction(() => document.querySelector('.ai-generation-plan')?.getAttribute('aria-busy') === 'false');
  const cached = () => page.evaluate(key => localStorage.getItem(key), initial.recoveryKey);
  const paint = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const paths = () => panel.locator('.ai-plan-materials input').evaluateAll(nodes => nodes.map(node => node.value));
  const reopen = async () => { await click("收起方案，返回对话"); await click("切换生成方案"); await panel.waitFor(); };
  // HTML textarea.value normalizes CRLF for display. Verify the persisted and
  // recovery input separately; do not mistake DOM normalization for a rewrite.
  const domText = text => text.replace(/\r\n?/g, "\n");
  // Wrapped labels include select option text, so identify their visible
  // leading field label rather than requiring an exact full label string.
  const menu = label => panel.locator(".studio-model-options label").filter({ hasText: new RegExp(`^${label}`) }).locator("select");
  assert.equal(await prompt.inputValue(), domText(initial.initialPrompt));
  assert.equal((await application.evaluate(() => globalThis.fixture.stats())).plan.manifest.prompt, initial.initialPrompt);

  // A browser-recovered plan can contain just the edited field. All controls
  // must inherit the same saved project without implicitly saving/resetting it.
  await page.evaluate(({ key, plan }) => localStorage.setItem(key, JSON.stringify({ planId: plan.id, revision: plan.revision,
    input: { prompt: plan.manifest.prompt, count: plan.manifest.count, materials: plan.manifest.materials, settings: { duration: 12 } } })),
    { key: initial.recoveryKey, plan: initial.plan });
  await reopen();
  assert.equal(await panel.getByLabel("模型版本", { exact: true }).inputValue(), "Seedance 2.5 全能参考(海外版)");
  assert.equal(await menu("画面比例").inputValue(), "9:16");
  assert.equal(await menu("时长").inputValue(), "12");
  for (const [label, value] of [["分辨率", "480p"], ["视频格式", "mp4"]]) {
    assert.equal(await menu(label).inputValue(), value);
    assert.equal(await menu(label).isDisabled(), true);
  }
  assert.equal(await panel.getByLabel("素材1人物检查", { exact: true }).inputValue(), "none");
  assert.equal(await panel.getByLabel("素材2人物检查", { exact: true }).inputValue(), "none");
  await panel.getByRole("tab", { name: "高级选项", exact: true }).click();
  const readSwitches = () => panel.locator(".switch-row").evaluateAll(nodes => Object.fromEntries(nodes.map(node => [node.querySelector("strong").textContent,
    { checked: node.querySelector("input").checked, disabled: node.querySelector("input").disabled }])));
  const inherited = await readSwitches();
  assert.deepEqual(inherited, { "生成声音": { checked: false, disabled: false }, "联网搜索": { checked: false, disabled: false },
    "自动图片人像审核": { checked: false, disabled: false }, "提示词优化": { checked: true, disabled: false },
    "样片模式": { checked: true, disabled: false }, "智能均衡模式": { checked: false, disabled: true } });
  assert.deepEqual(JSON.parse(await cached()).input.settings, { duration: 12 });
  const untouched = await application.evaluate(() => globalThis.fixture.stats());
  assert.equal(untouched.saves, 0); assert.deepEqual(untouched.workbench, initial.workbench); assert.deepEqual(untouched.plan, initial.plan);
  await panel.locator(".studio-parameters").scrollIntoViewIfNeeded();
  await page.evaluate(async () => { await document.fonts.ready; await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))); });
  const inheritedScreenshot = "ai-plan-inherited-parameters.png";
  const inheritedPixels = await application.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
  const inheritedPath = path.join(archive.directory, inheritedScreenshot);
  fs.writeFileSync(inheritedPath, Buffer.from(inheritedPixels, "base64")); screenshots.push({ file: inheritedPath, sha256: hash(fs.readFileSync(inheritedPath)), scope: "recovered partial settings, inherited switches and sample-mode constraints" });
  // Simulate changes from another workbench after the editor has rendered.
  // Saving must preserve the parameters actually displayed to this user.
  const expectedWorkbench = await application.evaluate(() => globalThis.fixture.driftWorkbench());
  assert.notEqual(expectedWorkbench.modelName, initial.workbench.modelName);
  await click("保存方案"); await waitIdle();
  const saved = await application.evaluate(() => globalThis.fixture.stats());
  assert.equal(saved.saves, 1); assert.equal(saved.plan.revision, initial.plan.revision + 1); assert.equal(await cached(), null);
  assert.deepEqual(saved.plan.manifest.settings, { ...initial.plan.manifest.settings, imageBackground: "default", duration: 12 });
  assert.equal(saved.plan.manifest.prompt, initial.initialPrompt); assert.deepEqual(saved.plan.manifest.materials, initial.plan.manifest.materials);
  assert.deepEqual(saved.workbench, expectedWorkbench);
  assert.deepEqual(await readSwitches(), inherited);
  assert.equal(await panel.getByLabel("模型版本", { exact: true }).inputValue(), "Seedance 2.5 全能参考(海外版)");
  assert.equal(await menu("画面比例").inputValue(), "9:16");
  assert.equal(await panel.getByLabel("素材1人物检查", { exact: true }).inputValue(), "none");
  const baselineRevision = saved.plan.revision;
  checks.push("partial recovered settings display the inherited overseas model, advanced options and manual-image checks; native IPC preserves those settings even after live workbench drift, without overwriting the new workbench");

  // A real native-picker IPC is held while a real saved AI proposal arrives.
  await click("添加本地素材"); assert.equal((await application.evaluate(() => globalThis.fixture.stats())).picking, true);
  const next = await application.evaluate(() => globalThis.fixture.push("AI新版方案：不能与旧选图静默混合。", ["picked-a.png"]));
  await panel.getByText("有更新的方案。", { exact: false }).waitFor(); assert.equal(await prompt.inputValue(), domText(initial.initialPrompt));
  await application.evaluate(() => globalThis.fixture.choose(["picked-b.png", "picked-a.png"])); await waitIdle();
  assert.deepEqual((await paths()).map(file => path.basename(file)), ["second.png", "first.png", "picked-b.png", "picked-a.png"]);
  const local = JSON.parse(await cached()); assert.equal(local.revision, baselineRevision); assert.equal(local.input.prompt, initial.initialPrompt);
  assert.equal(await page.getByRole("button", { name: "保存方案", exact: true }).isDisabled(), true);
  assert.equal(await page.getByRole("button", { name: "确认生成", exact: true }).isDisabled(), true);
  checks.push("pending picker retains exact original prompt/order and a separate newer AI proposal; conflicting edits cannot submit");

  for (const theme of ["light", "dark"]) {
    if (await page.evaluate(() => document.documentElement.dataset.theme) !== theme) {
      const more = page.getByRole("button", { name: "更多", exact: true });
      for (let i = 0; i < 2 && await more.getAttribute("aria-expanded") !== "true"; i++) await more.click();
      await click(theme === "dark" ? "夜间模式" : "日间模式"); await more.click();
    }
    await panel.locator('.ai-plan-conflict').scrollIntoViewIfNeeded();
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all(document.getAnimations().filter(animation => animation.playState === "running" && animation.effect?.getComputedTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => undefined)));
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    const box = await panel.locator('.ai-plan-conflict').evaluate(node => {
      const rect = node.getBoundingClientRect(), hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return { visible: node.checkVisibility({ checkOpacity: true }), topmost: hit === node || node.contains(hit), x: rect.x, y: rect.y, width: rect.width, height: rect.height, viewportWidth: innerWidth, viewportHeight: innerHeight };
    });
    assert.ok(box.visible && box.topmost && box.x >= 0 && box.y >= 0 && box.x + box.width <= box.viewportWidth && box.y + box.height <= box.viewportHeight, JSON.stringify(box));
    const file = `ai-plan-concurrency-${theme}.png`, data = await application.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
    const screenshotPath = path.join(archive.directory, file);
    fs.writeFileSync(screenshotPath, Buffer.from(data, "base64")); screenshots.push({ file: screenshotPath, sha256: hash(fs.readFileSync(screenshotPath)), ...box });
  }
  await click("载入最新方案（放弃本地修改）"); assert.equal(await prompt.inputValue(), next.manifest.prompt); assert.equal(await cached(), null);

  // Cancellation follows the latest clean version only after the picker ends.
  await click("添加本地素材");
  const afterCancel = await application.evaluate(() => globalThis.fixture.push("取消选图后载入的方案。"));
  await panel.getByText("有更新的方案。", { exact: false }).waitFor();
  assert.equal(await prompt.inputValue(), next.manifest.prompt);
  await application.evaluate(() => globalThis.fixture.choose(null)); await waitIdle();
  await page.waitForFunction(text => document.querySelector('[aria-label="生成方案提示词"]').value === text, afterCancel.manifest.prompt);
  assert.equal(await cached(), null); checks.push("cancelled picker adopts the deferred latest plan without an invented local edit");

  // A disposed picker cannot write over a newly mounted editor's cache.
  await click("添加本地素材"); await reopen();
  await prompt.fill("  重新打开后输入的内容\n不可被旧选择器覆盖。\n"); const newerCache = await cached();
  await application.evaluate(() => globalThis.fixture.choose(["picked-a.png"]));
  await page.evaluate(async () => { await window.xinying.ai.status(); }); await paint();
  assert.equal(await cached(), newerCache); checks.push("late picker after panel remount does not overwrite recovery text");

  // The save is really committed; only its IPC receipt is delayed. Another AI
  // save then commits a higher revision before the original receipt is released.
  await application.evaluate(() => globalThis.fixture.holdSave()); await click("保存方案");
  await waitForSnapshot(() => page.evaluate(async () => window.xinying.ai.generationPlan((await window.xinying.ai.conversations())[0].id)),
    plan => plan.manifest.prompt.includes("重新打开后输入"), { label: "plan committed before delayed save receipt" });
  const newest = await application.evaluate(() => globalThis.fixture.push("最新导演方案，旧保存回执不能让它倒退。", ["picked-b.png", "first.png"]));
  await panel.getByText("有更新的方案。", { exact: false }).waitFor();
  await application.evaluate(() => globalThis.fixture.releaseSave()); await waitIdle();
  await page.waitForFunction(text => document.querySelector('[aria-label="生成方案提示词"]').value === text, newest.manifest.prompt);
  await reopen(); assert.equal(await prompt.inputValue(), newest.manifest.prompt);
  checks.push("late saved receipt cannot downgrade the newer event or the plan reopened from parent state");

  // A save that committed before closure must publish its receipt, but must not
  // erase later, unsaved edits made in a new instance of the same panel.
  await prompt.fill("第一次提交保存的文字"); await application.evaluate(() => globalThis.fixture.holdSave()); await click("保存方案");
  assert.equal((await application.evaluate(() => globalThis.fixture.stats())).saving, true); await reopen();
  await prompt.fill("  新窗口继续编辑\r\n必须保留到重载。\n"); const latestCache = await cached();
  await application.evaluate(() => globalThis.fixture.releaseSave());
  await page.waitForFunction(() => Boolean(document.querySelector('.ai-plan-conflict')));
  assert.equal(await cached(), latestCache); await reopen(); assert.equal(await cached(), latestCache);
  assert.equal(await prompt.inputValue(), JSON.parse(latestCache).input.prompt);
  checks.push("late committed save after panel remount retains the new editor's exact recovery entry and conflict");
  const final = await application.evaluate(() => globalThis.fixture.stats());
  assert.equal(final.jobs, 0); assert.equal(final.references, 0); assert.deepEqual(final.workbench, expectedWorkbench);
  assert.equal(final.grant.cloudAnalysis, false); assert.equal(final.grant.platformUpload, false);
  assert.equal(final.network, 0); assert.equal(final.subprocesses, 0); assert.equal(final.generationAttempts, 0); assert.deepEqual(errors, []);
  for (const [name, value] of Object.entries(originalHashes)) assert.equal(hash(fs.readFileSync(path.join(content, name))), value);
  const reopened = await application.evaluate(() => globalThis.fixture.shutdown()); shutdown = true; assert.deepEqual(reopened, final.plan);
  await application.close(); nativeExit = await exited; assert.deepEqual(nativeExit, { code: 0, signal: null });
  report = { attemptId, startedAt, scope: "actual compiled renderer, sandbox preload, trusted IPC, native-dialog transport fixture and real SQLite saves/reopen; no production main", checks, screenshots, buildHashes: before,
    stats: { choices: final.choices, saves: final.saves, revision: final.plan.revision, jobs: final.jobs, network: final.network, subprocesses: final.subprocesses, generationAttempts: final.generationAttempts, runtime: final.runtime },
    originalFilesUnchanged: true, externalWorkbenchEditSimulated: true, workbenchUntouchedByPlan: true, sqliteReopened: true, exitCode: child.exitCode, temporary, nativeChoiceIsFixture: true, liveModelVerified: false, livePlatformVerified: false };
} catch (error) {
  failure = error;
} finally {
  if (application && !closed) {
    if (!shutdown) await application.evaluate(async () => { await globalThis.fixture?.shutdown(); }).catch(error => { failure ??= error; });
    await application.close().catch(error => { failure ??= error; });
  }
  // Retain this small synthetic profile and logs for diagnosis, never touch an
  // installed profile or hide a failed attempt by deleting its evidence.
}
if (exited) { nativeExit = await exited; if (nativeExit.code !== 0 || nativeExit.signal) failure ??= Error(`Native fixture exit: ${JSON.stringify(nativeExit)}`); }
if (!failure) try { assertFileHashes(repo, before); } catch (error) { failure = error; }
if (failure) { archive.attempt({ status: "failed", error: String(failure.stack ?? failure), output, nativeExit }); throw failure; }
report.verifiedAt = new Date().toISOString(); report.nativeExit = nativeExit;
const reportSha256 = archive.report(report); archive.attempt({ status: "passed", reportSha256, nativeExit });
process.stdout.write(`${JSON.stringify({ ...report, reportPath }, null, 2)}\n`);
