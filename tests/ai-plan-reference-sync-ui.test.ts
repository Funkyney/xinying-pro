// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../src/renderer/AiPlanMaterialThumbnail", () => ({ AiPlanMaterialThumbnail: () => null }));
import { AiGenerationPlanPanel, aiPlanRecoveryKey } from "../src/renderer/AiGenerationPlanPanel";
import type { AiApi, AiGenerationPlan } from "../src/shared/ai-contracts";
import type { XinyingApi } from "../src/shared/contracts";
import { planFixture } from "./ai-generation-plan-fixture";
import { pendingPlanReferenceReview } from "../src/shared/ai-plan-references";

let host: HTMLDivElement, root: Root, api: Partial<AiApi>;
const button = (text: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent === text)!;
const preview = () => host.querySelector('[aria-label="引用编号同步预览"]');
const prompt = () => host.querySelector<HTMLTextAreaElement>('[aria-label="生成方案提示词"]')!.value;
const cache = () => JSON.parse(localStorage.getItem(aiPlanRecoveryKey("conversation"))!);
const change = (label: string, value: string) => {
  const element = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[aria-label="${label}"]`)!;
  Object.getOwnPropertyDescriptor(element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, "value")!.set!.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
};
const render = async (plan = planFixture(), props: { busy?: boolean; targetRevision?: number } = {}) => {
  await act(async () => root.render(createElement(AiGenerationPlanPanel, { plan, busy: false, onChanged: vi.fn(), onApplied: vi.fn(), onSubmitted: vi.fn(), ...props })));
};
const move = () => act(() => host.querySelector<HTMLButtonElement>('[aria-label="下移素材1"]')!.click());
const open = () => act(() => button("预览同步引用编号").click());
const assertNoWrites = () => { expect(api.saveGenerationPlan).not.toHaveBeenCalled(); expect(api.applyGenerationPlan).not.toHaveBeenCalled(); expect(api.submitGenerationPlan).not.toHaveBeenCalled(); expect(api.previewGenerationMaterial).not.toHaveBeenCalled(); };

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); localStorage.clear(); host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  api = { saveGenerationPlan: vi.fn(async (_id, value, revision) => ({ ...planFixture(revision + 1), manifest: { ...planFixture().manifest, ...value } })),
    applyGenerationPlan: vi.fn(), submitGenerationPlan: vi.fn(), previewGenerationMaterial: vi.fn(), pickGenerationMaterials: vi.fn().mockResolvedValue([]) };
  window.xinying = { ai: api } as XinyingApi;
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("human-confirmed local reference synchronization", () => {
  it("keeps reordering and preview read-only until explicit confirmation, with an exact cancellable proposal", async () => {
    await render(); expect(button("预览同步引用编号")).toBeUndefined(); move();
    expect(prompt()).toBe(planFixture().manifest.prompt); const cached = localStorage.getItem(aiPlanRecoveryKey("conversation")); open();
    expect(preview()?.querySelector('[aria-label="同步后提示词"]')?.textContent).toBe("  @图2 产品\n@图1 场景\n");
    expect(preview()?.textContent).toContain("@图1 → @图2"); expect(preview()?.textContent).toContain("C:\\fixture\\second.png");
    expect(preview()?.textContent).toContain("不会上传、调用模型或提交生成"); expect(button("预览同步引用编号").getAttribute("aria-expanded")).toBe("true");
    expect(localStorage.getItem(aiPlanRecoveryKey("conversation"))).toBe(cached); expect(prompt()).toBe(planFixture().manifest.prompt);
    act(() => button("取消同步").click()); expect(preview()).toBeNull(); expect(prompt()).toBe(planFixture().manifest.prompt); expect(document.activeElement).toBe(button("预览同步引用编号")); assertNoWrites();
  });
  it("applies once to local draft only, retains settings/count/order, then requires explicit save", async () => {
    await render(); move(); act(() => change("方案生成数量", "5")); open();
    const before = cache().input; act(() => { const confirm = button("确认同步编号"); confirm.click(); confirm.click(); });
    const expected = "  @图2 产品\n@图1 场景\n";
    expect(prompt()).toBe(expected); expect(cache().input).toEqual({ ...before, prompt: expected }); expect(preview()).toBeNull();
    expect(document.activeElement).toBe(host.querySelector('[aria-label="生成方案提示词"]'));
    expect(button("预览同步引用编号").disabled).toBe(true); expect(button("填入工作台").disabled).toBe(true); expect(button("确认生成").disabled).toBe(true); assertNoWrites();
    await act(async () => button("保存方案").click());
    expect(api.saveGenerationPlan).toHaveBeenCalledWith("conversation", expect.objectContaining({ prompt: expected, count: 5, materials: [...planFixture().manifest.materials].reverse() }), 1);
    expect(host.querySelector('[aria-label="素材引用编号"]')).toBeNull(); expect(localStorage.getItem(aiPlanRecoveryKey("conversation"))).toBeNull();
    expect(api.applyGenerationPlan).not.toHaveBeenCalled(); expect(api.submitGenerationPlan).not.toHaveBeenCalled();
  });
  it("preserves CRLF/BOM in the synchronized recovery draft and save payload despite textarea normalization", async () => {
    const plan = planFixture(); plan.manifest.prompt = "\ufeff  @图1\r\n\t@图2结尾  \r\n"; await render(plan); move(); open();
    act(() => button("确认同步编号").click()); const exact = "\ufeff  @图2\r\n\t@图1结尾  \r\n";
    expect(cache().input.prompt).toBe(exact); expect(prompt()).toBe(exact.replaceAll("\r\n", "\n"));
    await act(async () => button("保存方案").click()); expect(vi.mocked(api.saveGenerationPlan!).mock.calls[0][1].prompt).toBe(exact);
  });
  it("recovers reordered unsaved drafts without applying a preview on reopen", async () => {
    await render(); move(); open(); await act(async () => root.unmount()); root = createRoot(host); await render();
    expect(preview()).toBeNull(); expect(prompt()).toBe(planFixture().manifest.prompt); expect(button("预览同步引用编号").disabled).toBe(false); open();
    expect(preview()).not.toBeNull(); assertNoWrites();
  });
  it("does not enable generation after saving an unresolved reorder or reopening its saved draft", async () => {
    const first = planFixture();
    api.saveGenerationPlan = vi.fn(async (_id, value, revision) => ({ ...first, revision: revision + 1,
      manifest: { ...first.manifest, ...value }, referenceReview: pendingPlanReferenceReview(first, value) }));
    await render(first); move(); await act(async () => button("保存方案").click());
    expect(host.textContent).toContain("引用待核对"); expect(button("确认生成").disabled).toBe(true);
    const saved = await vi.mocked(api.saveGenerationPlan!).mock.results[0].value;
    await act(async () => root.unmount()); root = createRoot(host); await render(saved);
    expect(host.textContent).toContain("引用待核对"); expect(button("确认生成").disabled).toBe(true);
    api.confirmGenerationPlanReferences = vi.fn(async () => ({ ...saved, revision: saved.revision + 1, referenceReview: undefined }));
    await act(async () => button("已逐项核对，确认当前引用").click());
    expect(api.confirmGenerationPlanReferences).toHaveBeenCalledWith("conversation", saved.revision);
    expect(host.textContent).not.toContain("引用待核对"); expect(button("确认生成").disabled).toBe(false);
    expect(api.submitGenerationPlan).not.toHaveBeenCalled();
  });
  it("does not remap an already synchronized recovered draft a second time", async () => {
    await render(); move(); open(); act(() => button("确认同步编号").click()); const exact = cache().input.prompt;
    await act(async () => root.unmount()); root = createRoot(host); await render();
    expect(preview()).toBeNull(); expect(prompt()).toBe(exact); expect(button("预览同步引用编号").disabled).toBe(true); assertNoWrites();
  });
  it("keeps the version-bound review action beside generation even with a long prompt", async () => {
    const first = planFixture(), saved = { ...first, revision: 14, referenceReview: {
      prompt: first.manifest.prompt, materials: first.manifest.materials, materialLabels: first.materialLabels,
    }, manifest: { ...first.manifest, prompt: "长提示词 ".repeat(3000) + "@图1" } };
    api.confirmGenerationPlanReferences = vi.fn(async () => ({ ...saved, revision: 15, referenceReview: undefined }));
    await render(saved);
    const confirm = button("已逐项核对，确认当前引用");
    expect(confirm.closest(".ai-plan-actions")).not.toBeNull(); expect(host.textContent).toContain("第 14 版");
    await act(async () => confirm.click());
    expect(api.confirmGenerationPlanReferences).toHaveBeenCalledExactlyOnceWith("conversation", 14);
    expect(host.textContent).toContain("当前为第 15 版"); expect(button("确认生成").disabled).toBe(false); assertNoWrites();
  });
  it("does not confirm an old saved version in the same event batch as a prompt edit", async () => {
    const first = planFixture(), saved = { ...first, referenceReview: {
      prompt: first.manifest.prompt, materials: first.manifest.materials, materialLabels: first.materialLabels,
    } };
    api.confirmGenerationPlanReferences = vi.fn(); await render(saved);
    const confirm = button("已逐项核对，确认当前引用");
    act(() => { change("生成方案提示词", "刚改过的 @图1"); confirm.click(); });
    expect(api.confirmGenerationPlanReferences).not.toHaveBeenCalled(); expect(prompt()).toBe("刚改过的 @图1");
    expect(button("已逐项核对，确认当前引用").disabled).toBe(true); expect(button("确认生成").disabled).toBe(true); assertNoWrites();
  });
  it("preserves review and the visible revision if the current-version confirmation is rejected", async () => {
    const first = planFixture(), saved = { ...first, revision: 14, referenceReview: {
      prompt: first.manifest.prompt, materials: first.manifest.materials, materialLabels: first.materialLabels,
    } };
    api.confirmGenerationPlanReferences = vi.fn().mockRejectedValue(Error("生成方案已变化，请重新查看后核对引用"));
    await render(saved); await act(async () => button("已逐项核对，确认当前引用").click());
    expect(host.textContent).toContain("引用待核对（第 14 版）"); expect(host.textContent).toContain("生成方案已变化");
    expect(button("确认生成").disabled).toBe(true); assertNoWrites();
  });
  it("does not overwrite a draft changed in the same batch before a confirmation receipt arrives", async () => {
    const first = planFixture(), saved = { ...first, revision: 14, referenceReview: {
      prompt: first.manifest.prompt, materials: first.manifest.materials, materialLabels: first.materialLabels,
    } };
    let finish!: (plan: AiGenerationPlan) => void;
    api.confirmGenerationPlanReferences = vi.fn(() => new Promise(resolve => { finish = resolve; }));
    await render(saved);
    act(() => { button("已逐项核对，确认当前引用").click(); change("生成方案提示词", "必须保留的新编辑 @图1"); });
    await act(async () => finish({ ...saved, revision: 15, referenceReview: undefined }));
    expect(prompt()).toBe("必须保留的新编辑 @图1"); expect(cache().input.prompt).toBe("必须保留的新编辑 @图1");
    expect(host.textContent).toContain("当前新编辑已保留"); expect(button("确认生成").disabled).toBe(true); assertNoWrites();
  });
  it.each(["prompt", "count", "path", "order"])("invalidates a preview immediately after a %s edit", async field => {
    await render(); move(); open();
    act(() => {
      if (field === "prompt") change("生成方案提示词", "用户刚输入的新提示词");
      else if (field === "count") change("方案生成数量", "4");
      else if (field === "path") change("素材1路径", "C:\\replacement.png");
      else host.querySelector<HTMLButtonElement>('[aria-label="下移素材1"]')!.click();
    });
    expect(preview()).toBeNull(); expect(prompt()).toBe(field === "prompt" ? "用户刚输入的新提示词" : planFixture().manifest.prompt); assertNoWrites();
  });
  it("rejects an old confirm click in the same event batch as new prompt input", async () => {
    await render(); move(); open(); const confirm = button("确认同步编号");
    act(() => { change("生成方案提示词", "不要覆盖这次输入"); confirm.click(); });
    expect(prompt()).toBe("不要覆盖这次输入"); expect(cache().input.prompt).toBe("不要覆盖这次输入"); expect(preview()).toBeNull(); assertNoWrites();
  });
  it.each(["revision", "target", "busy", "planId", "conversationId"])("discards the preview when %s changes, without overwriting either draft", async field => {
    await render(); move(); open(); const plan = planFixture(field === "revision" ? 2 : 1);
    if (field === "planId") plan.id = "different-plan"; if (field === "conversationId") plan.conversationId = "different-conversation";
    await render(plan, { targetRevision: field === "target" ? 1 : undefined, busy: field === "busy" });
    expect(preview()).toBeNull(); expect(button("预览同步引用编号").disabled).toBe(true); expect(prompt()).toBe(planFixture().manifest.prompt); assertNoWrites();
  });
  it("does not resurrect a preview after a temporary busy state", async () => {
    await render(); move(); open(); await render(planFixture(), { busy: true }); await render();
    expect(preview()).toBeNull(); expect(button("预览同步引用编号").disabled).toBe(false); assertNoWrites();
  });
  it("invalidates before opening the native picker, even if it cancels without changes", async () => {
    let finish!: (paths: string[]) => void; api.pickGenerationMaterials = vi.fn(() => new Promise(resolve => { finish = resolve; }));
    await render(); move(); open(); const confirm = button("确认同步编号");
    await act(async () => { button("添加本地素材").click(); confirm.click(); });
    expect(preview()).toBeNull(); expect(prompt()).toBe(planFixture().manifest.prompt);
    await act(async () => finish([])); expect(preview()).toBeNull(); assertNoWrites();
  });
  it.each(["removed", "duplicate", "manual"])("explains why %s sources cannot be safely remapped", async mode => {
    await render();
    if (mode === "removed") act(() => host.querySelector<HTMLButtonElement>('[aria-label="移除素材1"]')!.click());
    else { move(); act(() => change(mode === "manual" ? "生成方案提示词" : "素材1路径", mode === "manual" ? "手动改过 @图2" : "C:\\fixture\\second.png")); }
    expect(button("预览同步引用编号").disabled).toBe(true); expect(preview()).toBeNull();
    expect(host.textContent).toContain(mode === "removed" ? "移除或替换" : mode === "duplicate" ? "重复出现" : "已保存版本不同"); assertNoWrites();
  });
});
