import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { createHash, randomUUID } from "node:crypto";
import { _electron as electron } from "playwright-core";
import sharp from "sharp";

// Real production renderer / preload / trusted IPC / permission checks / media
// protocol. Synthetic files in a disposable profile; every remote request denied.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), require = createRequire(import.meta.url);
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-director-workbench-"));
const content = path.join(temporary, "素材"), output = path.join(repo, "test-results", `ai-director-stability-${randomUUID()}`); fs.mkdirSync(content); fs.mkdirSync(output, { recursive: true });
let app;
try {
  const media = require("../tests/fixtures/ai-media.json"); fs.writeFileSync(path.join(content, "竖屏参考.mp4"), Buffer.from(media.portrait4, "base64"));
  const wav = Buffer.alloc(44 + 48000 * 2); wav.write("RIFF"); wav.writeUInt32LE(wav.length - 8, 4); wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(48000, 24); wav.writeUInt32LE(96000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(wav.length - 44, 40);
  for (let i = 0; i < 48000; i++) wav.writeInt16LE(Math.round(Math.sin(i * 2 * Math.PI * 220 / 48000) * 2000), 44 + i * 2); fs.writeFileSync(path.join(content, "歌曲.wav"), wav);
  fs.writeFileSync(path.join(content, "分镜说明.txt"), "隔离素材，不是真实项目。\n镜头一：中景起幅，缓慢推近。\n镜头二：保留视线方向和自然表情。\n本机查看不触发模型或心影生成。");
  await sharp(Buffer.from('<svg width="900" height="900" xmlns="http://www.w3.org/2000/svg"><rect width="900" height="900" fill="#dbe8e2"/><circle cx="680" cy="240" r="125" fill="#f0ede0"/><path d="M0 580Q200 230 480 650T950 420V900H0Z" fill="#8daa9b"/><path d="M0 750Q250 430 600 690T950 580V900H0Z" fill="#375c52"/><text x="64" y="128" fill="#244b43" font-family="sans-serif" font-size="30" letter-spacing="8">DIRECTOR / STUDY 01</text><text x="64" y="820" fill="#e0e9e3" font-family="sans-serif" font-size="18" letter-spacing="4">SYNTHETIC PREVIEW</text></svg>')).png().toFile(path.join(content, "封面.png"));
  const hashes = () => Object.fromEntries(fs.readdirSync(content).map(name => [name, createHash("sha256").update(fs.readFileSync(path.join(content, name))).digest("hex")])); const before = hashes();
  app = await electron.launch({ args: [path.join(repo, "scripts/fixtures/ai-director-workbench.cjs")], cwd: repo, env: { ...process.env, XINYING_TEST_REPO: repo, XINYING_TEST_DIR: temporary, XINYING_DISABLE_AUTO_UPDATE: "1" } });
  app.process().stderr?.on('data', bytes => process.stderr.write(bytes));
  app.process().stdout?.on('data', bytes => process.stdout.write(bytes));
  const page = await app.firstWindow(); page.setDefaultTimeout(15000); const errors = []; page.on("pageerror", error => errors.push(error.message));
  await app.evaluate(async () => { while (!globalThis.fixture) await new Promise(resolve => setTimeout(resolve, 20)); });
  await page.getByRole("button", { name: "AI 导演", exact: true }).click();
  const chat = page.getByRole("region", { name: "导演对话", exact: true }), dock = page.getByRole("complementary", { name: "导演工具与预览", exact: true });
  const prompt = page.getByRole("textbox", { name: "给 AI 导演的消息", exact: true });
  await page.getByRole("tab", { name: "生成方案", exact: true }).waitFor();
  await prompt.fill("这段聊天草稿在标签切换后必须保留。");
  await page.screenshot({ path: path.join(output, "light-plan.png"), animations: "disabled" });
  const bounds = await page.evaluate(() => { const box = selector => { const r = document.querySelector(selector).getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom }; }; return { history: box('.ai-conversations'), chat: box('.ai-chat'), dock: box('.ai-director-dock'), composer: box('.ai-composer') }; });
  assert.ok(bounds.history.right <= bounds.chat.x && bounds.chat.right <= bounds.dock.x && bounds.chat.width > 400, JSON.stringify(bounds));
  const historyResize = page.getByRole("separator", { name: "调整会话列表宽度", exact: true });
  const dockResize = page.getByRole("separator", { name: "调整右侧窗口宽度", exact: true });
  await historyResize.focus(); await page.keyboard.press("ArrowRight");
  assert.equal(await historyResize.getAttribute("aria-valuenow"), "224");
  await dockResize.focus(); await page.keyboard.press("ArrowLeft");
  assert.equal(await dockResize.getAttribute("aria-valuenow"), "40");
  const savedWidths = await page.evaluate(() => JSON.parse(localStorage.getItem("xinying:director-column-widths:v1")));
  assert.deepEqual(savedWidths, { history: 224, dock: 40 });
  const handleBox = await historyResize.boundingBox();
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + 100); await page.mouse.down();
  await page.mouse.move(handleBox.x + 80, handleBox.y + 100); await page.mouse.up();
  assert.ok(Number(await historyResize.getAttribute("aria-valuenow")) > 224);
  await historyResize.focus(); await page.keyboard.press("Home");
  await dockResize.focus(); await page.keyboard.press("Home");
  await page.getByRole("button", { name: "预览附件 封面.png", exact: true }).click(); await dock.getByAltText("封面.png", { exact: true }).waitFor();
  assert.equal(await chat.locator('.ai-attachment-preview').count(), 0); await page.screenshot({ path: path.join(output, "light-image.png"), animations: "disabled" });
  await page.getByRole("button", { name: "预览附件 竖屏参考.mp4", exact: true }).click(); const video = dock.locator("video");
  await video.waitFor(); await page.waitForFunction(() => { const v = document.querySelector('.ai-director-dock video'); return v && v.readyState >= 1 && v.videoHeight > v.videoWidth; });
  const videoUrl = await video.getAttribute("src"); await video.evaluate(async node => { node.muted = true; await node.play(); }); await page.waitForFunction(() => document.querySelector('.ai-director-dock video')?.currentTime > .15);
  await page.getByRole("button", { name: "预览附件 歌曲.wav", exact: true }).click(); const audio = dock.locator("audio"); await audio.waitFor();
  await page.waitForFunction(() => document.querySelector('.ai-director-dock audio')?.readyState >= 1); await audio.evaluate(async node => { node.muted = true; await node.play(); }); await page.waitForFunction(() => document.querySelector('.ai-director-dock audio')?.currentTime > .1);
  const audioUrl = await audio.getAttribute("src"); await page.getByRole("tab", { name: "备忘", exact: true }).click();
  await dock.getByLabel("创作决策", { exact: true }).fill("保留自然演唱的表情。"); await page.getByRole("tab", { name: "本地文件", exact: true }).click();
  const localWorkspace = await page.evaluate(async () => (await window.xinying.ai.conversation(localStorage.getItem("xinying:ai-conversation"))).conversation.workspace);
  const advanced = dock.locator('.ai-file-advanced');
  assert.equal(await advanced.evaluate(node => node.open), false);
  assert.equal(await dock.getByLabel("工作区文件夹路径", { exact: true }).isVisible(), false);
  assert.equal(await dock.getByRole("button", { name: "选择文件夹", exact: true }).isVisible(), true);
  assert.equal(await dock.getByLabel("搜索工作区文件", { exact: true }).isVisible(), true);
  await page.screenshot({ path: path.join(output, "light-local-files.png"), animations: "disabled" });
  await advanced.locator('summary').click(); assert.equal(await dock.getByLabel("文件权限", { exact: true }).isVisible(), true);
  await advanced.locator('summary').click(); assert.equal(await advanced.evaluate(node => node.open), false);
  assert.deepEqual(await page.evaluate(async () => (await window.xinying.ai.conversation(localStorage.getItem("xinying:ai-conversation"))).conversation.workspace), localWorkspace);
  await dock.locator('.ai-file-list button').filter({ hasText: '分镜说明.txt' }).click(); await dock.getByText("隔离素材，不是真实项目。", { exact: false }).waitFor();
  await page.getByRole("tab", { name: "备忘", exact: true }).click(); assert.equal(await dock.getByLabel("创作决策", { exact: true }).inputValue(), "保留自然演唱的表情。");
  await page.getByRole("tab", { name: "生成方案", exact: true }).click(); const planPrompt = dock.getByRole("textbox", { name: "生成方案提示词", exact: true }); await planPrompt.fill("未保存的方案编辑，不应因切标签丢失。");
  await page.getByRole("tab", { name: "本地文件", exact: true }).click(); await page.getByRole("tab", { name: "生成方案", exact: true }).click(); assert.equal(await planPrompt.inputValue(), "未保存的方案编辑，不应因切标签丢失。"); assert.equal(await prompt.inputValue(), "这段聊天草稿在标签切换后必须保留。");
  assert.deepEqual(await app.evaluate(async (_electron, urls) => Promise.all(urls.map(async url => (await globalThis.fixture.ai.mediaPreviews.response(new Request(url))).status)), [videoUrl, audioUrl]), [404, 404]);
  await page.getByRole("tab", { name: "本地文件", exact: true }).focus(); await page.keyboard.press("ArrowLeft"); assert.equal(await page.getByRole("tab", { name: "生成方案", exact: true }).getAttribute("aria-selected"), "true");
  await page.getByRole("button", { name: "收起右侧工作区", exact: true }).click(); await dock.waitFor({ state: "hidden" }); assert.equal(await prompt.inputValue(), "这段聊天草稿在标签切换后必须保留。");
  await page.getByRole("button", { name: "切换生成方案", exact: true }).click();
  await page.getByRole("button", { name: "更多", exact: true }).click(); await page.getByRole("button", { name: "夜间模式", exact: true }).click();
  await page.getByRole("button", { name: "更多", exact: true }).click();
  await page.screenshot({ path: path.join(output, "dark-plan.png"), animations: "disabled" });
  await page.getByRole("tab", { name: "本地文件", exact: true }).click();
  await dock.getByRole("button", { name: "关闭文件预览", exact: true }).click();
  await page.screenshot({ path: path.join(output, "dark-local-files.png"), animations: "disabled" });
  await page.getByRole("tab", { name: "生成方案", exact: true }).click();
  // Persist the widest choices, then shrink the window: CSS must constrain the
  // effective track rather than pushing the composer/preview offscreen.
  await historyResize.focus(); for (let i = 0; i < 8; i++) await page.keyboard.press("ArrowRight");
  await dockResize.focus(); for (let i = 0; i < 11; i++) await page.keyboard.press("ArrowLeft");
  for (const [width, height] of [[1440, 900], [1280, 720], [1200, 720], [1024, 720], [1280, 600], [760, 700]]) {
    await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(...size), [width, height]);
    const layout = await page.evaluate(() => { const d = document.querySelector('.ai-director-dock').getBoundingClientRect(), c = document.querySelector('.ai-composer').getBoundingClientRect(); return { fits: d.right <= innerWidth && d.bottom <= innerHeight && c.bottom <= innerHeight, bodyWidth: document.body.scrollWidth, width: innerWidth }; }); assert.ok(layout.fits && layout.bodyWidth <= layout.width, JSON.stringify({ width, height, layout }));
  }
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900));
  await historyResize.focus(); await page.keyboard.press("Home"); await dockResize.focus(); await page.keyboard.press("Home");
  await page.getByRole("button", { name: "收起右侧工作区", exact: true }).click();
  await page.getByRole("button", { name: "城市街景 · 分镜讨论", exact: true }).click(); await page.waitForFunction(() => document.querySelector('.ai-conversation-title-trigger')?.textContent === '城市街景 · 分镜讨论'); assert.equal(await page.getByRole('tab', { name: '封面.png', exact: true }).count(), 0);
  assert.deepEqual(hashes(), before); assert.deepEqual(errors, []);
  const stats = await app.evaluate(() => ({ blocked: globalThis.fixture.blocked, jobs: globalThis.fixture.core.listJobs().length })); assert.equal(stats.jobs, 0); assert.deepEqual(stats.blocked, []);
  await app.evaluate(() => globalThis.fixture.shutdown());
  const verification = { passed: true, productionUiAndIpc: true, realLocalVideoAndAudioPlayback: true, localFileAdvancedSettingsCollapsedByDefault: true, advancedDisclosurePreservesPermissions: true, resizerKeyboardPointerAndPersistence: true, constrainedWidthsAfterWindowResize: true, syntheticOnly: true, output, screenshots: ['light-plan.png', 'light-image.png', 'dark-plan.png', 'light-local-files.png', 'dark-local-files.png'], bounds, stats, errors, liveModelTested: false, liveGenerationTested: false };
  fs.writeFileSync(path.join(output, 'verification.json'), JSON.stringify(verification, null, 2)); console.log(JSON.stringify(verification, null, 2));
} finally {
  if (app) await app.close().catch(() => undefined);
  assert.equal(path.dirname(temporary), fs.realpathSync(os.tmpdir())); assert.ok(path.basename(temporary).startsWith('xinying-director-workbench-'));
  await fs.promises.rm(temporary, { recursive: true, force: true, maxRetries: 12, retryDelay: 100 });
}
