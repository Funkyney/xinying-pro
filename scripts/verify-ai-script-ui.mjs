import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";

// Dedicated isolated main; production renderer/preload/IPC/core/script runner.
// NEVER start production main or its external Codex integration registration.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-script-ui-"));
const content = path.join(temporary, "content"); fs.mkdirSync(content);
const script = path.join(content, "fixture.cjs");
const code = 'const fs=require("node:fs"); console.log(JSON.stringify({args:process.argv.slice(2),hasProKey:!!process.env.XINYING_AI_SESSION_KEY,hasOpenaiKey:!!process.env.OPENAI_API_KEY})); fs.writeFileSync("script-output.txt","fixture only"); if(process.argv.includes("--wait"))setInterval(()=>{},100);';
fs.writeFileSync(script, code);
const pythonScript = path.join(content, "fixture.py");
fs.writeFileSync(pythonScript, 'import json,sys,pathlib,sqlite3,ssl,argparse\nprint(json.dumps({"version":list(sys.version_info[:3]),"isolated":sys.flags.isolated,"noSite":sys.flags.no_site}))\n');
const entry = path.join(temporary, "fixture.cjs");
fs.writeFileSync(entry, `
const {app,BrowserWindow,dialog,ipcMain,session}=require('electron');
const fs=require('node:fs'),path=require('node:path');
const root=${JSON.stringify(root)},temporary=${JSON.stringify(temporary)},content=${JSON.stringify(content)},script=${JSON.stringify(script)};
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
 const paths=createAppPaths(path.join(temporary,'pro-data')),db=new XinyingDatabase(paths.databasePath),core=new XinyingService(db,paths);
 const project=core.createProject({name:'本地脚本隔离验收',prompt:'原提示词保留'});
 const store=new AiStore(db,{available:()=>false,encrypt:value=>value,decrypt:value=>value});
 const ai=new AiDirectorService(store,new AiRuntime(path.join(temporary,'private-ai')),undefined,core);
 const skillSource=path.join(temporary,'skill-source');fs.mkdirSync(path.join(skillSource,'scripts'),{recursive:true});
 fs.writeFileSync(path.join(skillSource,'SKILL.md'),'---\\nname: seedance-runtime-fixture\\ndescription: Isolated runtime dependency fixture\\nlicense: MIT\\n---\\nFixture only.');
 fs.copyFileSync(path.join(content,'fixture.py'),path.join(skillSource,'scripts','fixture.py'));
 fs.writeFileSync(path.join(skillSource,'requirements.txt'),'fixture-never-install');
 fs.writeFileSync(path.join(skillSource,'scripts','fixture.ps1'),"throw 'NEVER'");
 ai.skillManager.importDirectory(skillSource);
 const id=store.create(project.id).conversation.id;
 ai.workspace.grant(id,{root:content,mode:'full-access',cloudAnalysis:false,platformUpload:false});
 let response=0,checked=false,dialogs=0;
 dialog.showMessageBox=async(_window,options)=>{
  if(options.title!=='确认运行本地脚本（完全访问）')throw Error('Unexpected native dialog: '+options.title);
  if(options.defaultId!==0||options.cancelId!==0||options.checkboxChecked!==false)throw Error('Native script confirmation must default to cancel/unchecked');
  if(!options.detail.includes('非沙箱')||!options.detail.includes('SHA-256')||!options.detail.includes('解释器')||!options.detail.includes('不会自动安装依赖'))throw Error('Risk/source detail missing');
  dialogs++; return {response,checkboxChecked:checked};
 };
 const window=new BrowserWindow({width:1440,height:1000,show:false,webPreferences:{preload:path.join(root,'dist-electron/main/preload.js'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
 const stamp=new Date().toISOString(),idle={phase:'idle',label:'',detail:'',pendingCount:0,current:null,total:null,startedAt:null};
 registerIpcHandlers(window,core,{getAutomationState:()=>idle,withAutomationViewport:action=>action()},{sessionState:async()=>({status:'logged-in',accountLabel:'隔离fixture',checkedAt:stamp})},{},{kick:()=>{throw Error('NO PLATFORM GENERATION');}},{});
 registerAiIpc(window,ai);
 ipcMain.handle(IPC.updateState,()=>({status:'unsupported',currentVersion:'fixture',message:'isolated'}));
 globalThis.fixture={ai,db,id,stats:()=>({dialogs,runs:ai.workspace.scriptRuns(id),jobs:core.listJobs().length,hasOutput:fs.existsSync(path.join(content,'script-output.txt')),original:fs.readFileSync(script,'utf8'),grant:store.getConversation(id).workspace}),approval:(value,check)=>{response=value;checked=check;}};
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
    await page.getByRole("button", { name: "切换本地文件工作区", exact: true }).click();
    const runner = page.locator(".ai-script-runner");
    assert.equal(await runner.evaluate(node => node.open), false);
    await runner.locator(":scope > summary").click();
    await runner.getByLabel("本地脚本路径", { exact: true }).fill(script);
    await page.waitForFunction(() => ![...document.querySelectorAll('.ai-script-runner button')].find(node => node.textContent === '检查并确认运行').disabled);
    return runner;
  };
  let runner = await enter();
  // Cancel is default. Choosing Run without risk acknowledgment also cancels.
  await runner.getByRole("button", { name: "检查并确认运行", exact: true }).click();
  await runner.getByText("未运行，已取消", { exact: true }).waitFor();
  assert.equal((await app.evaluate(() => globalThis.fixture.stats())).hasOutput, false);
  await app.evaluate(() => globalThis.fixture.approval(1, false));
  await runner.getByRole("button", { name: "检查并确认运行", exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('.ai-script-record').length === 2);
  assert.equal((await app.evaluate(() => globalThis.fixture.stats())).hasOutput, false);
  await app.evaluate(() => globalThis.fixture.approval(1, true));
  await runner.getByLabel("脚本参数JSON数组").fill(JSON.stringify(["a b", "$(NOT_A_SHELL)"]));
  await runner.getByRole("button", { name: "检查并确认运行", exact: true }).click();
  await runner.getByText("已正常退出", { exact: true }).waitFor();
  const complete = await app.evaluate(() => globalThis.fixture.stats());
  assert.equal(complete.dialogs, 3); assert.equal(complete.runs[0].status, "completed"); assert.equal(complete.hasOutput, true);
  assert.deepEqual(JSON.parse(complete.runs[0].stdout), { args: ["a b", "$(NOT_A_SHELL)"], hasProKey: false, hasOpenaiKey: false });
  assert.equal(complete.original, code); assert.equal(complete.jobs, 0); assert.equal(complete.grant.cloudAnalysis, false); assert.equal(complete.grant.platformUpload, false);
  // A real renderer reload recovers the durable receipt without another run.
  await page.reload(); runner = await enter();
  await runner.getByText("已正常退出", { exact: true }).waitFor(); assert.equal((await app.evaluate(() => globalThis.fixture.stats())).dialogs, 3);
  // Run an intentionally waiting local fixture, then stop through production IPC.
  await runner.getByLabel("脚本参数JSON数组").fill('["--wait"]');
  await runner.getByRole("button", { name: "检查并确认运行", exact: true }).click();
  await runner.getByText("运行中", { exact: true }).waitFor();
  const stop = runner.getByRole("button", { name: "停止此脚本", exact: true }); assert.equal(await stop.isEnabled(), true);
  await stop.click(); await runner.getByText("已停止，需核对", { exact: true }).waitFor();
  const screenshots = [];
  for (const [width, height] of [[1440, 1000], [1120, 760]]) {
    await page.setViewportSize({ width, height });
    await runner.scrollIntoViewIfNeeded();
    const measure = await page.evaluate(() => {
      const sidebar=document.querySelector('.ai-file-sidebar'), composer=document.querySelector('.ai-composer').getBoundingClientRect(), nav=document.querySelector('.global-tabbar').getBoundingClientRect();
      return {width:sidebar.clientWidth,scrollWidth:sidebar.scrollWidth,height:sidebar.clientHeight,scrollHeight:sidebar.scrollHeight,composerBottom:composer.bottom,navTop:nav.top,pageScroll:document.querySelector('.page-content').scrollTop};
    });
    assert.ok(measure.width > 200 && measure.scrollWidth <= measure.width + 2, `sidebar horizontal overflow at ${width}`);
    assert.ok(measure.composerBottom <= measure.navTop + 1 && measure.pageScroll === 0, `composer displaced at ${width}`);
    for (const theme of ["light", "dark"]) {
      await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
      const output = path.join(root, "test-results", `ai-script-runner-${width}-${theme}.png`);
      await page.screenshot({ path: output, animations: "disabled" }); screenshots.push(output);
    }
  }
  // The real managed Python path must also pass the production renderer,
  // trusted IPC and independent native confirmation, not only a Node probe.
  await runner.getByLabel("本地脚本路径", { exact: true }).fill(pythonScript);
  await runner.getByLabel("脚本参数JSON数组").fill("[]");
  await runner.getByRole("button", { name: "检查并确认运行", exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.ai-script-record')?.textContent.includes('"isolated": 1'));
  const python = (await app.evaluate(() => globalThis.fixture.stats())).runs[0];
  assert.equal(python.status, "completed"); assert.equal(python.runtime, "python");
  assert.match(python.interpreter, /vendor[\\/]python-runtime[\\/]win32-x64[\\/]python\.exe$/);
  assert.deepEqual(JSON.parse(python.stdout), { version: [3, 14, 10], isolated: 1, noSite: 1 });
  await page.getByRole("button", { name: "更多", exact: true }).click();
  await page.getByRole("button", { name: "设置", exact: true }).click();
  const dependencies = page.getByLabel("seedance-runtime-fixture 运行依赖", { exact: true });
  await dependencies.getByText(/Python 3\.14\.10/).waitFor();
  assert.match(await dependencies.innerText(), /Pro 内置/);
  assert.match(await dependencies.innerText(), /未自动安装或验证/);
  assert.match(await dependencies.innerText(), /不会改用 Shell/);
  await page.setViewportSize({ width: 1120, height: 760 });
  for (const theme of ["light", "dark"]) {
    await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    await dependencies.scrollIntoViewIfNeeded();
    const measure = await dependencies.evaluate(node => ({ width: node.clientWidth, scrollWidth: node.scrollWidth, top: node.getBoundingClientRect().top, bottom: node.getBoundingClientRect().bottom }));
    assert.ok(measure.scrollWidth <= measure.width + 2 && measure.top >= 0 && measure.bottom <= 760);
    const output = path.join(root, "test-results", "ai-skill-runtime-1120-" + theme + ".png");
    await page.screenshot({ path: output, animations: "disabled" }); screenshots.push(output);
  }
  const end = await app.evaluate(async () => { const f=globalThis.fixture; await f.ai.shutdown(); return f.stats(); });
  assert.equal(end.dialogs, 5); assert.equal(end.jobs, 0); assert.equal(end.runs[0].status, "completed"); assert.equal(end.runs[1].status, "stopped");
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({verified:["production renderer/preload/trusted IPC/core", "cancel-default and unchecked native risk confirmation", "real isolated Electron-as-Node script process", "literal argv and no inherited Pro API keys", "durable receipt after renderer reload without rerun", "independent stop waits actual process close", "anchored composer and sidebar-only scrolling at two desktop sizes/both themes", "real Pro-managed Python with stdlib through renderer and native confirmation", "truthful dependency, unsupported-script and no-auto-install states in settings"],screenshots,realModel:false,realPlatform:false,paidGeneration:false},null,2));
} finally {
  if (app) {
    await app.evaluate(async () => { await globalThis.fixture?.ai.shutdown(); globalThis.fixture?.db.close(); }).catch(() => undefined);
    await app.close().catch(() => undefined);
  }
  assert.equal(path.dirname(temporary), os.tmpdir()); assert.ok(path.basename(temporary).startsWith("xinying-ai-script-ui-"));
  await fs.promises.rm(temporary, { recursive: true, force: true, maxRetries: 12, retryDelay: 100 });
}
