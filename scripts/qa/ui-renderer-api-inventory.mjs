import ts from "typescript";

/** Retain the historical literal-reference inventory, also resolving explicitly
 * typed XinyingApi channel parameters. UI-only shared owners need not spell a
 * global IPC path at every call site to remain visible to the regression gate. */
export function rendererApiReferences(text, fileName = "renderer.tsx") {
  const references = [...text.matchAll(/window\.xinying(?:\.[a-zA-Z_$][\w$]*)+/g)].map(match => match[0]);
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const aliases = new Map();
  for (const item of source.statements) {
    if (!ts.isTypeAliasDeclaration(item) || !ts.isIndexedAccessTypeNode(item.type)) continue;
    const { objectType, indexType } = item.type;
    if (ts.isTypeReferenceNode(objectType) && objectType.typeName.getText(source) === "XinyingApi"
      && ts.isLiteralTypeNode(indexType) && ts.isStringLiteral(indexType.literal)) aliases.set(item.name.text, indexType.literal.text);
  }
  const visit = (node, channels = new Map()) => {
    if (ts.isFunctionLike(node) && node.parameters) {
      channels = new Map(channels);
      for (const parameter of node.parameters) {
        if (!ts.isIdentifier(parameter.name)) continue;
        channels.delete(parameter.name.text);
        if (parameter.type && ts.isTypeReferenceNode(parameter.type)) {
          const channel = aliases.get(parameter.type.typeName.getText(source));
          if (channel) channels.set(parameter.name.text, channel);
        }
      }
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
      && ts.isIdentifier(node.expression.expression)) {
      const owner = channels.get(node.expression.expression.text);
      if (owner) references.push(`window.xinying.${owner}.${node.expression.name.text}`);
    }
    ts.forEachChild(node, child => visit(child, channels));
  };
  visit(source);
  return references;
}
