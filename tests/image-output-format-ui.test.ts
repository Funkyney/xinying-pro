// @vitest-environment jsdom
import modelFixture from "./fixtures/official-generation-models-20261215.json";
import createFixture from "./fixtures/official-generation-create-20261215.json";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ImageOutputFormatControl } from "../src/renderer/components/ImageOutputFormatControl";
import { readComposerMode, saveComposerMode } from "../src/renderer/AiComposerModes";
import { imageEditDraftKey, loadImageEditDraft } from "../src/renderer/image-result-edit-draft";
import { inspectGenerationModelCatalog } from "../src/main/official-mcp/generation-model-adapter";
import { replaceDynamicModelProfiles } from "../src/shared/model-profiles";
import type { ImageOutputFormat, PlatformResult, ResultReuseInput } from "../src/shared/contracts";

let host: HTMLDivElement, root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); localStorage.clear(); host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  replaceDynamicModelProfiles("d".repeat(64), inspectGenerationModelCatalog(modelFixture.models, createFixture).flatMap(entry => entry.profile ? [entry.profile] : []), { projectId: "synthetic", sessionId: "synthetic" });
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); replaceDynamicModelProfiles(null, []); vi.unstubAllGlobals(); });

describe("image format controls and durable editable projections", () => {
  it("shows the exact independent PNG/GIF choices and preserves unsupported retained values", async () => {
    const onChange = vi.fn();
    await act(async () => root.render(createElement(ImageOutputFormatControl, { modelName: "GPT Image 2.6 Flare", value: "png", onChange })));
    const field = host.querySelector("select")!;
    expect([...field.options].map(item => item.value)).toEqual(["default", "png", "gif"]);
    await act(async () => { field.value = "gif"; field.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(onChange).toHaveBeenCalledWith("gif");
    await act(async () => root.render(createElement(ImageOutputFormatControl, { modelName: "Seedream 5.5", value: "gif", onChange })));
    expect(host.querySelector("select")!.selectedOptions[0].disabled).toBe(true);
    expect(host.textContent).toContain("原格式保留"); expect(onChange).toHaveBeenCalledOnce();
    await act(async () => root.render(createElement(ImageOutputFormatControl, { modelName: "GPT Image 2.6 Flare", value: "future-format" as ImageOutputFormat, onChange })));
    expect(host.querySelector("select")!.value).toBe("future-format"); expect(onChange).toHaveBeenCalledOnce();
  });
  it("reloads a saved GIF quick image selection without mixing it with the retained video format", () => {
    const state = readComposerMode();
    state.mode = "text-image"; state.image = { ...state.image, modelName: "GPT Image 2.6 Flare", imageOutputFormat: "gif" };
    state.video = { ...state.video, videoFormat: "mov", duration: 45 };
    saveComposerMode("synthetic", state);
    expect(readComposerMode("synthetic")).toMatchObject({ image: { imageOutputFormat: "gif", modelName: "GPT Image 2.6 Flare" }, video: { videoFormat: "mov", duration: 45 } });
  });
  it("normalizes only new or unattempted image-edit projections, not an attempted paid request", () => {
    const result = { id: "synthetic-result", jobId: "synthetic-source-job", platformTaskId: "official:1", mediaKind: "image", parameters: { materialOrder: [] } } as unknown as PlatformResult;
    const input: ResultReuseInput = { prompt: "Legacy image", modelName: "GPT Image 2.6 Flare", mode: "image-generation", aspectRatio: "16:9", resolution: "2K", imageOutputFormat: "gif",
      duration: 5, count: 1, videoFormat: "mp4", audioEnabled: false, networkEnabled: false, autoPortraitAudit: false, promptOptimizer: false, draftMode: true, smartBalance: true, inspiration: {} };
    const before = structuredClone(input), fresh = loadImageEditDraft(localStorage, result, input);
    expect(fresh.input).toMatchObject({ imageOutputFormat: "gif", draftMode: false, smartBalance: false }); expect(input).toEqual(before);
    const legacy = { ...fresh, input: { ...fresh.input, draftMode: true, smartBalance: true }, attempted: false };
    localStorage.setItem(imageEditDraftKey(result.id), JSON.stringify(legacy));
    expect(loadImageEditDraft(localStorage, result, input).input).toMatchObject({ draftMode: false, smartBalance: false, requestId: fresh.input.requestId });
    legacy.attempted = true; localStorage.setItem(imageEditDraftKey(result.id), JSON.stringify(legacy));
    expect(loadImageEditDraft(localStorage, result, input)).toEqual(legacy);
    expect(JSON.parse(localStorage.getItem(imageEditDraftKey(result.id))!)).toEqual(legacy);
  });
});
