import { isBuiltin } from "node:module";
import { z } from "zod";
import type { AiSkillNodeImportInspection } from "../../shared/ai-contracts";

// Deliberately conservative: no paths, URLs, package-import aliases or traversal.
// Reuse the exact same predicate inside the fixed child; never return rejected literals.
const bareSpecifier = /^(?:@[a-zA-Z0-9][a-zA-Z0-9._-]*\/)?[a-zA-Z0-9][a-zA-Z0-9._-]*(?:\/[a-zA-Z0-9_.-]+)*$/;
const safeSpecifier = (name: string) => name.length <= 256 && (isBuiltin(name)
  || bareSpecifier.test(name) && name.split("/").every(part => part !== "." && part !== ".."));
const count = z.number().int().min(0).max(50_000), state = z.enum(["located", "missing", "unknown"]).nullable();
const schema = z.object({
  status: z.enum(["parsed", "syntax-error", "too-large", "too-complex", "unavailable"]),
  moduleCount: count, relativeImportCount: count, dynamicImportCount: count, unsupportedImportCount: count, truncated: z.boolean(),
  modules: z.array(z.object({
    name: z.string().min(1).max(256).refine(safeSpecifier),
    lines: z.array(z.number().int().min(1).max(262_144)).min(1).max(8),
    context: z.enum(["top-level", "conditional-or-deferred", "mixed"]), commonjs: state, esm: state,
  }).strict()).max(100),
}).strict().refine(value => value.moduleCount >= value.modules.length
  && (value.moduleCount === value.modules.length || value.truncated)
  && (value.status === "parsed" || value.moduleCount + value.relativeImportCount + value.dynamicImportCount + value.unsupportedImportCount === 0)
  && new Set(value.modules.map(item => item.name)).size === value.modules.length
  && value.modules.every(item => (item.commonjs !== null || item.esm !== null)
    && item.lines.every((line, index) => index === 0 || line > item.lines[index - 1])
    && (!isBuiltin(item.name) || [item.commonjs, item.esm].every(route => route === null || route === "located"))));

export const parseSkillNodeImports = (value: unknown): AiSkillNodeImportInspection => schema.parse(value);

// Resolve only from Pro's own module, never through a Skill or a value from stdin.
// Loading the product parser happens in the bounded child, not the Electron UI/main thread.
const parserEntry = (() => { try { return require.resolve("@babel/parser"); } catch { return null; } })();
export const AI_SKILL_NODE_IMPORT_INSPECTION = String.raw`
const safeSpecifier=name=>name.length<=256&&(isBuiltin(name)||${bareSpecifier}.test(name)&&name.split('/').every(part=>part!=='.'&&part!=='..'));
function inspectScriptImports(){
 const result={status:'unavailable',moduleCount:0,relativeImportCount:0,dynamicImportCount:0,unsupportedImportCount:0,truncated:false,modules:[]};
 const identity=s=>[s.dev,s.ino,s.mode,s.size,s.mtimeMs,s.ctimeMs], equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 let descriptor;
 try{
  const before=fs.lstatSync(base);
  if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1||!inside(fs.realpathSync(base)))return result;
  if(before.size>262144){result.status='too-large';return result;}
  descriptor=fs.openSync(base,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
  // Windows path/handle ctime can differ; retain it in the path-to-path comparison.
  if(!equal(identity(fs.fstatSync(descriptor)).slice(0,-1),identity(before).slice(0,-1)))return result;
  const bytes=Buffer.alloc(before.size+1);let length=0,read;
  while(length<bytes.length&&(read=fs.readSync(descriptor,bytes,length,bytes.length-length,null))!==0)length+=read;
  if(!equal(identity(fs.fstatSync(descriptor)).slice(0,-1),identity(before).slice(0,-1))||!equal(identity(fs.lstatSync(base)),identity(before))||length!==before.size)return result;
  fs.closeSync(descriptor);descriptor=undefined;
  let source;try{source=new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,length));}catch{result.status='syntax-error';return result;}
  const trustedParser=${JSON.stringify(parserEntry)};
  if(!trustedParser)return result;
  const parse=createRequire(pathToFileURL(trustedParser))(trustedParser).parse;
  let tree;
  try{tree=parse(source,{sourceType:base.endsWith('.cjs')?'commonjs':base.endsWith('.mjs')?'module':'unambiguous',...(base.endsWith('.js')?{allowReturnOutsideFunction:true}:{}),createImportExpressions:true,attachComment:false,tokens:false,errorRecovery:false});}
  catch(error){result.status=error instanceof RangeError?'too-complex':error instanceof SyntaxError?'syntax-error':'unavailable';return result;}
  const found=new Map();let nodes=0,relative=0,dynamic=0,unsupported=0;
  const add=(literal,node,kind,deferred)=>{
   if(literal?.type!=='StringLiteral'){dynamic++;return;}
   const name=literal.value;
   if(name==='.'||name==='..'||name.startsWith('./')||name.startsWith('../')){relative++;return;}
   if(!safeSpecifier(name)){unsupported++;return;}
   let item=found.get(name);if(!item){item={lines:new Set(),top:false,deferred:false,commonjs:false,esm:false};found.set(name,item);}
   item.lines.add(node.loc.start.line);item[deferred?'deferred':'top']=true;item[kind]=true;
  };
  const deferredTypes=new Set(['IfStatement','SwitchStatement','SwitchCase','ConditionalExpression','LogicalExpression','TryStatement','CatchClause','ForStatement','ForInStatement','ForOfStatement','WhileStatement','DoWhileStatement','WithStatement','ClassDeclaration','ClassExpression','OptionalCallExpression','OptionalMemberExpression']);
  const pending=[[tree.program,false]];
  while(pending.length){
   const [node,inherited]=pending.pop();if(++nodes>50000){result.status='too-complex';return result;}
   const deferred=inherited||deferredTypes.has(node.type)||node.type.includes('Function')||node.type.includes('Method');
   if(node.type==='ImportDeclaration'||node.type==='ExportNamedDeclaration'||node.type==='ExportAllDeclaration'){if(node.source)add(node.source,node,'esm',deferred);}
   else if(node.type==='ImportExpression')add(node.source,node,'esm',deferred);
   else if(node.type==='CallExpression'||node.type==='OptionalCallExpression'){
    const callee=node.callee, member=callee?.type==='MemberExpression'||callee?.type==='OptionalMemberExpression';
    const resolve=member&&(!callee.computed&&callee.property?.name==='resolve'||callee.computed&&callee.property?.type==='StringLiteral'&&callee.property.value==='resolve');
    const requireCall=callee?.type==='Identifier'&&callee.name==='require';
    const requireResolve=resolve&&callee.object?.type==='Identifier'&&callee.object.name==='require';
    const importResolve=resolve&&callee.object?.type==='MetaProperty'&&callee.object.meta?.name==='import'&&callee.object.property?.name==='meta';
    if(requireCall||requireResolve||importResolve){
     if((requireResolve||importResolve)&&node.arguments.length!==1)dynamic++;
     else add(node.arguments[0],node,importResolve?'esm':'commonjs',deferred);
    }
   }
   // Only AST nodes; never traverse/return source text, parser messages, tokens or comments.
   for(const [key,value] of Object.entries(node)){
    if(key==='loc'||key==='extra'||key.endsWith('Comments'))continue;
    if(Array.isArray(value)){for(let index=value.length-1;index>=0;index--){const child=value[index];if(child&&typeof child.type==='string')pending.push([child,deferred]);}}
    else if(value&&typeof value==='object'&&typeof value.type==='string')pending.push([value,deferred]);
   }
  }
  result.status='parsed';result.moduleCount=found.size;result.relativeImportCount=relative;result.dynamicImportCount=dynamic;result.unsupportedImportCount=unsupported;
  for(const [name,item] of [...found].sort(([a],[b])=>a<b?-1:a>b?1:0)){
   if(result.modules.length>=100){result.truncated=true;continue;}
   const lines=[...item.lines].sort((a,b)=>a-b);if(lines.length>8)result.truncated=true;
   result.modules.push({name,lines:lines.slice(0,8),context:item.top&&item.deferred?'mixed':item.top?'top-level':'conditional-or-deferred',commonjs:item.commonjs?lookupEntry(name,'commonjs'):null,esm:item.esm?lookupEntry(name,'esm'):null});
  }
  return result;
 }catch{return result;}
 finally{if(descriptor!==undefined)try{fs.closeSync(descriptor);}catch{}}
}
`;
