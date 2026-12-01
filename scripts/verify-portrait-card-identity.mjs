// Isolated actual Chromium/DOM checks; never production main, account or API.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {_electron as electron} from 'playwright-core';
import {readRenderedPortraitCards} from '../dist-electron/main/portrait-card-identity.js';
import {PlaywrightXinyingAdapter} from '../dist-electron/main/playwright-adapter.js';
import {fileHashes,assertFileHashes} from './lib/verifier-evidence.mjs';
const root=process.cwd();
const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'xinying-card-id-'));
const evidence=path.join(root,'test-results',`portrait-card-identity-${randomUUID()}`);fs.mkdirSync(evidence);
const hashes=fileHashes(root,['dist-electron/main/portrait-card-identity.js','dist-electron/main/playwright-adapter.js','scripts/verify-portrait-card-identity.mjs','scripts/fixtures/portrait-source-filter.cjs']);
const report={status:'running',evidence,hashes,cases:[],realUploads:0,realGenerationCalls:0,productionMainStarted:false};
const save=()=>fs.writeFileSync(path.join(evidence,'report.json'),JSON.stringify(report,null,2));save();
let app;
try{
  app=await electron.launch({args:[path.join(root,'scripts/fixtures/portrait-source-filter.cjs'),temporary],cwd:root});
  const page=await app.firstWindow();await page.context().setOffline(true);await page.context().route('**/*',route=>route.abort());
  const adapter=Object.create(PlaywrightXinyingAdapter.prototype);
  const setup=async(config={})=>{
    await page.setContent('<style>.faceCard{padding:8px}.face-checkbox,.checkbox-input{display:inline-block;width:24px;height:24px}button{padding:8px}</style><div id="app">'+
      (config.picker?'<button id="entry">+V角色</button><div class="Dialog4StudioSetting" style="display:none"><div id="cards"></div><p id="count">已选 0 项</p><button id="cancel">取消</button><button id="confirm">确定</button></div>':'<div id="cards"></div>')+'</div>');
    await page.evaluate(config=>{
      window.forbiddenReads=0;window.fixture={clicks:[],confirmed:0,canceled:0};
      const forbidden={};for(const key of ['setupState','ctx','auth','store','render','data'])Object.defineProperty(forbidden,key,{get(){window.forbiddenReads++;throw Error('Forbidden arbitrary state read');}});
      const elements=[],vnodes=[];
      for(const [i,id] of (config.ids??['role-a','role-b']).entries()){
        const el=document.createElement('div');el.className='faceCard';el.innerHTML='<span class="face-name-text">相同封面</span><img src="data:image/png;base64,">'+(config.picker?'<div class="face-checkbox"><span class="checkbox-input"></span></div>':'');
        document.querySelector('#cards').append(el);elements.push(el);
        const item={...(id!==null?{id}:{}),_raw:{portrait_id:config.conflict===i?'role-conflict':id}};
        const leaf={el,children:[]};
        const role={type:{__name:'faceCard'},props:{faceItem:item},el:document.createComment('tooltip teleport'),component:{subTree:{type:{__name:'ElTooltip'},el:document.createComment('tooltip'),component:{subTree:{children:[leaf,...Array.from({length:config.padding??0},()=>({}))]}}}}};
        // Reverse virtual order and put all root elements behind wrappers:
        // matching by array index or component.el must fail this fixture.
        vnodes.unshift(role);
        if(config.picker){
          const box=el.querySelector('.checkbox-input');
          if(config.preselected?.includes(id))box.classList.add('is-checked');
          box.onclick=()=>{
            window.fixture.clicks.push(id);box.classList.toggle('is-checked');
            if(config.swapOnClick&&id==='role-b'){item.id='role-replaced';item._raw.portrait_id='role-replaced';}
            document.querySelector('#count').textContent=`已选 ${config.forgedCount??document.querySelectorAll('.checkbox-input.is-checked').length} 项`;
          };
        }
      }
      if(config.missingMapping)vnodes.length=0;
      if(config.detached){elements[0].remove();}
      if(config.reorder)document.querySelector('#cards').prepend(elements.at(-1));
      if(config.claimConflict)vnodes.push({type:{__name:'faceCard'},props:{faceItem:{id:'conflicting-owner'}},component:{subTree:{el:elements[0]}}});
      const root={component:{subTree:{children:vnodes}}};
      // Define forbidden fields without evaluating their getters during setup.
      for(const key of ['setupState','ctx','auth','store','render','data'])Object.defineProperty(root,key,{get(){window.forbiddenReads++;throw Error('Forbidden arbitrary state read');}});
      if(config.cycle)vnodes.push(root);
      if(config.overflow)vnodes.push({children:Array.from({length:100001},()=>({}))});
      if(!config.noRoot)document.querySelector('#app')._vnode=root;
      if(config.picker){
        document.querySelector('#count').textContent=`已选 ${document.querySelectorAll('.checkbox-input.is-checked').length} 项`;
        document.querySelector('#entry').onclick=()=>document.querySelector('.Dialog4StudioSetting').style.display='block';
        document.querySelector('#confirm').onclick=()=>{fixture.confirmed++;document.querySelector('.Dialog4StudioSetting').style.display='none';};
        document.querySelector('#cancel').onclick=()=>{fixture.canceled++;document.querySelector('.Dialog4StudioSetting').style.display='none';};
      }
    },config);
    return page.locator('.faceCard');
  };
  // Avoid image URL differences: the known official ID is what matters.
  const target={id:'local-b',displayName:'相同封面',previewUrl:'https://cdn.bluemediacdn.com/same.png',platformAssetId:'same',officialPortraitId:'role-b'};
  let cards=await setup();
  let rows=await cards.evaluateAll(readRenderedPortraitCards);
  assert.deepEqual(rows.map(r=>[r.officialPortraitId,r.identityStatus]),[['role-a','confirmed'],['role-b','confirmed']]);
  let matched=await adapter.findPlatformPortraitCard(cards,target);assert.ok(matched);assert.equal(await matched.evaluate(n=>n===document.querySelectorAll('.faceCard')[1]),true);
  report.cases.push('wrapped/teleported roots; reverse VNode order; exact second duplicate-cover card');save();
  cards=await setup({reorder:true});matched=await adapter.findPlatformPortraitCard(cards,target);assert.ok(matched);assert.equal(await matched.evaluate(n=>n===document.querySelectorAll('.faceCard')[0]),true);
  report.cases.push('DOM reordered without guessing virtual-list positions');save();
  for(const [name,config]of Object.entries({conflict:{conflict:1},duplicateIds:{ids:['role-b','role-b']},missing:{missingMapping:true},noRoot:{noRoot:true},overflow:{overflow:true}})){
    cards=await setup(config);assert.equal(await adapter.findPlatformPortraitCard(cards,target),null);
    report.cases.push(`no selection on ${name}`);save();
  }
  cards=await setup({claimConflict:true});rows=await cards.evaluateAll(readRenderedPortraitCards);assert.equal(rows[0].identityStatus,'conflict');assert.equal(rows[1].officialPortraitId,'role-b');
  report.cases.push('conflicting component owners cannot lend another card their ID');save();
  cards=await setup({detached:true});rows=await cards.evaluateAll(readRenderedPortraitCards);assert.deepEqual(rows.map(r=>r.officialPortraitId),['role-b']);
  report.cases.push('detached stale cards ignored; remaining index preserved');save();
  cards=await setup({cycle:true});rows=await cards.evaluateAll(readRenderedPortraitCards);assert.equal(rows.every(r=>r.identityStatus==='confirmed'),true);
  assert.equal(await page.evaluate(()=>window.forbiddenReads),0);
  report.cases.push('cyclic tree terminates; no arbitrary state/credentials/handlers read');save();
  cards=await setup({ids:[null,'role-b']});rows=await cards.evaluateAll(readRenderedPortraitCards);assert.equal(rows[0].identityStatus,'missing');assert.equal(rows[1].officialPortraitId,'role-b');
  report.cases.push('missing ID does not remove a card and shift the next index');save();
  cards=await setup({ids:Array.from({length:600},(_,i)=>`role-${i}`),padding:180});
  assert.equal((await cards.nth(599).evaluateAll(readRenderedPortraitCards))[0].officialPortraitId,'role-599');
  report.cases.push('single-card recheck in a >100,000-node rendered library scales its bounded budget');save();
  adapter.selectors={generation:{portraitEntry:[],portraitDialog:[],portraitCards:['.faceCard'],portraitCheckbox:['.face-checkbox']}};
  adapter.findVisibleWithRecovery=async()=>page.locator('#entry');
  adapter.waitForVisible=async()=>{await page.locator('.Dialog4StudioSetting').waitFor({state:'visible'});return page.locator('.Dialog4StudioSetting');};
  adapter.setPortraitSourceFilter=async()=>{};adapter.loadPortraitCards=async()=>{};adapter.waitForMaterialCount=async()=>true;
  await setup({picker:true});assert.equal(await adapter.selectPlatformPortraits(page,[target]),null);
  assert.deepEqual(await page.evaluate(()=>fixture),{clicks:['role-b'],confirmed:1,canceled:0});
  report.cases.push('full picker selects requested second identical cover and confirms its official ID');save();
  await setup({picker:true});assert.equal(await adapter.selectPlatformPortraits(page,[target,{...target,officialPortraitId:'role-a'}]),null);
  assert.deepEqual(await page.evaluate(()=>fixture),{clicks:['role-b','role-a'],confirmed:1,canceled:0});
  report.cases.push('full picker respects requested click order despite identical covers');save();
  await setup({picker:true,preselected:['role-b']});assert.equal(await adapter.selectPlatformPortraits(page,[target]),null);
  assert.deepEqual(await page.evaluate(()=>fixture),{clicks:[],confirmed:1,canceled:0});
  report.cases.push('correct preselection is preserved instead of toggled off');save();
  for(const [name,config]of Object.entries({replacedDuringClick:{swapOnClick:true},wrongPreselectionAndMisleadingCount:{preselected:['role-a'],forgedCount:1}})){
    await setup({picker:true,...config});const checkpoint=await adapter.selectPlatformPortraits(page,[target]);
    assert.equal(checkpoint?.reason,'page-changed');assert.match(checkpoint.message,/官方编号/);
    const actual=await page.evaluate(()=>fixture);assert.equal(actual.confirmed,0);assert.equal(actual.canceled,1);
    report.cases.push(`full picker refuses confirmation: ${name}`);save();
  }
  assertFileHashes(root,hashes);report.status='passed';save();console.log(JSON.stringify(report,null,2));
}catch(error){report.status='failed';report.error=String(error);save();console.error(JSON.stringify(report,null,2));process.exitCode=1;}
finally{if(app)await app.close();}
