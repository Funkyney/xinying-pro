// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdvancedGenerationControls } from "../src/renderer/components/AdvancedGenerationControls";
import { publishGenerationModels } from "../src/renderer/generation-model-store";
import { XINYING_MODEL_PROFILES, type XinyingModelProfile } from "../src/shared/model-profiles";
import type { XinyingApi } from "../src/shared/contracts";

vi.mock("../src/renderer/liqui/ProductSwitch", () => ({ ProductSwitch: (props: any) => h("input", { ...props, type: "checkbox" }) }));
vi.mock("../src/renderer/liqui/ProductSelect", () => ({ ProductSelect: ({ children, ...props }: any) => h("select", props, children) }));
let host: HTMLDivElement, root: Root;
const change = vi.fn();
const profile = (): XinyingModelProfile => ({ ...structuredClone(XINYING_MODEL_PROFILES[0]), outputKind: "video", name: "Fixed defaults fixture", shortName: "Fixed defaults", autoPortraitAuditSupported: false,
  controlDefaults: { smartBalance: true, promptOptimizer: true, audioEnabled: false }, controlSupport: { smartBalance: false, promptOptimizer: false, audioEnabled: false } });
const publish = (value = profile()) => publishGenerationModels({ source: "official-mcp", scopeKey: "d".repeat(64), target: { projectId: "fixture", sessionId: "fixture" }, autoCheck: false, checkedAt: "2026-12-14", checking: false, stale: false,
  items: [{ name: value.name, modes: value.modes, outputKind: "video", status: "compatible", profile: value, verifiedGeneration: false }] });
const render = (draftMode = false) => act(async () => root.render(h(AdvancedGenerationControls, { value: { modelName: profile().name, mode: "reference-to-video", smartBalance: false, promptOptimizer: false, audioEnabled: true, autoPortraitAudit: true, draftMode }, onChange: change })));
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); change.mockReset(); window.xinying = {} as XinyingApi; publish(); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); publishGenerationModels({ source: "official-mcp", scopeKey: null, target: null, autoCheck: false, checkedAt: null, checking: false, stale: true, items: [] }); vi.unstubAllGlobals(); });

describe("fixed defaults require a visible human adoption action", () => {
  it("retains all old values on render and changes only declared mismatches after clicking adopt", async () => {
    await render();
    expect(change).not.toHaveBeenCalled(); expect(host.textContent).toContain("当前值保留，需明确采用模型默认");
    const smart = [...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find(input => input.closest("label")?.textContent?.startsWith("智能均衡"))!;
    expect(smart.disabled).toBe(true); expect(smart.checked).toBe(false);
    const button = [...host.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent === "采用模型默认")!;
    await act(async () => button.click());
    expect(change).toHaveBeenCalledExactlyOnceWith({ smartBalance: true, promptOptimizer: true, audioEnabled: false });
    expect(change.mock.calls[0][0]).not.toHaveProperty("autoPortraitAudit"); expect(change.mock.calls[0][0]).not.toHaveProperty("draftMode");
  });
  it("does not turn off draft mode to satisfy a fixed smart-balance default", async () => {
    await render(true);
    const button = [...host.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent === "采用模型默认")!;
    expect(button.disabled).toBe(true); expect(host.textContent).toContain("请先明确关闭样片模式");
    await act(async () => button.click()); expect(change).not.toHaveBeenCalled();
  });
  it("does not invent a missing default or offer an adoption action for it", async () => {
    publish({ ...profile(), controlDefaults: {}, controlSupport: { promptOptimizer: false } }); await render();
    expect(host.textContent).toContain("默认值尚未确认"); expect(host.textContent).not.toContain("采用模型默认"); expect(change).not.toHaveBeenCalled();
  });
});
