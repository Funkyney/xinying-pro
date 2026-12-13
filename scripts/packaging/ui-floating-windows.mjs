import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { auditBusinessSources, auditDependencyChanges, auditLiquiRegistry } from '../qa/opensource-ui-audit.mjs';
import { createBuildEnvironment, verifyLicenseSources } from './ui-opensource-windows.mjs';
const require=createRequire(import.meta.url), asar=require('@electron/asar');
const root=fileURLToPath(new URL('../../',import.meta.url));
const readable=process.argv.includes('--readable');
const reviewed=readable||process.argv.includes('--reviewed');
const fidelity=reviewed||process.argv.includes('--fidelity');
const final=process.argv.includes('--final');
const refined=fidelity||final||process.argv.includes('--refined');
const configFile=readable?'scripts/packaging/local-ui-floating-readable.cjs':reviewed?'scripts/packaging/local-ui-floating-reviewed.cjs':fidelity?'scripts/packaging/local-ui-floating-fidelity.cjs':final?'scripts/packaging/local-ui-floating-final.cjs':refined?'scripts/packaging/local-ui-floating-refined.cjs':'scripts/packaging/local-ui-floating.cjs';
const config=require(path.join(root,configFile)), base=require('../../package.json');
const bootstrap=require('./ui-liquid-bootstrap.cjs');
const output=path.resolve(root,config.directories.output);
const evidence=path.join(root,fidelity?'artifacts/floating-ui-fidelity-20261213':refined?'artifacts/floating-ui-refinement-20261213':'artifacts/floating-ui-integration-20261213');
const cache=path.join(root,'artifacts/ui-liquid-dsh-preflight-2PJy67');
const npm=path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
const args=['exec','--offline','--','electron-builder','--win','--x64','--dir','--config',configFile,'--publish','never'];
const rel=file=>path.relative(root,file).replaceAll('\\','/');
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const sha=file=>digest(fs.readFileSync(file));
function ordinary(file,directory=false){const s=fs.lstatSync(file);assert(!s.isSymbolicLink()&&(directory?s.isDirectory():s.isFile()),`Unexpected filesystem target: ${file}`);assert.equal(fs.realpathSync(file).toLowerCase(),path.resolve(file).toLowerCase());return s;}
function walk(dir){ordinary(dir,true);return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>{const file=path.join(dir,e.name);assert(!e.isSymbolicLink());return e.isDirectory()?walk(file):[file];});}
function sourceAudit(){return {business:auditBusinessSources(),dependencies:auditDependencyChanges(),liqui:auditLiquiRegistry()};}
function verifyIdentity(){
 assert.equal(process.platform,'win32');assert.equal(process.arch,'x64');
 assert(output.startsWith(path.join(root,'test-results')+path.sep));assert.notEqual(output,path.join(root,'release'));
 assert.equal(config.appId,`${base.build.appId}.ui.floating.${fidelity?`fidelity${reviewed?'.reviewed':''}${readable?'.readable':''}`:refined?'refinement':'validation'}`);assert.equal(config.publish,null);
 assert.equal(config.extraMetadata.main,bootstrap.BOOTSTRAP_ENTRY);assert.equal(config.extraMetadata.xinyingLocalPreview,bootstrap.PREVIEW_BUILD);
 assert.equal(config.beforePack,base.build.beforePack);assert.equal(config.afterPack,base.build.afterPack);
 assert.equal(config.win.signAndEditExecutable,false);assert.equal(config.npmRebuild,false);
 for(const item of base.build.files)assert(config.files.includes(item));
 assert.deepEqual(config.extraResources,base.build.extraResources);assert.deepEqual(config.win.extraResources,base.build.win.extraResources);
 return {appId:config.appId,productName:config.productName,sourceVersion:base.version,output:rel(output),target:'win32-x64',installed:false,published:false};
}
async function verifyCache(){
 ordinary(npm);ordinary(cache,true);
 for(const name of ['empty-user.npmrc','empty-global.npmrc'])assert.equal(fs.readFileSync(path.join(cache,name),'utf8'),'');
 const lockBytes=fs.readFileSync(path.join(root,'vendor/dsh-mobile/package-lock.json'));
 const lock=JSON.parse(lockBytes), report=JSON.parse(fs.readFileSync(path.join(cache,'report.json'),'utf8'));
 assert.equal(report.stage,'success');assert.equal(report.exitCode,0);assert.equal(report.dependencyLockSha256,digest(lockBytes));
 const npmRequire=createRequire(npm), cacache=npmRequire('cacache'), ssri=npmRequire('ssri');
 let checked=0;
 for(const [entry,value] of Object.entries(lock.packages)){
  if(!entry||!value.resolved)continue;
  const url=new URL(value.resolved);assert.equal(url.origin,'https://registry.npmjs.org');assert(!url.username&&!url.password&&!url.search&&!url.hash&&!value.hasInstallScript);
  const bytes=await cacache.get.byDigest(path.join(cache,'npm-cache/_cacache'),value.integrity);assert(ssri.checkData(bytes,value.integrity));checked++;
 }
 assert.equal(report.cachedTarballs,checked);return {checked,dependencyLockSha256:digest(lockBytes)};
}
function rendererEvidence(){
 const dir=path.join(root,'dist'), html=fs.readFileSync(path.join(dir,'index.html'),'utf8');
 const entries=[...html.matchAll(/(?:src|href)=["'](?:\.\/)?(assets\/[^"']+)["']/g)].map(m=>m[1]);
 const css=entries.filter(s=>s.endsWith('.css')).map(s=>fs.readFileSync(path.join(dir,s),'utf8')).join('\n');
 const js=entries.filter(s=>s.endsWith('.js')).map(s=>fs.readFileSync(path.join(dir,s),'utf8')).join('\n');
 assert(css.includes('floating-context-sidebar')&&css.includes('floating-studio-dock')&&css.includes('data-design=floating'),'Fresh real Floating UI CSS is absent');
 assert(/\.dataset\.design\s*=\s*([\x22\x27\x60])floating\1/.test(js),'Fresh renderer entry is not the real Floating UI');
 assert(!js.includes('Floating Studio 设计预览'),'An isolated mockup was packaged instead of the real app');
 return {entries,realRenderer:true,prototypeEntry:false};
}
async function plan(){
 const identity=verifyIdentity();assert(!fs.existsSync(output),'Existing or partial output is preserved; no overwrite/delete attempted');
 const audit=sourceAudit(),cached=await verifyCache(),licenses=verifyLicenseSources(),renderer=rendererEvidence();
 const fixed=[...new Set(['package.json','package-lock.json','scripts/packaging/local-ui-floating.cjs',...(refined?['scripts/packaging/local-ui-floating-refined.cjs',configFile]:[]),...(fidelity?['scripts/packaging/local-ui-floating-fidelity.cjs']:[]),...(reviewed?['scripts/packaging/local-ui-floating-reviewed.cjs']:[]),'scripts/packaging/ui-floating-windows.mjs',bootstrap.BOOTSTRAP_ENTRY,'scripts/packaging/before-pack.cjs','scripts/packaging/after-pack.cjs','vendor/dsh-mobile/package-lock.json'])];
 const files=[...fixed.map(f=>path.join(root,f)),...['dist','dist-electron','config'].flatMap(d=>walk(path.join(root,d)))];
 const inputs=files.map(f=>{ordinary(f);return {path:rel(f),sha256:sha(f)};});
 return {identity,audit,cached,licenses,renderer,inputs};
}
async function build(){
 const p=await plan();ordinary(evidence,true);
 const run=fs.mkdtempSync(path.join(evidence,'windows-build-'));
 const report={...p,command:`npm ${args.join(' ')}`,startedAt:new Date().toISOString(),accountDataCopied:false,executableLaunched:false,exitCode:null};
 const reportPath=path.join(run,'report.json'), save=()=>fs.writeFileSync(reportPath,JSON.stringify(report,null,2)+'\n');save();
 fs.mkdirSync(output);const log=fs.createWriteStream(path.join(run,'builder.log'),{flags:'wx'});
 console.log(`Floating Studio builder evidence: ${rel(run)}`);
 try{
  report.exitCode=await new Promise((resolve,reject)=>{const child=spawn(process.execPath,[npm,...args],{cwd:root,env:createBuildEnvironment(process.env,cache,run),windowsHide:true,stdio:['ignore','pipe','pipe']});for(const stream of [child.stdout,child.stderr])stream.on('data',bytes=>{log.write(bytes);process.stdout.write(bytes);});child.once('error',reject);child.once('close',resolve);});
 }finally{
  await new Promise(resolve=>log.end(resolve));report.finishedAt=new Date().toISOString();report.inputsUnchanged=p.inputs.every(i=>sha(path.join(root,i.path))===i.sha256);save();
 }
 assert.equal(report.exitCode,0,'Build failed; partial output retained');assert(report.inputsUnchanged,'Frozen compiled input changed during build');
 console.log(JSON.stringify({built:true,evidence:rel(run),output:rel(output),installed:false,published:false,executableLaunched:false}));
}
async function verify(){
 const identity=verifyIdentity(), folder=path.join(output,'win-unpacked');ordinary(folder,true);
 const exe=path.join(folder,`${config.productName}.exe`);ordinary(exe);
 const fd=fs.openSync(exe,'r');try{const head=Buffer.alloc(64);fs.readSync(fd,head,0,64,0);assert.equal(head.toString('ascii',0,2),'MZ');const pe=Buffer.alloc(6);fs.readSync(fd,pe,0,6,head.readUInt32LE(60));assert.equal(pe.readUInt32LE(0),0x4550);assert.equal(pe.readUInt16LE(4),0x8664);}finally{fs.closeSync(fd);}
 const archive=path.join(folder,'resources/app.asar');ordinary(archive);
 const entries=new Set(asar.listPackage(archive).map(s=>s.replace(/^[/\\]+/,'').replaceAll('\\','/')));
 const metadata=JSON.parse(asar.extractFile(archive,'package.json').toString('utf8'));
 assert.equal(metadata.version,base.version);assert.equal(metadata.main,bootstrap.BOOTSTRAP_ENTRY);assert.equal(metadata.xinyingLocalPreview,bootstrap.PREVIEW_BUILD);
 assert.equal(digest(asar.extractFile(archive,path.normalize(bootstrap.BOOTSTRAP_ENTRY))),sha(path.join(root,bootstrap.BOOTSTRAP_ENTRY)));
 const compiled=[];
 for(const file of ['dist','dist-electron','config'].flatMap(d=>walk(path.join(root,d)))){const name=rel(file);assert(entries.has(name),`Missing compiled artifact: ${name}`);const hash=sha(file);assert.equal(digest(asar.extractFile(archive,path.normalize(name))),hash,`Packaged artifact differs: ${name}`);compiled.push({path:name,sha256:hash});}
 for(const license of verifyLicenseSources())assert.equal(digest(asar.extractFile(archive,path.normalize(license.packaged))),license.sha256);
 for(const item of [...base.build.extraResources,...base.build.win.extraResources])ordinary(path.join(folder,'resources',item.to),true);
 const media=require(path.join(root,'dist-electron/main/ai/media-binaries.js')), python=require(path.join(root,'dist-electron/main/ai/python-runtime.js'));
 await media.verifyAiMediaBundle(path.join(folder,'resources/media-tools'),'win32-x64');python.verifyAiPythonBundle(path.join(folder,'resources/python-runtime'),'win32-x64');
 const lock=JSON.parse(fs.readFileSync(path.join(root,'vendor/dsh-mobile/package-lock.json'),'utf8'));
 for(const [entry,value] of Object.entries(lock.packages)){if(!entry)continue;assert(entry.startsWith('node_modules/')&&!entry.split('/').includes('..'));assert.equal(JSON.parse(fs.readFileSync(path.join(folder,'resources/dsh-mobile',entry,'package.json'),'utf8')).version,value.version);}
 const report={schema:1,...identity,verifiedAt:new Date().toISOString(),staticChecksPassed:true,realBackendAndRenderer:true,compiledArtifactCount:compiled.length,compiled,executable:rel(exe),accountDataCopied:false,executableLaunched:false,profile:'independent owned profile next to this test executable; existing profiles untouched',sourceAudit:sourceAudit(),runtimeAndVisualAcceptance:false,macBuiltOrTested:false};
 fs.writeFileSync(path.join(output,'floating-windows-manifest.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
 console.log(JSON.stringify({staticChecksPassed:true,compiledArtifactCount:compiled.length,executable:rel(exe),manifest:rel(path.join(output,'floating-windows-manifest.json')),runtimeAndVisualAcceptance:false,installed:false,published:false}));
}
if(process.argv[2]==='--preflight'){const p=await plan();console.log(JSON.stringify({...p.identity,cache:p.cached,licenses:p.licenses,renderer:p.renderer,frozenInputs:p.inputs.length,businessFiles:p.audit.business.files,dependencyAudit:true,liquiRegistryAudit:true,outputAbsent:true,readOnly:true},null,2));}
else if(process.argv[2]==='--build')await build();
else if(process.argv[2]==='--verify')await verify();
else throw Error('Use --preflight, --build or --verify');
