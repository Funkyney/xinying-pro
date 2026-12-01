import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { _electron as electron } from "playwright-core";

// Production renderer/preload/IPC/core + actual media workers and FFmpeg.
// Isolated main/profile only. All HTTP(S) blocked. No model/API/platform task.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const mediaFixtures = require("../tests/fixtures/ai-media.json");
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-video-ui-"));
const content = path.join(temporary, "content"); fs.mkdirSync(content);
const entry = path.join(temporary, "fixture.cjs");
let app;
try {
  for (const [name, fixture] of [["竖屏参考.mp4", "portrait4"], ["横屏参考.mp4", "landscape4"]]) {
    fs.writeFileSync(path.join(content, name), Buffer.from(mediaFixtures[fixture], "base64"));
  }
  fs.writeFileSync(entry, `
const {app,BrowserWindow,dialog,ipcMain,session}=require('electron');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=${JSON.stringify(root)},temporary=${JSON.stringify(temporary)},content=${JSON.stringify(content)};
const {createAppPaths}=require(path.join(root,'dist-electron/core/paths.js'));
const {XinyingDatabase}=require(path.join(root,'dist-electron/core/database.js'));
const {XinyingService}=require(path.join(root,'dist-electron/core/service.js'));
const {AiStore}=require(path.join(root,'dist-electron/main/ai/store.js'));
const {AiRuntime}=require(path.join(root,'dist-electron/main/ai/runtime.js'));
const {AiDirectorService}=require(path.join(root,'dist-electron/main/ai/service.js'));
const {registerAiIpc}=require(path.join(root,'dist-electron/main/ai/ipc.js'));
const {registerIpcHandlers}=require(path.join(root,'dist-electron/main/ipc-handlers.js'));
const {IPC}=require(path.join(root,'dist-electron/shared/ipc.js'));
app.setPath('userData',path.join(temporary,'profile'));
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest((details,callback)=>callback({cancel:/^https?:/.test(details.url)}));
 const paths=createAppPaths(path.join(temporary,'data')),db=new XinyingDatabase(paths.databasePath),core=new XinyingService(db,paths);
 const store=new AiStore(db,{available:()=>false,encrypt:value=>value,decrypt:value=>value});
 const ai=new AiDirectorService(store,new AiRuntime(path.join(temporary,'private-ai')),undefined,core);
 const id=store.create().conversation.id;store.update(id,{title:'视频参考 · 多帧分析验收'});
 ai.workspace.grant(id,{root:content,mode:'read-only',cloudAnalysis:false,platformUpload:false});
 dialog.showMessageBox=async()=>{throw Error('NO GENERATION OR SCRIPT CONFIRMATION');};
 const window=new BrowserWindow({width:1440,height:1000,show:false,webPreferences:{preload:path.join(root,'dist-electron/main/preload.js'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
 const stamp=new Date().toISOString(),idle={phase:'idle',label:'',detail:'',pendingCount:0,current:null,total:null,startedAt:null};
 registerIpcHandlers(window,core,{getAutomationState:()=>idle,withAutomationViewport:action=>action()},{sessionState:async()=>({status:'logged-in',accountLabel:'fixture',checkedAt:stamp})},{},{kick:()=>{throw Error('NO PLATFORM GENERATION');}},{});
 const release=registerAiIpc(window,ai);ipcMain.handle(IPC.updateState,()=>({status:'unsupported',currentVersion:'fixture',message:'isolated'}));
 const hashes=()=>fs.readdirSync(content).filter(file=>file.endsWith('.mp4')).map(file=>[file,crypto.createHash('sha256').update(fs.readFileSync(path.join(content,file))).digest('hex')]);
 let storyboards=0;const storyboard=ai.workspace.videoStoryboard.bind(ai.workspace);ai.workspace.videoStoryboard=(...args)=>{storyboards++;return storyboard(...args);};
 globalThis.fixture={ai,id,hashes,stats:()=>({storyboards,jobs:core.listJobs().length,grant:store.getConversation(id).workspace}),shutdown:async()=>{release();await ai.shutdown();db.close();}};
 await window.loadFile(path.join(root,'dist/index.html'));
});
app.on('window-all-closed',()=>app.quit());
`);
  app = await electron.launch({ args: [entry], cwd: root, env: { ...process.env, XINYING_DISABLE_AUTO_UPDATE: "1" } });
  const page = await app.firstWindow(); page.setDefaultTimeout(15_000);
  const errors = []; page.on("pageerror", error => errors.push(error.message));
  await page.getByRole("button", { name: "更多", exact: true }).click();
  await page.getByRole("button", { name: "AI 导演", exact: true }).click();
  await page.getByRole("button", { name: "切换本地文件工作区", exact: true }).click();
  const sourceHashes = await app.evaluate(() => globalThis.fixture.hashes());
  await page.locator(".ai-file-list button").filter({ hasText: "竖屏参考.mp4" }).click();
  const preview = page.getByRole("region", { name: "本地文件预览", exact: true }); await preview.waitFor();
  assert.equal(await preview.locator(".ai-video-storyboard-controls").getAttribute("open"), null);
  await preview.getByText("多帧时间线预览", { exact: true }).click();
  await preview.getByLabel("多帧开始秒数", { exact: true }).fill("1");
  await preview.getByLabel("多帧结束秒数", { exact: true }).fill("3");
  const before = await page.evaluate(() => ({ composer: document.querySelector(".ai-composer").getBoundingClientRect().top, transcript: document.querySelector(".ai-transcript").scrollTop }));
  await preview.getByRole("button", { name: "提取多帧预览", exact: true }).click();
  await preview.locator(".ai-video-storyboard-grid img").nth(3).waitFor();
  assert.ok((await preview.innerText()).includes("1.00–3.00 秒 · 4 张"));
  assert.deepEqual(await preview.locator(".ai-video-storyboard-grid span").allTextContents(), ["1.25 秒", "1.75 秒", "2.25 秒", "2.75 秒"]);
  await preview.getByRole("button", { name: "查看抽样画面 1.25 秒", exact: true }).click();
  const enlarged = preview.getByAltText("指定时间的视频抽帧", { exact: true }); await enlarged.waitFor();
  const dimensions = await enlarged.evaluate(async image => { await image.decode(); return { width: image.naturalWidth, height: image.naturalHeight }; });
  assert.ok(Math.abs(dimensions.width / dimensions.height - 180 / 320) < 0.01);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const after = await page.evaluate(() => ({ composer: document.querySelector(".ai-composer").getBoundingClientRect().top, transcript: document.querySelector(".ai-transcript").scrollTop }));
  assert.ok(Math.abs(before.composer - after.composer) < 2, "video previews must not move the composer"); assert.equal(after.transcript, before.transcript, "video preview scrolling must stay in its sidebar");
  assert.equal((await app.evaluate(() => globalThis.fixture.stats())).storyboards, 1, "selecting a sampled frame must not decode again");
  const screenshots = [];
  for (const [width, height] of [[1440, 1000], [1120, 760]]) {
    await page.setViewportSize({ width, height });
    for (const theme of ["light", "dark"]) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; const sidebar = document.querySelector(".ai-file-sidebar"), controls = document.querySelector(".ai-video-storyboard-controls"); sidebar.scrollTop += controls.getBoundingClientRect().top - sidebar.getBoundingClientRect().top; }, theme);
      const geometry = await page.evaluate(() => {
        const box = selector => { const node = document.querySelector(selector), rect = node.getBoundingClientRect(); return { top: rect.top, bottom: rect.bottom, width: node.clientWidth, scrollWidth: node.scrollWidth }; };
        return { composer: box(".ai-composer"), tabbar: box(".global-tabbar"), sidebar: box(".ai-file-sidebar"), controls: box(".ai-video-storyboard-controls"), grid: box(".ai-video-storyboard-grid"), fields: box(".ai-video-storyboard-fields"), page: box(".page-content") };
      });
      assert.ok(geometry.composer.bottom <= geometry.tabbar.top + 1 && geometry.sidebar.bottom <= geometry.tabbar.top + 1, `clipped at ${width}/${theme}`);
      for (const name of ["grid", "fields", "sidebar", "page"]) assert.ok(geometry[name].scrollWidth <= geometry[name].width + 2, `${name} overflow at ${width}/${theme}`);
      assert.ok(Math.abs(geometry.controls.top - geometry.sidebar.top) < 2, `controls not revealed at ${width}/${theme}`);
      const output = path.join(root, "test-results", `ai-video-storyboard-${width}-${theme}.png`); await page.screenshot({ path: output, animations: "disabled" }); screenshots.push(output);
    }
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await preview.getByRole("button", { name: "关闭文件预览", exact: true }).click();
  await page.locator(".ai-file-list button").filter({ hasText: "横屏参考.mp4" }).click();
  assert.equal(await preview.locator(".ai-video-storyboard-grid").count(), 0, "switching source must not show old frames");
  await preview.getByText("多帧时间线预览", { exact: true }).click();
  await preview.getByLabel("多帧抽样张数", { exact: true }).selectOption("2");
  await preview.getByRole("button", { name: "提取多帧预览", exact: true }).click(); await preview.locator(".ai-video-storyboard-grid img").nth(1).waitFor();
  const landscape = await preview.locator(".ai-video-storyboard-grid img").first().evaluate(async image => { await image.decode(); return image.naturalWidth / image.naturalHeight; });
  assert.ok(Math.abs(landscape - 320 / 180) < 0.01);
  const stats = await app.evaluate(() => globalThis.fixture.stats()); assert.equal(stats.jobs, 0); assert.equal(stats.storyboards, 2); assert.equal(stats.grant.cloudAnalysis, false); assert.equal(stats.grant.platformUpload, false);
  assert.deepEqual(await app.evaluate(() => globalThis.fixture.hashes()), sourceHashes);
  assert.deepEqual(errors, []); await app.evaluate(() => globalThis.fixture.shutdown());
  console.log(JSON.stringify({ verified: ["production renderer/preload/trusted IPC/core", "real FFprobe/FFmpeg and bounded image workers", "selected range, timed frames and full source-switch reset", "portrait and landscape without cropping", "sample enlargement reuses existing pixels", "collapsed by default; no cloud/upload permission", "two desktop sizes/both themes without navigation/composer overflow", "original bytes unchanged; no generation"], before, screenshots, liveApiVerified: false, liveGenerationVerified: false }, null, 2));
} finally {
  if (app) await app.close().catch(() => undefined);
  assert.equal(path.dirname(temporary), os.tmpdir()); assert.ok(path.basename(temporary).startsWith("xinying-ai-video-ui-"));
  await fs.promises.rm(temporary, { recursive: true, force: true, maxRetries: 12, retryDelay: 100 });
}
