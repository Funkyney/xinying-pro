import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { _electron as electron } from "playwright-core";

// Isolated main only: never connect this test to a user's data or auth profile.
// The production renderer, sandboxed preload, IPC, SQLite and target service
// are real. The directory, sessions and native approvals are explicit fixtures.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-directory-ui-"));
const evidence = fs.mkdtempSync(path.join(root, "test-results", "ai-generation-binding-ui-"));
const entry = path.join(temporary, "fixture.cjs");
fs.writeFileSync(entry, `
const {app,BrowserWindow,dialog,ipcMain,session}=require('electron');
const fs=require('node:fs'),path=require('node:path');
const root=${JSON.stringify(root)},temporary=${JSON.stringify(temporary)};
const {createAppPaths}=require(path.join(root,'dist-electron/core/paths.js'));
const {XinyingDatabase}=require(path.join(root,'dist-electron/core/database.js'));
const {XinyingService}=require(path.join(root,'dist-electron/core/service.js'));
const {AiStore}=require(path.join(root,'dist-electron/main/ai/store.js'));
const {AiRuntime}=require(path.join(root,'dist-electron/main/ai/runtime.js'));
const {AiDirectorService}=require(path.join(root,'dist-electron/main/ai/service.js'));
const {registerAiIpc}=require(path.join(root,'dist-electron/main/ai/ipc.js'));
const {projectGenerationTarget}=require(path.join(root,'dist-electron/main/ai/generation-target.js'));
const {registerIpcHandlers}=require(path.join(root,'dist-electron/main/ipc-handlers.js'));
const {IPC}=require(path.join(root,'dist-electron/shared/ipc.js'));
app.setPath('userData',path.join(temporary,'profile'));
app.whenReady().then(async()=>{
 let blockedHttp=0;
 session.defaultSession.webRequest.onBeforeRequest((details,callback)=>{const blocked=/^https?:/.test(details.url);if(blocked)blockedHttp++;callback({cancel:blocked});});
 const paths=createAppPaths(path.join(temporary,'pro-data')),db=new XinyingDatabase(paths.databasePath),core=new XinyingService(db,paths);
 const store=new AiStore(db,{available:()=>false,encrypt:value=>value,decrypt:value=>value});
 const stamp=new Date().toISOString(),idsFile=path.join(temporary,'fixture-ids.json');
 let ids;
 if(fs.existsSync(idsFile))ids=JSON.parse(fs.readFileSync(idsFile,'utf8'));
 else{
  core.syncPlatformCatalog({workspaces:[{id:'untouched-space',name:'保持不动的全局空间',kind:'personal',description:'',available:true,isCurrent:true,sortOrder:0,lastSeenAt:stamp}],projects:[{id:'untouched-catalog',workspaceId:'untouched-space',name:'保持不动的全局项目',shortId:'untouched',remoteId:'untouched-remote',homeUrl:'https://blueaivideo.com/home?projectId=untouched-remote',available:true,isCurrent:true,sortOrder:0,lastSeenAt:stamp}],currentWorkspaceId:'untouched-space',currentProjectId:'untouched-catalog',customerOptions:[],creationTypeOptions:[],syncedAt:stamp});
  const original=core.createProject({name:'原工作台 · 不可覆盖',prompt:'原工作台提示词，必须逐字保留',platformWorkspaceId:'legacy-space-alias',platformProjectId:'legacy-catalog-alias',platformUrl:'https://blueaivideo.com/avpAgent?projectId=remote-0&sessionId=legacy-session'});
  const id=store.create(original.id).conversation.id;store.update(id,{title:'项目和会话独立选择验收'});
  ids={id,originalId:original.id,original:core.getProject(original.id)};fs.writeFileSync(idsFile,JSON.stringify(ids));
 }
 const ai=new AiDirectorService(store,new AiRuntime(path.join(temporary,'private-ai')),undefined,core);
 const choices=Array.from({length:53},(_,index)=>({contextRef:'fixture-observed-'+index,projectId:'remote-'+index,projectName:index===42?'远景 · 新宣传片':index===0?'原项目 · 旧版创建的草稿':'宣传片项目 '+String(index+1).padStart(2,'0')+' · 产品与空间镜头',teamId:'official-team',teamName:'隔离创作团队',groupId:'official-group',groupName:'隔离组织',spaceType:'TEAM'}));
 let queries=[],reads=0,opens=0,dialogs=0,approve=false,expired=false,submissions=0;
 ai.generationTargets.configure({directory:{projects:async(query,page)=>{queries.push({query,page});const filtered=choices.filter(item=>[item.projectName,item.teamName,item.projectId].join(' ').includes(query));const start=(page-1)*25;return {items:filtered.slice(start,start+25),total:filtered.length,page,pageSize:25,hasMore:start+25<filtered.length};},selection:ref=>{if(expired)throw Error('目录选择已过期，请重新查询');const item=choices.find(item=>item.contextRef===ref);if(!item)throw Error('未观测的官方项目');return item;}},conversations:async project=>{reads++;const catalog=core.getPlatformCatalog(),item=catalog.projects.find(item=>item.id===project.platformProjectId&&item.available);if(!item||!catalog.workspaces.some(space=>space.id===item.workspaceId&&space.available))throw Error('目录项目或空间缺失');return [{id:'existing-'+item.remoteId,projectId:item.id,title:'已存在的镜头对话',updatedAt:stamp,isCurrent:false}];},open:async(project,sessionId)=>{opens++;const url=new URL(project.platformUrl);url.searchParams.set('sessionId',sessionId||'new-observed-session');return projectGenerationTarget({...project,platformUrl:url.toString()});}});
 const idle={phase:'idle',label:'',detail:'',pendingCount:0,current:null,total:null,startedAt:null};
 const platform={getAutomationState:()=>idle,withAutomationViewport:action=>action()};
 const adapter={sessionState:async()=>({status:'logged-in',accountLabel:'隔离验收',checkedAt:stamp})};
 const window=new BrowserWindow({width:1440,height:1000,show:false,webPreferences:{preload:path.join(root,'dist-electron/main/preload.js'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
 dialog.showMessageBox=async(_window,options)=>{if(!['选择心影会话','新建心影会话'].includes(options.title)||options.defaultId!==0||options.cancelId!==0)throw Error('Unexpected or unsafe native dialog');dialogs++;return {response:approve?1:0,checkboxChecked:false};};
 registerIpcHandlers(window,core,platform,adapter,{}, {kick:()=>{submissions++;throw Error('Generation is forbidden in this fixture');}},{});
 registerAiIpc(window,ai);
 ipcMain.handle(IPC.updateState,()=>({status:'unsupported',currentVersion:'fixture',message:'隔离验收'}));
 globalThis.fixture={stats:()=>({queries,reads,opens,dialogs,submissions,blockedHttp,jobs:core.listJobs().length,state:ai.generationTargets.state(ids.id),original:core.getProject(ids.originalId),expectedOriginal:ids.original,catalog:core.getPlatformCatalog(),projectCount:core.listProjects().length}),expire:value=>{expired=value;},approve:value=>{approve=value;}};
 let closing=false;
 app.on('before-quit',event=>{if(closing)return;event.preventDefault();void ai.shutdown().then(()=>{db.close();closing=true;app.quit();}).catch(error=>{console.error(error);app.exit(1);});});
 await window.loadFile(path.join(root,'dist/index.html'));
});
app.on('window-all-closed',()=>app.quit());
`);

let app;
const screenshots = [];
const errors = [];
const hostProcesses = [];
const closeFixture = async () => {
  const closing = app; if (!closing) return;
  const owned = hostProcesses.find(item => item.process === closing.process());
  if (!owned) throw Error('Unregistered fixture host');
  await closing.close(); await owned.closed;
  assert.equal(owned.exit.code, 0, 'actual fixture host exit code'); assert.equal(owned.exit.signal, null);
  if (app === closing) app = null;
};
const openDirector = async () => {
  const cleanEnv = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
  for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) cleanEnv[name] = process.env[name];
  app = await electron.launch({ args: [entry], cwd: root, env: cleanEnv });
  const hostProcess = app.process(), owned = { process: hostProcess, exit: null, closed: null };
  owned.closed = new Promise(resolve => { hostProcess.once('close', (code, signal) => { owned.exit = {code,signal}; resolve(); }); });
  hostProcesses.push(owned);
  const page = await app.firstWindow(); page.setDefaultTimeout(12_000);
  page.on("pageerror", error => errors.push(error.message));
  await page.getByRole("button", { name: "更多", exact: true }).click();
  await page.getByRole("button", { name: "AI 导演", exact: true }).click();
  await page.locator(".ai-target-summary strong").getByText(/原工作台|远景/).waitFor();
  await page.locator(".page-stage-director").evaluate(async node => { await Promise.all(node.getAnimations().map(animation => animation.finished.catch(() => undefined))); });
  return page;
};
const stats = () => app.evaluate(() => globalThis.fixture.stats());
const assertNoGeneration = value => {
  assert.equal(value.jobs, 0); assert.equal(value.submissions, 0);
  assert.deepEqual(value.original, value.expectedOriginal, "original workbench must not change");
  assert.equal(value.catalog.currentWorkspaceId, "untouched-space"); assert.equal(value.catalog.currentProjectId, "untouched-catalog");
  assert.equal(value.catalog.projects.find(item => item.id === "untouched-catalog").isCurrent, true);
};
const geometry = page => page.evaluate(() => {
  const box = selector => { const node = document.querySelector(selector); const value = node.getBoundingClientRect(); return { top: value.top, bottom: value.bottom, left: value.left, right: value.right, height: value.height, width: value.width, scrollWidth: node.scrollWidth, clientWidth: node.clientWidth, scrollHeight: node.scrollHeight, clientHeight: node.clientHeight, scrollTop: node.scrollTop }; };
  return { width: innerWidth, height: innerHeight, heading: box(".ai-chat-heading"), target: box(".ai-target-picker"), composer: box(".ai-composer"), page: box(".page-content"), tabbar: box(".global-tabbar"), controls: document.querySelector(".ai-target-controls") ? box(".ai-target-controls") : null };
});
const assertPopover = (before, after) => {
  for (const name of ["heading", "target", "composer"]) assert.ok(Math.abs(before[name].top - after[name].top) < 2, `${name} moved when opening directory: ${JSON.stringify({ before, after })}`);
  assert.ok(after.controls.left >= 0 && after.controls.right <= after.width, "popover overflows horizontally");
  assert.ok(after.controls.top >= after.target.bottom && after.controls.bottom <= after.tabbar.top, "popover overlaps app navigation");
  assert.ok(after.controls.scrollWidth <= after.controls.clientWidth + 2, "popover content has horizontal overflow");
  assert.ok(after.page.scrollHeight <= after.page.clientHeight + 2 && after.page.scrollTop === 0, "whole page displaced");
  assert.ok(after.composer.bottom <= after.tabbar.top, "composer covered by navigation");
};
try {
  const page = await openDirector();
  let value = await stats(); assertNoGeneration(value); assert.equal(value.queries.length, 0); assert.equal(value.reads, 0); assert.equal(value.opens, 0);
  const initial = await geometry(page);
  await page.locator(".ai-target-summary").click(); assertPopover(initial, await geometry(page));
  assert.equal(await page.locator('.ai-target-binding').evaluate(node=>node.open), false);
  await page.locator('.ai-target-binding > summary').click();
  assert.deepEqual(await page.locator('.ai-target-controls .ai-binding-identity dd').allTextContents(), ['原工作台 · 不可覆盖', 'remote-0', 'legacy-session']);
  assert.equal(await page.locator('.ai-target-summary').getAttribute('title'), '本地草稿：原工作台 · 不可覆盖\n心影项目 ID：remote-0\n心影会话：legacy-session');
  assert.equal((await stats()).queries.length, 0, "opening local picker must not query official directory");
  for (const [width, height] of [[1120, 760], [1440, 1000]]) {
    await page.setViewportSize({width,height});
    for (const theme of ['light','dark']) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      const bounds = await geometry(page); assert.ok(bounds.controls.right <= width && bounds.controls.bottom <= bounds.tabbar.top);
      const actions = await page.locator('.ai-target-local .ai-target-actions').boundingBox();
      assert.ok(actions.y >= bounds.controls.top && actions.y + actions.height <= bounds.controls.bottom, 'local session actions remain visible with full identity expanded');
      const beforeScroll = actions.y;
      await page.locator('.ai-target-local-fields').evaluate(node=>{node.scrollTop=node.scrollHeight;});
      assert.ok(Math.abs((await page.locator('.ai-target-local .ai-target-actions').boundingBox()).y-beforeScroll)<1, 'identity scrolling must not move local session actions');
      await page.locator('.ai-target-local-fields').evaluate(node=>{node.scrollTop=0;});
      await page.locator('.ai-target-controls').evaluate(async node => { await Promise.all(node.getAnimations({subtree:true}).map(animation => animation.finished.catch(() => undefined))); });
      const output = path.join(evidence, `binding-${width}-${theme}.png`); await page.screenshot({path:output}); screenshots.push(output);
    }
  }
  await page.getByRole("button", { name: "官方项目", exact: true }).click();
  await page.getByText("共 53 个项目 · 第 1 页", { exact: true }).waitFor();
  assert.equal(await page.getByRole("radio").count(), 25);
  await page.getByRole("radio").nth(1).check(); value = await stats();
  assert.equal(value.projectCount, 1); assert.equal(value.state.target.sessionId, "legacy-session"); assert.equal(value.opens, 0); assertNoGeneration(value);
  for (const [width, height] of [[1120, 760], [1440, 1000]]) {
    await page.setViewportSize({ width, height });
    for (const theme of ["light", "dark"]) {
      await page.keyboard.press("Escape");
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      const before = await geometry(page);
      await page.locator(".ai-target-summary").click();
      assertPopover(before, await geometry(page));
      const footer = await page.locator(".ai-target-directory-footer").boundingBox();
      const controls = (await geometry(page)).controls;
      assert.ok(footer.y >= controls.top && footer.y + footer.height <= controls.bottom, "pagination and use action must remain visible without scrolling the whole popover");
      await page.locator(".ai-target-directory-list").evaluate(node => { node.scrollTop = node.scrollHeight; });
      const afterScroll = await page.locator(".ai-target-directory-footer").boundingBox();
      assert.ok(Math.abs(afterScroll.y - footer.y) < 1, "project scrolling displaced confirmation controls");
      await page.locator(".ai-target-directory-list").evaluate(node => { node.scrollTop = 0; });
      const output = path.join(evidence, `ai-official-projects-${width}-${theme}.png`);
      fs.mkdirSync(path.dirname(output), { recursive: true });
      await page.locator('.ai-target-controls').evaluate(async node => { await Promise.all(node.getAnimations({subtree:true}).map(animation => animation.finished.catch(() => undefined))); });
      await page.screenshot({ path: output }); screenshots.push(output);
    }
  }
  await page.getByRole("button", { name: "下一页", exact: true }).click();
  await page.getByText("共 53 个项目 · 第 2 页", { exact: true }).waitFor();
  await page.getByRole("button", { name: "下一页", exact: true }).click();
  await page.getByText("共 53 个项目 · 第 3 页", { exact: true }).waitFor();
  assert.equal(await page.getByRole("radio").count(), 3); assert.equal(await page.getByRole("button", { name: "下一页", exact: true }).isDisabled(), true);
  await page.getByRole("searchbox", { name: "搜索 AI 导演官方项目", exact: true }).fill("远景");
  await page.getByRole("button", { name: "搜索", exact: true }).click();
  await page.getByText("共 1 个项目 · 第 1 页", { exact: true }).waitFor();
  await page.getByRole("radio").check();
  const beforeExpiry = await stats(); await app.evaluate(() => globalThis.fixture.expire(true));
  await page.getByRole("button", { name: "使用此项目", exact: true }).click();
  await page.getByRole("alert").filter({ hasText: "目录选择已过期" }).waitFor();
  value = await stats(); assert.equal(value.projectCount, 1); assert.deepEqual(value.state.target, beforeExpiry.state.target); assert.equal(value.opens, 0); assertNoGeneration(value);
  await app.evaluate(() => globalThis.fixture.expire(false));
  await page.getByRole("button", { name: "刷新 AI 导演官方项目", exact: true }).click();
  await page.getByText("共 1 个项目 · 第 1 页", { exact: true }).waitFor(); await page.getByRole("radio").check();
  await page.keyboard.press("Escape");
  const draft = "还没有发送的导演草稿：保持参考顺序，不要因选择项目而消失。";
  await page.getByRole("textbox", { name: "给 AI 导演的消息", exact: true }).fill(draft);
  await page.locator(".ai-target-summary").click();
  await page.getByRole("button", { name: "使用此项目", exact: true }).click();
  await page.getByRole("button", { name: "本地项目", exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector('.ai-target-summary strong')?.textContent === '本地草稿：远景 · 新宣传片');
  value = await stats(); assertNoGeneration(value); assert.equal(value.projectCount, 2); assert.equal(value.state.target.remoteProjectId, "remote-42"); assert.equal(value.state.target.sessionId, "");
  assert.equal(value.state.conversation.draft, draft); assert.equal(value.opens, 0); assert.equal(value.dialogs, 0);
  assert.equal(await page.getByRole("textbox", { name: "给 AI 导演的消息", exact: true }).inputValue(), draft);
  await page.getByRole("button", { name: "刷新 AI 导演心影会话", exact: true }).click();
  await page.getByRole("combobox", { name: "AI 导演目标心影会话", exact: true }).selectOption("existing-remote-42");
  await page.getByRole("button", { name: "使用所选会话", exact: true }).click();
  await page.getByRole("alert").filter({ hasText: "已取消" }).waitFor();
  value = await stats(); assert.equal(value.dialogs, 1); assert.equal(value.opens, 0); assert.equal(value.state.target.sessionId, "");
  await app.evaluate(() => globalThis.fixture.approve(true));
  await page.getByRole("button", { name: "使用所选会话", exact: true }).click();
  await page.getByText("已明确选择心影会话。未生成；请重新保存生成方案。", { exact: true }).waitFor();
  value = await stats(); assert.equal(value.opens, 1); assert.equal(value.state.target.sessionId, "existing-remote-42"); assertNoGeneration(value);
  await page.getByRole("button", { name: "新建心影会话", exact: true }).click();
  await page.getByText("已新建并绑定空白心影会话，未提交生成。", { exact: true }).waitFor();
  value = await stats(); assert.equal(value.opens, 2); assert.equal(value.state.target.sessionId, "new-observed-session"); assertNoGeneration(value);
  const saved = value.state.target;
  // Reusing the original official project must repair its missing catalog,
  // not create another local draft or rewrite its legacy session URL.
  await page.getByRole("button", { name: "官方项目", exact: true }).click();
  await page.getByRole("searchbox", { name: "搜索 AI 导演官方项目", exact: true }).fill("原项目");
  await page.getByRole("button", { name: "搜索", exact: true }).click();
  await page.getByText("共 1 个项目 · 第 1 页", { exact: true }).waitFor(); await page.getByRole("radio").check();
  await page.getByRole("button", { name: "使用此项目", exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.ai-target-summary strong')?.textContent === '本地草稿：原工作台 · 不可覆盖');
  await page.getByRole("button", { name: "刷新 AI 导演心影会话", exact: true }).click();
  await page.getByRole("combobox", { name: "AI 导演目标心影会话", exact: true }).locator('option[value="existing-remote-0"]').waitFor({ state: "attached" });
  value = await stats(); assertNoGeneration(value); assert.equal(value.projectCount, 2); assert.equal(value.opens, 2);
  assert.equal(value.state.target.sessionId, "legacy-session"); assert.equal(value.state.target.catalogProjectId, "legacy-catalog-alias");
  const returnId = saved.localProjectId;
  await page.getByRole("combobox", { name: "AI 导演目标项目", exact: true }).selectOption(returnId);
  await page.waitForFunction(() => document.querySelector('.ai-target-summary strong')?.textContent === '本地草稿：远景 · 新宣传片');
  value = await stats(); assert.deepEqual(value.state.target, saved); assert.equal(value.state.conversation.draft, draft); assertNoGeneration(value);
  assert.deepEqual(value.queries.map(({ query, page }) => [query, page]), [["", 1], ["", 2], ["", 3], ["远景", 1], ["远景", 1], ["原项目", 1]]);
  const actions = { queries: value.queries, sessionReads: value.reads, sessionOpens: value.opens, nativeDialogs: value.dialogs };
  await closeFixture();
  const reopened = await openDirector();
  value = await stats(); assertNoGeneration(value); assert.deepEqual(value.state.target, saved); assert.equal(value.state.conversation.draft, draft);
  assert.equal(value.queries.length, 0); assert.equal(value.reads, 0); assert.equal(value.opens, 0);
  assert.equal(await reopened.getByRole("textbox", { name: "给 AI 导演的消息", exact: true }).inputValue(), draft);
  assert.deepEqual(errors, []);
  await closeFixture();
  const hashes = Object.fromEntries(['scripts/verify-ai-target-directory-ui.mjs','src/renderer/AiGenerationTargetPicker.tsx','src/renderer/AiGenerationBindingIdentity.tsx','src/renderer/AiGenerationPlanPanel.tsx','src/renderer/AiGenerationSubmissionStatus.tsx','src/shared/ai-generation-target-label.ts','src/main/ai/generation-plan.ts','src/main/ai/ipc.ts','src/renderer/ai-director.css','dist-electron/main/ai/ipc.js','dist-electron/main/ai/generation-plan.js','dist-electron/shared/ai-generation-target-label.js','dist/index.html',...fs.readdirSync(path.join(root,'dist/assets')).filter(name=>/\.(?:js|css)$/.test(name)).map(name=>'dist/assets/'+name)].map(name=>[name,createHash('sha256').update(fs.readFileSync(path.join(root,name))).digest('hex')]));
  const report = { productionRendererPreloadIpcAndSqlite: true, network: "all HTTP(S) blocked", directoryAndSessionGateway: "isolated fixture only", paidGeneration: false, persistedAcrossActualAppRestart: true, fullBoundIdsVisible: true, localActionsPinned: true, actualHostsClosed: hostProcesses.every(item=>item.exit?.code===0 && item.exit.signal===null), hostExits:hostProcesses.map(item=>item.exit), temporary, actions, screenshots, screenshotHashes:Object.fromEntries(screenshots.map(file=>[path.basename(file),createHash('sha256').update(fs.readFileSync(file)).digest('hex')])), hashes };
  fs.writeFileSync(path.join(evidence,'report.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify({ ...report, evidence }, null, 2));
} catch (error) {
  fs.writeFileSync(path.join(evidence,'attempt.json'),JSON.stringify({status:'failed',temporary,error:String(error),screenshots,errors},null,2));
  throw error;
} finally {
  if (app) await closeFixture();
  // Preserve the synthetic profile, SQLite and failure evidence; never touch
  // the installed application or clean a path while handles may remain open.
}
