// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../src/renderer/AiPlanMaterialThumbnail", () => ({ AiPlanMaterialThumbnail: () => null }));
import type { AiApi, AiGenerationPlan } from "../src/shared/ai-contracts";
import type { XinyingApi } from "../src/shared/contracts";
import { planFixture } from "./ai-generation-plan-fixture";

// Handler/race tests, not gesture evidence. The packaged verifier separately
// drives pointer sensors and keyboard ordering using browser input events.
const capture = vi.hoisted(() => ({ props: null as any }));
vi.mock("@dnd-kit/core", async original => {
  const actual = await original<typeof import("@dnd-kit/core")>();
  return { ...actual, DndContext: (props: any) => { capture.props = props; return createElement(actual.DndContext, props); } };
});
import { AiGenerationPlanPanel, aiPlanRecoveryKey } from "../src/renderer/AiGenerationPlanPanel";

let host: HTMLDivElement, root: Root, api: Partial<AiApi>;
const onChanged = vi.fn();
const button = (name: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent === name)!;
const keys = (): string[] => capture.props.children.props.items;
const paths = () => [...host.querySelectorAll<HTMLInputElement>(".ai-plan-material-main input")].map(item => item.value);
const fixture = () => {
  const plan = planFixture();
  plan.manifest.materials.push({ kind: "file", path: "C:\\fixture\\third.mp4", role: "motion", containsPerson: true });
  plan.materialLabels.push("@视频1"); return plan;
};
const render = async (plan: AiGenerationPlan, targetRevision?: number) => {
  await act(async () => root.render(createElement(AiGenerationPlanPanel, { plan, busy: false, onChanged, targetRevision, onSubmitted: vi.fn() })));
};
const start = async (id: string) => { await act(async () => capture.props.onDragStart({ active: { id } })); };
const end = async (id: string, over: string | null) => { await act(async () => capture.props.onDragEnd({ active: { id }, over: over ? { id: over } : null })); };
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); localStorage.clear(); onChanged.mockReset();
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  api = { saveGenerationPlan: vi.fn(async (_id, value, revision) => ({ ...fixture(), revision: revision + 1, manifest: { ...fixture().manifest, ...value } })),
    pickGenerationMaterials: vi.fn().mockResolvedValue(["C:\\fixture\\added.png"]), submitGenerationPlan: vi.fn() };
  window.xinying = { ai: api } as XinyingApi;
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe("plan drag ordering and revision boundaries", () => {
  it("moves nonadjacent material identities and evidence together, leaving prompt bytes untouched", async () => {
    const plan = fixture(), original = structuredClone(plan); await render(plan);
    const beforeKeys = [...keys()]; await start(beforeKeys[2]);
    expect(button("保存方案").disabled).toBe(true); expect(button("确认生成").disabled).toBe(true);
    expect(button("添加本地素材").disabled).toBe(true); expect(api.pickGenerationMaterials).not.toHaveBeenCalled();
    await end(beforeKeys[2], beforeKeys[0]);
    expect(keys()).toEqual([beforeKeys[2], beforeKeys[0], beforeKeys[1]]);
    expect(paths()).toEqual([plan.manifest.materials[2], plan.manifest.materials[0], plan.manifest.materials[1]].map(item => item.kind === "file" ? item.path : ""));
    expect(host.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe(plan.manifest.prompt);
    await act(async () => button("保存方案").click());
    expect(api.saveGenerationPlan).toHaveBeenCalledWith(plan.conversationId, expect.objectContaining({ prompt: plan.manifest.prompt,
      materials: [plan.manifest.materials[2], plan.manifest.materials[0], plan.manifest.materials[1]] }), 1);
    expect(plan).toEqual(original); expect(api.submitGenerationPlan).not.toHaveBeenCalled();
  });
  it.each(["escape", "outside", "same"])("does not create an edit on %s", async outcome => {
    const plan = fixture(); await render(plan); const beforeKeys = [...keys()]; await start(beforeKeys[2]);
    if (outcome === "escape") await act(async () => capture.props.onDragCancel());
    else await end(beforeKeys[2], outcome === "outside" ? null : beforeKeys[2]);
    expect(keys()).toEqual(beforeKeys); expect(localStorage.getItem(aiPlanRecoveryKey(plan.conversationId))).toBeNull();
    expect(host.textContent).not.toContain("有未保存修改"); expect(button("保存方案").disabled).toBe(false);
  });
  it("adopts a newer clean AI proposal after the old gesture ends, without dropping into it", async () => {
    const plan = fixture(); await render(plan); const beforeKeys = [...keys()]; await start(beforeKeys[2]);
    const next = fixture(); next.revision = 2; next.manifest.materials = [{ kind: "file", path: "C:\\fixture\\new-ai.png" }]; next.materialLabels = ["@图1"];
    await render(next); expect(paths()).toHaveLength(3);
    await end(beforeKeys[2], beforeKeys[0]);
    expect(paths()).toEqual(["C:\\fixture\\new-ai.png"]); expect(localStorage.getItem(aiPlanRecoveryKey(plan.conversationId))).toBeNull();
    expect(api.saveGenerationPlan).not.toHaveBeenCalled();
  });
  it("cannot apply an old drag after the selected target changes", async () => {
    const plan = fixture(); await render(plan, 0); const beforeKeys = [...keys()]; await start(beforeKeys[2]);
    await render(plan, 1); await end(beforeKeys[2], beforeKeys[0]);
    expect(keys()).toEqual(beforeKeys); expect(localStorage.getItem(aiPlanRecoveryKey(plan.conversationId))).toBeNull();
    expect(button("确认生成").disabled).toBe(true);
  });
  it("retains intervening text edits and discards the stale drag", async () => {
    const plan = fixture(); await render(plan); const beforeKeys = [...keys()]; await start(beforeKeys[2]);
    const textarea = host.querySelector<HTMLTextAreaElement>("textarea")!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, "拖动期间新输入的文字"); textarea.dispatchEvent(new Event("input", { bubbles: true })); });
    await end(beforeKeys[2], beforeKeys[0]);
    expect(keys()).toEqual(beforeKeys); expect(JSON.parse(localStorage.getItem(aiPlanRecoveryKey(plan.conversationId))!).input.prompt).toBe("拖动期间新输入的文字");
  });
  it("assigns duplicate sources independent keys, retaining the input DOM node on path editing", async () => {
    const plan = fixture(); plan.manifest.materials[1] = { ...plan.manifest.materials[0] }; await render(plan);
    const beforeKeys = [...keys()]; expect(new Set(beforeKeys).size).toBe(3);
    const input = host.querySelector<HTMLInputElement>('[aria-label="素材1路径"]')!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "C:\\fixture\\typed.png"); input.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(host.querySelector('[aria-label="素材1路径"]')).toBe(input); expect(keys()).toEqual(beforeKeys);
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="移除素材2"]')!.click());
    expect(keys()).toEqual([beforeKeys[0], beforeKeys[2]]);
    await act(async () => button("添加本地素材").click());
    expect(keys().slice(0, 2)).toEqual([beforeKeys[0], beforeKeys[2]]); expect(new Set(keys()).size).toBe(3);
  });
  it("orders immediately with keyboard arrows and retains focus on the same material", async () => {
    const plan = fixture(); await render(plan); const beforeKeys = [...keys()];
    const handle = host.querySelector<HTMLButtonElement>('[aria-label="预览素材2"]')!; handle.focus();
    await act(async () => handle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })));
    expect(keys()).toEqual([beforeKeys[0], beforeKeys[2], beforeKeys[1]]);
    expect(document.activeElement).toBe(handle); expect(handle.getAttribute("aria-label")).toBe("预览素材3");
    await act(async () => handle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })));
    expect(keys()).toEqual([beforeKeys[0], beforeKeys[2], beforeKeys[1]]);
    expect(api.saveGenerationPlan).not.toHaveBeenCalled(); expect(api.submitGenerationPlan).not.toHaveBeenCalled();
  });
});
