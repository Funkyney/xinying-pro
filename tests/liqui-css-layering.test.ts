import { readFileSync, readdirSync, existsSync } from "node:fs";
import postcss from "postcss";
import { describe, expect, it } from "vitest";

describe("Liqui utility integration preserves product geometry", () => {
  it("puts Tailwind in explicit lower-priority layers without preflight", () => {
    const source = readFileSync("src/renderer/liqui/registry.css", "utf8");
    expect(source).toContain("@layer theme, base, components, utilities;");
    expect(source).toContain('@import "tailwindcss/theme.css" layer(theme);');
    expect(source).toContain('@import "tailwindcss/utilities.css" layer(utilities) source(none);');
    expect(source).toContain('@source "../";');
    expect(source).not.toMatch(/@import\s+["']tailwindcss(?:\/preflight\.css)?["']/);
  });
  it.skipIf(!existsSync("dist/assets"))("keeps compiled default dialog utilities below the original full-size viewer rule", () => {
    const files = readdirSync("dist/assets").filter(file => /^index-.*\.css$/.test(file));
    expect(files).toHaveLength(1);
    const css = postcss.parse(readFileSync(`dist/assets/${files[0]}`, "utf8"));
    let utilityCount = 0, viewerCount = 0;
    css.walkRules(rule => {
      if (rule.selector === ".w-108") {
        utilityCount++;
        const ancestry: string[] = [];
        for (let parent = rule.parent; parent; parent = parent.parent) if (parent.type === "atrule" && parent.name === "layer") ancestry.push(parent.params);
        expect(ancestry).toContain("utilities");
      }
      if (rule.selector === ".image-detail-viewer") {
        const width = rule.nodes.find(node => node.type === "decl" && node.prop === "width");
        if (width?.type === "decl" && width.value === "calc(100vw - 40px)") {
          viewerCount++; expect(rule.parent?.type).toBe("root");
        }
      }
    });
    expect(utilityCount).toBe(1); expect(viewerCount).toBe(1);
  });
});
