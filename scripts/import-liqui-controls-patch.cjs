// Read-only mechanical JSX tag migration. The caller applies the returned
// patch with apply_patch; this script never writes or changes event handlers.
const fs = require("node:fs"), path = require("node:path"), ts = require("typescript");
const root = path.resolve(__dirname, "..");
const filename = path.resolve(root, process.argv[2] || "");
if (!filename.startsWith(path.join(root,"src/renderer") + path.sep) || !filename.endsWith(".tsx")) throw Error("Explicit renderer TSX file required");
const source = fs.readFileSync(filename,"utf8");
if (/ProductButton|ProductInput/.test(source)) throw Error("Already migrated or has a name collision");
const ast = ts.createSourceFile(filename,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX), edits=[], used=new Set();
const visit = node => {
  if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxClosingElement(node)) {
    const tag=node.tagName.getText(ast);
    if(tag==="button" || tag==="input") {
      const type=tag==="input" && node.attributes?.properties.find(a=>ts.isJsxAttribute(a)&&a.name.getText(ast)==="type");
      if (!(type?.initializer && ts.isStringLiteral(type.initializer) && ["checkbox","radio","file","hidden","range","color"].includes(type.initializer.text))) {
        const next=tag==="button"?"ProductButton":"ProductInput"; used.add(next); edits.push([node.tagName.getStart(ast),node.tagName.end,next]);
      }
    }
  }
  ts.forEachChild(node,visit);
}; visit(ast);
if(!edits.length) process.exit(0);
let next=source; for(const [start,end,value] of edits.sort((a,b)=>b[0]-a[0])) next=next.slice(0,start)+value+next.slice(end);
const before=source.split(/\r?\n/),after=next.split(/\r?\n/);
let modulePath=path.relative(path.dirname(filename),path.join(root,"src/renderer/liqui/ProductControls")).split(path.sep).join("/");
if(!modulePath.startsWith("."))modulePath="./"+modulePath;
const lines=["*** Begin Patch",`*** Update File: ${filename.split(path.sep).join("/")}`,"@@",`+import { ${[...used].sort().join(", ")} } from ${JSON.stringify(modulePath)};`,` ${before[0]}`];
for(let index=0;index<before.length;index++) if(before[index]!==after[index]) lines.push("@@","-"+before[index],"+"+after[index]);
lines.push("*** End Patch");process.stdout.write(lines.join("\n"));
