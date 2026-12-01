import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { _electron as electron } from "playwright-core";
import { referenceUploadInput } from "../dist-electron/main/reference-upload.js";
import { setLocalInputFiles } from "../dist-electron/main/local-file-upload.js";
import { PlaywrightXinyingAdapter } from "../dist-electron/main/playwright-adapter.js";
import { createAppPaths } from "../dist-electron/core/paths.js";
import { XinyingDatabase } from "../dist-electron/core/database.js";
import { XinyingService } from "../dist-electron/core/service.js";

const root = process.cwd(), temp = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-upload-routing-"));
const paths = createAppPaths(temp);
const selectors = JSON.parse(fs.readFileSync(path.join(root, "config/xinying-selectors.json"), "utf8"));
const media = { image: ".png,.jpg,.jpeg", video: ".mp4,.mov", audio: ".wav,.mp3" };
const names = { image: "图片", video: "视频", audio: "音频" };
function fixture({ lazy = false, missingLink = false } = {}) {
  const composer = (id, hidden = false) => `<div class="ContentChatInput" id="${id}" ${hidden ? 'style="display:none"' : ""}>
    <div class="material-list">${Object.keys(media).map(kind => `<div class="ContentChatUploadItem"><span class="btn-empty">${names[kind]}</span><button aria-haspopup="menu" aria-expanded="false" ${missingLink ? "" : `aria-controls="${id}-${kind}"`} data-menu="${id}-${kind}" data-kind="${kind}">${names[kind]}</button></div>`).join("")}</div><textarea></textarea></div>`;
  const menus = id => Object.entries(media).map(([kind, accept]) => `<ul role="menu" style="display:none" id="${id}-${kind}"><li role="menuitem"><input type="file" multiple accept="${accept}" id="${id}-${kind}-input" data-owner="${id}" data-kind="${kind}"></li></ul>`).join("");
  return `<meta charset="utf-8"><div class="createInput"><input id="generic" type="file" multiple accept=".png,.mp4,.wav,.txt,.pdf"></div>${composer("active")}${composer("hidden", true)}${lazy ? "" : menus("active")}${menus("hidden")}<button id="send">发送</button><script>
    window.uploads=[];window.genericUploads=0;window.hiddenUploads=0;
    document.querySelector('#generic').onchange=()=>window.genericUploads++;
    document.addEventListener('click',e=>{const t=e.target.closest('[data-menu]');if(!t)return;t.setAttribute('aria-expanded','true');if(!document.getElementById(t.dataset.menu)){const node=document.createElement('ul');node.id=t.dataset.menu;node.setAttribute('role','menu');node.style.display='none';node.innerHTML='<input type="file" multiple accept="'+({image:'.png,.jpg,.jpeg',video:'.mp4,.mov',audio:'.wav,.mp3'}[t.dataset.kind])+'" id="'+t.dataset.menu+'-input" data-kind="'+t.dataset.kind+'" data-owner="active">';document.body.append(node)}});
    document.addEventListener('change',e=>{const input=e.target;if(!input.matches('input[data-owner]'))return;if(input.dataset.owner==='hidden'){window.hiddenUploads++;return}window.uploads.push({kind:input.dataset.kind,names:[...input.files].map(f=>f.name)});const list=document.querySelector('#active .material-list');let number=list.querySelectorAll('[data-material-key]').length;for(const f of input.files){const card=document.createElement('div');card.className='ContentChatUploadItem';card.dataset.materialKey=input.dataset.kind+':'+(++number);card.innerHTML='<div class="content-preview"></div><span>'+({image:'图',video:'视频',audio:'音频'}[input.dataset.kind])+number+'</span><div class="upload-progress">上传中</div>';list.append(card);setTimeout(()=>card.querySelector('.upload-progress').remove(),100)}});
    document.querySelector('#send').onclick=()=>{const n=document.createElement('div');n.className='ContentChatListItem userChat';n.textContent=document.querySelector('#active textarea').value;document.body.append(n);fetch('/api/generation_invoke',{method:'POST'})};
    </script>`;
}
let app;
try {
  app = await electron.launch({ args: [`--user-data-dir=${path.join(temp, "profile")}`, path.join(root, "scripts/fixtures/generation-options-main.cjs")] });
  const page = await app.firstWindow();
  await page.setContent(fixture());
  for (const kind of Object.keys(media)) {
    const input = await referenceUploadInput(page, selectors.generation, kind);
    assert.equal(await input.getAttribute("id"), `active-${kind}-input`);
  }
  await page.setContent(fixture({ lazy: true }));
  assert.equal(await (await referenceUploadInput(page, selectors.generation, "image")).getAttribute("id"), "active-image-input");
  await page.setContent(fixture({ missingLink: true }));
  await assert.rejects(referenceUploadInput(page, selectors.generation, "image"), error => error.code === "REFERENCE_UPLOAD_INPUT_UNCONFIRMED");
  assert.equal(await page.evaluate(() => genericUploads + hiddenUploads), 0);
  // Legacy scoped inputs and distinct first/tail-frame selection remain valid.
  await page.setContent('<input type="file" accept=".png,.txt"><div class="ContentChatInput"><input id="first" type="file" accept=".png"><input id="tail" type="file" accept=".jpg,.png"></div>');
  for (const [frame, id] of [["首帧", "first"], ["尾帧", "tail"]]) assert.equal(await (await referenceUploadInput(page, selectors.generation, "image", frame)).getAttribute("id"), id);
  // Full adapter pipeline: seven ordered images, live upload placeholders,
  // real file handoff and mocked remote receipt. No live account is touched.
  const png = fs.readFileSync(path.join(root, "src/renderer/assets/dashboard-director.png"));
  const files = Array.from({ length: 7 }, (_, i) => { const file = path.join(temp, `参考-${i + 1}.png`); fs.writeFileSync(file, Buffer.concat([png, Buffer.from(String(i))])); return file; });
  const db = new XinyingDatabase(paths.databasePath);
  let job;
  try {
    const service = new XinyingService(db, paths);
    const project = service.createProject({ name: "隔离上传验证", prompt: "参考 @图1 与 @图7，保持顺序。", mode: "reference-to-video", autoPortraitAudit: true, platformWorkspaceId: "fixture", platformProjectId: "fixture", platformUrl: "https://blueaivideo.com/agentlab?projectId=fixture&sessionId=fixture" });
    service.addReferences(project.id, files); job = service.submitGeneration(project.id);
  } finally { db.close(); }
  let submissions = 0;
  await page.route("https://upload-fixture.invalid/**", route => {
    if (new URL(route.request().url()).pathname === "/api/generation_invoke") { submissions++; return route.fulfill({ contentType: "application/json", body: JSON.stringify({ code: 0, data: { base_task_id: "fixture-task" } }) }); }
    return route.fulfill({ contentType: "text/html; charset=utf-8", body: fixture() });
  });
  await page.goto("https://upload-fixture.invalid/agentlab?projectId=fixture&sessionId=fixture");
  const progress = [];
  const adapter = new PlaywrightXinyingAdapter(0, { ...selectors, generation: { ...selectors.generation, prompt: ["#active textarea"], submitButtons: ["#send"] } }, paths, undefined, undefined, undefined, undefined, undefined,
    (id, stage, detail, current, total) => progress.push({ id, stage, detail, current, total }));
  adapter.ensureGenerationPage = async () => page;
  adapter.configureModel = async () => null; adapter.configureParameters = async () => null; adapter.checkpoint = async () => null;
  const result = await adapter.submitGeneration(job);
  assert.equal(result.status, "running", JSON.stringify(result));
  assert.equal(submissions, 1);
  const state = await page.evaluate(() => ({ uploads, genericUploads, hiddenUploads }));
  assert.deepEqual(state.uploads, [{ kind: "image", names: [...job.references].sort((a, b) => a.position - b.position).map(reference => path.basename(reference.filePath)) }]);
  assert.equal(state.genericUploads, 0); assert.equal(state.hiddenUploads, 0);
  assert.equal(await page.locator("#active textarea").inputValue(), job.promptSnapshot);
  assert.ok(progress.some(p => p.detail.includes("正在上传图片参考素材")));
  assert.ok(progress.some(p => p.current === 7 && p.total === 7));
  assert.ok(progress.at(-1).detail.includes("官网自动图片审核"));
  // Type-specific video/audio file selections use the same exact linked menus.
  for (const [kind, ext] of [["video", "mp4"], ["audio", "wav"]]) {
    const file = path.join(temp, `参考.${ext}`); fs.writeFileSync(file, "isolated upload fixture");
    const input = await referenceUploadInput(page, selectors.generation, kind);
    await setLocalInputFiles(page, input, file);
  }
  assert.deepEqual(await page.evaluate(() => uploads.map(u => u.kind)), ["image", "video", "audio"]);
  console.log(JSON.stringify({ ok: true, genericInputNeverUsed: true, hiddenComposerNeverUsed: true, ariaLinkedMenus: true, lazyMenus: true, firstTailFrames: true, orderedImages: 7, promptPreserved: true, uploadProgressReported: true, automaticAuditPreserved: true, videoAudioInputs: true, realUploads: 0, realGenerations: 0 }, null, 2));
} finally {
  await app?.close().catch(() => undefined);
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
