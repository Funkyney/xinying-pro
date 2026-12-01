import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {_electron as electron} from 'playwright-core';
import {PlaywrightXinyingAdapter} from '../dist-electron/main/playwright-adapter.js';
import {fileHashes,assertFileHashes} from './lib/verifier-evidence.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'xinying-portrait-filter-'));
const evidence=path.join(root,'test-results',`portrait-source-filter-${randomUUID()}`);fs.mkdirSync(evidence);
const hashes=fileHashes(root,['dist-electron/main/playwright-adapter.js','scripts/fixtures/portrait-source-filter.cjs','scripts/verify-portrait-source-filter.mjs',
  ...(fs.existsSync(path.join(root,'dist-electron/main/portrait-source-filter.js'))?['dist-electron/main/portrait-source-filter.js']:[])]);
const report={status:'running',evidence,temporary,hashes,cases:[],productionMainStarted:false,realNetworkCalls:0,realUploads:0,realGenerationCalls:0};
const save=()=>fs.writeFileSync(path.join(evidence,'report.json'),JSON.stringify(report,null,2));save();
let app;
try{
  app=await electron.launch({args:[path.join(root,'scripts/fixtures/portrait-source-filter.cjs'),temporary],cwd:root});
  const page=await app.firstWindow();await page.context().setOffline(true);
  await page.context().route('**/*',route=>route.abort());
  page.setDefaultTimeout(4000);
  const adapter=Object.create(PlaywrightXinyingAdapter.prototype);
  const setup=async(config={})=>{
    await page.setContent('<meta charset="utf-8"><style>.filter-panel{padding:12px;border:1px solid}button{padding:4px}.filter-tag{display:inline-block;padding:4px}</style><div class="Dialog4StudioSetting"><div class="filter-anchor"><button class="filter-trigger" aria-expanded="false">筛选</button></div></div>');
    await page.evaluate(config=>{
      window.fixture={opened:0,sourceClicks:0,scopeClicks:0,confirms:0,unrelatedConfirms:0};
      const trigger=document.querySelector('.filter-trigger');
      if(config.triggerDelay){trigger.style.display='none';setTimeout(()=>trigger.style.display='',config.triggerDelay);}
      const makePanel=()=>{
        const panel=document.createElement('div');panel.className='filter-panel';
        // Newer official UI has two 全部 entries. Application scope appears
        // first here deliberately; selecting it must never change scope.
        panel.innerHTML='<div class="filter-section"><div class="section-title">应用范围</div><div class="filter-tag">全部</div><div class="filter-tag active">Seedance国内</div></div>'+
          '<div class="filter-section source"><div class="section-title">来源</div><div class="filter-tag">全部</div><div class="filter-tag">公共人像</div><div class="filter-tag">上传人像</div></div><button class="confirm-btn">确定 1</button>';
        const tags=Array.from(panel.querySelectorAll('.source .filter-tag'));
        tags.find(n=>n.textContent===(config.initial??'全部')).classList.add('active');
        if(config.disabled)tags.find(n=>n.textContent==='上传人像').setAttribute('aria-disabled','true');
        panel.querySelectorAll('.filter-tag').forEach(tag=>tag.onclick=()=>{
          if(tag.closest('.source')){
            fixture.sourceClicks++;
            if(!config.ignoreSelection)setTimeout(()=>{tags.forEach(n=>n.classList.remove('active'));tag.classList.add('active');},config.selectDelay??0);
          }else fixture.scopeClicks++;
        });
        panel.querySelector('.confirm-btn').onclick=()=>{fixture.confirms++;panel.remove();trigger.setAttribute('aria-expanded','false');};
        if(config.duplicateSource)panel.append(panel.querySelector('.source').cloneNode(true));
        document.body.append(panel);
        if(config.duplicatePanel)document.body.append(panel.cloneNode(true));
        if(config.duplicateConfirm)panel.append(panel.querySelector('.confirm-btn').cloneNode(true));
        trigger.setAttribute('aria-expanded','true');
      };
      trigger.onclick=()=>{
        fixture.opened++;
        if(config.noPanel)return;
        if(trigger.getAttribute('aria-expanded')==='true'){document.querySelectorAll('.filter-panel').forEach(n=>n.remove());trigger.setAttribute('aria-expanded','false');return;}
        setTimeout(makePanel,config.delay??350);
      };
      const unrelated=document.createElement('button');unrelated.className='confirm-btn';unrelated.textContent='Unrelated confirmation';unrelated.onclick=()=>fixture.unrelatedConfirms++;document.body.prepend(unrelated);
      const hidden=document.createElement('div');hidden.className='filter-panel';hidden.style.display='none';hidden.innerHTML='<div class="filter-section">来源<div class="filter-tag">上传人像</div></div>';document.body.append(hidden);
      if(config.alreadyOpen)makePanel();
    },config);
    return page.locator('.Dialog4StudioSetting');
  };
  let dialog=await setup();
  await adapter.setPortraitSourceFilter(page,dialog,'上传人像');
  assert.deepEqual(await page.evaluate(()=>fixture),{opened:1,sourceClicks:1,scopeClicks:0,confirms:1,unrelatedConfirms:0});
  report.cases.push('delayed portal waits for readiness; source scoped; unrelated confirmation untouched');save();
  dialog=await setup({triggerDelay:400});
  await adapter.setPortraitSourceFilter(page,dialog,'上传人像');
  assert.equal((await page.evaluate(()=>fixture)).confirms,1);
  report.cases.push('dialog shell appears before its filter trigger; waits for child readiness');save();
  dialog=await setup({initial:'上传人像',alreadyOpen:true});
  await adapter.setPortraitSourceFilter(page,dialog,'全部');
  assert.deepEqual(await page.evaluate(()=>fixture),{opened:0,sourceClicks:1,scopeClicks:0,confirms:1,unrelatedConfirms:0});
  report.cases.push('already-open panel is not toggled closed; 全部 changes source only');save();
  dialog=await setup({initial:'上传人像',selectDelay:300});
  await adapter.setPortraitSourceFilter(page,dialog,'上传人像');
  assert.deepEqual(await page.evaluate(()=>fixture),{opened:1,sourceClicks:0,scopeClicks:0,confirms:1,unrelatedConfirms:0});
  report.cases.push('already selected source is not toggled off');save();
  dialog=await setup({selectDelay:300});
  await adapter.setPortraitSourceFilter(page,dialog,'上传人像');
  assert.equal((await page.evaluate(()=>fixture)).confirms,1);
  report.cases.push('selection readiness is observed instead of fixed timing');save();
  for(const [scenario,config]of Object.entries({disabled:{disabled:true},duplicateSource:{duplicateSource:true},duplicatePanel:{duplicatePanel:true},duplicateConfirm:{duplicateConfirm:true},noPanel:{noPanel:true},unconfirmedSelection:{ignoreSelection:true}})){
    dialog=await setup(config);
    await assert.rejects(adapter.setPortraitSourceFilter(page,dialog,'上传人像'),error=>error.code==='PORTRAIT_FILTER_CHANGED');
    const actual=await page.evaluate(()=>fixture);
    assert.equal(actual.confirms,0);assert.equal(actual.scopeClicks,0);assert.equal(actual.unrelatedConfirms,0);
    if(scenario==='disabled')assert.equal(actual.sourceClicks,0);
    report.cases.push(`fail closed: ${scenario}`);save();
  }
  assertFileHashes(root,hashes);
  report.status='passed';save();console.log(JSON.stringify(report,null,2));
}catch(error){report.status='failed';report.error=String(error);save();console.error(JSON.stringify(report,null,2));process.exitCode=1;}
finally{if(app)await app.close();}
