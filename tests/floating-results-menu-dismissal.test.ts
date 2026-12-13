// @vitest-environment jsdom
import { act, createElement as h, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import postcss from "postcss";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDismissableDetails } from "../src/renderer/hooks/use-dismissable-details";

const app = ts.createSourceFile("App.tsx", fs.readFileSync(path.resolve("src/renderer/App.tsx"), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const owner = app.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "ResultsPage")!;
const calls: ts.CallExpression[] = [], details: ts.JsxOpeningElement[] = [];
const visit = (node: ts.Node) => {
  if (ts.isCallExpression(node) && node.expression.getText(app) === "useDismissableDetails") calls.push(node);
  if (ts.isJsxOpeningElement(node) && node.tagName.getText(app) === "details") details.push(node);
  ts.forEachChild(node, visit);
};
visit(owner);
const attribute = (node: ts.JsxOpeningElement, name: string) => node.attributes.properties.find(item => ts.isJsxAttribute(item) && item.name.getText(app) === name) as ts.JsxAttribute | undefined;
const ref = (className: string) => {
  const detail = details.find(node => attribute(node, "className")?.initializer?.getText(app) === JSON.stringify(className))!;
  const value = attribute(detail, "ref")?.initializer;
  return value && ts.isJsxExpression(value) ? value.expression?.getText(app) : undefined;
};
const enabledSource = (refName: string) => calls.find(node => node.arguments[0]?.getText(app) === refName)?.arguments[1]?.getText(app);
const enabled = (name: string, selected: number) => new Function("document", "selected", `return (${enabledSource(name)});`)(document, Array(selected));

let host: HTMLDivElement, root: Root;
function Menus({ selected = 0 }: { selected?: number }) {
  const resultDisplayOptions = useRef<HTMLDetailsElement>(null), resultBatchTools = useRef<HTMLDetailsElement>(null);
  // Wiring assertions below tie these real hook exercises to ResultsPage's
  // exact enabled predicates, including its selected-task persistent toolbar.
  useDismissableDetails(resultDisplayOptions, enabled("resultDisplayOptions", selected));
  useDismissableDetails(resultBatchTools, enabled("resultBatchTools", selected));
  return h("div", { className: "results-page", "data-has-selection": selected || undefined },
    h("details", { ref: resultDisplayOptions, className: "floating-results-options" }, h("summary", null, "画质筛选与卡片显示"), h("input", { type: "range", "aria-label": "结果卡片大小" })),
    h("details", { ref: resultBatchTools, className: "floating-results-batch-tools", open: selected > 0 || undefined }, h("summary", null, "批量选择素材"), h("section", { className: "result-batch-bar" }, h("button", null, "下载原片"))),
    h("button", { className: "outside" }, "页面其他操作"));
}
const menu = (selector: string) => host.querySelector<HTMLDetailsElement>(selector)!;
const options = () => menu(".floating-results-options"), batch = () => menu(".floating-results-batch-tools");
const pointer = (node: Element) => act(() => node.dispatchEvent(new Event("pointerdown", { bubbles: true, cancelable: true })));
const escape = (node: Element) => act(() => node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.documentElement.dataset.design = "floating";
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); delete document.documentElement.dataset.design; vi.unstubAllGlobals(); });

describe("Results display and batch menus use the existing native-details dismissal", () => {
  it("wires both real details refs to scoped dismissal without dismissing the selected-task fixed batch bar", () => {
    expect(ref("floating-results-options")).toBe("resultDisplayOptions");
    expect(ref("floating-results-batch-tools")).toBe("resultBatchTools");
    expect(enabledSource("resultDisplayOptions")).toBe('document.documentElement.dataset.design === "floating"');
    expect(enabledSource("resultBatchTools")).toBe('document.documentElement.dataset.design === "floating" && selected.length === 0');
    expect(enabled("resultDisplayOptions", 1)).toBe(true); expect(enabled("resultBatchTools", 1)).toBe(false);
    expect(enabled("resultBatchTools", 0)).toBe(true);
    document.documentElement.dataset.design = "legacy";
    expect(enabled("resultDisplayOptions", 0)).toBe(false); expect(enabled("resultBatchTools", 0)).toBe(false);
  });

  it("closes the previous menu on the other trigger's pointerdown and dismisses the active menu on an outside pointer", () => {
    act(() => root.render(h(Menus)));
    act(() => { options().open = true; });
    pointer(batch().querySelector("summary")!); expect(options().open).toBe(false);
    act(() => { batch().open = true; });
    pointer(options().querySelector("summary")!); expect(batch().open).toBe(false);
    act(() => { options().open = true; options().querySelector("input")!.focus(); });
    pointer(host.querySelector(".outside")!);
    expect(options().open).toBe(false); expect(document.activeElement).toBe(options().querySelector("summary"));
  });

  it("closes either transient menu with Escape and restores its own trigger focus", () => {
    act(() => root.render(h(Menus)));
    for (const node of [options(), batch()]) {
      act(() => { node.open = true; node.querySelector<HTMLElement>("input,button")!.focus(); });
      escape(document.activeElement!);
      expect(node.open).toBe(false); expect(document.activeElement).toBe(node.querySelector("summary"));
    }
  });

  it("keeps selected-task batch actions mounted and open through outside clicks and Escape while display options can still close", () => {
    act(() => root.render(h(Menus, { selected: 2 })));
    const fixedActions = batch().querySelector(".result-batch-bar")!;
    expect(batch().open).toBe(true); pointer(host.querySelector(".outside")!); expect(batch().open).toBe(true);
    escape(batch().querySelector("button")!); expect(batch().open).toBe(true); expect(fixedActions.isConnected).toBe(true);
    act(() => { options().open = true; }); pointer(host.querySelector(".outside")!);
    expect(options().open).toBe(false); expect(batch().open).toBe(true); expect(batch().querySelector(".result-batch-bar")).toBe(fixedActions);
    act(() => root.render(h(Menus, { selected: 0 }))); expect(batch().open).toBe(false);
  });

  it("does not dismiss its owner when interacting with a portalled form menu or a modal", () => {
    act(() => root.render(h(Menus))); act(() => { options().open = true; });
    const overlay = document.createElement("div"); overlay.setAttribute("role", "listbox"); document.body.append(overlay);
    try { pointer(overlay); escape(overlay); expect(options().open).toBe(true); }
    finally { overlay.remove(); }
  });
});

it("paints each open popup above the other menu's closed trigger and keeps display options above selected batch controls", () => {
  const css = postcss.parse(fs.readFileSync(path.resolve("src/renderer/floating-results.css"), "utf8"));
  const z = (suffix: string) => {
    let value = Number.NaN;
    css.walkRules(rule => { if (rule.selector.endsWith(` ${suffix}`)) rule.walkDecls("z-index", declaration => { value = Number(declaration.value); }); });
    return value;
  };
  expect(z(".floating-results-options[open]")).toBeGreaterThan(z(".floating-results-batch-tools"));
  expect(z(".floating-results-batch-tools[open]")).toBeGreaterThan(z(".floating-results-options"));
  expect(z(".floating-results-options[open]")).toBeGreaterThan(z(".floating-results-batch-tools[open]"));
});
