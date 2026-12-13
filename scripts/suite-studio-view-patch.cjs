// One-time, read-only migration patch generator. Does not write source itself.
// Every live JSX component and callback is copied byte-for-byte, not rebuilt.
const fs = require("node:fs"), ts = require("typescript"), assert = require("node:assert/strict");
const filename = "src/renderer/App.tsx";
const source = fs.readFileSync(filename, "utf8");
const sf = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let target;
function visit(node) {
  if (ts.isJsxElement(node) && node.openingElement.attributes.getText(sf).includes('`studio-page${')) target = node;
  ts.forEachChild(node, visit);
}
visit(sf); assert(target, "Expected the existing StudioPage view");
const nodes = target.children.filter(node => !ts.isJsxText(node));
const texts = nodes.map(node => node.getText(sf));
assert.equal(texts.length, 11);
for (const [index, marker] of [[0,"<ConversationHistory "],[1,"{draft.historySource && <HistoryMaterialEditor "],[2,'<div className="page-heading">'],[3,"<ReferenceBoard "],[4,"<SharedMaterialLibrary "],[5,"<StudioParameters "],[6,'<section className="panel prompt-panel studio-prompt-panel">'],[7,"<ManualGenerationSubmission "]]) assert(texts[index].startsWith(marker), marker);
const action = nodes[6].children.find(node => ts.isJsxElement(node) && node.openingElement.attributes.getText(sf).includes('className="studio-prompt-actions"'));
assert(action);
const actions = action.getText(sf);
const prompt = source.slice(nodes[6].getStart(sf), action.getStart(sf)) + source.slice(action.end, nodes[6].end);
const indent = source.slice(source.lastIndexOf("\n", nodes[0].getStart(sf)) + 1, nodes[0].getStart(sf));
assert(/^\s*$/.test(indent));
const original = (indent + source.slice(nodes[0].getStart(sf), nodes[7].end)).replaceAll("\r\n", "\n");
const replacement = (indent + [texts[2],'<div className="suite-studio-columns">','<div className="suite-studio-creation">',prompt,texts[1],texts[3],texts[4],texts[5],actions,texts[7],'</div>','<aside className="suite-studio-history" aria-label="当前会话生成记录">',texts[0],'</aside>','</div>'].join("\n    ")).replaceAll("\r\n", "\n");
process.stdout.write("*** Begin Patch\n*** Update File: "+require("node:path").resolve(filename).replaceAll("\\", "/")+"\n@@\n"+original.split("\n").map(line=>"-"+line).join("\n")+"\n"+replacement.split("\n").map(line=>"+"+line).join("\n")+"\n*** End Patch\n");
