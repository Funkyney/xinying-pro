import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { _electron as electron } from "playwright-core";

// Isolated main only: real production renderer/preload/trusted IPC/archive and
// parsers. No production startup, real model, platform, OAuth or external keys.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-archive-ui-"));
const content = path.join(temporary, "content"); fs.mkdirSync(content);
const original = await sharp({ create: { width: 240, height: 360, channels: 3, background: "#427c91" } }).png().toBuffer();
fs.writeFileSync(path.join(content, "reference.png"), original);
const text = "\ufeff" + Array.from({ length: 50 }, (_, index) => `镜头${index + 1}：发送时保存的原件，源文件删除后仍可查看。`).join("\r\n");
fs.writeFileSync(path.join(content, "script.txt"), text);
const entry = path.join(temporary, "fixture.cjs");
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
 const id=store.create().conversation.id;store.update(id,{title:'附件原件 · 本机归档验收'});
 ai.workspace.grant(id,{root:content,mode:'workspace-write',cloudAnalysis:false,platformUpload:false});
 ai.attachments.add(id,[path.join(content,'script.txt'),path.join(content,'reference.png')]);
 const messageId=crypto.randomUUID(),items=ai.attachments.forSend(id);
 const stage=await ai.attachments.archive.stage(id,messageId,items,new AbortController().signal,()=>{});
 stage.commit(()=>{store.saveMessage({id:messageId,conversationId:id,role:'user',text:'保留素材身份和镜头顺序；本次仅验收本机归档，不请求模型或心影。',attachments:stage.attachments,status:'completed',createdAt:new Date().toISOString()});store.update(id,{draftAttachments:[]});});
 for(const item of items)fs.unlinkSync(item.path);
 let approveSave=false,saveDialogs=0;
 dialog.showSaveDialog=async(_window,options)=>{if(options.title!=='另存附件归档原件（不覆盖已有文件）')throw Error('Unexpected save dialog');saveDialogs++;return approveSave?{canceled:false,filePath:path.join(content,'restored.png')}:{canceled:true};};
 dialog.showMessageBox=async()=>{throw Error('NO GENERATION OR SCRIPT CONFIRMATION');};
 const window=new BrowserWindow({width:1440,height:1000,show:false,webPreferences:{preload:path.join(root,'dist-electron/main/preload.js'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
 const stamp=new Date().toISOString(),idle={phase:'idle',label:'',detail:'',pendingCount:0,current:null,total:null,startedAt:null};
 registerIpcHandlers(window,core,{getAutomationState:()=>idle,withAutomationViewport:action=>action()},{sessionState:async()=>({status:'logged-in',accountLabel:'fixture',checkedAt:stamp})},{},{kick:()=>{throw Error('NO PLATFORM GENERATION');}},{});
 const release=registerAiIpc(window,ai);ipcMain.handle(IPC.updateState,()=>({status:'unsupported',currentVersion:'fixture',message:'isolated'}));
 globalThis.fixture={ai,db,id,messageId,items:stage.attachments,allowSave:()=>{approveSave=true;},stats:()=>({saveDialogs,jobs:core.listJobs().length,originalsMissing:items.every(item=>!fs.existsSync(item.path)),restored:fs.existsSync(path.join(content,'restored.png'))?fs.readFileSync(path.join(content,'restored.png')).toString('base64'):null,grant:store.getConversation(id).workspace}),shutdown:async()=>{release();await ai.shutdown();db.close();}};
 await window.loadFile(path.join(root,'dist/index.html'));
});
app.on('window-all-closed',()=>app.quit());
`);
let app;
try {
  app = await electron.launch({ args: [entry], cwd: root, env: { ...process.env, XINYING_DISABLE_AUTO_UPDATE: "1" } });
  const page = await app.firstWindow(); page.setDefaultTimeout(12_000);
  const errors = []; page.on("pageerror", error => errors.push(error.message));
  const enter = async () => {
    await page.getByRole("button", { name: "更多", exact: true }).click();
    await page.getByRole("button", { name: "AI 导演", exact: true }).click();
    await page.getByLabel("消息附件", { exact: true }).waitFor();
  };
  await enter(); assert.equal((await app.evaluate(() => globalThis.fixture.stats())).originalsMissing, true);
  assert.equal(await page.locator('.ai-attachment-chip small').filter({ hasText: "已归档" }).count(), 2);
  await page.getByRole("button", { name: "预览附件 script.txt", exact: true }).click();
  await page.locator(".ai-attachment-preview pre").waitFor(); assert.equal(await page.locator(".ai-attachment-preview pre").textContent(), text);
  assert.equal(await page.getByRole("button", { name: "另存原件", exact: true }).isEnabled(), true);
  const screenshots = [];
  for (const [width, height] of [[1440, 1000], [1120, 760]]) {
    await page.setViewportSize({ width, height });
    for (const theme of ["light", "dark"]) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      const geometry = await page.evaluate(() => {
        const rect = selector => { const element = document.querySelector(selector), box = element.getBoundingClientRect(); return { top: box.top, bottom: box.bottom, left: box.left, right: box.right, width: element.clientWidth, scroll: element.scrollWidth }; };
        return { preview: rect(".ai-attachment-preview"), composer: rect(".ai-composer"), tabbar: rect(".global-tabbar"), content: rect(".ai-attachment-preview-content"), page: rect(".page-content") };
      });
      assert.ok(geometry.preview.bottom <= geometry.composer.top + 1 && geometry.composer.bottom <= geometry.tabbar.top + 1, `preview/composer clipped at ${width}/${theme}: ${JSON.stringify(geometry)}`);
      assert.ok(geometry.preview.scroll <= geometry.preview.width + 2 && geometry.content.scroll <= geometry.content.width + 2, `archive overflow at ${width}/${theme}`);
      const output = path.join(root, "test-results", `ai-attachment-archive-${width}-${theme}.png`); await page.screenshot({ path: output, animations: "disabled" }); screenshots.push(output);
    }
  }
  await page.keyboard.press("Escape"); assert.equal(await page.locator(".ai-attachment-preview").count(), 0);
  await page.getByRole("button", { name: "预览附件 reference.png", exact: true }).click(); await page.locator(".ai-attachment-preview img").waitFor();
  assert.ok((await page.locator(".ai-attachment-preview img").getAttribute("src")).startsWith("data:image/jpeg;base64,"));
  await page.getByRole("button", { name: "另存原件", exact: true }).click(); await page.getByText("已取消另存，归档保留。", { exact: true }).waitFor();
  assert.equal((await app.evaluate(() => globalThis.fixture.stats())).restored, null);
  await app.evaluate(() => globalThis.fixture.allowSave()); await page.getByRole("button", { name: "另存原件", exact: true }).click();
  await page.getByText("已另存归档原件；没有修改原文件。", { exact: true }).waitFor();
  assert.equal((await app.evaluate(() => globalThis.fixture.stats())).restored, original.toString("base64"));
  await page.reload(); await enter(); await page.getByRole("button", { name: "预览附件 reference.png", exact: true }).click(); await page.locator(".ai-attachment-preview img").waitFor();
  const denied = await page.evaluate(async () => { const api=window.xinying.ai,conversation=(await api.conversations())[0],message=(await api.conversation(conversation.id)).messages[0],item=message.attachments[0];await api.revokeWorkspace(conversation.id);try{await api.previewAttachmentArchive(conversation.id,message.id,item.id);return false;}catch{return true;} });
  assert.equal(denied, true);
  const stats = await app.evaluate(() => globalThis.fixture.stats()); assert.equal(stats.jobs, 0); assert.equal(stats.originalsMissing, true); assert.equal(stats.saveDialogs, 2); assert.deepEqual(errors, []);
  await app.evaluate(() => globalThis.fixture.shutdown());
  console.log(JSON.stringify({ verified: ["production renderer/preload/trusted IPC/core/archive/parsers", "original source removal and persisted archive previews", "exact BOM/CRLF text and actual bounded image decode", "native save cancellation and exact original PNG export", "reload persistence without model/engine/upload", "revocation blocks archive reads", "two desktop sizes/both themes and anchored composer"], screenshots, realModel: false, realPlatform: false, paidGeneration: false }, null, 2));
} finally {
  if (app) await app.close().catch(() => undefined);
  assert.equal(path.dirname(temporary), os.tmpdir()); assert.ok(path.basename(temporary).startsWith("xinying-ai-archive-ui-"));
  await fs.promises.rm(temporary, { recursive: true, force: true, maxRetries: 12, retryDelay: 100 });
}
