import fs from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";
import postcss, { type Container } from "postcss";
import { describe, expect, it } from "vitest";

const renderer = path.resolve(import.meta.dirname, "../src/renderer");
const read = (file: string) => fs.readFileSync(path.join(renderer, file), "utf8");
const legacy = read("ios27-shell.css");
const foundation = read("liquid-foundation.css");
const directorLegacy = read("ai-director.css");
const harness = read("harness-glass-theme.css");
const director = read("liquid-director.css");

// jsdom has no media-query/layout engine. Project only the actual desktop
// width rules into a single CSS sheet, preserving source order and selector
// specificity. This checks CSS cascade, not native geometry or GPU painting.
function desktopCss(source: string, width = 1440) {
  const output: string[] = [];
  const visit = (container: Container) => container.each(node => {
    if (node.type === "rule") output.push(node.toString());
    else if (node.type === "atrule" && node.name === "media") {
      if (/prefers-|hover:|pointer:|print/.test(node.params)) return;
      const min = /min-width\s*:\s*(\d+)px/.exec(node.params);
      const max = /max-width\s*:\s*(\d+)px/.exec(node.params);
      if ((!min || width >= Number(min[1])) && (!max || width <= Number(max[1]))) visit(node);
    }
  });
  visit(postcss.parse(source));
  return output.join("\n");
}

const dashboardMarkup = `<div class="app-shell app-shell-dashboard"><main class="main-content"><div class="page-content page-content-dashboard"><div class="dashboard-page"><section class="dashboard-feature"><div class="hero-artboard"><header class="hero-brand"><img class="hero-brand-logo" alt="标志"><h1>/DEASWork <span>PRO</span></h1><p class="hero-tagline">心之所影，自在其中。</p></header><div class="hero-visual"><img alt=""></div><div class="hero-copy"><h2>平台介绍</h2><p><span>下一部作品，从一句话开始。</span><span>带上你的图片与想法。</span></p></div></div></section><section class="dashboard-spaces"></section></div></div></main></div>`;

function fixture(theme: "light" | "dark", enhanced = true, width = 1440, markup = dashboardMarkup) {
  // jsdom does not compute var() inside background shorthands. Only this
  // globally fixed theme token is substituted; selectors/source order remain
  // untouched, so compound legacy selectors still participate in the cascade.
  const current = desktopCss(foundation, width).replaceAll("var(--ui-bg)", theme === "light" ? "#fbfbfd" : "#111317");
  const dom = new JSDOM(`<html data-ui="liquid" data-theme="${theme}"><head><style>${desktopCss(legacy, width)}</style>${enhanced ? `<style>${current}</style>` : ""}</head><body>${markup}</body></html>`);
  const element = (selector: string) => dom.window.document.querySelector<HTMLElement>(selector)!;
  const style = (selector: string) => dom.window.getComputedStyle(element(selector));
  return { dom, element, style };
}

describe.each(["light", "dark"] as const)("Liquid overview cascade in %s theme", theme => {
  it("establishes the legacy black-canvas regression fixture before the new layer", () => {
    const f = fixture(theme, false);
    for (const selector of [".app-shell.app-shell-dashboard", ".page-content.page-content-dashboard", ".dashboard-feature", ".hero-artboard"]) {
      expect(f.style(selector).backgroundColor).toBe("rgb(0, 0, 0)");
    }
    expect(f.style(".dashboard-feature .hero-visual img").filter).toBe("none");
    expect(f.style(".dashboard-feature .hero-visual img").mixBlendMode).toBe("normal");
    f.dom.window.close();
  });

  it.each([1280, 1440])("overrides the compound legacy canvas selectors at %dpx", width => {
    const f = fixture(theme, true, width);
    expect(f.style(":root").getPropertyValue("--ui-bg").trim()).toBe(theme === "light" ? "#fbfbfd" : "#111317");
    expect(f.style(".app-shell.app-shell-dashboard").backgroundColor).toBe(theme === "light" ? "rgb(251, 251, 253)" : "rgb(17, 19, 23)");
    expect(f.style(".page-content.page-content-dashboard").backgroundColor).toBe(theme === "light" ? "rgb(251, 251, 253)" : "rgb(17, 19, 23)");
    expect(f.style(".page-content.page-content-dashboard").colorScheme).not.toBe("dark");
    for (const selector of [".dashboard-page", ".dashboard-feature", ".hero-artboard", ".dashboard-feature .hero-visual", ".dashboard-spaces"]) {
      expect(f.style(selector).backgroundColor).toBe("rgba(0, 0, 0, 0)");
    }
    f.dom.window.close();
  });

  it("overrides the legacy white first span without flattening the secondary-copy hierarchy", () => {
    const f = fixture(theme);
    expect(f.style(".dashboard-feature h1").color).toBe("var(--ui-ink)");
    expect(f.style(".dashboard-feature h1 span").color).toBe("var(--ui-muted)");
    expect(f.style(".dashboard-feature .hero-tagline").color).toBe("var(--ui-muted)");
    expect(f.style(".dashboard-feature .hero-copy h2").color).toBe("var(--ui-ink)");
    expect(f.style(".dashboard-feature .hero-copy p").color).toBe("var(--ui-muted)");
    expect(f.style(".dashboard-feature .hero-copy p span:first-child").color).toBe("var(--ui-ink)");
    f.dom.window.close();
  });

  it("wins the actual legacy theme-qualified image filter and blending rules", () => {
    const f = fixture(theme);
    const image = f.style(".dashboard-feature .hero-visual img");
    expect(image.filter).toBe(theme === "light" ? "grayscale(1) invert(1)" : "grayscale(1)");
    expect(image.mixBlendMode).toBe(theme === "light" ? "multiply" : "screen");
    expect(image.objectFit).toBe("contain");
    expect(f.style(".hero-brand-logo").filter).toBe("grayscale(1)");
    f.dom.window.close();
  });
});

describe("Liquid transcript width regression", () => {
  it.each(["light", "dark"] as const)("does not retain full message width in addition to a left margin: %s", theme => {
    const markup = `<section class="ai-director-page"><div class="ai-messages"><article class="ai-message ai-message-user"><div class="ai-message-content">${"长消息内容".repeat(100)}</div></article></div></section>`;
    const f = fixture(theme, true, 1440, markup);
    const sheet = f.dom.window.document.createElement("style");
    sheet.textContent = [directorLegacy, harness].map(css => desktopCss(css)).join("\n");
    f.dom.window.document.head.append(sheet);
    expect(f.style(".ai-message.ai-message-user").width).toBe("100%");
    sheet.textContent += `\n${desktopCss(director)}`;
    const message = f.style(".ai-message.ai-message-user");
    expect(message.width).toBe("auto");
    // clamp geometry is not implemented by jsdom; check the real declaration
    // alongside the winning computed width, leaving native overflow to UI QA.
    const latest = postcss.parse(director);
    let width = "", margin = "";
    latest.walkRules(rule => {
      if (rule.selector !== ".ai-director-page .ai-message.ai-message-user") return;
      rule.walkDecls("width", declaration => { width = declaration.value; });
      rule.walkDecls("margin-left", declaration => { margin = declaration.value; });
    });
    expect(width).toBe("auto");
    expect(margin).toBe("clamp(20px, 6%, 72px)");
    f.dom.window.close();
  });

  it("keeps the new desktop foundation after the legacy layers in the real entrypoint", () => {
    const entry = read("main.tsx");
    expect(entry.indexOf('import "./liquid-foundation.css"')).toBeGreaterThan(entry.indexOf('import "./ios27-shell.css"'));
    expect(entry.indexOf('import "./liquid-director.css"')).toBeGreaterThan(entry.indexOf('import "./harness-glass-theme.css"'));
    expect(entry.indexOf('import "./mobile-iphone.css"')).toBeGreaterThan(entry.indexOf('import "./liquid-director.css"'));
  });
});
