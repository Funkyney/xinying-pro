// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiComposerModes, type AiComposerModeState } from "../src/renderer/AiComposerModes";
import { defaultQuickOptions } from "../src/shared/ai-quick-generation";
import { inspectGenerationModelCatalog } from "../src/main/official-mcp/generation-model-adapter";
import { publishGenerationModels } from "../src/renderer/generation-model-store";
import type { JsonObject } from "../src/main/official-mcp/transport";
import type { AiAttachment } from "../src/shared/ai-contracts";
import full from "./fixtures/official-generation-models-20261218.json";
import create from "./fixtures/official-generation-create-20261218.json";

const raw = (Object.values(full.data.model_config_list).flat() as JsonObject[]).find(model => model.model_variant === "MiniMax-H3:reference2video")!;
const entry = inspectGenerationModelCatalog([raw], create)[0];
const attachments = [{ id: "reference", name: "reference.png", path: "/not-read/reference.png", kind: "image", size: 10 } as AiAttachment];
let host: HTMLDivElement, root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); vi.stubGlobal("fetch", vi.fn(() => { throw Error("Offline UI test"); }));
  publishGenerationModels({ source: "official-mcp", scopeKey: "a".repeat(64), target: { projectId: "fixture", sessionId: "session" },
    checkedAt: "2026-12-18T00:00:00Z", autoCheck: false, checking: false, stale: false, items: [entry] });
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove();
  publishGenerationModels({ source: "official-mcp", scopeKey: null, target: null, checkedAt: null, autoCheck: false, checking: false, stale: true, items: [] });
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe("composer explicit model switching", () => {
  it("does not leave Seedance audio enabled behind MiniMax's fixed-disabled checkbox", async () => {
    let value: AiComposerModeState = { mode: "video", image: defaultQuickOptions("text-image") as AiComposerModeState["image"],
      video: defaultQuickOptions("video") as AiComposerModeState["video"], personChecks: {} };
    const change = vi.fn((next: AiComposerModeState) => { value = next; });
    const render = () => act(async () => root.render(h(AiComposerModes, { value, attachments, disabled: false, onChange: change })));
    await render();
    const select = host.querySelector<HTMLSelectElement>('[aria-label="快捷生成模型"]')!;
    await act(async () => { select.value = raw.model_name; select.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(value.video).toMatchObject({ modelName: raw.model_name, audioEnabled: false, draftMode: false });
    await render();
    const audio = [...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find(input => input.closest("label")?.textContent === "声音")!;
    expect(audio.disabled).toBe(true); expect(audio.checked).toBe(false); expect(host.querySelector(".ai-quick-issue")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
  it("does not mutate a same-model saved explicit audio choice merely by rendering or reselecting", async () => {
    const value: AiComposerModeState = { mode: "video", image: defaultQuickOptions("text-image") as AiComposerModeState["image"],
      video: { ...defaultQuickOptions("video"), mode: "video", modelName: raw.model_name, aspectRatio: "16:9", resolution: "768P", audioEnabled: true }, personChecks: {} };
    const original = structuredClone(value), change = vi.fn();
    await act(async () => root.render(h(AiComposerModes, { value, attachments, disabled: false, onChange: change })));
    expect(value).toEqual(original); expect(change).not.toHaveBeenCalled();
    const select = host.querySelector<HTMLSelectElement>('[aria-label="快捷生成模型"]')!;
    await act(async () => { select.value = raw.model_name; select.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(change).not.toHaveBeenCalled(); expect(value).toEqual(original);
  });
});
