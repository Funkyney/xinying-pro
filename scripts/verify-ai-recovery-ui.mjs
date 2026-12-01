import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";

// Real production renderer/preload/privileged IPC/director/official service.
// Only OAuth and official transport are fixtures. No production main, user
// profile, external Codex integration, live API, upload or generation is used.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-recovery-ui-"));
const entry = path.join(temporary, "fixture.cjs");
fs.writeFileSync(entry, `
const {app,BrowserWindow,dialog,ipcMain,session}=require('electron');
const path=require('node:path');
const root=${JSON.stringify(root)},temporary=${JSON.stringify(temporary)};
const load=file=>require(path.join(root,'dist-electron',file));
const {createAppPaths}=load('core/paths.js'),{XinyingDatabase}=load('core/database.js'),{XinyingService}=load('core/service.js');
const {AiStore}=load('main/ai/store.js'),{AiRuntime}=load('main/ai/runtime.js'),{AiDirectorService}=load('main/ai/service.js');
const {OfficialMcpService}=load('main/official-mcp/service.js'),{JobWorker}=load('main/job-worker.js');
const {registerAiIpc}=load('main/ai/ipc.js'),{registerIpcHandlers}=load('main/ipc-handlers.js'),{IPC}=load('shared/ipc.js');
app.setPath('userData',path.join(temporary,'profile'));
globalThis.fetch=()=>{throw Error('NO EXTERNAL NETWORK IN FIXTURE');};
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest((details,callback)=>callback({cancel:/^https?:/.test(details.url)}));
 const paths=createAppPaths(path.join(temporary,'pro-data')),db=new XinyingDatabase(paths.databasePath),core=new XinyingService(db,paths);
 const stamp=new Date().toISOString(),url='https://blueaivideo.com/avpAgent?projectId=remote-project&sessionId=original-session';
 core.syncPlatformCatalog({workspaces:[{id:'space',name:'隔离空间',kind:'personal',description:'',available:true,isCurrent:true,sortOrder:0,lastSeenAt:stamp}],projects:[{id:'catalog',workspaceId:'space',name:'原会话回执验收',shortId:'fixture',remoteId:'remote-project',homeUrl:url,available:true,isCurrent:true,sortOrder:0,lastSeenAt:stamp}],currentWorkspaceId:'space',currentProjectId:'catalog',customerOptions:[],creationTypeOptions:[],syncedAt:stamp});
 const project=core.createProject({name:'原会话回执验收',prompt:'工作台原草稿',platformWorkspaceId:'space',platformProjectId:'catalog',platformUrl:url,
  modelName:'Seedance 2.5 全能参考',mode:'text-to-video',smartBalance:true,networkEnabled:false,duration:5,resolution:'720p',videoFormat:'mp4'});
 const store=new AiStore(db,{available:()=>false,encrypt:x=>x,decrypt:x=>x}),ai=new AiDirectorService(store,new AiRuntime(path.join(temporary,'private-ai')),undefined,core);
 const id=store.create(project.id).conversation.id;
 ai.generationPlans.save(id,{prompt:'固定镜头，晨光中的海浪。保留原提示词，不重写。',count:2,materials:[],settings:{mode:'text-to-video'}},0);
 const context={context_ref:'fixture-context',project_id:'remote-project',avp_session_id:'original-session',mode:'capability'};
 let creates=0,queries=0,body,allowAssociation=false,allowContinuation=false,associationDialogs=0,continuationDialogs=0;
 const fields=Object.fromEntries(['model_variant','prompt','aspect','duration','resolution','generateAudio','is_draft','image','firstFrame','tailFrame','video','audio'].map(key=>[key,{}]));
 const model={model_name:'Seedance 2.5 全能参考',model_variant:'doubao-seedance-2-5-260628:reference2video',agent_schema:{input_slots:[{slot:'prompt',required:true}],params:{aspect:{options:['16:9']},duration:{options:[5]},resolution:{options:['720p']},generateAudio:{supported:true,default:true},output_format:{supported:true,options:['mp4'],default:'mp4'}}},function_list:[{inner_task_type:'reference2video',inputConfig:{},outputConfig:{enhance_video_hd:{supported:true,default:true}}}]};
 const transport={reset(){},async callTool(name,args={}){
  if(name==='get_current_context')return {active_context:context};
  if(name==='blue_query_api_docs')return {data:{api_code:args.api_code,operation:'query',request_schema:{properties:args.api_code==='model_list'?{select_tag_list:{}}:args.api_code==='t2v_session_task_query'?{project_id:{},avp_session_id:{},event_id:{},check_event_ids:{}}:fields}}};
  if(name==='blue_exec_api'&&args.api_code==='model_list')return {data:{models:[model]}};
  if(name==='blue_exec_api'&&args.api_code==='t2v_session_task_create'){creates++;if(creates===1){body=structuredClone(args.body);throw Error('OFFICIAL fixture lost response after server acceptance');}return {data:{id:800+creates,data:{base_task_id:900+creates,project_id:'remote-project'}}};}
  if(name==='blue_exec_api'&&args.api_code==='t2v_session_task_query'){queries++;return {code:0,data:{project_id:'remote-project',avp_session_id:'original-session',has_more_before:false,grouped_records:[{event_id:801,task_status:'PROCESSING',task_create_parmas:body,img2video_result:{base_task_id:901,base_task_status:'PROCESSING',prompt:body.prompt,create_time:'2026-11-27T08:00:00Z'}}]}};}
  throw Error('Unexpected fixture API '+name+' '+args.api_code);
 }};
 const official=new OfficialMcpService(core,{store:{available:()=>true,read:()=>({clientId:'fixture-client'})},connecting:false},{available:async()=>true,upload:()=>{throw Error('NO UPLOAD');},install:()=>{throw Error('NO INSTALL');}},transport,job=>ai.generationSubmissions.assertJobAllowed(job));
 const worker=new JobWorker(core,{},action=>action(),undefined,null,official,job=>ai.generationSubmissions.assertJobAllowed(job));
 ai.configureGenerationExecution(core,{ensureAppReady:async()=>({ready:true}),timeoutMs:10000,sleep:async()=>{await worker.processQueue();}});
 ai.generationSubmissions.configureReceipts({describe:(jobId,selection)=>official.receiptSelection(jobId,selection),candidates:(jobId,cursor,guard)=>official.submissionCandidates(jobId,cursor,guard),bind:(jobId,selection,guard)=>official.bindSubmissionReceipt(jobId,selection,guard)});
 const window=new BrowserWindow({width:1440,height:1000,show:false,webPreferences:{preload:path.join(root,'dist-electron/main/preload.js'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
 dialog.showMessageBox=async(_window,options)=>{
  if(options.defaultId!==0||options.cancelId!==0)throw Error('Native confirmation must default to cancel');
  if(options.title==='确认心影生成（可能扣费）')return {response:1};
  if(options.title==='关联原官方任务回执'){associationDialogs++;if(!options.detail.includes('官方任务：901；事件：801'))throw Error('Missing exact original receipt');return {response:allowAssociation?1:0};}
  if(options.title==='继续原批次（可能扣费）'){continuationDialogs++;return {response:allowContinuation?1:0};}
  throw Error('Unexpected native dialog '+options.title);
 };
 const idle={phase:'idle',label:'',detail:'',pendingCount:0,current:null,total:null,startedAt:null};
 registerIpcHandlers(window,core,{getAutomationState:()=>idle,withAutomationViewport:action=>action()},{sessionState:async()=>({status:'logged-in',accountLabel:'隔离验收',checkedAt:stamp}),listPlatformConversations:async()=>[]},{},{kick:()=>{throw Error('NO MANUAL DISPATCH');}},{});
 registerAiIpc(window,ai);ipcMain.handle(IPC.updateState,()=>({status:'unsupported',currentVersion:'fixture',message:'隔离验收'}));
 globalThis.fixture={ai,stats:()=>({creates,queries,associationDialogs,continuationDialogs,jobs:core.listJobsByKind('generation').map(job=>({id:job.id,prompt:job.promptSnapshot,status:job.status,request:job.parameters.directorRunKey,receipt:job.parameters.officialReceipt})),submission:ai.generationSubmissions.latest(id),project:core.getProject(project.id)}),allowAssociation:()=>{allowAssociation=true;},allowContinuation:()=>{allowContinuation=true;}};
 await window.loadFile(path.join(root,'dist/index.html'));
});
app.on('window-all-closed',()=>app.quit());
`);
let app;
try {
  app = await electron.launch({ args: [entry], cwd: root, env: { ...process.env, XINYING_DISABLE_AUTO_UPDATE: "1" } });
  const page = await app.firstWindow(); page.setDefaultTimeout(15_000);
  const errors = []; page.on("pageerror", error => errors.push(error.message));
  await page.getByRole("button", { name: "更多", exact: true }).click();
  await page.getByRole("button", { name: "AI 导演", exact: true }).click();
  await page.getByRole("button", { name: "确认生成", exact: true }).click();
  const status = page.getByRole("region", { name: "心影提交状态" });
  await status.getByText("需要核对原任务", { exact: true }).waitFor();
  const before = await app.evaluate(() => globalThis.fixture.stats());
  assert.equal(before.creates, 1); assert.equal(before.queries, 0); assert.equal(before.jobs.length, 2);
  const originalIds = before.jobs.map(job => job.id), requestId = before.submission.requestId;
  await status.getByRole("button", { name: "查询官网原会话（不重提）", exact: true }).click();
  await status.getByText("任务 901 · 事件 801", { exact: true }).waitFor();
  assert.equal((await app.evaluate(() => globalThis.fixture.stats())).queries, 1);
  const screenshots = []; fs.mkdirSync(path.join(root, "test-results"), { recursive: true });
  for (const [width, height] of [[1440, 1000], [1120, 760]]) {
    await page.setViewportSize({ width, height });
    const metrics = await page.locator(".ai-plan-sidebar").evaluate(node => ({ width: node.clientWidth, scrollWidth: node.scrollWidth }));
    assert.ok(metrics.scrollWidth <= metrics.width + 2, "Recovery inspector must not overflow horizontally");
    for (const theme of ["light", "dark"]) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; document.documentElement.style.colorScheme = theme; }, theme);
      const output = path.join(root, "test-results", `ai-generation-recovery-${width}-${theme}.png`);
      await status.getByText("任务 901 · 事件 801", { exact: true }).evaluate(node => node.parentElement.scrollIntoView({ block: "center", behavior: "instant" }));
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const visible = await page.evaluate(() => {
        const row = document.querySelector(".ai-receipt-candidates li").getBoundingClientRect();
        const sidebar = document.querySelector(".ai-plan-sidebar").getBoundingClientRect(), footer = document.querySelector(".ai-plan-actions").getBoundingClientRect();
        return { top: row.top, bottom: row.bottom, sidebarTop: sidebar.top, footerTop: footer.top };
      });
      assert.ok(visible.top >= visible.sidebarTop && visible.bottom <= visible.footerTop, `Candidate and its action must be visible above sticky footer at ${width}`);
      await page.screenshot({ path: output, animations: "disabled" }); screenshots.push(output);
    }
  }
  await status.getByRole("button", { name: "关联此回执", exact: true }).click();
  await status.getByRole("alert").filter({ hasText: "已取消关联" }).waitFor();
  let state = await app.evaluate(() => globalThis.fixture.stats()); assert.equal(state.queries, 1); assert.equal(state.creates, 1); assert.equal(state.associationDialogs, 1);
  await app.evaluate(() => globalThis.fixture.allowAssociation());
  await status.getByRole("button", { name: "关联此回执", exact: true }).click();
  await status.getByRole("button", { name: "继续剩余 1 条（可能扣费）", exact: true }).waitFor();
  state = await app.evaluate(() => globalThis.fixture.stats()); assert.equal(state.queries, 2); assert.equal(state.creates, 1); assert.equal(state.submission.continuationCount, 1);
  assert.equal(state.jobs.find(job => job.receipt)?.receipt.taskId, 901);
  await status.getByRole("button", { name: "继续剩余 1 条（可能扣费）", exact: true }).click();
  await status.getByRole("alert").filter({ hasText: "已取消继续" }).waitFor();
  assert.equal((await app.evaluate(() => globalThis.fixture.stats())).creates, 1);
  await app.evaluate(() => globalThis.fixture.allowContinuation());
  await status.getByRole("button", { name: "继续剩余 1 条（可能扣费）", exact: true }).click();
  await status.getByText("已提交心影", { exact: true }).waitFor();
  const final = await app.evaluate(() => globalThis.fixture.stats());
  assert.equal(final.creates, 2); assert.equal(final.queries, 2); assert.deepEqual(final.jobs.map(job => job.id), originalIds);
  assert.equal(final.submission.requestId, requestId); assert.equal(final.submission.successBoundary, "heart-generating");
  assert.ok(final.jobs.every(job => job.request === requestId && job.prompt === before.jobs[0].prompt));
  assert.equal(final.associationDialogs, 2); assert.equal(final.continuationDialogs, 2); assert.deepEqual(errors, []);
  console.log(JSON.stringify({ verified: ["production renderer/preload/trusted IPC/official service/shared worker", "lost response after first fixture acceptance", "explicit original-session query and exact-request comparison", "native cancel-default association plus official re-read", "no paid retry while unknown", "native cancel-default continuation of never-dispatched take only", "same batch/request/job IDs", "light/dark and minimum-window layout", "heart-generating stop boundary"], screenshots, creates: final.creates, queries: final.queries, liveApiVerified: false, liveGenerationVerified: false }, null, 2));
} finally {
  if (app) { try { await app.evaluate(async () => { await globalThis.fixture?.ai.shutdown(); }); } catch {} await app.close(); }
  const resolved = path.resolve(temporary);
  if (path.dirname(resolved) !== path.resolve(os.tmpdir()) || !path.basename(resolved).startsWith("xinying-ai-recovery-ui-")) throw new Error("Unsafe fixture cleanup path");
  fs.rmSync(resolved, { recursive: true, force: true });
}
