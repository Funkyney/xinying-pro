import { afterEach, describe, expect, it, vi } from "vitest";
import { inspectGenerationModelCatalog } from "../src/main/official-mcp/generation-model-adapter";
import { officialModelAdaptationFailure } from "../src/main/official-mcp/model-adaptation-contract";
import { catalogCreateDocument, catalogImageModel, catalogVideoModel } from "./generation-model-catalog-fixture";
import { replaceDynamicModelProfiles, modelProfile, generationModelProfiles, dynamicModelTargetMatches } from "../src/shared/model-profiles";
import { DEFAULT_AI_GENERATION_MODELS, validateAiGenerationModels } from "../src/shared/ai-generation-models";
import { defaultQuickOptions, quickOptionsIssue } from "../src/shared/ai-quick-generation";
import { planOfficialJob } from "../src/main/official-mcp/plan";
import { context, job } from "./official-mcp-fixture";

afterEach(() => { replaceDynamicModelProfiles(null, []); vi.unstubAllGlobals(); });
const inspect = (model = catalogImageModel(), document = catalogCreateDocument()) => inspectGenerationModelCatalog([model], document)[0];
describe("new model compatibility is read-only and fails closed", () => {
  it("projects an exact native image model through the existing planner and original full schema, without generating", () => {
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("No network"); }));
    const model = catalogImageModel(), document = catalogCreateDocument(), before = structuredClone({ model, document });
    expect(inspect(model, document)).toMatchObject({ name: model.model_name, status: "compatible", outputKind: "image", verifiedGeneration: false,
      profile: { aspectRatios: ["1:1", "16:9"], resolutions: ["1K", "2K"], materialLimits: { image: 3 }, networkSearchSupported: false } });
    expect({ model, document }).toEqual(before); expect(fetch).not.toHaveBeenCalled();
  });
  it("retains sparse video durations exactly rather than widening 4/8 into 4–8", () => {
    const entry = inspect(catalogVideoModel()); expect(entry.status).toBe("compatible"); expect(entry.profile?.durations).toEqual([4, 8]);
    replaceDynamicModelProfiles("a".repeat(64), [entry.profile!], { projectId: "project", sessionId: "session" });
    const options = { ...defaultQuickOptions("video"), modelName: entry.name, aspectRatio: "16:9", resolution: "720p", duration: 6, audioEnabled: false } as ReturnType<typeof defaultQuickOptions>;
    expect(quickOptionsIssue(options)).toContain("明确支持");
  });
  it.each(["required-param", "required-list", "new-audit", "required-slot", "unknown-mode", "invalid-pixels", "no-full-schema", "new-required-request"])("does not infer compatibility for %s", issue => {
    const model = catalogImageModel(), document = catalogCreateDocument();
    if (issue === "required-param") model.agent_schema.params.style_magic = { required: true, default: "foo" };
    if (issue === "required-list") model.agent_schema.params.required = ["style_magic"];
    if (issue === "new-audit") model.function_list[0].outputConfig.face_authorization = { supported: true, default: true };
    if (issue === "required-slot") model.agent_schema.input_slots.push({ slot: "mask", required: true, max_count: 1 });
    if (issue === "unknown-mode") model.model_variant = "fixture:txt2mesh";
    if (issue === "missing-upload") delete model.function_list[0].inputConfig.imageValidation.maxSize;
    if (issue === "invalid-pixels") model.function_list[0].inputConfig.imageValidation.ShortSiderange = [900, 100];
    if (issue === "new-ratio") model.agent_schema.params.aspect.options.push("7:2");
    if (issue === "no-full-schema") document.request_schema = { type: "object" };
    if (issue === "new-required-request") { document.request_schema.properties.unknown_paid_mode = { type: "string", default: "foo" }; document.request_schema.required.push("unknown_paid_mode"); }
    expect(inspect(model, document)).toMatchObject({ status: "needs-adaptation", verifiedGeneration: false });
  });
  it("keeps a prompt-only image route available while explicitly restricting incomplete optional local uploads", () => {
    const model = catalogImageModel(); delete model.function_list[0].inputConfig.imageValidation.maxSize;
    expect(inspect(model)).toMatchObject({ status: "compatible", verifiedGeneration: false,
      profile: { localReferenceIssue: expect.stringContaining("本地参考") } });
    const task = job(); Object.assign(task.parameters, { modelName: model.model_name, mode: "image-generation", aspectRatio: "1:1", resolution: "2K", smartBalance: false, audioEnabled: false, networkEnabled: false });
    task.references = [{ id: "local", name: "local.png", mimeType: "image/png", fileSize: 1, sha256: "local" } as any];
    expect(planOfficialJob(task, context, [model], catalogCreateDocument().request_schema.properties)).toMatchObject({ supported: false, reason: expect.stringContaining("上传限制") });
  });
  it("projects newly declared ratios through the same mapper and full request schema instead of a stale display whitelist", () => {
    const model = catalogImageModel(); model.agent_schema.params.aspect.options.push("7:2");
    expect(inspect(model)).toMatchObject({ status: "compatible", profile: { aspectRatios: ["1:1", "16:9", "7:2"] } });
  });
  it("does not advertise an optional reference slot merely because the prompt-only probe passes", () => {
    const model = catalogImageModel(), document = catalogCreateDocument(); delete document.request_schema.properties.image;
    expect(inspect(model, document)).toMatchObject({ status: "needs-adaptation", reason: expect.stringContaining("参考图") });
  });
  it("checks audit toggles with an actual ordinary-reference request rather than inferring support from a no-image request", () => {
    const model = catalogVideoModel(); model.model_variant = "fixture-reference:reference2video";
    model.function_list[0].inner_task_type = "reference2video";
    model.function_list[0].outputConfig.auto_portrait_audit = { supported: true, default: false };
    model.function_list[0].inputConfig.imageValidation = { formats: ["png"], maxSize: 8 };
    model.agent_schema.input_slots.push({ slot: "image", required: false, max_count: 2 });
    const entry = inspect(model);
    expect(entry).toMatchObject({ status: "compatible", profile: { autoPortraitAuditSupported: false,
      controlDefaults: { autoPortraitAudit: false }, controlSupport: { autoPortraitAudit: false } } });
    expect(entry.reason).toContain("自动图片审核仅能使用已确认的官方默认值：关");
    expect(entry.reason).toContain("角色库人像编号");
  });
  it("never picks a duplicate name's variant or registers unknown schema", () => {
    const model = catalogImageModel(), other = { ...structuredClone(model), model_variant: "other:txt2img" };
    expect(inspectGenerationModelCatalog([model, other], catalogCreateDocument())[0]).toMatchObject({ status: "needs-adaptation", reason: expect.stringContaining("多个") });
    expect(inspect({ model_name: "New incomplete model", model_variant: "new:txt2img" })).toMatchObject({ status: "discovered" });
  });
  it.each(["unknown-scalar-audit", "input-audit", "required-audit-param", "required-background", "param-conditional", "validation-reference", "slot-audit", "tool-audit", "unknown-required-tool", "malformed-type", "object-default", "boolean-options"])("rejects the independent nested-schema review counterexample: %s", issue => {
    const model = catalogImageModel(), document = catalogCreateDocument();
    if (issue === "unknown-scalar-audit") model.agent_schema.params.face_authorization = true;
    if (issue === "input-audit") model.function_list[0].inputConfig.face_authorization = { supported: true, required: true };
    if (issue === "required-audit-param") { model.agent_schema.params.auto_portrait_audit = { supported: true, default: true }; model.agent_schema.params.required = ["auto_portrait_audit"]; }
    if (issue === "required-background") { model.agent_schema.params.background_color = { supported: true, options: ["transparent"], default: "transparent" }; model.agent_schema.params.required = ["background_color"]; document.request_schema.properties.background_color = { type: "string" }; }
    if (issue === "param-conditional") model.agent_schema.params.aspect.if = { face_consent_required: true };
    if (issue === "validation-reference") model.function_list[0].inputConfig.imageValidation.$ref = "https://not-fetched.invalid/portrait-rules";
    if (issue === "slot-audit") model.agent_schema.input_slots[1].face_authorization = { required: true };
    if (issue === "tool-audit") model.function_list[0].outputConfig.toolList[0].face_authorization = { required: true };
    if (issue === "unknown-required-tool") model.function_list[0].outputConfig.toolList.push({ type: "portrait_consent", supported: true, required: true, default: true });
    if (issue === "malformed-type") model.agent_schema.params.aspect.type = { $ref: "https://not-fetched.invalid/ref" };
    if (issue === "object-default") model.agent_schema.params.aspect.default = { if: { required: ["consent"] } };
    if (issue === "boolean-options") model.agent_schema.params.generateAudio = { supported: true, options: [true] };
    expect(inspect(model, document)).toMatchObject({ status: "needs-adaptation", verifiedGeneration: false });
    const task = job(); Object.assign(task.parameters, { modelName: model.model_name, mode: "image-generation", aspectRatio: "1:1", resolution: "2K", autoPortraitAudit: true, smartBalance: false, networkEnabled: false });
    // Even when the generic CREATE contract omits model-specific constraints,
    // the actual execution mapper cannot return an apparently supported body.
    expect(planOfficialJob(task, context, [model], document.request_schema.properties).supported).toBe(false);
  });
  it("cannot obtain compatibility by turning off a model-declared audit that CREATE cannot express", () => {
    const model = catalogImageModel(); model.function_list[0].outputConfig.auto_portrait_audit = { supported: true, default: false };
    expect(inspect(model)).toMatchObject({ status: "needs-adaptation", reason: expect.stringContaining("审核") });
  });
  it("rechecks unknown mandatory model fields in the real execution planner, not just catalog UI", () => {
    const model = catalogVideoModel(); model.agent_schema.params.magic = { required: true };
    const task = job(); Object.assign(task.parameters, { modelName: model.model_name, mode: "text-to-video", duration: 4, audioEnabled: false, smartBalance: false });
    expect(officialModelAdaptationFailure(model)).toContain("尚未适配");
    expect(planOfficialJob(task, context, [model], catalogCreateDocument().request_schema.properties)).toMatchObject({ supported: false, reason: expect.stringContaining("适配") });
  });
  it("uses dynamic shared validation only under its catalog target, without replacing static defaults or locking another scope open", () => {
    const entry = inspect(), initial = generationModelProfiles().length;
    replaceDynamicModelProfiles("a".repeat(64), [entry.profile!], { projectId: "project", sessionId: "session" });
    expect(generationModelProfiles()).toHaveLength(initial + 1); expect(modelProfile(entry.name)?.outputKind).toBe("image");
    expect(validateAiGenerationModels({ ...DEFAULT_AI_GENERATION_MODELS, imageModel: entry.name }).imageModel).toBe(entry.name);
    expect(dynamicModelTargetMatches(entry.name, "https://blueaivideo.com/avpAgent?projectId=project&sessionId=session")).toBe(true);
    expect(dynamicModelTargetMatches(entry.name, "https://blueaivideo.com/avpAgent?projectId=other&sessionId=session")).toBe(false);
    replaceDynamicModelProfiles("b".repeat(64), [], { projectId: "other", sessionId: "session" });
    expect(modelProfile(entry.name)).toBeUndefined(); expect(validateAiGenerationModels(DEFAULT_AI_GENERATION_MODELS)).toEqual(DEFAULT_AI_GENERATION_MODELS);
  });
});
