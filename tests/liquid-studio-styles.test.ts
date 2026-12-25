// @vitest-environment jsdom

import fs from "node:fs";
import path from "node:path";
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import postcss, { type AtRule, type Rule } from "postcss";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReferenceBoard } from "../src/renderer/components/ReferenceBoard";
import { StudioParameters } from "../src/renderer/components/StudioParameters";
import type { PlatformPortrait, Project, ReferenceAsset, XinyingApi } from "../src/shared/contracts";
import { projectDraft, type ProjectDraft } from "../src/shared/project-draft";

const main = fs.readFileSync(path.resolve("src/renderer/main.tsx"), "utf8");
const importedStyles = [...main.matchAll(/import "\.\/(.+\.css)";/g)].map(match => match[1]);
const styles = importedStyles.map(file => ({ file, tree: postcss.parse(fs.readFileSync(path.resolve("src/renderer", file), "utf8")) }));
const studio = styles.find(source => source.file === "liquid-studio.css")!.tree;
const foundation = styles.find(source => source.file === "liquid-foundation.css")!.tree;
const project: Project = {
  id: "local", name: "Fixture", description: "", prompt: "保留的提示词", modelName: "Seedance 2.5 全能参考",
  platformUrl: "", platformWorkspaceId: "space", platformProjectId: "project", mode: "reference-to-video",
  aspectRatio: "16:9", duration: 5, resolution: "1080p", audioEnabled: true, networkEnabled: true,
  videoFormat: "mov", portraitIds: [], materialOrder: [], status: "draft", createdAt: "", updatedAt: "",
};
const asset = (id: string, mimeType: string): ReferenceAsset => ({
  id, projectId: project.id, sourceSharedMediaId: null, name: `${id}.${mimeType.startsWith("audio") ? "wav" : "png"}`,
  filePath: id, mimeType, fileSize: 100, position: 0, role: "scene", sha256: id, createdAt: "",
});
const assets = [asset("audio", "audio/wav"), asset("image", "image/png")];
const portrait: PlatformPortrait = {
  id: "portrait", displayName: "已授权角色", previewUrl: "https://fixture.invalid/portrait.png",
  platformAssetId: "official-portrait", workspaceId: "space", ownerType: "personal", mediaKind: "image",
  sortOrder: 0, deleteSortOrder: null, canDelete: false, available: true, lastSeenAt: "",
};
let host: HTMLDivElement;
let root: Root;
let sheet: HTMLStyleElement;
let change: ReturnType<typeof vi.fn>;
let onRole: ReturnType<typeof vi.fn>;
let onAdd: ReturnType<typeof vi.fn>;
let onReplace: ReturnType<typeof vi.fn>;
let onRemove: ReturnType<typeof vi.fn>;
let capabilities: ReturnType<typeof vi.fn>;

// JSDOM does not evaluate media queries, @scope or custom-property inheritance.
// Project the actual imported source's applicable 1280px desktop declarations,
// retaining selectors/source order and resolving only the real foundation tokens.
// Scope proximity and native paint/animation are verified separately in Electron;
// the Liquid rules use stronger selectors than the legacy scoped colour rules.
function applicable(rule: Rule, theme: string) {
  for (let current = rule.parent; current; current = current.parent) {
    if (current.type !== "atrule") continue;
    const at = current as AtRule;
    if (at.name === "starting-style" || at.name.endsWith("keyframes")) return false;
    if (at.name === "scope" && at.params.includes('data-theme="light"') && theme !== "light") return false;
    if (at.name !== "media") continue;
    if (!at.params.split(",").some(query => {
      if (/prefers-reduced-|prefers-contrast|hover\s*:|pointer\s*:/.test(query)) return false;
      const maximum = query.match(/max-width\s*:\s*(\d+)px/);
      const minimum = query.match(/min-width\s*:\s*(\d+)px/);
      return (!maximum || 1280 <= Number(maximum[1])) && (!minimum || 1280 >= Number(minimum[1]));
    })) return false;
  }
  return true;
}

// Only an explicit leading :root compound can disqualify a selector. Scan the
// complete compound so nested :is/:not/:has and quoted attribute values retain
// their meaning. Unknown/escaped/commented syntax falls back to the full query.
function leadingRootCompound(selector: string): string | null {
  const branch = selector.trim();
  if (!branch.startsWith(":root") || branch.includes("\\") || branch.includes("/*")) return null;
  const next = branch[5];
  if (next && !"[.#: >+~|\t\r\n\f".includes(next)) return null;
  let brackets = 0, parentheses = 0, quote = "";
  for (let index = 0; index < branch.length; index++) {
    const character = branch[index];
    if (quote) { if (character === quote) quote = ""; continue; }
    if (character === '"' || character === "'") { quote = character; continue; }
    if (character === "[") brackets++;
    else if (character === "]") brackets--;
    else if (!brackets && character === "(") parentheses++;
    else if (!brackets && character === ")") parentheses--;
    else if (!brackets && !parentheses && " >+~|\t\r\n\f".includes(character)) return branch.slice(0, index);
    if (brackets < 0 || parentheses < 0) return null;
  }
  return brackets || parentheses || quote ? null : branch;
}

function rootPredicatesAllow(selector: string, cache: Map<string, boolean>) {
  return postcss.list.comma(selector).some(branch => {
    const compound = leadingRootCompound(branch);
    if (!compound) return true;
    const cached = cache.get(compound);
    if (cached !== undefined) return cached;
    try {
      const matches = document.documentElement.matches(compound);
      cache.set(compound, matches);
      return matches;
    } catch { return true; }
  });
}

function applySourceStyles(theme: "light" | "dark") {
  document.documentElement.dataset.theme = theme;
  const tokens: Record<string, string> = {};
  foundation.walkRules(rule => {
    if (rule.parent?.type !== "root" || !document.documentElement.matches(rule.selector)) return;
    rule.walkDecls(declaration => { if (declaration.prop.startsWith("--")) tokens[declaration.prop] = declaration.value; });
  });
  const resolve = (value: string) => {
    for (let count = 0; count < 10; count++) {
      const next = value.replace(/var\((--[\w-]+)\)/g, (original, name: string) => tokens[name] ?? original);
      if (next === value) break;
      value = next;
    }
    return value;
  };
  const elements = [...host.querySelectorAll("*")];
  const selectorMatches = new Map<string, boolean>();
  const rootMatches = new Map<string, boolean>();
  const matchesFixture = (selector: string) => {
    const cached = selectorMatches.get(selector);
    if (cached !== undefined) return cached;
    let matches = false;
    try {
      // One scoped query preserves the original descendant-only projection
      // without scanning every fixture element for every imported CSS rule.
      // Keep element.matches semantics for any future element-relative :scope.
      if (rootPredicatesAllow(selector, rootMatches)) {
        matches = selector.includes(":scope")
          ? elements.some(element => element.matches(selector))
          : host.querySelector(selector) !== null;
      }
    } catch { /* Unsupported pseudo syntax cannot match this fixture. */ }
    selectorMatches.set(selector, matches);
    return matches;
  };
  const projected: string[] = [];
  for (const source of styles) source.tree.walkRules(rule => {
    if (!applicable(rule, theme)) return;
    if (!matchesFixture(rule.selector)) return;
    const copy = rule.clone();
    copy.walkDecls(declaration => { declaration.value = resolve(declaration.value); });
    projected.push(copy.toString());
  });
  sheet.textContent = projected.join("\n");
}

function Harness() {
  const [value, setValue] = useState<ProjectDraft>(projectDraft(project));
  const common = {
    onAdd, onBatchReplace: vi.fn(), onReorder: vi.fn(), onRole, onReplace,
    onAuthorize: vi.fn(), onRemove, onRemovePortrait: vi.fn(), authorizationStates: {},
    materialLimits: { maxTotal: 1, image: 1, video: 0, audio: 1, maxVideoDurationSeconds: 0, maxAudioDurationSeconds: 10 },
  };
  return createElement("div", { className: "studio-page" },
    createElement(ReferenceBoard, { ...common, assets, portraits: [portrait], materialOrder: ["reference:audio", "reference:image", "portrait:portrait"] }),
    createElement(ReferenceBoard, { ...common, assets: [], portraits: [], materialOrder: [] }),
    createElement(StudioParameters, {
      value, project, onModelChange: vi.fn(), onChange: patch => {
        change(patch); setValue(current => ({ ...current, ...patch }));
      },
    }),
    createElement("div", { className: "studio-disclosure-body", hidden: true }, "保持收拢"),
  );
}

const find = <T extends Element = HTMLElement>(selector: string) => host.querySelector<T>(selector)!;
const tab = (title: string) => [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(button => button.textContent === title)!;
const duration = () => [...host.querySelectorAll("label")].find(label => label.firstChild?.textContent === "时长")!.querySelector("select")!;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.documentElement.dataset.ui = "liquid";
  change = vi.fn(); onRole = vi.fn(); onAdd = vi.fn(); onReplace = vi.fn(); onRemove = vi.fn();
  capabilities = vi.fn().mockRejectedValue(Error("Offline fixture"));
  window.xinying = { generationCapabilities: capabilities, references: { mediaUrl: (file: string) => `https://fixture.invalid/${file}` } } as unknown as XinyingApi;
  host = document.createElement("div"); document.body.append(host);
  sheet = document.createElement("style"); document.head.append(sheet);
  root = createRoot(host);
  act(() => root.render(createElement(Harness)));
});

afterEach(() => {
  act(() => root.unmount()); host.remove(); sheet.remove();
  delete document.documentElement.dataset.ui; delete document.documentElement.dataset.theme;
  vi.unstubAllGlobals();
});

describe("Liquid workbench presentation and existing controls", () => {
  it("short-circuits only complete, explicitly nonmatching root predicates", () => {
    const cache = new Map<string, boolean>();
    expect(leadingRootCompound(':root:is([data-ui="other"], [data-ui="liquid"]) .studio-page'))
      .toBe(':root:is([data-ui="other"], [data-ui="liquid"])');
    expect(leadingRootCompound(':root[data-note="a > b"] .studio-page')).toBe(':root[data-note="a > b"]');
    expect(leadingRootCompound(':is(:root[data-ui="other"], .studio-page)')).toBeNull();
    expect(leadingRootCompound(':root[data-note="escaped\\ value"] .studio-page')).toBeNull();
    expect(rootPredicatesAllow(':root[data-ui="other"] .studio-page', cache)).toBe(false);
    expect(rootPredicatesAllow(':root:is([data-ui="other"], [data-ui="liquid"]) .studio-page', cache)).toBe(true);
    expect(rootPredicatesAllow(':root[data-ui="other"] .studio-page, .studio-page', cache)).toBe(true);
    expect(rootPredicatesAllow(':root[data-ui="other"] .studio-page, :is(:root, .studio-page)', cache)).toBe(true);
  });

  it("loads the workbench presentation after legacy styles and the shared foundation", () => {
    const index = importedStyles.indexOf("liquid-studio.css");
    for (const file of ["styles.css", "theme-light.css", "studio-layout.css", "harness-glass-theme.css", "liquid-foundation.css"]) {
      expect(index).toBeGreaterThan(importedStyles.indexOf(file));
    }
    expect(importedStyles).not.toContain("liquid-glass.css");
  });

  it.each([
    { theme: "light" as const, ink: "rgb(40, 45, 53)", muted: "rgb(105, 115, 131)", raised: "rgb(239, 241, 245)", panel: "rgb(247, 248, 250)", accent: "rgb(20, 125, 244)", soft: "rgb(229, 238, 251)" },
    { theme: "dark" as const, ink: "rgb(230, 234, 242)", muted: "rgb(161, 173, 191)", raised: "rgb(34, 40, 49)", panel: "rgb(24, 28, 35)", accent: "rgb(125, 181, 255)", soft: "rgb(35, 54, 79)" },
  ])("overrides old gold/purple material and model layers in $theme", expected => {
    applySourceStyles(expected.theme);
    const counter = find(".material-limit-counter:not(.over)");
    expect(getComputedStyle(counter).backgroundColor).toBe(expected.raised);
    expect(getComputedStyle(counter.querySelector("strong")!).color).toBe(expected.ink);
    expect(getComputedStyle(find(".media-role-chip")).color).toBe(expected.muted);
    expect(getComputedStyle(find(".media-role-chip")).backgroundColor).toBe(expected.raised);
    expect(getComputedStyle(find(".empty-drop")).color).toBe(expected.accent);
    expect(getComputedStyle(find(".empty-drop")).backgroundColor).toBe(expected.panel);
    expect(getComputedStyle(find(".model-choice.active")).color).toBe(expected.ink);
    expect(getComputedStyle(find(".model-choice.active")).backgroundColor).toBe(expected.soft);
    expect(getComputedStyle(find(".form-grid label")).color).toBe(expected.muted);
    expect(getComputedStyle(find(".reference-card")).boxShadow).toBe("none");
  });

  it.each([
    ["light", "rgb(184, 50, 73)"], ["dark", "rgb(255, 139, 152)"],
  ] as const)("retains red exceeded-limit feedback and green authorization in %s", (theme, danger) => {
    applySourceStyles(theme);
    const over = find(".material-limit-counter.over");
    expect(over.textContent).toContain("3 / 1");
    expect(getComputedStyle(over).borderTopColor).toBe(danger);
    expect(getComputedStyle(over.querySelector("strong")!).color).toBe(danger);
    expect(find(".authorized-material-badge").textContent).toBe("已授权");
    expect(getComputedStyle(find(".authorized-material-badge")).backgroundColor).toBe("rgba(18, 79, 57, 0.86)");
    let portraitBorder = "";
    studio.walkRules(rule => {
      if (rule.selector.endsWith(" .portrait-reference-card")) rule.walkDecls("border-color", declaration => { portraitBorder = declaration.value; });
    });
    expect(portraitBorder).toContain("var(--green)");
  });

  it.each(["light", "dark"] as const)("uses a neutral audio surface without removing the native player in %s", theme => {
    applySourceStyles(theme);
    const preview = getComputedStyle(find(".audio-reference-preview"));
    expect(preview.backgroundImage).toBe("none");
    expect(preview.backgroundColor).toBe(theme === "light" ? "rgb(239, 241, 245)" : "rgb(34, 40, 49)");
    expect(preview.color).toBe(theme === "light" ? "rgb(20, 125, 244)" : "rgb(125, 181, 255)");
    const audio = find<HTMLAudioElement>(".audio-reference-preview audio");
    expect(audio.controls).toBe(true); expect(audio.preload).toBe("metadata");
    expect(audio.src).toBe("https://fixture.invalid/audio");
  });

  it("does not override hidden semantics or block native material controls and callbacks", () => {
    applySourceStyles("light");
    const blocked = new Set(["display", "visibility", "pointer-events", "content-visibility"]);
    studio.walkDecls(declaration => expect(blocked.has(declaration.prop)).toBe(false));
    expect(getComputedStyle(find(".studio-disclosure-body[hidden]")).display).toBe("none");
    const advanced = find<HTMLElement>(".studio-advanced-panel");
    expect(advanced.hidden).toBe(true); expect(getComputedStyle(advanced).display).toBe("none");
    const hiddenRules: string[] = [];
    styles.find(source => source.file === "studio-layout.css")!.tree.walkRules(rule => {
      if (rule.selector !== ".studio-disclosure-body[hidden], .studio-parameter-panel[hidden]") return;
      rule.walkDecls("display", declaration => { hiddenRules.push(declaration.value); });
    });
    expect(hiddenRules).toEqual(["none"]);
    const select = find<HTMLSelectElement>(".reference-meta select");
    act(() => { select.value = "product"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(onRole).toHaveBeenCalledExactlyOnceWith("image", "product");
    act(() => find<HTMLButtonElement>(".empty-drop").click()); expect(onAdd).toHaveBeenCalledOnce();
    act(() => find<HTMLButtonElement>('.reference-card button[title="替换但保留编号"]').click());
    expect(onReplace).toHaveBeenCalledExactlyOnceWith("audio");
    act(() => find<HTMLButtonElement>('.reference-card button[title="从当前项目删除这项参考素材"]').click());
    expect(onRemove).toHaveBeenCalledExactlyOnceWith("audio");
  });

  describe("one live workbench already displaying its initial light theme", () => {
    beforeEach(() => { applySourceStyles("light"); });
    it("retains actual parameter onChange, tab state and a changed draft across a theme switch", () => {
      act(() => { duration().value = "12"; duration().dispatchEvent(new Event("change", { bubbles: true })); });
      expect(change).toHaveBeenCalledExactlyOnceWith({ duration: 12 });
      act(() => tab("高级选项").click()); applySourceStyles("dark");
      expect(find<HTMLElement>(".studio-advanced-panel").hidden).toBe(false);
      expect(find<HTMLElement>(".studio-model-panel").hidden).toBe(true);
      // JSDOM incorrectly lets the later .studio-model-panel display:grid win
      // over the original, stronger .studio-parameter-panel[hidden] rule. Assert
      // the real hidden state here; native visibility stays an Electron QA item.
      const network = [...host.querySelectorAll(".switch-row")].find(row => row.querySelector("strong")?.textContent === "联网搜索")!.querySelector<HTMLInputElement>("input")!;
      expect(network.disabled).toBe(false); expect(network.checked).toBe(true);
      act(() => network.click()); expect(change).toHaveBeenLastCalledWith({ networkEnabled: false });
      act(() => tab("模型").click());
      expect(duration().value).toBe("12");
      expect(find<HTMLElement>(".studio-model-panel").hidden).toBe(false);
      expect(capabilities).not.toHaveBeenCalled();
    });
  });
});
