// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AdvancedGenerationControls } from "../src/renderer/components/AdvancedGenerationControls";
import { publishGenerationModels } from "../src/renderer/generation-model-store";
import { XINYING_MODEL_PROFILES, type XinyingModelProfile } from "../src/shared/model-profiles";
import type { XinyingApi } from "../src/shared/contracts";

vi.mock("../src/renderer/liqui/ProductSwitch", () => ({ ProductSwitch: (props: any) => h("input", { ...props, type: "checkbox" }) }));
vi.mock("../src/renderer/liqui/ProductSelect", () => ({ ProductSelect: ({ children, ...props }: any) => h("select", props, children) }));
let host: HTMLDivElement, root: Root;
const profile: XinyingModelProfile = { ...structuredClone(XINYING_MODEL_PROFILES[0]), name: "Exact Kling UI fixture", shortName: "Kling UI", outputKind: "video",
  officialModelVariant: "kling-v4-5-preview:img2video", controlSupport: { autoPortraitAudit: false, promptOptimizer: false, smartBalance: false, audioEnabled: false },
  controlDefaults: { autoPortraitAudit: false, promptOptimizer: false, smartBalance: false, audioEnabled: false } };
const sync = vi.fn();
const draftCheckbox = () => [...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find(input => input.closest("label")?.textContent?.startsWith("样片模式"))!;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); sync.mockReset(); window.xinying = { generationCapabilities: sync } as unknown as XinyingApi;
  publishGenerationModels({ source: "official-mcp", scopeKey: "e".repeat(64), target: { projectId: "fixture", sessionId: "fixture" }, autoCheck: false,
    checkedAt: "2026-12-24", checking: false, stale: false, items: [{ name: profile.name, modes: profile.modes, outputKind: "video", status: "compatible", profile, verifiedGeneration: false }] });
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove();
  publishGenerationModels({ source: "official-mcp", scopeKey: null, target: null, autoCheck: false, checkedAt: null, checking: false, stale: true, items: [] }); vi.unstubAllGlobals();
});
it("enables the exact model's draft switch with a truthful 1080p-only note, without adopting saved defaults", async () => {
  const change = vi.fn();
  await act(async () => root.render(h(AdvancedGenerationControls, { value: { modelName: profile.name, draftMode: false, autoPortraitAudit: false, smartBalance: false }, onChange: change })));
  expect(draftCheckbox().disabled).toBe(false); expect(host.textContent).toContain("可灵 4.5 不提供 4K 转正");
  expect(change).not.toHaveBeenCalled(); expect(sync).not.toHaveBeenCalled();
  await act(async () => draftCheckbox().click());
  expect(change).toHaveBeenCalledExactlyOnceWith({ draftMode: true, resolution: "480p", videoFormat: "mp4", smartBalance: false });
});
it("lets fresh account capability override the local exact-model draft hint", async () => {
  sync.mockResolvedValue({ models: [{ name: profile.name, autoPortraitAudit: false, promptOptimizer: false, draftMode: false, smartBalance: false, inspiration: false }], inspirations: {} });
  await act(async () => root.render(h(AdvancedGenerationControls, { value: { modelName: profile.name, draftMode: false }, onChange: vi.fn() })));
  await act(async () => [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "同步官网选项")!.click());
  expect(draftCheckbox().disabled).toBe(true); expect(sync).toHaveBeenCalledTimes(1);
});
