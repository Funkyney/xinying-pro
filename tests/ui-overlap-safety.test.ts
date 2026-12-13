import fs from "node:fs";
import path from "node:path";
import postcss from "postcss";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { rendererApiReferences } from "../scripts/qa/ui-renderer-api-inventory.mjs";

const renderer = (file: string) => fs.readFileSync(path.resolve(import.meta.dirname, "../src/renderer", file), "utf8");
const rulesEnding = (css: string, suffix: string) => {
  const rules: Record<string, string>[] = [];
  postcss.parse(css).walkRules(rule => {
    if (!rule.selectors.some(selector => selector.endsWith(` ${suffix}`))) return;
    const declarations: Record<string, string> = {};
    rule.each(node => { if (node.type === "decl") declarations[node.prop] = node.value; });
    rules.push(declarations);
  });
  return rules;
};
const className = (node: ts.Node) => {
  const attributes = ts.isJsxElement(node) ? node.openingElement.attributes : ts.isJsxSelfClosingElement(node) ? node.attributes : null;
  const item = attributes?.properties.find((attribute): attribute is ts.JsxAttribute => ts.isJsxAttribute(attribute) && attribute.name.getText() === "className");
  return item?.initializer && ts.isStringLiteral(item.initializer) ? item.initializer.text : "";
};
const nodesWithClass = (source: ts.Node, wanted: string) => {
  const nodes: ts.Node[] = [];
  const visit = (node: ts.Node) => { if (className(node).split(/\s+/).includes(wanted)) nodes.push(node); ts.forEachChild(node, visit); };
  visit(source); return nodes;
};
const jsx = (file: string) => ts.createSourceFile(file, renderer(file), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const references = (source: string) => [...new Set<string>(rendererApiReferences(source))].sort();

describe("global notification collision guard", () => {
  it("keeps simultaneous error and success notices in one real flow owner", () => {
    const source = jsx("App.tsx"), stacks = nodesWithClass(source, "app-notification-stack");
    expect(stacks).toHaveLength(1);
    expect(nodesWithClass(stacks[0], "error-banner")).toHaveLength(1);
    expect(nodesWithClass(stacks[0], "toast")).toHaveLength(1);
    expect(stacks[0].getText(source)).toContain('aria-label="关闭错误提示"');
    expect(stacks[0].getText(source)).toContain("setError");
  });

  it("positions only the stack, not both notices at the same viewport coordinate", () => {
    const css = renderer("floating-shell.css"), stacks = rulesEnding(css, ".app-notification-stack");
    expect(stacks.length).toBeGreaterThan(0);
    expect(stacks.some(rule => rule.display === "flex" && rule["flex-direction"] === "column" && rule.overflow === "auto")).toBe(true);
    const notices = rulesEnding(css, ".app-notification-stack > :is(.toast,.error-banner)");
    expect(notices.length).toBeGreaterThan(0);
    for (const notice of notices) {
      expect(notice.position).toBe("relative");
      expect(notice.inset).toBe("auto");
      expect(notice.transform).toBe("none");
      expect(notice["overflow-wrap"]).toBe("anywhere");
      expect(notice["pointer-events"]).toBe("auto");
    }
    expect(rulesEnding(css, ".app-notification-stack > :is(.toast,.error-banner) > span").some(rule => rule["min-width"] === "0")).toBe(true);
    expect(rulesEnding(css, ".app-notification-stack .error-banner > button").some(rule => rule["flex-shrink"] === "0")).toBe(true);
  });

  it("defines flow protection outside desktop-only media and constrains compact notifications", () => {
    const css = postcss.parse(renderer("floating-shell.css"));
    let baseStack = false, baseNotices = false, compact = false;
    css.walkRules(rule => {
      const isStack = rule.selectors.some(selector => selector.endsWith(" .app-notification-stack"));
      const isNotice = rule.selectors.some(selector => selector.endsWith(" .app-notification-stack > :is(.toast,.error-banner)"));
      if (rule.parent?.type === "root") {
        if (isStack) baseStack = rule.nodes.some(node => node.type === "decl" && node.prop === "display" && node.value === "flex");
        if (isNotice) baseNotices = rule.nodes.some(node => node.type === "decl" && node.prop === "position" && node.value === "relative");
      }
      if (isStack && rule.parent?.type === "atrule" && rule.parent.name === "media" && /max-width:\s*900px/.test(rule.parent.params)) {
        compact = rule.nodes.some(node => node.type === "decl" && node.prop === "max-width" && node.value.includes("100vw - 32px"));
      }
    });
    expect(baseStack).toBe(true); expect(baseNotices).toBe(true); expect(compact).toBe(true);
  });
});

describe("manual prompt remains inspectable at its maximum height", () => {
  it("overrides inherited hidden overflow without hiding any prompt or parameter editor", () => {
    const css = renderer("floating-manual-workbench.css");
    expect(rulesEnding(css, "textarea.studio-prompt-input").some(rule => rule.overflow === "auto" && rule.resize === "vertical")).toBe(true);
    expect(rulesEnding(css, ".floating-studio-editor-panel").some(rule => rule.overflow === "visible" && rule["max-height"] === "none")).toBe(true);
  });
});

describe("long settings model-chip collision guard", () => {
  it("allows the name to shrink while preserving protocol and removal targets", () => {
    const css = renderer("floating-secondary.css");
    expect(rulesEnding(css, ".ai-saved-model-chip").some(rule => rule["min-width"] === "0" && rule["max-width"] === "100%")).toBe(true);
    expect(rulesEnding(css, ".ai-saved-model-chip-main").some(rule => rule.flex === "1 1 auto" && rule["min-width"] === "0")).toBe(true);
    expect(rulesEnding(css, ".ai-saved-model-chip-main > span").some(rule => rule.overflow === "hidden" && rule["text-overflow"] === "ellipsis" && rule["white-space"] === "nowrap")).toBe(true);
    expect(rulesEnding(css, ".ai-saved-model-chip > :is(.ai-saved-model-proto,.ai-saved-model-remove)").some(rule => rule["flex-shrink"] === "0")).toBe(true);
    const source = jsx("AiSettings.tsx");
    expect(nodesWithClass(source, "ai-saved-model-chip-main")).toHaveLength(1);
    expect(nodesWithClass(source, "ai-saved-model-proto")).toHaveLength(1);
    expect(nodesWithClass(source, "ai-saved-model-remove")).toHaveLength(1);
  });
});

describe("renderer API baseline retains typed shared-channel ownership", () => {
  it("recognizes all methods moved from global references to an explicit XinyingApi alias", () => {
    const before = `window.xinying.generationProgress.onChange(listener); window.xinying.generationProgress.start(); window.xinying.generationProgress.stop();`;
    const after = `type ProgressApi = XinyingApi["generationProgress"];
      export function createOwner(api: ProgressApi) {
        api.onChange(listener);
        return { start() { return api.start(); }, release: () => api.stop() };
      }`;
    expect(references(after)).toEqual(references(before));
  });

  it("does not swallow unfamiliar direct methods or typed channels behind an allowlist", () => {
    const source = `window.xinying.futureChannel.unrecognizedAction();
      type FutureApi = XinyingApi["futureChannel"];
      function inspect(api: FutureApi) { api.brandNewMethod(); }`;
    expect(references(source)).toEqual(["window.xinying.futureChannel.brandNewMethod", "window.xinying.futureChannel.unrecognizedAction"]);
  });

  it("retains nested captures but excludes an unrelated or shadowing parameter", () => {
    const source = `type ProgressApi = XinyingApi["generationProgress"];
      type Unrelated = OtherApi["generationProgress"];
      function owner(api: ProgressApi) {
        const release = () => api.stop();
        function shadow(api: { start(): void }) { api.start(); }
      }
      function other(api: Unrelated) { api.hiddenMethod(); }`;
    expect(references(source)).toEqual(["window.xinying.generationProgress.stop"]);
  });
});
