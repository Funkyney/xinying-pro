import { describe, expect, it } from "vitest";
import { officialModelAdaptationFailure } from "../src/main/official-mcp/model-adaptation-contract";
import { catalogImageModel, catalogVideoModel } from "./generation-model-catalog-fixture";
import observed from "./fixtures/official-generation-models-20261214.json";

const generations = [...observed.model_config_list.txt2img_config_list, ...observed.model_config_list.img2video_config_list];

describe("official model declaration guard distinguishes typed metadata from executable constraints", () => {
  it.each(generations)("recognizes observed generation declaration shapes for $model_name (not proof of complete compatibility or generation success)", model => {
    expect(officialModelAdaptationFailure(model, true)).toBeNull();
  });

  it("recognizes the explicitly adapted Adobe trim/RGBA declaration, without granting other models a trim alias", () => {
    const adobe = observed.model_config_list.image_video_process_config_list.find(model => model.model_name === "Adobe 去背景")!;
    expect(officialModelAdaptationFailure(adobe, true)).toBeNull();
    expect(officialModelAdaptationFailure({ ...adobe, model_variant: "other_remove_bg:remove_bg" }, true)).toContain("trim 尚未适配");
  });

  it("accepts exact bounded presentation metadata and disabled controls expressed with value:false", () => {
    const model = catalogVideoModel();
    Object.assign(model, { code: "provider-video", url: "https://cdn.invalid/preview", model_tags: ["文生视频"], generation_flow_task_type: "img2video" });
    model.agent_schema.params.is_draft.tips = "对样片模式的展示说明";
    model.function_list[0].outputConfig.text_placeholder = "提示词输入说明";
    model.function_list[0].outputConfig.generateAudio = { supported: false, value: false };
    model.function_list[0].outputConfig.toolList = [{ type: "web_search", supported: false, value: false }];
    expect(officialModelAdaptationFailure(model, true)).toBeNull();
  });

  it.each(["unknown-required-top", "unknown-top-audit", "metadata-object", "tag-object", "tips-condition", "placeholder-condition", "bad-value", "contradictory-value", "bad-tool-value", "contradictory-tool-value", "conditional-enum-object", "unknown-tool-audit"])("continues to reject %s instead of treating it as metadata", issue => {
    const model = catalogVideoModel();
    if (issue === "unknown-required-top") model.new_required_control = { required: true };
    if (issue === "unknown-top-audit") model.face_authorization = true;
    if (issue === "metadata-object") model.code = { authorization: true };
    if (issue === "tag-object") model.model_tags = [{ required: true }];
    if (issue === "tips-condition") model.agent_schema.params.duration.tips = { if: { required: ["consent"] } };
    if (issue === "placeholder-condition") model.function_list[0].outputConfig.text_placeholder = { portrait_audit: true };
    if (issue === "bad-value") model.function_list[0].outputConfig.generateAudio = { supported: false, value: "false" };
    if (issue === "contradictory-value") model.function_list[0].outputConfig.generateAudio = { supported: false, value: false, default: true };
    if (issue === "bad-tool-value") model.function_list[0].outputConfig.toolList[0].value = "false";
    if (issue === "contradictory-tool-value") Object.assign(model.function_list[0].outputConfig.toolList[0], { value: true, default: false });
    if (issue === "conditional-enum-object") model.agent_schema.params.aspect.image_options = [{ value: "adaptive", consent_required: true }];
    if (issue === "unknown-tool-audit") model.function_list[0].outputConfig.toolList[0].face_authorization = true;
    expect(officialModelAdaptationFailure(model, true)).toBeTruthy();
  });

  it("recognizes only the implemented tail-frame-to-first-frame dependency", () => {
    const model = catalogImageModel();
    model.agent_schema.input_slots.push({ slot: "firstFrame", type: "material", material_type: "image", required: false, max_count: 1 },
      { slot: "tailFrame", type: "material", material_type: "image", required: false, max_count: 1, requires: "firstFrame", tips: "尾帧依赖首帧" });
    model.function_list[0].inputConfig.tailFrameValidation = { is_required: false, is_required_first_frame: true, maxCount: 1 };
    expect(officialModelAdaptationFailure(model, true)).toBeNull();
    model.agent_schema.input_slots.at(-1).requires = "video";
    expect(officialModelAdaptationFailure(model, true)).toContain("依赖");
    model.agent_schema.input_slots.at(-1).requires = { slot: "firstFrame" };
    expect(officialModelAdaptationFailure(model, true)).toContain("依赖");
  });

  it("does not interpret an optional document declaration as supported execution of a mandatory document flow", () => {
    const model = catalogVideoModel();
    model.function_list[0].inputConfig.inputMaterialType = ["text", "document"];
    model.function_list[0].inputConfig.documentValidation = { is_required: false, maxCount: 1, formats: ["pdf", "docx"] };
    model.agent_schema.input_slots.push({ slot: "document", type: "material", material_type: "document", required: false, max_count: 1 });
    expect(officialModelAdaptationFailure(model, true)).toBeNull();
    model.agent_schema.input_slots.at(-1).required = true;
    expect(officialModelAdaptationFailure(model, true)).toContain("未知必填素材");
  });

  it.each([
    { minDuration: "2" }, { maxDuration: -1 }, { minDuration: 5, maxDuration: 3 }, { maxTotalDuration: Infinity },
    { minFrame: 60, maxFrame: 24 }, { minPixels: 1.5 }, { maxPixels: -1 }, { minPixels: 1000, maxPixels: 100 },
    { is_required_first_frame: "true" }, { ShortSiderange: [-2, 6000] }, { LongSiderange: [6000, 300] },
    { formats: [{ value: "mp4" }] }, { face_authorization: { required: true } }, { if: { required: ["consent"] } },
  ])("validates new material constraint types/ranges and rejects unknown conditions: %j", patch => {
    const model = catalogVideoModel(); model.function_list[0].inputConfig.videoValidation = { maxCount: 1, formats: ["mp4"], ...patch };
    expect(officialModelAdaptationFailure(model, true)).toBeTruthy();
  });
});

describe("exact Adobe RGBA/boolean contract guard", () => {
  const adobe = () => structuredClone(observed.model_config_list.image_video_process_config_list.find(model => model.model_name === "Adobe 去背景")!) as any;

  it.each([[0, 0, 0, 0], [255, 255, 255, 1], [12, 34, 56, .5]].map(value => ({ value })))("accepts only a numeric bounded RGBA tuple $value on the exact Adobe model", ({ value }) => {
    const model = adobe();
    model.agent_schema.params.background_color.default = value;
    model.agent_schema.params.background_color.options = [value];
    model.function_list[0].outputConfig.background_color.default = value;
    model.function_list[0].outputConfig.background_color.list = [{ name: "声明的背景值", value }];
    expect(officialModelAdaptationFailure(model, true)).toBeNull();
  });

  it.each([[256, 0, 0, 0], [-1, 0, 0, 0], [1.5, 0, 0, 1], [0, 0, 0, 1.01], [0, 0, 0, -.01], [0, 0, 0], [0, 0, 0, "0"], [[0], 0, 0, 0]].map(value => ({ value })))("rejects malformed/out-of-range background arrays $value", ({ value }) => {
    const model = adobe(); model.agent_schema.params.background_color.default = value;
    expect(officialModelAdaptationFailure(model, true)).toContain("RGBA");
  });

  it.each(["object-option", "mixed-option", "conditional-labeled-option", "trim-string", "trim-audit", "non-background-array"])("does not broaden the Adobe exception to %s", issue => {
    const model = adobe();
    if (issue === "object-option") model.agent_schema.params.background_color.options = [{ rgba: [0, 0, 0, 0] }];
    if (issue === "mixed-option") model.agent_schema.params.background_color.options.push("transparent");
    if (issue === "conditional-labeled-option") model.function_list[0].outputConfig.background_color.list[0].consent_required = true;
    if (issue === "trim-string") model.function_list[0].outputConfig.trim.list[0].value = "false";
    if (issue === "trim-audit") model.agent_schema.params.trim.face_authorization = true;
    if (issue === "non-background-array") model.agent_schema.params.generateAudio.default = [0, 0, 0, 0];
    expect(officialModelAdaptationFailure(model, true)).toBeTruthy();
  });

  it("does not permit arrays merely because a different model uses the same background parameter name", () => {
    const model = catalogImageModel();
    model.agent_schema.params.background_color = { type: "enum", supported: true, options: [[0, 0, 0, 0]], default: [0, 0, 0, 0] };
    expect(officialModelAdaptationFailure(model, true)).toBeTruthy();
  });
});
