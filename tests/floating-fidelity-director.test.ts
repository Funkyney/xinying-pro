// @vitest-environment jsdom
import fs from "node:fs";
import path from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import postcss, { type Rule } from "postcss";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiGenerationPlanPanel } from "../src/renderer/AiGenerationPlanPanel";
import { AiDirectorDock } from "../src/renderer/AiDirectorDock";
import { StudioParameters } from "../src/renderer/components/StudioParameters";
import type { AiApi, AiGenerationMaterialPreviewInput } from "../src/shared/ai-contracts";
import type { XinyingApi } from "../src/shared/contracts";
import { planFixture } from "./ai-generation-plan-fixture";

let host: HTMLDivElement, root: Root, api: Partial<AiApi>;
const preview = (input: AiGenerationMaterialPreviewInput) => ({ planId: "plan", revision: input.revision, materialIndex: input.materialIndex,
  path: input.draft!.path, label: input.draft!.label, draft: true, kind: "image" as const,
  image: { path: input.draft!.path, mimeType: "image/jpeg" as const, data: btoa(input.draft!.path), width: 100, height: 100, originalWidth: 1000, originalHeight: 1000, warnings: [] } });
const cover = () => host.querySelector<HTMLImageElement>(".ai-plan-cover img");
const click = async (label: string) => { await act(async () => host.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!.click()); };
const renderPlan = async (plan = planFixture(), onMaterialPreview = vi.fn()) => {
  await act(async () => root.render(createElement(AiGenerationPlanPanel, { plan, busy: false, onChanged: vi.fn(), onMaterialPreview, onSubmitted: vi.fn() })));
};
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); localStorage.clear();
  document.documentElement.dataset.design = "floating";
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  api = { previewGenerationMaterial: vi.fn(async (_id, input) => preview(input)), cancelGenerationMaterialPreview: vi.fn().mockResolvedValue(undefined),
    pickGenerationMaterials: vi.fn().mockResolvedValue(["C:\\fixture\\replacement.png"]), saveGenerationPlan: vi.fn(), submitGenerationPlan: vi.fn(), applyGenerationPlan: vi.fn() };
  window.xinying = { ai: api } as XinyingApi;
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); delete document.documentElement.dataset.design;
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe("approved Director inspector, with the original data and operations", () => {
  it("reuses the first real decoded thumbnail as the cover, without an extra preview read or invented image", async () => {
    await renderPlan();
    expect(api.previewGenerationMaterial).toHaveBeenCalledTimes(2);
    expect(vi.mocked(api.previewGenerationMaterial!).mock.calls.every(([, input]) => input.thumbnail === true)).toBe(true);
    expect(cover()?.src).toBe(host.querySelector<HTMLImageElement>(".ai-plan-materials img")?.src);
    expect(host.querySelector(".ai-plan-cover figcaption")?.textContent).toBe(planFixture().project.name);
    expect(api.saveGenerationPlan).not.toHaveBeenCalled(); expect(api.submitGenerationPlan).not.toHaveBeenCalled();
  });

  it("keeps the first visual reference current on reorder without re-reading either thumbnail", async () => {
    await renderPlan(); const first = cover()!.src;
    await click("下移素材1");
    expect(cover()!.src).not.toBe(first);
    expect(cover()!.src).toBe(host.querySelector<HTMLImageElement>(".ai-plan-materials img")?.src);
    expect(api.previewGenerationMaterial).toHaveBeenCalledTimes(2);
    expect(host.querySelector<HTMLDetailsElement>(".ai-plan-secondary-actions")?.open).toBe(true);
    expect(host.querySelector<HTMLButtonElement>(".ai-plan-actions > button.primary")?.disabled).toBe(true);
    expect(api.submitGenerationPlan).not.toHaveBeenCalled();
  });

  it("removes obsolete cover pixels immediately when the first visual reference is replaced", async () => {
    await renderPlan();
    let finish!: (result: ReturnType<typeof preview>) => void;
    vi.mocked(api.previewGenerationMaterial!).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await click("替换素材1");
    expect(cover()).toBeNull(); expect(host.querySelector(".ai-plan-cover")?.textContent).toContain("正在准备参考预览");
    const request = vi.mocked(api.previewGenerationMaterial!).mock.calls.at(-1)![1];
    await act(async () => finish(preview(request)));
    expect(cover()!.src).toBe(`data:image/jpeg;base64,${btoa("C:\\fixture\\replacement.png")}`);
    expect(api.previewGenerationMaterial).toHaveBeenCalledTimes(3);
    expect(api.submitGenerationPlan).not.toHaveBeenCalled();
  });

  it("does not show another saved revision's cover while the new thumbnail is pending", async () => {
    await renderPlan();
    const pending: Array<{ input: AiGenerationMaterialPreviewInput; resolve(result: ReturnType<typeof preview>): void }> = [];
    vi.mocked(api.previewGenerationMaterial!).mockImplementation((_id, input) => new Promise(resolve => { pending.push({ input, resolve }); }));
    await renderPlan(planFixture(2));
    expect(cover()).toBeNull();
    for (let index = 0; index < 2; index++) await act(async () => pending[index].resolve(preview(pending[index].input)));
    expect(cover()).not.toBeNull();
    expect(vi.mocked(api.previewGenerationMaterial!).mock.calls.slice(-2).every(([, input]) => input.revision === 2 && input.thumbnail)).toBe(true);
  });

  it("opens the existing explicit preview selection contract, never a new full-preview reader", async () => {
    const select = vi.fn(); await renderPlan(planFixture(), select);
    await click("查看方案预览素材");
    expect(select).toHaveBeenCalledExactlyOnceWith({ planId: "plan", revision: 1, materialIndex: 0, label: "@图1", path: "C:\\fixture\\second.png" });
    expect(api.previewGenerationMaterial).toHaveBeenCalledTimes(2);
    expect(api.submitGenerationPlan).not.toHaveBeenCalled(); expect(api.applyGenerationPlan).not.toHaveBeenCalled();
  });

  it("uses a truthful no-visual fallback for audio and official portrait references", async () => {
    const plan = planFixture(); plan.manifest.materials = [{ kind: "file", path: "C:\\fixture\\song.wav" }, { kind: "platform-portrait", portraitId: "official-portrait" }];
    await renderPlan(plan);
    expect(cover()).toBeNull(); expect(host.querySelector(".ai-plan-cover")?.textContent).toContain("暂无图片或视频参考");
    expect(host.querySelector<HTMLButtonElement>(".ai-plan-cover-visual")?.disabled).toBe(true);
    expect(api.previewGenerationMaterial).not.toHaveBeenCalled();
  });

  it("keeps the single real prompt before the single real parameter panel and the same quantity/save/apply controls", async () => {
    await renderPlan();
    const prompt = host.querySelector<HTMLTextAreaElement>('[aria-label="生成方案提示词"]')!;
    const parameters = host.querySelector(".studio-parameters")!;
    expect(prompt.value).toBe(planFixture().manifest.prompt);
    expect(prompt.compareDocumentPosition(parameters) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(host.querySelectorAll(".studio-parameters")).toHaveLength(1);
    expect(host.querySelectorAll('[aria-label="生成方案提示词"]')).toHaveLength(1);
    expect(host.querySelector<HTMLInputElement>('[aria-label="方案生成数量"]')?.value).toBe("3");
    expect(host.querySelector(".ai-plan-secondary-actions")?.textContent).toContain("保存方案填入工作台");
    expect(host.querySelector(".ai-plan-target-summary")?.textContent).toContain("版本 1");
    const original = prompt; document.documentElement.dataset.theme = "dark"; await renderPlan();
    expect(host.querySelector('[aria-label="生成方案提示词"]')).toBe(original);
    delete document.documentElement.dataset.theme;
  });

  it("keeps quantity, binding and backup panes mounted once inside one more-actions disclosure across edits", async () => {
    api.workbenchBackups = vi.fn().mockResolvedValue({ items: [], nextCursor: null });
    await renderPlan();
    const more = host.querySelector<HTMLDetailsElement>(".ai-plan-secondary-actions")!;
    const quantity = more.querySelector<HTMLInputElement>('[aria-label="方案生成数量"]')!;
    const binding = more.querySelector<HTMLDetailsElement>(".ai-plan-target")!;
    const backups = more.querySelector<HTMLDetailsElement>(".ai-workbench-history")!;
    expect(host.querySelectorAll(".ai-plan-target")).toHaveLength(1); expect(host.querySelectorAll(".ai-workbench-history")).toHaveLength(1);
    expect(host.querySelectorAll('[aria-label="方案生成数量"]')).toHaveLength(1);
    expect(more.open).toBe(false); expect(api.workbenchBackups).not.toHaveBeenCalled();
    await act(async () => { more.open = true; binding.open = true; backups.open = true; backups.dispatchEvent(new Event("toggle")); });
    expect(api.workbenchBackups).toHaveBeenCalledExactlyOnceWith("conversation", undefined);
    act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(quantity, "4"); quantity.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(more.querySelector('[aria-label="方案生成数量"]')).toBe(quantity); expect(quantity.value).toBe("4");
    expect(more.querySelector(".ai-plan-target")).toBe(binding); expect(binding.open).toBe(true);
    expect(more.querySelector(".ai-workbench-history")).toBe(backups); expect(backups.open).toBe(true);
    expect(api.workbenchBackups).toHaveBeenCalledOnce(); expect(api.saveGenerationPlan).not.toHaveBeenCalled();
    expect(api.submitGenerationPlan).not.toHaveBeenCalled();
  });
});

describe("one compact StudioParameters presentation", () => {
  it("keeps aspect/duration/quality in the main grid, all original advanced controls reachable and callbacks unchanged", async () => {
    const plan = planFixture(), change = vi.fn();
    await act(async () => root.render(createElement(StudioParameters, { project: plan.project, value: plan.manifest.settings ?? {}, presentation: "inspector", onChange: change, onModelChange: vi.fn(), modelSelectionLocked: true })));
    expect(host.querySelector(".studio-parameters-heading h2")?.textContent).toBe("生成设置");
    expect(host.querySelectorAll(".studio-model-options select")).toHaveLength(3);
    const advanced = host.querySelector<HTMLDetailsElement>(".studio-inspector-advanced")!;
    expect(advanced.open).toBe(false); expect(advanced.textContent).toContain("生成模式"); expect(advanced.textContent).toContain("视频格式");
    expect(advanced.textContent).toContain("自动图片人像审核"); expect(advanced.textContent).toContain("样片模式");
    expect(host.querySelectorAll(".advanced-generation-controls")).toHaveLength(1); expect(host.querySelectorAll(".studio-media-switches")).toHaveLength(1);
    const selects = host.querySelectorAll<HTMLSelectElement>(".studio-model-options select");
    act(() => { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(selects[0], "16:9"); selects[0].dispatchEvent(new Event("change", { bubbles: true })); });
    expect(change).toHaveBeenCalledExactlyOnceWith({ aspectRatio: "16:9" });
    expect(api.submitGenerationPlan).not.toHaveBeenCalled();
  });

  it("retains default model/advanced tabs when the inspector presentation is not requested", async () => {
    const plan = planFixture();
    await act(async () => root.render(createElement(StudioParameters, { project: plan.project, value: {}, onChange: vi.fn(), onModelChange: vi.fn() })));
    expect(host.querySelector('[aria-label="生成参数分类"]')).not.toBeNull();
    expect(host.querySelector(".studio-inspector-advanced")).toBeNull();
    expect(host.querySelectorAll(".advanced-generation-controls")).toHaveLength(1);
  });
});

it("sorts and shortens only floating tab presentation, retaining IDs, pane DOM and the original tabs array", async () => {
  const tabs = [{ id: "plan", label: "生成方案" }, { id: "files", label: "本地文件" }, { id: "media", label: "对话素材" }, { id: "notes", label: "备忘" }].map(tab => ({ ...tab, content: createElement("input", { defaultValue: tab.id, "aria-label": tab.id }) }));
  const select = vi.fn(), collapse = vi.fn();
  const render = async (active: string) => act(async () => root.render(createElement(AiDirectorDock, { tabs, active, onSelect: select, onCollapse: collapse })));
  await render("plan"); const draft = host.querySelector<HTMLInputElement>('[aria-label="plan"]')!; draft.value = "未保存内容";
  expect([...host.querySelectorAll('[role="tab"]')].map(node => node.textContent)).toEqual(["方案", "对话素材", "文件", "备忘"]);
  expect(tabs.map(tab => tab.id)).toEqual(["plan", "files", "media", "notes"]);
  await render("files");
  expect(host.querySelector('[aria-label="plan"]')).toBe(draft); expect(draft.value).toBe("未保存内容");
  expect(host.querySelector("#director-panel-files")?.getAttribute("aria-labelledby")).toBe("director-tab-files");
});

it("encodes the measured cover, thumbnails and compact controls only in the Floating design", () => {
  const css = postcss.parse(fs.readFileSync(path.resolve("src/renderer/floating-director.css"), "utf8"));
  const prefix = ':root[data-ui="liquid"][data-shell="suite"][data-design="floating"]';
  const declarations = (suffix: string) => {
    const rule = css.nodes.find(node => node.type === "rule" && node.selector === `${prefix} ${suffix}`) as Rule;
    return Object.fromEntries(rule.nodes.filter(node => node.type === "decl").map(node => [node.prop, node.value]));
  };
  expect(declarations(".ai-director-page .ai-plan-cover-visual")).toMatchObject({ "aspect-ratio": "308 / 164" });
  expect(declarations(".ai-director-page .ai-plan-materials > li")).toMatchObject({ width: "83px", "flex-basis": "83px" });
  expect(declarations('.ai-director-page .studio-parameters[data-presentation="inspector"] .studio-model-options.form-grid')).toMatchObject({ "grid-template-columns": "repeat(3, minmax(0, 1fr))" });
  expect(declarations(".ai-director-page .ai-generation-plan .ai-plan-prompt textarea")).toMatchObject({ "min-height": "78px", "overflow": "auto", "line-height": "25px", "resize": "vertical" });
  expect(declarations(".ai-director-page .ai-plan-actions")).toMatchObject({ background: "transparent", "backdrop-filter": "none" });
  expect(declarations(".ai-director-page .floating-inspector-glass")).toMatchObject({ "--lq-tint": "rgba(255, 255, 255, .94)", "--lq-tint-deep": "rgba(250, 252, 255, .88)" });
  expect(declarations(".suite-director-history .ai-history-project-caption")).toMatchObject({ order: "80" });
  expect(declarations(".suite-director-history .ai-conversations-top-row")).toMatchObject({ display: "flex", "min-width": "0", "align-items": "center" });
  expect(declarations(".suite-director-history .ai-history-toolbar")).toMatchObject({ position: "static", flex: "0 0 28px", width: "28px", "min-width": "28px", margin: "0" });
  expect(declarations(".suite-director-history .ai-history-search input")).toMatchObject({ background: "transparent", border: "0", "box-shadow": "none" });
  const darkPrimary = css.nodes.find(node => node.type === "rule" && node.selector === `${prefix}[data-theme="dark"] .ai-director-page :is(.ai-plan-actions > button.primary,.ai-composer-actions .ai-composer-submit.primary)`) as Rule;
  expect(Object.fromEntries(darkPrimary.nodes.filter(node => node.type === "decl").map(node => [node.prop, node.value]))).toMatchObject({ background: "#70b8ff", color: "#102336" });
  css.walkRules(rule => expect(rule.selector.startsWith(prefix)).toBe(true));
});
