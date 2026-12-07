import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Script } from "node:vm";
import { _electron as electron } from "playwright-core";
import sharp from "sharp";

// Production renderer/preload/trusted IPC/core/director/official service/worker.
// Only native choices, OAuth and remote transport are fixtures. No production
// main, external integration, real API, upload, generation or download.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-image-ui-"));
const entry = path.join(temporary, "fixture.cjs");
fs.writeFileSync(entry, `
const {app,BrowserWindow,dialog,ipcMain,protocol,session}=require('electron');
const fs=require('node:fs'),path=require('node:path'),sharp=require(${JSON.stringify(path.join(root, "node_modules/sharp"))});
const root=${JSON.stringify(root)},temporary=${JSON.stringify(temporary)};
const load=file=>require(path.join(root,'dist-electron',file));
const {createAppPaths}=load('core/paths.js'),{XinyingDatabase}=load('core/database.js'),{XinyingService}=load('core/service.js');
const {AiStore}=load('main/ai/store.js'),{AiRuntime}=load('main/ai/runtime.js'),{AiDirectorService}=load('main/ai/service.js');
const {OfficialMcpService}=load('main/official-mcp/service.js'),{JobWorker}=load('main/job-worker.js');
const {registerAiIpc}=load('main/ai/ipc.js'),{registerIpcHandlers}=load('main/ipc-handlers.js'),{IPC}=load('shared/ipc.js');
app.setPath('userData',path.join(temporary,'profile'));
protocol.registerSchemesAsPrivileged([{scheme:'xinying-media',privileges:{standard:true,secure:true,supportFetchAPI:true}}]);
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest((details,callback)=>callback({cancel:/^https?:/.test(details.url)}));
 const buffers={
  'https://test.bluemediacdn.com/original-portrait.png':await sharp({create:{width:720,height:1280,channels:4,background:{r:24,g:57,b:76,alpha:.35}}}).png().toBuffer(),
  'https://test.bluemediacdn.com/original-landscape.png':await sharp({create:{width:1280,height:720,channels:4,background:{r:186,g:152,b:94,alpha:.6}}}).png().toBuffer()
 };
 const referenceFiles={};
 for(const [index,name] of ['ref-a','ref-b','ref-c','ref-d'].entries()){
  const file=path.join(temporary,name+'.png');fs.writeFileSync(file,await sharp({create:{width:64,height:96,channels:3,background:['#354c72','#7d575d','#326c58','#947038'][index]}}).png().toBuffer());referenceFiles[name]=file;
 }
 let referencePick=[],uploads=[];
 let downloads=0;
 globalThis.fetch=async input=>{const value=buffers[String(input).split('?')[0]];if(!value)throw Error('NO EXTERNAL NETWORK IN FIXTURE');downloads++;return new Response(value,{headers:{'Content-Type':'image/png'}});};
 const paths=createAppPaths(path.join(temporary,'pro-data')),db=new XinyingDatabase(paths.databasePath),core=new XinyingService(db,paths);
 const stamp=new Date().toISOString(),url='https://blueaivideo.com/avpAgent?projectId=remote-project&sessionId=image-session';
 core.syncPlatformCatalog({workspaces:[{id:'space',name:'隔离空间',kind:'personal',description:'',available:true,isCurrent:true,sortOrder:0,lastSeenAt:stamp}],projects:[{id:'catalog',workspaceId:'space',name:'官方生图验收',shortId:'fixture',remoteId:'remote-project',homeUrl:url,available:true,isCurrent:true,sortOrder:0,lastSeenAt:stamp}],currentWorkspaceId:'space',currentProjectId:'catalog',customerOptions:[],creationTypeOptions:[],syncedAt:stamp});
 const project=core.createProject({name:'官方生图验收',prompt:'工作台原草稿',platformWorkspaceId:'space',platformProjectId:'catalog',platformUrl:url,
  modelName:'GPT Image 2.5 Flare',mode:'image-generation',aspectRatio:'16:9',resolution:'2K',networkEnabled:false,autoPortraitAudit:true,smartBalance:false,duration:5,videoFormat:'mov',imageBackground:'opaque'});
 const store=new AiStore(db,{available:()=>false,encrypt:x=>x,decrypt:x=>x}),ai=new AiDirectorService(store,new AiRuntime(path.join(temporary,'private-ai')),undefined,core);
 const id=store.create(project.id).conversation.id;
 const choices=store.ensureGenerationModels(id);
 store.setGenerationModels(id,{...choices.generationModels,imageModel:'GPT Image 2.5 Flare'},choices.generationModelsRevision);
 const prompt='  产品摄影，保留金属纹理与完整中文原文。\\n不改写提示词，不上传、不调用模型。';
 ai.generationPlans.save(id,{prompt,count:3,materials:[],settings:{mode:'image-generation',imageBackground:'transparent'}},0);
 const context={context_ref:'fixture-context',project_id:'remote-project',avp_session_id:'image-session',mode:'capability'};
 let creates=0,queries=0,dialogs=0,allow=false;const bodies=[];
 // A simulated future audit contract exercises ordered upload only. It is not
 // evidence that the live official image API currently supports this field.
 const fields=Object.fromEntries(['model_variant','prompt','aspect','resolution','image','image_generation_numbers','auto_portrait_audit','background_color'].map(key=>[key,{}]));
 const model={model_name:'GPT Image 2.5 Flare',model_variant:'gpt-image-2.5-flare:txt2img',agent_schema:{input_slots:[{slot:'prompt',required:true,max_length:32000},{slot:'image',required:false,max_count:16}],params:{aspect:{options:['auto','16:9','9:16','1:1']},resolution:{options:['2K']},background_color:{supported:true,options:['transparent','opaque'],default:'opaque'},image_generation_numbers:{supported:true,options:[1,2,3,4],default:1}}},function_list:[{inner_task_type:'txt2img',inputConfig:{imageValidation:{maxSize:15,formats:['png','jpg','jpeg','webp']}},outputConfig:{toolList:[{type:'web_search',supported:false,default:false}],prompt_optimizer:{supported:false,default:null}}}]};
 model.function_list[0].outputConfig.auto_portrait_audit={supported:true};
 const transport={reset(){},async callTool(name,args={}){
  if(name==='get_current_context')return {active_context:context};
  if(name==='create_runtime_lease')return {lease_id:'fixture-only'};
  if(name==='blue_query_api_docs'&&args.api_code==='material_detail')return {data:{
   api_code:'material_detail',operation:'query',
   request_schema:{type:'object',required:['material_id'],properties:{material_id:{type:'integer',minimum:1}},additionalProperties:false},
   response_schema:{type:'object',required:['data'],properties:{data:{
    type:'object',required:['material_id','material_type'],properties:{material_id:{type:'integer',minimum:1},material_type:{type:'string',enum:['image']}}
   }}}
  }};
  if(name==='blue_exec_api'&&args.api_code==='material_detail')return {data:{material_id:args.body.material_id,material_type:'image'}};
  if(name==='blue_query_api_docs')return {data:{api_code:args.api_code,operation:args.api_code==='t2v_session_task_create'?'create':'query',request_schema:{properties:args.api_code==='model_list'?{select_tag_list:{}}:args.api_code==='task_detail'?{project_id:{},task_ids:{}}:fields}}};
  if(name==='blue_exec_api'&&args.api_code==='model_list'){if(JSON.stringify(args.body)!==JSON.stringify({select_tag_list:['图像生成']}))throw Error('Wrong image category');return {data:{models:[model]}};}
  if(name==='blue_exec_api'&&args.api_code==='t2v_session_task_create'){creates++;bodies.push(structuredClone(args.body));return {data:{id:800+creates,data:{base_task_id:900+creates,project_id:'remote-project'}}};}
  if(name==='blue_exec_api'&&args.api_code==='task_detail'){queries++;return {data:[{task_id:args.body.task_ids[0],event_id:args.body.task_ids[0]-100,status:'SUCCESS',artifacts:Object.keys(buffers).map(url=>({state:'ready',media_type:'image',url:url+'?task='+args.body.task_ids[0]}))}]};}
  throw Error('Unexpected fixture API '+name+' '+args.api_code);
 }};
 const official=new OfficialMcpService(core,{store:{available:()=>true,read:()=>({clientId:'fixture-client'})},connecting:false},{available:async()=>true,upload:async file=>{const id=600+uploads.length;uploads.push({id,file,hash:require('node:crypto').createHash('sha256').update(fs.readFileSync(file)).digest('hex')});return id;},install:()=>{throw Error('NO INSTALL');}},transport,job=>ai.generationSubmissions.assertJobAllowed(job));
 const worker=new JobWorker(core,official,job=>ai.generationSubmissions.assertJobAllowed(job));
 ai.configureGenerationExecution(core,{ensureAppReady:async()=>({ready:true}),timeoutMs:10000,sleep:async()=>{await worker.processQueue();}});
 const window=new BrowserWindow({width:1440,height:1000,show:false,webPreferences:{preload:path.join(root,'dist-electron/main/preload.js'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
 dialog.showMessageBox=async(_window,options)=>{
  if(options.defaultId!==0||options.cancelId!==0||!['确认心影生成（可能扣费）','确认图片重新编辑（可能扣费）'].includes(options.title))throw Error('Unexpected native confirmation');
  if(!options.detail.includes('图片生成')||!options.detail.includes('独立任务数')||options.detail.includes('5 秒')||options.detail.includes('mov'))throw Error('Image confirmation misrepresents video settings/count');
  if(!options.detail.includes(options.title==='确认心影生成（可能扣费）'?'图片背景：透明背景':'图片背景：不透明'))throw Error('Image confirmation dropped explicit background');
  dialogs++;return {response:allow?1:0};
 };
 const exports=path.join(temporary,'exports');fs.mkdirSync(exports);
 dialog.showOpenDialog=async(_window,options)=>{if(options.title.includes('参考图')||['添加重新编辑参考素材','替换参考素材（保留当前位置）'].includes(options.title)){const selected=referencePick;referencePick=[];return {canceled:!selected.length,filePaths:selected.map(name=>referenceFiles[name])};}if(!options.title.includes('保存文件夹'))throw Error('Unexpected folder dialog');return {canceled:false,filePaths:[exports]};};
 const idle={phase:'idle',label:'',detail:'',pendingCount:0,current:null,total:null,startedAt:null};
 registerIpcHandlers(window,core,{getAutomationState:()=>idle,withAutomationViewport:action=>action()},{},worker,{});
 // Read the real catalog projection against this fixture-only transport.
 ipcMain.removeHandler(IPC.generationCapabilities);ipcMain.handle(IPC.generationCapabilities,(_event,mode)=>official.generationCapabilities(mode));
 registerAiIpc(window,ai);ipcMain.handle(IPC.updateState,()=>({status:'unsupported',currentVersion:'fixture',message:'隔离验收'}));
 protocol.handle('xinying-media',request=>{const file=new URL(request.url).searchParams.get('path');if(!file||!path.resolve(file).startsWith(path.resolve(temporary)+path.sep))return new Response(null,{status:403});return new Response(fs.readFileSync(file),{headers:{'Content-Type':'image/png'}});});
 globalThis.fixture={ai,allow:(value=true)=>{allow=value;},process:()=>worker.processQueue(),refresh:async()=>{await worker.refreshGenerationJobs();},stats:()=>({creates,queries,dialogs,downloads,bodies,prompt,project:core.getProject(project.id),submission:ai.generationSubmissions.latest(id),jobs:core.listJobsByKind('generation'),results:core.listResults(project.id),exports:fs.readdirSync(exports).map(name=>path.join(exports,name)),expected:Object.entries(buffers).map(([url,data])=>({url,sha:require('node:crypto').createHash('sha256').update(data).digest('hex')}))}),shutdown:async()=>{await ai.shutdown();db.close();}};
 globalThis.fixture.background=async()=>{for(const job of core.listJobsByKindAndStatus('generation','running'))core.updateJob(job.id,{lastCheckedAt:new Date(Date.now()-20000).toISOString()});await worker.monitorRunning();};
 // CDP evaluation can interrupt V8 while better-sqlite3 is materializing a
 // result array. Sample on the normal event loop, never re-enter that query.
 const sampleStats=globalThis.fixture.stats;
 globalThis.fixture.stats=()=>new Promise((resolve,reject)=>setImmediate(()=>{try{resolve(sampleStats());}catch(error){reject(error);}}));
 for(const name of ['background','refresh','process']){
  const action=globalThis.fixture[name];
  globalThis.fixture[name]=()=>new Promise((resolve,reject)=>setImmediate(()=>{Promise.resolve().then(()=>action()).then(resolve,reject);}));
 }
 globalThis.fixture.pickReferences=names=>{referencePick=names;};
 globalThis.fixture.uploads=()=>uploads;
 await window.loadFile(path.join(root,'dist/index.html'));
});
app.on('window-all-closed',()=>app.quit());
`);
let app, page;
try {
  new Script(fs.readFileSync(entry, "utf8"), { filename: entry });
  app = await electron.launch({ args: [entry], cwd: root, timeout: 30_000, env: { ...process.env, XINYING_DISABLE_AUTO_UPDATE: "1" } });
  page = await app.firstWindow(); page.setDefaultTimeout(15_000);
  const errors = []; page.on("pageerror", error => errors.push(error.message));
  await page.getByRole("button", { name: "更多", exact: true }).click();
  await page.getByRole("button", { name: "AI 导演", exact: true }).click();
  await page.getByRole("textbox", { name: "生成方案提示词", exact: true }).waitFor();
  const plan = page.getByRole("region", { name: "可编辑生成方案" });
  assert.equal(await page.getByLabel("生图模型", { exact: true }).inputValue(), "GPT Image 2.5 Flare");
  assert.ok((await plan.locator('.studio-model-picker').innerText()).includes('GPT Image 2.5 Flare'));
  assert.equal(await plan.getByLabel("图片背景", { exact: true }).inputValue(), "transparent");
  assert.equal(await plan.getByText("生成声音", { exact: true }).count(), 0);
  const screenshots = []; fs.mkdirSync(path.join(root, "test-results"), { recursive: true });
  for (const [width, height] of [[1440, 1000], [1200, 900], [1120, 760]]) {
    await page.setViewportSize({ width, height });
    await plan.getByLabel("图片背景", { exact: true }).evaluate(node => node.scrollIntoView({ block: "center", behavior: "instant" }));
    const metrics = await page.locator(".ai-plan-sidebar").evaluate(node => ({ width: node.clientWidth, scrollWidth: node.scrollWidth }));
    assert.ok(metrics.scrollWidth <= metrics.width + 2, `Image parameters overflow at ${width}`);
    const backgroundBox = await plan.getByLabel("图片背景", { exact: true }).boundingBox();
    const actionBox = await plan.locator(".ai-plan-actions").boundingBox();
    const sidebarBox = await page.locator(".ai-plan-sidebar").boundingBox();
    assert.ok(backgroundBox && actionBox && sidebarBox && backgroundBox.y >= sidebarBox.y && backgroundBox.y + backgroundBox.height <= actionBox.y, `Background selector must be reachable without the sticky actions covering it at ${width}`);
    for (const theme of ["light", "dark"]) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; document.documentElement.style.colorScheme = theme; }, theme);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const output = path.join(root, "test-results", `ai-image-plan-${width}-${theme}.png`);
      await page.screenshot({ path: output, animations: "disabled" }); screenshots.push(output);
    }
  }
  await plan.getByRole("button", { name: "确认生成", exact: true }).click();
  await plan.getByRole("alert").filter({ hasText: "已取消生成" }).waitFor();
  assert.equal((await app.evaluate(() => globalThis.fixture.stats())).creates, 0);
  await app.evaluate(() => globalThis.fixture.allow());
  await plan.getByRole("button", { name: "确认生成", exact: true }).click();
  const status = page.getByRole("region", { name: "心影提交状态" });
  await status.getByText("已提交心影", { exact: true }).waitFor();
  let state = await app.evaluate(() => globalThis.fixture.stats());
  assert.equal(state.creates, 3); assert.equal(state.queries, 0); assert.equal(state.downloads, 0);
  assert.equal(state.dialogs, 2); assert.equal(state.submission.successBoundary, "heart-generating");
  assert.ok(state.bodies.every(body => body.prompt === state.prompt && body.background_color === "transparent" && body.image_generation_numbers === 1 && !["duration", "generateAudio", "output_format"].some(key => key in body)));
  assert.ok(state.jobs.every(job => job.status === "running" && job.parameters.autoPortraitAudit === true));
  await page.reload();
  await page.getByRole("button", { name: "更多", exact: true }).click();
  await page.getByRole("button", { name: "AI 导演", exact: true }).click();
  await status.getByText("已提交心影", { exact: true }).waitFor();
  assert.equal((await app.evaluate(() => globalThis.fixture.stats())).creates, 3);
  // The low-priority monitor runs independently after the AI has finished;
  // one owned task per tick enters the library without a download or model.
  await app.evaluate(() => globalThis.fixture.background());
  state = await app.evaluate(() => globalThis.fixture.stats());
  assert.equal(state.queries, 1); assert.equal(state.results.length, 2); assert.equal(state.downloads, 0);
  assert.equal(state.submission.status, "submitted"); assert.equal(state.submission.successBoundary, "heart-generating");
  // Explicit refresh may collect the remaining jobs without creating any.
  await app.evaluate(() => globalThis.fixture.refresh());
  state = await app.evaluate(() => globalThis.fixture.stats());
  assert.equal(state.queries, 3); assert.equal(state.results.length, 6); assert.equal(state.downloads, 0);
  assert.ok(state.results.every(result => result.mediaKind === "image"));
  await page.getByRole("button", { name: "结果库", exact: true }).click();
  await page.locator(".result-card").first().waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.result-card').length === 6);
  assert.equal(await page.locator(".result-card").count(), 6);
  await page.getByRole("button", { name: "全选当前分类", exact: true }).click();
  await page.getByRole("button", { name: "批量下载原片", exact: true }).click();
  await page.getByText("已保存 6 个原片", { exact: true }).waitFor();
  state = await app.evaluate(() => globalThis.fixture.stats());
  assert.equal(state.exports.length, 6); assert.equal(state.downloads, 6); assert.equal(state.creates, 3);
  const allowedHashes = new Set(state.expected.map(item => item.sha));
  for (const file of state.exports) assert.ok(allowedHashes.has(crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")), "Must export a full original fixture, not a preview");
  for (const file of state.exports) assert.equal((await sharp(file).metadata()).hasAlpha, true, "Original PNG alpha must survive export");
  assert.equal(new Set(state.exports.map(file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"))).size, 2);
  // Cached full originals now display through the same production media URL path.
  await page.locator(".result-card").first().click();
  const viewer = page.getByRole("dialog", { name: "结果详情" });
  await viewer.waitFor();
  await page.waitForFunction(() => { const image = document.querySelector(".result-viewer-stage > img"); return image?.naturalWidth > 0; });
  assert.equal(await viewer.locator("video").count(), 0);
  const parameters = await viewer.locator(".result-parameter-chips").innerText();
  assert.ok(!/秒|有声|无声|MOV|MP4/.test(parameters), "Image result must not claim video settings");
  assert.ok(parameters.includes("背景：透明背景（含透明通道）"), "Read-only result details must retain the original explicit background");
  const box = await viewer.boundingBox(); assert.ok(box.y >= 0 && box.y + box.height <= 760, "Original-image viewer must fit the current window");
  assert.ok(await viewer.locator(".result-parameter-chips span").evaluateAll(nodes => nodes.every(node => parseFloat(getComputedStyle(node).fontSize) >= 12)), "Result parameters must not use tiny unreadable badges");
  for (const theme of ["light", "dark"]) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; document.documentElement.style.colorScheme = theme; }, theme);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const viewerShot = path.join(root, theme === "light" ? "test-results/ai-image-original-viewer.png" : "test-results/ai-image-original-viewer-dark.png");
    await page.screenshot({ path: viewerShot, animations: "disabled" }); screenshots.push(viewerShot);
  }
  const originalWorkbench = state.project;
  await viewer.getByRole("button", { name: "复用并编辑", exact: true }).click();
  const editedPrompt = "  修改后的独立图片任务，保留原审核。@图1 与 @图2\n";
  await viewer.getByRole("textbox", { name: "重新编辑提示词", exact: true }).fill(editedPrompt);
  const editor = viewer.getByRole("group", { name: "重新编辑参数" });
  assert.equal(await editor.getByLabel("图片模型", { exact: true }).inputValue(), "GPT Image 2.5 Flare");
  assert.equal(await editor.getByLabel("图片背景", { exact: true }).inputValue(), "transparent");
  assert.equal(await editor.getByLabel("自动图片人像审核", { exact: true }).count(), 0);
  assert.equal(await editor.getByText("生成声音", { exact: true }).count(), 0);
  assert.equal(await editor.getByText("时长（秒）", { exact: true }).count(), 0);
  assert.equal(await editor.getByText("视频格式", { exact: true }).count(), 0);
  assert.equal(await editor.getByText("样片模式", { exact: true }).count(), 0);
  await editor.getByLabel("比例", { exact: true }).selectOption("9:16");
  await editor.getByLabel("独立任务数", { exact: true }).fill("2");
  // Switching image models must not silently toggle audit or network settings.
  await editor.getByLabel("图片模型", { exact: true }).selectOption("Seedream 5.5");
  assert.equal(await editor.getByLabel("自动图片人像审核", { exact: true }).count(), 0);
  await editor.getByLabel("图片模型", { exact: true }).selectOption("GPT Image 2 稳定版");
  assert.equal(await editor.getByLabel("图片背景", { exact: true }).inputValue(), "transparent");
  // isDisabled follows the surrounding label to its select; inspect the actual
  // native option instead. The select must stay usable for an explicit reset.
  assert.deepEqual(await editor.getByLabel("图片背景", { exact: true }).evaluate(node => [...node.options].map(option => ({ value: option.value, disabled: option.disabled }))), [
    { value: "transparent", disabled: true }, { value: "default", disabled: false },
  ]);
  await editor.getByLabel("图片模型", { exact: true }).selectOption("GPT Image 2.5 Flare");
  await editor.getByLabel("图片背景", { exact: true }).selectOption("opaque");
  const originalResultId=await page.locator('.result-card').first().getAttribute('data-drag-select-id');
  await app.evaluate(()=>globalThis.fixture.pickReferences(['ref-a','ref-b','ref-c']));
  await viewer.getByRole('button',{name:'添加参考图',exact:true}).click();
  const referenceList=viewer.getByRole('list',{name:'重新编辑参考图顺序'});
  await referenceList.getByText('ref-c.png',{exact:true}).waitFor();
  await app.evaluate(()=>globalThis.fixture.pickReferences(['ref-d']));
  await viewer.getByRole('button',{name:'替换参考图 2',exact:true}).click();
  await referenceList.getByText('ref-d.png',{exact:true}).waitFor();
  assert.deepEqual(await referenceList.locator('li small').allTextContents(),['ref-a.png','ref-d.png','ref-c.png']);
  // Real keyboard drag, not a direct call to a reorder setter. Arrow handling
  // must not navigate the surrounding result viewer.
  const drag=viewer.getByRole('button',{name:'拖动参考图 2',exact:true});
  await drag.focus();await drag.press('Space');
  await referenceList.locator('.is-dragging').waitFor();
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  await drag.press('ArrowUp');
  await page.waitForFunction(()=>document.querySelector('.image-edit-reference.is-dragging')?.style.transform.includes('-'));
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  await drag.press('Space');
  await page.waitForFunction(()=>document.querySelector('.image-edit-reference-name small')?.textContent==='ref-d.png');
  await referenceList.evaluate(node=>node.scrollIntoView({block:'start',behavior:'instant'}));
  const firstHandle=await viewer.getByRole('button',{name:'拖动参考图 1',exact:true}).boundingBox();
  const secondHandle=await viewer.getByRole('button',{name:'拖动参考图 2',exact:true}).boundingBox();
  assert.ok(firstHandle&&secondHandle);
  await page.mouse.move(firstHandle.x+firstHandle.width/2,firstHandle.y+firstHandle.height/2);await page.mouse.down();
  await page.mouse.move(firstHandle.x+firstHandle.width/2+8,firstHandle.y+firstHandle.height/2,{steps:2});
  await page.mouse.move(secondHandle.x+secondHandle.width/2,secondHandle.y+secondHandle.height/2,{steps:12});
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));await page.mouse.up();
  await page.waitForFunction(()=>document.querySelector('.image-edit-reference-name small')?.textContent==='ref-a.png');
  // dnd-kit intentionally suppresses the immediate post-drag click for 50 ms.
  await page.waitForTimeout(80);
  await viewer.getByRole('button',{name:'上移参考图 2',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('.image-edit-reference-name small')?.textContent==='ref-d.png');
  await viewer.getByRole('button',{name:'移除参考图 3',exact:true}).click();
  assert.deepEqual(await referenceList.locator('li small').allTextContents(),['ref-d.png','ref-a.png']);
  const persistedEdit=await page.evaluate(()=>Object.entries(localStorage).find(([key])=>key.startsWith('xinying:result-image-edit:v1:')));
  assert.ok(persistedEdit);assert.ok(!persistedEdit[1].includes('filePath'),'Draft stores opaque IDs, not renderer-picked paths');
  await page.reload();
  await page.getByRole('button',{name:'结果库',exact:true}).click();
  await page.locator('.result-card[data-drag-select-id="'+originalResultId+'"]').click();
  await viewer.getByRole('button',{name:'复用并编辑',exact:true}).click();
  await viewer.getByRole('button',{name:'添加参考图',exact:true}).waitFor({state:'visible'});
  await referenceList.getByText('ref-d.png',{exact:true}).waitFor();
  assert.deepEqual(await referenceList.locator('li small').allTextContents(),['ref-d.png','ref-a.png']);
  assert.equal(await viewer.getByRole('textbox',{name:'重新编辑提示词',exact:true}).inputValue(),editedPrompt);
  assert.equal(await editor.getByLabel('独立任务数',{exact:true}).inputValue(),'2');
  assert.equal(await editor.getByLabel('图片背景',{exact:true}).inputValue(),'opaque');
  assert.deepEqual(await page.evaluate(()=>Object.entries(localStorage).find(([key])=>key.startsWith('xinying:result-image-edit:v1:'))),persistedEdit);
  assert.equal((await app.evaluate(()=>globalThis.fixture.stats())).creates,3);
  for(const theme of ['light','dark']){
    await page.evaluate(theme=>{document.documentElement.dataset.theme=theme;document.documentElement.style.colorScheme=theme;},theme);
    await referenceList.evaluate(node=>node.scrollIntoView({block:'center',behavior:'instant'}));
    const file=path.join(root,'test-results','ai-image-reference-edit-'+theme+'.png');await page.screenshot({path:file,animations:'disabled'});screenshots.push(file);
  }
  for (const [width, height] of [[1440, 1000], [1200, 900], [1120, 760]]) {
    await page.setViewportSize({ width, height });
    for (const theme of ["light", "dark"]) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; document.documentElement.style.colorScheme = theme; }, theme);
      await editor.evaluate(node => node.scrollIntoView({ block: "center", behavior: "instant" }));
      const metrics = await editor.evaluate(node => ({ width: node.clientWidth, scrollWidth: node.scrollWidth }));
      assert.ok(metrics.scrollWidth <= metrics.width + 2, `Image re-edit overflows at ${width}`);
      const output = path.join(root, "test-results", `ai-image-reedit-${width}-${theme}.png`);
      await page.screenshot({ path: output, animations: "disabled" }); screenshots.push(output);
    }
  }
  await viewer.getByLabel('确认素材引用',{exact:true}).check();
  await app.evaluate(() => globalThis.fixture.allow(false));
  await viewer.getByRole("button", { name: "提交生成 2 条", exact: true }).click();
  await viewer.getByRole("alert").filter({ hasText: "已取消图片重新编辑" }).waitFor();
  state = await app.evaluate(() => globalThis.fixture.stats());
  assert.equal(state.jobs.length, 3); assert.equal(state.creates, 3); assert.deepEqual(state.project, originalWorkbench);
  assert.equal(await viewer.getByRole("textbox", { name: "重新编辑提示词", exact: true }).inputValue(), editedPrompt);
  await app.evaluate(() => globalThis.fixture.allow());
  await viewer.getByRole("button", { name: "提交生成 2 条", exact: true }).click();
  await viewer.waitFor({ state: "hidden" });
  state = await app.evaluate(() => globalThis.fixture.stats());
  const reusedJobs = state.jobs.filter(job => String(job.parameters.directorRunKey).startsWith("image-result-reuse:"));
  assert.equal(reusedJobs.length, 2); assert.equal(state.creates, 3); assert.equal(state.dialogs, 4);
  assert.ok(reusedJobs.every(job => !job.platformTaskId && !job.parameters.officialReceipt && !job.parameters.officialAttempt && job.parameters.autoPortraitAudit === true));
  await app.evaluate(async () => { await globalThis.fixture.process(); await globalThis.fixture.process(); });
  state = await app.evaluate(() => globalThis.fixture.stats());
  assert.equal(state.creates, 5); assert.equal(state.queries, 3); assert.equal(state.downloads, 6);
  assert.deepEqual(state.bodies.slice(3), [1, 2].map(() => ({ model_variant: "gpt-image-2.5-flare:txt2img", prompt: editedPrompt, background_color: "opaque", aspect: "9:16", resolution: "2K", image_generation_numbers: 1,auto_portrait_audit:true,image:[{material_id:600},{material_id:601}] })));
  const uploaded=await app.evaluate(()=>globalThis.fixture.uploads());assert.equal(uploaded.length,2,'Second take must reuse the uploaded materials');
  assert.deepEqual(reusedJobs[0].references.map(ref=>ref.name),['ref-d.png','ref-a.png']);
  assert.deepEqual(uploaded.map(item=>item.hash),reusedJobs[0].references.map(ref=>ref.sha256));
  assert.ok(reusedJobs.every(job=>job.references.every(ref=>fs.existsSync(ref.filePath))),'Removing edit cache must not remove queued job copies');
  assert.ok(state.jobs.filter(job => reusedJobs.some(old => old.id === job.id)).every(job => job.status === "running" && !["official:901", "official:902", "official:903"].includes(job.platformTaskId)));
  assert.deepEqual(state.project, originalWorkbench);
  // Closing a viewer restores the source card with a smooth scroll. Let that
  // real scroll finish before expanding the intentionally collapsing tab bar.
  await page.evaluate(async () => {
    const content = document.querySelector(".page-content"); let last = content.scrollTop, stable = 0;
    for (let frames = 0; frames < 180 && stable < 12; frames++) {
      await new Promise(requestAnimationFrame); const current = content.scrollTop;
      stable = Math.abs(current - last) < .5 ? stable + 1 : 0; last = current;
    }
    if (stable < 12) throw Error("Source-card scroll did not settle");
  });
  if (await page.locator(".global-tabbar.compact").count()) await page.getByRole("button", { name: "结果库", exact: true }).click();
  await page.getByRole("button", { name: "生成工作台", exact: true }).click();
  await page.getByRole("heading", { name: "生成工作台", exact: true }).waitFor();
  assert.equal(await page.getByLabel("图片模型", { exact: true }).inputValue(), "GPT Image 2.5 Flare");
  assert.equal(await page.getByLabel("图片背景", { exact: true }).inputValue(), "transparent");
  assert.equal(await page.getByRole("textbox", { name: "导演提示词", exact: true }).inputValue(), state.prompt);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ verified: ["production renderer/preload/trusted IPC/core/official service/shared worker", "image controls at three desktop sizes and both themes", "native cancel-default paid confirmation", "exact prompt/model/audit/background and independent task count", "no video-only parameters or video-browser fallback", "three image receipts with heart-generating stop and reload persistence", "independent low-priority background result query after the AI stops", "task_detail and explicit refresh into six original images", "production batch download preserves distinct original hashes and PNG alpha", "image viewer retains explicit background and fits minimum window with no video player", "image result re-edit at three desktop sizes and both themes", "cancel keeps editing and creates no job", "image model change preserves audit and retains incompatible background until explicit choice", "transparent original becomes opaque only on explicit re-edit choice and survives reload", "two independent re-edit receipts, never inherited old receipts", "unchanged original workbench and transparent background after re-edit"], screenshots, creates: state.creates, queries: state.queries, liveApiVerified: false, liveGenerationVerified: false }, null, 2));
} catch (error) {
  if (page && !page.isClosed()) {
    await page.screenshot({ path: path.join(root, "test-results/ai-image-failure.png"), animations: "disabled" }).catch(() => undefined);
    console.error(await page.locator(".global-tabbar, .result-viewer-backdrop").evaluateAll(nodes => nodes.map(node => ({ text: node.textContent?.slice(0, 180), ariaHidden: node.getAttribute("aria-hidden"), html: node.outerHTML.slice(0, 400) }))));
  }
  throw error;
} finally {
  if (app) { try { await app.evaluate(async () => { await globalThis.fixture?.shutdown(); }); } catch {} await app.close(); }
  const resolved = path.resolve(temporary);
  if (path.dirname(resolved) !== path.resolve(os.tmpdir()) || !path.basename(resolved).startsWith("xinying-ai-image-ui-")) throw new Error("Unsafe fixture cleanup path");
  fs.rmSync(resolved, { recursive: true, force: true });
}
