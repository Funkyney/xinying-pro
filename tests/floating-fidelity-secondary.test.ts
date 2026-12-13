import fs from "node:fs";
import path from "node:path";
import postcss from "postcss";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");
const cssText = fs.readFileSync(path.join(root, "src/renderer/floating-secondary.css"), "utf8");
const css = postcss.parse(cssText);
const prefix = ':root[data-ui="liquid"][data-shell="suite"][data-design="floating"]';
const pages = '.app-shell:is([data-page="projects"],[data-page="portraits"],[data-page="jobs"],[data-page="settings"],[data-page="codex"])';
const scope = `${prefix} ${pages}`;
const portal = `${prefix} body:has(${pages})`;

function declarations(selector: string, media?: string, parentSelector = scope) {
  const matches: postcss.Rule[] = [];
  css.walkRules(rule => {
    if (rule.selector !== selector || rule.parent?.type !== "rule" || (rule.parent as postcss.Rule).selector !== parentSelector) return;
    const parent = rule.parent.parent;
    const query = parent?.type === "atrule" ? (parent as postcss.AtRule).params : undefined;
    if (query === media) matches.push(rule);
  });
  expect(matches, `${parentSelector} -> ${selector} (${media ?? "base"})`).toHaveLength(1);
  return Object.fromEntries(matches[0].nodes.filter((node): node is postcss.Declaration => node.type === "decl").map(node => [node.prop, node.value]));
}

describe("Floating secondary route fidelity", () => {
  it("limits every rule to the approved secondary routes or their route-owned portals", () => {
    // These four overflow-only rules belong to the shared saved-model chip,
    // which also appears in the Home/Director composer. Do not allow a generic
    // unscoped selector or any extra styling to use this narrow exception.
    const sharedChipRules = new Map<string, Record<string, string>>([
      [`${prefix} .ai-saved-model-chip`, { "min-width": "0", "max-width": "100%" }],
      [`${prefix} .ai-saved-model-chip-main`, { flex: "1 1 auto", "min-width": "0", "max-width": "100%" }],
      [`${prefix} .ai-saved-model-chip-main > span`, { display: "block", "min-width": "0", overflow: "hidden", "text-overflow": "ellipsis", "white-space": "nowrap" }],
      [`${prefix} .ai-saved-model-chip > :is(.ai-saved-model-proto,.ai-saved-model-remove)`, { "flex-shrink": "0" }],
    ]);
    const sharedSeen: string[] = [];
    css.walkRules(rule => {
      if (rule.parent?.type === "rule") expect(rule.selector.startsWith("& "), rule.selector).toBe(true);
      else if (sharedChipRules.has(rule.selector)) {
        expect(rule.parent?.type, rule.selector).toBe("root");
        expect(Object.fromEntries(rule.nodes.map(node => {
          expect(node.type).toBe("decl");
          const declaration = node as postcss.Declaration;
          return [declaration.prop, declaration.value];
        }))).toEqual(sharedChipRules.get(rule.selector));
        sharedSeen.push(rule.selector);
      }
      else {
        expect(rule.selector.startsWith(prefix) || rule.selector.startsWith(`${prefix}[data-theme="dark"]`), rule.selector).toBe(true);
        expect(rule.selector).toContain(pages);
      }
    });
    expect(sharedSeen.sort()).toEqual([...sharedChipRules.keys()].sort());
    for (const route of ["dashboard", "director", "studio", "results", "platform"]) expect(cssText).not.toContain(`[data-page="${route}"]`);
    expect(cssText).not.toMatch(/(?:iframe|webview|BrowserView|xinying-media)/);
  });

  it("keeps controls and business content visible rather than deleting features for a cleaner screenshot", () => {
    css.walkDecls(decl => {
      expect(Boolean(decl.important), `${decl.prop}: ${decl.value}`).toBe(false);
      if (decl.prop === "display") expect(decl.value).not.toBe("none");
      if (decl.prop === "visibility") expect(decl.value).not.toBe("hidden");
      if (decl.prop === "opacity") expect(Number(decl.value)).not.toBe(0);
      if (decl.prop === "pointer-events") expect(decl.value).not.toBe("none");
      expect(decl.prop).not.toBe("content");
    });
    expect(cssText).not.toContain("window.xinying");
  });

  it("has an explicit dark material without inventing a different palette", () => {
    const selectors = css.nodes.filter((node): node is postcss.Rule => node.type === "rule").map(node => node.selector);
    expect(selectors).toContain(`${prefix}[data-theme="dark"] ${pages}`);
    expect(cssText).toContain("--secondary-surface: var(--floating-glass)");
    expect(cssText).toContain("--secondary-reading: var(--floating-canvas)");
    expect(cssText).not.toMatch(/(?:gold|champagne|#d4af37|#c99538|#ffd700)/i);
  });

  it("removes nested card weight while retaining the original readable directory and task ledger", () => {
    expect(declarations("& .platform-project-list").background).toBe("transparent");
    expect(declarations("& .platform-project-grid")["grid-template-columns"]).toBe("repeat(auto-fill,minmax(min(100%,340px),1fr))");
    expect(declarations("& .portrait-card").background).toBe("transparent");
    expect(declarations("& .portrait-card").border).toBe("0");
    expect(declarations("& .job-summary-grid > div").background).toBe("transparent");
    expect(declarations("& .table-panel")["overflow-x"]).toBe("auto");
    expect(declarations("& .jobs-page td")["font-size"]).toBe("13px");
  });

  it("does not recreate an inner white field inside the real Liqui input", () => {
    const native = declarations("& input.product-input-native");
    expect(native.background).toBe("transparent"); expect(native.border).toBe("0"); expect(native.padding).toBe("0");
    expect(cssText).toContain(':not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="file"]):not([type="hidden"]):not([type="color"])');
    expect(declarations("& :is(input,textarea)::placeholder").opacity).toBe("1");
  });

  it("quiets only real kernel decoration instead of changing the original editable content", () => {
    expect(declarations("& .product-input > :is(.liqui-glass__backdrop,.liqui-glass__refract,.liqui-glass__copy)").filter).toBe("opacity(.08)");
    expect(declarations("& .product-input > .liqui-glass__tint").background).toBe("transparent");
    expect(declarations("& .product-input > .liqui-glass__specular").filter).toBe("opacity(.12)");
    expect(declarations("& .product-input > .liqui-glass__shine")["box-shadow"]).toBe("none");
    const native = declarations("& input.product-input-native");
    expect(native).not.toHaveProperty("filter"); expect(native).not.toHaveProperty("opacity");
    const kernel = fs.readFileSync(path.join(root, "node_modules/@liqui-design/glass/dist/index.js"), "utf8");
    const kernelCss = fs.readFileSync(path.join(root, "node_modules/@liqui-design/glass/dist/glass.css"), "utf8");
    for (const part of ["backdrop", "refract", "copy", "tint", "specular", "shine"]) expect(kernel).toContain(`liqui-glass__${part}`);
    expect(kernel).toContain('className: ["liqui-glass__content", contentClassName');
    expect(kernelCss).toContain("pointer-events: none;");
    css.walkRules(rule => {
      if (!rule.selector.includes(".product-input >")) return;
      expect(rule.selector).not.toMatch(/(?:__content|product-input-native|:is\([^)]*\binput\b)/);
      rule.walkDecls(decl => expect(["filter", "background", "box-shadow"]).toContain(decl.prop));
    });
    // Keep the audited registry's focus/invalid/disabled behavior intact: the
    // correction owns optical children, not wrapper state or an input clone.
    const registry = fs.readFileSync(path.join(root, "src/renderer/liqui/ui/input.tsx"), "utf8");
    expect(registry).toContain("has-[input:focus-visible]:shadow-");
    expect(registry).toContain("has-[input[data-invalid][data-touched]]:shadow-");
    expect(registry).toContain("has-[input[data-disabled]]:opacity-55");
    expect(registry).toContain("{...props}");
  });

  it("keeps original status and danger semantics out of generic neutral text rules", () => {
    expect(declarations("& .job-facts dd:not(.danger-text,.warning-text)").color).toBe("var(--floating-ink)");
    expect(cssText).toContain(".button:is(.secondary,.ghost):not(.danger)");
    expect(cssText).not.toMatch(/&\s+\.(?:danger-text|warning-text|human-reason|status-failed|status-completed)\s*\{/);
  });

  it("gives secondary-owned dialogs bounded scrolling space and keeps their fields reachable", () => {
    const modal = declarations("& .confirm-modal");
    expect(modal["max-height"]).toBe("calc(100dvh - 72px)");
    expect(modal.overflow).toBe("auto");
    expect(declarations("& .project-target-layout", undefined, portal)["min-height"]).toBe("0");
    expect(declarations("& .project-target-picker .project-conversation-item", undefined, portal)["min-height"]).toBe("59px");
    expect(declarations("& .project-target-picker :is(button,input,select):focus-visible", undefined, portal).outline).toBe("2px solid var(--floating-accent)");
  });

  it("supports compact layouts without hiding controls or forcing the desktop form width", () => {
    expect(declarations("& .official-mcp-panel", "(max-width:1100px)")["grid-template-columns"]).toBe("minmax(0,1fr)");
    expect(declarations("& :is(.ai-settings-grid,.ai-model-picker-grid,.codex-extension-grid,.typesafe-feature-grid)", "(max-width:700px)")["grid-template-columns"]).toBe("minmax(0,1fr)");
    expect(declarations("& .job-search-filters > :is(select,.product-input)", "(max-width:700px)").width).toBe("100%");
    expect(declarations("& .confirm-modal", "(max-width:700px)").width).toBe("calc(100vw - 24px)");
  });

  it("provides reduced-transparency, contrast and motion fallbacks on the same scoped surfaces", () => {
    const media = "(prefers-reduced-transparency:reduce),(prefers-contrast:more)";
    const highContrast = declarations("& :is(.panel,.settings-card,.connection-settings > section,.platform-project-card,.portrait-batch-bar,.portrait-load-more,.portrait-delete-progress,.job-summary-grid,.confirm-modal)", media);
    expect(highContrast.background).toBe("var(--floating-paper)"); expect(highContrast["backdrop-filter"]).toBe("none");
    expect(declarations("& .product-input > :is(.liqui-glass__backdrop,.liqui-glass__refract,.liqui-glass__copy,.liqui-glass__specular)", media).filter).toBe("opacity(0)");
    expect(declarations("& .button.primary:not(.danger)", media).background).toBe("#0066cc");
    expect(declarations("& :is(.button,.icon-button,.platform-project-card,.portrait-card)", "(prefers-reduced-motion:reduce)").transition).toBe("none");
    expect(declarations("& :is(.button,.icon-button):active", "(prefers-reduced-motion:reduce)").transform).toBe("none");
  });
});
