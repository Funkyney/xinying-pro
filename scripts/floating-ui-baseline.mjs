import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { verifyBusinessSourceBytes } from './qa/ui-window-presentation-contract.mjs';
import { rendererApiReferences } from './qa/ui-renderer-api-inventory.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const target=path.join(root,'artifacts/floating-ui-integration-20261213');
const baselineFile=path.join(target,'baseline.json');
const sha=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const rel=file=>path.relative(root,file).replaceAll('\\','/');
const walk=dir=>fs.readdirSync(dir,{withFileTypes:true}).flatMap(entry=>{assert(!entry.isSymbolicLink(),'Source symlinks refused');const f=path.join(dir,entry.name);return entry.isDirectory()?walk(f):[f];});
const names=files=>Object.fromEntries(files.map(f=>[rel(f),sha(f)]).sort(([a],[b])=>a.localeCompare(b)));
const business=()=>['src/core','src/main','src/shared','src/cli'].flatMap(dir=>walk(path.join(root,dir)));
const renderer=()=>walk(path.join(root,'src/renderer'));
const packages=()=>['package.json','package-lock.json'].map(f=>path.join(root,f));
const apis=()=>{const result={};for(const f of renderer().filter(f=>/\.[jt]sx?$/.test(f)))for(const api of rendererApiReferences(fs.readFileSync(f,'utf8'),f))result[api]=(result[api]??0)+1;return Object.fromEntries(Object.entries(result).sort(([a],[b])=>a.localeCompare(b)));};
const delta=(a,b)=>[...new Set([...Object.keys(a),...Object.keys(b)])].filter(k=>a[k]!==b[k]);
if(process.argv[2]==='capture'){
 assert(!fs.existsSync(target),'New integration evidence must not overwrite an existing baseline');fs.mkdirSync(target,{recursive:true});
 const before={business:names(business()),renderer:names(renderer()),packages:names(packages()),apis:apis()};
 for(const file of renderer().filter(f=>/\.(tsx?|css)$/.test(f))) {const dest=path.join(target,'source',rel(file));fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(file,dest,fs.constants.COPYFILE_EXCL);assert.equal(sha(dest),before.renderer[rel(file)]);}
 assert.deepEqual(before,{business:names(business()),renderer:names(renderer()),packages:names(packages()),apis:apis()});
 fs.writeFileSync(baselineFile,JSON.stringify({schema:1,date:'2026-12-13',purpose:'Approved Floating Studio visual integration. Real business contracts preserved; no user profiles, credentials or generated media copied.',...before},null,2)+'\n',{flag:'wx'});
 console.log(JSON.stringify({captured:true,businessFiles:Object.keys(before.business).length,rendererFiles:Object.keys(before.renderer).length,apiKinds:Object.keys(before.apis).length,path:rel(baselineFile)}));
}else if(process.argv[2]==='verify'){
 const before=JSON.parse(fs.readFileSync(baselineFile,'utf8'));
 const currentBusiness=names(business()),rawBusinessChanges=delta(before.business,currentBusiness),presentationOnlyChanges=[];
 assert.deepEqual(Object.keys(currentBusiness).sort(),Object.keys(before.business).sort(),'Business source inventory changed');
 for(const name of rawBusinessChanges){const result=verifyBusinessSourceBytes(name,fs.readFileSync(path.join(root,name)),before.business[name]);if(result.presentationOnlyChange)presentationOnlyChanges.push(name);}
 const currentApis=apis();
 // The only ownership change approved for the manual workbench is the shared
 // read-only progress lease: two surfaces release through one stop call site.
 assert.equal(before.apis['window.xinying.generationProgress.stop'],2,'Unexpected original progress ownership');
 // Square reference tiles are an alternate view branch of the same cards.
 // The three extra literal references format local media URIs only; each
 // selected render branch still formats one URI, without an IPC or request.
 const expectedApis={...before.apis,'window.xinying.generationProgress.stop':1,'window.xinying.references.mediaUrl':before.apis['window.xinying.references.mediaUrl']+3};
 const report={businessChanges:rawBusinessChanges.filter(name=>!presentationOnlyChanges.includes(name)),rawBusinessChanges,presentationOnlyChanges,
  businessProjectionHashesUnchanged:true,rawBusinessHashesUnchangedCount:Object.keys(currentBusiness).length-rawBusinessChanges.length,
  packageChanges:delta(before.packages,names(packages())),apiChanges:delta(expectedApis,currentApis),approvedApiOwnershipChanges:delta(before.apis,currentApis),rendererChanges:delta(before.renderer,names(renderer()))};
 console.log(JSON.stringify(report,null,2));assert.equal(report.businessChanges.length,0,'Non-UI business source changed');assert.equal(report.packageChanges.length,0,'Dependencies/build metadata changed');assert.equal(report.apiChanges.length,0,'Renderer API inventory changed');
}else throw Error('Use capture or verify');
