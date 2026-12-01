import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { _electron as electron } from "playwright-core";

// Production renderer/preload/trusted IPC/service + actual FFmpeg. All model
// and browser HTTP(S) calls are blocked. Native approval/audio API are fixtures.
// --packaged uses a byte-identical EXE/runtime copy with a fixture-only main.
// Never launch the original package: Electron may ignore a supplied entry path
// and start its production main. Its ASAR is loaded by absolute path instead.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), require = createRequire(import.meta.url);
assert.ok(process.argv.length === 2 || process.argv.length === 4 && process.argv[2] === "--packaged",
  "Usage: verify-ai-audio-ui.mjs [--packaged <local-preview-win-unpacked-directory>]");
const packaged = process.argv.length === 4;
if (packaged) assert.equal(process.platform, "win32", "Packaged audio UI has not been verified on Mac");
const directory = packaged ? fs.realpathSync(path.resolve(process.argv[3])) : null;
const packageExecutable = directory && path.join(directory, "心影Pro.exe"), asar = directory && path.join(directory, "resources/app.asar");
const sha256 = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const before = packaged ? { executable: sha256(packageExecutable), asar: sha256(asar) } : null;
const productionRoot = asar ?? root;
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-audio-ui-")), content = path.join(temporary, "content"); fs.mkdirSync(content);
fs.writeFileSync(path.join(content, "带音轨的竖屏参考.mp4"), Buffer.from(require("../tests/fixtures/ai-media.json").portraitAudio1, "base64"));
let entry = path.join(temporary, "fixture.cjs"), hostExecutable, copiedResources;
const resourceCopies = [];
let app;
try {
  if (packaged) {
    // Only root runtime files, Chromium locales and approved media resources
    // are copied. There is no original app.asar in the disposable host, so a
    // command-line entry being ignored cannot start the production app.
    const host = path.join(temporary, "host"); fs.mkdirSync(host);
    const copyTree = (source, target) => {
      const stat = fs.lstatSync(source); assert.equal(stat.isSymbolicLink(), false, `No linked fixture resource: ${source}`);
      if (stat.isDirectory()) {
        fs.mkdirSync(target);
        for (const name of fs.readdirSync(source)) copyTree(path.join(source, name), path.join(target, name));
      } else {
        assert.ok(stat.isFile()); fs.copyFileSync(source, target);
        assert.equal(sha256(target), sha256(source)); resourceCopies.push({ path: path.relative(directory, source), sha256: sha256(target) });
      }
    };
    for (const name of fs.readdirSync(directory)) {
      const source = path.join(directory, name), stat = fs.lstatSync(source);
      if (stat.isFile() || name === "locales") copyTree(source, path.join(host, name));
    }
    copiedResources = path.join(host, "resources"); fs.mkdirSync(copiedResources);
    copyTree(path.join(directory, "resources/media-tools"), path.join(copiedResources, "media-tools"));
    const fixtureApp = path.join(copiedResources, "app"); fs.mkdirSync(fixtureApp);
    fs.writeFileSync(path.join(fixtureApp, "package.json"), JSON.stringify({ name: "xinying-audio-ui-fixture", version: "0.0.0", main: "fixture.cjs" }));
    entry = path.join(fixtureApp, "fixture.cjs"); hostExecutable = path.join(host, "心影Pro.exe");
    assert.equal(sha256(hostExecutable), before.executable);
    assert.equal(fs.existsSync(path.join(copiedResources, "app.asar")), false);
  }
  fs.writeFileSync(entry, `
const {app,BrowserWindow,dialog,ipcMain,session}=require('electron');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=${JSON.stringify(productionRoot)},temporary=${JSON.stringify(temporary)},content=${JSON.stringify(content)},packaged=${packaged};
if(packaged){
 if(process.resourcesPath!==${JSON.stringify(copiedResources)})throw Error('Unexpected fixture resource directory');
 if(fs.existsSync(path.join(process.resourcesPath,'app.asar')))throw Error('Production main must not be a host entry');
 const packageJson=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
 if(!/^0\\.5\\.0-local\\.ai-client\\.\\d+$/.test(packageJson.version))throw Error('Only the local preview package is accepted');
}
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
const {AiAudioTranscription}=require(path.join(root,'dist-electron/main/ai/audio-transcription.js'));
const {registerAiIpc}=require(path.join(root,'dist-electron/main/ai/ipc.js'));
const {registerIpcHandlers}=require(path.join(root,'dist-electron/main/ipc-handlers.js'));
const {IPC}=require(path.join(root,'dist-electron/shared/ipc.js'));
const {resolveAiMediaBinary}=require(path.join(root,'dist-electron/main/ai/media-binaries.js'));
fs.mkdirSync(path.join(temporary,'profile'));
app.setPath('userData',path.join(temporary,'profile'));app.setPath('sessionData',path.join(temporary,'profile'));
// Hidden fixture windows still need compositor frames for screenshot evidence.
// This changes the disposable test host only, not production preferences.
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-renderer-backgrounding');
globalThis.fetch=async()=>{throw Error('NO REAL MODEL OR CLOUD REQUEST');};
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest((details,callback)=>callback({cancel:/^https?:/.test(details.url)}));
 const paths=createAppPaths(path.join(temporary,'data')),db=new XinyingDatabase(paths.databasePath),core=new XinyingService(db,paths);
 const store=new AiStore(db,{available:()=>true,encrypt:value=>'fixture:'+value,decrypt:value=>value.slice(8)});
 store.configure('https://fixture.invalid/v1','fixture-only-api-key');
 let uploads=0,dialogs=0,approve=false,clearingDialogs=0,approveClear=false,storageQueries=0,seededId=null,seedBefore=null;
 const ai=new AiDirectorService(store,new AiRuntime(path.join(temporary,'private-ai')),undefined,core,null,(settings,workspace)=>new AiAudioTranscription(settings,workspace,async(url,options)=>{
   if(url!=='https://fixture.invalid/v1/audio/transcriptions'||options.redirect!=='error')throw Error('Unexpected fixture URL');
   const form=options.body;if(form.get('model')!=='gpt-transcribe'||form.get('file').name!=='audio-001.wav')throw Error('Bad multipart');
   const bytes=Buffer.from(await form.get('file').arrayBuffer());if(bytes.toString('ascii',0,4)!=='RIFF'||bytes.length>=25000000)throw Error('Not bounded real WAV');
   uploads++;return new Response(JSON.stringify({text:'第一段：窗边人物看向镜头。第二段：保持参考素材顺序。这是隔离测试文字，不是真实语音识别。',languages:[{code:'zh-cn'}]}));
 }));
 const id=store.create().conversation.id;store.update(id,{title:'音轨转写 · 隔离验收'});
 ai.workspace.grant(id,{root:content,mode:'read-only',cloudAnalysis:true,platformUpload:false});
 const listStorage=ai.transcription.listStorage?.bind(ai.transcription);
 if(listStorage)ai.transcription.listStorage=(...args)=>{storageQueries++;return listStorage(...args);};
 dialog.showMessageBox=async(_window,options)=>{
   if(options.defaultId!==0||options.cancelId!==0)throw Error('Confirmation must default to cancel');
   if(options.title==='清理本机转写文字'){
     if(!options.detail.includes('未知回执全部保留')||!options.detail.includes('不是安全擦除')||options.detail.includes('fixture-only-api-key'))throw Error('Unsafe storage confirmation');
     clearingDialogs++;return {response:approveClear?1:0};
   }
   if(options.title!=='确认辅助音频转写（可能收费）')throw Error('Unexpected confirmation');dialogs++;return {response:approve?1:0};
 };
 const window=new BrowserWindow({width:1440,height:1000,show:false,webPreferences:{preload:path.join(root,'dist-electron/main/preload.js'),contextIsolation:true,nodeIntegration:false,sandbox:true,backgroundThrottling:false}});
 const stamp=new Date().toISOString(),idle={phase:'idle',label:'',detail:'',pendingCount:0,current:null,total:null,startedAt:null};
 registerIpcHandlers(window,core,{getAutomationState:()=>idle,withAutomationViewport:action=>action()},{sessionState:async()=>({status:'logged-in',accountLabel:'fixture',checkedAt:stamp})},{},{kick:()=>{throw Error('NO HEART GENERATION');}},{});
 const release=registerAiIpc(window,ai);ipcMain.handle(IPC.updateState,()=>({status:'unsupported',currentVersion:'fixture',message:'isolated'}));
 const hashes=()=>fs.readdirSync(content).map(file=>[file,crypto.createHash('sha256').update(fs.readFileSync(path.join(content,file))).digest('hex')]);
 const provenance=()=>{
   const files=['dist/index.html','dist-electron/main/preload.js','dist-electron/main/ai/ipc.js','dist-electron/main/ai/service.js','dist-electron/main/ai/workspace.js','dist-electron/main/ai/audio-transcription.js','dist-electron/main/ai/audio-preparation.js','dist-electron/main/ai/media-binaries.js','dist-electron/main/ai/tool-server.js'];
   for(const name of fs.readdirSync(path.join(root,'dist/assets')))if(/\\.(?:js|css)$/.test(name))files.push('dist/assets/'+name);
   const buildHashes=Object.fromEntries(files.map(name=>[name,crypto.createHash('sha256').update(fs.readFileSync(path.join(root,name))).digest('hex')]));
   const decoder=resolveAiMediaBinary('ffmpeg');
   if(packaged&&!decoder.startsWith(path.join(process.resourcesPath,'media-tools')+path.sep))throw Error('Not a packaged decoder');
   return {buildHashes,decoder,hostVersion:process.versions.electron,userData:app.getPath('userData'),entry:app.getAppPath()};
 };
 const seedHistory=()=>{
   const row=db.db.prepare("SELECT data_json FROM ai_audio_transcriptions WHERE json_extract(data_json,'$.receipt.status')='completed' LIMIT 1").get();
   if(!row)throw Error('Need genuine fixture upload receipt first');
   const insert=db.db.prepare('INSERT INTO ai_audio_transcriptions(request_id,conversation_id,data_json) VALUES (?,?,?)');
   for(let index=0;index<24;index++){
     const record=JSON.parse(row.data_json);record.receipt.requestId=crypto.randomUUID();
     if(index===23){record.receipt.status='unknown';record.receipt.segments.push({...record.receipt.segments[0],index:1,status:'unknown'});delete record.receipt.segments[1].text;seededId=record.receipt.requestId;seedBefore=record;}
     insert.run(record.receipt.requestId,id,JSON.stringify(record));
   }
   return {requestId:seededId,conversationId:id,path:seedBefore.receipt.path};
 };
 const storageState=()=>{
   const after=JSON.parse(db.db.prepare('SELECT data_json FROM ai_audio_transcriptions WHERE request_id=?').get(seededId).data_json);
   const expected=structuredClone(seedBefore);for(const segment of expected.receipt.segments)delete segment.text;
   expected.receipt.updatedAt=after.receipt.updatedAt;expected.receipt.textClearedAt=after.receipt.textClearedAt;
   return {status:after.receipt.status,cleared:Boolean(after.receipt.textClearedAt),onlyTextRedacted:JSON.stringify(after)===JSON.stringify(expected),segmentStates:after.receipt.segments.map(segment=>segment.status)};
 };
 globalThis.fixture={approve:()=>{approve=true;},approveClear:()=>{approveClear=true;},seedHistory,storageState,hashes,provenance,stats:()=>({uploads,dialogs,clearingDialogs,storageQueries,jobs:core.listJobs().length,grant:store.getConversation(id).workspace}),shutdown:async()=>{release();await ai.shutdown();db.close();}};
 await window.loadFile(path.join(root,'dist/index.html'));
});
app.on('window-all-closed',()=>app.quit());
`);
  const cleanEnv = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
  for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) cleanEnv[name] = process.env[name];
  app = await electron.launch({ ...(packaged ? { executablePath: hostExecutable } : {}), args: packaged ? [] : [entry], cwd: temporary, env: cleanEnv });
  const page = await app.firstWindow(); page.setDefaultTimeout(15_000); const errors = [], screenshots = [], geometry = [];
  // Capture final static layout, not an intermediate theme/smooth-scroll frame.
  // Production animation code remains untouched, as with animations:'disabled'.
  await page.addStyleTag({ content: "*,*::before,*::after{transition-duration:0s!important;animation-duration:0s!important;animation-delay:0s!important;scroll-behavior:auto!important}" });
  const takeScreenshot = async output => {
    if (!packaged) return page.screenshot({ path: output, animations: "disabled" });
    // CDP captureScreenshot can wait indefinitely for a compositor frame in a
    // hidden packaged host. Electron's native capturePage explicitly captures
    // that hidden webContents without showing a window or changing the app.
    await page.evaluate(async () => { await document.fonts.ready; await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))); });
    const image = await app.evaluate(async ({ BrowserWindow }) => {
      let deadline;
      const value = await Promise.race([BrowserWindow.getAllWindows()[0].webContents.capturePage(),
        new Promise((_, reject) => { deadline = setTimeout(() => reject(Error("Hidden UI capture did not produce a frame")), 15_000); })]).finally(() => clearTimeout(deadline));
      return { png: value.toPNG().toString("base64"), size: value.getSize(), empty: value.isEmpty() };
    });
    assert.equal(image.empty, false);
    const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    assert.deepEqual(image.size, viewport);
    const bytes = Buffer.from(image.png, "base64"); assert.ok(bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])));
    assert.ok(bytes.length > 10_000, "A blank or missing frame is not UI verification");
    fs.writeFileSync(output, bytes);
  };
  assert.equal(await page.evaluate(() => window.location.href), new URL(`file:///${productionRoot.replace(/\\/g, "/")}/dist/index.html`).href);
  const provenance = await app.evaluate(() => globalThis.fixture.provenance());
  assert.equal(provenance.userData, path.join(temporary, "profile"));
  for (const [file, hash] of Object.entries(provenance.buildHashes)) assert.equal(hash, sha256(path.join(root, file)), `Stale packaged UI/module: ${file}`);
  if (packaged) assert.equal(provenance.entry, path.dirname(entry));
  page.on("pageerror", error => errors.push(error.message)); const hashes = await app.evaluate(() => globalThis.fixture.hashes());
  await page.getByRole("button", { name: "更多", exact: true }).click(); await page.getByRole("button", { name: "设置", exact: true }).click();
  const settings = page.locator(".ai-audio-settings"); await settings.waitFor(); assert.equal(await settings.getAttribute("open"), null);
  await settings.locator(":scope > summary").click(); await settings.getByLabel("启用辅助音频转写", { exact: true }).waitFor();
  assert.equal(await settings.getByLabel("启用辅助音频转写", { exact: true }).isChecked(), false);
  await settings.getByLabel("启用辅助音频转写", { exact: true }).check();
  assert.equal((await app.evaluate(() => globalThis.fixture.stats())).uploads, 0);
  for (const [width, height] of [[1440, 1000], [1120, 760]]) for (const theme of ["light", "dark"]) {
    await page.setViewportSize({ width, height }); await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    await settings.scrollIntoViewIfNeeded();
    const box = await settings.evaluate(node => { const rect = node.getBoundingClientRect(), bar = document.querySelector(".global-tabbar").getBoundingClientRect(); return { bottom: rect.bottom, navTop: bar.top, width: node.clientWidth, scrollWidth: node.scrollWidth }; });
    assert.ok(box.bottom <= box.navTop + 1); assert.ok(box.scrollWidth <= box.width + 2); geometry.push({ page: "settings", viewportWidth: width, viewportHeight: height, theme, ...box });
    const output = path.join(root, "test-results", `ai-audio${packaged ? "-packaged" : ""}-settings-${width}-${theme}.png`); await takeScreenshot(output); screenshots.push(output);
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole("button", { name: "更多", exact: true }).click();
  // Settings scrolling can collapse the floating bar: its first press expands
  // the existing bar, not the menu. Follow the observed product interaction.
  if (!await page.getByRole("button", { name: "AI 导演", exact: true }).isVisible()) await page.getByRole("button", { name: "更多", exact: true }).click();
  await page.getByRole("button", { name: "AI 导演", exact: true }).click();
  await page.getByRole("button", { name: "切换本地文件工作区", exact: true }).click();
  await page.locator(".ai-file-list button").filter({ hasText: "带音轨的竖屏参考.mp4" }).click();
  const preview = page.getByRole("region", { name: "本地文件预览", exact: true }), audio = preview.locator(".ai-audio-transcript");
  await audio.waitFor(); assert.equal(await audio.getAttribute("open"), null); await audio.locator("summary").click();
  const start = audio.getByRole("button", { name: "准备转写（上传前确认）", exact: true }); await start.click();
  await audio.getByRole("region", { name: "音频转写结果", exact: true }).getByRole("status").filter({ hasText: "已取消" }).waitFor();
  assert.deepEqual(await app.evaluate(() => ({ uploads: globalThis.fixture.stats().uploads, dialogs: globalThis.fixture.stats().dialogs })), { uploads: 0, dialogs: 1 });
  await app.evaluate(() => globalThis.fixture.approve()); await start.click();
  const result = audio.getByRole("region", { name: "音频转写结果", exact: true }); await result.locator("pre").filter({ hasText: "隔离测试文字" }).waitFor();
  assert.ok((await result.getByRole("status").innerText()).includes("转写完成"));
  for (const [width, height] of [[1440, 1000], [1120, 760]]) for (const theme of ["light", "dark"]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; const sidebar = document.querySelector(".ai-file-sidebar"), audio = document.querySelector(".ai-audio-transcript"); sidebar.scrollTop += audio.getBoundingClientRect().top - sidebar.getBoundingClientRect().top; }, theme);
    const box = await audio.evaluate(node => {
      const sidebar = document.querySelector(".ai-file-sidebar"), composer = document.querySelector(".ai-composer").getBoundingClientRect(), bar = document.querySelector(".global-tabbar").getBoundingClientRect();
      return { width: node.clientWidth, scrollWidth: node.scrollWidth, sidebarWidth: sidebar.clientWidth, sidebarScrollWidth: sidebar.scrollWidth, composerBottom: composer.bottom, sidebarBottom: sidebar.getBoundingClientRect().bottom, navTop: bar.top };
    });
    assert.ok(box.scrollWidth <= box.width + 2 && box.sidebarScrollWidth <= box.sidebarWidth + 2); assert.ok(box.composerBottom <= box.navTop + 1 && box.sidebarBottom <= box.navTop + 1);
    geometry.push({ page: "audio", viewportWidth: width, viewportHeight: height, theme, ...box });
    const output = path.join(root, "test-results", `ai-audio${packaged ? "-packaged" : ""}-${width}-${theme}.png`); await takeScreenshot(output); screenshots.push(output);
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await preview.getByRole("button", { name: "关闭文件预览", exact: true }).click();
  await page.locator(".ai-file-list button").filter({ hasText: "带音轨的竖屏参考.mp4" }).click();
  await preview.locator(".ai-audio-transcript summary").click(); await preview.locator(".ai-audio-history").filter({ hasText: "转写完成" }).click();
  await preview.locator("pre").filter({ hasText: "隔离测试文字" }).waitFor();
  const stats = await app.evaluate(() => globalThis.fixture.stats()); assert.equal(stats.uploads, 1); assert.equal(stats.dialogs, 2); assert.equal(stats.jobs, 0); assert.equal(stats.grant.platformUpload, false);
  let storageManagement = null;
  if (!packaged) {
    assert.equal(stats.storageQueries, 0, "Collapsed storage must not query the catalog");
    const seeded = await app.evaluate(() => globalThis.fixture.seedHistory());
    await preview.getByRole("button", { name: "关闭文件预览", exact: true }).click();
    await page.getByRole("button", { name: "更多", exact: true }).click();
    if (!await page.getByRole("button", { name: "设置", exact: true }).isVisible()) await page.getByRole("button", { name: "更多", exact: true }).click();
    await page.getByRole("button", { name: "设置", exact: true }).click();
    await settings.locator(":scope > summary").click();
    const storage = settings.locator(".ai-audio-storage"); assert.equal(await storage.getAttribute("open"), null);
    assert.equal((await app.evaluate(() => globalThis.fixture.stats())).storageQueries, 0);
    await storage.locator(":scope > summary").click(); await storage.getByText(/已加载 20 条/).waitFor();
    assert.equal(await storage.locator("li").count(), 20);
    await storage.getByRole("button", { name: "加载更早转写记录", exact: true }).click();
    await storage.getByText(/已加载 26 条/).waitFor(); assert.equal(await storage.locator("li").count(), 26);
    const selected = storage.locator("li").filter({ hasText: seeded.requestId });
    await selected.getByRole("button", { name: "查看文字", exact: true }).click();
    await selected.getByRole("region", { name: "历史转写文字", exact: true }).locator("pre").filter({ hasText: "隔离测试文字" }).waitFor();
    await selected.getByRole("button", { name: "收起文字", exact: true }).click();
    await selected.getByRole("button", { name: "检查清理", exact: true }).click();
    const inspection = selected.getByRole("region", { name: "转写文字清理检查", exact: true }); await inspection.waitFor();
    for (const [width, height] of [[1440, 1000], [1120, 760]]) for (const theme of ["light", "dark"]) {
      await page.setViewportSize({ width, height }); await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
      await inspection.scrollIntoViewIfNeeded();
      const box = await inspection.evaluate(node => {
        const storage = node.closest(".ai-audio-storage"), button = node.querySelector("button").getBoundingClientRect(), bar = document.querySelector(".global-tabbar").getBoundingClientRect();
        return { width: storage.clientWidth, scrollWidth: storage.scrollWidth, buttonTop: button.top, buttonBottom: button.bottom, navTop: bar.top };
      });
      assert.ok(box.scrollWidth <= box.width + 2); assert.ok(box.buttonTop >= 0 && box.buttonBottom <= box.navTop + 1);
      geometry.push({ page: "audio-storage", viewportWidth: width, viewportHeight: height, theme, ...box });
      const output = path.join(root, "test-results", `ai-audio-storage-${width}-${theme}.png`); await takeScreenshot(output); screenshots.push(output);
    }
    await inspection.getByRole("button", { name: "清理文字（原生确认）", exact: true }).click();
    await selected.getByText("已取消，转写文字未修改。", { exact: true }).waitFor();
    assert.equal((await app.evaluate(() => globalThis.fixture.storageState())).cleared, false);
    await selected.getByRole("button", { name: "检查清理", exact: true }).click(); await app.evaluate(() => globalThis.fixture.approveClear());
    await selected.getByRole("button", { name: "清理文字（原生确认）", exact: true }).click();
    await selected.getByText("本机文字已清理，回执仍保留", { exact: true }).waitFor();
    await selected.getByRole("button", { name: "查看文字", exact: true }).click();
    await selected.getByText(/本机转写文字已由用户清理/).waitFor(); assert.equal(await selected.locator("pre").count(), 0);
    const same = await page.evaluate(input => window.xinying.ai.transcribeAudio(input.conversationId, { requestId: input.requestId, path: input.path }), seeded);
    assert.equal(same.status, "unknown"); assert.equal(same.text, ""); assert.ok(same.textClearedAt);
    const fresh = await page.evaluate(input => window.xinying.ai.transcribeAudio(input.conversationId, { requestId: crypto.randomUUID(), path: input.path }), seeded);
    assert.equal(fresh.status, "failed"); assert.ok(fresh.error.includes("未换编号重复上传"));
    const storageStats = await app.evaluate(() => ({ ...globalThis.fixture.stats(), ...globalThis.fixture.storageState() }));
    assert.equal(storageStats.uploads, 1); assert.equal(storageStats.dialogs, 2); assert.equal(storageStats.clearingDialogs, 2);
    assert.equal(storageStats.onlyTextRedacted, true); assert.equal(storageStats.status, "unknown"); assert.deepEqual(storageStats.segmentStates, ["completed", "unknown"]);
    storageManagement = { defaultCollapsed: true, initialCatalogQueries: 0, pagedRecords: 26, cancelledWithoutMutation: true, onlyTextRedacted: true, retainedUnknown: true, sameIdReadWithoutUpload: true, freshIdBlockedWithoutUpload: true, clearingDialogs: storageStats.clearingDialogs };
  }
  assert.deepEqual(await app.evaluate(() => globalThis.fixture.hashes()), hashes); assert.deepEqual(errors, []);
  await app.evaluate(() => globalThis.fixture.shutdown());
  if (packaged) assert.deepEqual({ executable: sha256(packageExecutable), asar: sha256(asar) }, before, "The original package must remain unchanged");
  const report = { productionRendererPreloadTrustedIpcService: true, actualBundledAudioDecode: true, nativeConfirmation: "fixture", transcriptionProvider: "in-memory fixture",
    defaultCollapsed: true, cancelUploads: 0, approvedFixtureUploads: stats.uploads, dialogs: stats.dialogs, historyReopenedWithoutUpload: true,
    originalUnchanged: true, paidCalls: 0, heartUploads: 0, productionMainLaunched: false, realSpeechRecognitionVerified: false, macDeviceVerified: false,
    packagedAsarRendererPreloadIpc: packaged, actualPackagedExecutableCopy: packaged, originalPackagedExecutableLaunched: false,
    packageDirectory: directory, packageHashes: before, originalPackageUnchanged: packaged, currentCompiledSourceMatched: true, provenance, resourceCopies,
    captureMethod: packaged ? "Electron webContents.capturePage (hidden fixture host)" : "Playwright page.screenshot",
    verificationScope: packaged ? "Byte-identical disposable packaged EXE/runtime/media copy and original package ASAR renderer/preload/IPC/service; fixture-only main/profile/approval/provider; not an install, production startup, real model, transcription or paid generation" : "Source renderer/preload/IPC/service in an isolated Electron host; fixture approval/provider", storageManagement, geometry, screenshots };
  fs.writeFileSync(path.join(root, `test-results/ai-audio${packaged ? "-packaged" : ""}-ui.json`), JSON.stringify(report, null, 2)); process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
} finally {
  if (app) await app.close().catch(() => undefined);
  assert.equal(path.dirname(temporary), os.tmpdir()); assert.ok(path.basename(temporary).startsWith("xinying-ai-audio-ui-"));
  await fs.promises.rm(temporary, { recursive: true, force: true, maxRetries: 12, retryDelay: 100 });
}
