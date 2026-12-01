import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";

// Compiled renderer/preload/trusted IPC/service in a fresh profile. No installed
// state, production main, model request, platform request or paid generation.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-creative-context-ui-")), entry = path.join(temporary, "fixture.cjs");
const screenshots = [], geometry = [], errors = [], renameScreenshots = [], renameGeometry = []; let app;
try {
  fs.writeFileSync(entry, `
const {app,BrowserWindow,dialog,ipcMain,session}=require('electron'),path=require('node:path'),fs=require('node:fs');
const root=${JSON.stringify(root)},temporary=${JSON.stringify(temporary)};
const Module=require('node:module'),load=Module._load;
Module._load=function(request,parent,isMain){if(Module._resolveFilename(request,parent,isMain)===path.join(root,'dist-electron/main/main.js'))throw Error('NO PRODUCTION MAIN');return load.call(this,request,parent,isMain);};
const {createAppPaths}=require(path.join(root,'dist-electron/core/paths.js'));
const {XinyingDatabase}=require(path.join(root,'dist-electron/core/database.js'));
const {XinyingService}=require(path.join(root,'dist-electron/core/service.js'));
const {AiStore}=require(path.join(root,'dist-electron/main/ai/store.js'));
const {AiRuntime}=require(path.join(root,'dist-electron/main/ai/runtime.js'));
const {AiDirectorService}=require(path.join(root,'dist-electron/main/ai/service.js'));
const {registerAiIpc}=require(path.join(root,'dist-electron/main/ai/ipc.js'));
const {registerIpcHandlers}=require(path.join(root,'dist-electron/main/ipc-handlers.js'));
const {IPC}=require(path.join(root,'dist-electron/shared/ipc.js'));
fs.mkdirSync(path.join(temporary,'profile'));app.setPath('userData',path.join(temporary,'profile'));app.setPath('sessionData',path.join(temporary,'profile'));
app.disableHardwareAcceleration();app.commandLine.appendSwitch('disable-renderer-backgrounding');
globalThis.fetch=async()=>{throw Error('NO EXTERNAL REQUEST');};dialog.showMessageBox=async()=>{throw Error('NO NATIVE APPROVAL EXPECTED');};
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest((details,callback)=>callback({cancel:/^https?:/.test(details.url)}));
 const paths=createAppPaths(path.join(temporary,'data')),db=new XinyingDatabase(paths.databasePath),core=new XinyingService(db,paths);
 const store=new AiStore(db,{available:()=>false,encrypt:value=>value,decrypt:value=>value});
 const runtime=new AiRuntime(path.join(temporary,'private-ai'));runtime.launch=()=>{throw Error('NO ENGINE EXPECTED FOR LOCAL EDITS');};
 const ai=new AiDirectorService(store,runtime,undefined,core,null);
 const first=store.create().conversation.id,second=store.create().conversation.id;
 store.update(second,{title:'另一个隔离对话'});store.update(first,{title:'宣传片：人物与镜头连续创作',draft:'原有导演提示词草稿，不得丢失。'});
 const content={decisions:'克制纪实，保留自然色。保持已经确认的产品方向，不添加额外标志。',characters:'角色始终穿深蓝外套，右手持产品。',shots:'承接上一镜：人物由左向右出画；下一镜从相同方向继续。',materials:'@图片1：角色定妆\\n@图片2：产品外观\\n@图片3：环境光线\\n以上只是创作编号，实际顺序仍以生成方案为准。'};
 ai.creativeContext.change(first,{action:'confirm',expectedRevision:0,enabled:true,content});
 ai.creativeContext.propose(first,{expectedRevision:1,content:{...content,characters:'AI待确认：角色改穿红衣，尚未获用户确认。'}});
 ai.creativeContext.change(second,{action:'confirm',expectedRevision:0,enabled:true,content:{...content,characters:'OTHER_CONVERSATION_PRIVATE_MARKER'}});
 const window=new BrowserWindow({width:1440,height:1000,show:false,webPreferences:{preload:path.join(root,'dist-electron/main/preload.js'),contextIsolation:true,nodeIntegration:false,sandbox:true,backgroundThrottling:false}});
 const idle={phase:'idle',label:'',detail:'',pendingCount:0,current:null,total:null,startedAt:null},stamp=new Date().toISOString();
 registerIpcHandlers(window,core,{getAutomationState:()=>idle,withAutomationViewport:action=>action()},{sessionState:async()=>({status:'logged-in',accountLabel:'fixture',checkedAt:stamp})},{},{kick:()=>{throw Error('NO GENERATION');}},{});
 const dispose=registerAiIpc(window,ai);ipcMain.handle(IPC.updateState,()=>({status:'unsupported',currentVersion:'fixture',message:'isolated'}));
 globalThis.fixture={first,second,stats:()=>({state:ai.creativeContext.get(first),title:store.getConversation(first).title,draft:store.getConversation(first).draft,grant:store.getConversation(first).workspace,jobs:core.listJobs().length,running:ai.status().running}),
 propose:()=>{const state=ai.creativeContext.get(first);return ai.creativeContext.propose(first,{expectedRevision:state.revision,content:{...content,shots:'后台新建议，不可覆盖未保存的镜头修改。'}});},
 shutdown:async()=>{dispose();await ai.shutdown();db.close();}};
 await window.loadFile(path.join(root,'dist/index.html'));
});app.on('window-all-closed',()=>app.quit());
`);
  const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
  for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
  app = await electron.launch({ args: [entry], cwd: temporary, env }); const page = await app.firstWindow(); page.setDefaultTimeout(15_000);
  page.on("pageerror", error => errors.push(error.message));
  await page.addStyleTag({ content: "*,*::before,*::after{transition-duration:0s!important;animation-duration:0s!important;scroll-behavior:auto!important}" });
  await page.getByRole("button", { name: "更多", exact: true }).click(); await page.getByRole("button", { name: "AI 导演", exact: true }).click();
  await page.getByRole("button", { name: "宣传片：人物与镜头连续创作", exact: true }).first().click();
  const toggle = page.getByRole("button", { name: "切换创作备忘", exact: true });
  assert.equal(await page.locator("#ai-creative-sidebar").count(), 0); assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  await toggle.click(); const panel = page.getByRole("region", { name: "创作备忘", exact: true });
  const field = label => panel.locator(".ai-creative-fields label").filter({ hasText: label }).locator("textarea");
  await field("角色设定").waitFor(); assert.ok((await field("角色设定").inputValue()).includes("深蓝")); assert.equal(await panel.locator(".ai-creative-proposal").getAttribute("open"), null);
  const save = panel.getByRole("button", { name: "保存为已确认备忘", exact: true });
  await field("镜头连续性").fill("本机未保存：人物继续左向右，末帧姿态不得改变。");
  await panel.getByRole("button", { name: "收起", exact: true }).click(); await toggle.click();
  assert.equal(await field("镜头连续性").inputValue(), "本机未保存：人物继续左向右，末帧姿态不得改变。");
  await app.evaluate(() => globalThis.fixture.propose()); await panel.getByText("备忘已有新版本，本机修改已保留。请核对后再保存。", { exact: true }).waitFor();
  assert.equal(await save.isDisabled(), true); assert.equal(await field("镜头连续性").inputValue(), "本机未保存：人物继续左向右，末帧姿态不得改变。");
  const conflictScreenshot = path.join(root, "test-results/ai-creative-context-conflict.png"); await page.screenshot({ path: conflictScreenshot, animations: "disabled" }); screenshots.push(conflictScreenshot);
  await panel.getByRole("button", { name: "已核对，保留我的修改", exact: true }).click(); await save.click();
  await panel.getByText("已保存；后续对话按此备忘继续。未上传文件或提交生成。", { exact: true }).waitFor();
  const saved = await app.evaluate(() => globalThis.fixture.stats()); assert.equal(saved.state.proposal, null); assert.equal(saved.state.confirmed.content.shots, "本机未保存：人物继续左向右，末帧姿态不得改变。");
  assert.ok(saved.state.confirmed.content.characters.includes("深蓝")); assert.equal(saved.jobs, 0); assert.equal(saved.grant, null); assert.equal(saved.running, false);
  for (const [width, height] of [[1440, 1000], [1120, 760]]) for (const theme of ["light", "dark"]) {
    await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size), [width, height]);
    await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    await panel.locator("h2").scrollIntoViewIfNeeded();
    const top = path.join(root, `test-results/ai-creative-context-${width}-${theme}-top.png`); await page.screenshot({ path: top, animations: "disabled" }); screenshots.push(top);
    await save.scrollIntoViewIfNeeded();
    const metrics = await page.evaluate(() => {
      const sidebar = document.querySelector("#ai-creative-sidebar"), chat = document.querySelector(".ai-chat"), composer = document.querySelector(".ai-composer"), workspace = document.querySelector(".ai-workspace"), heading = document.querySelector(".ai-chat-heading");
      const box = node => { const r = node.getBoundingClientRect(); return { x: r.x, y: r.y, right: r.right, bottom: r.bottom }; };
      return { sidebar: box(sidebar), chat: box(chat), composer: box(composer), workspace: box(workspace), headingWidth: heading.clientWidth, headingScroll: heading.scrollWidth, width: sidebar.clientWidth, scrollWidth: sidebar.scrollWidth, viewportWidth: innerWidth };
    });
    assert.ok(metrics.scrollWidth <= metrics.width + 2); assert.ok(metrics.sidebar.x >= metrics.chat.right - 2); assert.ok(metrics.sidebar.right <= width + 2); assert.ok(metrics.composer.bottom <= metrics.workspace.bottom + 2);
    assert.ok(metrics.headingScroll <= metrics.headingWidth + 2, `header overflow at ${width}`); geometry.push({ viewport: { width, height }, theme, ...metrics });
    const bottom = path.join(root, `test-results/ai-creative-context-${width}-${theme}-bottom.png`); await page.screenshot({ path: bottom, animations: "disabled" }); screenshots.push(bottom);
  }
  await field("镜头连续性").fill(Array.from({ length: 90 }, (_, index) => `镜头${index + 1}：保持人物方向和最后画面，完整显示这一行。`).join("\n").slice(0, 2000));
  const longDraftMetrics = await field("镜头连续性").evaluate(node => ({ height: node.clientHeight, scrollHeight: node.scrollHeight, length: node.value.length, autoSizing: CSS.supports("field-sizing", "content") }));
  assert.equal(longDraftMetrics.autoSizing, true); assert.ok(longDraftMetrics.length > 1500); assert.ok(longDraftMetrics.scrollHeight <= longDraftMetrics.height + 2);
  await panel.getByRole("button", { name: "载入已确认版", exact: true }).click();
  assert.equal(await field("镜头连续性").inputValue(), saved.state.confirmed.content.shots);
  // Electron does not provide browser prompt(). Use the real renderer and
  // trusted title IPC, preserve the draft, and test long titles with a sidebar.
  const renameTrigger = page.getByTitle("重命名导演对话", { exact: true });
  const renamedTitle = "宣传片角色与镜头连续性：用户确认后的本机创作名称".repeat(6).slice(0, 120);
  await renameTrigger.click(); const rename = page.getByRole("form", { name: "重命名导演对话", exact: true });
  await rename.getByLabel("对话名称", { exact: true }).fill(renamedTitle);
  await rename.getByLabel("对话名称", { exact: true }).press("Enter"); await rename.waitFor({ state: "detached" });
  assert.equal((await app.evaluate(() => globalThis.fixture.stats())).title, renamedTitle);
  assert.equal(await renameTrigger.textContent(), renamedTitle);
  for (const [width, height] of [[1440, 1000], [1120, 760]]) for (const theme of ["light", "dark"]) {
    await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size), [width, height]);
    await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    await renameTrigger.click(); await rename.getByLabel("对话名称", { exact: true }).waitFor();
    assert.equal(await rename.getByLabel("对话名称", { exact: true }).inputValue(), renamedTitle);
    const metrics = await page.evaluate(() => {
      const editor = document.querySelector("#ai-conversation-rename"), header = document.querySelector(".ai-chat-heading"), chat = document.querySelector(".ai-chat"), workspace = document.querySelector(".ai-workspace"), composer = document.querySelector(".ai-composer");
      return { editorWidth: editor.clientWidth, editorScroll: editor.scrollWidth, headerWidth: header.clientWidth, headerScroll: header.scrollWidth,
        chatRight: chat.getBoundingClientRect().right, editorRight: editor.getBoundingClientRect().right, composerBottom: composer.getBoundingClientRect().bottom, workspaceBottom: workspace.getBoundingClientRect().bottom };
    });
    assert.ok(metrics.editorScroll <= metrics.editorWidth + 2, `title editor overflow at ${width}`);
    assert.ok(metrics.headerScroll <= metrics.headerWidth + 2, `long title header overflow at ${width}`);
    assert.ok(metrics.editorRight <= metrics.chatRight + 2); assert.ok(metrics.composerBottom <= metrics.workspaceBottom + 2);
    renameGeometry.push({ viewport: { width, height }, theme, ...metrics });
    const screenshot = path.join(root, `test-results/ai-conversation-rename-${width}-${theme}.png`); await page.screenshot({ path: screenshot, animations: "disabled" }); renameScreenshots.push(screenshot);
    await rename.getByLabel("对话名称", { exact: true }).press("Escape"); await rename.waitFor({ state: "detached" });
    assert.equal(await renameTrigger.evaluate(node => document.activeElement === node), true);
  }
  await renameTrigger.click(); await rename.getByLabel("对话名称", { exact: true }).fill("取消的名称不得保存");
  await rename.getByRole("button", { name: "取消", exact: true }).click(); await rename.waitFor({ state: "detached" });
  assert.equal((await app.evaluate(() => globalThis.fixture.stats())).title, renamedTitle);
  // The controlled checkbox commits after trusted IPC responds, not at the
  // pointer event. Wait for that receipt instead of Playwright's sync uncheck.
  await panel.getByLabel("随本对话使用", { exact: true }).click();
  await panel.getByText("已停用；不再附加或通过备忘工具读取正文。", { exact: true }).waitFor();
  await page.reload(); await page.getByRole("button", { name: "更多", exact: true }).click(); await page.getByRole("button", { name: "AI 导演", exact: true }).click();
  await page.getByRole("button", { name: "切换创作备忘", exact: true }).click(); assert.equal(await panel.getByLabel("随本对话使用", { exact: true }).isChecked(), false);
  assert.equal(await field("镜头连续性").inputValue(), saved.state.confirmed.content.shots);
  assert.equal(await page.getByTitle("重命名导演对话", { exact: true }).textContent(), renamedTitle);
  assert.equal(await page.locator("#ai-director-prompt").inputValue(), "原有导演提示词草稿，不得丢失。");
  const stopped = await app.evaluate(() => globalThis.fixture.stats()); assert.equal(stopped.jobs, 0); assert.equal(stopped.running, false); assert.equal(stopped.draft, saved.draft); assert.equal(stopped.title, renamedTitle); assert.deepEqual(errors, []);
  const files = ["dist/index.html", "dist-electron/main/preload.js", "dist-electron/main/ai/ipc.js", "dist-electron/main/ai/service.js", "dist-electron/main/ai/creative-context.js", ...fs.readdirSync(path.join(root, "dist/assets")).filter(name => /\.(js|css)$/.test(name)).map(name => `dist/assets/${name}`)];
  const buildHashes = Object.fromEntries(files.map(name => [name, createHash("sha256").update(fs.readFileSync(path.join(root, name))).digest("hex")]));
  const report = { generatedAt: new Date().toISOString(), scope: "actual compiled renderer/preload/trusted IPC/service; private synthetic profile, real HTTP(S) and production main blocked, no model or platform calls", saved, stopped, geometry, longDraftMetrics, rename: { title: renamedTitle, persistedAfterReload: true, geometry: renameGeometry, screenshots: renameScreenshots }, errors, screenshots, buildHashes };
  fs.writeFileSync(path.join(root, "test-results/ai-creative-context-ui.json"), JSON.stringify(report, null, 2)); process.stdout.write(`${JSON.stringify({ saved: saved.state.revision, disabled: !stopped.state.enabled, jobs: stopped.jobs, screenshots, geometry, buildHashes }, null, 2)}\n`);
} finally {
  if (app) { await app.evaluate(async () => { await globalThis.fixture?.shutdown(); }).catch(() => undefined); await app.close(); }
  assert.equal(path.dirname(temporary), os.tmpdir()); assert.ok(path.basename(temporary).startsWith("xinying-creative-context-ui-"));
  await fs.promises.rm(temporary, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
}
