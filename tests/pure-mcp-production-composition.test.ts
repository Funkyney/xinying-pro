import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "../src");
const source = (relative: string) => ts.createSourceFile(relative, fs.readFileSync(path.join(root, relative), "utf8"), ts.ScriptTarget.Latest, true);

/** Follow runtime imports, not erased legacy types or the test harness's own
 * browser. This guards the real Electron composition root, not just the
 * absence of an adapter.submit call in one implementation. */
describe("pure MCP production composition", () => {
  it("wires quick-image-edit preflight only after the chat result executor exists", () => {
    const main = source("main/main.ts").text;
    expect(main).toContain("chatGenerations!.configureImageEditPreflight(job => officialMcp.inspectImageEdit(job))");
    expect(main.indexOf("configureGenerationExecution(service")).toBeLessThan(main.indexOf("configureImageEditPreflight("));
    expect(main.indexOf("configureImageEditPreflight(")).toBeLessThan(main.indexOf("registerAiIpc(mainWindow"));
  });
  it("does not load a browser automation engine or a legacy submission adapter from production main", () => {
    const pending = ["main/main.ts"], visited = new Set<string>(), forbidden: string[] = [];
    const follow = (owner: string, specifier: string) => {
      if (specifier === "playwright-core" || /(?:^|\/)(?:playwright-adapter|web-submission-recovery|web-generation-request|page-control-recovery)(?:\.|$)/.test(specifier)) {
        forbidden.push(`${owner} -> ${specifier}`); return;
      }
      if (!specifier.startsWith(".")) return;
      const candidate = path.resolve(root, path.dirname(owner), specifier);
      const resolved = [candidate, `${candidate}.ts`, `${candidate}.mts`, `${candidate}.tsx`, path.join(candidate, "index.ts")].find(file => fs.existsSync(file) && fs.statSync(file).isFile());
      expect(resolved, `Unresolved local production dependency: ${owner} -> ${specifier}`).toBeDefined();
      pending.push(path.relative(root, resolved!).split(path.sep).join("/"));
    };
    while (pending.length) {
      const relative = pending.pop()!; if (visited.has(relative)) continue; visited.add(relative);
      expect(visited.size).toBeLessThan(700);
      const tree = source(relative);
      const visit = (node: ts.Node) => {
        if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
          const clause = node.importClause;
          const erased = clause?.isTypeOnly || clause && !clause.name && clause.namedBindings && ts.isNamedImports(clause.namedBindings)
            && clause.namedBindings.elements.length > 0 && clause.namedBindings.elements.every(entry => entry.isTypeOnly);
          if (!erased) follow(relative, node.moduleSpecifier.text);
        } else if (ts.isExportDeclaration(node) && !node.isTypeOnly && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
          if (!(node.exportClause && ts.isNamedExports(node.exportClause) && node.exportClause.elements.every(entry => entry.isTypeOnly))) follow(relative, node.moduleSpecifier.text);
        } else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || ts.isIdentifier(node.expression) && node.expression.text === "require")
          && node.arguments.length === 1 && ts.isStringLiteral(node.arguments[0])) follow(relative, node.arguments[0].text);
        ts.forEachChild(node, visit);
      };
      visit(tree);
    }
    expect(visited.has("main/job-worker.ts")).toBe(true);
    expect(visited.has("main/ipc-handlers.ts")).toBe(true);
    expect(visited.has("main/platform-view.ts")).toBe(true); // Manual original website remains available.
    expect(visited.has("main/official-mcp/service.ts")).toBe(true);
    expect(forbidden).toEqual([]);
  });
  it("does not accept browser/viewport/recovery callbacks in its production worker constructor", () => {
    const tree = source("main/job-worker.ts");
    const worker = tree.statements.find((node): node is ts.ClassDeclaration => ts.isClassDeclaration(node) && node.name?.text === "JobWorker")!;
    const constructor = worker.members.find(ts.isConstructorDeclaration)!;
    expect(constructor.parameters.map(parameter => parameter.name.getText(tree))).toEqual(["service", "officialMcp", "assertSubmissionAllowed"]);
    expect(constructor.getText(tree)).not.toMatch(/Playwright|AutomationView|BackgroundAutomation|RecoveryAdvisor/);
  });
  it("does not pass a browser adapter into the business IPC registration", () => {
    const tree = source("main/ipc-handlers.ts");
    const register = tree.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === "registerIpcHandlers")!;
    expect(register.parameters.map(parameter => parameter.name.getText(tree))).toEqual([
      "window", "service", "platform", "codexExtension", "worker", "typeSafe", "officialMcp", "activity", "selectTarget", "dshExtension",
    ]);
    expect(register.parameters[8]?.getText(tree)).toContain("action: () => Promise<T>");
    expect(register.parameters[8]?.getText(tree)).not.toMatch(/Playwright|AutomationView/);
    expect(source("main/main.ts").text).toContain("generationTargets!.sharedSelection(action)");
  });
});
