import fs from "node:fs";
import path from "node:path";
import postcss, { type Rule } from "postcss";
import { describe, expect, it } from "vitest";

const source = fs.readFileSync(path.resolve("src/renderer/floating-director.css"), "utf8");
const css = postcss.parse(source);
const root = ':root[data-ui="liquid"][data-shell="suite"][data-design="floating"]';
const baseRule = (suffix: string) => {
  const found = css.nodes.find(node => node.type === "rule" && node.selector === `${root} ${suffix}`);
  if (!found || found.type !== "rule") throw new Error(`Missing base rule: ${suffix}`);
  return found;
};
const declarations = (rule: Rule) => Object.fromEntries(rule.nodes.filter(node => node.type === "decl").map(node => [node.prop, node.value]));

describe("Floating Director measured visual refinement", () => {
  it("gives the one original controlled textarea a transparent, unframed editing plane", () => {
    expect(declarations(baseRule(".ai-director-page .ai-composer textarea"))).toMatchObject({
      background: "transparent", border: "0", "border-radius": "0", "box-shadow": "none",
      "min-height": "34px", "font-size": "15px", color: "var(--director-ink)",
    });
    expect(declarations(baseRule(".ai-director-page .ai-composer .ai-prompt-input"))).toMatchObject({
      background: "transparent", border: "0", "box-shadow": "none",
    });
  });

  it("keeps disabled text legible without removing the actual disabled attribute", () => {
    expect(declarations(baseRule(".ai-director-page .ai-composer textarea:disabled"))).toMatchObject({
      opacity: "1", "-webkit-text-fill-color": "var(--director-muted)",
    });
    expect(declarations(baseRule(".ai-director-page .ai-composer textarea::placeholder"))).toMatchObject({
      opacity: "1", color: "var(--director-muted)",
    });
    expect(declarations(baseRule(".ai-director-page .ai-agent-models .product-select-trigger[data-disabled]"))).toMatchObject({
      opacity: "1", color: "var(--director-dim)",
    });
    const prompt = fs.readFileSync(path.resolve("src/renderer/AiChatPromptInput.tsx"), "utf8");
    const page = fs.readFileSync(path.resolve("src/renderer/AiDirectorPage.tsx"), "utf8");
    expect(prompt).toContain("disabled={disabled}");
    expect(page).toContain("const homeQuickBlocked = homeQuick && !homeTargetReady;");
    expect(page).toContain("disabled={!detail || homeQuickBlocked} renderInput={renderAiAssistantInput}");
  });

  it("sizes the actual Liqui select trigger, not just its hidden native authority", () => {
    expect(declarations(baseRule(".ai-director-page .ai-agent-models .product-select-trigger"))).toMatchObject({
      "min-width": "0", "min-height": "28px", border: "0", background: "transparent", "box-shadow": "none",
    });
    expect(declarations(baseRule(".ai-director-page .ai-agent-models .product-select-trigger > .liqui-glass__content"))).toMatchObject({
      "min-width": "0", padding: "4px 6px", "font-size": "12px", color: "inherit",
    });
  });

  it("reserves space for send controls and wraps options from the real chat width", () => {
    expect(declarations(baseRule(".ai-director-page .ai-composer"))).toMatchObject({ container: "director-composer / inline-size" });
    expect(declarations(baseRule(".ai-director-page .ai-composer-toolbar"))).toMatchObject({
      display: "grid", "grid-template-columns": "minmax(0, 1fr) auto",
    });
    expect(declarations(baseRule(".ai-director-page .ai-composer-options"))).toMatchObject({ "flex-wrap": "wrap", "min-width": "0" });
    expect(css.nodes.some(node => node.type === "atrule" && node.name === "container" && node.params === "director-composer (max-width:680px)")).toBe(true);
  });

  it("restores the approved title scale and keeps all rules confined to the Floating design", () => {
    expect(declarations(baseRule(".ai-director-page .ai-chat-heading .ai-conversation-title-trigger"))).toMatchObject({ "font-size": "24px" });
    css.walkRules(rule => expect(rule.selector.startsWith(root)).toBe(true));
    expect(source).toContain("prefers-reduced-transparency");
    expect(source).toContain("prefers-reduced-motion");
    expect(source).toContain(":focus-visible");
    expect(source).not.toContain("!important");
  });
});
