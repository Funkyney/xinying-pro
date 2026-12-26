import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { JSDOM } from "jsdom";
import postcss, { type Container } from "postcss";
import { describe, expect, it, vi } from "vitest";

const repository = path.resolve(import.meta.dirname, "..");
const renderer = path.join(repository, "src/renderer");
const read = (file: string) => fs.readFileSync(path.join(renderer, file), "utf8");
const app = ts.createSourceFile("App.tsx", read("App.tsx"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const workbench = read("suite-workbench.css");
const files = [...read("main.tsx").matchAll(/import "\.\/([^"\n]+\.css)"/g)].map(match => match[1]);
const studio = app.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "StudioPage")!;
const results = app.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "ResultsPage")!;
type Opening = ts.JsxOpeningElement | ts.JsxSelfClosingElement;
function elements(owner: ts.Node, name?: string) {
  const matches: Opening[] = [];
  const visit = (node: ts.Node) => {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && (!name || node.tagName.getText(app) === name)) matches.push(node);
    ts.forEachChild(node, visit);
  };
  visit(owner); return matches;
}
function attribute(node: Opening, name: string) {
  return node.attributes.properties.find(item => ts.isJsxAttribute(item) && item.name.getText(app) === name) as ts.JsxAttribute | undefined;
}
function expression(node: Opening, name: string) {
  const value = attribute(node, name)?.initializer;
  return value && ts.isJsxExpression(value) && value.expression ? value.expression : undefined;
}
function classNames(node: Opening) {
  const value = attribute(node, "className")?.initializer;
  return value && ts.isStringLiteral(value) ? value.text.split(/\s+/) : [];
}
const byClass = (owner: ts.Node, name: string) => elements(owner).filter(node => classNames(node).includes(name));
function ancestors(node: ts.Node) {
  const matches: ts.Node[] = [];
  for (let current = node.parent; current; current = current.parent) matches.push(current);
  return matches;
}
function insideClass(node: ts.Node, name: string) {
  return ancestors(node).some(parent => ts.isJsxElement(parent) && classNames(parent.openingElement).includes(name));
}
function directElements(node: Opening) {
  if (!ts.isJsxOpeningElement(node)) throw Error("A real wrapper must have children");
  return node.parent.children.filter(ts.isJsxElement).map(child => child.openingElement);
}

describe("single real StudioPage moved into suite columns", () => {
  it.each(["ProjectConversations", "ConversationHistory", "HistoryMaterialEditor", "ReferenceBoard", "SharedMaterialLibrary", "StudioParameters", "ManualGenerationSubmission", "StudioSubmissionStatus"])("mounts the existing %s exactly once, never a visual duplicate", name => {
    expect(studio).toBeDefined(); expect(elements(studio, name)).toHaveLength(1);
  });

  it("places one real horizontal history strip before one manual editing Dock without duplicating editors", () => {
    const columns = byClass(studio, "suite-studio-columns");
    expect(columns).toHaveLength(1);
    const children = directElements(columns[0]);
    expect(children.map(node => classNames(node))).toEqual([["suite-studio-history"], ["suite-studio-creation"]]);
    expect(children.map(node => node.tagName.getText(app))).toEqual(["aside", "div"]);
    expect(attribute(children[0], "aria-label")?.initializer?.getText(app)).toBe('"当前会话生成记录"');
    for (const name of ["HistoryMaterialEditor", "ReferenceBoard", "SharedMaterialLibrary", "StudioParameters", "ManualGenerationSubmission", "StudioSubmissionStatus"]) {
      expect(insideClass(elements(studio, name)[0], "suite-studio-creation"), name).toBe(true);
      expect(insideClass(elements(studio, name)[0], "suite-studio-history"), name).toBe(false);
      expect(ancestors(elements(studio, name)[0]).some(parent => ts.isJsxElement(parent) && parent.openingElement.tagName.getText(app) === "FloatingStudioDock"), name).toBe(true);
    }
    const liveHistory = elements(studio, "ConversationHistory")[0];
    const definition = ancestors(liveHistory).find(ts.isVariableDeclaration)!;
    expect(definition.name.getText(app)).toBe("generationHistory");
    expect(definition.initializer).toBe(liveHistory);
    // The original history JSX is declared once and referenced in the strip,
    // rather than being rendered a second time as a synthetic preview.
    const stage = children[0].parent as ts.JsxElement;
    expect(stage.children.filter(ts.isJsxExpression).map(node => node.expression?.getText(app))).toEqual(["generationHistory"]);
    expect(insideClass(elements(studio, "ConversationHistory")[0], "suite-studio-creation")).toBe(false);
    const dock = elements(studio, "FloatingStudioDock");
    expect(dock).toHaveLength(1); expect(insideClass(dock[0], "suite-studio-creation")).toBe(true);
    const panels = elements(dock[0].parent, "FloatingStudioDockPanel");
    expect(panels.map(node => attribute(node, "value")?.initializer?.getText(app))).toEqual(['"materials"', '"prompt"', '"parameters"']);
    expect(expression(dock[0], "layout")?.getText(app)).toBe('floating ? "manual" : "tabs"');
    expect(insideClass(elements(studio, "ProjectConversations")[0], "suite-studio-columns")).toBe(false);
  });

  it("retains the original shared fieldset gates and blocks edits while model reference roles are being adapted", () => {
    const fieldsets = byClass(studio, "studio-conversation-content");
    expect(fieldsets).toHaveLength(1); expect(fieldsets[0].tagName.getText(app)).toBe("fieldset");
    expect(expression(fieldsets[0], "disabled")?.getText(app)).toBe("conversationChanging || historyUploading || modelSwitching");
    const fieldsetNode = fieldsets[0].parent;
    for (const name of ["suite-studio-creation", "suite-studio-history"]) expect(ancestors(byClass(studio, name)[0])).toContain(fieldsetNode);
  });

  it("keeps one live prompt, one model-parameter component and one save/submit action pair", () => {
    const prompt = byClass(studio, "studio-prompt-input");
    expect(prompt).toHaveLength(1); expect(prompt[0].tagName.getText(app)).toBe("textarea");
    expect(expression(prompt[0], "value")?.getText(app)).toBe('draft.prompt ?? ""');
    expect(expression(prompt[0], "onChange")?.getText(app)).toBe('(event) => updateDraft("prompt", event.target.value)');
    expect(attribute(prompt[0], "defaultValue")).toBeUndefined();
    expect(insideClass(prompt[0], "suite-studio-creation")).toBe(true);
    const actions = byClass(studio, "studio-prompt-actions");
    expect(actions).toHaveLength(1); expect(insideClass(actions[0], "suite-studio-creation")).toBe(true);
    const buttons = elements(actions[0].parent, "ProductButton");
    expect(buttons).toHaveLength(2);
    const submit = buttons.find(button => classNames(button).includes("primary"))!;
    expect(expression(submit, "disabled")?.getText(app)).toBe("manualPending");
    expect(expression(submit, "onClick")?.getText(app)).toContain("if (manualSubmitting.current) return");
    expect(expression(submit, "onClick")?.getText(app)).toContain("window.xinying.jobs.preview(project.id)");
    const parameters = elements(studio, "StudioParameters")[0];
    expect(expression(parameters, "value")?.getText(app)).toBe("draft");
    expect(expression(parameters, "onModelChange")?.getText(app)).toBe("chooseModel");
    expect(expression(parameters, "onChange")?.getText(app)).toBe("next => setDraft(current => ({ ...current, ...next }))");
    // Parameters remain inside the sole real StudioParameters instance, not a
    // second suite-only set of native menus/toggles in StudioPage.
    expect(elements(byClass(studio, "suite-studio-creation")[0].parent, "select")).toHaveLength(0);
    expect(elements(byClass(studio, "suite-studio-creation")[0].parent, "input")).toHaveLength(0);
  });

  it("puts reference materials above the prompt, parameters next and the existing auto-submit component last", () => {
    const creation = byClass(studio, "suite-studio-creation")[0];
    const owner = creation.parent;
    const positions = [elements(owner, "HistoryMaterialEditor")[0], elements(owner, "ReferenceBoard")[0], elements(owner, "SharedMaterialLibrary")[0], byClass(owner, "studio-prompt-panel")[0], elements(owner, "StudioParameters")[0], byClass(owner, "studio-prompt-actions")[0], elements(owner, "ManualGenerationSubmission")[0]].map(node => node.getStart(app));
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    const submission = elements(owner, "ManualGenerationSubmission")[0];
    expect(attribute(submission, "autoSubmit")).toBeDefined();
    expect(expression(submission, "projectId")?.getText(app)).toBe("project.id");
    expect(expression(submission, "beforeSubmit")?.getText(app)).toBe("saveDraft");
    expect(expression(submission, "blockingIssues")?.getText(app)).toBe("imageIssues");
  });

  it("keeps history bound to the real current project/session and retains the conditional material editor", () => {
    const history = elements(studio, "ConversationHistory")[0];
    expect(expression(history, "projectId")?.getText(app)).toBe("project.id");
    expect(expression(history, "catalogProjectId")?.getText(app)).toBe("project.platformProjectId");
    expect(expression(history, "sessionId")?.getText(app)).toBe("platformSessionId(draft.platformUrl ?? project.platformUrl)");
    expect(expression(history, "disabled")?.getText(app)).toBe("conversationChanging");
    expect(expression(history, "presentation")?.getText(app)).toBe('floating ? "strip" : undefined');
    expect(expression(history, "onOpenLibrary")?.getText(app)).toBe('() => onNavigate("results")');
    expect(expression(history, "onEdit")?.getText(app)).toContain("window.xinying.websiteHistory.copy");
    expect(ancestors(elements(studio, "HistoryMaterialEditor")[0]).some(node => ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && node.left.getText(app) === "draft.historySource")).toBe(true);
    expect(expression(elements(studio, "ReferenceBoard")[0], "assets")?.getText(app)).toBe("references");
  });

  it("runs the actual parameter patch merger without discarding the prompt, materials or unrelated settings", () => {
    const parameters = elements(studio, "StudioParameters")[0];
    const handler = expression(parameters, "onChange")!;
    const initial = { prompt: "必须保留的长提示词", duration: 8, aspectRatio: "1:1", networkEnabled: true,
      portraitIds: ["portrait-a"], materialOrder: ["image-a", "audio-b"], historySource: { eventId: "event-a" }, platformUrl: "existing-mcp" };
    let draft = initial;
    const onChange = new Function("setDraft", `return (${handler.getText(app)});`)((update: (current: typeof initial) => typeof initial) => { draft = update(draft); });
    onChange({ duration: 12 });
    expect(draft).toEqual({ ...initial, duration: 12 });
    expect(draft.materialOrder).toBe(initial.materialOrder); expect(draft.historySource).toBe(initial.historySource);
    expect(initial.duration).toBe(8);
  });
});

function flatten(source: string, theme: "light" | "dark", width: number) {
  const output: string[] = [];
  const visit = (container: Container) => container.each(node => {
    if (node.type === "rule") output.push(node.toString());
    else if (node.type === "atrule" && node.name === "scope" && node.params.includes('data-theme="light"') && theme === "light") visit(node);
    else if (node.type === "atrule" && node.name === "media" && node.params.split(",").some(query => {
      if (/prefers-|hover:|pointer:|print/.test(query)) return false;
      for (const [dimension, size] of [["width", width], ["height", 920]] as const) {
        const min = new RegExp(`min-${dimension}\\s*:\\s*(\\d+)px`).exec(query), max = new RegExp(`max-${dimension}\\s*:\\s*(\\d+)px`).exec(query);
        if (min && size < Number(min[1]) || max && size > Number(max[1])) return false;
      }
      return true;
    })) visit(node);
  });
  visit(postcss.parse(source)); return output.join("\n");
}
const projected = new Map<string, string>();
function fixture(theme: "light" | "dark", width: number, historyEditing = false, suite = true) {
  const key = `${theme}:${width}:${suite}`;
  if (!projected.has(key)) projected.set(key, files.filter(file => suite || file !== "suite-workbench.css").map(file => flatten(read(file), theme, width)).join("\n"));
  // Structural CSS fixture, tied to the real JSX wrapper/component tests above.
  // No network, bridge, generation or GUI is involved; native geometry/paint is
  // intentionally left to the separate Electron visual acceptance check.
  const markup = `<div class="studio-with-conversations"><fieldset class="studio-conversation-content"><div class="studio-page${historyEditing ? " history-editing" : ""}"><div class="page-heading"></div><div class="suite-studio-columns"><div class="suite-studio-creation"><section class="panel studio-prompt-panel"><textarea class="studio-prompt-input"></textarea></section><section class="history-material-tray history-material-editor"></section><section class="panel reference-board"></section><section class="studio-parameters"></section><div class="studio-prompt-actions"><button class="button ghost">保存</button><button class="button primary">提交</button></div></div><aside class="suite-studio-history"><section class="conversation-history"><div class="conversation-history-entries"><article class="conversation-history-entry"></article></div></section></aside></div></div></fieldset></div>`;
  const dom = new JSDOM(`<html data-ui="liquid" data-shell="suite" data-theme="${theme}"><head><style>${projected.get(key)}</style></head><body>${markup}</body></html>`);
  return { dom, element: (selector: string) => dom.window.document.querySelector(selector)!, style: (selector: string) => dom.window.getComputedStyle(dom.window.document.querySelector(selector)!) };
}

describe("suite workbench structural styles over actual imported legacy CSS", () => {
  it.each(["light", "dark"] as const)("uses the real two-column layout and vertical history stack in %s", theme => {
    const f = fixture(theme, 1440);
    expect(f.style(".studio-page").display).toBe("block");
    expect(f.style(".suite-studio-columns").display).toBe("grid");
    expect(f.style(".suite-studio-columns").gridTemplateColumns).toBe("minmax(0,1.08fr) minmax(300px,.92fr)");
    expect(f.style(".suite-studio-columns").gap).toBe("27px");
    expect(f.style(".suite-studio-creation").display).toBe("flex");
    expect(f.style(".suite-studio-creation").flexDirection).toBe("column");
    expect(f.style(".conversation-history-entries").flexDirection).toBe("column");
    expect(f.style(".conversation-history-entries").overflow).toBe("visible");
    expect(f.style(".studio-prompt-input").minHeight).toBe("150px");
    f.dom.window.close();
  });

  it.each([900, 800, 430])("keeps creation and history in one non-hidden vertical flow at %ipx", width => {
    const f = fixture("light", width);
    expect(f.style(".suite-studio-columns").display).toBe("flex");
    expect(f.style(".suite-studio-columns").flexDirection).toBe("column");
    expect(f.style(".suite-studio-creation").width).toBe("100%");
    expect(f.style(".suite-studio-history").width).toBe("100%");
    expect(f.style(".suite-studio-history").display).not.toBe("none");
    expect(f.style(".reference-board").display).not.toBe("none");
    f.dom.window.close();
  });

  it.each([901, 1280])("keeps the two-column desktop breakpoint at %ipx", width => {
    const f = fixture("light", width);
    expect(f.style(".suite-studio-columns").display).toBe("grid");
    expect(f.style(".suite-studio-columns").gridTemplateColumns).toContain("minmax(300px,.92fr)");
    f.dom.window.close();
  });

  it.each([1440, 900, 430])("hides only the obsolete ReferenceBoard during history editing through the new wrapper at %ipx", width => {
    const before = fixture("light", width, true, false);
    // The old direct-child selector no longer reaches the nested board; keep
    // that failing baseline so removing the wrapper-aware rule is detectable.
    expect(before.element(".reference-board").matches(".studio-page.history-editing > .reference-board")).toBe(false);
    expect(before.style(".reference-board").display).not.toBe("none");
    before.dom.window.close();
    const edited = fixture("light", width, true);
    expect(edited.style(".reference-board").display).toBe("none");
    for (const selector of [".history-material-editor", ".studio-prompt-panel", ".studio-parameters", ".studio-prompt-actions", ".suite-studio-history"]) expect(edited.style(selector).display, selector).not.toBe("none");
    edited.dom.window.close();
    const normal = fixture("light", width);
    expect(normal.style(".reference-board").display).not.toBe("none"); normal.dom.window.close();
  });

  it("loads after the actual legacy studio layer and introduces no broad new hiding rule", () => {
    expect(files.indexOf("suite-workbench.css")).toBeGreaterThan(files.indexOf("studio-layout.css"));
    expect(files.indexOf("suite-workbench.css")).toBeGreaterThan(files.indexOf("liquid-studio.css"));
    expect(files.indexOf("suite-workbench.css")).toBeLessThan(files.indexOf("mobile-iphone.css"));
    const hidden: string[] = [];
    postcss.parse(workbench).walkRules(rule => rule.walkDecls("display", declaration => { if (declaration.value === "none") hidden.push(rule.selector); }));
    expect(hidden).toEqual([':root[data-ui="liquid"][data-shell="suite"] .studio-page.history-editing .suite-studio-creation>.reference-board']);
  });
});

describe("result density is adjustable after the suite-only initial default", () => {
  it("runs the actual input handler and grid template at multiple selected widths", () => {
    const range = elements(results, "input").find(node => attribute(node, "aria-label")?.initializer?.getText(app) === '"结果卡片大小"')!;
    const handler = expression(range, "onChange")!;
    expect(expression(range, "value")?.getText(app)).toBe("cardWidth");
    const setWidth = vi.fn();
    const onChange = new Function("setCardWidth", `return (${handler.getText(app)});`)(setWidth) as (event: { target: { value: string } }) => void;
    const grid = elements(results).find(node => expression(node, "style")?.getText(app).includes("minmax(${cardWidth}px"))!;
    const object = expression(grid, "style") as ts.ObjectLiteralExpression;
    const columns = object.properties.find(node => ts.isPropertyAssignment(node) && node.name.getText(app) === "gridTemplateColumns") as ts.PropertyAssignment;
    for (const width of [170, 245, 340, 390]) {
      onChange({ target: { value: String(width) } }); expect(setWidth).toHaveBeenLastCalledWith(width);
      expect(new Function("cardWidth", `return (${columns.initializer.getText(app)});`)(width)).toBe(`repeat(auto-fill, minmax(${width}px, 1fr))`);
    }
    let initializer = "";
    const visit = (node: ts.Node) => {
      if (ts.isVariableDeclaration(node) && ts.isArrayBindingPattern(node.name) && node.name.elements[0]?.getText(app) === "cardWidth") initializer = node.initializer?.getText(app) ?? "";
      ts.forEachChild(node, visit);
    };
    visit(results);
    expect(initializer).toBe('useState(() => document.documentElement.dataset.design === "floating" ? 390 : document.documentElement.dataset.shell === "suite" ? 340 : 245)');
    expect(attribute(range, "min")?.initializer?.getText(app)).toBe('"170"');
    expect(attribute(range, "max")?.initializer?.getText(app)).toBe('"390"');
  });

  it("does not override the inline auto-fill grid with a fixed three-column suite rule", () => {
    for (const file of files.filter(file => file.startsWith("suite-"))) postcss.parse(read(file)).walkRules(rule => {
      if (!rule.selector.includes(".result-grid")) return;
      rule.walkDecls(declaration => {
        expect(declaration.prop, `${file}: ${rule.selector}`).not.toBe("grid-template-columns");
        expect(declaration.prop, `${file}: ${rule.selector}`).not.toBe("grid-template");
      });
    });
  });
});
