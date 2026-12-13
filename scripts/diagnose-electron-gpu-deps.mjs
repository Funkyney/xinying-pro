// Read-only PE and cache inspection. Never loads a DLL or launches Electron.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(import.meta.url);
const yauzl=require('yauzl');
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const dist=path.join(repo,'node_modules/electron/dist');
const systemRoot=process.env.SystemRoot||'C:\\Windows';
const system32=path.join(systemRoot,'System32');
const cacheRoot=path.join(process.env.LOCALAPPDATA||'C:\\Users\\liam\\AppData\\Local','electron','Cache');
const targets=['electron.exe','libEGL.dll','libGLESv2.dll','d3dcompiler_47.dll','dxcompiler.dll','dxil.dll','vk_swiftshader.dll','vulkan-1.dll','ffmpeg.dll'];
const systemTargets=['d3d11.dll','d3d12.dll','dxgi.dll','dcomp.dll','DWrite.dll','vcruntime140.dll','vcruntime140_1.dll','msvcp140.dll','ucrtbase.dll'];
const hash=buffer=>crypto.createHash('sha256').update(buffer).digest('hex');
function apiSetMap(){
 const file=path.join(system32,'apisetschema.dll'),buffer=fs.readFileSync(file),header=buffer.readUInt32LE(0x3c),sections=buffer.readUInt16LE(header+6),table=header+24+buffer.readUInt16LE(header+20);
 let base=null;
 for(let i=0;i<sections;i++){const offset=table+i*40;if(buffer.toString('ascii',offset,offset+8).replace(/\0.*$/,'')==='.apiset'){base=buffer.readUInt32LE(offset+20);break;}}
 if(base===null)throw Error('No API set namespace');
 const version=buffer.readUInt32LE(base),count=buffer.readUInt32LE(base+12),entries=buffer.readUInt32LE(base+16),map=new Map(),hashed=new Map();
 if(version!==6)throw Error(`Unsupported API set schema ${version}`);
 const utf16=(offset,length)=>buffer.toString('utf16le',base+offset,base+offset+length);
 for(let i=0;i<count;i++){
  const offset=base+entries+i*24,name=utf16(buffer.readUInt32LE(offset+4),buffer.readUInt32LE(offset+8)),values=buffer.readUInt32LE(offset+16),valueCount=buffer.readUInt32LE(offset+20),hosts=[];
  for(let j=0;j<valueCount;j++){const value=base+values+j*20;hosts.push(utf16(buffer.readUInt32LE(value+12),buffer.readUInt32LE(value+16)));}
  map.set(name.toLowerCase(),hosts.filter(Boolean));
  hashed.set(name.slice(0,buffer.readUInt32LE(offset+12)/2).toLowerCase(),hosts.filter(Boolean));
 }
 return {version,count,map,hashed};
}
let schema;try{schema=apiSetMap();}catch(error){schema={error:String(error),map:new Map(),hashed:new Map()};}
function ascii(buffer,offset){if(offset===null||offset<0||offset>=buffer.length)return null;let end=offset;while(end<buffer.length&&end<offset+1024&&buffer[end]!==0)end++;return buffer.toString('ascii',offset,end);}
function pe(file){
 const buffer=fs.readFileSync(file),header=buffer.readUInt32LE(0x3c);
 if(buffer.readUInt16LE(0)!==0x5a4d||buffer.toString('ascii',header,header+4)!=='PE\0\0')throw Error('Invalid PE');
 const machine=buffer.readUInt16LE(header+4),count=buffer.readUInt16LE(header+6),optional=header+24,optionalSize=buffer.readUInt16LE(header+20),magic=buffer.readUInt16LE(optional);
 const plus=magic===0x20b,directories=optional+(plus?112:96),imageBase=plus?Number(buffer.readBigUInt64LE(optional+24)):buffer.readUInt32LE(optional+28),headerSize=buffer.readUInt32LE(optional+60);
 const sections=[];
 for(let i=0;i<count;i++){const offset=optional+optionalSize+i*40;sections.push({va:buffer.readUInt32LE(offset+12),virtual:buffer.readUInt32LE(offset+8),rawSize:buffer.readUInt32LE(offset+16),raw:buffer.readUInt32LE(offset+20)});}
 function rva(value){if(!value)return null;if(value<headerSize)return value;const section=sections.find(s=>value>=s.va&&value<s.va+Math.max(s.virtual,s.rawSize));return section?section.raw+value-section.va:null;}
 function directory(index){return {rva:buffer.readUInt32LE(directories+index*8),size:buffer.readUInt32LE(directories+index*8+4)};}
 const imports=[],delayImports=[];
 const normal=directory(1),normalOffset=rva(normal.rva);
 if(normalOffset!==null)for(let i=0;i<4096;i++){
  const offset=normalOffset+i*20;if(offset+20>buffer.length)break;
  if(!buffer.readUInt32LE(offset)&&!buffer.readUInt32LE(offset+12)&&!buffer.readUInt32LE(offset+16))break;
  const name=ascii(buffer,rva(buffer.readUInt32LE(offset+12)));if(name)imports.push(name);
 }
 const delay=directory(13),delayOffset=rva(delay.rva);
 if(delayOffset!==null)for(let i=0;i<4096;i++){
  const offset=delayOffset+i*32;if(offset+32>buffer.length)break;
  const flags=buffer.readUInt32LE(offset),nameAddress=buffer.readUInt32LE(offset+4);if(!flags&&!nameAddress)break;
  const name=ascii(buffer,rva(flags&1?nameAddress:nameAddress-imageBase));if(name)delayImports.push(name);
 }
 return {file,machine:machine===0x8664?'x64':machine===0xaa64?'arm64':machine===0x14c?'ia32':`0x${machine.toString(16)}`,size:buffer.length,sha256:targets.includes(path.basename(file))?hash(buffer):undefined,imports,delayImports};
}
function resolve(name){
 if(/^(api-ms-|ext-ms-)/i.test(name)){
  const contract=name.replace(/\.dll$/i,'').toLowerCase();
  const hosts=schema.map.get(contract)??schema.hashed.get(contract.slice(0,contract.lastIndexOf('-')));
  return {name,kind:'api-set-contract',schemaKnown:Boolean(hosts),hosts:hosts?.map(host=>({name:host,present:fs.existsSync(path.join(system32,host))})),note:'Virtual Windows API-set contract; absence of a same-named disk DLL is not missing dependency evidence.'};
 }
 for(const directory of [dist,system32,systemRoot]){const candidate=path.join(directory,name);if(fs.existsSync(candidate))return {name,kind:directory===dist?'bundled':'system',path:candidate};}
 return {name,kind:'not-found-in-standard-roots'};
}
const queue=[...targets.map(name=>({file:path.join(dist,name),depth:0})),...systemTargets.map(name=>({file:path.join(system32,name),depth:0}))],seen=new Set(),files=[],errors=[];
while(queue.length&&files.length<650){
 const item=queue.shift(),key=item.file.toLowerCase();if(seen.has(key))continue;seen.add(key);
 try{
  const record=pe(item.file);record.depth=item.depth;record.dependencies=record.imports.map(resolve);record.delayedDependencies=record.delayImports.map(resolve);files.push(record);
  // Eager chain failures are most important; delay imports are listed but not recursively loaded.
  if(item.depth<6)for(const dependency of record.dependencies)if(dependency.path&&!seen.has(dependency.path.toLowerCase()))queue.push({file:dependency.path,depth:item.depth+1});
 }catch(error){errors.push({file:item.file,error:String(error)});}
}
const version=fs.readFileSync(path.join(dist,'version'),'utf8').trim();
const zipName=`electron-v${version}-win32-x64.zip`;
const expected=JSON.parse(fs.readFileSync(path.join(repo,'node_modules/electron/checksums.json'),'utf8'))[zipName];
const archives=[];
if(fs.existsSync(cacheRoot))for(const entry of fs.readdirSync(cacheRoot,{withFileTypes:true})){
 const parent=path.join(cacheRoot,entry.name);
 if(entry.isDirectory())for(const file of fs.readdirSync(parent)){if(file===zipName)archives.push(path.join(parent,file));}
 else if(entry.name===zipName)archives.push(parent);
}
async function compareArchive(archive){
 const cacheHash=hash(fs.readFileSync(archive));
 const comparisons=[];
 await new Promise((done,reject)=>yauzl.open(archive,{lazyEntries:true},(error,zip)=>{
  if(error)return reject(error);
  zip.on('error',reject);zip.on('end',done);
  zip.on('entry',entry=>{
   if(!targets.includes(entry.fileName)&&!['version','vk_swiftshader_icd.json','icudtl.dat','resources.pak','snapshot_blob.bin','v8_context_snapshot.bin'].includes(entry.fileName)){zip.readEntry();return;}
   zip.openReadStream(entry,(error,stream)=>{
    if(error)return reject(error);const digest=crypto.createHash('sha256');let bytes=0;
    stream.on('data',chunk=>{digest.update(chunk);bytes+=chunk.length;});stream.on('error',reject);stream.on('end',()=>{
     const installed=path.join(dist,entry.fileName),archiveSha=digest.digest('hex');
     comparisons.push({name:entry.fileName,archiveSize:bytes,installed:fs.existsSync(installed),match:fs.existsSync(installed)?hash(fs.readFileSync(installed))===archiveSha:false});zip.readEntry();
    });
   });
  });zip.readEntry();
 }));
 return {archive,expected,sha256:cacheHash,checksumMatchesPackage:cacheHash===expected,files:comparisons};
}
const cache=[];for(const archive of archives)try{cache.push(await compareArchive(archive));}catch(error){cache.push({archive,error:String(error)});}
const missingEager=files.flatMap(file=>file.dependencies.filter(d=>d.kind==='not-found-in-standard-roots').map(d=>({importer:file.file,depth:file.depth,...d})));
const missingDelayed=files.flatMap(file=>file.delayedDependencies.filter(d=>d.kind==='not-found-in-standard-roots').map(d=>({importer:file.file,depth:file.depth,...d})));
const contracts=[...new Map(files.flatMap(file=>[...file.dependencies,...file.delayedDependencies]).filter(d=>d.kind==='api-set-contract').map(d=>[d.name.toLowerCase(),d])).values()];
const apiSet={version:schema.version,count:schema.count,error:schema.error,referenced:contracts.length,unknown:contracts.filter(d=>!d.schemaKnown).map(d=>d.name),missingHosts:contracts.flatMap(d=>(d.hosts??[]).filter(host=>!host.present).map(host=>({contract:d.name,...host})))};
const report={mode:'read-only static analysis; no DLL loaded or Electron launched',version,dist,system32,cacheRoot,apiSetSchemaPresent:fs.existsSync(path.join(system32,'apisetschema.dll')),apiSet,scanned:files.length,scanLimit:650,unscannedQueue:queue.length,cache,missingEager,missingDelayed,errors,files};
const outputIndex=process.argv.indexOf('--output');
if(outputIndex>=0){const output=path.resolve(repo,process.argv[outputIndex+1]??'');if(!output.startsWith(path.join(repo,'artifacts')+path.sep))throw Error('Generated report must stay within repo artifacts');fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n');}
const summary={...report,files:files.filter(file=>file.depth===0).map(({file,machine,size,sha256,imports,delayImports})=>({name:path.basename(file),machine,size,sha256,imports,delayImports}))};
process.stdout.write(JSON.stringify(process.argv.includes('--full')?report:summary,null,2)+'\n');
