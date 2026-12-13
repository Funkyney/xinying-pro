import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import ts from "typescript";
import postcss from "postcss";
import { describe, expect, it } from "vitest";
import { approvedWindowPresentationLines, mainSourceName, projectNativeWindowPresentation, verifyBusinessSourceBytes } from "../scripts/qa/ui-window-presentation-contract.mjs";
import { projectAuthorizedCoverMain } from "../scripts/qa/ui-authorized-business-transition.mjs";

const repository = path.resolve(import.meta.dirname, "..");
const main = fs.readFileSync(path.join(repository, mainSourceName), "utf8");
const evidence = path.join(repository, "artifacts/floating-ui-integration-20261213/baseline.json");
const baseline = fs.existsSync(evidence) ? JSON.parse(fs.readFileSync(evidence, "utf8")) : null;
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const newline = main.includes("\r\n") ? "\r\n" : "\n";
const insertion = approvedWindowPresentationLines.join(newline) + newline;

describe("native window decorations have a fail-closed presentation exception", () => {
  it("requires exactly the approved native options in the sole BrowserWindow, not a full main-file exclusion", () => {
    expect(main.split(insertion)).toHaveLength(2);
    const projected = projectNativeWindowPresentation(main);
    expect(projected).not.toContain("titleBarOverlay:");
    expect(projected).toContain("    backgroundColor: \"#090b10\",");
    expect(main).toContain('autoHideMenuBar: true');
    expect(main).toContain('titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "hidden"');
    expect(main).toContain('symbolColor: "#718197", height: 36');
  });

  it.skipIf(!baseline)("uses the independent exact cover-composition transition without weakening the old three-option native contract", () => {
    expect(hash(projectAuthorizedCoverMain(main))).toBe(baseline.business[mainSourceName]);
    // A real authorized backend addition is not presentation-only. Preserve
    // this strict rejection instead of broadening the original helper.
    expect(() => verifyBusinessSourceBytes(mainSourceName, Buffer.from(main), baseline.business[mainSourceName])).toThrow(/beyond the exact/);
  });

  it("rejects removal of any one of the three approved native options", () => {
    for (const line of approvedWindowPresentationLines) expect(() => projectNativeWindowPresentation(main.replace(line + newline, ""))).toThrow();
  });

  it("rejects absence of the whole insertion when checking the required refinement", () => {
    expect(() => projectNativeWindowPresentation(main.replace(insertion, ""))).toThrow();
  });

  it("rejects duplicated option blocks and duplicate individual properties", () => {
    expect(() => projectNativeWindowPresentation(main.replace(insertion, insertion + insertion))).toThrow();
    expect(() => projectNativeWindowPresentation(main.replace(insertion, `    autoHideMenuBar: true,${newline}` + insertion))).toThrow();
  });

  it.each([
    ['autoHideMenuBar: true', 'autoHideMenuBar: false'],
    ['symbolColor: "#718197"', 'symbolColor: "#ffffff"'],
    ['height: 36', 'height: 48'],
    ['? "hiddenInset" : "hidden"', '? "hidden" : "hiddenInset"'],
  ])("rejects changed native option value %s", (from, to) => {
    expect(() => projectNativeWindowPresentation(main.replace(from, to))).toThrow();
  });

  it("rejects an exact-looking insertion moved outside the BrowserWindow options", () => {
    const moved = `const notTheWindow = {${newline}${insertion}};${newline}` + main.replace(insertion, "");
    expect(() => projectNativeWindowPresentation(moved)).toThrow();
  });

  it("rejects the exact option text inside a comment instead of executable window options", () => {
    const commented = main.replace(insertion, `/*${newline}${insertion}*/${newline}`);
    expect(() => projectNativeWindowPresentation(commented)).toThrow();
  });

  it.skipIf(!baseline)("still rejects unrelated code edits when the approved native options are intact", () => {
    const changed = main.replace("service.recoverInterruptedJobs();", "service.recoverInterruptedJobs(); void 0;");
    expect(changed).not.toBe(main);
    expect(() => verifyBusinessSourceBytes(mainSourceName, Buffer.from(changed), baseline.business[mainSourceName])).toThrow(/beyond the exact/);
  });

  it("never grants a presentation exception to another business file", () => {
    expect(() => verifyBusinessSourceBytes("src/main/ipc-handlers.ts", Buffer.from(main), "0".repeat(64))).toThrow(/Business source changed/);
  });
});

describe("the workbench empty-state adjustment is presentation-only", () => {
  const appText = fs.readFileSync(path.join(repository, "src/renderer/App.tsx"), "utf8");
  const app = ts.createSourceFile("App.tsx", appText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const shellCss = postcss.parse(fs.readFileSync(path.join(repository, "src/renderer/floating-shell.css"), "utf8"));
  const roots: ts.JsxOpeningElement[] = [];
  const collect = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) && node.tagName.getText(app) === "div"
      && node.attributes.properties.some(attribute => ts.isJsxAttribute(attribute) && attribute.name.getText(app) === "data-contextual")) roots.push(node);
    ts.forEachChild(node, collect);
  };
  collect(app);
  const attribute = () => roots[0].attributes.properties.find(item => ts.isJsxAttribute(item) && item.name.getText(app) === "data-contextual") as ts.JsxAttribute;

  it("derives one view-only root attribute from the existing current page and complete portal target", () => {
    expect(roots).toHaveLength(1);
    const initializer = attribute().initializer as ts.JsxExpression;
    const expression = initializer.expression!.getText(app);
    expect(expression).toBe('page === "director" || (page === "studio" && Boolean(selectedProject?.platformProjectId && selectedProject?.platformUrl))');
    expect(expression).not.toMatch(/window|set[A-Z]|submit|select\(/);
    const value = new Function("page", "selectedProject", `return (${expression});`) as (page: string, project: object | null) => boolean;
    expect(value("director", null)).toBe(true);
    expect(value("studio", null)).toBe(false);
    expect(value("studio", { platformProjectId: "official" })).toBe(false);
    expect(value("studio", { platformUrl: "https://example.test/session" })).toBe(false);
    expect(value("studio", { platformProjectId: "official", platformUrl: "https://example.test/session" })).toBe(true);
    for (const page of ["dashboard", "results", "settings", "projects"]) expect(value(page, { platformProjectId: "official", platformUrl: "https://example.test/session" })).toBe(false);
  });

  it("collapses the empty desktop column by CSS instead of unmounting the original portal host", () => {
    expect([...appText.matchAll(/id="suite-director-history"/g)]).toHaveLength(1);
    expect(appText).toContain('<div id="suite-director-history" ref={setSuiteHistoryHost} />');
    const conditions: Array<{ selector: string; property: string; value: string }> = [
      { selector: '.app-shell[data-page="studio"][data-contextual="false"]', property: "grid-template-columns", value: "64px minmax(0,1fr)" },
      { selector: '.app-shell[data-page="studio"][data-contextual="false"]>.main-content', property: "grid-column", value: "2" },
      { selector: '.app-shell[data-page="studio"][data-contextual="false"]>.floating-context-sidebar', property: "display", value: "none" },
    ];
    for (const condition of conditions) {
      const matches: postcss.Rule[] = [];
      shellCss.walkRules(rule => { if (rule.selector.endsWith(condition.selector)) matches.push(rule); });
      expect(matches, condition.selector).toHaveLength(1);
      expect(matches[0].parent?.type).toBe("atrule");
      expect((matches[0].parent as postcss.AtRule).params).toContain("min-width:901px");
      expect(matches[0].nodes.some(node => node.type === "decl" && node.prop === condition.property && node.value === condition.value)).toBe(true);
    }
  });

  it("retains the source carrier and native form controls instead of removing or recreating them for an empty layout", () => {
    expect(appText).toContain('const [conversationCarrier] = useState(() => document.createElement("div"))');
    expect(appText).toContain('const conversationsPortaled = Boolean(conversationHost && desktopConversations && project?.platformProjectId && project?.platformUrl)');
    const sidebar = fs.readFileSync(path.join(repository, "src/renderer/SuiteSidebar.tsx"), "utf8");
    expect(sidebar).toContain('<div className="suite-sidebar-context">{children}</div>');
    expect(sidebar).toContain('hidden={!contextual}');
    expect(sidebar).not.toContain('data-contextual');
  });
});
