// Actual Chromium + production adapter, synthetic native upload form only.
// Every request is intercepted locally. Never attaches to the installed app.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {_electron as electron} from 'playwright-core';
import {PlaywrightXinyingAdapter} from '../dist-electron/main/playwright-adapter.js';
import {classifyAutomationFailure} from '../dist-electron/main/recovery-engine.js';
import {fileHashes,assertFileHashes} from './lib/verifier-evidence.mjs';

const root=process.cwd(), id=randomUUID();
const temporary=fs.mkdtempSync(path.join(process.env.XINYING_FIXTURE_TEMP || os.tmpdir(),'xinying-portrait-ready-'));
const evidence=path.join(root,'test-results',`portrait-upload-readiness-${id}`);fs.mkdirSync(evidence);
const hashes=fileHashes(root,['dist-electron/main/playwright-adapter.js','dist-electron/main/local-file-upload.js','dist-electron/main/recovery-engine.js','scripts/verify-portrait-upload-readiness.mjs','scripts/fixtures/portrait-source-filter.cjs']);
if(fs.existsSync(path.join(root,'dist-electron/main/portrait-upload.js')))Object.assign(hashes,fileHashes(root,['dist-electron/main/portrait-upload.js']));
const report={status:'running',evidence,hashes,cases:[],realUploads:0,realAuthorizationSubmissions:0,realGenerationCalls:0,productionMainStarted:false};
const save=()=>fs.writeFileSync(path.join(evidence,'report.json'),JSON.stringify(report,null,2));save();
let app;
try {
  app=await electron.launch({args:[path.join(root,'scripts/fixtures/portrait-source-filter.cjs'),temporary],cwd:root});
  const page=await app.firstWindow();
  const adapter=Object.create(PlaywrightXinyingAdapter.prototype);
  adapter.page=async()=>page;adapter.checkpoint=async()=>null;adapter.discardOpenPortraitUploadDialog=async()=>{};
  adapter.waitForTextEntry=async(p,texts)=>p.getByRole('button',{name:texts[0],exact:true});
  adapter.waitForVisible=async()=>page.locator('.dialog');
  adapter.findVisibleWithRecovery=async()=>page.locator('#submit');
  adapter.selectors={baseUrl:'https://blueaivideo.com',portrait:{pagePath:'/aiCharacter',createTexts:['create'],localUploadTexts:['local'],dialog:['.dialog'],uploadInput:[],submitButtons:['#submit']}};
  let requests=[],responsePayload={code:0,data:{portrait_ids:['role-a','role-b']}};
  await page.context().route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin==='https://blueaivideo.com'&&url.pathname==='/aiCharacter')return route.fulfill({contentType:'text/html',body:'<!doctype html><title>Isolated upload fixture</title><body></body>'});
    if(url.origin==='https://blueaivideo.com'&&url.pathname==='/api/v2/portraits/upload'){
      requests.push(route.request().postDataJSON());return route.fulfill({contentType:'application/json',body:JSON.stringify(responsePayload)});
    }
    return route.abort();
  });
  const entries=['a','b'].map((key,index)=>{
    const filePath=path.join(temporary,`${key.repeat(8)}-1111-4111-8111-111111111111.${index?'mp4':'png'}`);fs.writeFileSync(filePath,`synthetic-file-${key}`);
    return {job:{id:`job-${key}`,parameters:{platformUrl:'https://blueaivideo.com/avpAgent?projectId=fixture-project'}},portrait:{filePath,displayName:`角色-${key}`,mimeType:index?'video/mp4':'image/png',consentConfirmed:true,gender:'其他',ageGroup:'其他',ethnicity:'其他',applicationScope:'domestic'}};
  });
  const setup=async(config={})=>{
    requests=[];
    await page.goto('https://blueaivideo.com/aiCharacter?projectId=fixture-project');
    await page.setContent(`<button>create</button><button>local</button><div class="dialog"><input type="file" multiple><div id="rows"></div>${['火山Seedance国内版','火山Seedance海外版','我已阅读并同意'].map(text=>`<label class="p-checkbox">${text}<span class="checkbox-input" style="display:inline-block;width:20px;height:20px"></span></label>`).join('')}<button id="submit">确认</button></div>`);
    await page.evaluate(config=>{
      window.fixture={premature:0,confirmed:0,completed:[],changed:[],uploads:0};
      for(const box of document.querySelectorAll('.checkbox-input'))box.onclick=()=>box.classList.toggle('is-checked');
      document.querySelector('input[type=file]').onchange=event=>{
        const files=[...event.target.files];fixture.uploads++;
        const make=(file,pending)=>{
          const row=document.createElement('div');row.className='image_card_wrapper';row.dataset.file=file.name;
          row.innerHTML=`<div class="image_preview ${pending?'uploading':''}">${pending?'99%':`<img src="https://cdn.fixture/${file.name}">`}</div><div class="card_header"><div>${file.name.slice(0,50)}</div></div><input placeholder="请输入人像名称"><input role="combobox" value="其他"><input role="combobox" value="其他"><input role="combobox" value="其他">`;
          const input=row.querySelector('input');input.value=file.name.replace(/\.[^/.]+$/,'');input.oninput=()=>fixture.changed.push({file:file.name,name:input.value,pending});return row;
        };
        for(const file of files)document.querySelector('#rows').append(make(file,true));
        files.forEach((file,index)=>setTimeout(()=>{
          if(config.stuck)return;
          const old=[...document.querySelectorAll('.image_card_wrapper')].find(row=>row.dataset.file===file.name);
          const row=make(file,false);row.querySelector('input').value=old.querySelector('input').value;
          if(config.wrongIdentity)row.querySelector('.card_header > div').textContent='unrelated-file.mp4';
          old.remove();document.querySelector('#rows').append(row);fixture.completed.push(file.name);
        },files.length===1?300:index===0?400:150));
        if(config.failure)setTimeout(()=>{const error=document.createElement('div');error.textContent='视频校验失败';document.querySelector('.dialog').append(error);},50);
      };
      document.querySelector('#submit').onclick=async()=>{
        if(document.querySelector('.image_preview.uploading')){fixture.premature++;return;}
        fixture.confirmed++;
        const items=[...document.querySelectorAll('.image_card_wrapper')].map(row=>({display_name:row.querySelector('input').value,file:row.dataset.file}));
        await fetch('/api/v2/portraits/upload',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({items})});
        document.querySelector('.dialog').style.display='none';
      };
    },config);
  };
  for(const batch of [false,true]){
    await setup();
    if(!batch)responsePayload={code:0,data:{portrait_ids:['role-a']}};
    else responsePayload={code:0,data:{portrait_ids:['role-b','role-a']}};
    const pending=(batch?adapter.submitPortraitReviews(entries):adapter.submitPortraitReview(entries[0].job,entries[0].portrait));
    pending.catch(()=>{});
    await page.waitForFunction(()=>fixture.uploads===1);
    await page.waitForTimeout(100);
    const early=await page.evaluate(()=>({...fixture}));
    assert.equal(early.premature,0,`${batch?'batch':'single'} must not confirm editable uploading placeholders`);
    assert.equal(early.changed.filter(change=>change.pending).length,0,'metadata must not be filled before its row completion/remount');
    const outcome=await pending;
    assert.equal((await page.evaluate(()=>fixture)).changed.filter(change=>change.pending).length,0);
    assert.deepEqual(requests[0].items.map(item=>[item.file,item.display_name]),(batch?[entries[1],entries[0]]:[entries[0]]).map(({portrait})=>[path.basename(portrait.filePath),portrait.displayName]));
    assert.equal((await page.evaluate(()=>fixture)).confirmed,1);
    if(batch)for(const entry of entries)assert.equal(outcome.get(entry.job.id).platformTaskId,`portrait-staged:${entry.job.id}`,'bare response IDs must never be zipped by selection or completion order');
    else assert.equal(outcome.platformTaskId,'portrait:role-a');
    report.cases.push(`${batch?'batch':'single'} waits for saved rows, rematches filenames, submits once${batch?' and stages uncorrelated IDs':''}`);save();
  }
  await setup();responsePayload={code:0,data:{items:[{display_name:'角色-a',portrait_id:'role-a'},{display_name:'角色-b',portrait_id:'role-b'}]}};
  const named=await adapter.submitPortraitReviews(entries);
  assert.equal(named.get('job-a').platformTaskId,'portrait:role-a');assert.equal(named.get('job-b').platformTaskId,'portrait:role-b');
  report.cases.push('keyed response names bind exact IDs despite reversed native request order');save();
  for(const config of [{failure:true},{wrongIdentity:true}]){
    await setup(config);const failed=await adapter.submitPortraitReviews(entries);
    for(const entry of entries){
      const failure=failed.get(entry.job.id);assert.equal(failure.status,'failed');
      const policy=classifyAutomationFailure({kind:'portrait-review',retryCount:0},failure);
      assert.equal(policy.action,'manual');assert.equal(policy.maxAttempts,0);assert.equal(policy.source,'rules');
    }
    assert.equal(requests.length,0);assert.equal((await page.evaluate(()=>fixture)).confirmed,0);
    report.cases.push(`${Object.keys(config)[0]} refuses native authorization submission`);save();
  }
  await setup();
  adapter.findVisibleWithRecovery=async()=>{
    await page.locator('.image_card_wrapper input[placeholder]').first().fill('changed-by-user');return page.locator('#submit');
  };
  const edited=await adapter.submitPortraitReviews(entries);
  for(const entry of entries)assert.equal(edited.get(entry.job.id).code,'PORTRAIT_UPLOAD_IDENTITY_UNCONFIRMED');
  assert.equal(requests.length,0);report.cases.push('metadata changed after filling is rechecked and not submitted');save();
  assertFileHashes(root,hashes);report.status='passed';save();console.log(JSON.stringify(report,null,2));
} catch(error){report.status='failed';report.error=String(error);save();console.error(JSON.stringify(report,null,2));process.exitCode=1;}
finally{if(app)await app.close();}
