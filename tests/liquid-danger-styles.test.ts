import fs from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";
import postcss from "postcss";
import { describe, expect, it } from "vitest";

const source = fs.readFileSync(path.resolve(import.meta.dirname, "../src/renderer/liquid-foundation.css"), "utf8");
const tree = postcss.parse(source);
const classes = ["button danger", "button danger ghost", "icon-button danger", "ai-icon-button danger"];

// A CSS-only unit fixture, not a substitute for native rendering. jsdom cannot
// drive pseudo pointer/focus states, so project those selectors into explicit
// fixture classes while keeping rule order, specificity and declarations.
const stateCss = tree.nodes.flatMap(node => {
  if (node.type === "rule") return [node.toString()];
  if (node.type === "atrule" && node.name === "media" && node.params.includes("hover:hover")) return node.nodes?.map(child => child.toString()) ?? [];
  return [];
}).join("\n").replaceAll(":hover", ".unit-hover").replaceAll(":focus-visible", ".unit-focus-visible");

function fixture(theme: "light" | "dark", className: string, state = "") {
  const dom = new JSDOM(`<html data-ui="liquid" data-theme="${theme}"><head><style>${stateCss}</style></head><body><button class="${className} ${state}">删除</button></body></html>`);
  return { dom, button: dom.window.document.querySelector("button")!, root: dom.window.getComputedStyle(dom.window.document.documentElement) };
}

describe.each(["light", "dark"] as const)("Liquid destructive controls in %s theme", theme => {
  it.each(classes)("retains the semantic danger colour at rest: %s", className => {
    const { dom, button, root } = fixture(theme, className);
    expect(root.getPropertyValue("--ui-danger").trim()).toBe(theme === "light" ? "#b83249" : "#ff8b98");
    expect(dom.window.getComputedStyle(button).color).toBe("var(--ui-danger)");
    if (className.includes("ghost") || className.includes("icon-button")) expect(dom.window.getComputedStyle(button).backgroundColor).toBe("rgba(0, 0, 0, 0)");
    dom.window.close();
  });

  it.each(classes)("keeps hover red rather than falling back to generic ghost/neutral styles: %s", className => {
    const { dom, button } = fixture(theme, className, "unit-hover");
    expect(dom.window.getComputedStyle(button).color).toBe("var(--ui-danger)");
    // jsdom does not yet compute color-mix backgrounds. Check the actual
    // parsed production declaration rather than accepting its transparent fallback.
    let background = "";
    tree.walkRules(rule => {
      if (!rule.selector.includes(".button.danger.ghost") || !rule.selector.includes(":hover:not(:disabled)")) return;
      rule.walkDecls("background", declaration => { background = declaration.value; });
    });
    expect(background).toBe("color-mix(in srgb,var(--ui-danger) 11%,var(--ui-panel))");
    dom.window.close();
  });

  it.each(classes)("uses a semantic danger focus ring instead of the generic blue ring: %s", className => {
    const { dom, button } = fixture(theme, className, "unit-focus-visible");
    const style = dom.window.getComputedStyle(button);
    expect(style.color).toBe("var(--ui-danger)");
    expect(style.outline).toBe("2px solid var(--ui-danger)");
    expect(style.outlineOffset).toBe("3px");
    dom.window.close();
  });

  it("does not alter the ordinary ghost action's neutral colour", () => {
    const { dom, button } = fixture(theme, "button ghost", "unit-hover");
    expect(dom.window.getComputedStyle(button).color).toBe("var(--ui-ink)");
    dom.window.close();
  });

  it("keeps small danger text readable on its strongest new hover tint", () => {
    const { dom, root } = fixture(theme, "button danger");
    const rgb = (hex: string) => hex.trim().slice(1).match(/.{2}/g)!.map(part => parseInt(part, 16) / 255);
    const danger = rgb(root.getPropertyValue("--ui-danger"));
    const panel = rgb(root.getPropertyValue("--ui-panel"));
    const hover = panel.map((channel, index) => channel * .89 + danger[index] * .11);
    const luminance = (value: number[]) => value.map(channel => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4)
      .reduce((total, channel, index) => total + channel * [.2126, .7152, .0722][index], 0);
    const a = luminance(danger), b = luminance(hover);
    expect((Math.max(a, b) + .05) / (Math.min(a, b) + .05)).toBeGreaterThanOrEqual(4.5);
    dom.window.close();
  });
});

describe("Liquid danger stylesheet boundaries", () => {
  it("gates hover treatment to fine hover pointers and excludes disabled buttons", () => {
    const hover = tree.nodes.find(node => node.type === "atrule" && node.name === "media" && node.params.includes("hover:hover"));
    expect(hover?.toString()).toContain("(pointer:fine)");
    expect(hover?.toString()).toContain(".button.danger.ghost");
    expect(hover?.toString()).toContain(":hover:not(:disabled)");
  });

  it("does not add hidden states, handlers, animation locks or unsafe specificity overrides", () => {
    const danger: string[] = [];
    tree.walkRules(rule => { if (rule.selector.includes("danger")) danger.push(rule.toString()); });
    expect(danger.length).toBeGreaterThanOrEqual(4);
    expect(danger.join("\n")).not.toMatch(/display\s*:\s*none|visibility\s*:\s*hidden|pointer-events\s*:\s*none|!important/);
  });
});
