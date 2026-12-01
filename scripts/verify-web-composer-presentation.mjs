import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { withSelectedConversationComposer } from '../dist-electron/main/web-composer-presentation.js';
import { assertBoundWebComposer } from '../dist-electron/main/web-composer-scope.js';
import { createWebSessionAccessGuard } from '../dist-electron/main/web-session-access.js';
import { PlaywrightXinyingAdapter } from '../dist-electron/main/playwright-adapter.js';
import { fileHashes, assertFileHashes } from './lib/verifier-evidence.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'xinying-composer-presentation-'));
const evidence = path.join(root, 'test-results', `web-composer-presentation-${randomUUID()}`); fs.mkdirSync(evidence);
const hashes = fileHashes(root, ['dist-electron/main/web-composer-presentation.js', 'dist-electron/main/web-composer-scope.js',
  'dist-electron/main/web-generation-request.js',
  'dist-electron/main/web-session-access.js', 'dist-electron/main/recovery-engine.js', 'dist-electron/main/job-worker.js',
  'dist-electron/main/web-submission-recovery.js', 'dist-electron/main/main.js', 'dist-electron/main/web-generation-results.js',
  'dist-electron/core/database.js', 'dist-electron/core/service.js',
  'dist-electron/main/web-generation-url.js', 'dist-electron/main/web-session-inspection.js', 'dist-electron/main/playwright-adapter.js',
  'config/xinying-selectors.json', 'scripts/fixtures/web-composer-presentation.cjs', 'scripts/verify-web-composer-presentation.mjs']);
const url = 'https://blueaivideo.com/agentlab?projectId=fixture-project&sessionId=approved-session&tab=generation';
const job = { parameters: { platformUrl:url } };
const html = `<!doctype html><meta charset="utf-8"><style>
body {margin:24px;font-family:system-ui;background:#f4f1ea}.chat-body {display:flex;min-height:520px}.work-tab-panel{flex:1;flex-direction:column}
.ContentChatInput{padding:24px;border:1px solid #aaa;border-radius:20px}.mention-editor{min-height:120px;background:white;padding:16px}
button{padding:12px;margin:12px} [role=dialog]{position:fixed;inset:120px;background:white;border:1px solid black;padding:32px}
</style><h1>Selected native conversation — isolated fixture</h1><div class="chat-body">
<div id="welcome" class="work-tab-panel"><div class="ContentChatInput"><div class="mention-editor" contenteditable="true"></div><button>Welcome creates another session</button></div></div>
<div id="bound" class="work-tab-panel" style="display:none"><div class="ContentChatInput"><h2>Approved conversation</h2><div class="material-list"><span>图1 ceramic cup</span><span>图2 morning table</span></div><div class="mention-editor" contenteditable="true"></div><button>Native submit</button></div></div></div>
<script>
window.fixture={welcomeCalls:0,nativeAttempts:0,accepted:[],reviewed:false};
const config={text:'',image:[{material_id:'cup'},{material_id:'table'}],autoPortraitAudit:true,networkEnabled:true};
const route={get query(){return Object.fromEntries(new URL(location.href).searchParams)}};
const container={type:{__name:'ContentChatContainer'},props:{quickEntry:false,sessionContextReady:true,sessionContext:{kind:'project_shared'}},proxy:{$route:route}};
const input={type:{__name:'ContentChatInput'},props:{config},proxy:{$route:route},parent:container};
document.querySelector('#bound .ContentChatInput').__vueParentComponent=input;
document.querySelector('#welcome .ContentChatInput').__vueParentComponent={type:{__name:'ContentChatInput'},props:{},proxy:{$route:route}};
document.querySelector('#welcome button').onclick=()=>fixture.welcomeCalls++;
document.querySelector('#bound .mention-editor').addEventListener('input',event=>{config.text=event.target.innerText});
document.querySelector('#bound button').onclick=()=>{
fixture.nativeAttempts++;
if(!fixture.reviewed){const dialog=document.createElement('div');dialog.setAttribute('role','dialog');dialog.textContent='Synthetic official review must complete first';const button=document.createElement('button');button.textContent='Complete synthetic review';button.onclick=()=>{fixture.reviewed=true;dialog.remove()};dialog.append(button);document.body.append(dialog);return}
fixture.accepted.push({sessionId:route.query.sessionId,projectId:route.query.projectId,config:JSON.parse(JSON.stringify(config))});
};
window.fixtureConfig=config;
</script>`;
let app, blockedRequests=0, fulfilledDocuments=0, allowMetadata=false, documentBody=html, allowCreation=false, receiptPayload, createPosts=0;
let releaseUnrelated, observeUnrelated;
const metadataRequests=[];
let report={status:'running',temporary,evidence,hashes,productionMainStarted:false,realNetworkCalls:0,realGenerationCalls:0};
const save=()=>fs.writeFileSync(path.join(evidence,'report.json'),JSON.stringify(report,null,2));save();
try {
  app=await electron.launch({args:[path.join(root,'scripts/fixtures/web-composer-presentation.cjs'),temporary],cwd:root});
  const page=await app.firstWindow(), context=page.context(); page.setDefaultTimeout(5000);
  await context.setOffline(true);
  await context.route('**/*',async route=>{
    if(route.request().isNavigationRequest()&&route.request().url()===url){fulfilledDocuments++;return route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:documentBody})}
    const requested=new URL(route.request().url());
    if(allowCreation && requested.origin==='https://blueaivideo.com' && ['/api/generation_invoke','/api/contentChat/createGenerationTask'].includes(requested.pathname)) {
      assert.equal(route.request().method(),'POST');createPosts++;
      const sent=JSON.parse(route.request().postData());
      if(sent.fixture_unrelated) {
        await new Promise(resolve=>{releaseUnrelated=resolve;observeUnrelated()});
        return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({code:0,data:{base_task_id:777}})});
      }
      if(releaseUnrelated){releaseUnrelated();releaseUnrelated=undefined}
      await new Promise(resolve=>setTimeout(resolve,300));
      return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(receiptPayload)});
    }
    if(allowMetadata && requested.origin==='https://blueaivideo.com' && [
      '/api/avp_agent/session/detail?avp_session_id=approved-session',
      '/api/agentproxy/api/avp_agent/session/config?avp_session_id=approved-session&project_id=fixture-project',
    ].includes(requested.pathname+requested.search)) {
      assert.equal(route.request().method(),'GET');metadataRequests.push(requested.pathname+requested.search);
      const body=requested.pathname.endsWith('/detail')?{code:404,message:'PRIVATE synthetic server message'}:{code:0,data:{
        avp_session_id:'approved-session',project_id:'fixture-project',session_biz_type:'skill_studio',read_only:false,context_ref:'PRIVATE synthetic context'}};
      return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(body)});
    }
    blockedRequests++;return route.abort();
  });
  const selectors=JSON.parse(fs.readFileSync(path.join(root,'config/xinying-selectors.json'),'utf8'));
  selectors.generation.prompt=['.ContentChatInput .mention-editor']; selectors.generation.composer=['.ContentChatInput'];
  const diagnosticAdapter=Object.assign(Object.create(PlaywrightXinyingAdapter.prototype),{page:async()=>page,checkpoint:async()=>null,selectors});
  const legacyUrl='https://blueaivideo.com/avpAgent?projectId=fixture-project&sessionId=approved-session';
  // Real adapter navigation, not a parallel test-side URL normalizer. The
  // legacy address is not fulfilled: depending on its redirect would fail.
  assert.equal(await diagnosticAdapter.ensureGenerationPage({parameters:{platformUrl:legacyUrl}}),page);
  assert.equal(page.url(),url);
  await page.locator('#welcome .mention-editor').waitFor({state:'visible'});
  assert.equal(await page.locator('#bound').isVisible(),false);
  await assert.rejects(assertBoundWebComposer(job,page.locator('#welcome .mention-editor')),/欢迎输入框/);
  const before=await page.evaluate(()=>JSON.stringify(fixtureConfig));
  const inspection=await diagnosticAdapter.inspectWebComposer({platformUrl:url});
  assert.equal(inspection.presentation,'revealed');assert.equal(inspection.sessionId,'approved-session');
  assert.equal(await page.locator('#bound').isVisible(),false);assert.equal(await page.locator('#welcome').isVisible(),true);
  assert.equal(await page.evaluate(()=>JSON.stringify(fixtureConfig)),before);
  assert.deepEqual(await page.evaluate(()=>fixture),{welcomeCalls:0,nativeAttempts:0,accepted:[],reviewed:false});
  await withSelectedConversationComposer(job,page,async()=>{
    const field=page.locator('.ContentChatInput .mention-editor').filter({visible:true});
    assert.equal(await field.count(),1); await assertBoundWebComposer(job,field);
    assert.equal(await page.locator('#welcome').isVisible(),false);
    assert.equal(await page.locator('#bound').isVisible(),true);
    assert.equal(await page.locator('#bound').evaluate(element=>element.style.display),'none');
    assert.equal(await page.evaluate(()=>JSON.stringify(fixtureConfig)),before);
    await field.fill('exact approved prompt @图1 @图2');
    await page.getByRole('button',{name:'Native submit',exact:true}).click();
    await page.getByRole('dialog').waitFor();
    const reviewed=await page.evaluate(()=>fixture);assert.equal(reviewed.nativeAttempts,1);assert.equal(reviewed.accepted.length,0);assert.equal(reviewed.welcomeCalls,0);
    await page.getByRole('button',{name:'Complete synthetic review',exact:true}).click();
    await page.getByRole('button',{name:'Native submit',exact:true}).click();
    const accepted=await page.evaluate(()=>fixture);assert.equal(accepted.accepted.length,1);assert.equal(accepted.welcomeCalls,0);
    assert.deepEqual(accepted.accepted[0],{sessionId:'approved-session',projectId:'fixture-project',config:{text:'exact approved prompt @图1 @图2',image:[{material_id:'cup'},{material_id:'table'}],autoPortraitAudit:true,networkEnabled:true}});
    await page.screenshot({path:path.join(evidence,'bound-native-editor.png')});
  });
  assert.equal(await page.locator('#bound').isVisible(),false);assert.equal(await page.locator('#welcome').isVisible(),true);
  assert.equal(await page.locator('[data-xinying-selected-composer], [data-xinying-welcome-composer], style[id^="xinying-selected-composer-"]').count(),0);
  await assert.rejects(withSelectedConversationComposer(job,page,async()=>{
    await page.evaluate(()=>history.replaceState(null,'','/agentlab?tab=generation&projectId=fixture-project&sessionId=foreign-session'));
    await assertBoundWebComposer(job,page.locator('#bound .mention-editor'));
  }),/实际项目或会话/);
  assert.equal(await page.locator('[data-xinying-selected-composer], [data-xinying-welcome-composer]').count(),0);
  const final=await page.evaluate(()=>fixture);assert.equal(final.accepted.length,1);assert.equal(final.welcomeCalls,0);
  await page.evaluate(()=>{
    history.replaceState(null,'','/agentlab?projectId=fixture-project&tab=generation');
    localStorage.setItem('token','isolated-fixture-only');
  });
  allowMetadata=true;
  let refusal;
  try { await diagnosticAdapter.inspectWebComposer({platformUrl:url}); } catch(error) { refusal=error; }
  assert.equal(refusal?.code,'GENERATION_TARGET_MISMATCH');assert.match(refusal.message,/只读核对/);assert.match(refusal.message,/状态码404/);
  assert.match(refusal.message,/类型skill_studio/);assert.doesNotMatch(refusal.message,/PRIVATE/);
  assert.deepEqual(metadataRequests,[
    '/api/avp_agent/session/detail?avp_session_id=approved-session',
    '/api/agentproxy/api/avp_agent/session/config?avp_session_id=approved-session&project_id=fixture-project',
  ]);
  assert.deepEqual(await page.evaluate(()=>fixture),final);
  const denialCases=[];
  // Actual compiled adapter and Chromium DOM, not a test-side error parser.
  // First deny while the composer is absent; then deny during the native
  // selected-editor hydration loop even though the welcome input is visible.
  for(const phase of ['composer-loading','editor-hydration']) {
    const content=phase==='composer-loading'?'<main>Loading selected session</main>':html;
    documentBody=content+`<script>
      window.denialState={toastShown:false,routeCleared:false};
      setTimeout(()=>{const toast=document.createElement('div');toast.className='el-message el-message--error';toast.setAttribute('role','alert');toast.textContent='暂无权限查看其他成员创建的对话';document.body.append(toast);denialState.toastShown=true;
        setTimeout(()=>{history.replaceState(null,'','/agentlab?projectId=fixture-project&tab=generation');denialState.routeCleared=true},30);
      },250);
      ${phase==='editor-hydration'?"document.querySelector('#bound .ContentChatInput').__vueParentComponent.parent.props.sessionContextReady=false;":''}
      </script>`;
    await page.goto(url,{waitUntil:'domcontentloaded'});
    let recoveryCalls=0,mutationCalls=0;
    const guardedAdapter=Object.assign(Object.create(PlaywrightXinyingAdapter.prototype),{
      page:async()=>page,selectors,checkpoint:async()=>null,
      recoverPageControl:async()=>{recoveryCalls++;throw Error('Advisor recovery must not run after denial')},
      submitGenerationInSelectedComposer:async()=>{mutationCalls++;throw Error('No composer mutation allowed')},
    });
    const original=JSON.stringify(job),started=Date.now();let caught;
    try{await guardedAdapter.submitGeneration(job)}catch(error){caught=error}
    report.denialProgress={phase,errorCode:caught?.code,message:caught?.message,elapsedMs:Date.now()-started,url:page.url(),
      toast:await page.locator('.el-message').evaluateAll(elements=>elements.map(element=>({text:element.textContent,rects:element.getClientRects().length,display:getComputedStyle(element).display}))),
      observation:await page.evaluate(()=>denialState)};save();
    assert.equal(caught?.code,'GENERATION_SESSION_ACCESS_DENIED');assert.match(caught.message,/原项目、会话和方案已保留/);
    assert.equal(JSON.stringify(job),original);assert.equal(recoveryCalls,0);assert.equal(mutationCalls,0);
    assert.ok(Date.now()-started<5000,'Refusal should not consume the 20-second composer timeout');
    assert.equal(await page.locator('[data-xinying-selected-composer], [data-xinying-welcome-composer]').count(),0);
    if(phase==='editor-hydration') assert.deepEqual(await page.evaluate(()=>fixture),{welcomeCalls:0,nativeAttempts:0,accepted:[],reviewed:false});
    denialCases.push({phase,errorCode:caught.code,elapsedMs:Date.now()-started,recoveryCalls,mutationCalls,
      observation:await page.evaluate(()=>denialState)});
  }
  // A stale toast in a different route must remain a target mismatch, not a
  // permission diagnosis or an invitation to switch account/session.
  await page.evaluate(()=>history.replaceState(null,'','/agentlab?projectId=foreign-project&sessionId=foreign-session&tab=generation'));
  await assert.rejects(createWebSessionAccessGuard(job,page)(),error=>error.code==='GENERATION_TARGET_MISMATCH');
  const compiledWorker=await app.evaluate(()=>globalThis.verifySessionDenialRecovery());
  const compiledSubmissionRecovery=await app.evaluate(()=>globalThis.verifyWebSubmissionRecovery());
  const remountCases=[];
  const ownedJob={parameters:{platformUrl:'https://blueaivideo.com/agentlab?projectId=fixture-project&sessionId=mcp-context&tab=generation',
    executionEngine:'web',generationExecution:{conversationScope:'pro-local',webCompatibility:'new-owned-session'},batchId:'remount-batch',
    webCompatibilitySession:{version:1,state:'ready',ownerJobId:'remount-owner',batchId:'remount-batch',projectId:'fixture-project',contextSessionId:'mcp-context',
      sourcePlatformUrl:'https://blueaivideo.com/agentlab?projectId=fixture-project&sessionId=mcp-context&tab=generation',sessionId:'approved-session'}}};
  for(const scenario of ['during-access','during-action','welcome-draft','foreign-route','duplicate','foreign-lease']) {
    documentBody=`<!doctype html><style>.chat-body{display:flex}.work-tab-panel{flex:1}.mention-editor{min-height:80px}button{padding:12px}</style>
      <div class="chat-body"><div id="welcome" class="work-tab-panel"><div class="empty-entry-frame"><div class="studio-entry"><div class="ContentChatInput"><div class="mention-editor" contenteditable="true"></div><button>Welcome creates new session</button></div></div></div></div>
      <div id="bound" class="work-tab-panel" style="display:none"><div class="chatLayout"><div class="input-container"><div class="ContentChatInput"><div class="mention-editor" contenteditable="true"></div><button>Native fixture submit</button></div></div></div></div></div>
      <script>const originalPanels=document.querySelector('.chat-body').innerHTML;
      window.remountPanels=()=>{document.querySelector('.chat-body').innerHTML=originalPanels};
      window.remountState={welcomeCalls:0,nativeCalls:0,text:null};document.addEventListener('click',event=>{
        if(event.target.matches('#welcome button'))remountState.welcomeCalls++;
        if(event.target.matches('#bound button')){remountState.nativeCalls++;remountState.text=document.querySelector('#bound .mention-editor').textContent}
      });</script>`;
    await page.goto(url,{waitUntil:'domcontentloaded'});
    let accessChecks=0,actions=0,caught;
    const nativeAccess=createWebSessionAccessGuard(ownedJob,page);
    try {
      await withSelectedConversationComposer(ownedJob,page,async(_presentation,checkSelected)=>{
        actions++;
        if(scenario!=='during-access') await page.evaluate(kind=>{
          remountPanels();
          if(kind==='welcome-draft')document.querySelector('#welcome .mention-editor').textContent='preserve welcome draft';
          if(kind==='foreign-route'){const next=new URL(location.href);next.searchParams.set('sessionId','foreign-session');history.replaceState(null,'',next)}
          if(kind==='duplicate')document.querySelector('.chatLayout').append(document.querySelector('.input-container').cloneNode(true));
          if(kind==='foreign-lease')document.querySelector('.chatLayout').setAttribute('data-xinying-selected-composer','f417dbe6-e5bb-4bd2-9509-943a7a394704');
        },scenario);
        await checkSelected();
        const field=page.locator('.ContentChatInput .mention-editor').filter({visible:true});assert.equal(await field.count(),1);
        await assertBoundWebComposer(ownedJob,field);await field.fill('exact remounted native draft');
        await checkSelected();assert.equal(await field.innerText(),'exact remounted native draft');
        const send=page.getByRole('button',{name:'Native fixture submit',exact:true});await assertBoundWebComposer(ownedJob,send);
        await send.click();
      },async()=>{await nativeAccess();if(++accessChecks===2&&scenario==='during-access')await page.evaluate(()=>remountPanels())});
    }catch(error){caught=error}
    const result=await page.evaluate(()=>remountState),positive=['during-access','during-action'].includes(scenario);
    assert.equal(actions,1);assert.equal(result.welcomeCalls,0);assert.equal(result.nativeCalls,positive?1:0);
    if(positive){assert.equal(caught,undefined);assert.equal(result.text,'exact remounted native draft')}
    else assert.equal(caught?.code,'GENERATION_TARGET_MISMATCH');
    assert.equal(await page.locator('style[id^="xinying-selected-composer-"]').count(),0);
    if(scenario==='welcome-draft')assert.equal(await page.locator('#welcome .mention-editor').textContent(),'preserve welcome draft');
    if(scenario==='foreign-lease')assert.equal(await page.locator('.chatLayout').getAttribute('data-xinying-selected-composer'),'f417dbe6-e5bb-4bd2-9509-943a7a394704');
    remountCases.push({scenario,actions,...result,errorCode:caught?.code??null});
  }
  const receiptAcceptanceCases=[];
  allowCreation=true;
  for(const scenario of ['accepted','event-task-envelope','event-task-conflict','stale-request-session','stale-request-project','missing-request-scope','alias-endpoint','duplicate-native-request','duplicate-during-readback','unrelated-inflight-response','late-readback-loss','late-session-change','late-project-change','late-cleared-session','missing-id','nested-input-id','rejected','bubble-only']) {
    const requestBlocked=['stale-request-session','stale-request-project','missing-request-scope'].includes(scenario);
    const requestBody=scenario==='missing-request-scope'?{}:{project_id:scenario==='stale-request-project'?'foreign-project':'fixture-project',
      avp_session_id:scenario==='stale-request-session'?'foreign-session':'approved-session',text:'same exact fixture prompt'};
    receiptPayload=scenario==='missing-id'?{code:0,data:{}}:scenario==='nested-input-id'?{code:0,data:{input_params:{video:[{base_task_id:101}]}}}
      :scenario==='event-task-envelope'?{code:0,status:'success',data:{id:900,avp_event_id:'event-uuid',data:{project_id:'fixture-project',base_task_id:101,sub_task_id:202,auto_portrait_audit:{},task_data:{base_task_id:101}}}}
      :scenario==='event-task-conflict'?{code:0,data:{data:{base_task_id:101,task_data:{base_task_id:102}}}}
      :scenario==='rejected'?{code:400,message:'Synthetic official rejection'}:{code:0,data:{task_data:{base_task_id:101}}};
    documentBody=`<!doctype html><meta charset="utf-8"><div class="ContentChatInput"><div class="mention-editor" contenteditable="true"></div><button id="send">Submit fixture</button></div><div class="session-panel"><button class="session active" onclick="receiptState.sessionClicks++">Unrelated active conversation</button></div><script>
      window.receiptState={clicks:0,sessionClicks:0};
      const route={get query(){return Object.fromEntries(new URL(location.href).searchParams)}};
      const container={type:{__name:'ContentChatContainer'},props:{quickEntry:false,sessionContextReady:true},proxy:{$route:route}};
      const config={text:''};document.querySelector('.ContentChatInput').__vueParentComponent={type:{__name:'ContentChatInput'},props:{config},proxy:{$route:route},parent:container};
      document.querySelector('.mention-editor').addEventListener('input',event=>config.text=event.target.innerText);
      document.querySelector('#send').onclick=()=>{receiptState.clicks++;const bubble=document.createElement('div');bubble.className='ContentChatListItem userChat';bubble.textContent=config.text;document.body.append(bubble);${scenario==='bubble-only'?'':`for(let index=0;index<${scenario==='duplicate-native-request'?2:1};index++)fetch('${scenario==='alias-endpoint'?'/api/contentChat/createGenerationTask':'/api/generation_invoke'}',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(${JSON.stringify(requestBody)})}).catch(()=>{});`}};
      </script>`;
    await page.goto(url,{waitUntil:'domcontentloaded'});
    const checkpoints=[],beforePosts=createPosts,nativeUrl=page.url.bind(page),nativeWaitForURL=page.waitForURL.bind(page);
    if(scenario==='unrelated-inflight-response') {
      const observed=new Promise(resolve=>{observeUnrelated=resolve});
      await page.evaluate(unrelated=>{void fetch('/api/generation_invoke',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(unrelated)}).catch(()=>{})},{...requestBody,fixture_unrelated:true});
      await observed;
    }
    let readbackLost=false,queries=0;
    const currentJob={id:`synthetic-${scenario}`,kind:'generation',status:'submitting',platformTaskId:null,platformExecutionId:null,references:[],promptSnapshot:'same exact fixture prompt',
      parameters:{platformUrl:url,modelName:'Seedance 2.5 全能参考',mode:'text-to-video',autoPortraitAudit:false}};
    const receiptSelectors={...selectors,generation:{...selectors.generation,submitButtons:['#send']}};
    const receiptAdapter=Object.assign(Object.create(PlaywrightXinyingAdapter.prototype),{
      page:async()=>page,selectors:receiptSelectors,checkpoint:async()=>null,configureModel:async()=>null,configureParameters:async()=>null,
      persistPendingTaskRef:(jobId,platformTaskId,platformExecutionId)=>{checkpoints.push({jobId,platformTaskId,platformExecutionId});if(platformExecutionId&&scenario==='late-readback-loss')readbackLost=true},
      requireAuthenticatedPage(){},authenticatedGet:async(_page,query)=>{
        queries++;assert.equal(query,'/api/generation_history?project_id=fixture-project&avp_session_id=approved-session');
        return {code:0,data:{project_id:'fixture-project',avp_session_id:'approved-session',has_more:false,grouped_records:[{event_id:900,base_task_id:101,task_status:'PROCESSING',task_create_params:{text:currentJob.promptSnapshot,model_name:'Seedance 2.5 全能参考',aspect:'4:3',duration:6,resolution:'1080p'}}]}};
      },
    });
    page.url=()=>{if(readbackLost)throw Error('synthetic readback lost after durable receipt');return nativeUrl()};
    page.waitForURL=async(...args)=>{
      assert.equal(checkpoints.at(-1)?.platformExecutionId,'101','Formal receipt must persist before readback');
      if(scenario==='duplicate-during-readback') {
        const duplicate=await page.evaluate(async sent=>{try{await fetch('/api/generation_invoke',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(sent)});return 'released'}catch{return 'blocked'}},requestBody);
        assert.equal(duplicate,'blocked','The lease must stay armed during durable receipt readback');
      }
      if(scenario==='late-session-change'||scenario==='late-project-change') await page.evaluate(changed=>{
        const next=new URL(location.href);next.searchParams.set(changed,'foreign-after-receipt');history.replaceState(null,'',next);
      },scenario==='late-session-change'?'sessionId':'projectId');
      if(scenario==='late-cleared-session') await page.evaluate(()=>{const next=new URL(location.href);next.searchParams.delete('sessionId');history.replaceState(null,'',next)});
      return nativeWaitForURL(...args);
    };
    let result,caught;
    try{result=await receiptAdapter.submitGeneration(currentJob)}catch(error){caught=error}
    finally{page.url=nativeUrl;page.waitForURL=nativeWaitForURL;readbackLost=false}
    assert.equal(await page.evaluate(()=>receiptState.clicks),1);
    assert.equal(checkpoints[0].platformExecutionId,undefined);assert.match(checkpoints[0].platformTaskId,/^pending-chat:fixture-project:approved-session:0$/);
    if(requestBlocked) {assert.equal(caught?.code,'GENERATION_TARGET_MISMATCH','A correct page URL cannot authorize a stale or absent request scope');assert.equal(checkpoints.length,1)}
    else if(['accepted','event-task-envelope','alias-endpoint','duplicate-native-request','duplicate-during-readback','unrelated-inflight-response'].includes(scenario)) {assert.equal(result?.status,'running');assert.equal(result.platformExecutionId,'101');assert.equal(checkpoints.length,2)}
    else if(scenario==='late-readback-loss') {assert.match(caught?.message??'',/readback lost/);assert.equal(checkpoints.length,2)}
    else if(scenario==='late-session-change'||scenario==='late-project-change'||scenario==='late-cleared-session') {
      assert.equal(caught?.code,'GENERATION_TARGET_MISMATCH','A formal ID must not silently adopt a different final project/session');assert.equal(checkpoints.length,2);
    }
    else if(scenario==='rejected') {assert.equal(caught?.code,'WEB_GENERATION_REJECTED');assert.match(caught.message,/Synthetic official rejection/);assert.equal(checkpoints.length,1)}
    else {assert.equal(caught?.code,'WEB_SUBMISSION_RECEIPT_UNCONFIRMED');assert.equal(checkpoints.length,1)}
    const beforeRecovery=await page.locator('.ContentChatInput').evaluate(element=>element.outerHTML);
    const restored={...currentJob,platformTaskId:checkpoints.at(-1).platformTaskId,platformExecutionId:checkpoints.at(-1).platformExecutionId??null};
    if(restored.platformExecutionId) assert.equal((await receiptAdapter.submitGeneration(restored)).status,'running');
    else await assert.rejects(receiptAdapter.submitGeneration(restored),error=>error.code==='WEB_SUBMISSION_RECEIPT_UNCONFIRMED');
    assert.equal(await page.locator('.ContentChatInput').evaluate(element=>element.outerHTML),beforeRecovery);
    assert.equal(await page.evaluate(()=>receiptState.clicks),1);assert.equal(createPosts-beforePosts,scenario==='bubble-only'||requestBlocked?0:scenario==='unrelated-inflight-response'?2:1);
    assert.equal(await page.evaluate(()=>receiptState.sessionClicks),0,'Readback must never click another active conversation');
    receiptAcceptanceCases.push({scenario,firstStatus:result?.status??null,errorCode:caught?.code??null,checkpointCount:checkpoints.length,queries,clicks:1,syntheticPosts:createPosts-beforePosts,
      recoveryDidNotReenterComposer:true,receiptPersistedBeforeReadback:checkpoints.length===2});
  }
  await app.close();app=null;assertFileHashes(root,hashes);
  report={...report,status:'passed',completedAt:new Date().toISOString(),fulfilledDocuments,blockedRequests,
    realChromiumInlineCascadeVerified:true,nativeClickAndInputPath:true,officialReviewNotBypassed:true,exactTargetAndSettings:true,noCostAdapterInspectionVerified:true,
    realAdapterCanonicalNavigationVerified:true,
    manualSessionMetadataGetVerified:true,metadataRequests,
    lateTargetChangeRefused:true,presentationRestored:true,welcomeSessionCreationCalls:final.welcomeCalls,syntheticAcceptedTasks:final.accepted.length,
    transientSessionDenialCases:denialCases,compiledWorker,
    compiledSubmissionRecovery,remountCases,receiptAcceptanceCases,syntheticCreatePosts:createPosts,
    limitations:['Synthetic official component tree and review; no claim of live official submission or empty-session acceptance.']};save();console.log(JSON.stringify(report,null,2));
}catch(error){report={...report,status:'failed',error:String(error.stack??error)};save();throw error}
finally{if(app)await app.close()}
