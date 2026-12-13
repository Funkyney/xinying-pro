// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import fs from "node:fs";
import path from "node:path";
import postcss from "postcss";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FloatingStudioDock, FloatingStudioDockPanel } from "../src/renderer/FloatingStudioDock";
import { StudioParameters } from "../src/renderer/components/StudioParameters";
import { ConversationHistory } from "../src/renderer/components/ConversationHistory";
import type { ConversationHistoryEntry, Project, XinyingApi } from "../src/shared/contracts";

const project: Project = { id: "manual-project", name: "真实项目", description: "", prompt: "原提示词", modelName: "Seedance 2.5 全能参考",
  platformUrl: "", platformWorkspaceId: "space", platformProjectId: "catalog", mode: "reference-to-video", aspectRatio: "1:1",
  duration: 8, resolution: "1080p", audioEnabled: true, networkEnabled: true, videoFormat: "mov", portraitIds: ["portrait-a"],
  materialOrder: ["image-a", "audio-b"], status: "draft", createdAt: "", updatedAt: "" };
const row = (id: string): ConversationHistoryEntry => ({ eventId: id, prompt: `生成记录 ${id}`, status: "completed", createdAt: "",
  previewUrl: null, outputUrl: null, settings: { modelName: project.modelName, duration: 8, aspectRatio: "1:1", resolution: "1080p" },
  source: { remoteProjectId: "remote", sessionId: "mcp-a", eventId: id, prompt: `生成记录 ${id}`, materials: [] }, editUnavailableReason: "" });
let host: HTMLDivElement, root: Root;
const change = vi.fn(), chooseModel = vi.fn(), edit = vi.fn(), openLibrary = vi.fn(), history = vi.fn(), localHistory = vi.fn();
const settle = () => act(async () => { await Promise.resolve(); });
const field = (label: string) => [...host.querySelectorAll("label")].find(node => node.firstChild?.textContent === label)!.querySelector<HTMLSelectElement>("select")!;
const click = (text: string) => act(async () => [...host.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent === text)!.click());

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(() => { throw Error("No network or generation in manual workbench layout tests"); }));
  Object.assign(document.documentElement.dataset, { ui: "liquid", shell: "suite", design: "floating", theme: "light" });
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => undefined);
  for (const mock of [change, chooseModel, edit, openLibrary, history, localHistory]) mock.mockReset();
  history.mockResolvedValue({ sessionId: "mcp-a", entries: [row("2"), row("1")], hasMore: false, beforeEventId: null });
  localHistory.mockResolvedValue({ sessionId: "mcp-a", entries: [], hasMore: false, beforeEventId: null });
  window.xinying = { generationCapabilities: vi.fn().mockRejectedValue(Error("not requested in this video fixture")), platformProjects: { history, localHistory } } as unknown as XinyingApi;
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount()); host.remove(); localStorage.clear();
  for (const key of ["ui", "shell", "design", "theme"]) delete document.documentElement.dataset[key];
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe("single-page manual Studio editors", () => {
  it("keeps all three real panel regions present and visible together, with materials before the large prompt and parameters", () => {
    act(() => root.render(h(FloatingStudioDock, { layout: "manual", promptLength: project.prompt.length },
      h(FloatingStudioDockPanel, { value: "materials" }, h("button", { type: "button" }, "添加参考素材")),
      h(FloatingStudioDockPanel, { value: "prompt" }, h("textarea", { "aria-label": "导演提示词", className: "studio-prompt-input", defaultValue: project.prompt })),
      h(FloatingStudioDockPanel, { value: "parameters" }, h(StudioParameters, { value: {}, project, presentation: "manual", onChange: change, onModelChange: chooseModel })))));
    const regions = [...host.querySelectorAll<HTMLElement>('[role="region"]')];
    expect(regions.map(item => item.getAttribute("aria-label"))).toEqual(["参考素材", "提示词", "生成参数"]);
    for (const region of regions) { expect(region.hidden).toBe(false); expect(region.closest("[hidden]")).toBeNull(); }
    expect(host.querySelector('[role="tablist"],[role="tab"],[role="tabpanel"]')).toBeNull();
    expect(host.querySelectorAll(".studio-prompt-input")).toHaveLength(1);
    expect(host.querySelectorAll(".studio-parameters")).toHaveLength(1);
    expect(host.querySelector(".floating-studio-dock-heading h2")!.textContent).toBe("手动创作");
    expect(fetch).not.toHaveBeenCalled(); expect(change).not.toHaveBeenCalled();
  });

  it("uses one compact combined image/video model selector and emits only the requested parameter patch", () => {
    act(() => root.render(h(StudioParameters, { value: { duration: 12 }, project, presentation: "manual", onChange: change, onModelChange: chooseModel })));
    const models = host.querySelectorAll<HTMLSelectElement>('select[aria-label="手动生成模型"]'); expect(models).toHaveLength(1);
    expect([...models[0].options].some(item => item.value === "Nanobanana 2.1 稳定版")).toBe(true);
    expect([...models[0].options].some(item => item.value === project.modelName)).toBe(true);
    expect(host.querySelector(".model-choice-grid,.studio-parameter-tabs")).toBeNull();
    expect(field("时长").value).toBe("12"); expect(field("画面比例").value).toBe("1:1");
    expect(host.querySelector<HTMLElement>(".studio-model-panel")!.hidden).toBe(false);
    expect(host.querySelector(".studio-manual-options")).not.toBeNull();
    const duration = field("时长");
    act(() => { duration.value = "15"; duration.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(change).toHaveBeenCalledExactlyOnceWith({ duration: 15 });
    act(() => { models[0].value = "Nanobanana 2.1 稳定版"; models[0].dispatchEvent(new Event("change", { bubbles: true })); });
    expect(chooseModel).toHaveBeenCalledExactlyOnceWith("Nanobanana 2.1 稳定版");
    expect(project.prompt).toBe("原提示词"); expect(project.materialOrder).toEqual(["image-a", "audio-b"]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("retains all advanced options behind a disclosure without hiding the primary mode, ratio, duration or resolution", async () => {
    act(() => root.render(h(StudioParameters, { value: {}, project, presentation: "manual", onChange: change, onModelChange: chooseModel })));
    for (const label of ["生成模式", "画面比例", "时长", "分辨率", "视频格式"]) expect(field(label).closest("details")).toBeNull();
    const more = host.querySelector<HTMLDetailsElement>(".studio-manual-advanced")!;
    expect(more.open).toBe(false); expect(more.querySelector("summary")!.textContent).toBe("更多参数");
    expect(more.querySelectorAll('input[data-product-native-mirror="switch"]')).toHaveLength(4);
    expect(host.querySelectorAll('.studio-media-switches input[data-product-native-mirror="switch"]')).toHaveLength(2);
    act(() => { more.open = true; });
    const draftMode = [...more.querySelectorAll(".switch-row")].find(item => item.querySelector("strong")?.textContent === "样片模式")!.querySelector<HTMLInputElement>("input")!;
    await act(async () => draftMode.click());
    expect(change).toHaveBeenCalledExactlyOnceWith({ draftMode: true, resolution: "480p", videoFormat: "mp4", smartBalance: false });
  });
});

describe("one horizontal live history in the manual Studio", () => {
  it("loads the exact current session once even when legacy history was collapsed, and exposes only a single set of records", async () => {
    localStorage.setItem("xinying:studio-disclosure:v1:history", "closed");
    const render = () => act(() => root.render(h(ConversationHistory, { projectId: project.id, sessionId: "mcp-a", presentation: "strip", onEdit: edit, onOpenLibrary: openLibrary })));
    render(); await settle(); render(); await settle();
    expect(history).toHaveBeenCalledExactlyOnceWith(project.id, "mcp-a", undefined);
    expect(localHistory).toHaveBeenCalledExactlyOnceWith(project.id, "mcp-a");
    expect(host.querySelectorAll(".conversation-history")).toHaveLength(1);
    expect(host.querySelectorAll(".conversation-history-entries")).toHaveLength(1);
    expect(host.querySelectorAll("article")).toHaveLength(2);
    expect(host.querySelector(".floating-history-main,.floating-history-filmstrip,.floating-history-closed")).toBeNull();
    expect(host.querySelector(".manual-history-strip-heading")!.textContent).toContain("2 条记录 · 最新在前");
    await click("打开结果库"); expect(openLibrary).toHaveBeenCalledOnce();
    const reedit = host.querySelector<HTMLButtonElement>(".manual-history-card-actions button")!;
    await act(async () => reedit.click()); expect(edit).toHaveBeenCalledExactlyOnceWith(row("2"));
    expect(history).toHaveBeenCalledOnce(); expect(fetch).not.toHaveBeenCalled();
  });
});

describe("manual layout overrides the legacy stage and tabs without affecting other presentations", () => {
  const source = fs.readFileSync(path.resolve("src/renderer/floating-manual-workbench.css"), "utf8");
  const css = postcss.parse(source);
  const decl = (selector: string, property: string) => {
    let value: string | undefined;
    css.walkRules(rule => {
      if (rule.selector !== selector || rule.parent?.type !== "rule") return;
      rule.walkDecls(property, node => { value = node.value; });
    });
    return value;
  };
  it("places results in a horizontal scroll strip and all editors in one non-hidden flow, with the prompt prioritized", () => {
    expect(decl("& .suite-studio-columns.floating-studio-workspace", "flex-direction")).toBe("column");
    expect(decl("& .manual-history-strip .conversation-history-entries", "overflow-x")).toBe("auto");
    expect(decl("& .floating-studio-editor-panel", "display")).toBe("block");
    expect(decl("& .floating-studio-editor-materials", "grid-area")).toBe("materials");
    expect(decl("& .floating-studio-editor-prompt", "grid-area")).toBe("prompt");
    expect(decl("& .floating-studio-editor-parameters", "grid-area")).toBe("parameters");
    expect(source).toContain('"materials materials" "prompt parameters"');
    expect(source).toContain('@container manual-workbench (max-width: 800px)');
    expect(source).toContain('"prompt prompt" "parameters parameters"');
    expect(source).toContain("min-height: 280px");
    expect(decl("& :is(.reference-grid,.history-material-items)", "overflow-x")).toBe("auto");
    const main = fs.readFileSync(path.resolve("src/renderer/main.tsx"), "utf8");
    expect(main.indexOf('"./floating-manual-workbench.css"')).toBeGreaterThan(main.indexOf('"./floating-workbench.css"'));
  });
});
