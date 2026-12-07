import { describe, expect, it } from "vitest";
import { officialJobRequestRouteFailure, planOfficialJob } from "../src/main/official-mcp/plan";
import { context, job, model, portrait, properties, reference } from "./official-mcp-fixture";
import { portraitMaterialKey, referenceMaterialKey } from "../src/shared/material-order";
import { invalidOfficialTargets, validOfficialTargets } from "./official-target-fixture";
import { validateOfficialRequest } from "../src/main/official-mcp/request-contract";

describe("official MCP capability preflight", () => {
  const plan = (task = job(), models = [model], props = properties, checked = new Set<string>()) => planOfficialJob(task, context, models, props, checked);
  it("includes declared project and conversation IDs from the confirmed matching context", () => {
    const task = job(), before = structuredClone(task);
    const props = { ...properties, project_id: { type: "string" }, avp_session_id: { type: "string" } };
    const result = plan(task, [model], props);
    expect(result).toMatchObject({ supported: true, body: { project_id: context.project_id, avp_session_id: context.avp_session_id } });
    if (result.supported) expect(validateOfficialRequest({ type: "object", required: ["model_variant", "project_id"], properties: props }, result.body)).toBeNull();
    expect(task).toEqual(before);
  });
  it("preserves the finished prompt and only emits documented fields", () => {
    const task = job(); const result = plan(task);
    expect(result.supported).toBe(true);
    if (!result.supported) return;
    expect(result.body).toEqual({ model_variant: model.model_variant, prompt: task.promptSnapshot, aspect: "16:9", duration: 5, resolution: "720p", generateAudio: true, is_draft: false, tools: [], enhance_video_hd: true });
  });
  it("retains the live-verified official image audit without an early schema-absence rejection", () => {
    expect(plan(job({ references: [reference("a")] }))).toMatchObject({ supported: true, body: { auto_portrait_audit: true } });
  });
  it.each(["reference-to-video", "image-to-video", "first-last-frame"])("checks the inherited Seedance image audit before model metadata in %s", mode => {
    const task = job({ references: [reference("a")] }); task.parameters.mode = mode; delete task.parameters.autoPortraitAudit;
    const before = structuredClone(task);
    const forbidden = { ...properties, auto_portrait_audit: false };
    expect(officialJobRequestRouteFailure(task, properties)).toBeNull();
    expect(officialJobRequestRouteFailure(task, forbidden)).toContain("图片人像审核");
    expect(plan(task, [], forbidden)).toMatchObject({ supported: false, reason: expect.stringContaining("图片人像审核") });
    expect(task).toEqual(before);
  });
  it("does not let request-field presence imply model support or skip full planning", () => {
    const task = job({ references: [reference("a")] }), props = { ...properties, auto_portrait_audit: {} };
    expect(officialJobRequestRouteFailure(task, props)).toBeNull();
    expect(plan(task, [], props)).toMatchObject({ supported: false });
    const unsupported = structuredClone(model); unsupported.function_list[0].outputConfig.auto_portrait_audit.supported = false;
    expect(plan(task, [unsupported], props)).toMatchObject({ supported: false, reason: expect.stringContaining("审核") });
  });
  it("keeps request-only audit rejection scoped to actual reference images and the chosen audit mode", () => {
    for (const references of [[], [reference("video", "video")], [reference("audio", "audio")]]) {
      expect(officialJobRequestRouteFailure(job({ references }), properties)).toBeNull();
    }
    const task = job({ references: [reference("a")] }); task.parameters.autoPortraitAudit = false;
    expect(officialJobRequestRouteFailure(task, properties)).toBeNull();
    delete task.parameters.autoPortraitAudit; task.parameters.mode = "image-generation";
    expect(officialJobRequestRouteFailure(task, properties)).toBeNull();
    task.parameters.mode = "reference-to-video"; task.parameters.modelName = "Other provider";
    expect(officialJobRequestRouteFailure(task, properties)).toBeNull();
  });
  it("routes editions by exact official name and never substitutes the other edition", () => {
    const overseas = { ...model, model_name: "Seedance 2.5 全能参考(海外版)", model_variant: "dreamina-seedance-2-5-260628:reference2video" };
    const task = job(); task.parameters.modelName = overseas.model_name;
    expect(plan(task, [model, overseas])).toMatchObject({ supported: true, body: { model_variant: overseas.model_variant } });
    expect(plan(task, [model]).supported).toBe(false);
    task.parameters.modelName = model.model_name;
    expect(plan(task, [overseas, model])).toMatchObject({ supported: true, body: { model_variant: model.model_variant } });
    expect(plan(task, [overseas]).supported).toBe(false);
  });
  it("refuses ambiguous video variants instead of selecting the first directory entry", () => {
    const other = { ...model, model_variant: "another-provider:reference2video" };
    expect(plan(job(), [model, other])).toMatchObject({ supported: false, reason: expect.stringContaining("唯一确认") });
    expect(plan(job(), [other, model]).supported).toBe(false);
    const text = job(); text.parameters.mode = "text-to-video";
    expect(plan(text, [model, { ...model, model_variant: "same-name:txt2video" }]).supported).toBe(false);
    // An optional-reference official variant may also support prompt-only work.
    expect(plan(text, [model]).supported).toBe(true);
  });
  it.each(["aspect", "resolution", "duration"])("honors an explicit supported:false for %s even when options exist", key => {
    const unsupported = structuredClone(model) as any; unsupported.agent_schema.params[key].supported = false;
    expect(plan(job(), [unsupported]).supported).toBe(false);
  });
  it("declines malformed variants and ambiguous function contracts without throwing or selecting one", () => {
    const invalid = structuredClone(model) as any; invalid.model_variant = 123;
    expect(plan(job(), [invalid]).supported).toBe(false);
    const ambiguous = structuredClone(model); ambiguous.function_list.push(structuredClone(ambiguous.function_list[0]));
    expect(plan(job(), [ambiguous])).toMatchObject({ supported: false, reason: expect.stringContaining("唯一") });
  });
  it("does not silently discard unsupported prompt optimization", () => {
    const task = job(); task.parameters.promptOptimizer = true;
    expect(plan(task).supported).toBe(false);
  });
  it("preserves domestic MOV using its separately verified mapping, not an implicit MP4 default", () => {
    const task = job(); task.parameters.videoFormat = "mov";
    expect(plan(task)).toMatchObject({ supported: true, body: { output_format: "mov" } });
    expect(task.parameters.videoFormat).toBe("mov");
  });
  it("preserves networkEnabled using the live-verified domestic tools mapping, not omission", () => {
    const task = job(); task.parameters.networkEnabled = true;
    expect(plan(task)).toMatchObject({ supported: true, body: { tools: [{ type: "web_search" }] } });
    expect(task.parameters.networkEnabled).toBe(true);
  });
  it("does not switch projects or conversations", () => {
    const task = job(); task.parameters.platformUrl = "https://blueaivideo.com/avpAgent?projectId=another&sessionId=another";
    expect(plan(task)).toMatchObject({ supported: false, reason: expect.stringContaining("不一致") });
  });
  it.each(invalidOfficialTargets)("refuses an ambiguous or invalid $name before planning materials", ({ url }) => {
    const task = job(); task.parameters.platformUrl = url;
    const before = structuredClone(task);
    expect(plan(task).supported).toBe(false);
    expect(task).toEqual(before);
  });
  it.each(validOfficialTargets)("retains an exact official target %s without rewriting the task", url => {
    const task = job(); task.parameters.platformUrl = url;
    const before = structuredClone(task);
    expect(plan(task).supported).toBe(true);
    expect(task).toEqual(before);
  });
  it("uses confirmed portrait_id, never the filename-derived legacy ID", () => {
    const task = job(); task.parameters.platformPortraits = [portrait("a")];
    const result = plan(task); expect(result.supported).toBe(true);
    if (result.supported) expect(result.materials[0].value).toEqual({ portrait_id: "portrait-a" });
    delete (task.parameters.platformPortraits as ReturnType<typeof portrait>[])[0].officialPortraitId;
    expect(plan(task).supported).toBe(false);
  });
  it("preserves ordered mixing of uploaded images and authorized portraits", () => {
    const task = job({ references: [reference("a"), reference("b")] });
    task.parameters.autoPortraitAudit = false; task.parameters.platformPortraits = [portrait("p")];
    task.parameters.materialOrder = [referenceMaterialKey("b"), portraitMaterialKey("p"), referenceMaterialKey("a")];
    const result = plan(task, [model], properties, new Set(["a", "b"]));
    expect(result.supported).toBe(true);
    if (result.supported) expect(result.materials.map(item => item.reference?.id ?? item.value?.portrait_id)).toEqual(["b", "portrait-p", "a"]);
  });
  it("does not treat an unchecked video as person-free", () => {
    const task = job({ references: [reference("v", "video")] });
    expect(plan(task)).toMatchObject({ supported: false, reason: expect.stringContaining("尚未确认无人") });
  });
  it("enforces official per-file format and size limits", () => {
    const file = reference("audio", "audio"); file.fileSize = 16 * 1024 * 1024;
    expect(plan(job({ references: [file] })).supported).toBe(false);
    file.fileSize = 10; file.name = "audio.unknown";
    expect(plan(job({ references: [file] })).supported).toBe(false);
  });
  it("refuses unsupported enums and excessive slot counts", () => {
    const task = job(); task.parameters.resolution = "2k";
    expect(plan(task).supported).toBe(false);
    task.parameters.resolution = "720p"; task.parameters.platformPortraits = Array.from({ length: 31 }, (_, i) => portrait(String(i)));
    expect(plan(task).supported).toBe(false);
  });
  it("does not change draft output specifications", () => {
    const task = job(); task.parameters.draftMode = true;
    expect(plan(task).supported).toBe(false);
    task.parameters.resolution = "480p";
    expect(plan(task).supported).toBe(true);
  });
  it("keeps historical edits on the established webpage path", () => {
    const task = job(); task.parameters.conversationHistorySource = { eventId: 1 };
    expect(plan(task).supported).toBe(false);
  });
});
