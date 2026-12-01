// Isolated Chromium fixture only: every request is fulfilled/blocked locally.
// Does not open the installed app, credentials, profile or real platform.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { chromium } from "playwright-core";
const require = createRequire(import.meta.url);
const { PlaywrightXinyingAdapter } = require("../dist-electron/main/playwright-adapter.js");
const selectors = JSON.parse(fs.readFileSync("config/xinying-selectors.json", "utf8"));
const executablePath = process.env.XINYING_TEST_BROWSER;
const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-order-fixture-"));
const files = ["001-lion.png", "002-flight.png", "003-palette.png", "004-replacement.png"].map((name, index) => {
  const file = path.join(temporary, name), fd = fs.openSync(file, "wx");
  try { fs.writeSync(fd, Buffer.from("synthetic fixture only")); fs.ftruncateSync(fd, [18 * 1024 * 1024, 17 * 1024 * 1024, 28677, 18 * 1024 * 1024][index]); } finally { fs.closeSync(fd); }
  return file;
});
const html = `<!doctype html><meta charset="utf-8"><div id="app"><div id="active" class="ContentChatInput"><div class="material-list"></div><input id="files" type="file" accept=".png" multiple><textarea></textarea><button id="send">发送</button></div></div><script>
window.selections=[];window.completions=[];window.nativeClicks=0;window.lateReorder=false;
const slots=['firstFrame','tailFrame','image','video','audio'];const config=Object.fromEntries(slots.map(s=>[s,[]]));config.auto_portrait_audit=true;
const route={get query(){return Object.fromEntries(new URL(location.href).searchParams)}};
const container={type:{__name:'ContentChatContainer'},props:{quickEntry:false},proxy:{$route:route}};
function render(){document.querySelector('.material-list').innerHTML=config.image.map((m,i)=>'<div class="ContentChatUploadItem" data-material-key="'+(m.material_id||m.portrait_id)+'"><div class="content-preview" style="background-image:url('+m.cdn_url+')"></div><span>图'+(i+1)+'</span></div>').join('')}
const component={type:{__name:'ContentChatInput'},exposed:{restoreEditor(){}},props:{config},parent:container,proxy:{$route:route},emit(event,next){if(event!=='update:config')throw Error('unexpected event');Object.assign(config,next);render()}};
document.querySelector('#app')._vnode={component};document.querySelector('#active').__vueParentComponent=component;
document.querySelector('#files').onchange=e=>{const files=[...e.target.files];selections.push(files.map(f=>({name:f.name,size:f.size})));let pending=files.length;
 const progress=document.createElement('div');progress.className='upload-progress';progress.textContent='上传中';document.querySelector('.material-list').append(progress);
 files.sort((a,b)=>a.size-b.size).forEach((f,i)=>setTimeout(()=>{completions.push(f.name);config.image.push({material_name:f.name,material_id:completions.length,cdn_url:'https://fixture.invalid/'+encodeURIComponent(f.name),auto_audit:{untouched:true},_uid:'native-'+i});render();if(--pending)document.querySelector('.material-list').append(progress)},15+i*30));};
document.querySelector('#send').onclick=()=>{nativeClicks++;if(lateReorder)config.image.reverse();fetch('/api/generation_invoke',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({project_id:'fixture',avp_session_id:'approved',...config,text:document.querySelector('textarea').value,prompt:document.querySelector('textarea').value})}).catch(()=>{});};
</script>`;
const reports = [];
try {
  for (const scenario of ["original", "reordered-replaced", "mixed-portrait", "late-native-reorder", "large-batch"]) {
    const context = await browser.newContext({ serviceWorkers: "block" });
    const paid = [], handoffs = [];
    await context.route("**/*", async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin !== "https://blueaivideo.com") { await route.abort(); return; }
      if (url.pathname === "/agentlab" && request.isNavigationRequest()) { await route.fulfill({ contentType: "text/html", body: html }); return; }
      if (url.pathname === "/api/generation_invoke" && request.method() === "POST") {
        paid.push(JSON.parse(request.postData())); await route.fulfill({ contentType: "application/json", body: JSON.stringify({ code: 0, data: { task_data: { base_task_id: 123 } } }) }); return;
      }
      throw Error("Unexpected fixture request");
    });
    const cdp = context.newCDPSession.bind(context);
    context.newCDPSession = async page => {
      const session = await cdp(page), send = session.send.bind(session);
      session.send = async (method, params) => { if (method === "DOM.setFileInputFiles") handoffs.push(params.files); return send(method, params); };
      return session;
    };
    const page = await context.newPage();
    await page.goto("https://blueaivideo.com/agentlab?projectId=fixture&sessionId=approved&tab=generation");
    const selection = scenario === "reordered-replaced" ? [files[3], files[0], files[1]] : scenario === "large-batch" ? files : files.slice(0, 3);
    const prompt = "@图1 主体；@图2 动作；@图3 风格。保留原文。";
    const job = { id: `fixture-${scenario}`, kind: "generation", promptSnapshot: prompt,
      parameters: { platformUrl: page.url(), modelName: "Seedance 2.5 全能参考", mode: "reference-to-video", autoPortraitAudit: true,
        materialOrder: selection.map((_, i) => `reference:ref-${i}`), platformPortraits: [] },
      references: selection.map((filePath, i) => ({ id: `ref-${i}`, filePath, name: path.basename(filePath), mimeType: "image/png", position: i })) };
    const portrait = { id: "portrait-local", available: true, mediaKind: "image", displayName: "synthetic portrait", platformAssetId: "fixture-portrait", previewUrl: "https://fixture.invalid/fixture-portrait" };
    if (scenario === "mixed-portrait") {
      job.parameters.platformPortraits = [portrait];
      job.parameters.materialOrder.splice(1, 0, `portrait:${portrait.id}`);
    }
    const adapter = Object.assign(Object.create(PlaywrightXinyingAdapter.prototype), {
      selectors: { ...selectors, generation: { ...selectors.generation, prompt: ["#active textarea"], submitButtons: ["#send"] } },
      findVisibleWithRecovery: async (_page, candidates) => page.locator(candidates[0]),
      configureModel: async () => null, configureParameters: async () => null, checkpoint: async () => null,
      selectPlatformPortraits: async () => {
        await page.evaluate(() => {
          const component = document.querySelector("#app")._vnode.component;
          const config = component.props.config;
          component.emit("update:config", { ...config, image: [...config.image, { portrait_id: "fixture-portrait", cdn_url: "https://fixture.invalid/fixture-portrait", material_name: "synthetic portrait", auto_audit: { untouched: true } }] });
        });
        return null;
      },
    });
    if (scenario === "late-native-reorder") await page.evaluate(() => { window.lateReorder = true; });
    const operation = adapter.submitGenerationInSelectedComposer(job, page, undefined, async () => {});
    if (scenario === "late-native-reorder") {
      await assert.rejects(operation, { code: "GENERATION_MATERIAL_ORDER_MISMATCH" }); assert.equal(paid.length, 0);
    } else {
      const outcome = await operation; assert.equal(outcome.status, "running"); assert.equal(paid.length, 1);
      const names = selection.map(file => path.basename(file));
      if (scenario === "mixed-portrait") names.splice(1, 0, "synthetic portrait");
      assert.deepEqual(paid[0].image.map(item => item.material_name), names);
      assert.equal(paid[0].prompt, prompt); assert.equal(paid[0].auto_portrait_audit, true);
      assert.ok(paid[0].image.every(item => item.auto_audit.untouched));
    }
    const state = await page.evaluate(() => ({ selections, completions, nativeClicks }));
    const expectedHandoffs = scenario === "mixed-portrait" ? [selection.slice(0, 1), selection.slice(1)] : [selection];
    assert.deepEqual(handoffs, expectedHandoffs); assert.equal(state.selections.length, expectedHandoffs.length); assert.equal(state.nativeClicks, 1);
    assert.notDeepEqual(state.completions, selection.map(file => path.basename(file)));
    if (scenario === "large-batch") assert.ok(state.selections[0].reduce((sum, file) => sum + file.size, 0) > 50 * 1024 * 1024);
    reports.push({ scenario, files: selection.length, outOfOrderCompletion: true, exactRequestOrder: paid.length === 1, blockedBeforeDispatch: paid.length === 0, pathHandoffs: handoffs.length });
    await context.close();
  }
  console.log(JSON.stringify({ ok: true, realUploads: 0, realGenerations: 0, installedProfileRead: false, reports }, null, 2));
} finally {
  await browser.close();
  // Only the four exact synthetic files created above; no recursive deletion.
  for (const file of files) fs.unlinkSync(file);
  fs.rmdirSync(temporary);
}
