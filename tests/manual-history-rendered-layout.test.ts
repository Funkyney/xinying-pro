// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import postcss, { type Container } from "postcss";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConversationHistory } from "../src/renderer/components/ConversationHistory";
import type { ConversationHistoryEntry, XinyingApi } from "../src/shared/contracts";

const renderer = path.resolve("src/renderer"), require = createRequire(import.meta.url);
// Follow real local module evaluation/import order. Component-imported CSS is
// included before main.tsx's explicit layers, exactly as in the product graph.
const sheets: Array<{ file: string; tree: postcss.Root }> = [], visited = new Set<string>();
const resolveLocal = (from: string, name: string) => [name, `${name}.tsx`, `${name}.ts`, `${name}.js`, `${name}/index.tsx`, `${name}/index.ts`]
  .map(candidate => path.resolve(path.dirname(from), candidate)).find(candidate => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
function collect(file: string) {
  if (visited.has(file)) return; visited.add(file);
  if (file.endsWith(".css")) {
    const tree = postcss.parse(fs.readFileSync(file, "utf8"));
    const imports: string[] = [];
    tree.walkAtRules("import", node => {
      const name = /^['"]([^'"]+)['"]/.exec(node.params)?.[1]; if (!name) throw Error(`Unknown CSS import: ${node.params}`);
      imports.push(name.startsWith(".") ? path.resolve(path.dirname(file), name) : require.resolve(name));
    });
    for (const dependency of imports) collect(dependency);
    sheets.push({ file, tree }); return;
  }
  const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  for (const node of source.statements) {
    if (!ts.isImportDeclaration(node) || node.importClause?.isTypeOnly || !ts.isStringLiteral(node.moduleSpecifier)) continue;
    const name = node.moduleSpecifier.text;
    if (!name.startsWith(".")) continue;
    const dependency = resolveLocal(file, name);
    if (dependency && /\.(?:[jt]sx?|css)$/.test(dependency)) collect(dependency);
  }
}
collect(path.join(renderer, "main.tsx"));

type Viewport = { width: number; height: number; containerWidth: number; theme: "light" | "dark" };
const mediaApplies = (query: string, viewport: Viewport, container = false) => query.split(",").some(part => {
  if (/print|prefers-reduced-motion:\s*reduce|prefers-reduced-transparency:\s*reduce|prefers-contrast:\s*more/.test(part)) return false;
  for (const [axis, value] of [["width", container ? viewport.containerWidth : viewport.width], ["height", viewport.height]] as const) {
    const maximum = new RegExp(`max-${axis}\\s*:\\s*(\\d+)px`).exec(part), minimum = new RegExp(`min-${axis}\\s*:\\s*(\\d+)px`).exec(part);
    if (maximum && value > Number(maximum[1]) || minimum && value < Number(minimum[1])) return false;
  }
  return true;
});
type FlatRule = { selector: string; declarations: string; file: string };
function flatten(container: Container, viewport: Viewport, file: string, parents: string[] = []): FlatRule[] {
  const result: FlatRule[] = [];
  container.each(node => {
    if (node.type === "rule") {
      const selectors = parents.length ? parents.flatMap(parent => node.selectors.map(child => child.includes("&") ? child.replaceAll("&", parent) : `${parent} ${child}`)) : node.selectors;
      const declarations = node.nodes.filter(child => child.type === "decl").map(child => child.toString()).join(";");
      if (declarations) result.push(...selectors.map(selector => ({ selector, declarations, file })));
      result.push(...flatten(node, viewport, file, selectors));
    } else if (node.type === "atrule" && node.nodes) {
      if (node.name === "media" && !mediaApplies(node.params, viewport)) return;
      if (node.name === "container" && (!node.params.startsWith("manual-workbench") || !mediaApplies(node.params, viewport, true))) return;
      if (node.name === "scope" && node.params.includes('data-theme="light"') && viewport.theme !== "light") return;
      if (["starting-style", "keyframes", "-webkit-keyframes", "font-face", "property", "theme"].includes(node.name)) return;
      result.push(...flatten(node, viewport, file, parents));
    }
  });
  return result;
}
const flattened = new Map<string, FlatRule[]>();
let host: HTMLDivElement, root: Root, sheet: HTMLStyleElement;
let rows: ConversationHistoryEntry[];
const history = vi.fn(), localHistory = vi.fn(), edit = vi.fn(), openLibrary = vi.fn();
const viewport = (theme: Viewport["theme"] = "light", width = 1440): Viewport => ({ theme, width, height: 920, containerWidth: width - 100 });
function applyStyles(view: Viewport, omitManual = false) {
  Object.assign(document.documentElement.dataset, { theme: view.theme, ui: "liquid", shell: "suite", design: "floating" });
  const key = JSON.stringify(view);
  if (!flattened.has(key)) flattened.set(key, sheets.flatMap(source => flatten(source.tree, view, source.file)));
  // JSDOM does not implement native nesting, media/container evaluation or
  // @scope. Project applicable real rules, preserving selectors and order.
  // No DOM dimensions/paint are claimed: Electron visual QA remains separate.
  const rules = flattened.get(key)!.filter(rule => !omitManual || !rule.file.endsWith("floating-manual-workbench.css"));
  sheet.textContent = rules.filter(rule => {
    if (rule.selector.includes("::")) return false;
    try { return document.documentElement.matches(rule.selector) || host.matches(rule.selector) || Boolean(host.querySelector(rule.selector)); }
    catch { return false; }
  }).map(rule => `${rule.selector}{${rule.declarations}}`).join("\n");
}
const row = (id: string, mediaKind: "image" | "video", poster = false, long = false): ConversationHistoryEntry => ({
  eventId: id, mediaKind, prompt: long ? "包含画面主体、服装、光线、动作与镜头限制的很长创作提示词。".repeat(60) : `提示词 ${id}`, status: "completed", createdAt: "2026-12-13T14:00:00Z",
  outputUrl: `https://fixture.invalid/${id}.${mediaKind === "image" ? "png" : "mp4"}`, previewUrl: poster ? `https://fixture.invalid/${id}-poster.jpg` : null,
  settings: { modelName: mediaKind === "image" ? "Seedream 5.5" : "Seedance 2.5 全能参考", duration: 30, aspectRatio: "16:9", resolution: "2K" },
  source: { remoteProjectId: "remote-fixture", sessionId: "session-fixture", eventId: id, prompt: `提示词 ${id}`, materials: [] }, editUnavailableReason: "",
});
const render = async (items: ConversationHistoryEntry[], view = viewport()) => {
  rows = items;
  await act(async () => root.render(h("div", { className: "studio-with-conversations" }, h("fieldset", { className: "studio-conversation-content" },
    h("div", { className: "studio-page", "data-layout": "manual" }, h("div", { className: "suite-studio-columns floating-studio-workspace" },
      h("aside", { className: "suite-studio-history" }, h(ConversationHistory, { projectId: "local-fixture", sessionId: "session-fixture", presentation: "strip", onEdit: edit, onOpenLibrary: openLibrary }))))))));
  applyStyles(view);
};
const cardList = () => [...host.querySelectorAll<HTMLElement>(".conversation-history-entry")];
const style = (node: Element) => window.getComputedStyle(node);
const expectAnchored = (node: Element) => {
  const value = style(node);
  expect(value.position).toBe("absolute");
  expect(value.inset === "0" || value.inset === "0px" || [value.top, value.right, value.bottom, value.left].every(side => side === "0px")).toBe(true);
  expect(value.width).toBe("100%"); expect(value.height).toBe("100%");
};
const expectNaturalCards = () => {
  const entries = host.querySelector(".conversation-history-entries")!;
  expect(style(entries).display).toBe("flex"); expect(style(entries).flexDirection).toBe("row"); expect(style(entries).overflowX).toBe("auto");
  for (const card of cardList()) {
    expect(style(card).flexBasis).toBe("238px"); expect(style(card).height).toBe("auto"); expect(style(card).maxHeight).toBe("none");
    const button = card.querySelector<HTMLButtonElement>(".manual-history-card-actions button")!;
    expect(button.disabled).toBe(false); expect(button.tabIndex).toBe(0); expect(style(button).display).not.toBe("none");
    expect(style(card.querySelector(".manual-history-card-actions")!).display).toBe("flex");
    act(() => button.focus()); expect(document.activeElement).toBe(button);
  }
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); vi.stubGlobal("IntersectionObserver", undefined); localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(() => { throw Error("Synthetic history layout test forbids real history, network, uploads or generation"); }));
  for (const mock of [history, localHistory, edit, openLibrary]) mock.mockReset();
  history.mockImplementation(async () => ({ sessionId: "session-fixture", entries: structuredClone(rows), hasMore: false, beforeEventId: null }));
  localHistory.mockResolvedValue({ sessionId: "session-fixture", entries: [], hasMore: false, beforeEventId: null });
  window.xinying = { platformProjects: { history, localHistory } } as unknown as XinyingApi;
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(); vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined); vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => undefined);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host); sheet = document.createElement("style"); document.head.append(sheet);
  Object.assign(document.documentElement.dataset, { ui: "liquid", shell: "suite", design: "floating", theme: "light" });
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); sheet.remove(); localStorage.clear();
  for (const name of ["ui", "shell", "design", "theme"]) delete document.documentElement.dataset[name];
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe("real manual history under the complete renderer stylesheet cascade", () => {
  it("includes the old suite column rule and demonstrates that the manual layer explicitly overrides it", async () => {
    await render([row("image", "image")]);
    expect(sheets.some(item => item.file.endsWith("suite-workbench.css"))).toBe(true);
    expect(sheets.some(item => item.file.endsWith("floating-manual-workbench.css"))).toBe(true);
    applyStyles(viewport(), true); expect(style(host.querySelector(".conversation-history-entries")!).flexDirection).toBe("column");
    applyStyles(viewport()); expectNaturalCards();
  });

  it.each(["light", "dark"] as const)("anchors a single image and leaves long-prompt re-edit controls reachable in %s", async theme => {
    const entry = row("image-long", "image", false, true); await render([entry], viewport(theme));
    expect(cardList()).toHaveLength(1); expectNaturalCards();
    expectAnchored(cardList()[0].querySelector(".conversation-history-cover > img")!);
    const caption = cardList()[0].querySelector(".floating-history-media-caption h3")!;
    expect(caption.getAttribute("title")).toBe(entry.prompt); expect(style(caption).overflow).toBe("hidden");
    const reedit = cardList()[0].querySelector<HTMLButtonElement>(".manual-history-card-actions button")!;
    await act(async () => reedit.click()); expect(edit).toHaveBeenCalledExactlyOnceWith(entry);
    expect(history).toHaveBeenCalledExactlyOnceWith("local-fixture", "session-fixture", undefined); expect(fetch).not.toHaveBeenCalled();
  });

  it.each([1440, 800, 430])("retains one horizontally flowing set of mixed cards with no fixed card height at %ipx", async width => {
    await render([row("image", "image", false, true), row("poster-video", "video", true), row("plain-video", "video")], viewport("light", width));
    expect(cardList()).toHaveLength(3); expect(host.querySelectorAll(".conversation-history-entries")).toHaveLength(1); expectNaturalCards();
    for (const media of host.querySelectorAll(".conversation-history-cover img,.conversation-history-cover video")) expectAnchored(media);
    expect(history).toHaveBeenCalledOnce(); expect(localHistory).toHaveBeenCalledOnce(); expect(edit).not.toHaveBeenCalled();
  });

  it.each([true, false])("anchors idle and hover video frames without changing the media source (poster=%s)", async poster => {
    const entry = row("video", "video", poster); await render([entry]);
    const card = cardList()[0], cover = card.querySelector(".conversation-history-cover")!;
    if (poster) expectAnchored(cover.querySelector("img")!);
    else { expectAnchored(cover.querySelector(".history-video-cover")!); expectAnchored(cover.querySelector("video")!); }
    await act(async () => card.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }))); applyStyles(viewport());
    const player = cover.querySelector<HTMLVideoElement>(".history-hover-video")!; expect(player).not.toBeNull(); expectAnchored(player);
    expect(player.src).toBe(entry.outputUrl); expect(player.muted).toBe(true); expect(player.loop).toBe(true);
    await act(async () => card.dispatchEvent(new MouseEvent("mouseout", { bubbles: true, relatedTarget: document.body }))); applyStyles(viewport());
    expect(cover.querySelector(".history-hover-video")).toBeNull(); expect(edit).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps closed record details hidden after layering, expands them in flow and closes them without losing the edit action", async () => {
    await render([row("image", "image", false, true)]); const card = cardList()[0];
    const details = card.querySelector<HTMLDetailsElement>(".floating-history-record-details")!;
    const content = details.querySelector(".conversation-history-entry-content")!, summary = details.querySelector<HTMLElement>(":scope > summary")!;
    expect(details.open).toBe(false); expect(style(content).display).toBe("none");
    act(() => { summary.focus(); details.open = true; }); applyStyles(viewport());
    expect(document.activeElement).toBe(summary); expect(style(content).display).not.toBe("none"); expect(style(content).position).toBe("static");
    expect(style(content).maxHeight).toBe("280px"); expect(style(content).overflow).toBe("auto");
    act(() => { details.open = false; }); applyStyles(viewport());
    expect(style(content).display).toBe("none"); expectNaturalCards(); expect(edit).not.toHaveBeenCalled();
  });
});
