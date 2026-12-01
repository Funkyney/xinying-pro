const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { createHash } = require('node:crypto');
const Module = require('node:module');
const [root, asar, executable, temporary] = process.argv.slice(2);
assert.ok(process.versions.electron); assert.equal(process.execPath, executable);
assert.match(path.basename(temporary), /^xinying-packaged-upload-/);
const sha = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const originalLoad = Module._load;
Module._load = function(request, parent, isMain) {
  const resolved = Module._resolveFilename(request, parent, isMain);
  assert.notEqual(resolved, path.join(asar, 'dist-electron/main/main.js'), 'NO PRODUCTION MAIN');
  assert.equal(typeof resolved === 'string' && resolved.startsWith(path.join(root, 'dist-electron') + path.sep), false, 'NO REPOSITORY MODULE FALLBACK');
  return originalLoad.call(this, request, parent, isMain);
};
globalThis.fetch = async () => { throw Error('NO NETWORK'); };
const { _electron: electron, chromium } = require(path.join(asar, 'node_modules/playwright-core'));
const { setLocalInputFiles } = require(path.join(asar, 'dist-electron/main/local-file-upload.js'));
const { PlaywrightXinyingAdapter } = require(path.join(asar, 'dist-electron/main/playwright-adapter.js'));
const { createAppPaths } = require(path.join(asar, 'dist-electron/core/paths.js'));
const { XinyingDatabase } = require(path.join(asar, 'dist-electron/core/database.js'));
const { XinyingService } = require(path.join(asar, 'dist-electron/core/service.js'));
const selectors = JSON.parse(fs.readFileSync(path.join(asar, 'config/xinying-selectors.json')));
const modules = ['main/local-file-upload', 'main/reference-upload', 'main/playwright-adapter', 'main/web-submission-recovery', 'main/web-generation-request', 'core/paths', 'core/database', 'core/service', 'shared/material-order', 'shared/generation-options'];
const moduleHashes = Object.fromEntries(modules.map(name => [`dist-electron/${name}.js`, sha(path.join(asar, `dist-electron/${name}.js`))]));
moduleHashes['config/xinying-selectors.json'] = sha(path.join(asar, 'config/xinying-selectors.json'));
const MiB = 1024 * 1024;
function html() {
  return `<meta charset="utf-8"><input id="generic" type="file" multiple accept=".png,.mp4,.txt">
  <div class="ContentChatInput" id="active"><div class="material-list"><div class="ContentChatUploadItem"><span class="btn-empty">图片</span><button aria-haspopup="menu" aria-controls="active-images" aria-expanded="false">图片</button></div></div><textarea></textarea><button id="send">发送</button></div>
  <div class="ContentChatInput" style="display:none"><input id="hidden" type="file" multiple accept=".png"></div>
  <ul id="active-images" role="menu" style="display:none"><input id="image-input" type="file" multiple accept=".png,.jpg,.jpeg"></ul>
  <input id="single" type="file" multiple><script>
  window.selections=[];window.single=[];window.genericSelections=0;window.hiddenSelections=0;
  const route={get query(){return Object.fromEntries(new URL(location.href).searchParams)}};
  const container={type:{__name:'ContentChatContainer'},props:{quickEntry:false,sessionContextReady:true},proxy:{$route:route}};
  document.querySelector('#active').__vueParentComponent={type:{__name:'ContentChatInput'},props:{config:{}},proxy:{$route:route},parent:container};
  document.querySelector('#generic').onchange=()=>genericSelections++;
  document.querySelector('#hidden').onchange=()=>hiddenSelections++;
  document.querySelector('#single').onchange=e=>single.push([...e.target.files].map(f=>({name:f.name,size:f.size})));
  document.querySelector('#image-input').onchange=e=>{selections.push([...e.target.files].map(f=>({name:f.name,size:f.size})));let i=0;
   for(const file of e.target.files){const card=document.createElement('div');card.className='ContentChatUploadItem';card.dataset.materialKey='image:'+(++i);card.innerHTML='<div class="content-preview"></div><span>图'+i+'</span><div class="upload-progress">上传中</div>';document.querySelector('#active .material-list').append(card);setTimeout(()=>card.querySelector('.upload-progress').remove(),50);}};
  document.querySelector('#send').onclick=()=>{const row=document.createElement('div');row.className='ContentChatListItem userChat';row.textContent=document.querySelector('#active textarea').value;document.body.append(row);fetch('/api/generation_invoke',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({project_id:route.query.projectId,avp_session_id:route.query.sessionId,text:row.textContent})});};
  </script>`;
}
async function main() {
  const host = path.join(temporary, 'host'); fs.mkdirSync(host);
  const copy = (source, target) => {
    const stat = fs.lstatSync(source); assert.equal(stat.isSymbolicLink(), false);
    if (stat.isDirectory()) { fs.mkdirSync(target); for (const name of fs.readdirSync(source)) copy(path.join(source, name), path.join(target, name)); }
    else { assert.ok(stat.isFile()); fs.copyFileSync(source, target); assert.equal(sha(source), sha(target)); }
  };
  const program = path.dirname(executable);
  for (const name of fs.readdirSync(program)) if (fs.lstatSync(path.join(program, name)).isFile() || name === 'locales') copy(path.join(program, name), path.join(host, name));
  const appDir = path.join(host, 'resources/app'); fs.mkdirSync(appDir, { recursive: true });
  fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify({ name: 'xinying-upload-fixture', version: '0.0.0', main: 'fixture.cjs' }));
  fs.copyFileSync(path.join(root, 'scripts/fixtures/ai-packaged-upload-main.cjs'), path.join(appDir, 'fixture.cjs'));
  assert.equal(fs.existsSync(path.join(host, 'resources/app.asar')), false);
  const hostExecutable = path.join(host, '心影Pro.exe'); assert.equal(sha(hostExecutable), sha(executable));
  const content = path.join(temporary, 'content'); fs.mkdirSync(content);
  // Valid tiny PNG prefix, padded sparse originals. No real media is copied.
  const png = await require(path.join(asar, 'node_modules/sharp'))({ create: { width: 2, height: 2, channels: 3, background: '#397886' } }).png().toBuffer();
  const files = Array.from({ length: 18 }, (_, index) => {
    const file = path.join(content, `参考-${String(index + 1).padStart(2, '0')}.png`), fd = fs.openSync(file, 'wx');
    try { fs.writeSync(fd, Buffer.concat([png, Buffer.from(String(index))])); fs.ftruncateSync(fd, (index === 17 ? 15 : 7) * MiB); } finally { fs.closeSync(fd); }
    return file;
  });
  const sourcesBefore = files.map(sha);
  const video = path.join(content, 'synthetic-51MiB.mov'), descriptor = fs.openSync(video, 'wx'); fs.ftruncateSync(descriptor, 51 * MiB); fs.closeSync(descriptor);
  const port = await new Promise((resolve, reject) => { const server = net.createServer(); server.once('error', reject); server.listen(0, '127.0.0.1', () => { const value = server.address().port; server.close(error => error ? reject(error) : resolve(value)); }); });
  const env = { PATH: '', XINYING_PACKAGED_UPLOAD_TEMP: temporary, XINYING_DISABLE_AUTO_UPDATE: '1' };
  for (const name of ['SystemRoot', 'WINDIR', 'TEMP', 'TMP']) if (process.env[name]) env[name] = process.env[name];
  let app, browser, database, hostClose, hostClosed = false, result;
  try {
    app = await electron.launch({ executablePath: hostExecutable, args: [`--remote-debugging-port=${port}`, '--proxy-server=http://127.0.0.1:9'], cwd: temporary, env, timeout: 20_000 });
    hostClose = new Promise(resolve => app.process().once('close', (code, signal) => { hostClosed = true; resolve({ code, signal }); }));
    await app.firstWindow(); assert.equal(await app.evaluate(() => globalThis.uploadFixture.userData()), path.join(temporary, 'profile'));
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    const context = browser.contexts()[0], page = context.pages()[0]; page.setDefaultTimeout(10_000);
    await context.setOffline(true);
    let fixtureSubmissions = 0, unexpectedNetwork = 0;
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== 'https://blueaivideo.com') { unexpectedNetwork++; return route.abort(); }
      if (url.pathname === '/api/generation_invoke') { fixtureSubmissions++; return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ code: 0, data: { base_task_id: 99101 } }) }); }
      assert.equal(url.pathname, '/agentlab'); return route.fulfill({ contentType: 'text/html; charset=utf-8', body: html() });
    });
    await page.goto('https://blueaivideo.com/agentlab?projectId=fixture&sessionId=fixture&tab=generation');
    const nativeSession = context.newCDPSession.bind(context); const handoffs = [];
    let loseNextAcknowledgement = false;
    context.newCDPSession = async target => {
      const session = await nativeSession(target), send = session.send.bind(session);
      session.send = async (method, parameters) => {
        if (method === 'DOM.setFileInputFiles') handoffs.push([...parameters.files]);
        const response = await send(method, parameters);
        if (method === 'DOM.setFileInputFiles' && loseNextAcknowledgement) { loseNextAcknowledgement = false; throw Error('synthetic lost selection acknowledgement'); }
        return response;
      };
      return session;
    };
    const paths = createAppPaths(path.join(temporary, 'data')); database = new XinyingDatabase(paths.databasePath);
    const core = new XinyingService(database, paths);
    const prompt = '按 @图1 至 @图18 的顺序参考，保留这段提示词原文。仅为隔离上传测试，不是真实生成。';
    const project = core.createProject({ name: '大批量隔离上传验收', prompt, modelName: 'Seedance 2.5 全能参考', mode: 'reference-to-video', autoPortraitAudit: true,
      platformWorkspaceId: 'fixture', platformProjectId: 'fixture', platformUrl: 'https://blueaivideo.com/agentlab?projectId=fixture&sessionId=fixture' });
    core.addReferences(project.id, files); const job = core.submitGeneration(project.id), progress = [];
    const adapter = new PlaywrightXinyingAdapter(0, { ...selectors, generation: { ...selectors.generation, prompt: ['#active textarea'], submitButtons: ['#send'] } }, paths,
      undefined, undefined, undefined, undefined, undefined, (id, stage, detail, current, total) => progress.push({ stage, current, total }));
    // Test only upload/prompt/receipt continuation; these are NOT real platform
    // model, parameter, authorization, audit or checkpoint verifications.
    adapter.ensureGenerationPage = async () => page; adapter.configureModel = async () => null; adapter.configureParameters = async () => null; adapter.checkpoint = async () => null;
    const outcome = await adapter.submitGeneration(job); assert.equal(outcome.status, 'running', JSON.stringify(outcome));
    const observed = await page.evaluate(() => ({ selections, genericSelections, hiddenSelections }));
    assert.equal(observed.selections.length, 1); assert.equal(fixtureSubmissions, 1);
    const ordered = [...job.references].sort((a, b) => a.position - b.position);
    assert.deepEqual(observed.selections[0], ordered.map(file => ({ name: path.basename(file.filePath), size: fs.statSync(file.filePath).size })));
    assert.deepEqual(handoffs, [ordered.map(file => file.filePath)]);
    assert.equal(observed.selections[0].reduce((sum, file) => sum + file.size, 0), 134 * MiB);
    assert.ok(observed.selections[0].every(file => file.size < 19 * MiB));
    assert.equal(await page.locator('#active textarea').inputValue(), prompt);
    assert.ok(progress.some(item => item.current === 18 && item.total === 18));
    assert.equal(await page.locator('#active [data-material-key]').count(), 18);
    const single = page.locator('#single'); let fallbackCalls = 0;
    single.setInputFiles = async () => { fallbackCalls++; throw Error('NO PAYLOAD FALLBACK'); };
    await setLocalInputFiles(page, single, video);
    assert.deepEqual(await single.evaluate(node => [...node.files].map(file => ({ name: file.name, size: file.size }))), [{ name: path.basename(video), size: 51 * MiB }]);
    const beforeLoss = { dispatches: handoffs.length, events: await page.evaluate(() => single.length) };
    loseNextAcknowledgement = true;
    await assert.rejects(setLocalInputFiles(page, single, files[0]), { code: 'LOCAL_FILE_HANDOFF_FAILED' });
    await page.waitForFunction(() => single.length === 2);
    assert.equal(handoffs.length, 3); assert.equal(fallbackCalls, 0);
    const lostAcknowledgementDispatches = handoffs.length - beforeLoss.dispatches;
    const lostAcknowledgementChangeEvents = await page.evaluate(() => single.length) - beforeLoss.events;
    const beforeUnavailable = handoffs.length;
    context.newCDPSession = async () => { throw Error('synthetic native input unavailable'); };
    await assert.rejects(setLocalInputFiles(page, single, files), { code: 'LOCAL_FILE_HANDOFF_UNAVAILABLE' });
    assert.equal(fallbackCalls, 0); assert.equal(handoffs.length, 3);
    assert.equal(await page.evaluate(() => single.length), 2); assert.equal(fixtureSubmissions, 1);
    assert.equal(await page.locator('input').evaluateAll(nodes => nodes.some(node => [...node.attributes].some(attribute => attribute.name.startsWith('data-xinying-upload-')))), false);
    assert.equal(await app.evaluate(() => globalThis.uploadFixture.unexpectedNetwork()), 0);
    assert.equal(unexpectedNetwork, 0); assert.equal(observed.genericSelections, 0); assert.equal(observed.hiddenSelections, 0);
    assert.deepEqual(files.map(sha), sourcesBefore); assert.equal(core.listJobs().length, 1); assert.equal(core.getJob(job.id).promptSnapshot, prompt);
    database.close(); database = new XinyingDatabase(paths.databasePath);
    const reopened = new XinyingService(database, paths); assert.equal(reopened.getJob(job.id).promptSnapshot, prompt); assert.equal(reopened.getJob(job.id).references.length, 18);
    result = { ok: true, actualPackagedModules: true, byteIdenticalHostCopy: true, batchImages: 18, batchMiB: 134, singleVideoMiB: 51,
      batchOrderAndBytesPreserved: true, promptPreserved: true, unknownSelectionNotReplayed: true, largeFallbackBlocked: true, finalMaterialCount: 18,
      sourceFilesUnchanged: true, sqliteReopened: true, nativeSelections: handoffs.length, singleChangeEvents: await page.evaluate(() => single.length),
      lostAcknowledgementDispatches, lostAcknowledgementChangeEvents, largeFallbackDispatches: handoffs.length - beforeUnavailable, payloadFallbackCalls: fallbackCalls,
      fixtureSubmissions, genericSelections: 0, hiddenSelections: 0,
      unexpectedNetwork, realUploads: 0, realGenerations: 0, installedProfileRead: 0, productionMainStarted: false, moduleHashes };
  } finally {
    database?.close(); if (browser) await browser.close();
    if (app) { await app.close(); assert.deepEqual(await hostClose, { code: 0, signal: null }); }
  }
  assert.equal(hostClosed, true); return { ...result, hostClosed };
}
main().then(result => console.log(JSON.stringify(result)), error => { console.error(error); process.exitCode = 1; }).finally(() => { Module._load = originalLoad; });
