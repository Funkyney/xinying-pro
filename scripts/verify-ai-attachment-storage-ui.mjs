import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { _electron as electron } from "playwright-core";

// Actual compiled renderer/preload/trusted IPC/store. ONLY disposable fixtures:
// no production main/profile, real OS recycling, API or platform requests.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
assert.equal(process.argv.length, 2);
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-attachment-storage-ui-"));
const entry = path.join(temporary, "fixture.cjs"), output = path.join(root, "test-results/ai-attachment-storage-ui");
const buildFiles = ["dist/index.html", "dist-electron/main/preload.js", "dist-electron/main/ai/ipc.js", "dist-electron/main/ai/service.js", "dist-electron/main/ai/attachment-storage.js", "dist-electron/main/ai/attachment-archive.js"];
for (const name of fs.readdirSync(path.join(root, "dist/assets"))) if (/\.(?:js|css)$/.test(name)) buildFiles.push(`dist/assets/${name}`);
const buildHashes = () => Object.fromEntries(buildFiles.map(file => [file, createHash("sha256").update(fs.readFileSync(path.join(root, file))).digest("hex")]));
const beforeBuildHashes = buildHashes();
fs.mkdirSync(output, { recursive: true }); let app;
try {
  fs.writeFileSync(entry, `
const {app,BrowserWindow,dialog,ipcMain,session,shell}=require('electron');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=${JSON.stringify(root)},temporary=${JSON.stringify(temporary)};
const Module=require('node:module'),originalLoad=Module._load;
Module._load=function(request,parent,isMain){
 if(typeof request==='string'&&Module._resolveFilename(request,parent,isMain)===path.join(root,'dist-electron/main/main.js'))throw Error('NO PRODUCTION MAIN');
 return originalLoad.call(this,request,parent,isMain);
};
const {createAppPaths}=require(path.join(root,'dist-electron/core/paths.js'));
const {XinyingDatabase}=require(path.join(root,'dist-electron/core/database.js'));
const {XinyingService}=require(path.join(root,'dist-electron/core/service.js'));
const {AiStore}=require(path.join(root,'dist-electron/main/ai/store.js'));
const {AiRuntime}=require(path.join(root,'dist-electron/main/ai/runtime.js'));
const {AiDirectorService}=require(path.join(root,'dist-electron/main/ai/service.js'));
const {registerAiIpc}=require(path.join(root,'dist-electron/main/ai/ipc.js'));
const {registerIpcHandlers}=require(path.join(root,'dist-electron/main/ipc-handlers.js'));
const {IPC}=require(path.join(root,'dist-electron/shared/ipc.js'));
const profile=path.join(temporary,'profile');fs.mkdirSync(profile);app.setPath('userData',profile);app.setPath('sessionData',profile);
app.disableHardwareAcceleration();app.commandLine.appendSwitch('disable-renderer-backgrounding');
globalThis.fetch=async()=>{throw Error('NO CLOUD OR MODEL REQUEST');};
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest((details,callback)=>callback({cancel:/^https?:/.test(details.url)}));
 const paths=createAppPaths(path.join(temporary,'data')),db=new XinyingDatabase(paths.databasePath),core=new XinyingService(db,paths);
 const store=new AiStore(db,{available:()=>true,encrypt:x=>x,decrypt:x=>x});
 const ai=new AiDirectorService(store,new AiRuntime(path.join(temporary,'private-ai'),()=>path.join(temporary,'NO-ENGINE')),()=>{throw Error('NO MODEL');},core,null);
 const content=path.join(temporary,'content');fs.mkdirSync(content);const source=path.join(content,'导演脚本.txt');fs.writeFileSync(source,'镜头一：保持人物和参考顺序。这是自建隔离附件。');
 const id=store.create().conversation.id;store.update(id,{title:'海边宣传片 · 对话附件',draft:'未发送的创作草稿'});
 ai.workspace.grant(id,{root:content,mode:'read-only',cloudAnalysis:false,platformUpload:false});
 ai.attachments.add(id,[source]);const messages=[];
 for(let i=0;i<2;i++){
  const messageId=crypto.randomUUID(),stage=await ai.attachments.archive.stage(id,messageId,ai.attachments.forSend(id),new AbortController().signal,()=>{});
  const message={id:messageId,conversationId:id,role:'user',text:'保留这条消息的文字 '+i,attachments:stage.attachments,status:'completed',createdAt:new Date().toISOString()};
  stage.commit(()=>store.saveMessage(message));stage.discard();messages.push(message);
 }
 let mode='cancel',dialogs=0,recycles=0;const moved=path.join(temporary,'simulated-recycle');
 dialog.showMessageBox=async(_window,options)=>{if(options.title!=='回收此消息的附件副本'||options.defaultId!==0||options.cancelId!==0)throw Error('Unexpected native confirmation');dialogs++;return {response:mode==='cancel'?0:1};};
 shell.trashItem=async directory=>{
  if(path.dirname(directory)!==path.join(path.dirname(paths.databasePath),'ai-chat-attachments')||!messages.some(m=>m.id===path.basename(directory)))throw Error('Not a fixture message directory');
  recycles++;if(mode==='unknown')throw Error('Fixture-only unknown native outcome');fs.renameSync(directory,moved);
 };
 const window=new BrowserWindow({width:1440,height:1000,show:false,webPreferences:{preload:path.join(root,'dist-electron/main/preload.js'),contextIsolation:true,nodeIntegration:false,sandbox:true,backgroundThrottling:false}});
 const idle={phase:'idle',label:'',detail:'',pendingCount:0,current:null,total:null,startedAt:null};
 registerIpcHandlers(window,core,{getAutomationState:()=>idle,withAutomationViewport:action=>action()},{sessionState:async()=>({status:'logged-in',accountLabel:'fixture',checkedAt:new Date().toISOString()})},{},{kick:()=>{throw Error('NO PLATFORM GENERATION');}},{});
 const release=registerAiIpc(window,ai);ipcMain.handle(IPC.updateState,()=>({status:'unsupported',currentVersion:'fixture',message:'isolated'}));
 const hashes=()=>({source:crypto.createHash('sha256').update(fs.readFileSync(source)).digest('hex'),draft:store.getConversation(id).draft,messages:messages.map(m=>store.message(id,m.id).text)});
 globalThis.fixture={mode:value=>{mode=value;},hashes,stats:()=>({dialogs,recycles,jobs:core.listJobs().length,states:ai.attachmentStorage.list().entries.map(e=>e.state)}),
  restore:()=>{const message=ai.attachmentStorage.list().entries.find(e=>e.state==='recycled');if(!message)throw Error('No recycled fixture');fs.renameSync(moved,path.join(path.dirname(paths.databasePath),'ai-chat-attachments',message.messageId));},
  blockedPreview:async()=>{const message=ai.attachmentStorage.list().entries.find(e=>e.state==='recycled');try{await ai.attachments.archive.preview(id,message.messageId,messages.find(m=>m.id===message.messageId).attachments[0].id);return false;}catch(error){return error.message.includes('核对恢复');}},
  shutdown:async()=>{release();await ai.shutdown();db.close();}};
 await window.loadFile(path.join(root,'dist/index.html'));
});app.on('window-all-closed',()=>app.quit());
`);
  const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
  for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
  app = await electron.launch({ args: [entry], cwd: temporary, env });
  const page = await app.firstWindow(); page.setDefaultTimeout(15_000);
  const errors = []; page.on("pageerror", error => errors.push(error.message));
  await page.addStyleTag({ content: "*,*::before,*::after{transition-duration:0s!important;animation-duration:0s!important;scroll-behavior:auto!important}" });
  const originals = await app.evaluate(() => globalThis.fixture.hashes());
  await page.getByRole("button", { name: "更多", exact: true }).click(); await page.getByRole("button", { name: "设置", exact: true }).click();
  const settings = page.locator(".ai-attachment-storage"); await settings.waitFor(); assert.equal(await settings.getAttribute("open"), null);
  await settings.locator("summary").click(); await settings.getByRole("button", { name: "检查本地副本", exact: true }).first().click();
  await settings.locator(".ai-attachment-storage-inspection").waitFor();
  const screenshots = [], geometry = [];
  const capture = async label => {
    await settings.scrollIntoViewIfNeeded();
    const box = await settings.evaluate(node => { const rect = node.getBoundingClientRect(), bar = document.querySelector(".global-tabbar").getBoundingClientRect(); return { width: node.clientWidth, scrollWidth: node.scrollWidth, bottom: rect.bottom, navTop: bar.top }; });
    assert.ok(box.scrollWidth <= box.width + 2, "No horizontal overflow"); assert.ok(box.bottom <= box.navTop + 1, "Bottom actions must clear floating navigation");
    geometry.push({ label, ...box }); const file = path.join(output, label + ".png"); await page.screenshot({ path: file, animations: "disabled" }); screenshots.push(file);
  };
  for (const [width, height] of [[1440,1000],[1120,760]]) for (const theme of ["light","dark"]) {
    await page.setViewportSize({ width, height }); await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme); await capture(`inspected-${width}-${theme}`);
  }
  await settings.getByRole("button", { name: "回收此消息的附件副本…", exact: true }).click(); await settings.getByRole("alert").filter({ hasText: "已取消" }).waitFor();
  assert.equal((await app.evaluate(() => globalThis.fixture.stats())).recycles, 0);
  await settings.getByRole("button", { name: "检查本地副本", exact: true }).first().click(); await settings.locator(".ai-attachment-storage-inspection").waitFor();
  await app.evaluate(() => globalThis.fixture.mode("approve")); await settings.getByRole("button", { name: "回收此消息的附件副本…", exact: true }).click();
  await settings.getByRole("status").filter({ hasText: "已移入系统回收站" }).waitFor(); assert.equal(await app.evaluate(() => globalThis.fixture.blockedPreview()), true);
  await capture("recycled-1120-dark"); await app.evaluate(() => globalThis.fixture.restore()); await settings.getByRole("button", { name: "核对恢复", exact: true }).click();
  await settings.getByRole("status").filter({ hasText: "已恢复附件读取" }).waitFor();
  await app.evaluate(() => globalThis.fixture.mode("unknown")); await settings.getByRole("button", { name: "回收此消息的附件副本…", exact: true }).click();
  await settings.getByRole("alert").filter({ hasText: "未知" }).waitFor(); await capture("unknown-1120-dark");
  assert.equal((await app.evaluate(() => globalThis.fixture.stats())).recycles, 2);
  await settings.getByRole("button", { name: "刷新列表", exact: true }).click(); assert.equal((await app.evaluate(() => globalThis.fixture.stats())).recycles, 2);
  await settings.getByRole("button", { name: "核对恢复", exact: true }).click(); await settings.getByRole("status").filter({ hasText: "已恢复附件读取" }).waitFor();
  const stats = await app.evaluate(() => globalThis.fixture.stats()); assert.equal(stats.dialogs, 3); assert.equal(stats.jobs, 0); assert.deepEqual(stats.states, ["available","available"]);
  assert.deepEqual(await app.evaluate(() => globalThis.fixture.hashes()), originals); assert.deepEqual(errors, []);
  assert.deepEqual(buildHashes(), beforeBuildHashes, "Compiled modules must not change during the probe");
  await app.evaluate(() => globalThis.fixture.shutdown());
  const report = { productionRendererPreloadTrustedIpcService: true, productionMainLaunched: false, installedDataRead: false,
    realNativeRecycle: false, nativeConfirmationAndRecycle: "isolated fixtures", realApiCalls: 0, platformUploads: 0, paidGenerations: 0,
    cancellationVerified: true, nativeUnknownNotRetried: true, restorationContentVerified: true, originalSourcesDraftsMessagesUnchanged: true,
    defaultCollapsed: true, packagedInstallerVerified: false, macDeviceVerified: false, buildHashes: beforeBuildHashes, stats, geometry, screenshots };
  fs.writeFileSync(path.join(output, "report.json"), JSON.stringify(report, null, 2)); process.stdout.write(JSON.stringify(report, null, 2) + "\n");
} finally {
  if (app) await app.close().catch(() => undefined);
  assert.equal(path.dirname(temporary), fs.realpathSync(os.tmpdir())); assert.match(path.basename(temporary), /^xinying-attachment-storage-ui-/); assert.equal(fs.realpathSync(temporary), temporary);
  await fs.promises.rm(temporary, { recursive: true, force: true, maxRetries: 12, retryDelay: 100 });
}
