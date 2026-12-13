import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { planOfficialJob } from "../src/main/official-mcp/plan";
import { officialImageConstraints, assertNativeImageConstraints } from "../src/main/official-mcp/image-constraints";
import { officialImageFunction, officialImageUploadIssue, OFFICIAL_UPLOAD_MAX_SIZE_MB } from "../src/main/official-mcp/material-contract";
import { context, job, properties, reference } from "./official-mcp-fixture";

const snapshot = JSON.parse(fs.readFileSync(new URL("./fixtures/official-generation-models-20261214.json", import.meta.url), "utf8"));
const uploadDocument = JSON.parse(fs.readFileSync(new URL("./fixtures/official-generation-upload-20261214.json", import.meta.url), "utf8"));
const createDocument = JSON.parse(fs.readFileSync(new URL("./fixtures/official-generation-create-20261214.json", import.meta.url), "utf8"));
const images: any[] = snapshot.model_config_list.txt2img_config_list;
const processing: any[] = snapshot.model_config_list.image_video_process_config_list;
const fields = { ...properties, image_generation_numbers: {}, background_color: {} };
function task(model: any) {
  const result = job(); Object.assign(result.parameters, { mode: "image-generation", modelName: model.model_name, smartBalance: false, draftMode: false,
    networkEnabled: false, promptOptimizer: false, aspectRatio: model.agent_schema.params.aspect?.default ?? "old-aspect", resolution: model.agent_schema.params.resolution?.default ?? "old-resolution" });
  return result;
}

describe("December 14 official image declaration preflight, without an upload or generation", () => {
  it("pins the common upload ceiling to the read-only official uploader documentation", () => {
    expect(uploadDocument.api_code).toBe("material_upload_proxy");
    expect(uploadDocument.request_schema.properties.file.description).toContain(`≤${OFFICIAL_UPLOAD_MAX_SIZE_MB}MB`);
  });
  it.each(images.map(model => [model.model_name, model]))("retains %s as a valid text-only plan", (_name, model) => {
    const value = task(model), before = structuredClone(value);
    expect(planOfficialJob(value, context, [model], fields)).toMatchObject({ supported: true, body: { model_variant: model.model_variant } });
    expect(value).toEqual(before);
  });
  it.each(images.filter(model => model.model_name.startsWith("MidJourney")).map(model => [model.model_name, model]))("uses the declared uploader cap for %s's explicit null while preserving formats and cloud-reference reuse", async (_name, model) => {
    const value = task(model); value.references = [reference("local")];
    expect(planOfficialJob(value, context, [model], fields)).toMatchObject({ supported: true });
    expect(officialImageUploadIssue([model], model.model_name)).toBeUndefined();
    expect(officialImageConstraints(model)?.maxFileSizeMB).toBe(500);
    await expect(assertNativeImageConstraints([], model, () => {})).resolves.toBeUndefined();
    value.references[0].fileSize = 500 * 1024 * 1024 + 1;
    expect(planOfficialJob(value, context, [model], fields)).toMatchObject({ supported: false, reason: expect.stringContaining("单文件") });
    value.references[0].fileSize = 1024;
    const incomplete = structuredClone(model); delete incomplete.function_list[0].inputConfig.imageValidation.maxSize;
    expect(officialImageConstraints(incomplete)?.maxFileSizeMB).toBeNull();
    expect(planOfficialJob(value, context, [incomplete], fields)).toMatchObject({ supported: false, reason: expect.stringContaining("上传限制") });
    expect(officialImageUploadIssue([incomplete], model.model_name)).toContain("仅影响本地参考图");
    await expect(assertNativeImageConstraints(value.references, incomplete, () => {})).rejects.toMatchObject({ code: "OFFICIAL_IMAGE_CONTRACT_INVALID", message: expect.stringContaining("素材上传限制") });
    value.references = [];
    value.parameters.conversationHistorySource = { remoteProjectId: context.project_id, sessionId: context.avp_session_id, eventId: "123", bindingId: "a".repeat(64), prompt: value.promptSnapshot,
      materials: [{ key: "image:0", kind: "image", name: "Cloud image", label: "@图1", previewUrl: null, officialMaterialId: 501 }] };
    const cloud = planOfficialJob(value, context, [model], fields);
    expect(cloud, JSON.stringify(cloud)).toMatchObject({ supported: true, materials: [{ value: { material_id: 501 } }] });
  });
  it("selects image-processing function structure by the explicit task, omitting absent controls and allowing its optional prompt", () => {
    const model = processing.find(model => model.model_variant.endsWith(":img2layer")), value = task(model);
    value.promptSnapshot = ""; value.references = [reference("layer-source")];
    const plan = planOfficialJob(value, context, [model], fields);
    expect(officialImageFunction(model)?.inner_task_type).toBe("img2layer");
    expect(plan).toMatchObject({ supported: true, body: { model_variant: model.model_variant, prompt: "", resolution: "auto" } });
    if (!plan.supported) throw Error(plan.reason);
    expect(plan.body).not.toHaveProperty("aspect"); expect(plan.body).not.toHaveProperty("duration");
    expect(officialImageConstraints(model)).toMatchObject({ maxReferences: 1, shortSide: [512, 6000], longSide: [512, 6000] });
    // A structural plan is not a claim that processing/multi-file result
    // handling or a real generation has been verified.
  });
  it.each([undefined, "default"])("maps only Adobe's documented default transparent, preserve-dimensions request (background=%s)", background => {
    const model = processing.find(model => model.model_variant === "adobe_remove_bg:remove_bg"), value = task(model);
    value.promptSnapshot = ""; value.references = [reference("remove-background-source")];
    if (background !== undefined) value.parameters.imageBackground = background;
    const before = structuredClone(value), requestFields = createDocument.request_schema.properties;
    const plan = planOfficialJob(value, context, [model], requestFields);
    expect(plan, JSON.stringify(plan)).toMatchObject({ supported: true, body: { model_variant: "adobe_remove_bg:remove_bg", prompt: "", trim: false } });
    if (!plan.supported) throw Error(plan.reason);
    for (const key of ["background_color", "duration", "aspect", "resolution"]) expect(plan.body).not.toHaveProperty(key);
    expect(value).toEqual(before);
  });
  it.each(["opaque", "transparent"])("does not turn Adobe's %s string into a guessed RGBA option", imageBackground => {
    const model = processing.find(model => model.model_variant === "adobe_remove_bg:remove_bg"), value = task(model);
    value.references = [reference("remove-background-source")]; value.parameters.imageBackground = imageBackground;
    expect(planOfficialJob(value, context, [model], createDocument.request_schema.properties)).toMatchObject({ supported: false, reason: expect.stringContaining("背景") });
  });
  it.each(["missing-property", "disabled-property", "changed-default", "selected-trim"])("refuses an unimplemented Adobe trim change: %s", change => {
    const model = structuredClone(processing.find(model => model.model_variant === "adobe_remove_bg:remove_bg")), value = task(model);
    value.references = [reference("remove-background-source")]; const requestFields = structuredClone(createDocument.request_schema.properties);
    if (change === "missing-property") delete requestFields.trim;
    if (change === "disabled-property") requestFields.trim = false;
    if (change === "changed-default") model.agent_schema.params.trim.default = true;
    if (change === "selected-trim") value.parameters.trim = true;
    expect(planOfficialJob(value, context, [model], requestFields)).toMatchObject({ supported: false });
  });
  it("understands zero/-1 sentinels only as absent geometry bounds, and still rejects inverted positive ranges", () => {
    const model = structuredClone(images[0]), rule = model.function_list[0].inputConfig.imageValidation;
    Object.assign(rule, { ShortSiderange: [0, 4000], LongSiderange: [-1, 6000], minAspectRatio: 0, maxAspectRatio: 0 });
    expect(officialImageConstraints(model)).toMatchObject({ shortSide: [null, 4000], longSide: [null, 6000] });
    expect(officialImageConstraints(model)).not.toHaveProperty("minAspectRatio");
    rule.LongSiderange = [6000, 4000]; expect(() => officialImageConstraints(model)).toThrow("无法安全解析");
  });
});
