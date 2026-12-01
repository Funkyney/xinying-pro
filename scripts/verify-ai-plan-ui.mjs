import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { _electron as electron } from "playwright-core";

// Dedicated isolated main, production renderer/preload/IPC/core. Keep every
// database, optional external integration and browser inside fixture profiles.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-plan-ui-"));
const content = path.join(temporary, "content"); fs.mkdirSync(content);
fs.writeFileSync(path.join(content, "导演脚本.md"), "原始镜头\n产品在窗边，保持素材编号。\n");
await sharp({ create: { width: 240, height: 360, channels: 3, background: "#427c91" } }).png().toFile(path.join(content, "second.png"));
await sharp({ create: { width: 360, height: 240, channels: 3, background: "#b48e67" } }).png().toFile(path.join(content, "first.png"));
const entry = path.join(temporary, "fixture.cjs");
fs.writeFileSync(entry, `
const {app,BrowserWindow,dialog,ipcMain,protocol,session,shell}=require('electron');
const fs=require('node:fs'); const path=require('node:path');
const root=${JSON.stringify(root)},temporary=${JSON.stringify(temporary)},content=${JSON.stringify(content)};
const {createAppPaths}=require(path.join(root,'dist-electron/core/paths.js'));
const {XinyingDatabase}=require(path.join(root,'dist-electron/core/database.js'));
const {XinyingService}=require(path.join(root,'dist-electron/core/service.js'));
const {AiStore}=require(path.join(root,'dist-electron/main/ai/store.js'));
const {AiRuntime}=require(path.join(root,'dist-electron/main/ai/runtime.js'));
const {AiDirectorService}=require(path.join(root,'dist-electron/main/ai/service.js'));
const {AiDarwinPythonRuntime}=require(path.join(root,'dist-electron/main/ai/darwin-python-runtime.js'));
const {registerAiIpc}=require(path.join(root,'dist-electron/main/ai/ipc.js'));
const {projectGenerationTarget}=require(path.join(root,'dist-electron/main/ai/generation-target.js'));
const {JobWorker}=require(path.join(root,'dist-electron/main/job-worker.js'));
const {registerIpcHandlers}=require(path.join(root,'dist-electron/main/ipc-handlers.js'));
const {CodexExtensionManager}=require(path.join(root,'dist-electron/main/codex-extension.js'));
const {IPC}=require(path.join(root,'dist-electron/shared/ipc.js'));
app.setPath('userData',path.join(temporary,'profile'));
protocol.registerSchemesAsPrivileged([{scheme:'xinying-media',privileges:{standard:true,secure:true,supportFetchAPI:true}}]);
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest((details,callback)=>callback({cancel:/^https?:/.test(details.url)}));
 const paths=createAppPaths(path.join(temporary,'pro-data')),db=new XinyingDatabase(paths.databasePath),core=new XinyingService(db,paths);
 const extensionHome=path.join(temporary,'synthetic-external-codex'),extensionBundle=path.join(temporary,'synthetic-extension-bundle');
 fs.mkdirSync(extensionBundle);fs.writeFileSync(path.join(extensionBundle,'SKILL.md'),'---\\nname: xinying-pro-generate\\ndescription: Synthetic optional integration fixture\\n---\\n');
 const extensionOptions={appVersion:'fixture.old',appExecutable:process.execPath,cliEntry:path.join(root,'dist-electron/cli/index.js'),mcpEntry:path.join(root,'dist-electron/mcp/server.mjs'),bundledSkillPath:extensionBundle,codexHome:extensionHome};
 await new CodexExtensionManager(extensionOptions).install();
 fs.writeFileSync(path.join(extensionHome,'auth.json'),'synthetic-not-a-real-account');fs.mkdirSync(path.join(extensionHome,'sessions'));fs.writeFileSync(path.join(extensionHome,'sessions','fixture.jsonl'),'synthetic-history');
 const extension=new CodexExtensionManager({...extensionOptions,appVersion:'fixture.new'});
 globalThis.extensionFixture={snapshot:()=>['config.toml','skills/xinying-pro-generate/SKILL.md','skills/xinying-pro-generate/.xinying-pro-managed.json','auth.json','sessions/fixture.jsonl'].map(file=>[file,fs.readFileSync(path.join(extensionHome,file),'utf8')])};
 const stamp=new Date().toISOString();
 core.syncPlatformCatalog({workspaces:[{id:'space',name:'本地验收空间',kind:'personal',description:'',available:true,isCurrent:true,sortOrder:0,lastSeenAt:stamp}],projects:[{id:'catalog',workspaceId:'space',name:'AI导演方案验收',shortId:'fixture',remoteId:'remote-project',homeUrl:'https://blueaivideo.com/home?projectId=remote-project',available:true,isCurrent:true,sortOrder:0,lastSeenAt:stamp}],currentWorkspaceId:'space',currentProjectId:'catalog',customerOptions:[],creationTypeOptions:[],syncedAt:stamp});
 const project=core.createProject({name:'AI导演方案验收',prompt:'原工作台草稿',platformWorkspaceId:'space',platformProjectId:'catalog',platformUrl:'https://blueaivideo.com/agentlab?projectId=remote-project&sessionId=official-session'});
 const store=new AiStore(db,{available:()=>false,encrypt:value=>value,decrypt:value=>value});
 const privateAi=path.join(temporary,'private-ai');fs.mkdirSync(privateAi,{mode:0o700});
 const fixtureCache=path.join(privateAi,'python-runtime-cache');const fixtureCacheBin=path.join(fixtureCache,'20261124/darwin-arm64/python/bin');
 fs.mkdirSync(fixtureCacheBin,{recursive:true,mode:0o700});fs.writeFileSync(path.join(fixtureCacheBin,'fixture.bin'),'synthetic runtime data, never execute');
 const fixtureStage=path.join(fixtureCache,'20261124/.darwin-x64-staging-abc123');fs.mkdirSync(fixtureStage,{mode:0o700});fs.writeFileSync(path.join(fixtureStage,'fixture.tmp'),'partial');
 const pythonManager=new AiDarwinPythonRuntime(privateAi,{arch:'arm64',archiveRoot:path.join(temporary,'missing-archives')});
 const ai=new AiDirectorService(store,new AiRuntime(privateAi),undefined,core,pythonManager);
 const id=store.create(project.id).conversation.id; store.update(id,{title:'宣传片 · 参考图与镜头讨论'});
 ai.workspace.grant(id,{root:content,mode:'workspace-write',cloudAnalysis:false,platformUpload:false});
 const plan=ai.generationPlans.save(id,{prompt:'  @图1 产品，@图2 空间。\\n保留顺序和提示词原文。\\n',count:3,materials:[{kind:'file',path:path.join(content,'second.png')},{kind:'file',path:path.join(content,'first.png')}]},0);
 store.saveMessage({id:require('node:crypto').randomUUID(),conversationId:id,role:'assistant',text:'本地方案已整理好。可以调整素材顺序与参数，再确认填入工作台；尚未上传或提交生成。',status:'completed',createdAt:stamp});
 for(let i=0;i<16;i++)store.saveMessage({id:require('node:crypto').randomUUID(),conversationId:id,role:i%2?'assistant':'user',text:i%2?'保留产品与空间的参考顺序。方案中可以继续修改；没有上传或提交任务。':'镜头讨论 '+(i+1)+'：保持主体身份与镜头连续性，先整理生成方案。',status:'completed',createdAt:new Date(Date.now()+i+1).toISOString()});
 const idle={phase:'idle',label:'',detail:'',pendingCount:0,current:null,total:null,startedAt:null};
 const platform={getAutomationState:()=>idle,withAutomationViewport:action=>action()};
 const adapter={sessionState:async()=>({status:'logged-in',accountLabel:'隔离验收',checkedAt:stamp}),listPlatformConversations:async()=>[{id:'official-session',projectId:'catalog',title:'主片 · 当前会话',isCurrent:true,updatedAt:stamp}]};
 let targetOpens=0,targetReads=0,targetDialogs=0,approveTarget=false,failTargetCreation=false;
 ai.generationTargets.configure({cachedConversations:()=>[{id:'fixture-second-session',projectId:'catalog',title:'官方 MCP 缓存会话',isCurrent:false,updatedAt:stamp}],conversations:async()=>{targetReads++;return [{id:'fixture-second-session',projectId:'catalog',title:'上一轮的镜头修改',isCurrent:false,updatedAt:stamp}];},open:async(project,sessionId)=>{targetOpens++;if(!sessionId&&failTargetCreation){failTargetCreation=false;throw Error('fixture new-session receipt lost');}const url=new URL(project.platformUrl);url.searchParams.set('sessionId',sessionId||'fixture-new-session');return projectGenerationTarget({...project,platformUrl:url.toString()});}});
 let submissions=0,dialogs=0,generationDialogs=0,fakeDispatches=0,approveGeneration=false,textDialogs=0,approveText=true,fileDialogs=0,approveFiles=false;
 const fixtureRecycle=path.join(temporary,'fixture-recycle');fs.mkdirSync(fixtureRecycle);
 let cacheDialogs=0,cacheRecycles=0,approveCache=false;
 shell.trashItem=async file=>{if(file===fixtureCache){cacheRecycles++;fs.renameSync(file,path.join(fixtureRecycle,'python-runtime-cache'));return;}if(path.dirname(file)!==content)throw Error('Trash must stay in fixture');fs.renameSync(file,path.join(fixtureRecycle,path.basename(file)));};
 const fakeOfficial={submitIfSupported:async job=>{fakeDispatches++;core.recordJobExecutionState(job.id,{executionEngine:'official-mcp'});return {status:'running',platformTaskId:'official:isolated-'+job.id,message:'Fixture receipt only; no network'};},inspect:async()=>{throw Error('Result polling must not occur');}};
 const fakeWorker=new JobWorker(core,{},action=>action(),undefined,null,fakeOfficial,job=>ai.generationSubmissions.assertJobAllowed(job));
 ai.configureGenerationExecution(core,{ensureAppReady:async()=>({ready:true}),timeoutMs:10000,sleep:async()=>{await fakeWorker.processQueue();}});
 const window=new BrowserWindow({width:1440,height:1000,show:false,webPreferences:{preload:path.join(root,'dist-electron/main/preload.js'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
 dialog.showMessageBox=async(_window,options)=>{if(['选择心影会话','新建心影会话'].includes(options.title)){if(options.defaultId!==0||options.cancelId!==0)throw Error('Target must default to cancel');targetDialogs++;return {response:approveTarget?1:0,checkboxChecked:false};}if(options.title==='确认本地文件整理'){if(options.defaultId!==0||options.cancelId!==0)throw Error('Must default to cancel');fileDialogs++;return {response:approveFiles?1:0,checkboxChecked:false};}if(['确认修改本地文件','确认恢复文件副本'].includes(options.title)){textDialogs++;return {response:approveText?1:0,checkboxChecked:false};}if(options.title==='确认心影生成（可能扣费）'){generationDialogs++;return {response:approveGeneration?1:0,checkboxChecked:false};}if(options.title!=='填入生成工作台')throw Error('Unexpected native dialog');dialogs++;return {response:1,checkboxChecked:false};};
 registerIpcHandlers(window,core,platform,adapter,extension, {kick:()=>{submissions++;throw Error('NO SUBMISSION PERMITTED IN FIXTURE');}},{});
 registerAiIpc(window,ai);
 const originalMessageBox=dialog.showMessageBox;
 dialog.showMessageBox=async(target,options)=>{if(options.title!=='重置 Python 私有缓存')return originalMessageBox(target,options);if(options.defaultId!==0||options.cancelId!==0)throw Error('Cache confirmation must default to cancel');cacheDialogs++;return {response:approveCache?1:0};};
 globalThis.cacheFixture={stats:()=>({cacheDialogs,cacheRecycles,exists:fs.existsSync(fixtureCache),recycled:fs.existsSync(path.join(fixtureRecycle,'python-runtime-cache')),sourcePresent:fs.existsSync(path.join(content,'first.png'))}),approve:()=>{approveCache=true;}};
 const textPath=path.join(content,'导演脚本.md');
 dialog.showOpenDialog=async(_window,options)=>({canceled:false,filePaths:options.properties.includes('openDirectory')?[content]:[textPath,path.join(content,'first.png'),path.join(content,'second.png')]});
 await ai.workspace.editText(id,{path:textPath,text:'修改后的镜头\\n目标镜头：产品在窗边，保持素材编号。\\n',expectedVersion:ai.workspace.read(id,textPath).version});
 approveText=false;
 ipcMain.handle(IPC.updateState,()=>({status:'unsupported',currentVersion:'fixture',message:'隔离验收'}));
 protocol.handle('xinying-media',request=>{const file=new URL(request.url).searchParams.get('path');if(!file||!path.resolve(file).startsWith(path.resolve(temporary)+path.sep))return new Response(null,{status:403});return new Response(fs.readFileSync(file),{headers:{'Content-Type':'image/png'}});});
 globalThis.fixture={core,ai,id,projectId:project.id,stats:()=>({submissions,dialogs,jobs:core.listJobs().length}),textStats:()=>({textDialogs,text:fs.readFileSync(textPath,'utf8'),backups:ai.workspace.textBackups(id,textPath),grant:ai.store.getConversation(id).workspace}),allowTextRestore:()=>{approveText=true;},setTextApproval:value=>{approveText=value;},changeTextExternally:text=>fs.writeFileSync(textPath,text),fileStats:()=>({fileDialogs,operations:ai.workspace.fileOperations(id),entries:fs.readdirSync(content),recycled:fs.readdirSync(fixtureRecycle),grant:ai.store.getConversation(id).workspace}),allowFiles:()=>{approveFiles=true;},generationStats:()=>({generationDialogs,fakeDispatches}),targetStats:()=>({targetOpens,targetReads,targetDialogs,state:ai.generationTargets.state(id),project:core.getProject(project.id),references:core.listReferences(project.id).map(item=>item.name)}),allowTargets:()=>{approveTarget=true;},failNextCreation:()=>{failTargetCreation=true;},allowFakeGeneration:(approve=true)=>{approveGeneration=approve;ai.workspace.grant(id,{root:content,mode:'read-only',cloudAnalysis:false,platformUpload:true});}};
 globalThis.folderFixture={setup:()=>{const folder=path.join(content,'整目录素材');fs.mkdirSync(folder);fs.mkdirSync(path.join(folder,'空目录'));fs.mkdirSync(path.join(folder,'片段'));fs.writeFileSync(path.join(folder,'片段','ref.bin'),Buffer.from([0,255,12,4]));fs.writeFileSync(path.join(folder,'script.txt'),'fixture-exact-bytes');approveFiles=false;return {source:folder,copy:path.join(content,'目录副本'),renamed:path.join(content,'目录重命名'),moved:path.join(content,'素材备选','移动素材')};},stats:()=>({original:fs.existsSync(path.join(content,'整目录素材')),copy:fs.existsSync(path.join(content,'目录副本')),renamed:fs.existsSync(path.join(content,'目录重命名')),moved:fs.existsSync(path.join(content,'素材备选','移动素材')),movedBytes:fs.existsSync(path.join(content,'素材备选','移动素材','片段','ref.bin'))?[...fs.readFileSync(path.join(content,'素材备选','移动素材','片段','ref.bin'))]:null,empty:fs.existsSync(path.join(content,'素材备选','移动素材','空目录'))?fs.readdirSync(path.join(content,'素材备选','移动素材','空目录')):null,recycled:fs.readdirSync(fixtureRecycle)})};
 await window.loadFile(path.join(root,'dist/index.html'));
});
app.on('window-all-closed',()=>app.quit());
`);
let app;
try {
  app = await electron.launch({ args: [entry], cwd: root, env: { ...process.env, XINYING_DISABLE_AUTO_UPDATE: "1" } });
  const page = await app.firstWindow(); page.setDefaultTimeout(12_000);
  const errors = []; page.on("pageerror", error => errors.push(error.message));
  await page.getByRole("button", { name: "更多", exact: true }).click();
  await page.getByRole("button", { name: "AI 导演", exact: true }).click();
  const panel = page.getByRole("region", { name: "可编辑生成方案" }); await panel.waitFor();
  await page.locator(".page-stage-director").evaluate(async node => {
    await Promise.all(node.getAnimations().map(animation => animation.finished.catch(() => undefined)));
  });
  const geometry = () => page.evaluate(() => {
    const box = selector => { const node = document.querySelector(selector); const rect = node.getBoundingClientRect(); return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right, height: rect.height, scrollTop: node.scrollTop, scrollHeight: node.scrollHeight, clientHeight: node.clientHeight }; };
    return { viewport: innerHeight, topbar: box(".topbar"), page: box(".page-content"), heading: box(".ai-director-page .page-heading"), chat: box(".ai-chat-heading"), composer: box(".ai-composer"), transcript: box(".ai-transcript"), sidebar: box(".ai-plan-sidebar"), planHeading: box(".ai-plan-heading"), planActions: box(".ai-plan-actions"), tabbar: box(".global-tabbar") };
  });
  const assertAnchored = (before, after, context) => {
    for (const name of ["heading", "chat", "composer"]) {
      assert.ok(Math.abs(before[name].top - after[name].top) < 2, `${context}: ${name} moved`);
    }
    assert.equal(after.page.scrollTop, 0, `${context}: entire page scrolled`);
    assert.ok(after.page.scrollHeight <= after.page.clientHeight + 2, `${context}: page grew with inspector content`);
    assert.ok(after.heading.top >= after.topbar.bottom - 1, `${context}: heading covered by topbar`);
    assert.ok(after.composer.bottom <= Math.min(after.viewport, after.tabbar.top) + 1, `${context}: composer covered by navigation`);
    assert.ok(after.planActions.bottom <= after.sidebar.bottom + 1 && after.planActions.top >= after.sidebar.top, `${context}: plan action buttons clipped`);
  };
  const prompt = page.getByRole("textbox", { name: "生成方案提示词", exact: true });
  assert.equal(await page.getByLabel("方案生成数量").inputValue(), "3");
  assert.ok((await page.locator(".ai-plan-target").innerText()).includes("official-session"));
  const long = Array.from({ length: 65 }, (_, index) => `镜头${index + 1}：${"保持素材编号与主体身份，按照已经确认的场景和动作执行，不引入未经确认的画面元素。".repeat(1 + index % 3)}`).join("\n");
  await prompt.fill(long);
  const measurements = [];
  for (const [width, height] of [[1440, 1000], [1200, 900], [1120, 760]]) {
    await page.setViewportSize({ width, height });
    await page.locator(".ai-plan-sidebar").evaluate(node => { node.scrollTop = 0; });
    const before = await geometry();
    const metrics = await prompt.evaluate(node => ({ height: node.clientHeight, scroll: node.scrollHeight, fieldWidth: node.clientWidth }));
    assert.ok(metrics.scroll <= metrics.height + 2, `prompt clipped at ${width}`);
    const overflow = await page.locator(".ai-plan-sidebar").evaluate(node => ({ width: node.clientWidth, scroll: node.scrollWidth }));
    assert.ok(overflow.scroll <= overflow.width + 2, `plan sidebar overflow at ${width}`);
    assert.ok(before.sidebar.height > 180 && before.sidebar.scrollHeight > before.sidebar.clientHeight, `independent inspector scroll at ${width}`);
    assert.ok(before.transcript.height > 80 && before.transcript.scrollHeight > before.transcript.clientHeight, `independent chat scroll at ${width}`);
    assert.ok(before.planHeading.top >= before.sidebar.top, `plan heading visible at ${width}`);
    await page.locator(".ai-target-summary").click();
    const targetControls = await page.locator(".ai-target-controls").boundingBox();
    const expanded = await geometry();
    assertAnchored(before, expanded, `target popover ${width}×${height}`);
    assert.ok(Math.abs(before.transcript.height - expanded.transcript.height) < 2, `target popover displaced chat at ${width}`);
    assert.ok(targetControls.y >= expanded.chat.bottom && targetControls.y + targetControls.height <= expanded.tabbar.top + 1, `target popover clipped at ${width}`);
    await page.keyboard.press("Escape");
    assert.equal(await page.locator(".ai-target-controls").count(), 0);
    const inspector = await page.locator(".ai-plan-sidebar").boundingBox();
    await page.mouse.move(inspector.x + inspector.width / 2, inspector.y + inspector.height / 2);
    await page.mouse.wheel(0, 850);
    await page.waitForFunction(() => document.querySelector(".ai-plan-sidebar").scrollTop > 100);
    const scrolled = await geometry();
    assertAnchored(before, scrolled, `inspector wheel ${width}×${height}`);
    assert.equal(scrolled.transcript.scrollTop, before.transcript.scrollTop, `inspector wheel moved transcript at ${width}`);
    await page.locator(".ai-plan-sidebar").evaluate(node => { node.scrollTop = node.scrollHeight; });
    await page.mouse.wheel(0, 900);
    assertAnchored(before, await geometry(), `inspector bottom boundary ${width}`);
    const chat = await page.locator(".ai-transcript").boundingBox();
    await page.mouse.move(chat.x + chat.width / 2, chat.y + chat.height / 2);
    await page.mouse.wheel(0, -500);
    await page.waitForFunction(top => document.querySelector(".ai-transcript").scrollTop < top - 40, scrolled.transcript.scrollTop);
    assertAnchored(before, await geometry(), `transcript wheel ${width}`);
    measurements.push({ width, viewportHeight: height, ...metrics, inspectorHeight: before.sidebar.height, transcriptHeight: before.transcript.height });
  }
  assert.ok(new Set(measurements.map(value => value.height)).size > 1, `prompt reflows with the sidebar width: ${JSON.stringify(measurements)}`);
  const exact = "  @图1 产品，@图2 空间。\n保留顺序和提示词原文。\n";
  await prompt.fill(exact); await page.getByRole("button", { name: "下移素材1", exact: true }).click();
  await page.getByLabel("方案生成数量").fill("4");
  assert.equal(await page.getByRole("button", { name: "填入工作台", exact: true }).isDisabled(), true);
  await page.getByRole("button", { name: "保存方案", exact: true }).click();
  await page.getByText("方案已保存在本机；未上传、未生成", { exact: true }).waitFor();
  const screenshots = []; fs.mkdirSync(path.join(root, "test-results"), { recursive: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  for (const theme of ["light", "dark"]) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; document.querySelector(".ai-plan-sidebar").scrollTop = 0; }, theme);
    const layout = await geometry(); assertAnchored(layout, layout, `${theme} screenshot`);
    assert.ok(layout.planHeading.top >= layout.sidebar.top && layout.planHeading.bottom < layout.viewport, `${theme}: plan heading is visible`);
    const output = path.join(root, "test-results", `ai-generation-plan-${theme}.png`);
    await page.screenshot({ path: output, animations: "disabled" }); screenshots.push(output);
  }
  await page.getByRole("button", { name: "收起方案，返回对话", exact: true }).click();
  await page.getByRole("button", { name: "切换本地文件工作区", exact: true }).click();
  const fileSidebar = page.locator(".ai-file-sidebar"); await fileSidebar.waitFor();
  const fileLayout = await fileSidebar.evaluate(node => { const rect = node.getBoundingClientRect(); return { height: rect.height, overflow: getComputedStyle(node).overflowY, bottom: rect.bottom }; });
  assert.ok(fileLayout.height > 180 && fileLayout.height < 1000 && fileLayout.bottom < 1000 && fileLayout.overflow === "auto", "file inspector inherits the same bounded workspace");
  await page.getByLabel("文件搜索方式").selectOption("content");
  await page.getByLabel("搜索工作区文件", { exact: true }).fill("目标镜头");
  await fileSidebar.getByRole("button", { name: "搜索", exact: true }).click();
  await page.locator(".ai-content-matches button").waitFor();
  assert.ok((await page.locator(".ai-content-matches").innerText()).includes("第 2 行"));
  await page.locator(".ai-content-matches button").click();
  const preview = page.getByRole("region", { name: "本地文件预览", exact: true });
  await preview.locator(".ai-text-backups summary").click();
  const restore = preview.getByRole("button", { name: "恢复此版本", exact: true }); await restore.waitFor();
  await restore.click();
  await fileSidebar.getByRole("alert").filter({ hasText: "已取消文件修改" }).waitFor();
  assert.equal((await app.evaluate(() => globalThis.fixture.textStats())).textDialogs, 2);
  await app.evaluate(() => globalThis.fixture.allowTextRestore());
  await restore.click();
  await fileSidebar.getByRole("status").filter({ hasText: "已恢复历史副本" }).waitFor();
  assert.equal(await preview.locator("pre").innerText(), "原始镜头\n产品在窗边，保持素材编号。\n");
  const textState = await app.evaluate(() => globalThis.fixture.textStats());
  assert.equal(textState.textDialogs, 3); assert.equal(textState.backups.length, 2);
  assert.equal(textState.grant.cloudAnalysis, false); assert.equal(textState.grant.platformUpload, false);
  for (const theme of ["light", "dark"]) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; const preview = document.querySelector('.ai-file-preview'); const sidebar = document.querySelector('.ai-file-sidebar'); sidebar.scrollTop += preview.getBoundingClientRect().top - sidebar.getBoundingClientRect().top; }, theme);
    const output = path.join(root, "test-results", `ai-workspace-text-${theme}.png`);
    await page.screenshot({ path: output, animations: "disabled" }); screenshots.push(output);
  }
  // Manual editing uses the same production versioned writer/native approval.
  // Drafts survive sidebar closure and a real renderer reload; no model runs.
  await app.evaluate(() => { globalThis.fixture.changeTextExternally('\uFEFF原始镜头\r\n产品在窗边，保持素材编号。\r\n'); globalThis.fixture.setTextApproval(false); });
  await preview.getByRole("button", { name: "重新读取当前文件", exact: true }).click();
  await preview.getByRole("button", { name: "编辑文本", exact: true }).click();
  const textEditor = preview.getByRole("textbox", { name: "编辑本地文本", exact: true });
  const manualDraft = "\uFEFF本地导演提示词\n保留素材顺序，不发送模型。\n";
  await textEditor.fill(manualDraft);
  assert.equal(await preview.getByRole("button", { name: "引用到消息", exact: true }).isDisabled(), true);
  await preview.getByRole("button", { name: "保存原文件", exact: true }).click();
  await preview.getByRole("alert").filter({ hasText: "已取消文件修改" }).waitFor();
  assert.equal(await textEditor.inputValue(), manualDraft);
  assert.equal((await app.evaluate(() => globalThis.fixture.textStats())).textDialogs, 4);
  await preview.getByRole("button", { name: "关闭文件预览", exact: true }).click();
  await fileSidebar.locator(".ai-text-draft-list summary").click();
  await fileSidebar.locator(".ai-text-draft-list button").click();
  assert.equal(await textEditor.inputValue(), manualDraft);
  await page.reload();
  await page.getByRole("button", { name: "更多", exact: true }).click(); await page.getByRole("button", { name: "AI 导演", exact: true }).click();
  await page.getByRole("button", { name: "切换本地文件工作区", exact: true }).click();
  await fileSidebar.locator(".ai-text-draft-list summary").click(); await fileSidebar.locator(".ai-text-draft-list button").click();
  assert.equal(await textEditor.inputValue(), manualDraft);
  const diskAfterReload = await app.evaluate(() => globalThis.fixture.textStats());
  assert.equal(diskAfterReload.text, "\uFEFF原始镜头\r\n产品在窗边，保持素材编号。\r\n");
  assert.equal(diskAfterReload.textDialogs, 4);
  await app.evaluate(() => globalThis.fixture.changeTextExternally('\uFEFF外部程序的新镜头\r\n不要覆盖。\r\n'));
  await preview.getByRole("button", { name: "重新读取当前文件", exact: true }).click();
  await preview.locator(".ai-text-merge").waitFor();
  assert.equal(await textEditor.inputValue(), manualDraft);
  assert.equal(await preview.getByRole("button", { name: "保存原文件", exact: true }).isDisabled(), true);
  const merged = "\uFEFF已合并：外部程序的新镜头\n" + Array.from({ length: 34 }, (_, index) => `镜头 ${index + 1}：仅在本机编辑，保留素材编号、路径与换行。`).join("\n") + "\n";
  await textEditor.fill(merged);
  await preview.getByRole("button", { name: "已合并，采用此版本", exact: true }).click();
  assert.equal((await app.evaluate(() => globalThis.fixture.textStats())).textDialogs, 4);
  const textEditorMeasurements = [];
  for (const [width, height] of [[1440, 1000], [1120, 760]]) {
    await page.setViewportSize({ width, height });
    for (const theme of ["light", "dark"]) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; const sidebar=document.querySelector('.ai-file-sidebar'), editor=document.querySelector('.ai-file-preview'); sidebar.scrollTop+=editor.getBoundingClientRect().top-sidebar.getBoundingClientRect().top; }, theme);
      const measure = await page.evaluate(() => {
        const field=document.querySelector('.ai-text-editor textarea'), sidebar=document.querySelector('.ai-file-sidebar'), composer=document.querySelector('.ai-composer'), nav=document.querySelector('.global-tabbar'), stage=document.querySelector('.page-content');
        return { editorWidth:field.clientWidth, editorHeight:field.clientHeight, sidebarWidth:sidebar.clientWidth, sidebarScrollWidth:sidebar.scrollWidth, composerBottom:composer.getBoundingClientRect().bottom, navTop:nav.getBoundingClientRect().top, stageHeight:stage.clientHeight, stageScrollHeight:stage.scrollHeight };
      });
      assert.ok(measure.sidebarScrollWidth<=measure.sidebarWidth+2, `manual editor horizontal overflow ${width}/${theme}`);
      assert.ok(measure.editorWidth>180&&measure.editorHeight>=230, `manual editor size ${width}/${theme}`);
      assert.ok(measure.composerBottom<=measure.navTop+1&&measure.stageScrollHeight<=measure.stageHeight+2, `manual editor displaced chat ${width}/${theme}`);
      textEditorMeasurements.push({width,height,theme,...measure});
      const output=path.join(root,"test-results",`ai-workspace-editor-${width}-${theme}.png`); await page.screenshot({path:output,animations:"disabled"});screenshots.push(output);
    }
  }
  await app.evaluate(() => globalThis.fixture.setTextApproval(true));
  await preview.getByRole("button", { name: "保存原文件", exact: true }).click();
  await preview.getByRole("status").filter({ hasText: "已保存到原文件" }).waitFor();
  const manualSaved=await app.evaluate(() => globalThis.fixture.textStats());
  assert.equal(manualSaved.text,merged.replace(/\n/g,"\r\n")); assert.equal(manualSaved.textDialogs,5);assert.equal(manualSaved.backups.length,3);
  assert.equal(manualSaved.grant.cloudAnalysis,false);assert.equal(manualSaved.grant.platformUpload,false);
  assert.equal(await fileSidebar.locator('.ai-text-draft-list').count(),0);
  assert.equal(await preview.getByRole("button",{name:"引用到消息",exact:true}).isDisabled(),false);
  console.log(JSON.stringify({manualTextEditor:true,nativeCancel:true,rendererReloadDraft:true,explicitMerge:true,exactBomAndCrLf:true,textEditorMeasurements}));
  await page.setViewportSize({width:1440,height:1000});
  const organizer = fileSidebar.locator(".ai-file-organizer");
  await organizer.locator("summary").click();
  await organizer.getByLabel("整理目标路径", { exact: true }).fill(path.join(content, "copy.md"));
  await organizer.getByRole("button", { name: "检查并确认操作", exact: true }).click();
  await organizer.getByRole("status").filter({ hasText: "已取消" }).waitFor();
  assert.equal((await app.evaluate(() => globalThis.fixture.fileStats())).entries.includes("copy.md"), false);
  await app.evaluate(() => globalThis.fixture.allowFiles());
  await organizer.getByRole("button", { name: "检查并确认操作", exact: true }).click();
  await organizer.getByRole("status").filter({ hasText: "已完成" }).waitFor();
  await organizer.getByLabel("本地文件操作", { exact: true }).selectOption("rename");
  await organizer.getByLabel("整理源文件路径", { exact: true }).fill(path.join(content, "copy.md"));
  await organizer.getByLabel("整理目标路径", { exact: true }).fill(path.join(content, "renamed.md"));
  await organizer.getByRole("button", { name: "检查并确认操作", exact: true }).click();
  await organizer.getByRole("status").filter({ hasText: "已重命名" }).waitFor();
  await organizer.getByLabel("本地文件操作", { exact: true }).selectOption("trash");
  await organizer.getByLabel("整理源文件路径", { exact: true }).fill(path.join(content, "renamed.md"));
  await organizer.getByRole("button", { name: "检查并确认操作", exact: true }).click();
  await organizer.getByRole("status").filter({ hasText: "系统回收站" }).waitFor();
  await organizer.getByLabel("本地文件操作", { exact: true }).selectOption("mkdir");
  await organizer.getByLabel("整理目标路径", { exact: true }).fill(path.join(content, "素材备选"));
  await organizer.getByRole("button", { name: "检查并确认操作", exact: true }).click();
  await organizer.getByRole("status").filter({ hasText: "已创建文件夹" }).waitFor();
  const fileState = await app.evaluate(() => globalThis.fixture.fileStats());
  assert.equal(fileState.fileDialogs, 5); assert.equal(fileState.operations.length, 5);
  assert.deepEqual(fileState.operations.map(item => item.status).sort(), ["cancelled", "completed", "completed", "completed", "completed"]);
  assert.ok(fileState.entries.includes("素材备选")); assert.ok(!fileState.entries.includes("copy.md") && !fileState.entries.includes("renamed.md"));
  assert.deepEqual(fileState.recycled, ["renamed.md"]); assert.equal(fileState.grant.cloudAnalysis, false); assert.equal(fileState.grant.platformUpload, false);
  for (const theme of ["light", "dark"]) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; const sidebar = document.querySelector('.ai-file-sidebar'), tools = document.querySelector('.ai-file-organizer'); sidebar.scrollTop += tools.getBoundingClientRect().top - sidebar.getBoundingClientRect().top; }, theme);
    const output = path.join(root, "test-results", `ai-workspace-files-${theme}.png`);
    await page.screenshot({ path: output, animations: "disabled" }); screenshots.push(output);
  }
  const folders = await app.evaluate(() => globalThis.folderFixture.setup());
  await organizer.getByLabel("本地文件操作", { exact: true }).selectOption("copy");
  await organizer.getByLabel("整理源文件路径", { exact: true }).fill(folders.source);
  await organizer.getByLabel("整理目标路径", { exact: true }).fill(folders.copy);
  await organizer.getByRole("button", { name: "检查并确认操作", exact: true }).click();
  await organizer.getByRole("status").filter({ hasText: "已取消" }).waitFor();
  assert.equal((await app.evaluate(() => globalThis.folderFixture.stats())).copy, false);
  await app.evaluate(() => globalThis.fixture.allowFiles());
  await organizer.getByRole("button", { name: "检查并确认操作", exact: true }).click();
  await organizer.getByRole("status").filter({ hasText: "完整复制文件夹" }).waitFor();
  assert.equal((await app.evaluate(() => globalThis.folderFixture.stats())).original, true);
  for (const [action, source, destination, expected] of [
    ["rename", folders.copy, folders.renamed, "文件夹已重命名"],
    ["move", folders.source, folders.moved, "文件夹已移动"],
    ["trash", folders.renamed, null, "整份文件夹已移入系统回收站"],
  ]) {
    await organizer.getByLabel("本地文件操作", { exact: true }).selectOption(action);
    await organizer.getByLabel("整理源文件路径", { exact: true }).fill(source);
    if (destination) await organizer.getByLabel("整理目标路径", { exact: true }).fill(destination);
    await organizer.getByRole("button", { name: "检查并确认操作", exact: true }).click();
    await organizer.getByRole("status").filter({ hasText: expected }).waitFor();
  }
  const folderState = await app.evaluate(() => globalThis.folderFixture.stats()), folderFiles = await app.evaluate(() => globalThis.fixture.fileStats());
  assert.deepEqual({ original: folderState.original, copy: folderState.copy, renamed: folderState.renamed, moved: folderState.moved, movedBytes: folderState.movedBytes, empty: folderState.empty },
    { original: false, copy: false, renamed: false, moved: true, movedBytes: [0, 255, 12, 4], empty: [] });
  assert.deepEqual([...folderState.recycled].sort(), ["renamed.md", "目录副本", "目录重命名", "整目录素材"].sort());
  assert.equal(folderFiles.fileDialogs, 10); assert.equal(folderFiles.operations.filter(item => item.directory).length, 5);
  assert.equal(folderFiles.grant.cloudAnalysis, false); assert.equal(folderFiles.grant.platformUpload, false);
  const folderLayouts = [];
  for (const [width, height] of [[1440, 1000], [1120, 760]]) {
    await page.setViewportSize({ width, height });
    for (const theme of ["light", "dark"]) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; const sidebar = document.querySelector('.ai-file-sidebar'), tools = document.querySelector('.ai-file-organizer'); sidebar.scrollTop += tools.getBoundingClientRect().top - sidebar.getBoundingClientRect().top; }, theme);
      const layout = await fileSidebar.evaluate(node => { const composer = document.querySelector('.ai-composer').getBoundingClientRect(), nav = document.querySelector('.global-tabbar').getBoundingClientRect(); return { width: node.clientWidth, scrollWidth: node.scrollWidth, composerBottom: composer.bottom, navTop: nav.top }; });
      assert.ok(layout.scrollWidth <= layout.width + 2, 'folder organizer horizontal overflow'); assert.ok(layout.composerBottom <= layout.navTop + 1, 'folder organizer displaced composer');
      const output = path.join(root, "test-results", `ai-workspace-folders-${width}-${theme}.png`); await page.screenshot({ path: output, animations: "disabled" }); screenshots.push(output); folderLayouts.push({ width, theme, ...layout });
    }
  }
  console.log(JSON.stringify({ folderOrganization: true, nativeCancel: true, exactBytes: true, emptyFolders: true, nativeFixtureRecycle: true, folderLayouts }));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole("button", { name: "切换生成方案", exact: true }).click();
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  const source = await app.evaluate(() => globalThis.fixture.projectId);
  await page.evaluate(id => localStorage.setItem(`xinying:studio-draft:v1:${id}`, "fixture-old-recovery"), source);
  await page.getByRole("button", { name: "填入工作台", exact: true }).click();
  const studioPrompt = page.getByRole("textbox", { name: "导演提示词", exact: true }); await studioPrompt.waitFor();
  assert.equal(await studioPrompt.inputValue(), exact);
  const state = await app.evaluate(() => {
    const {core,id,projectId,stats}=globalThis.fixture;
    return {stats:stats(),project:core.getProject(projectId),references:core.listReferences(projectId).map(item=>({name:item.name,id:item.id})),plan:globalThis.fixture.ai.store.generationPlan(id)};
  });
  assert.deepEqual(state.stats, { submissions: 0, dialogs: 1, jobs: 0 });
  assert.equal(state.plan.manifest.count, 4); assert.ok(state.plan.appliedAt);
  assert.deepEqual(state.project.materialOrder.map(key => state.references.find(item => `reference:${item.id}` === key)?.name), ["first.png", "second.png"]);
  assert.equal(await page.evaluate(id => localStorage.getItem(`xinying:studio-draft:v1:${id}`), source), null);
  assert.equal(await page.evaluate(id => localStorage.getItem(`xinying:studio-count:v1:${id}`), source), "4");
  // From the same applied plan, exercise production trusted IPC and the shared
  // executor. Only the platform adapter is a fixture; HTTP(S) remains blocked.
  await page.getByRole("button", { name: "更多", exact: true }).click();
  await page.getByRole("button", { name: "AI 导演", exact: true }).click();
  await panel.waitFor();
  // Upload permission is validated before presenting the fee dialog. Grant
  // fixture uploads explicitly, but keep native generation approval cancelled.
  await app.evaluate(() => globalThis.fixture.allowFakeGeneration(false));
  await page.getByRole("button", { name: "确认生成", exact: true }).click();
  await page.getByText("已取消生成，未上传或提交", { exact: true }).waitFor();
  assert.equal((await app.evaluate(() => globalThis.fixture.stats())).jobs, 0);
  await app.evaluate(() => globalThis.fixture.allowFakeGeneration());
  await page.getByRole("button", { name: "确认生成", exact: true }).click();
  await page.getByText("已提交心影", { exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: "本版已确认", exact: true }).isDisabled(), true);
  const submitted = await app.evaluate(() => {
    const {ai,id,core,stats,generationStats}=globalThis.fixture;
    return {submission:ai.generationSubmissions.latest(id),stats:stats(),generationStats:generationStats(),jobs:core.listJobsByKind('generation').map(job=>({id:job.id,prompt:job.promptSnapshot,names:job.references.map(item=>item.name)}))};
  });
  assert.equal(submitted.submission.successBoundary, "heart-generating");
  assert.equal(submitted.submission.count, 4); assert.equal(submitted.stats.jobs, 4);
  assert.deepEqual(submitted.generationStats, { generationDialogs: 2, fakeDispatches: 4 });
  assert.ok(submitted.jobs.every(job => job.prompt === exact && JSON.stringify(job.names) === JSON.stringify(["first.png", "second.png"])));
  await page.evaluate(async () => {
    const values=await window.xinying.ai.conversations();const detail=await window.xinying.ai.conversation(values[0].id);
    await window.xinying.ai.submitGenerationPlan(detail.conversation.id,detail.generationPlan.revision,true);
  });
  assert.deepEqual(await app.evaluate(() => globalThis.fixture.generationStats()), { generationDialogs: 2, fakeDispatches: 4 });
  for (const theme of ["light", "dark"]) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    await page.getByRole("region", { name: "心影提交状态", exact: true }).scrollIntoViewIfNeeded();
    const output = path.join(root, "test-results", `ai-generation-submitted-${theme}.png`);
    await page.screenshot({ path: output, animations: "disabled" }); screenshots.push(output);
  }
  // Human target selection through production renderer → preload → trusted
  // IPC → guarded service. The remote gateway is a fixture; no HTTP is allowed.
  const targetPicker = page.getByRole("region", { name: "AI 导演生成目标", exact: true });
  assert.equal((await app.evaluate(() => globalThis.fixture.targetStats())).targetReads, 0);
  await targetPicker.locator(".ai-target-summary").click();
  assert.equal(await targetPicker.getByLabel("AI 导演目标心影会话").inputValue(), "official-session");
  assert.equal(await targetPicker.getByLabel("AI 导演目标心影会话").locator('option[value="fixture-second-session"]').count(), 1);
  await targetPicker.getByRole("button", { name: "刷新 AI 导演心影会话", exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('.ai-target-picker').getAttribute('aria-busy') || document.querySelector('.ai-target-picker').getAttribute('aria-busy') === 'false');
  await targetPicker.getByLabel("AI 导演目标心影会话").selectOption("fixture-second-session");
  await targetPicker.getByRole("button", { name: "使用所选会话", exact: true }).click();
  await targetPicker.getByRole("alert").filter({ hasText: "已取消" }).waitFor();
  assert.equal((await app.evaluate(() => globalThis.fixture.targetStats())).targetOpens, 0);
  await app.evaluate(() => globalThis.fixture.allowTargets());
  await targetPicker.getByLabel("AI 导演目标心影会话").selectOption("fixture-second-session");
  await targetPicker.getByRole("button", { name: "使用所选会话", exact: true }).click();
  await targetPicker.getByRole("status").filter({ hasText: "已明确选择" }).waitFor();
  let targetState = await app.evaluate(() => globalThis.fixture.targetStats());
  assert.equal(targetState.state.target.sessionId, "fixture-second-session"); assert.equal(targetState.project.prompt, exact);
  assert.deepEqual(targetState.references, ["first.png", "second.png"]);
  await panel.getByRole("status").filter({ hasText: "旧生成目标" }).waitFor();
  assert.equal(await panel.getByRole("button", { name: "填入工作台", exact: true }).isDisabled(), true);
  await app.evaluate(() => globalThis.fixture.failNextCreation());
  await targetPicker.getByRole("button", { name: "新建心影会话", exact: true }).click();
  await targetPicker.getByRole("status").filter({ hasText: "新建会话回执待核对" }).waitFor();
  assert.equal(await targetPicker.getByRole("button", { name: "新建心影会话", exact: true }).isDisabled(), true);
  await targetPicker.getByRole("button", { name: "使用所选会话", exact: true }).click();
  await targetPicker.getByRole("status").filter({ hasText: "已明确选择" }).waitFor();
  assert.equal(await targetPicker.getByRole("button", { name: "新建心影会话", exact: true }).isEnabled(), true);
  await targetPicker.getByRole("button", { name: "新建心影会话", exact: true }).click();
  await targetPicker.getByRole("status").filter({ hasText: "已新建并绑定" }).waitFor();
  targetState = await app.evaluate(() => globalThis.fixture.targetStats());
  assert.equal(targetState.state.target.sessionId, "fixture-new-session"); assert.equal(targetState.targetOpens, 4);
  assert.equal(targetState.targetReads, 1); assert.equal(targetState.targetDialogs, 5); assert.equal(targetState.state.pendingCreation, null);
  assert.equal((await app.evaluate(() => globalThis.fixture.stats())).jobs, 4);
  for (const theme of ["light", "dark"]) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; document.querySelector('.ai-plan-sidebar').scrollTop = 0; }, theme);
    const output = path.join(root, "test-results", `ai-generation-target-${theme}.png`);
    await page.screenshot({ path: output, animations: "disabled" }); screenshots.push(output);
  }
  // First-class chat attachments: native picker → production preload/IPC →
  // source identity store, local preview and persistence across renderer reload.
  // No API key, model request, real platform request or paid generation.
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "收起方案，返回对话", exact: true }).click();
  await page.locator(".ai-attachment-picker summary").click();
  await page.getByRole("button", { name: "添加文件／图片", exact: true }).click();
  const attachments = page.getByLabel("待发送附件", { exact: true });
  await attachments.waitFor();
  assert.equal(await attachments.locator(".ai-attachment-chip").count(), 3);
  assert.equal(await page.getByRole("button", { name: "发送", exact: true }).isDisabled(), true);
  const attachmentMeasurements = [];
  for (const [width, height] of [[1440, 1000], [1200, 900], [1120, 760]]) {
    await page.setViewportSize({ width, height });
    const before = await page.evaluate(() => { const rect = selector => { const r=document.querySelector(selector).getBoundingClientRect();return {top:r.top,bottom:r.bottom,height:r.height}; };return {composer:rect('.ai-composer'),transcript:rect('.ai-transcript'),nav:rect('.global-tabbar')}; });
    assert.ok(before.composer.bottom <= before.nav.top + 1 && before.transcript.height > 80, `attachment composer or transcript clipped at ${width}`);
    const overflow = await attachments.evaluate(node => ({ width: node.clientWidth, scroll: node.scrollWidth }));
    assert.ok(overflow.width > 100 && overflow.scroll >= overflow.width, `attachment tray must scroll horizontally at ${width}`);
    await attachments.getByRole("button", { name: "预览附件 first.png", exact: true }).click();
    const preview = page.getByRole("dialog", { name: "本机附件预览", exact: true }); await preview.locator("img").waitFor();
    const after = await page.locator(".ai-composer").boundingBox(); assert.ok(Math.abs(after.y - before.composer.top) < 2, `preview displaced composer at ${width}`);
    const box = await preview.boundingBox(); assert.ok(box.y + box.height <= before.nav.top + 1, `local preview covered by navigation at ${width}`);
    assert.ok((await preview.innerText()).includes("不发送给模型"));
    await page.keyboard.press("Escape"); assert.equal(await preview.count(), 0);
    attachmentMeasurements.push({width,height,transcriptHeight:before.transcript.height,composerHeight:before.composer.height});
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  for (const theme of ["light", "dark"]) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    const output = path.join(root, "test-results", `ai-chat-attachments-${theme}.png`); await page.screenshot({ path: output, animations: "disabled" }); screenshots.push(output);
  }
  const originalAttachmentIds = await page.evaluate(async () => { const conversations=await window.xinying.ai.conversations(); return (await window.xinying.ai.conversation(conversations[0].id)).conversation.draftAttachments.map(item=>item.id); });
  await page.reload();
  await page.getByRole("button", { name: "更多", exact: true }).click(); await page.getByRole("button", { name: "AI 导演", exact: true }).click();
  await page.getByLabel("待发送附件", { exact: true }).waitFor();
  const restoredAttachmentIds = await page.evaluate(async () => { const conversations=await window.xinying.ai.conversations(); return (await window.xinying.ai.conversation(conversations[0].id)).conversation.draftAttachments.map(item=>item.id); });
  assert.deepEqual(restoredAttachmentIds, originalAttachmentIds);
  await page.getByRole("button", { name: "移除附件 first.png", exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="待发送附件"] .ai-attachment-chip').length === 2);
  const preserved = await app.evaluate(() => { const f=globalThis.fixture; return {jobs:f.core.listJobs().length, workspace:f.ai.store.getConversation(f.id).workspace, hasOriginal:f.fileStats().entries.includes('first.png')}; });
  assert.equal(preserved.jobs, 4); assert.equal(preserved.workspace.cloudAnalysis, false); assert.equal(preserved.hasOriginal, true);
  // Optional external integration: production page/preload/trusted IPC and real
  // installer, confined to a synthetic home. Reading the page never upgrades it.
  const externalBefore = await app.evaluate(() => globalThis.extensionFixture.snapshot());
  await page.getByRole("button", { name: "更多", exact: true }).click();
  await page.getByRole("button", { name: "Codex扩展", exact: true }).click();
  await page.getByRole("button", { name: "更新 Codex 扩展", exact: true }).waitFor();
  assert.ok((await page.locator(".codex-extension-page").innerText()).includes("内置 AI 导演无需安装此扩展"));
  assert.ok((await page.locator(".codex-extension-page").innerText()).includes("APP启动不修改外部 Codex"));
  await page.getByRole("button", { name: "刷新状态", exact: true }).click();
  await page.waitForFunction(() => !document.querySelector(".codex-extension-page .page-heading button").disabled);
  assert.deepEqual(await app.evaluate(() => globalThis.extensionFixture.snapshot()), externalBefore);
  for (const theme of ["light", "dark"]) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    const output = path.join(root, "test-results", `ai-optional-codex-extension-${theme}.png`);
    await page.screenshot({ path: output, animations: "disabled" }); screenshots.push(output);
  }
  await page.getByRole("button", { name: "更新 Codex 扩展", exact: true }).click();
  await page.locator(".extension-state.extension-installed").waitFor();
  const externalAfter = await app.evaluate(() => globalThis.extensionFixture.snapshot());
  assert.notEqual(externalAfter[2][1], externalBefore[2][1]);
  assert.equal(JSON.parse(externalAfter[2][1]).extensionVersion, "fixture.new");
  assert.deepEqual(externalAfter.slice(3), externalBefore.slice(3));
  assert.equal((await app.evaluate(() => globalThis.fixture.stats())).jobs, 4);
  // Real production settings/preload/IPC/cache manager, deliberately synthetic
  // runtime bytes and native recycle transport. No Mac executable is launched.
  await page.getByRole("button", { name: "更多", exact: true }).click();
  await page.getByRole("button", { name: "设置", exact: true }).click();
  const cacheDetails = page.locator(".ai-python-cache-settings"); await cacheDetails.waitFor();
  assert.equal(await cacheDetails.getAttribute("open"), null);
  await cacheDetails.locator("summary").click();
  await cacheDetails.getByText(/2 个文件 · 1 个环境 · 1 个未完成暂存/).waitFor();
  assert.deepEqual(await app.evaluate(() => globalThis.cacheFixture.stats()), {cacheDialogs:0,cacheRecycles:0,exists:true,recycled:false,sourcePresent:true});
  const cacheScreenshots=[],cacheMeasurements=[];
  for(const [width,height] of [[1440,1000],[1120,760]]) {
    await page.setViewportSize({width,height});
    for(const theme of ["light","dark"]) {
      await page.evaluate(theme=>{document.documentElement.dataset.theme=theme;},theme);
      await cacheDetails.scrollIntoViewIfNeeded();
      const layout=await cacheDetails.evaluate(node=>{
        const bar=document.querySelector('.global-tabbar').getBoundingClientRect(),actions=node.querySelector('.ai-actions').getBoundingClientRect();
        return {width:node.clientWidth,scroll:node.scrollWidth,actionsTop:actions.top,actionsBottom:actions.bottom,navTop:bar.top,viewportWidth:innerWidth,viewportHeight:innerHeight};
      });
      assert.ok(layout.scroll<=layout.width+1,"Cache settings must not overflow");
      assert.ok(layout.actionsBottom<=layout.navTop-8&&layout.actionsTop>=0,`Cache actions covered by navigation at ${width} ${theme}`);
      assert.equal(layout.viewportWidth,width);assert.equal(layout.viewportHeight,height);
      cacheMeasurements.push({theme,...layout});
      const output=path.join(root,"test-results",`ai-python-cache-${width}-${theme}.png`);await page.screenshot({path:output,animations:"disabled"});screenshots.push(output);cacheScreenshots.push(output);
    }
  }
  await cacheDetails.getByRole("button",{name:"移入回收站，下次重建",exact:true}).click();
  await cacheDetails.getByRole("alert").getByText(/已取消/).waitFor();
  assert.equal((await app.evaluate(()=>globalThis.cacheFixture.stats())).cacheRecycles,0);
  await cacheDetails.getByRole("button",{name:"刷新占用",exact:true}).click();
  await cacheDetails.getByText(/2 个文件 · 1 个环境 · 1 个未完成暂存/).waitFor();
  await app.evaluate(()=>globalThis.cacheFixture.approve());
  await cacheDetails.getByRole("button",{name:"移入回收站，下次重建",exact:true}).click();
  await cacheDetails.getByRole("status").getByText(/已移入系统回收站/).waitFor();
  const cacheStats=await app.evaluate(()=>globalThis.cacheFixture.stats());assert.deepEqual(cacheStats,{cacheDialogs:2,cacheRecycles:1,exists:false,recycled:true,sourcePresent:true});
  assert.equal((await app.evaluate(()=>globalThis.fixture.stats())).jobs,4);
  fs.writeFileSync(path.join(root,"test-results/ai-python-cache-ui.json"),JSON.stringify({verifiedAt:new Date().toISOString(),scope:"production renderer/preload/trusted IPC/core and cache manager in isolated Electron",cacheStats,cacheMeasurements,screenshots:cacheScreenshots,nativeConfirmation:"fixture",nativeTrash:"isolated rename fixture",realApi:false,realPlatform:false,paidGeneration:false,productionMainStarted:false,macDeviceVerified:false},null,2)+"\n");
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ optionalExternalExtension: "read-only refresh and explicit real install in synthetic home", externalAccountAndHistoryUnchanged: true }));
  console.log(JSON.stringify({attachmentMeasurements, attachmentReloadVerified:true, localPreviewOnly:true}));
  console.log(JSON.stringify({ verified: ["production renderer/preload/privileged IPC/core", "independent inspector/transcript wheel scrolling and anchored composer", "minimum desktop window and both themes", "anchored target popover does not displace chat or composer at three desktop sizes", "bounded local-file inspector", "local literal content search and clickable line results", "cancel-default text restore plus pre-restore backup, without cloud or upload grants", "local copy/rename/mkdir and persistent file receipts with native cancellation", "production native-trash dispatch with isolated recycle fixture (not actual system recycle acceptance)", "native confirmation and generation cancellation", "exact prompt and mixed material order", "editable local plan persistence", "workbench navigation and count", "shared executor with four fixture-only platform receipts", "duplicate confirmation does not create new tasks", "per-AI-conversation project/session binding, native cancellation and explicit selection", "cached official session without web lookup; refresh only on explicit click", "uncertain session creation blocks duplicates until human selection resolves it", "new target invalidates old plan confirmation without clearing prompt or materials", "no engine/model/live platform call"], measurements, screenshots, liveApiVerified: false, liveGenerationVerified: false }, null, 2));
} finally {
  if (app) await app.close().catch(() => undefined);
  assert.equal(path.dirname(temporary), os.tmpdir()); assert.ok(path.basename(temporary).startsWith("xinying-ai-plan-ui-"));
  await fs.promises.rm(temporary, { recursive: true, force: true, maxRetries: 12, retryDelay: 100 });
}
