import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { _electron as electron } from "playwright-core";

// Production renderer/preload/trusted IPC + actual bundled engine/bridge.
// Private profile, fixture-only model replies; no production main or real APIs.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const attemptId = randomUUID(), evidence = path.join(root, "test-results", `ai-execution-ui-${attemptId}`);
fs.mkdirSync(evidence);
const sourceFiles = ["scripts/verify-ai-execution-ui.mjs", "src/renderer/AiExecutionDetails.tsx", "src/renderer/ai-director.css",
  "src/main/ai/request-payload.ts", "src/main/ai/api-bridge.ts", "src/main/ai/execution.ts", "src/main/ai/service.ts"];
const sha = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const sourceHashes = Object.fromEntries(sourceFiles.map(file => [file, sha(path.join(root, file))]));
fs.writeFileSync(path.join(evidence, "attempt.json"), JSON.stringify({ attemptId, status: "running", sourceHashes }));
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-execution-ui-"));
const content = path.join(temporary, "content"); fs.mkdirSync(content);
fs.writeFileSync(path.join(content, "brief.txt"), "fixture-script-marker: 灯塔宣传片素材");
const entry = path.join(temporary, "fixture.cjs");
let app;
try {
  fs.writeFileSync(entry, `
const {app,BrowserWindow,dialog,ipcMain,session}=require('electron');
const path=require('node:path');
const root=${JSON.stringify(root)},temporary=${JSON.stringify(temporary)},content=${JSON.stringify(content)};
const {createAppPaths}=require(path.join(root,'dist-electron/core/paths.js'));
const {XinyingDatabase}=require(path.join(root,'dist-electron/core/database.js'));
const {XinyingService}=require(path.join(root,'dist-electron/core/service.js'));
const {AiStore}=require(path.join(root,'dist-electron/main/ai/store.js'));
const {AiRuntime}=require(path.join(root,'dist-electron/main/ai/runtime.js'));
const {AiDirectorService}=require(path.join(root,'dist-electron/main/ai/service.js'));
const {AiApiBridge}=require(path.join(root,'dist-electron/main/ai/api-bridge.js'));
const {registerAiIpc}=require(path.join(root,'dist-electron/main/ai/ipc.js'));
const {registerIpcHandlers}=require(path.join(root,'dist-electron/main/ipc-handlers.js'));
const {IPC}=require(path.join(root,'dist-electron/shared/ipc.js'));
const {AI_MODEL}=require(path.join(root,'dist-electron/shared/ai-contracts.js'));
app.setPath('userData',path.join(temporary,'profile'));
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest((details,callback)=>callback({cancel:/^https?:/.test(details.url)}));
 const paths=createAppPaths(path.join(temporary,'data')),db=new XinyingDatabase(paths.databasePath),core=new XinyingService(db,paths);
 const store=new AiStore(db,{available:()=>true,encrypt:value=>'fixture:'+value,decrypt:value=>value.slice(8)});
 store.configure('https://fixture.invalid/v1','fixture-only-execution-key');
 let requests=0,bodyMarkerSeen=false;
 const provider=async(url,options)=>{
   if(!url.endsWith('/responses'))throw Error('No remote model catalog');
   const body=JSON.parse(options.body);if(body.model!==AI_MODEL)throw Error('Wrong model');requests++;
   if(requests===3)return new Response('private provider error fixture-only-execution-key',{status:429});
   if(requests===4)return new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>reject(Error('fixture stop')),{once:true}));
   bodyMarkerSeen=bodyMarkerSeen||JSON.stringify(body.input).includes('fixture-script-marker');
   const text='已读取指定脚本。本轮只验证本地执行记录，没有上传或生成。';
   const item=requests===1?{id:'tool-1',type:'function_call',namespace:'mcp__xinying_pro',name:'read_file',call_id:'call-1',arguments:JSON.stringify({path:path.join(content,'brief.txt')}),status:'completed'}:{id:'reply-2',type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text,annotations:[]}]};
   const events=[{type:'response.created',response:{id:'response-'+requests,object:'response',status:'in_progress',output:[]}},
    {type:'response.output_item.added',output_index:0,item:requests===1?item:{...item,status:'in_progress',content:[]}},
    ...(requests===1?[]:[{type:'response.output_text.delta',item_id:item.id,output_index:0,content_index:0,delta:text}]),
    {type:'response.output_item.done',output_index:0,item},
    {type:'response.completed',response:{id:'response-'+requests,object:'response',status:'completed',model:AI_MODEL,output:[item],usage:requests===1?{input_tokens:100,output_tokens:20,total_tokens:120,input_tokens_details:{cached_tokens:40}}:{input_tokens:80,output_tokens:10,total_tokens:90}}}];
   return new Response(events.map(event=>'event: '+event.type+'\\ndata: '+JSON.stringify(event)+'\\n\\n').join(''),{headers:{'content-type':'text/event-stream'}});
 };
 const ai=new AiDirectorService(store,new AiRuntime(path.join(temporary,'private-ai')),(url,key,tools,observe)=>new AiApiBridge(url,key,provider,tools,observe),core);
 const id=store.create().conversation.id;store.update(id,{title:'执行明细 · 本地验收',skillName:null});
 ai.workspace.grant(id,{root:content,mode:'read-only',cloudAnalysis:true,platformUpload:false});
 dialog.showMessageBox=async()=>{throw Error('NO GENERATION OR SCRIPT CONFIRMATION');};
 const window=new BrowserWindow({width:1440,height:1000,show:false,webPreferences:{preload:path.join(root,'dist-electron/main/preload.js'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
 const stamp=new Date().toISOString(),idle={phase:'idle',label:'',detail:'',pendingCount:0,current:null,total:null,startedAt:null};
 registerIpcHandlers(window,core,{getAutomationState:()=>idle,withAutomationViewport:action=>action()},{sessionState:async()=>({status:'logged-in',accountLabel:'fixture',checkedAt:stamp})},{},{kick:()=>{throw Error('NO PLATFORM GENERATION');}},{});
 const release=registerAiIpc(window,ai);ipcMain.handle(IPC.updateState,()=>({status:'unsupported',currentVersion:'fixture',message:'isolated'}));
 let shut=false;globalThis.fixture={ai,id,stats:()=>({requests,bodyMarkerSeen,jobs:core.listJobs().length,draft:store.getConversation(id).draft,executions:store.get(id).executions,grant:store.getConversation(id).workspace}),shutdown:async()=>{if(shut)return;shut=true;release();await ai.shutdown();db.close();}};
 await window.loadFile(path.join(root,'dist/index.html'));
});
app.on('window-all-closed',()=>app.quit());
`);
  const cleanEnv = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
  for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) cleanEnv[name] = process.env[name];
  app = await electron.launch({ args: [entry], cwd: temporary, env: cleanEnv });
  const page = await app.firstWindow(); page.setDefaultTimeout(20_000);
  await page.addStyleTag({ content: "*,*::before,*::after{transition-duration:0s!important;animation-duration:0s!important;animation-delay:0s!important;scroll-behavior:auto!important}" });
  // CDP main-context evaluation can interrupt a native SQLite call. Query only
  // on the next event-loop turn, not from a reentrant debugger evaluation.
  const stats = () => app.evaluate(() => new Promise(resolve => setImmediate(() => resolve(globalThis.fixture.stats()))));
  const errors = []; page.on("pageerror", error => errors.push(error.message));
  await page.getByRole("button", { name: "更多", exact: true }).click(); await page.getByRole("button", { name: "AI 导演", exact: true }).click();
  await page.getByRole("textbox", { name: "给 AI 导演的消息", exact: true }).fill("读取指定脚本，仅本机隔离测试，不生成。");
  await page.getByRole("button", { name: "发送", exact: true }).click();
  await page.locator(".ai-execution-details > summary").filter({ hasText: "已完成" }).waitFor();
  const first = page.locator(".ai-execution-details").first();
  assert.equal(await first.getAttribute("open"), null); assert.ok((await first.locator(":scope > summary").innerText()).includes("模型 2 次 · 工具 1 次"));
  assert.ok(!(await page.locator(".ai-composer").innerText()).includes("Token"));
  await first.locator(":scope > summary").click();
  assert.ok((await first.innerText()).includes("180")); assert.ok((await first.innerText()).includes("40（部分：1/2 次请求）"));
  const payload = first.locator(".ai-execution-payload");
  assert.equal(await payload.getAttribute("open"), null, "request structure stays collapsed within the opened execution");
  assert.match(await payload.locator(":scope > summary").innerText(), /^请求结构 · 累计 [\d.]+ (?:B|KiB|MiB) · 观测 2\/2 次$/);
  await payload.locator(":scope > summary").click();
  assert.ok((await payload.innerText()).includes("UTF-8 JSON 字节数不是 Token"));
  assert.ok((await payload.innerText()).includes("图像字节也不等于图像 Token"));
  assert.ok((await payload.innerText()).includes("只保存数字，不保存请求原文"));
  const initial = await stats();
  assert.equal(initial.bodyMarkerSeen, true); assert.equal(initial.requests, 2); assert.equal(initial.jobs, 0);
  assert.equal(initial.executions[0].modelRequests.input.tokens, 180); assert.equal(initial.executions[0].tools[0].completed, 1);
  const measured = initial.executions[0].modelRequests.payload;
  assert.equal(measured.reportedRequests, 2); assert.ok(measured.bytes >= measured.maxRequestBytes && measured.maxRequestBytes > 0);
  assert.ok(measured.instructionBytes > 0 && measured.toolSchemaBytes > 0 && measured.toolResultBytes > 0);
  assert.equal(measured.repeatedExactToolDefinitions, 0);
  for (const marker of [temporary, "fixture-script-marker", "fixture-only-execution-key", "private provider error"]) assert.ok(!JSON.stringify(initial.executions).includes(marker));
  const screenshots = [], geometries = [];
  for (const [width, height] of [[1440, 1000], [1120, 760]]) {
    await page.setViewportSize({ width, height });
    for (const theme of ["light", "dark"]) {
      await page.evaluate(async theme => { document.documentElement.dataset.theme = theme; await document.fonts.ready; await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))); }, theme);
      await payload.evaluate(node => { const scroller = document.querySelector(".ai-transcript"); scroller.scrollTop += node.getBoundingClientRect().top - scroller.getBoundingClientRect().top; });
      const geometry = await page.evaluate(() => {
        const box = selector => { const node = document.querySelector(selector), rect = node.getBoundingClientRect(); return { top: rect.top, bottom: rect.bottom, width: node.clientWidth, scrollWidth: node.scrollWidth }; };
        return { composer: box(".ai-composer"), tabbar: box(".global-tabbar"), transcript: box(".ai-transcript"), details: box(".ai-execution-details"), payload: box(".ai-execution-payload"), payloadSummary: box(".ai-execution-payload > summary"), page: box(".page-content") };
      });
      assert.ok(geometry.composer.bottom <= geometry.tabbar.top + 1, `composer clipped at ${width}/${theme}`);
      for (const name of ["transcript", "details", "payload", "page"]) assert.ok(geometry[name].scrollWidth <= geometry[name].width + 2, `${name} overflow at ${width}/${theme}`);
      assert.ok(geometry.payloadSummary.top >= geometry.transcript.top - 2 && geometry.payloadSummary.bottom <= geometry.transcript.bottom + 2, `payload summary must actually be visible at ${width}/${theme}`);
      geometries.push({ width, height, theme, ...geometry });
      const output = path.join(root, "test-results", `ai-execution-${width}-${theme}.png`); await page.screenshot({ path: output, animations: "disabled" }); screenshots.push(output);
      // A short transcript cannot display every row at once. Prove that each
      // measured value and the disclaimer remain reachable by its one existing
      // scroller, without moving the composer or adding a nested scroll area.
      for (const child of await payload.locator("dl > div, p").all()) {
        const reachable = await child.evaluate(node => {
          const scroller = document.querySelector(".ai-transcript");
          scroller.scrollTop += node.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
          const box = node.getBoundingClientRect(), container = scroller.getBoundingClientRect();
          return { top: box.top, bottom: box.bottom, containerTop: container.top, containerBottom: container.bottom,
            composerBottom: document.querySelector(".ai-composer").getBoundingClientRect().bottom };
        });
        assert.ok(reachable.top >= reachable.containerTop - 2 && reachable.bottom <= reachable.containerBottom + 2, `unreachable payload field at ${width}/${theme}`);
        assert.equal(reachable.composerBottom, geometry.composer.bottom, "only transcript scrolling may move the statistics");
      }
      const footer = path.join(root, "test-results", `ai-execution-${width}-${theme}-footer.png`); await page.screenshot({ path: footer, animations: "disabled" }); screenshots.push(footer);
    }
  }
  await page.getByRole("textbox", { name: "给 AI 导演的消息", exact: true }).fill("保留这段未发送的草稿");
  const draftDeadline = Date.now() + 10_000;
  while ((await stats()).draft !== "保留这段未发送的草稿" && Date.now() < draftDeadline) await delay(50);
  assert.equal((await stats()).draft, "保留这段未发送的草稿", "wait for actual debounced SQLite persistence before reload");
  await page.reload();
  await page.getByRole("button", { name: "更多", exact: true }).click(); await page.getByRole("button", { name: "AI 导演", exact: true }).click();
  await page.locator(".ai-execution-details").waitFor();
  assert.equal(await page.locator(".ai-execution-details").getAttribute("open"), null);
  assert.equal(await page.locator(".ai-execution-payload").getAttribute("open"), null);
  await page.waitForFunction(() => document.querySelector('#ai-director-prompt')?.value === "保留这段未发送的草稿");
  assert.equal(await page.getByRole("textbox", { name: "给 AI 导演的消息", exact: true }).inputValue(), "保留这段未发送的草稿");
  assert.equal((await stats()).requests, 2, "reload must not issue inference");
  assert.deepEqual((await stats()).executions[0].modelRequests.payload, measured, "reload must retain the exact persisted numeric request structure");
  await page.getByRole("textbox", { name: "给 AI 导演的消息", exact: true }).fill("隔离失败测试"); await page.getByRole("button", { name: "发送", exact: true }).click();
  await page.locator(".ai-execution-details > summary").filter({ hasText: "未完成" }).waitFor();
  const failed = page.locator(".ai-execution-details").last(); await failed.locator(":scope > summary").click(); assert.ok((await failed.innerText()).includes("未返回用量"));
  assert.ok((await failed.locator(".ai-execution-payload > summary").innerText()).includes("观测 1/1 次"), "known outgoing bytes do not fabricate missing provider usage");
  assert.ok(!(await page.locator("body").innerText()).includes("fixture-only-execution-key"));
  await page.getByRole("textbox", { name: "给 AI 导演的消息", exact: true }).fill("隔离中断测试"); await page.getByRole("button", { name: "发送", exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll(".ai-execution-details > summary").length === 3 && [...document.querySelectorAll(".ai-execution-details > summary")].at(-1).textContent.includes("模型 1 次"));
  await page.getByRole("button", { name: "停止", exact: true }).click(); await page.locator(".ai-execution-details > summary").filter({ hasText: "已停止" }).waitFor();
  await app.evaluate(() => new Promise((resolve, reject) => setImmediate(() => globalThis.fixture.ai.shutdown().then(resolve, reject))));
  const final = await stats(); assert.equal(final.requests, 4); assert.equal(final.jobs, 0); assert.equal(final.executions[2].modelRequests.pending, 0); assert.equal(final.executions[2].modelRequests.interrupted, 1);
  assert.deepEqual(errors, []); await app.evaluate(() => new Promise((resolve, reject) => setImmediate(() => globalThis.fixture.shutdown().then(resolve, reject))));
  for (const [file, hash] of Object.entries(sourceHashes)) assert.equal(sha(path.join(root, file)), hash, `UI verification source changed: ${file}`);
  const retainedScreenshots = screenshots.map(file => { const destination = path.join(evidence, path.basename(file)); fs.copyFileSync(file, destination, fs.constants.COPYFILE_EXCL); assert.equal(sha(file), sha(destination)); return destination; });
  const report = { attemptId, verifiedAt: new Date().toISOString(), sourceHashes, verified: ["production renderer/preload/trusted IPC/store", "actual bundled engine, controlled local tool and fixture API bridge", "two-request totals and partial cache coverage", "nested content-free payload details collapsed by default and exact SQLite values retained after reload", "failed HTTP usage stays unknown despite observed outgoing bytes; interrupted HTTP drains", "content-free diagnostics, no credential leakage or platform jobs", "two desktop sizes/both themes with anchored composer/navigation and every payload field reachable"], measured, geometries, screenshots: retainedScreenshots, realServiceCalls: 0, liveApiVerified: false, liveGenerationVerified: false };
  fs.writeFileSync(path.join(evidence, "report.json"), JSON.stringify(report, null, 2), { flag: "wx" });
  fs.writeFileSync(path.join(evidence, "attempt.json"), JSON.stringify({ attemptId, status: "passed", finishedAt: report.verifiedAt, sourceHashes }));
  fs.writeFileSync(path.join(root, "test-results/ai-execution-ui.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  fs.writeFileSync(path.join(evidence, "attempt.json"), JSON.stringify({ attemptId, status: "failed", finishedAt: new Date().toISOString(), sourceHashes, error: String(error.stack ?? error) }));
  if (app) {
    const page = await app.firstWindow().catch(() => null);
    if (page) {
      console.error("execution UI failure", await page.locator(".ai-chat").innerText().catch(() => "unavailable"));
      await page.screenshot({ path: path.join(evidence, "failure.png") }).catch(() => {});
    }
    console.error("execution fixture state", await app.evaluate(() => new Promise(resolve => setImmediate(() => resolve(globalThis.fixture.stats())))).catch(() => "unavailable"));
  }
  throw error;
} finally {
  if (app) {
    await app.evaluate(() => new Promise((resolve, reject) => setImmediate(() => globalThis.fixture?.shutdown().then(resolve, reject)))).catch(() => undefined);
    await app.close().catch(() => undefined);
  }
  assert.equal(path.dirname(temporary), os.tmpdir()); assert.ok(path.basename(temporary).startsWith("xinying-ai-execution-ui-"));
  await fs.promises.rm(temporary, { recursive: true, force: true, maxRetries: 12, retryDelay: 100 });
}
