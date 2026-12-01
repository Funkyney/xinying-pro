import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import type { AiSkillDependencyInspection, AiSkillDependencyResolution } from "../../shared/ai-contracts";
import { resolveAiPythonRuntime, type AiPythonRuntime } from "./python-runtime";
import { throwIfAiAborted, watchAiAbort } from "./cancellation";
import { compareSkillPackageVersion } from "./skill-version-requirements";
import { AI_SKILL_PYTHON_IMPORT_INSPECTION, parseSkillPythonImports } from "./skill-python-imports";
import { AI_SKILL_NODE_IMPORT_INSPECTION, parseSkillNodeImports } from "./skill-node-imports";

export interface AiSkillDependencyResolutionTarget {
  name: string; root: string; script: string; token: string; runtime: "node" | "python";
  packages: AiSkillDependencyInspection["packages"]; packageCount: number; truncated: boolean; warnings: string[];
}
type LookupState = "located" | "missing" | "unknown";
interface Lookup { name: string; state: LookupState; version: string | null; commonjs?: LookupState; esm?: LookupState }
interface ProbeOutput { version: string; packages: Lookup[]; truncated: boolean; pythonImports?: AiSkillDependencyResolution["pythonImports"]; nodeImports?: AiSkillDependencyResolution["nodeImports"] }

// Only built-ins and Pro's fixed parser are loaded. Skill code, resolution targets,
// hooks and install commands are NEVER executed.
export const AI_SKILL_NODE_RESOLUTION_PROBE = String.raw`
import fs from 'node:fs'; import path from 'node:path'; import {createRequire,isBuiltin} from 'node:module'; import {pathToFileURL,fileURLToPath} from 'node:url';
let text=''; for await (const chunk of process.stdin) { text+=chunk; if(text.length>65536) process.exit(2); }
const input=JSON.parse(text), root=fs.realpathSync(input.root), base=path.join(root,...input.script.split('/'));
const inside=p=>p===root||p.startsWith(root+path.sep);
const regular=p=>{try{const s=fs.lstatSync(p);return s.isFile()&&!s.isSymbolicLink();}catch{return false;}};
let incomplete=false,metadataBytes=0;const metadataCache=new Map();
function packageMetadata(specifier){
  const parts=specifier.split('/'),name=parts.slice(0,specifier.startsWith('@')?2:1).join('/');
  if(metadataCache.has(name))return metadataCache.get(name);
  const remember=value=>{metadataCache.set(name,value);return value;};
  let directory=path.dirname(base), metadata=null;
  for(;;){
    const candidate=path.join(directory,'node_modules',...name.split('/'),'package.json');
    if(regular(candidate)) { metadata=candidate; break; }
    if(directory===root)break; const parent=path.dirname(directory); if(!inside(parent)||parent===directory)break; directory=parent;
  }
  // Do not search external application/global installations to make a missing private dependency look ready.
  if(!metadata)return remember({state:'missing',version:null});
  let version=null;
  try{const size=fs.statSync(metadata).size;if(size>262144||metadataBytes+size>2097152||!inside(fs.realpathSync(metadata))){incomplete=true;throw Error();}metadataBytes+=size;const m=JSON.parse(fs.readFileSync(metadata,'utf8'));
    if(m.name!==name)throw Error();if(typeof m.version==='string'&&m.version.length<=128&&/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(m.version))version=m.version;
  }catch{return remember({state:'unknown',version:null});}
  return remember({state:'located',version});
}
function lookupEntry(name,kind){
  if(isBuiltin(name))return 'located';
  const metadata=packageMetadata(name);if(metadata.state!=='located')return metadata.state;
  try{
    let file=kind==='commonjs'?createRequire(base).resolve(name):import.meta.resolve(name,pathToFileURL(base).href);
    if(file.startsWith('file:'))file=fileURLToPath(file); if(!path.isAbsolute(file)||!regular(file))return 'missing';
    return inside(fs.realpathSync(file))?'located':'unknown';
  }catch(e){return ['MODULE_NOT_FOUND','ERR_MODULE_NOT_FOUND','ERR_PACKAGE_PATH_NOT_EXPORTED'].includes(e.code)?'missing':'unknown';}
}
const packages=input.names.map(name=>{
  if(isBuiltin(name)) return {name,state:'located',version:null,commonjs:'located',esm:'located'};
  const {version}=packageMetadata(name),commonjs=lookupEntry(name,'commonjs'),esm=lookupEntry(name,'esm');
  return {name,state:commonjs==='located'||esm==='located'?'located':commonjs==='unknown'||esm==='unknown'?'unknown':'missing',version,commonjs,esm};
});
${AI_SKILL_NODE_IMPORT_INSPECTION}
const nodeImports=inspectScriptImports();
process.stdout.write(JSON.stringify({version:process.versions.node,packages,truncated:incomplete,nodeImports}));
`;

// Match the approved runner's -I/-S path policy without inserting Skill paths into sys.path or importing its modules.
// Bounded metadata + AST/top-level candidate lookup; never import Skill code.
// Missing distribution metadata is NOT proof that every module import fails.
export const AI_SKILL_PYTHON_RESOLUTION_PROBE = String.raw`
import sys,os,json,re,stat
raw=sys.stdin.buffer.read(65537)
if len(raw)>65536: sys.exit(2)
v=json.loads(raw); root=os.path.realpath(v['root']); selected=os.path.dirname(os.path.join(root,*v['script'].split('/')))
normal=lambda s:re.sub(r'[-_.]+','-',s).lower()
names={normal(n):n for n in v['names']}; found={}; incomplete=False; total=0
def bounded(file):
 global total,incomplete
 try:
  s=os.lstat(file)
  if not stat.S_ISREG(s.st_mode) or stat.S_ISLNK(s.st_mode) or s.st_size>262144 or total+s.st_size>2097152: incomplete=True; return None
  identity=lambda item:(item.st_dev,item.st_ino,item.st_mode,item.st_size,item.st_mtime_ns,item.st_ctime_ns)
  with open(file,'rb') as f:
   # A Windows path stat and handle stat can disagree on ctime semantics.
   if identity(os.fstat(f.fileno()))[:-1]!=identity(s)[:-1]: incomplete=True; return None
   data=f.read(262145)
   if identity(os.fstat(f.fileno()))[:-1]!=identity(s)[:-1]: incomplete=True; return None
  if identity(os.lstat(file))!=identity(s): incomplete=True; return None
  total+=len(data)
  if len(data)>262144: incomplete=True; return None
  return data.decode('utf-8','strict')
 except (OSError,UnicodeError): incomplete=True; return None
seen=set()
for directory in [selected]+sys.path:
 if not directory or directory in seen or not os.path.isdir(directory): continue
 seen.add(directory)
 try:
  entries=[]
  with os.scandir(directory) as scan:
   for index,entry in enumerate(scan):
    if index>=5000: incomplete=True;break
    if entry.name.endswith(('.dist-info','.egg-info')) and entry.is_dir(follow_symlinks=False): entries.append(entry)
  for entry in entries:
   suffix='.dist-info' if entry.name.endswith('.dist-info') else '.egg-info'
   hint=entry.name[:-len(suffix)].rsplit('-',1)[0]
   if normal(hint) not in names: continue
   content=bounded(os.path.join(entry.path,'METADATA' if suffix=='.dist-info' else 'PKG-INFO'))
   if content is None: continue
   headers={}
   for line in content.splitlines():
    if not line:break
    if line.startswith(('Name: ','Version: ')):
     key,value=line.split(': ',1);headers[key]=value
   key=normal(headers.get('Name',''))
   if key not in names: continue
   version=headers.get('Version','')
   if not re.fullmatch(r'\d+(?:\.\d+){0,3}(?:(?:a|b|rc|\.post|\.dev)\d+)?',version):version=None
   if key in found and found[key]!=version:found[key]=None
   else:found[key]=version
 except OSError:incomplete=True
packages=[{'name':n,'state':'located' if normal(n) in found else 'unknown' if incomplete else 'missing','version':found.get(normal(n))} for n in v['names']]
${AI_SKILL_PYTHON_IMPORT_INSPECTION}
print(json.dumps({'version':'.'.join(map(str,sys.version_info[:3])),'packages':packages,'truncated':incomplete,'pythonImports':inspect_script_imports()},ensure_ascii=True))
`;

const stamp = (file: string) => { const stat = fs.lstatSync(file); if (!stat.isFile() || stat.isSymbolicLink()) throw Error("运行时不是普通文件"); return JSON.stringify([stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs]); };
const states: LookupState[] = ["located", "missing", "unknown"];
function output(text: string, names: string[], runtime: "node" | "python"): ProbeOutput {
  const value = JSON.parse(text) as ProbeOutput;
  if (!value || Object.keys(value).some(key => !["version", "packages", "truncated", runtime === "node" ? "nodeImports" : "pythonImports"].includes(key))
    || !/^\d+\.\d+\.\d+$/.test(value.version) || typeof value.truncated !== "boolean" || !Array.isArray(value.packages) || value.packages.length !== names.length) throw Error("无效定位回执");
  for (let index = 0; index < names.length; index++) {
    const item = value.packages[index];
    if (!item || item.name !== names[index] || !states.includes(item.state) || !(item.version === null || typeof item.version === "string" && item.version.length <= 128 && /^(?:\d+(?:\.\d+){0,3}(?:(?:a|b|rc|\.post|\.dev)\d+)?|\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)$/.test(item.version))
      || Object.keys(item).some(key => !(runtime === "node" ? ["name", "state", "version", "commonjs", "esm"] : ["name", "state", "version"]).includes(key))
      || runtime === "node" && (!states.includes(item.commonjs!) || !states.includes(item.esm!))) throw Error("无效包定位回执");
  }
  if (runtime === "python") value.pythonImports = parseSkillPythonImports(value.pythonImports);
  else value.nodeImports = parseSkillNodeImports(value.nodeImports);
  return value;
}

/** A fixed helper with Pro's own parser, literal argv and no credentials. Cancellation waits for actual close. */
async function run(executable: string, runtime: "node" | "python", target: AiSkillDependencyResolutionTarget, names: string[], signal?: AbortSignal, timeoutMs = 10_000): Promise<ProbeOutput> {
  throwIfAiAborted(signal);
  const env: NodeJS.ProcessEnv = { PATH: "" };
  for (const key of ["SystemRoot", "WINDIR", "LANG", "LC_ALL"]) if (process.env[key]) env[key] = process.env[key];
  if (runtime === "node") env.ELECTRON_RUN_AS_NODE = "1";
  const args = runtime === "node" ? ["--input-type=module", "--experimental-import-meta-resolve", "-e", AI_SKILL_NODE_RESOLUTION_PROBE]
    : ["-I", "-S", "-B", "-X", "utf8", "-c", AI_SKILL_PYTHON_RESOLUTION_PROBE];
  return new Promise((resolve, reject) => {
    let child: ReturnType<typeof spawn>;
    try { child = spawn(executable, args, { cwd: target.root, env, windowsHide: true, shell: false, stdio: ["pipe", "pipe", "pipe"] }); }
    catch { reject(Error("依赖定位解释器未启动；未执行技能或安装依赖")); return; }
    let text = "", bytes = 0, failed = false;
    const stop = () => { failed = true; child.kill(); };
    const timer = setTimeout(stop, timeoutMs), unwatch = watchAiAbort(signal, stop);
    child.once("error", () => { failed = true; }); child.stdin!.once("error", () => { failed = true; });
    child.stdout!.on("data", (chunk: Buffer) => { bytes += chunk.length; if (bytes > 128 * 1024) stop(); else text += chunk.toString("utf8"); });
    child.stderr!.on("data", (chunk: Buffer) => { bytes += chunk.length; if (bytes > 128 * 1024) stop(); });
    child.once("close", code => {
      clearTimeout(timer); unwatch();
      try { throwIfAiAborted(signal); if (failed || code !== 0) throw Error("依赖定位未完整完成（超时、输出超限或解释器错误）；未执行技能或自动重试"); resolve(output(text, names, runtime)); }
      catch { reject(Error(signal?.aborted ? "依赖定位已停止，未采纳结果" : "依赖定位未完整完成；未执行技能或自动重试")); }
    });
    child.stdin!.end(JSON.stringify({ root: target.root, script: target.script, names }));
  });
}

export async function resolveSkillDependencies(target: AiSkillDependencyResolutionTarget, options: { signal?: AbortSignal; python?: () => AiPythonRuntime; nodeExecutable?: string; timeoutMs?: number } = {}): Promise<AiSkillDependencyResolution> {
  throwIfAiAborted(options.signal);
  const report: AiSkillDependencyResolution = { name: target.name, script: target.script, token: target.token, checkedAt: new Date().toISOString(), runtime: target.runtime,
    runtimeVersion: null, runtimeSource: "unavailable", status: "unavailable", packageCount: target.packageCount, truncated: target.truncated, warnings: [...target.warnings], packages: [] };
  const unresolved = () => target.packages.map(item => ({ document: item.document, name: item.name, group: item.group, requirement: item.requirement ?? null, conditional: Boolean(item.conditional),
    versionState: "unknown" as const, state: "unknown" as const, version: null, evidence: "none" as const }));
  let executable: string, identity: string, expectedVersion: string | null = null;
  const python = options.python ?? resolveAiPythonRuntime;
  try {
    if (target.runtime === "python") { const runtime = python(); executable = fs.realpathSync(runtime.executable); expectedVersion = runtime.version; report.runtimeSource = runtime.source === "development-path" ? "development" : runtime.source; }
    else { executable = fs.realpathSync(options.nodeExecutable ?? process.execPath); report.runtimeSource = process.versions.electron ? "bundled" : "development"; }
    identity = stamp(executable);
  } catch { report.packages = unresolved(); report.warnings.push("此解释器不可用；未下载、准备或改用其他环境。请先修复 Pro 运行组件。"); return report; }
  try {
    const names = [...new Set(target.packages.map(item => item.name))];
    if (names.length > 100 || names.some(name => !/^(?:@[a-zA-Z0-9][a-zA-Z0-9._-]*\/)?[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(name) || name.length > 214)) throw Error("定位条目无效或超限");
    const result = await run(executable, target.runtime, target, names, options.signal, options.timeoutMs);
    if (stamp(executable) !== identity || expectedVersion && result.version !== expectedVersion || target.runtime === "python" && fs.realpathSync(python().executable) !== executable) throw Error("解释器已变化或版本回执不符");
    report.runtimeVersion = result.version; report.status = "completed"; report.truncated ||= result.truncated;
    if (result.pythonImports) { report.pythonImports = result.pythonImports; report.truncated ||= result.pythonImports.truncated || result.pythonImports.status !== "parsed"; }
    if (result.nodeImports) { report.nodeImports = result.nodeImports; report.truncated ||= result.nodeImports.truncated || result.nodeImports.status !== "parsed"; }
    report.packages = target.packages.map(item => { const located = result.packages.find(entry => entry.name === item.name)!;
      return { document: item.document, name: item.name, group: item.group, state: located.state, version: located.version, requirement: item.requirement ?? null, conditional: Boolean(item.conditional),
        versionState: located.state === "located" ? compareSkillPackageVersion(item.ecosystem, located.version, item.requirement, item.conditional) : "unknown",
        evidence: located.state === "located" ? target.runtime === "node" ? "node-resolution" : "python-distribution" : "none", ...(target.runtime === "node" ? { commonjs: located.commonjs, esm: located.esm } : {}) };
    });
  } catch { throwIfAiAborted(options.signal); report.status = "failed"; report.packages = unresolved(); report.warnings.push("解释器定位未完整完成或环境已变化，未采纳部分结果；不自动重试。"); }
  report.checkedAt = new Date().toISOString(); return report;
}
