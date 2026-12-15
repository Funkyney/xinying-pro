// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readComposerMode, saveComposerMode, type AiComposerModeState } from "../src/renderer/AiComposerModes";
import { GenerationDurationControl } from "../src/renderer/components/GenerationDurationControl";
import { inspectGenerationModelCatalog } from "../src/main/official-mcp/generation-model-adapter";
import type { JsonObject } from "../src/main/official-mcp/transport";
import { defaultQuickOptions } from "../src/shared/ai-quick-generation";
import { replaceDynamicModelProfiles } from "../src/shared/model-profiles";
import observedModels from "./fixtures/official-generation-models-20261215.json";
import observedCreate from "./fixtures/official-generation-create-20261215.json";

const models = observedModels.models as JsonObject[];
const create = observedCreate as JsonObject;
const values = [-1, ...Array.from({ length: 44 }, (_, index) => index + 2)];
const original = (duration: number): AiComposerModeState => ({ mode: "video", image: defaultQuickOptions("text-image") as AiComposerModeState["image"],
  video: { ...defaultQuickOptions("video"), mode: "video", modelName: "HappyWan 首尾帧", duration, aspectRatio: "16:9", resolution: "720p", audioEnabled: true, draftMode: false, videoFormat: "mp4" }, personChecks: {} });
let host: HTMLDivElement, root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(() => { throw Error("HappyWan UI tests must remain offline"); }));
  localStorage.clear(); replaceDynamicModelProfiles(null, []);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); localStorage.clear();
  replaceDynamicModelProfiles(null, []); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe("HappyWan duration selection and saved chat settings", () => {
  it.each([-1, 2, 31, 45])("retains the selected model and %s duration before its scoped directory has loaded", duration => {
    const settings = original(duration);
    saveComposerMode("happywan-duration", settings);
    expect(readComposerMode("happywan-duration")).toEqual(settings);
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each([-2, 46, 2.5])("rejects invalid numeric UI-cache duration %s without retaining corrupt settings", duration => {
    saveComposerMode("invalid-happywan-duration", original(duration));
    expect(readComposerMode("invalid-happywan-duration").video).toEqual(defaultQuickOptions("video"));
  });
  it("renders precisely -1 and 2–45 seconds, preserving -1 as its explicit official value", async () => {
    const entry = inspectGenerationModelCatalog(models, create).find(entry => entry.name === "HappyWan 首尾帧")!;
    expect(entry.status, entry.reason).toBe("compatible");
    const changed = vi.fn();
    await act(async () => root.render(h(GenerationDurationControl, { profile: entry.profile!, value: -1, onChange: changed })));
    const select = host.querySelector<HTMLSelectElement>('select[aria-label="时长（秒）"]')!;
    expect([...select.options].map(option => Number(option.value))).toEqual(values);
    expect(select.value).toBe("-1");
    expect(select.options[0].textContent).toBe("官方时长值 -1");
    for (const forbidden of [0, 1, 46]) expect(host.querySelector(`option[value="${forbidden}"]`)).toBeNull();
    expect(changed).not.toHaveBeenCalled();
    await act(async () => { select.value = "45"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(changed).toHaveBeenCalledWith(45);
    expect(fetch).not.toHaveBeenCalled();
  });
});
