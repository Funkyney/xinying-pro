import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";

// Actual Chromium navigation + compiled production bridge. Never launch the
// production main, inspect real profiles, or make an upstream network request.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
assert.equal(process.argv.length, 2, "This isolated fixed probe accepts no arguments");
const require = createRequire(import.meta.url), temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-loopback-probe-"));
const entry = path.join(temporary, "fixture.cjs");
try {
  fs.writeFileSync(entry, `
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),http=require('node:http');
const {app,BrowserWindow,session:electronSession}=require('electron');
const temporary=${JSON.stringify(temporary)};
for(const name of ['userData','sessionData']) {const directory=path.join(temporary,name);fs.mkdirSync(directory);app.setPath(name,directory);}
app.setAppLogsPath(path.join(temporary,'logs'));
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache');
const {AiApiBridge}=require(${JSON.stringify(path.join(root, "dist-electron/main/ai/api-bridge.js"))});
let bridge,window,failed=false;
(async()=>{
 await app.whenReady();
 const loopbackOnly=(details,callback)=>{const url=new URL(details.url);callback({cancel:url.protocol!=='http:'||url.hostname!=='127.0.0.1'});};
 electronSession.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},loopbackOnly);
 let upstreamCalls=0,rejectedAllocation=false;
 bridge=new AiApiBridge('https://fixture.invalid/v1','fixture-provider-key',async(url,options)=>{
  assert.equal(url,'https://fixture.invalid/v1/models');assert.equal(options.headers.Authorization,'Bearer fixture-provider-key');
  upstreamCalls++;return Response.json({data:[],marker:'browser-safe-loopback-fixture'});
 });
 const original=http.Server.prototype.address;
 http.Server.prototype.address=function(){const value=original.call(this);if(!rejectedAllocation&&value&&typeof value!=='string'){rejectedAllocation=true;return {...value,port:10080};}return value;};
 let session;
 try{session=await bridge.start();}finally{http.Server.prototype.address=original;}
 assert.equal(rejectedAllocation,true);assert.equal(upstreamCalls,0);
 window=new BrowserWindow({show:false,width:800,height:600,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,partition:'loopback-fixture'}});
 window.webContents.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},loopbackOnly);
 window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
 const unsafe=await window.loadURL('http://127.0.0.1:10080/').then(()=>null,error=>error);
 assert.ok(unsafe);assert.match(unsafe.message,/ERR_UNSAFE_PORT/);assert.equal(upstreamCalls,0);
 await window.loadURL(session.baseUrl+'/models',{extraHeaders:'Authorization: Bearer '+session.token+'\\r\\n'});
 const text=await window.webContents.executeJavaScript('document.body.innerText');
 assert.match(text,/browser-safe-loopback-fixture/);assert.ok(!text.includes('fixture-provider-key'));assert.equal(upstreamCalls,1);
 console.log(JSON.stringify({electron:process.versions.electron,chromium:process.versions.chrome,actualChromiumUnsafePortRejected:true,
  rejectedAllocationRetired:true,browserNavigationToCompiledBridge:true,loopbackHost:new URL(session.baseUrl).hostname,
  upstreamRequestsToInMemoryFixture:upstreamCalls,httpRestrictedToLoopback:true,realApi:false,realPlatform:false,paidGeneration:false,productionMainStarted:false,realProfilesUsed:false}));
})().catch(error=>{failed=true;console.error(error.stack);}).finally(async()=>{if(window&&!window.isDestroyed())window.destroy();bridge?.close();await bridge?.drain();app.exit(failed?1:0);});
`);
  const env = { PATH: "" };
  for (const key of ["SystemRoot", "WINDIR", "COMSPEC", "PATHEXT", "TEMP", "TMP"]) if (process.env[key]) env[key] = process.env[key];
  const result = await new Promise((resolve, reject) => {
    const child = spawn(require("electron"), [entry], { cwd: root, env, shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "", failure;
    const timeout = setTimeout(() => { failure = Error("Isolated loopback probe timed out"); child.kill(); }, 30000);
    child.stdout.on("data", bytes => { stdout += bytes; }); child.stderr.on("data", bytes => { stderr += bytes; });
    child.once("error", error => { failure = error; });
    child.once("close", code => {
      clearTimeout(timeout);
      if (failure || code !== 0) { reject(failure ?? Error(`Isolated loopback probe exit ${code}: ${stderr.slice(0, 2500)}`)); return; }
      try { resolve(JSON.parse(stdout.trim())); } catch (error) { reject(error); }
    });
  });
  const report = { verifiedAt: new Date().toISOString(), scope: "Actual isolated Electron Chromium, private synthetic profiles, compiled production loopback bridge and in-memory upstream only", ...result };
  fs.mkdirSync(path.join(root, "test-results"), { recursive: true });
  fs.writeFileSync(path.join(root, "test-results/ai-loopback.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report, null, 2));
} finally {
  assert.equal(path.dirname(temporary), fs.realpathSync(os.tmpdir())); assert.match(path.basename(temporary), /^xinying-loopback-probe-/);
  await fs.promises.rm(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
