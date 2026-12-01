import { z } from "zod";
import type { AiSkillPythonImportInspection } from "../../shared/ai-contracts";

const count = z.number().int().min(0).max(50_000);
const schema = z.object({
  status: z.enum(["parsed", "syntax-error", "too-large", "too-complex", "unavailable"]),
  moduleCount: count, relativeImportCount: count, dynamicImportCount: count, truncated: z.boolean(),
  modules: z.array(z.object({
    name: z.string().max(128).regex(/^(?:_|\p{ID_Start})(?:_|\p{ID_Continue})*$/u),
    lines: z.array(z.number().int().min(1).max(262_144)).min(1).max(8),
    context: z.enum(["top-level", "conditional-or-deferred", "mixed"]),
    state: z.enum(["located", "missing", "unknown"]),
    location: z.enum(["runtime", "adjacent", "namespace", "none"]),
  }).strict()).max(100),
}).strict().refine(value => value.moduleCount >= value.modules.length
  && (value.moduleCount === value.modules.length || value.truncated)
  && (value.status === "parsed" || value.moduleCount + value.relativeImportCount + value.dynamicImportCount === 0)
  && new Set(value.modules.map(item => item.name)).size === value.modules.length
  && value.modules.every(item => (item.state === "located") === (item.location !== "none")
    && item.lines.every((line, index) => index === 0 || line > item.lines[index - 1])));

export const parseSkillPythonImports = (value: unknown): AiSkillPythonImportInspection => schema.parse(value);

// Runs only inside the existing fixed -I/-S probe. ast parses bytes, never
// evaluates them. Top-level finders never import a parent package, __init__,
// .pth or site hook. Finding a candidate is not proof that it can be imported.
export const AI_SKILL_PYTHON_IMPORT_INSPECTION = String.raw`
def inspect_script_imports():
 import ast,importlib.machinery as machinery
 result={'status':'unavailable','moduleCount':0,'relativeImportCount':0,'dynamicImportCount':0,'truncated':False,'modules':[]}
 script_file=os.path.join(root,*v['script'].split('/'))
 identity=lambda s:(s.st_dev,s.st_ino,s.st_mode,s.st_size,s.st_mtime_ns,s.st_ctime_ns)
 try:
  before=os.lstat(script_file)
  if not stat.S_ISREG(before.st_mode) or stat.S_ISLNK(before.st_mode) or before.st_nlink!=1: return result
  if before.st_size>262144: result['status']='too-large'; return result
  with open(script_file,'rb') as stream:
   # Windows can expose different ctime semantics via a path and an open handle.
   # Keep ctime in the path-to-path check; compare handle identity/size/mtime.
   if identity(os.fstat(stream.fileno()))[:-1]!=identity(before)[:-1]: return result
   source=stream.read(262145)
   if identity(os.fstat(stream.fileno()))[:-1]!=identity(before)[:-1]: return result
  if identity(os.lstat(script_file))!=identity(before): return result
  if len(source)>262144: result['status']='too-large'; return result
  try: tree=ast.parse(source,filename='<selected-skill-script>',mode='exec')
  except (RecursionError,MemoryError): result['status']='too-complex'; return result
  except (SyntaxError,UnicodeError,ValueError): result['status']='syntax-error'; return result
  found={}; relative=0; dynamic=0; nodes=0; truncated=False
  pending=[(node,True) for node in reversed(tree.body)]
  while pending:
   node,top=pending.pop(); nodes+=1
   if nodes>50000: result['status']='too-complex'; return result
   names=[]
   if isinstance(node,ast.Import): names=[alias.name.split('.',1)[0] for alias in node.names]
   elif isinstance(node,ast.ImportFrom):
    if node.level: relative+=1
    elif node.module: names=[node.module.split('.',1)[0]]
   elif isinstance(node,ast.Call):
    target=node.func
    if isinstance(target,ast.Name) and target.id=='__import__' or isinstance(target,ast.Attribute) and target.attr=='import_module': dynamic+=1
   for name in names:
    item=found.setdefault(name,{'lines':set(),'top':False,'deferred':False})
    item['lines'].add(node.lineno); item['top' if top else 'deferred']=True
   pending.extend((child,False) for child in reversed(list(ast.iter_child_nodes(node))))
  result.update(status='parsed',moduleCount=len(found),relativeImportCount=relative,dynamicImportCount=dynamic)
  search=[selected]+[entry for entry in sys.path if entry and entry!=selected]
  for name,item in sorted(found.items()):
   if len(result['modules'])>=100 or len(name)>128: truncated=True; continue
   lines=sorted(item['lines']); truncated=truncated or len(lines)>8
   row={'name':name,'lines':lines[:8],'context':'mixed' if item['top'] and item['deferred'] else 'top-level' if item['top'] else 'conditional-or-deferred','state':'unknown','location':'none'}
   try:
    spec=machinery.BuiltinImporter.find_spec(name) or machinery.FrozenImporter.find_spec(name)
    if spec is not None: row.update(state='located',location='runtime')
    else:
     spec=machinery.PathFinder.find_spec(name,search)
     if spec is None: row['state']='missing'
     elif spec.origin is None and spec.submodule_search_locations is not None: row.update(state='located',location='namespace')
     elif isinstance(spec.origin,str):
      origin=os.path.realpath(spec.origin)
      try: adjacent=os.path.commonpath([selected,origin])==selected
      except ValueError: adjacent=False
      row.update(state='located',location='adjacent' if adjacent else 'runtime')
   except (OSError,ImportError,ValueError): pass
   result['modules'].append(row)
  result['truncated']=truncated
  return result
 except (OSError,UnicodeError,ValueError,RecursionError,MemoryError): return result
`;
