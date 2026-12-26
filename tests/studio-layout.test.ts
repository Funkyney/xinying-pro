// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { StudioParameters } from "../src/renderer/components/StudioParameters";
import { SharedMaterialLibrary } from "../src/renderer/components/SharedMaterialLibrary";
import type { Project, SharedMediaAsset, XinyingApi } from "../src/shared/contracts";
import { projectDraft, projectModelSwitch, resolveProjectDraft, type ProjectDraft } from "../src/shared/project-draft";

const project: Project = { id: "local", name: "不应显示的项目名", description: "不应显示的项目说明", prompt: "原提示词",
  modelName: "Seedance 2.5 全能参考", platformUrl: "", platformWorkspaceId: "space", platformProjectId: "project",
  mode: "reference-to-video", aspectRatio: "16:9", duration: 5, resolution: "1080p", audioEnabled: true,
  networkEnabled: true, videoFormat: "mov", portraitIds: [], materialOrder: [], status: "draft", createdAt: "", updatedAt: "" };
let host: HTMLDivElement, root: Root, change: ReturnType<typeof vi.fn>, chooseModel: ReturnType<typeof vi.fn>, sync: ReturnType<typeof vi.fn>;
const tab = (name: string) => [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(button => button.textContent === name)!;
const field = (label: string) => [...host.querySelectorAll("label")].find(node => node.firstChild?.textContent === label)!.querySelector<HTMLSelectElement>("select")!;
const checkbox = (label: string) => [...host.querySelectorAll(".switch-row")].find(node => node.querySelector("strong")?.textContent === label)!.querySelector<HTMLInputElement>("input")!;
function Harness() {
  const [value, setValue] = useState<ProjectDraft>(projectDraft(project));
  return createElement(StudioParameters, { value, project, onModelChange: model => { chooseModel(model); setValue(current => ({ ...current, ...projectModelSwitch(resolveProjectDraft(project, current), model) })); }, onChange: patch => { change(patch); setValue(current => ({ ...current, ...patch })); } });
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); localStorage.clear();
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  change = vi.fn(); chooseModel = vi.fn(); sync = vi.fn().mockRejectedValue(Error("Fixture catalog unavailable"));
  window.xinying = { generationCapabilities: sync, references: { mediaUrl: (file: string) => `https://fixture.invalid/${file}` } } as unknown as XinyingApi;
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("groups the model and five menu parameters in one tab without project metadata or inspiration", () => {
  act(() => root.render(createElement(Harness)));
  expect(tab("模型").getAttribute("aria-selected")).toBe("true");
  expect(host.querySelectorAll(".studio-model-options select")).toHaveLength(5);
  expect(field("时长").options).toHaveLength(28); expect(field("时长").value).toBe("5");
  expect(field("视频格式").value).toBe("mov");
  expect(host.textContent).not.toContain("不应显示"); expect(host.textContent).not.toContain("灵感镜头");
  expect(host.querySelector<HTMLElement>(".studio-advanced-panel")!.hidden).toBe(true);
  expect(sync).not.toHaveBeenCalled(); expect(change).not.toHaveBeenCalled();
});

it("updates just the selected parameter and retains the choice across tab switches", () => {
  act(() => root.render(createElement(Harness)));
  const select = field("时长");
  act(() => { select.value = "12"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(change).toHaveBeenCalledExactlyOnceWith({ duration: 12 });
  act(() => tab("高级选项").click()); act(() => tab("模型").click());
  expect(field("时长").value).toBe("12");
  act(() => host.querySelectorAll<HTMLButtonElement>(".model-choice")[1].click());
  expect(chooseModel).toHaveBeenCalledExactlyOnceWith("Seedance 2.0 全能参考");
});

it("places all six advanced switches together and preserves draft-mode constraints", () => {
  act(() => root.render(createElement(Harness)));
  act(() => tab("高级选项").click());
  expect(host.querySelector<HTMLElement>(".studio-advanced-panel")!.hidden).toBe(false);
  expect(host.querySelectorAll('.studio-advanced-panel input[data-product-native-mirror="switch"]')).toHaveLength(6);
  expect(checkbox("自动图片人像审核").checked).toBe(true);
  act(() => checkbox("样片模式").click());
  expect(change).toHaveBeenLastCalledWith({ draftMode: true, resolution: "480p", videoFormat: "mp4", smartBalance: false });
  expect(checkbox("智能均衡模式").disabled).toBe(true);
  act(() => tab("模型").click());
  expect(field("分辨率").disabled).toBe(true); expect(field("分辨率").value).toBe("480p");
  expect(field("视频格式").disabled).toBe(true); expect(field("视频格式").value).toBe("mp4");
});

it("resolves inherited advanced flags from the same project as the primary menus without changing a partial draft", () => {
  const inherited = { ...project, autoPortraitAudit: true, promptOptimizer: true, smartBalance: true };
  act(() => root.render(createElement(StudioParameters, { value: { duration: 12 }, project: inherited, onChange: change, onModelChange: chooseModel })));
  expect(field("时长").value).toBe("12"); expect(field("画面比例").value).toBe(inherited.aspectRatio);
  act(() => tab("高级选项").click());
  expect(checkbox("自动图片人像审核").checked).toBe(true); expect(checkbox("提示词优化").checked).toBe(true);
  expect(checkbox("智能均衡模式").checked).toBe(true); expect(checkbox("联网搜索").checked).toBe(true);
  expect(checkbox("生成声音").checked).toBe(true); expect(sync).not.toHaveBeenCalled(); expect(change).not.toHaveBeenCalled();
});

it("keeps inherited draft-mode restrictions visible when the local draft changes only duration", () => {
  const inherited = { ...project, draftMode: true, resolution: "480p", videoFormat: "mp4" as const, smartBalance: false };
  act(() => root.render(createElement(StudioParameters, { value: { duration: 12 }, project: inherited, onChange: change, onModelChange: chooseModel })));
  expect(field("分辨率").value).toBe("480p"); expect(field("分辨率").disabled).toBe(true);
  expect(field("视频格式").value).toBe("mp4"); expect(field("视频格式").disabled).toBe(true);
  act(() => tab("高级选项").click());
  expect(checkbox("样片模式").checked).toBe(true); expect(checkbox("智能均衡模式").disabled).toBe(true);
  expect(change).not.toHaveBeenCalled();
});

it("preserves explicit false overrides and emits only the user's changed field", () => {
  const inherited = { ...project, autoPortraitAudit: true, promptOptimizer: true, smartBalance: true, draftMode: true };
  const value = { autoPortraitAudit: false, promptOptimizer: false, smartBalance: false, draftMode: false, networkEnabled: false, audioEnabled: false };
  act(() => root.render(createElement(StudioParameters, { value, project: inherited, onChange: change, onModelChange: chooseModel })));
  expect(field("分辨率").disabled).toBe(false); expect(field("视频格式").disabled).toBe(false);
  act(() => tab("高级选项").click());
  for (const title of ["自动图片人像审核", "提示词优化", "智能均衡模式", "样片模式", "联网搜索", "生成声音"]) expect(checkbox(title).checked).toBe(false);
  act(() => checkbox("联网搜索").click()); expect(change).toHaveBeenCalledExactlyOnceWith({ networkEnabled: true });
});

it("treats undefined patch entries as absent and follows a newer base without emitting a save", () => {
  const value = { duration: 12, modelName: undefined, networkEnabled: undefined, autoPortraitAudit: undefined, draftMode: undefined };
  const inherited = { ...project, autoPortraitAudit: false, draftMode: true, resolution: "480p", videoFormat: "mp4" as const };
  const render = (base: Project) => act(() => root.render(createElement(StudioParameters, { value, project: base, onChange: change, onModelChange: chooseModel })));
  render(inherited);
  expect(field("时长").value).toBe("12"); expect(field("分辨率").disabled).toBe(true);
  act(() => tab("高级选项").click());
  expect(checkbox("自动图片人像审核").checked).toBe(false); expect(checkbox("样片模式").checked).toBe(true);
  expect(checkbox("联网搜索").checked).toBe(true);
  render({ ...inherited, draftMode: false, autoPortraitAudit: true, networkEnabled: false });
  expect(checkbox("自动图片人像审核").checked).toBe(true); expect(checkbox("样片模式").checked).toBe(false);
  expect(checkbox("联网搜索").checked).toBe(false);
  act(() => tab("模型").click()); expect(field("分辨率").disabled).toBe(false); expect(field("时长").value).toBe("12");
  expect(change).not.toHaveBeenCalled(); expect(sync).not.toHaveBeenCalled(); expect(chooseModel).not.toHaveBeenCalled();
  expect(value).toEqual({ duration: 12, modelName: undefined, networkEnabled: undefined, autoPortraitAudit: undefined, draftMode: undefined });
});

it("lets users switch off an inherited unsupported network flag instead of disabling a checked control", () => {
  const inherited = { ...project, modelName: "GPT Image 2 稳定版", mode: "image-generation" as const, resolution: "2K", networkEnabled: true };
  act(() => root.render(createElement(StudioParameters, { value: {}, project: inherited, onChange: change, onModelChange: chooseModel })));
  act(() => tab("高级选项").click());
  expect(checkbox("联网搜索").checked).toBe(true); expect(checkbox("联网搜索").disabled).toBe(false);
  act(() => checkbox("联网搜索").click()); expect(change).toHaveBeenCalledExactlyOnceWith({ networkEnabled: false });
});

it("matches synced capability flags to the inherited model, not an absent partial-draft model", async () => {
  sync.mockResolvedValue({ models: [{ name: project.modelName, autoPortraitAudit: false, promptOptimizer: false, draftMode: false, smartBalance: false, inspiration: false }], inspirations: {} });
  act(() => root.render(createElement(StudioParameters, { value: { duration: 12 }, project: { ...project, autoPortraitAudit: false }, onChange: change, onModelChange: chooseModel })));
  act(() => tab("高级选项").click());
  await act(async () => [...host.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent === "同步官网选项")!.click());
  expect(checkbox("自动图片人像审核").disabled).toBe(true); expect(checkbox("样片模式").disabled).toBe(true);
  expect(checkbox("智能均衡模式").disabled).toBe(true); expect(sync).toHaveBeenCalledOnce(); expect(change).not.toHaveBeenCalled();
});

it("switches Seedance 2.5 editions retaining compatible controls and applying the target audit default", () => {
  act(() => root.render(createElement(Harness)));
  const select = field("模型版本");
  expect([...select.options].map(option => option.text)).toEqual(["国内版", "海外版"]);
  expect(select.value).toBe("Seedance 2.5 全能参考");
  act(() => { select.value = "Seedance 2.5 全能参考(海外版)"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(chooseModel).toHaveBeenCalledExactlyOnceWith("Seedance 2.5 全能参考(海外版)");
  expect(host.querySelectorAll(".model-choice")).toHaveLength(2);
  expect(host.querySelector(".model-choice")?.getAttribute("aria-pressed")).toBe("true");
  expect(field("视频格式").value).toBe("mov"); expect(field("时长").value).toBe("5");
  expect(checkbox("自动图片人像审核").checked).toBe(true); expect(checkbox("联网搜索").checked).toBe(true);
  act(() => tab("高级选项").click()); act(() => tab("模型").click());
  expect(field("模型版本").value).toBe("Seedance 2.5 全能参考(海外版)");
  act(() => host.querySelector<HTMLButtonElement>(".model-choice")!.click());
  expect(chooseModel).toHaveBeenCalledTimes(1);
  act(() => { select.value = "Seedance 2.5 全能参考"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(chooseModel).toHaveBeenLastCalledWith("Seedance 2.5 全能参考");
});

it("restores an overseas draft as Seedance 2.5 and does not show editions for 2.0", () => {
  const value = projectDraft({ ...project, modelName: "Seedance 2.5 全能参考(海外版)" });
  act(() => root.render(createElement(StudioParameters, { value, project, onChange: change, onModelChange: chooseModel })));
  expect(field("模型版本").value).toBe(value.modelName);
  expect(field("时长").options).toHaveLength(28); expect(field("视频格式").options).toHaveLength(2);
  expect(host.querySelector(".model-choice")?.getAttribute("aria-pressed")).toBe("true");
  act(() => root.render(createElement(StudioParameters, { value: { ...value, modelName: "Seedance 2.0 全能参考" }, project, onChange: change, onModelChange: chooseModel })));
  expect(host.querySelector(".studio-model-edition")).toBeNull();
});

it("supports arrow, Home and End navigation with one tab stop", () => {
  act(() => root.render(createElement(Harness)));
  act(() => { tab("模型").focus(); tab("模型").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
  expect(document.activeElement).toBe(tab("高级选项")); expect(tab("高级选项").tabIndex).toBe(0); expect(tab("模型").tabIndex).toBe(-1);
  act(() => tab("高级选项").dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true })));
  expect(document.activeElement).toBe(tab("模型"));
  act(() => tab("模型").dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true })));
  expect(document.activeElement).toBe(tab("高级选项")); expect(change).not.toHaveBeenCalled();
});

it("uses a single disabled MP4 menu and caps duration for Seedance 2.0", () => {
  const value = projectDraft({ ...project, modelName: "Seedance 2.0 全能参考", videoFormat: "mp4" });
  act(() => root.render(createElement(StudioParameters, { value, project, onChange: change, onModelChange: chooseModel })));
  expect(field("时长").options).toHaveLength(13);
  expect(field("视频格式").disabled).toBe(true); expect(field("视频格式").value).toBe("mp4");
  expect(checkbox("样片模式").disabled).toBe(true);
});

it("shows image presets as a compact menu and hides inapplicable video fields without changing the draft", () => {
  const imageProject = { ...project, modelName: "GPT Image 2 稳定版", mode: "image-generation" as const, resolution: "2K" };
  const value = projectDraft(imageProject);
  act(() => root.render(createElement(StudioParameters, { value, project: imageProject, onChange: change, onModelChange: chooseModel })));
  expect(field("图片模型").value).toBe(imageProject.modelName);
  expect(field("生成模式").value).toBe("image-generation");
  expect(field("分辨率").value).toBe("2K");
  expect(host.querySelectorAll(".studio-model-options select")).toHaveLength(3);
  expect(host.querySelectorAll(".model-choice")).toHaveLength(2);
  expect(host.querySelectorAll(".model-choice[aria-pressed=true]")).toHaveLength(0);
  expect(host.textContent).not.toContain("生成声音");
  expect([...host.querySelectorAll("label")].some(label => ["时长", "视频格式"].includes(label.firstChild?.textContent ?? ""))).toBe(false);
  expect(host.querySelector(".studio-parameters-heading")?.textContent).toContain("2K");
  expect(host.textContent).toContain("数量按独立任务计算");
  expect(value.prompt).toBe(project.prompt); expect(value.duration).toBe(5); expect(value.videoFormat).toBe("mov");
  expect(change).not.toHaveBeenCalled(); expect(sync).toHaveBeenCalledExactlyOnceWith("image-generation");
  const select = field("图片模型");
  act(() => { select.value = "Seedream 5.5"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(chooseModel).toHaveBeenCalledExactlyOnceWith("Seedream 5.5");
});

it("hides video-only portrait controls for images while allowing inherited network settings to be changed", () => {
  const imageProject = { ...project, modelName: "GPT Image 2 稳定版", mode: "image-generation" as const, resolution: "2K", autoPortraitAudit: true, promptOptimizer: true, smartBalance: true };
  const value = projectDraft(imageProject);
  act(() => root.render(createElement(StudioParameters, { value, project: imageProject, onChange: change, onModelChange: chooseModel })));
  act(() => tab("高级选项").click());
  for (const name of ["联网搜索", "提示词优化", "智能均衡模式"]) {
    expect(checkbox(name).checked).toBe(true);
    expect(checkbox(name).disabled).toBe(false);
  }
  expect([...host.querySelectorAll(".switch-row strong")].map(node => node.textContent)).not.toContain("样片模式");
  expect(change).not.toHaveBeenCalled(); expect(sync).toHaveBeenCalledExactlyOnceWith("image-generation");
  expect(host.textContent).not.toContain("自动图片人像审核");
  act(() => checkbox("联网搜索").click());
  expect(change).toHaveBeenLastCalledWith({ networkEnabled: false });
});

it("clears incompatible switches on an explicit image model change", () => {
  const patch = projectModelSwitch({ ...project, autoPortraitAudit: true, draftMode: true, smartBalance: true, promptOptimizer: true }, "GPT Image 2 稳定版");
  expect(patch).toMatchObject({ modelName: "GPT Image 2 稳定版", mode: "image-generation", resolution: "2K",
    audioEnabled: false, networkEnabled: false, autoPortraitAudit: false, draftMode: false, smartBalance: false, promptOptimizer: false });
  expect(patch).not.toHaveProperty("prompt");
  expect(patch).not.toHaveProperty("materialOrder");
});

it("offers verified transparent backgrounds and retains incompatible selections without silently resetting", () => {
  const value = { ...projectDraft(project), modelName: "GPT Image 2.5 Sunburst", mode: "image-generation" as const, resolution: "2K" };
  act(() => root.render(createElement(StudioParameters, { value, project, onChange: change, onModelChange: chooseModel })));
  const select = field("图片背景");
  expect(select.value).toBe("default"); expect([...select.options].map(option => option.value)).toEqual(["default", "opaque", "transparent"]);
  act(() => { select.value = "transparent"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(change).toHaveBeenCalledExactlyOnceWith({ imageBackground: "transparent" });
  act(() => root.render(createElement(StudioParameters, { value: { ...value, modelName: "GPT Image 2 稳定版", imageBackground: "transparent" }, project, onChange: change, onModelChange: chooseModel })));
  expect(field("图片背景").value).toBe("transparent"); expect(field("图片背景").selectedOptions[0].disabled).toBe(true);
  expect(host.textContent).toContain("不会自动关闭透明背景"); expect(change).toHaveBeenCalledTimes(1);
  act(() => { const current = field("图片背景"); current.value = "default"; current.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(change).toHaveBeenLastCalledWith({ imageBackground: "default" });
});

it("does not substitute an unsupported image resolution, and makes returning to video an explicit choice", () => {
  const value = { ...projectDraft(project), modelName: "GPT Image 2 稳定版", mode: "image-generation" as const, resolution: "720p" };
  act(() => root.render(createElement(StudioParameters, { value, project, onChange: change, onModelChange: chooseModel })));
  const select = field("分辨率");
  expect(select.value).toBe("720p"); expect(select.selectedOptions[0].disabled).toBe(true);
  expect(select.selectedOptions[0].text).toContain("原参数保留，需核对"); expect(change).not.toHaveBeenCalled();
  act(() => host.querySelector<HTMLButtonElement>(".model-choice")!.click());
  expect(chooseModel).toHaveBeenCalledExactlyOnceWith("Seedance 2.5 全能参考");
});

it("does not mount shared media until expanded and remembers the user's disclosure preference", () => {
  const asset = { id: "asset", name: "共享图片.png", filePath: "image.png", mediaKind: "image" } as SharedMediaAsset;
  const toggleAsset = vi.fn();
  const render = () => act(() => root.render(createElement(SharedMaterialLibrary, { assets: [asset], portraits: [], references: [], materialOrder: [], materialLabels: [], onUpload: vi.fn(), onSyncPortraits: vi.fn(), onToggleAsset: toggleAsset, onDeleteAsset: vi.fn(), onTogglePortrait: vi.fn() })));
  render();
  expect(host.querySelector("img, video, audio, .shared-library-card")).toBeNull();
  act(() => host.querySelector<HTMLButtonElement>(".studio-disclosure-toggle")!.click());
  expect(host.querySelector("img")).not.toBeNull();
  act(() => host.querySelector<HTMLElement>(".shared-library-card")!.click()); expect(toggleAsset).toHaveBeenCalledExactlyOnceWith(asset);
  act(() => root.unmount()); root = createRoot(host); render();
  expect(host.querySelector(".studio-disclosure-toggle")?.getAttribute("aria-expanded")).toBe("true");
  act(() => host.querySelector<HTMLButtonElement>(".studio-disclosure-toggle")!.click());
  expect(host.querySelector("img, audio, video")).toBeNull();
});
