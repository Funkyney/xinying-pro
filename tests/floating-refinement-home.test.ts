import fs from "node:fs";
import path from "node:path";
import postcss from "postcss";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");
const css = postcss.parse(fs.readFileSync(path.join(root, "src/renderer/floating-home.css"), "utf8"));
const prefix = ':root[data-ui="liquid"][data-shell="suite"][data-design="floating"]';
function rule(selector: string, media?: string) {
  const found: postcss.Rule[] = [];
  css.walkRules(item => {
    const query = item.parent?.type === "atrule" ? (item.parent as postcss.AtRule).params : undefined;
    if (item.selector === selector && query === media) found.push(item);
  });
  expect(found, `unique rule: ${selector} ${media ?? ""}`).toHaveLength(1);
  return Object.fromEntries(found[0].nodes.filter((node): node is postcss.Declaration => node.type === "decl").map(node => [node.prop, node.value]));
}
const rgb = (hex: string) => hex.replace("#", "").match(/../g)!.map(value => parseInt(value, 16));
const luminance = (values: number[]) => values.map(value => {
  const normalized = value / 255;
  return normalized <= .04045 ? normalized / 12.92 : ((normalized + .055) / 1.055) ** 2.4;
}).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
const contrast = (foreground: number[], background: number[]) => {
  const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (values[0] + .05) / (values[1] + .05);
};
const rgba = (value: string) => value.match(/[\d.]+/g)!.map(Number);
const composite = (surface: number[], under: number) => surface.slice(0, 3).map(value => value * surface[3] + under * (1 - surface[3]));

describe("Floating home fidelity correction", () => {
  it("keeps a real Liqui backdrop beneath a readable material rather than replacing it with opaque fake glass", () => {
    const glass = rule(`${prefix} .floating-home-input-island > .product-glass-backdrop`);
    const material = rule(`${prefix} .floating-home-input-island::before`);
    expect(glass["z-index"]).toBe("-2");
    expect(material["z-index"]).toBe("-1");
    expect(material["pointer-events"]).toBe("none");
    expect(material.background).toBe("var(--home-input-surface)");
    expect(fs.readFileSync(path.join(root, "src/renderer/DashboardPage.tsx"), "utf8")).toContain("<ProductGlassBackdrop radius={28}");
  });

  it("provides day and night text contrast floors over even extreme underlying media colors", () => {
    const day = rule(`${prefix} .dashboard-page.floating-home-page`);
    const night = rule(`${prefix}[data-theme="dark"] .dashboard-page.floating-home-page`);
    for (const palette of [day, night]) {
      const surface = rgba(palette["--home-input-surface"]);
      expect(surface[3]).toBeGreaterThanOrEqual(.8);
      expect(surface[3]).toBeLessThan(1);
      for (const token of ["--home-input-ink", "--home-input-muted"]) {
        expect(contrast(rgb(palette[token]), composite(surface, 0))).toBeGreaterThanOrEqual(4.5);
        expect(contrast(rgb(palette[token]), composite(surface, 255))).toBeGreaterThanOrEqual(4.5);
      }
    }
    expect(rule(`${prefix} .floating-home-input-island textarea::placeholder`).color).toBe("var(--home-input-muted)");
  });

  it("uses the approved hero proportions and one 832px centered creation island", () => {
    const stage = rule(`${prefix} .floating-home-stage`);
    const brand = rule(`${prefix} .floating-home-page .floating-home-brand`);
    const title = rule(`${prefix} .floating-home-page .floating-home-brand h1`);
    const island = rule(`${prefix} .floating-home-input-island`);
    expect(stage.height).toBe("clamp(300px, 46.2vh, 447px)");
    expect(brand.margin).toBe("0 0 28px");
    expect(title["font-size"]).toBe("clamp(42px, 6vh, 58px)");
    expect(title["text-shadow"]).toBe("none");
    expect(island.width).toBe("min(832px, 82%)");
    expect(island.left).toBe("50%");
    expect(island.bottom).toBe("-112px");
    expect(island.transform).toBe("translateX(-50%)");
  });

  it("preserves compact-height, narrow-window and accessibility fallbacks without a second desktop override layer", () => {
    expect(rule(`${prefix} .floating-home-stage`, "(max-height: 760px)").height).toBe("clamp(260px, 40vh, 304px)");
    expect(rule(`${prefix} .floating-home-stage`, "(max-width: 760px)").height).toBe("auto");
    expect(rule(`${prefix} .floating-home-input-island`, "(max-width: 760px)").position).toBe("relative");
    expect(rule(`${prefix} .floating-home-input-island::before`, "(prefers-reduced-transparency: reduce), (prefers-contrast: more)").background).toBe("var(--floating-paper, var(--ui-bg))");
    expect(rule(`${prefix} .floating-home-page :is(button,textarea)`, "(prefers-reduced-motion: reduce)").transition).toBe("none");
  });

  it("matches the approved project filmstrip media proportions without inventing project data", () => {
    const cover = rule(`${prefix} .floating-home-page .suite-home-cover`);
    expect(cover.width).toBe("126px"); expect(cover.height).toBe("118px");
    expect(rule(`${prefix} .floating-home-page .dashboard-cover-copy strong`)["font-size"]).toBe("16px");
    const source = fs.readFileSync(path.join(root, "src/renderer/DashboardPage.tsx"), "utf8");
    expect(source).toContain("visibleProjects.map");
    expect(source).not.toContain("山海品牌企划");
  });
});
