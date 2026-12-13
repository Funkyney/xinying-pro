import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import ts from "typescript";

// The only main-process delta approved for the Floating Studio refinement.
// These are window decorations, not a generic main.ts exclusion. Both the
// original inventory and the entire projected file still match the old hash.
export const approvedWindowPresentationLines = Object.freeze([
  "    autoHideMenuBar: true,",
  '    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "hidden",',
  '    titleBarOverlay: process.platform === "win32" ? { color: "#00000000", symbolColor: "#718197", height: 36 } : false,',
]);
export const mainSourceName = "src/main/main.ts";
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const optionNames = Object.freeze(["autoHideMenuBar", "titleBarStyle", "titleBarOverlay"]);

/** Refuse partial, duplicate, moved, reformatted or differently valued options.
 * The returned text is byte-identical to the original only when this precise
 * approved insertion is the sole difference. No newline normalization occurs. */
export function projectNativeWindowPresentation(bytes) {
  const text = Buffer.isBuffer(bytes) ? bytes.toString("utf8") : String(bytes);
  const blocks = ["\n", "\r\n"].map(newline => approvedWindowPresentationLines.join(newline) + newline);
  const matches = blocks.flatMap(block => {
    const positions = [];
    for (let index = text.indexOf(block); index !== -1; index = text.indexOf(block, index + block.length)) positions.push({ block, index });
    return positions;
  });
  assert.equal(matches.length, 1, "The exact three-option native-window presentation insertion must occur once");
  const { block, index } = matches[0];
  const source = ts.createSourceFile(mainSourceName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  assert.equal(source.parseDiagnostics.length, 0, "The main source must parse before its presentation projection is audited");
  const windows = [];
  const visit = node => {
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "BrowserWindow") windows.push(node);
    ts.forEachChild(node, visit);
  };
  visit(source);
  assert.equal(windows.length, 1, "The native presentation contract permits only the original sole BrowserWindow");
  const args = windows[0].arguments;
  assert(args?.length === 1 && ts.isObjectLiteralExpression(args[0]), "BrowserWindow options must remain one explicit object literal");
  const properties = args[0].properties;
  const names = properties.map(property => ts.isPropertyAssignment(property) && ts.isIdentifier(property.name) ? property.name.text : null);
  const start = names.indexOf(optionNames[0]);
  assert(start > 0, "The approved native options must be direct BrowserWindow properties");
  for (const [offset, name] of optionNames.entries()) {
    assert.equal(names.filter(value => value === name).length, 1, `Duplicate native presentation option: ${name}`);
    assert.equal(names[start + offset], name, "Native presentation options must remain contiguous and ordered");
  }
  assert.equal(names[start - 1], "minHeight", "The presentation insertion moved from its approved location");
  assert.equal(names[start + optionNames.length], "backgroundColor", "The presentation insertion must precede backgroundColor");
  assert.equal(properties[start].getStart(source), index + 4, "The exact insertion must belong to BrowserWindow, not a comment/string/other object");
  assert(properties[start + 2].end < index + block.length, "The native option initializer extends outside the approved insertion");
  return text.slice(0, index) + text.slice(index + block.length);
}

/** Compare original raw hashes except the one exact, separately reported UI
 * insertion. Any other source change is still a hard failure. */
export function verifyBusinessSourceBytes(name, bytes, expectedSha256) {
  const rawSha256 = sha(bytes);
  if (rawSha256 === expectedSha256) return { rawHashUnchanged: true, presentationOnlyChange: false };
  assert.equal(name, mainSourceName, `Business source changed: ${name}`);
  const projected = projectNativeWindowPresentation(bytes);
  assert.equal(sha(Buffer.from(projected, "utf8")), expectedSha256, `Business source changed beyond the exact native-window presentation insertion: ${name}`);
  return { rawHashUnchanged: false, presentationOnlyChange: true };
}
