import fs from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";
import postcss, { type Container } from "postcss";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const directory = path.resolve(import.meta.dirname, "../src/renderer");
const read = (file: string) => fs.readFileSync(path.join(directory, file), "utf8");
const secondary = read("liquid-secondary-pages.css");
const cssTree = createRequire(import.meta.url)("css-tree");
const layers = ["styles.css", "theme-light.css", "ios27-shell.css", "harness-glass-theme.css", "liquid-foundation.css"];
type Theme = "light" | "dark";
const expected = {
  light: { "--ui-ink": "#282d35", "--ui-muted": "#697383", "--ui-dim": "#87909f", "--ui-panel": "#f7f8fa", "--ui-raised": "#eff1f5", "--ui-accent": "#147df4", "--ui-accent-soft": "#e5eefb", "--ui-primary": "#0867ce", "--ui-on-accent": "#fff" },
  dark: { "--ui-ink": "#e6eaf2", "--ui-muted": "#a1adbf", "--ui-dim": "#818da1", "--ui-panel": "#181c23", "--ui-raised": "#222831", "--ui-accent": "#7db5ff", "--ui-accent-soft": "#23364f", "--ui-primary": "#0867ce", "--ui-on-accent": "#fff" },
};

function desktop(source: string, theme: Theme) {
  const output: string[] = [];
  const visit = (container: Container) => container.each(node => {
    if (node.type === "rule") output.push(node.toString());
    else if (node.type === "atrule" && node.name === "scope" && node.params.includes(':root[data-theme="light"]')) {
      if (theme === "light") visit(node);
    } else if (node.type === "atrule" && node.name === "media") {
      if (/prefers-|print/.test(node.params)) return;
      const min = /min-width\s*:\s*(\d+)px/.exec(node.params), max = /max-width\s*:\s*(\d+)px/.exec(node.params);
      if ((!min || 1440 >= Number(min[1])) && (!max || 1440 <= Number(max[1]))) visit(node);
    }
  });
  visit(postcss.parse(source));
  return output.join("\n").replaceAll(":hover", ".unit-hover");
}

// jsdom does not resolve var() in background shorthands. Resolve only the
// globally defined --ui-* tokens from the real root cascade, never old theme
// selectors or declarations. Their specificity/order remains unchanged.
function resolveUiVars(source: string, tokens: Record<string, string>): string {
  let output = "", cursor = 0;
  while (cursor < source.length) {
    const start = source.indexOf("var(", cursor);
    if (start < 0) return output + source.slice(cursor);
    output += source.slice(cursor, start);
    let end = start + 4, depth = 1;
    for (; end < source.length && depth; end++) { if (source[end] === "(") depth++; if (source[end] === ")") depth--; }
    const content = source.slice(start + 4, end - 1), name = content.split(",")[0].trim();
    output += name.startsWith("--ui-") && tokens[name] ? tokens[name] : `var(${resolveUiVars(content, tokens)})`;
    cursor = end;
  }
  return output;
}

const markup = `<section class="results-page"><header class="page-heading"><div><span class="eyebrow">OUTPUT LIBRARY</span><h1>结果库</h1></div><div class="result-library-sync"><button id="sync" class="button primary">同步</button><button id="disabled" class="button primary" disabled>同步中</button></div></header><div class="result-source-tabs"><button id="source" class="active">我的生成<strong>12</strong></button></div><div class="result-filter-chips"><button id="filter" class="active">图片<b>3</b></button></div><div class="result-size-control"><input type="range"></div><article class="result-card selected-result"></article><button id="danger" class="button danger ghost">删除</button>
<div class="result-project-picker"><button id="picker" class="result-project-picker-trigger" aria-expanded="true">项目</button><button id="picker-disabled" class="result-project-picker-trigger" disabled>项目</button><button id="picker-item" class="result-project-picker-item">其他项目</button><button id="picker-active" class="result-project-picker-item is-active">当前项目<span class="result-project-picker-check">✓</span></button></div>
<section class="result-batch-bar"><button id="batch" class="button secondary">批量下载</button><button id="batch-disabled" class="button secondary" disabled>批量下载</button></section><div class="result-card-actions"><button id="card-download" class="button secondary full">下载原片</button><button id="card-disabled" class="button secondary full" disabled>下载原片</button></div></section>`;

type Specificity = [number, number, number];
type SelectorNode = { type: string; name?: string; children?: SelectorNode[] | null };
const compare = (a: Specificity, b: Specificity) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
function specificity(node: SelectorNode): Specificity {
  if (node.type === "IdSelector") return [1, 0, 0];
  if (["ClassSelector", "AttributeSelector"].includes(node.type)) return [0, 1, 0];
  if (node.type === "TypeSelector") return node.name === "*" ? [0, 0, 0] : [0, 0, 1];
  if (node.type === "PseudoElementSelector") return [0, 0, 1];
  if (node.type === "PseudoClassSelector") {
    if (node.name === "where") return [0, 0, 0];
    if (["is", "not", "has"].includes(node.name ?? "")) return specificity(node.children![0]);
    return [0, 1, 0];
  }
  const parts = (node.children ?? []).map(specificity);
  if (node.type === "SelectorList") return parts.reduce((largest, part) => compare(part, largest) > 0 ? part : largest, [0, 0, 0]);
  return parts.reduce((total, part) => total.map((value, index) => value + part[index]) as Specificity, [0, 0, 0]);
}

// jsdom's style engine does not consistently rank complex :is() selectors.
// Independently evaluate the CSS specificity tuples for the actual matching
// selectors. This is essential for the exact legacy primary-button regression.
function cascade(source: string, element: Element, property: string) {
  let winner: { value: string; selector: string; rank: Specificity; important: boolean } | null = null;
  postcss.parse(source).walkRules(rule => {
    let parsed;
    try { parsed = cssTree.parse(rule.selector, { context: "selectorList" }); } catch { return; }
    parsed.children.forEach((selector: unknown) => {
      const text = cssTree.generate(selector);
      try { if (!element.matches(text)) return; } catch { return; }
      const rank = specificity(cssTree.toPlainObject(selector));
      rule.walkDecls(declaration => {
        if (declaration.prop !== property) return;
        const important = Boolean(declaration.important);
        if (!winner || important && !winner.important || important === winner.important && compare(rank, winner.rank) >= 0) {
          winner = { value: declaration.value, selector: text, rank, important };
        }
      });
    });
  });
  return winner as { value: string; selector: string; rank: Specificity; important: boolean } | null;
}

function fixture(theme: Theme, enhanced = true, hover = false) {
  const source = layers.map(file => desktop(read(file), theme)).join("\n") + (enhanced ? `\n${desktop(secondary, theme)}` : "");
  const preliminary = new JSDOM(`<html data-ui="liquid" data-theme="${theme}"><head><style>${source}</style></head><body></body></html>`);
  const root = preliminary.window.getComputedStyle(preliminary.window.document.documentElement);
  const tokens: Record<string, string> = {};
  for (let index = 0; index < root.length; index++) {
    const property = root.item(index);
    if (property.startsWith("--ui-")) tokens[property] = root.getPropertyValue(property).trim();
  }
  preliminary.window.close();
  const resolved = resolveUiVars(source, tokens);
  const dom = new JSDOM(`<html data-ui="liquid" data-theme="${theme}"><head><style>${resolved}</style></head><body>${markup}</body></html>`);
  if (hover) for (const button of dom.window.document.querySelectorAll("button")) button.classList.add("unit-hover");
  return { dom, tokens, style: (selector: string) => dom.window.getComputedStyle(dom.window.document.querySelector(selector)!),
    winner: (selector: string, property: string) => cascade(resolved, dom.window.document.querySelector(selector)!, property) };
}

describe.each(["light", "dark"] as const)("secondary page palette with the real legacy %s layers", theme => {
  it("uses the approved theme's precise root palette", () => {
    const f = fixture(theme);
    for (const [token, value] of Object.entries(expected[theme])) expect(f.tokens[token]).toBe(value);
    f.dom.window.close();
  });

  it("replaces the old gold/violet source highlight with the neutral selected surface", () => {
    const f = fixture(theme);
    expect(f.style("#source").color).toBe(theme === "light" ? "rgb(40, 45, 53)" : "rgb(230, 234, 242)");
    expect(f.style("#source").backgroundColor).toBe(theme === "light" ? "rgb(247, 248, 250)" : "rgb(24, 28, 35)");
    expect(f.style("#source").backgroundImage).toBe("none");
    expect(f.style("#source strong").color).toBe(theme === "light" ? "rgb(105, 115, 131)" : "rgb(161, 173, 191)");
    expect(f.winner("#source", "color")?.value).toBe(expected[theme]["--ui-ink"]);
    expect(f.winner("#source", "background")?.value).toBe(expected[theme]["--ui-panel"]);
    f.dom.window.close();
  });

  it("keeps active filters system blue instead of old violet/gold", () => {
    const f = fixture(theme);
    expect(f.style("#filter").color).toBe(theme === "light" ? "rgb(20, 125, 244)" : "rgb(125, 181, 255)");
    expect(f.style("#filter").backgroundColor).toBe(theme === "light" ? "rgb(229, 238, 251)" : "rgb(35, 54, 79)");
    expect(f.style("#filter").backgroundImage).toBe("none");
    expect(f.style("#filter b").color).not.toBe("rgb(143, 92, 20)");
    expect(f.winner("#filter", "color")?.value).toBe(expected[theme]["--ui-accent"]);
    expect(f.winner("#filter", "background")?.value).toBe(expected[theme]["--ui-accent-soft"]);
    expect(f.winner("#filter b", "color")?.value).toBe("inherit");
    f.dom.window.close();
  });

  it("keeps the heading and selected result on neutral surfaces", () => {
    const f = fixture(theme);
    expect(f.style("h1").color).toBe(theme === "light" ? "rgb(40, 45, 53)" : "rgb(230, 234, 242)");
    expect(f.style(".eyebrow").color).toBe(theme === "light" ? "rgb(135, 144, 159)" : "rgb(129, 141, 161)");
    expect(f.style(".result-card.selected-result").backgroundColor).toBe(theme === "light" ? "rgb(247, 248, 250)" : "rgb(24, 28, 35)");
    f.dom.window.close();
  });

  it.each([false, true])("uses the filled primary blue and white label (hover=%s)", hover => {
    const f = fixture(theme, true, hover);
    expect(f.style("#sync").color).toBe("rgb(255, 255, 255)");
    expect(f.style("#sync").backgroundColor).toBe("rgb(8, 103, 206)");
    expect(f.style("#sync").backgroundImage).toBe("none");
    expect(f.style("#sync").boxShadow).toBe("none");
    expect(f.winner("#sync", "background")?.value).toBe("#0867ce");
    expect(f.winner("#sync", "color")?.value).toBe("#fff");
    expect(f.style("#disabled").opacity).toBe("0.45");
    expect(f.style("#danger").color).not.toBe("rgb(255, 255, 255)");
    f.dom.window.close();
  });

  it.each([false, true])("replaces the project picker's old gold/violet states (hover=%s)", hover => {
    const f = fixture(theme, true, hover);
    expect(f.winner("#picker", "border-color")?.value).toBe(expected[theme]["--ui-accent"]);
    expect(f.winner("#picker", "background")?.value).toBe(expected[theme]["--ui-panel"]);
    expect(f.winner("#picker", "box-shadow")?.value).toContain(expected[theme]["--ui-accent"]);
    expect(f.winner("#picker-active", "color")?.value).toBe(expected[theme]["--ui-accent"]);
    expect(f.winner("#picker-active", "background")?.value).toBe(expected[theme]["--ui-accent-soft"]);
    expect(f.winner(".result-project-picker-check", "color")?.value).toBe(expected[theme]["--ui-accent"]);
    if (hover) expect(f.winner("#picker-item", "background")?.value).toBe(expected[theme]["--ui-raised"]);
    expect(f.style("#picker-disabled").opacity).toBe("0.55");
    f.dom.window.close();
  });

  it.each([false, true])("keeps batch/card secondary actions neutral without changing disabled opacity (hover=%s)", hover => {
    const f = fixture(theme, true, hover);
    for (const selector of ["#batch", "#card-download"]) {
      expect(f.winner(selector, "color")?.value).toBe(expected[theme]["--ui-ink"]);
      expect(f.winner(selector, "background")?.value).toBe(expected[theme][hover ? "--ui-panel" : "--ui-raised"]);
      expect(f.winner(selector, "box-shadow")?.value).toBe("none");
    }
    for (const selector of ["#batch-disabled", "#card-disabled"]) {
      expect(f.style(selector).opacity).toBe("0.45");
      expect(f.winner(selector, "background")?.value).toBe(expected[theme]["--ui-raised"]);
    }
    expect(f.winner("#danger", "color")?.value).toContain(theme === "light" ? "#b83249" : "#ff8b98");
    f.dom.window.close();
  });

  it("retains a failing legacy-theme fixture so the regression is meaningful", () => {
    const f = fixture(theme, false);
    expect(f.style("#source").color).toBe(theme === "light" ? "rgb(131, 88, 23)" : "rgb(255, 255, 255)");
    expect(f.style("#filter").color).toBe(theme === "light" ? "rgb(148, 95, 22)" : "rgb(244, 240, 255)");
    expect(f.winner("#sync", "background")?.value).toContain(theme === "light" ? "#e6bb69" : "#8d66ef");
    f.dom.window.close();
  });
});

describe("secondary stylesheet boundaries", () => {
  it("raises every root prefix without using important or changing the desktop breakpoint", () => {
    expect(secondary).not.toMatch(/:root\s/);
    expect(secondary).not.toContain("!important");
    expect(secondary).toContain("@media (min-width: 900px)");
    const tree = postcss.parse(secondary);
    tree.walkRules(rule => { expect(rule.selector.startsWith(':root[data-ui="liquid"]')).toBe(true); });
  });

  it("excludes danger actions from the page-scoped secondary palette", () => {
    const dom = new JSDOM(`<section class="results-page"><div class="result-batch-bar"><button class="button secondary danger"></button></div><div class="result-card-actions"><button class="button secondary full danger"></button></div></section>`);
    postcss.parse(secondary).walkRules(rule => {
      if (rule.selector.includes(".button.secondary")) for (const button of dom.window.document.querySelectorAll("button")) expect(button.matches(rule.selector)).toBe(false);
    });
    dom.window.close();
  });
});
