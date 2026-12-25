import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { officialNativeReferenceVariant, officialSeedancePortraitScope } from "../src/shared/generation-reference-policy";
import { draftUpgradeResolutions } from "../src/shared/draft-upgrade";
import { officialPromptContractFailure, officialVideoPromptFailure } from "../src/main/official-mcp/prompt-contract";
import { officialAudioOnlyReferenceFailure, officialRouteAudioDurationFailure } from "../src/main/official-mcp/video-reference-policy";
import { assertNativeMaterialConstraints, type NativeMaterialMetadata } from "../src/main/official-mcp/native-material-constraints";
import { planDraftUpgrade } from "../src/main/official-mcp/draft-upgrade";
import type { OfficialMaterial } from "../src/main/official-mcp/plan";
import { context } from "./official-mcp-fixture";

// Saved, read-only official declarations. These tests never call a transport,
// decode a user file, upload, authorize, or submit a paid generation.
const fixture = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "fixtures/official-generation-model-update-20261223.json"), "utf8"));
const model = (id: string): any => structuredClone(fixture.models.find((item: any) => item.model_variant === id));
const klingId = "kling-v4-5-preview:img2video";

describe("exact new video model reference routing", () => {
  it.each([
    "doubao-seedance-2-6-261215:reference2video", "doubao-seedance-2-6-261215:img2video",
    "doubao-seedance-2-6-flash-261215:reference2video", "doubao-seedance-2-6-flash-261215:img2video",
  ])("retains the domestic Seedance portrait library for %s", id => {
    expect(officialSeedancePortraitScope(id)).toBe("seedance");
    expect(officialNativeReferenceVariant(id)).toBe(false);
  });
  it.each(["dreamina-seedance-2-6-261215:reference2video", "dreamina-seedance-2-6-261215:img2video"])("retains the overseas library for %s", id => {
    expect(officialSeedancePortraitScope(id)).toBe("seedance_overseas");
    expect(officialNativeReferenceVariant(id)).toBe(false);
  });
  it.each(["magi-2:reference2video", "magi-2:img2video", klingId])("uses provider moderation, never Seedance registration, for %s", id => {
    expect(officialNativeReferenceVariant(id)).toBe(true);
    expect(officialSeedancePortraitScope(id)).toBeUndefined();
  });
  it.each(["doubao-seedance-2-6-unknown:img2video", "dreamina-seedance-2-6-261215:unknown", `${klingId}-other`, "magi-2:unknown"])("does not widen an exact reviewed ID to %s", id => {
    expect(officialSeedancePortraitScope(id)).toBeUndefined(); expect(officialNativeReferenceVariant(id)).toBe(false);
  });
});

describe("Kling 4.5 proportional prompt budget", () => {
  it.each([[52_000, null], [52_001, "超过"]] as const)("checks %s ASCII code points", (count, error) => {
    const failure = officialVideoPromptFailure("a".repeat(count), klingId);
    if (error) expect(failure).toContain(error); else expect(failure).toBeNull();
  });
  it.each([[22_000, null], [22_001, "超过"]] as const)("checks %s non-English code points", (count, error) => {
    const failure = officialVideoPromptFailure("中".repeat(count), klingId);
    if (error) expect(failure).toContain(error); else expect(failure).toBeNull();
  });
  it("uses an exact integer mixed boundary, counts emoji once, and does not rewrite text", () => {
    const text = "a".repeat(26_000) + "中".repeat(11_000);
    expect(officialVideoPromptFailure(text, klingId)).toBeNull();
    expect(officialVideoPromptFailure(text + "a", klingId)).toContain("ASCII");
    expect(officialVideoPromptFailure("😀".repeat(22_000), klingId)).toBeNull();
    expect(officialVideoPromptFailure("😀".repeat(22_001), klingId)).toContain("22000");
    expect(text.length).toBe(37_000);
  });
  it("runs through the actual prompt validator but never borrows the limit for another model", () => {
    const current = model(klingId), slots = current.agent_schema.input_slots;
    expect(officialPromptContractFailure("中".repeat(22_001), {}, slots, klingId)).toContain("22000");
    expect(officialVideoPromptFailure("中".repeat(22_001), "kling-v4:img2video")).toBeNull();
  });
});

describe("audio-only capability and endpoint duration boundaries", () => {
  it.each(["doubao-seedance-2-6-261215:reference2video", "magi-2:reference2video"])("accepts only the explicit current audio declaration of %s", id => {
    const current = model(id);
    expect(officialAudioOnlyReferenceFailure(current, [{ slot: "audio" }])).toBeNull();
    current.agent_schema.input_slots.find((slot: any) => slot.slot === "audio").allow_audio_only = false;
    expect(officialAudioOnlyReferenceFailure(current, [{ slot: "audio" }])).toContain("不支持仅音频");
    expect(officialAudioOnlyReferenceFailure(current, [{ slot: "audio" }, { slot: "image" }])).toBeNull();
  });
  it("rejects a non-boolean or wrong-slot flag and retains absent legacy flag behavior", () => {
    const current = model("magi-2:reference2video"), audio = current.agent_schema.input_slots.find((slot: any) => slot.slot === "audio");
    audio.allow_audio_only = "true";
    expect(officialAudioOnlyReferenceFailure(current, [{ slot: "audio" }])).toContain("布尔");
    delete audio.allow_audio_only;
    expect(officialAudioOnlyReferenceFailure(current, [{ slot: "audio" }])).toBeNull();
    current.agent_schema.input_slots[0].allow_audio_only = true;
    expect(officialAudioOnlyReferenceFailure(current, [{ slot: "audio" }])).toContain("audio 槽");
  });
  it("does not apply the generic new-endpoint Seedance note to legacy or Magi requests", () => {
    const seedance = model("doubao-seedance-2-6-261215:reference2video");
    expect(officialRouteAudioDurationFailure(seedance, "generation_submit", 15)).toBeNull();
    expect(officialRouteAudioDurationFailure(seedance, "generation_submit", 16)).toContain("契约冲突");
    expect(officialRouteAudioDurationFailure(seedance, "t2v_session_task_create", 30)).toBeNull();
    expect(officialRouteAudioDurationFailure(model("magi-2:reference2video"), "generation_submit", 30)).toBeNull();
  });
  it("enforces the selected endpoint before uploads while preserving all cloud metadata and files", async () => {
    const current = model("doubao-seedance-2-6-261215:reference2video");
    const material: OfficialMaterial = { slot: "audio", kind: "audio", value: { material_id: 81 } };
    const info: NativeMaterialMetadata = { kind: "audio", format: "wav", fileSize: 1024, durationSeconds: 16 };
    const cloud = new Map([[material, info]]), probe = vi.fn(), snapshot = structuredClone({ current, material, info });
    await expect(assertNativeMaterialConstraints([material], current, () => {}, { probe }, cloud,
      { apiCode: "generation_submit" })).rejects.toThrow("契约冲突");
    await expect(assertNativeMaterialConstraints([material], current, () => {}, { probe }, cloud,
      { apiCode: "t2v_session_task_create" })).resolves.toEqual({ deferredCloudChecks: [], deferredAssetChecks: [] });
    expect(probe).not.toHaveBeenCalled(); expect({ current, material, info }).toEqual(snapshot);
  });
});

describe("Kling 4.5 draft to final uses the exact current active contract", () => {
  const detail = () => ({ code: 0, data: [{ task_id: 100, status: "SUCCESS", is_draft: true, current_draft_valid: true,
    input_params: { model: klingId, project_id: context.project_id, is_draft: true, resolution: "480p", aspect: "16:9" } }] });
  const input = { projectId: "local", taskId: 100, resolution: "1080p" as const };
  it("does not require a Seedance engine ID and sends no creative or 4K fields", () => {
    const plan = planDraftUpgrade(input, context, detail(), [model(klingId)], fixture.submitDocument);
    expect(plan).toMatchObject({ apiCode: "generation_submit", queryApiCode: "task_status_query", modelVariant: klingId, requiredReadback: {} });
    expect(plan.engineId).toBeUndefined();
    expect(plan.body).toEqual({ model: klingId, project_id: context.project_id, avp_session_id: context.avp_session_id,
      is_final_from_draft: true, original_task_id: 100, resolution: "1080p" });
    expect(draftUpgradeResolutions({ modelVariant: klingId })).toEqual(["1080p"]);
    expect(draftUpgradeResolutions({})).toEqual(["1080p", "4k"]);
  });
  it.each(["4k", "legacy-route", "inactive-route", "wrong-project", "expired", "conflicting-model", "conflicting-alias"])("stops %s before a CREATE can exist", scenario => {
    const d: any = detail(), value: any = { ...input };
    if (scenario === "4k") value.resolution = "4k";
    if (scenario === "wrong-project") d.data[0].project_id = "other";
    if (scenario === "expired") d.data[0].current_draft_valid = false;
    if (scenario === "conflicting-model") Object.assign(d.data[0], { result: { model: "other", id: "other" } });
    if (scenario === "conflicting-alias") d.data[0].input_params.model_variant = "different:model";
    const document = structuredClone(scenario === "legacy-route" ? fixture.createDocument : fixture.submitDocument);
    if (scenario === "inactive-route") document.status = "deprecated";
    expect(() => planDraftUpgrade(value, context, d, [model(klingId)], document)).toThrow();
  });
});
