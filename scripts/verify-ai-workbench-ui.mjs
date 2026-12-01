import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { _electron as electron } from "playwright-core";

// Isolated main only: production renderer/preload/trusted IPC/core, no external
// integration registration, credentials, model requests or paid generation.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-workbench-ui-"));
const content = path.join(temporary, "content"); fs.mkdirSync(content);
for (const [name, background] of [["old-a.png", "#787eaa"], ["old-b.png", "#b69766"], ["new.png", "#568575"]]) {
  await sharp({ create: { width: 320, height: 480, channels: 3, background } }).png().toFile(path.join(content, name));
}
const original = "  原工作台提示词\n@图1 第二张先出现，@图2 第一张保持身份。\n";
const proposed = "  新方案 @图1 产品进入画面。\n保留原文、参考顺序和审核设置。\n";
const entry = path.join(temporary, "fixture.cjs");
fs.writeFileSync(entry, `
const {app,BrowserWindow,dialog,ipcMain,protocol,session}=require('electron');
const fs=require('node:fs'),path=require('node:path');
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
protocol.registerSchemesAsPrivileged([{scheme:'xinying-media',privileges:{standard:true,secure:true,supportFetchAPI:true}}]);
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest((details,callback)=>callback({cancel:/^https?:/.test(details.url)}));
 const paths=createAppPaths(path.join(temporary,'pro-data')),db=new XinyingDatabase(paths.databasePath),core=new XinyingService(db,paths);
 const stamp=new Date().toISOString();
 const project=core.createProject({name:'工作台恢复验收',prompt:${JSON.stringify(original)},platformWorkspaceId:'space',platformProjectId:'catalog',platformUrl:'https://blueaivideo.com/agentlab?projectId=remote-project&sessionId=official-session',aspectRatio:'16:9',duration:8,resolution:'1080p',videoFormat:'mp4'});
 const references=core.addReferences(project.id,[path.join(content,'old-a.png'),path.join(content,'old-b.png')]);
 core.updateProject(project.id,{materialOrder:[...references].reverse().map(item=>'reference:'+item.id)});
 const before=core.getProject(project.id),oldReferences=core.listReferences(project.id);
 const store=new AiStore(db,{available:()=>false,encrypt:v=>v,decrypt:v=>v});
 const ai=new AiDirectorService(store,new AiRuntime(path.join(temporary,'private-ai')),undefined,core);
 const id=store.create(project.id).conversation.id;
 ai.workspace.grant(id,{root:content,mode:'read-only',cloudAnalysis:false,platformUpload:false});
 ai.generationPlans.save(id,{prompt:${JSON.stringify(proposed)},count:3,materials:[{kind:'file',path:path.join(content,'new.png')}],settings:{aspectRatio:'9:16',videoFormat:'mov'}},0);
 store.saveMessage({id:require('node:crypto').randomUUID(),conversationId:id,role:'assistant',text:'此方案只保存在本机。填入工作台前会保留提示词、参数及素材副本，可以从方案下方的备份入口恢复。',status:'completed',createdAt:stamp});
 const idle={phase:'idle',label:'',detail:'',pendingCount:0,current:null,total:null,startedAt:null};
 const platform={getAutomationState:()=>idle,withAutomationViewport:action=>action()};
 const adapter={sessionState:async()=>({status:'logged-in',accountLabel:'隔离验收',checkedAt:stamp}),listPlatformConversations:async()=>[]};
 let allowApply=false,allowRestore=false,applyDialogs=0,restoreDialogs=0;
 const windowOptions={width:1440,height:1000,show:false,webPreferences:{preload:path.join(root,'dist-electron/main/preload.js'),contextIsolation:true,nodeIntegration:false,sandbox:true}};
 let window=new BrowserWindow(windowOptions);
 let crashBeforeRestoreReply=false;
 const restore=ai.generationPlans.workbench.restore.bind(ai.generationPlans.workbench);
 ai.generationPlans.workbench.restore=(...args)=>{
   const result=restore(...args);
   if(crashBeforeRestoreReply){crashBeforeRestoreReply=false;window.webContents.forcefullyCrashRenderer();}
   return result;
 };
 dialog.showMessageBox=async(_window,options)=>{
   if(options.defaultId!==0||options.cancelId!==0)throw Error('Must default to cancel');
   if(options.title==='填入生成工作台'){applyDialogs++;return {response:allowApply?1:0,checkboxChecked:false};}
   if(options.title==='恢复工作台草稿'){restoreDialogs++;return {response:allowRestore?1:0,checkboxChecked:false};}
   throw Error('Unexpected native dialog: '+options.title);
 };
 let releaseAi;
 const wire=()=>{
   registerIpcHandlers(window,core,platform,adapter,{}, {kick:()=>{throw Error('NO GENERATION ALLOWED');}},{});
   releaseAi=registerAiIpc(window,ai);
 };
 wire();
 ipcMain.handle(IPC.updateState,()=>({status:'unsupported',currentVersion:'fixture',message:'隔离验收'}));
 protocol.handle('xinying-media',request=>{const file=new URL(request.url).searchParams.get('path');if(!file||!path.resolve(file).startsWith(path.resolve(temporary)+path.sep))return new Response(null,{status:403});return new Response(fs.readFileSync(file),{headers:{'Content-Type':'image/png'}});});
 globalThis.fixture={core,ai,db,id,projectId:project.id,before,oldReferences,
   stats:()=>({applyDialogs,restoreDialogs,jobs:core.listJobs().length,project:core.getProject(project.id),references:core.listReferences(project.id).map(item=>({id:item.id,name:item.name,role:item.role,sha256:item.sha256})),backups:ai.generationPlans.workbench.list(id),plan:store.generationPlan(id)}),
   allowApply:()=>{allowApply=true;},allowRestore:()=>{allowRestore=true;},
   crashBeforeRestoreReply:()=>{crashBeforeRestoreReply=true;},
   recreateWindow:async()=>{const previous=window;releaseAi();window=new BrowserWindow(windowOptions);wire();previous.destroy();await window.loadFile(path.join(root,'dist/index.html'));},
   removeRetainedOldFiles:()=>{for(const reference of oldReferences)if(fs.existsSync(reference.filePath))fs.unlinkSync(reference.filePath);ai.workspace.revoke(id);}
 };
 await window.loadFile(path.join(root,'dist/index.html'));
});
app.on('window-all-closed',()=>app.quit());
`);
let app; let phase = "launch";
try {
  app = await electron.launch({ args: [entry], cwd: root, env: { ...process.env, XINYING_DISABLE_AUTO_UPDATE: "1" } });
  let page = await app.firstWindow(); page.setDefaultTimeout(12_000);
  const errors = []; page.on("pageerror", error => errors.push(error.message));
  const before = await app.evaluate(() => ({ project: globalThis.fixture.before, references: globalThis.fixture.oldReferences.map(item => ({ id: item.id, name: item.name, role: item.role, sha256: item.sha256 })) }));
  // Real browser draft handoff: retain the final unsaved keystroke separately
  // from the database snapshot and restore its original generation quantity.
  await page.evaluate(project => {
    const draft = { ...project, prompt: project.prompt + "浏览器尚未保存的最后一句。" };
    localStorage.setItem(`xinying:studio-draft:v1:${project.id}`, JSON.stringify({ version: 1, projectId: project.id, editId: "fixture-original", base: project, value: draft }));
    localStorage.setItem(`xinying:studio-count:v1:${project.id}`, "7");
  }, before.project);
  const goDirector = async () => {
    const nav = page.getByRole("navigation", { name: "主要导航", exact: true });
    if (await page.locator(".global-tabbar.compact").count()) await nav.getByRole("button", { name: "生成工作台", exact: true }).click();
    await page.getByRole("button", { name: "更多", exact: true }).click();
    await page.getByRole("button", { name: "AI 导演", exact: true }).click();
    await page.getByRole("region", { name: "可编辑生成方案", exact: true }).waitFor();
    await page.locator(".page-stage-director").evaluate(async node => { await Promise.all(node.getAnimations().map(animation => animation.finished.catch(() => undefined))); });
  };
  await goDirector();
  assert.equal(await page.locator(".ai-workbench-history").getAttribute("open"), null);
  await page.getByRole("button", { name: "填入工作台", exact: true }).click();
  await page.getByRole("alert").filter({ hasText: "已取消填入" }).waitFor();
  assert.equal((await app.evaluate(() => globalThis.fixture.stats())).project.prompt, original);
  await app.evaluate(() => globalThis.fixture.allowApply());
  await page.getByRole("button", { name: "填入工作台", exact: true }).click();
  await page.getByRole("heading", { name: "生成工作台", exact: true }).waitFor();
  assert.equal(await page.getByLabel("导演提示词", { exact: true }).inputValue(), proposed);
  await goDirector();
  await page.locator(".ai-workbench-history summary").click();
  await page.locator(".ai-workbench-backups button").first().click();
  let preview = page.getByRole("region", { name: "工作台备份预览", exact: true });
  assert.equal(await preview.getByLabel("备份提示词", { exact: true }).innerText(), original);
  assert.deepEqual(await preview.getByLabel("备份素材顺序", { exact: true }).locator("li").allTextContents(), ["old-b.png", "old-a.png"]);
  const screenshots = []; const measurements = []; fs.mkdirSync(path.join(root, "test-results"), { recursive: true });
  for (const [width, height] of [[1440, 1000], [1200, 900], [1120, 760]]) {
    await page.setViewportSize({ width, height });
    await preview.getByRole("button", { name: "恢复这份工作台", exact: true }).scrollIntoViewIfNeeded();
    const geometry = await page.evaluate(() => {
      const rect = selector => { const node = document.querySelector(selector), box = node.getBoundingClientRect(); return { top: box.top, bottom: box.bottom, scrollWidth: node.scrollWidth, width: node.clientWidth }; };
      return { page: rect(".page-content"), sidebar: rect(".ai-plan-sidebar"), preview: rect(".ai-workbench-preview"), composer: rect(".ai-composer"), nav: rect(".global-tabbar"), footer: rect(".ai-plan-actions"), restore: rect(".ai-workbench-preview > button") };
    });
    assert.ok(geometry.sidebar.scrollWidth <= geometry.sidebar.width + 2, `sidebar overflow at ${width}`);
    assert.ok(geometry.restore.top >= geometry.sidebar.top && geometry.restore.bottom <= geometry.footer.top + 1, `restore action covered at ${width}`);
    assert.ok(geometry.composer.bottom <= geometry.nav.top + 1, `composer covered at ${width}`);
    measurements.push({ width, height, geometry });
    for (const theme of ["light", "dark"]) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      const output = path.join(root, "test-results", `ai-workbench-restore-${width}-${theme}.png`);
      await page.screenshot({ path: output, animations: "disabled" }); screenshots.push(output);
    }
  }
  await preview.getByRole("button", { name: "恢复这份工作台", exact: true }).click();
  await page.getByRole("alert").filter({ hasText: "已取消恢复" }).waitFor();
  let state = await app.evaluate(() => globalThis.fixture.stats()); assert.equal(state.project.prompt, proposed); assert.equal(state.backups.items.length, 1); assert.equal(state.jobs, 0);
  // Reload persistence, then remove the retained old files. Only immutable
  // backup media now makes recovery possible, with all workspace grants revoked.
  await page.reload(); await goDirector(); await app.evaluate(() => globalThis.fixture.removeRetainedOldFiles());
  await page.locator(".ai-workbench-history summary").click();
  await page.locator(".ai-workbench-backups button").first().click();
  assert.equal(await preview.getByRole("button", { name: "恢复这份工作台", exact: true }).isDisabled(), false);
  await app.evaluate(() => globalThis.fixture.allowRestore());
  const displaced = await page.evaluate(project => {
    const raw = JSON.stringify({ version: 1, projectId: project.id, editId: "fixture-displaced", base: project, value: { ...project, prompt: "恢复前尚未保存的新输入" }, handoffId: project.studioHandoff.id, handoffSequence: project.studioHandoff.sequence });
    localStorage.setItem(`xinying:studio-draft:v1:${project.id}`, raw); localStorage.setItem(`xinying:studio-count:v1:${project.id}`, "4");
    return raw;
  }, state.project);
  // Crash the real renderer AFTER SQLite commits but BEFORE its IPC reply can
  // run the old UI callback. No renderer-side handoff has happened yet.
  await app.evaluate(() => globalThis.fixture.crashBeforeRestoreReply());
  phase = "force renderer crash after committed restore";
  const crashed = page.waitForEvent("crash");
  await preview.getByRole("button", { name: "恢复这份工作台", exact: true }).click().catch(error => { if (!/crash/i.test(error.message)) throw error; });
  await crashed;
  phase = "read committed backend after renderer crash";
  state = await app.evaluate(() => globalThis.fixture.stats());
  assert.equal(state.project.prompt, original); assert.equal(state.project.studioHandoff.kind, "restore"); assert.equal(state.project.studioHandoff.sequence, 2);
  phase = "recreate crashed renderer with existing browser storage";
  const newWindow = app.waitForEvent("window");
  await app.evaluate(async () => globalThis.fixture.recreateWindow());
  page = await newWindow; page.setDefaultTimeout(12_000); page.on("pageerror", error => errors.push(error.message));
  preview = page.getByRole("region", { name: "工作台备份预览", exact: true });
  await page.getByRole("navigation", { name: "主要导航", exact: true }).getByRole("button", { name: "生成工作台", exact: true }).click();
  await page.getByRole("heading", { name: "生成工作台", exact: true }).waitFor();
  assert.equal(await page.getByLabel("导演提示词", { exact: true }).inputValue(), original + "浏览器尚未保存的最后一句。");
  const browserCount = await page.evaluate(id => localStorage.getItem(`xinying:studio-count:v1:${id}`), before.project.id); assert.equal(browserCount, "7");
  const restoredHandoff = await page.evaluate(project => ({ cursor: JSON.parse(localStorage.getItem(`xinying:studio-handoff-applied:v1:${project.id}`)), displaced: localStorage.getItem(`xinying:studio-before-plan:${project.studioHandoff.backupId}`), pending: localStorage.getItem(`xinying:studio-handoff-pending:v1:${project.id}`) }), state.project);
  assert.equal(restoredHandoff.cursor.sequence, 2); assert.equal(restoredHandoff.displaced, displaced); assert.equal(restoredHandoff.pending, null);
  state = await app.evaluate(() => globalThis.fixture.stats());
  assert.deepEqual(state.references, before.references); assert.equal(state.project.platformUrl, before.project.platformUrl);
  assert.equal(state.project.aspectRatio, "16:9"); assert.equal(state.project.videoFormat, "mp4"); assert.equal(state.project.autoPortraitAudit, true);
  assert.equal(state.jobs, 0); assert.equal(state.backups.items.length, 2); assert.equal(state.applyDialogs, 2); assert.equal(state.restoreDialogs, 2); assert.ok(state.plan.workbenchRestoredAt);
  await goDirector(); assert.equal(await page.getByLabel("生成方案提示词", { exact: true }).inputValue(), proposed);
  assert.equal(await page.getByRole("button", { name: "填入工作台", exact: true }).isDisabled(), true);
  await page.locator(".ai-workbench-history summary").click();
  await page.waitForFunction(() => document.querySelectorAll('.ai-workbench-backups li').length === 2);
  assert.equal(await page.locator(".ai-workbench-backups li").count(), 2);
  // Interrupt the browser journal after draft/count replacement, before its
  // final marker. A subsequent reload must complete it without re-restoring DB.
  phase = "interrupt browser journal before its final commit marker";
  await page.locator(".ai-workbench-backups button").first().click();
  await page.evaluate(id => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      set.call(this, key, value);
      if (key === `xinying:studio-count:v1:${id}` && localStorage.getItem(`xinying:studio-handoff-pending:v1:${id}`)) throw Error("fixture journal interruption");
    };
  }, before.project.id);
  await preview.getByRole("button", { name: "恢复这份工作台", exact: true }).click();
  await page.getByRole("alert").filter({ hasText: "页面缓存同步未完成" }).waitFor();
  assert.equal(await page.evaluate(id => Boolean(localStorage.getItem(`xinying:studio-handoff-pending:v1:${id}`)), before.project.id), true);
  const interrupted = await app.evaluate(() => globalThis.fixture.stats()); assert.equal(interrupted.project.studioHandoff.sequence, 3); assert.equal(interrupted.jobs, 0);
  await page.reload();
  await page.getByRole("navigation", { name: "主要导航", exact: true }).getByRole("button", { name: "生成工作台", exact: true }).click();
  await page.getByRole("heading", { name: "生成工作台", exact: true }).waitFor();
  assert.equal(await page.getByLabel("导演提示词", { exact: true }).inputValue(), "恢复前尚未保存的新输入");
  assert.equal(await page.evaluate(id => localStorage.getItem(`xinying:studio-count:v1:${id}`), before.project.id), "4");
  assert.equal(await page.evaluate(id => localStorage.getItem(`xinying:studio-handoff-pending:v1:${id}`), before.project.id), null);
  const afterRestart = await app.evaluate(() => globalThis.fixture.stats()); assert.equal(afterRestart.backups.items.length, 3); assert.equal(afterRestart.jobs, 0);
  // Repeated reload must not replay the committed transition over new input.
  await page.getByLabel("导演提示词", { exact: true }).fill("重启后继续编辑，不可被旧缓存覆盖");
  await page.reload();
  await page.getByRole("navigation", { name: "主要导航", exact: true }).getByRole("button", { name: "生成工作台", exact: true }).click();
  assert.equal(await page.getByLabel("导演提示词", { exact: true }).inputValue(), "重启后继续编辑，不可被旧缓存覆盖");
  // An unusable journal blocks only this editor, not the whole application.
  phase = "isolate corrupt journal from other application pages";
  const kept = await page.evaluate(id => {
    const raw = localStorage.getItem(`xinying:studio-draft:v1:${id}`);
    localStorage.setItem(`xinying:studio-handoff-pending:v1:${id}`, "fixture-corrupt-journal"); return raw;
  }, before.project.id);
  await page.reload();
  await page.getByRole("navigation", { name: "主要导航", exact: true }).getByRole("button", { name: "生成工作台", exact: true }).click();
  await page.getByRole("heading", { name: "工作台草稿待核对", exact: true }).waitFor();
  assert.equal(await page.getByLabel("导演提示词", { exact: true }).count(), 0);
  await page.getByRole("navigation", { name: "主要导航", exact: true }).getByRole("button", { name: "结果库", exact: true }).click();
  await page.getByRole("heading", { name: "结果库", exact: true }).waitFor();
  assert.equal(await page.evaluate(id => localStorage.getItem(`xinying:studio-draft:v1:${id}`), before.project.id), kept);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ verified: ["production renderer/preload/trusted IPC/core", "native cancel-default apply and restore", "immutable original media after retained copies removed", "no cloud/upload/workspace grant required to undo", "exact original prompt/parameters/order/identity", "browser final-keystroke and original generation count recovery", "real renderer crash after DB commit before IPC reply", "interrupted browser journal restart completion", "post-restore edits survive repeated reload", "corrupt journal blocks its editor but leaves result library accessible", "reload-persistent history and pre-restore backup", "proposal retained and stale approval invalidated", "three desktop sizes and both themes", "zero model requests or generation jobs"], screenshots, measurements, liveApiVerified: false, liveGenerationVerified: false }, null, 2));
} catch (error) {
  console.error(`Workbench verifier phase: ${phase}`, error);
  if (app) { const page = await app.firstWindow().catch(() => null); if (page) { await page.screenshot({ path: path.join(root, "test-results/ai-workbench-failure.png"), animations: "disabled" }).catch(() => undefined); console.error((await page.locator("body").innerText().catch(() => "renderer unavailable")).slice(-6500)); } }
  throw error;
} finally {
  if (app) { try { await app.evaluate(async () => { await globalThis.fixture?.ai.shutdown(); globalThis.fixture?.db.close(); }); } catch {} await app.close(); }
  const resolved = path.resolve(temporary);
  if (path.dirname(resolved) !== path.resolve(os.tmpdir()) || !path.basename(resolved).startsWith("xinying-ai-workbench-ui-")) throw new Error("Unsafe fixture cleanup path");
  await fs.promises.rm(resolved, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
