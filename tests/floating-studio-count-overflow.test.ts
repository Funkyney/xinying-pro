import fs from "node:fs";
import path from "node:path";
import postcss from "postcss";
import { expect, it } from "vitest";

it("anchors the Studio count editor at the trigger's right edge and bounds its size without clipping the dock", () => {
  const css = postcss.parse(fs.readFileSync(path.resolve("src/renderer/floating-workbench.css"), "utf8"));
  const selector = ':root[data-ui="liquid"][data-shell="suite"][data-design="floating"] .floating-generation-count-disclosure > .generation-count-control';
  const values: Record<string, string> = {};
  css.walkRules(rule => { if (rule.selector === selector) rule.walkDecls(decl => { values[decl.prop] = decl.value; }); });
  expect(values.position).toBe("absolute"); expect(values.right).toBe("0"); expect(values.left).toBe("auto");
  expect(values.width).toBe("min(320px,calc(100vw - 180px))");
  expect(values["max-height"]).toBe("min(360px,calc(100dvh - 96px))"); expect(values.overflow).toBe("auto");
  // The established right inset plus a viewport-bounded width keeps either
  // a full or compact dock's disclosure within the viewport horizontally.
  for (const viewport of [375, 800, 1120, 1600]) {
    const popupWidth = Math.min(320, viewport - 180), triggerRight = viewport - 75;
    expect(triggerRight - popupWidth).toBeGreaterThanOrEqual(0); expect(triggerRight).toBeLessThan(viewport);
  }
});
