import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { _electron as electron } from "playwright-core";

// Real compiled UI -> preload -> trusted IPC -> service/Skill manager.
// Native picker/approval and renderer confirms are fixtures; no production main/profile,
// actual model, Skill scripts, platform access or installed-app changes.
assert.equal(process.argv.length, 2);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), output = path.join(repo, "test-results/ai-skills-ui");
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-skills-ui-")), entry = path.join(temporary, "fixture.cjs");
const files = ["src/main/ai/skills.ts", "src/main/ai/skill-resources.ts", "src/main/ai/skill-manifests.ts", "src/shared/ai-contracts.ts", "src/renderer/AiSkillsSettings.tsx", "package.json", "package-lock.json", "scripts/verify-ai-skills-ui.mjs", "dist/index.html", "dist-electron/main/preload.js", "dist-electron/main/ai/ipc.js", "dist-electron/main/ai/service.js", "dist-electron/main/ai/skills.js", "dist-electron/main/ai/skill-resources.js", "dist-electron/main/ai/skill-manifests.js"];
for (const file of fs.readdirSync(path.join(repo, "dist/assets"))) if (/\.(?:js|css)$/.test(file)) files.push("dist/assets/" + file);
const hashes = () => Object.fromEntries(files.map(file => [file, createHash("sha256").update(fs.readFileSync(path.join(repo, file))).digest("hex")]));
const buildHashes = hashes(); fs.mkdirSync(output, { recursive: true }); let app;
try {
  fs.writeFileSync(entry, `
const {app,BrowserWindow,dialog,ipcMain,session}=require('electron');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const repo=${JSON.stringify(repo)},temporary=${JSON.stringify(temporary)};
const Module=require('node:module'),originalLoad=Module._load;
Module._load=function(request,parent,isMain){if(typeof request==='string'&&Module._resolveFilename(request,parent,isMain)===path.join(repo,'dist-electron/main/main.js'))throw Error('NO PRODUCTION MAIN');return originalLoad.call(this,request,parent,isMain);};
const {createAppPaths}=require(path.join(repo,'dist-electron/core/paths.js')),{XinyingDatabase}=require(path.join(repo,'dist-electron/core/database.js')),{XinyingService}=require(path.join(repo,'dist-electron/core/service.js'));
const {AiStore}=require(path.join(repo,'dist-electron/main/ai/store.js')),{AiRuntime}=require(path.join(repo,'dist-electron/main/ai/runtime.js')),{AiDirectorService}=require(path.join(repo,'dist-electron/main/ai/service.js'));
const {registerAiIpc}=require(path.join(repo,'dist-electron/main/ai/ipc.js')),{registerIpcHandlers}=require(path.join(repo,'dist-electron/main/ipc-handlers.js')),{IPC}=require(path.join(repo,'dist-electron/shared/ipc.js'));
const profile=path.join(temporary,'profile');fs.mkdirSync(profile);app.setPath('userData',profile);app.setPath('sessionData',profile);
app.disableHardwareAcceleration();app.commandLine.appendSwitch('disable-renderer-backgrounding');
globalThis.fetch=async()=>{throw Error('NO API REQUEST');};
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest((details,callback)=>callback({cancel:/^https?:/.test(details.url)}));
 const paths=createAppPaths(path.join(temporary,'data')),db=new XinyingDatabase(paths.databasePath),core=new XinyingService(db,paths),store=new AiStore(db,{available:()=>true,encrypt:x=>x,decrypt:x=>x});
 const ai=new AiDirectorService(store,new AiRuntime(path.join(temporary,'private-ai'),()=>path.join(temporary,'NO-ENGINE')),()=>{throw Error('NO MODEL');},core,null);
 const text=(name,version)=>'---\\nname: '+name+'\\ndescription: 隔离完整技能，不执行脚本\\nlicense: MIT\\nmetadata:\\n  version: "'+version+'"\\n---\\nFixture instructions only.\\n';
 const make=(folder,name,version)=>{const directory=path.join(temporary,folder);fs.mkdirSync(path.join(directory,'skills/camera'),{recursive:true});fs.mkdirSync(path.join(directory,'assets/empty'),{recursive:true});fs.writeFileSync(path.join(directory,'SKILL.md'),text(name,version));fs.writeFileSync(path.join(directory,'skills/camera/SKILL.md'),text(name+'-camera','1'));return directory;};
 const source=make('source','director-fixture','1');ai.skillManager.importDirectory(source);fs.writeFileSync(path.join(source,'SKILL.md'),text('director-fixture','2'));ai.skillManager.importDirectory(source);
 const healthy=make('healthy','healthy-fixture','1');ai.skillManager.importDirectory(healthy);
 const archived=make('archive-source','archived-fixture','1');ai.skillManager.importDirectory(archived);ai.skillManager.setEnabled('archived-fixture',false);ai.skillManager.remove('archived-fixture');
 const update=make('update','director-fixture','3'),invalid=make('invalid','director-fixture','9');fs.writeFileSync(path.join(invalid,'skills/camera/SKILL.md'),'broken nested YAML');
 const active=path.join(ai.skillManager.skillRoot,'director-fixture');
 const corrupt=()=>fs.writeFileSync(path.join(active,'skills/camera/SKILL.md'),'broken active child');corrupt();
 const inventory=directory=>{const rows=[];const walk=base=>{for(const item of fs.readdirSync(base,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){const file=path.join(base,item.name);if(item.isDirectory()){rows.push([path.relative(directory,file),'directory']);walk(file);}else rows.push([path.relative(directory,file),crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')]);}};walk(directory);return rows;};
 let mode='invalid',pickers=0,approval=0,confirmations=[],catalogReads=0;
 const listBackups=ai.skillManager.listBackups.bind(ai.skillManager);ai.skillManager.listBackups=(...args)=>{catalogReads++;return listBackups(...args);};
 dialog.showMessageBox=async(_window,options)=>{if(options.title!=='恢复完整 Skill 备份'||options.defaultId!==0||options.cancelId!==0||!options.signal)throw Error('Unexpected fixture approval');confirmations.push({title:options.title,detail:options.detail,response:approval});return {response:approval};};
 dialog.showOpenDialog=async(_window,options)=>{if(options.title!=='选择包含 SKILL.md 的完整技能文件夹')throw Error('Unexpected fixture picker');pickers++;return {canceled:false,filePaths:[mode==='invalid'?invalid:update]};};
 const window=new BrowserWindow({width:1440,height:1000,show:false,webPreferences:{preload:path.join(repo,'dist-electron/main/preload.js'),contextIsolation:true,nodeIntegration:false,sandbox:true,backgroundThrottling:false}});
 const idle={phase:'idle',label:'',detail:'',pendingCount:0,current:null,total:null,startedAt:null};
 registerIpcHandlers(window,core,{getAutomationState:()=>idle,withAutomationViewport:fn=>fn()},{sessionState:async()=>({status:'logged-in',accountLabel:'fixture',checkedAt:new Date().toISOString()})},{},{kick:()=>{throw Error('NO GENERATION');}},{});
 const release=registerAiIpc(window,ai);ipcMain.handle(IPC.updateState,()=>({status:'unsupported',currentVersion:'fixture',message:'isolated'}));
 let archivedLocation=archived;
 globalThis.fixture={setMode:value=>{if(!['invalid','update'].includes(value))throw Error('Invalid picker mode');mode=value;},corrupt,
  approve:value=>{approval=value;},moveArchivedSource:()=>{const next=path.join(temporary,'archive-original-moved');fs.renameSync(archivedLocation,next);archivedLocation=next;},
  mutateArchivedBackup:()=>{const parent=path.join(temporary,'private-ai/skill-versions/archived-fixture'),id=fs.readdirSync(parent)[0];fs.appendFileSync(path.join(parent,id,'SKILL.md'),'\\nExplicit fixture mutation, no code.');},
  sources:()=>[source,healthy,invalid,update,archivedLocation].map(inventory),active:()=>inventory(active),
  stats:()=>({pickers,confirmations,catalogReads,jobs:core.listJobs().length,skills:ai.skillManager.list().map(s=>({name:s.name,version:s.version,enabled:s.enabled,unavailable:!!s.loadError,backups:s.previousVersions.length})),backups:fs.readdirSync(path.join(temporary,'private-ai/skill-versions/director-fixture')).length}),
  shutdown:async()=>{release();await ai.shutdown();db.close();}};
 await window.loadFile(path.join(repo,'dist/index.html'));
});app.on('window-all-closed',()=>app.quit());
`);
  const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
  for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
  app = await electron.launch({ args: [entry], cwd: temporary, env }); const page = await app.firstWindow(); page.setDefaultTimeout(15_000);
  const pageErrors = []; page.on("pageerror", error => pageErrors.push(error.message)); page.on("dialog", dialog => dialog.accept());
  await page.addStyleTag({ content: "*,*::before,*::after{transition-duration:0s!important;animation-duration:0s!important;scroll-behavior:auto!important}" });
  const originals = await app.evaluate(() => globalThis.fixture.sources()), brokenBefore = await app.evaluate(() => globalThis.fixture.active());
  const settings = page.getByRole("region", { name: "AI 技能管理", exact: true }), item = () => settings.locator(".ai-skill-item").filter({ has: page.locator("strong", { hasText: /^director-fixture$/ }) });
  const settleFrames = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const openSettings = async () => { await page.getByRole("button", { name: "更多", exact: true }).click(); await page.getByRole("button", { name: "设置", exact: true }).click(); await settings.waitFor(); await settleFrames(); };
  await openSettings(); await item().getByRole("alert").waitFor(); assert.equal(await item().getByRole("checkbox").isEnabled(), false);
  assert.equal(await settings.locator(".ai-skill-backups").evaluate(node => node.open), false); assert.equal((await app.evaluate(() => globalThis.fixture.stats())).catalogReads, 0);
  const screenshots = [], geometry = [];
  for (const [width, height] of [[1440, 1000], [1120, 760]]) for (const theme of ["light", "dark"]) {
    await page.setViewportSize({ width, height }); await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    await settleFrames();
    await item().locator(".ai-actions").first().evaluate(node => node.scrollIntoView({ block: "center", behavior: "instant" }));
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const box = await item().evaluate(node => ({ width: node.clientWidth, scrollWidth: node.scrollWidth, actionsBottom: node.querySelector(".ai-actions").getBoundingClientRect().bottom, navTop: document.querySelector(".global-tabbar").getBoundingClientRect().top }));
    if (!(box.scrollWidth <= box.width + 2 && box.actionsBottom < box.navTop)) {
      await page.screenshot({ path: path.join(output, `geometry-failure-${width}-${theme}.png`) });
      console.error(JSON.stringify({ geometryFailure: box, width, height, theme, temporary }));
    }
    assert.ok(box.scrollWidth <= box.width + 2, "No horizontal overflow"); assert.ok(box.actionsBottom < box.navTop, "Repair actions clear floating navigation");
    const label = `unavailable-${width}-${theme}`, file = path.join(output, label + ".png"); await page.screenshot({ path: file, animations: "disabled" }); screenshots.push(file); geometry.push({ label, ...box });
  }
  await settings.getByRole("button", { name: "导入文件夹", exact: true }).click();
  await settings.getByRole("alert").filter({ hasText: "元信息" }).last().waitFor(); assert.deepEqual(await app.evaluate(() => globalThis.fixture.active()), brokenBefore);
  await item().getByRole("combobox").selectOption({ index: 1 }); const inspection = settings.getByRole("region", { name: "所选技能备份", exact: true });
  await inspection.getByRole("button", { name: "恢复此备份…", exact: true }).waitFor(); await app.evaluate(() => globalThis.fixture.approve(1));
  await inspection.getByRole("button", { name: "恢复此备份…", exact: true }).click(); await settings.getByRole("status").filter({ hasText: "技能已从备份恢复" }).waitFor();
  assert.equal(await item().getByRole("checkbox").isChecked(), true); assert.equal(await item().getByRole("alert").count(), 0);
  await item().getByRole("checkbox").uncheck(); await settings.getByRole("status").filter({ hasText: "已更新技能状态" }).waitFor();
  await app.evaluate(() => globalThis.fixture.setMode("update")); await settings.getByRole("button", { name: "导入文件夹", exact: true }).click();
  await settings.getByRole("status").filter({ hasText: "技能已完整导入" }).waitFor(); assert.equal(await item().getByRole("checkbox").isChecked(), false); assert.ok((await item().textContent()).includes("v3"));
  await app.evaluate(() => globalThis.fixture.corrupt()); await page.reload(); await openSettings(); await item().getByRole("alert").waitFor();
  const backupsBeforeRemoval = (await app.evaluate(() => globalThis.fixture.stats())).backups;
  await item().getByRole("button", { name: "卸载", exact: true }).click(); await settings.getByRole("status").filter({ hasText: "已卸载" }).waitFor();
  const removed = await app.evaluate(() => globalThis.fixture.stats()); assert.equal(removed.backups, backupsBeforeRemoval + 1);
  assert.deepEqual(removed.skills, [{ name: "healthy-fixture", version: "1", enabled: true, unavailable: false, backups: 0 }]);
  const backups = settings.locator(".ai-skill-backups"); await backups.locator("summary").click();
  const archived = backups.getByRole("listitem").filter({ has: page.locator("strong", { hasText: /^archived-fixture$/ }) });
  await archived.getByRole("button", { name: "校验并查看", exact: true }).click(); await inspection.getByText("当前未安装，可直接恢复", { exact: false }).waitFor();
  assert.ok((await inspection.textContent()).includes("保持停用")); await app.evaluate(() => { globalThis.fixture.approve(0); globalThis.fixture.moveArchivedSource(); });
  await inspection.getByRole("button", { name: "恢复此备份…", exact: true }).click(); await inspection.waitFor({ state: "detached" });
  assert.equal((await app.evaluate(() => globalThis.fixture.stats())).skills.length, 1);
  await archived.getByRole("button", { name: "校验并查看", exact: true }).click(); await inspection.getByRole("button", { name: "恢复此备份…", exact: true }).waitFor();
  await app.evaluate(() => { globalThis.fixture.approve(1); globalThis.fixture.mutateArchivedBackup(); });
  await inspection.getByRole("button", { name: "恢复此备份…", exact: true }).click(); await settings.getByRole("alert").filter({ hasText: "已变化" }).waitFor();
  assert.equal((await app.evaluate(() => globalThis.fixture.stats())).confirmations.length, 2);
  await archived.getByRole("button", { name: "校验并查看", exact: true }).click(); await inspection.getByRole("button", { name: "恢复此备份…", exact: true }).waitFor();
  for (const [width, height] of [[1440, 1000], [1120, 760]]) for (const theme of ["light", "dark"]) {
    await page.setViewportSize({ width, height }); await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    await settleFrames();
    await inspection.locator(".ai-actions").first().evaluate(node => node.scrollIntoView({ block: "center", behavior: "instant" }));
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const box = await inspection.evaluate(node => ({ width: node.clientWidth, scrollWidth: node.scrollWidth, actionsBottom: node.querySelector(".ai-actions").getBoundingClientRect().bottom, navTop: document.querySelector(".global-tabbar").getBoundingClientRect().top }));
    assert.ok(box.scrollWidth <= box.width + 2); assert.ok(box.actionsBottom < box.navTop);
    const label = `restore-${width}-${theme}`, file = path.join(output, label + ".png"); await page.screenshot({ path: file, animations: "disabled" }); screenshots.push(file); geometry.push({ label, ...box });
  }
  await inspection.getByRole("button", { name: "恢复此备份…", exact: true }).click(); await settings.getByRole("status").filter({ hasText: "技能已从备份恢复" }).waitFor();
  const stats = await app.evaluate(() => globalThis.fixture.stats()); assert.equal(stats.jobs, 0); assert.equal(stats.pickers, 2); assert.equal(stats.confirmations.length, 3);
  assert.deepEqual(stats.skills, [{ name: "archived-fixture", version: "1", enabled: false, unavailable: false, backups: 0 }, { name: "healthy-fixture", version: "1", enabled: true, unavailable: false, backups: 0 }]);
  assert.deepEqual(await app.evaluate(() => globalThis.fixture.sources()), originals); assert.deepEqual(pageErrors, []); assert.deepEqual(hashes(), buildHashes);
  await app.evaluate(() => globalThis.fixture.shutdown());
  const report = { productionRendererPreloadTrustedIpcServiceManager: true, productionMainLaunched: false, installedDataRead: false, nativePickerAndConfirm: "isolated fixtures",
    realApiRequests: 0, paidGenerations: 0, scriptsExecuted: false, unavailableSkillsIsolated: true, failedNestedUpdatePreservedActive: true,
    validRollbackRepairsDamage: true, disabledUpdateStaysDisabled: true, damagedUninstallRetainsBackup: true, originalSourcesUnchanged: true,
    backupDiscoveryLazy: true, uninstalledRestoreWithoutOriginal: true, nativeCancellationPreservesBackup: true, staleBackupRejectedBeforeNativeApproval: true, restoredSkillStaysDisabled: true,
    packagedInstallerVerified: false, macDeviceVerified: false, buildHashes, stats, geometry, screenshots };
  fs.writeFileSync(path.join(output, "report.json"), JSON.stringify(report, null, 2)); process.stdout.write(JSON.stringify(report, null, 2) + "\n");
} finally {
  if (app) await app.close().catch(() => undefined);
  assert.equal(path.dirname(temporary), fs.realpathSync(os.tmpdir())); assert.match(path.basename(temporary), /^xinying-skills-ui-/); assert.equal(fs.realpathSync(temporary), temporary);
  await fs.promises.rm(temporary, { recursive: true, force: true, maxRetries: 12, retryDelay: 100 });
}
