import fs from "node:fs";
import path from "node:path";
import postcss from "postcss";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");
const prefix = ':root[data-ui="liquid"][data-shell="suite"][data-design="floating"]';
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8");
const studio = postcss.parse(read("src/renderer/floating-workbench.css"));
const results = postcss.parse(read("src/renderer/floating-results.css"));

function declaration(css: postcss.Root, selector: string, name: string, media?: string) {
  let value: string | undefined;
  css.walkRules(rule => {
    const query = rule.parent?.type === "atrule" ? (rule.parent as postcss.AtRule).params : undefined;
    if (rule.selector !== `${prefix} ${selector}` || query !== media) return;
    rule.walkDecls(name, decl => { value = decl.value; });
  });
  return value;
}

describe("approved Floating Studio media-stage composition", () => {
  it("puts the existing dock between the actual stage and versions rather than below a stack of record cards", () => {
    expect(declaration(studio, ".suite-studio-columns.floating-studio-workspace", "display")).toBe("grid");
    expect(declaration(studio, ".suite-studio-columns.floating-studio-workspace", "grid-template-areas")).toBe('"notices" "stage" "dock" "versions" "filmstrip" "load"');
    expect(declaration(studio, ".floating-studio-workspace > .suite-studio-creation", "grid-area")).toBe("dock");
    expect(declaration(studio, ".floating-studio-workspace > .suite-studio-creation", "width")).toBe("min(1080px,86%)");
    expect(declaration(studio, ".floating-studio-workspace > .suite-studio-creation", "margin")).toBe("-46px auto 0");
    expect(declaration(studio, ".floating-history-main .conversation-history-cover", "height")).toBe("clamp(300px,54vh,580px)");
    expect(declaration(studio, ".floating-history-versions-heading", "grid-area")).toBe("versions");
    expect(declaration(studio, ".floating-history-filmstrip", "grid-area")).toBe("filmstrip");
  });

  it("keeps the native controlled prompt expandable and preserves closed-history and in-flight areas", () => {
    expect(declaration(studio, ".floating-studio-dock textarea.studio-prompt-input", "resize")).toBe("vertical");
    expect(declaration(studio, ".floating-studio-dock textarea.studio-prompt-input", "max-height")).toBe("260px");
    expect(declaration(studio, ".floating-studio-dock textarea.studio-prompt-input", "height")).toBe("50px");
    expect(declaration(studio, ".floating-studio-dock textarea.studio-prompt-input", "min-height")).toBe("50px");
    // Two complete 14px × 1.7 lines plus the two 1px vertical paddings.
    expect(50).toBeGreaterThanOrEqual(14 * 1.7 * 2 + 2);
    expect(declaration(studio, ".floating-studio-dock textarea.studio-prompt-input", "field-sizing")).toBe("fixed");
    expect(declaration(studio, ".floating-history-stage-content[hidden]", "display")).toBe("none");
    expect(declaration(studio, ".floating-history-loading-stage", "min-height")).toBe("clamp(300px,54vh,580px)");
    expect(declaration(studio, ".floating-history-filmstrip .conversation-history-cover", "width")).toBe("120px");
    expect(declaration(studio, ".floating-history-filmstrip .conversation-history-cover", "height")).toBe("64px");
  });

  it("matches the reviewed stage offset and compact dock without constraining the entire editor's height", () => {
    expect(declaration(studio, ".studio-page", "gap")).toBe("20px");
    expect(declaration(studio, ".floating-studio-dock", "padding")).toBe("8px 20px");
    expect(declaration(studio, '.floating-studio-tabs [role="tablist"]', "height")).toBe("28px");
    expect(declaration(studio, ".floating-studio-dock", "height")).toBeUndefined();
    expect(declaration(studio, ".floating-studio-dock > .studio-prompt-actions > .button.primary", "width")).toBe("204px");
    expect(declaration(studio, ".floating-studio-dock > .studio-prompt-actions > .button.primary", "max-width")).toBe("100%");
    expect(declaration(studio, ".floating-studio-dock .prompt-footer", "display")).toBe("flex");
  });

  it("keeps errors discoverable without moving the media stage and only enlarges the main preview affordance", () => {
    expect(declaration(studio, ".floating-history-notices", "position")).toBe("absolute");
    expect(declaration(studio, ".floating-history-notice-disclosure > div", "max-height")).toBe("min(340px,48vh)");
    expect(declaration(studio, ".floating-history-closed", "min-height")).toBe("clamp(300px,54vh,580px)");
    expect(declaration(studio, ".floating-history-stage .conversation-history-empty", "min-height")).toBe("clamp(300px,54vh,580px)");
    expect(declaration(studio, ".floating-history-main .history-view-hint", "width")).toBe("64px");
    expect(declaration(studio, ".floating-history-main .history-view-hint", "height")).toBe("64px");
    expect(declaration(studio, ".floating-history-filmstrip .history-view-hint", "width")).toBeUndefined();
    const source = read("src/renderer/components/ConversationHistory.tsx");
    expect(source).toContain('className="floating-history-notice-disclosure"');
    expect(source).toContain('className="button ghost" disabled={disabled} onClick={() => void load()}>重新刷新');
    expect(source).toContain('<details><summary>查看原因</summary>');
  });

  it("collapses only the manual count label while recovery, validation and submission state stay outside its disclosure", () => {
    const source = read("src/renderer/components/ManualGenerationSubmission.tsx");
    const labelMatch = /<details\b[^>]*className="floating-generation-count-disclosure"/.exec(source);
    const labelStart = labelMatch?.index ?? -1;
    const labelEnd = source.indexOf('</details>', labelStart);
    const recovery = source.indexOf('className="manual-submission-recovery"');
    const validation = source.indexOf('className="manual-submission-status"');
    expect(labelStart).toBeGreaterThan(0); expect(recovery).toBeGreaterThan(labelEnd); expect(validation).toBeGreaterThan(labelEnd);
    expect([...source.matchAll(/aria-label="生成条数"/g)]).toHaveLength(1);
    expect(source).toContain('disabled={busy || Boolean(intent)}');
    expect(declaration(studio, ".floating-studio-dock > .floating-generation-count-disclosure", "position")).toBe("absolute");
  });
});

describe("approved Floating result-library composition", () => {
  it("uses the board's single filter line and media-first cards without hard-coding three columns", () => {
    expect(declaration(results, ".floating-results-filters", "grid-template-columns")).toBe("auto minmax(0,1fr) auto auto");
    expect(declaration(results, ".result-grid", "gap")).toBe("28px 24px");
    expect(declaration(results, ".result-grid", "grid-template-columns")).toBeUndefined();
    expect(declaration(results, ".result-card", "background")).toBe("transparent");
    expect(declaration(results, ".floating-results-filters > .result-review-toolbar.panel", "background")).toBe("none");
    expect(declaration(results, ".result-card .result-preview", "aspect-ratio")).toBe("1.9");
    expect(declaration(results, ".result-card .result-kind", "right")).toBe("auto");
    expect(declaration(results, ".floating-results-options-content", "overflow")).toBe("auto");
    expect(declaration(results, ".floating-result-card-tools > div", "max-height")).toBe("320px");
    expect(declaration(results, ".floating-result-meta", "font-size")).toBe("12px");
    expect(declaration(results, ".results-page .page-heading h1", "font-size")).toBe("32px");
    expect(declaration(results, ".result-body > div:first-child strong", "font-size")).toBe("16px");
    expect(declaration(results, ".result-body > div:first-child strong", "font-weight")).toBe("450");
    expect(declaration(results, ".floating-result-meta span", "font-size")).toBe("inherit");
    expect(declaration(results, ".floating-result-meta span", "color")).toBe("inherit");
  });

  it("retains actual dimensions, filters, original download and upgrade controls with no invented timing", () => {
    const app = read("src/renderer/App.tsx");
    const owner = app.slice(app.indexOf("function ResultsPage("), app.indexOf("function ResultsPage(") + 60000);
    expect(owner).toContain('<ResultQualityBadges result={result}');
    expect(owner).toContain('className="floating-results-sort" title="最新生成在前；保留现有官方时间与本机回执排序"');
    expect(owner).toContain('<DraftUpgradeButton source={resultDraftSource(result)} />');
    expect(owner).toContain('window.xinying.results.download(result.id)');
    expect(owner).toContain('<ResultCardTools>');
    expect(read("src/renderer/components/ResultCardTools.tsx")).toContain('className="floating-result-card-tools"');
    expect(owner).toContain('title="仅修改 Pro 本地标记，不改变官网收藏"');
    expect(owner).not.toContain('setCardWidth(466)');
  });

  it("does not let compact windows inherit an unbounded desktop popover width", () => {
    expect(declaration(results, ".floating-results-options-content", "width")).toBe("min(410px,calc(100vw - 146px))");
    expect(declaration(results, ".floating-results-filters", "grid-template-columns", "(max-width:800px)")).toBe("minmax(0,1fr) auto");
    expect(declaration(studio, ".floating-studio-workspace > .suite-studio-creation", "width", "(max-width:800px)")).toBe("calc(100% - 16px)");
  });
});
