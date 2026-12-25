import { afterEach, describe, expect, it, vi } from "vitest";
import officialFixture from "./fixtures/official-generation-protocol-20261223.json";
import { selectGenerationProtocol, parseActiveGenerationReceipt, verifyActiveGenerationTaskReceipt } from "../src/main/official-mcp/generation-protocol";
import { officialRequestProperties, validateOfficialRequest, validateOfficialResponse } from "../src/main/official-mcp/request-contract";
import { planOfficialJob } from "../src/main/official-mcp/plan";
import { job, context, reference } from "./official-mcp-fixture";
import type { JsonObject } from "../src/main/official-mcp/transport";

// Exact values copied from the read-only Dec 23 MCP declarations, not an
// ignored artifacts/ dependency, a real account/project, or generated output.
const fixture = officialFixture as unknown as { generationSubmit: JsonObject; legacySubmit: JsonObject; taskStatusQuery: JsonObject;
  legacyModels: JsonObject[]; catalogItems: JsonObject[] };
const active = fixture.generationSubmit;
const legacyProperties = officialRequestProperties(fixture.legacySubmit.request_schema)!;
function planned(model: JsonObject, withReference: boolean) {
  const params = model.agent_schema.params;
  const task = job(); task.promptSnapshot = "原样保留的图片提示词，不改变服装与人物身份。";
  task.parameters = { ...task.parameters, mode: "image-generation", modelName: model.model_name,
    resolution: params.resolution.default, aspectRatio: params.aspect.default, imageBackground: "default", imageOutputFormat: "default",
    networkEnabled: false, promptOptimizer: false, draftMode: false, smartBalance: false };
  task.references = withReference ? [reference("ordinary-reference")] : [];
  return { task, plan: planOfficialJob(task, context, [model], legacyProperties) };
}
afterEach(() => { vi.unstubAllGlobals(); });

describe("active protocol through complete current official schemas (read-only fixtures)", () => {
  it("retains the exact active closed schema and independent legacy identity field", () => {
    expect(active).toMatchObject({ api_code: "generation_submit", operation: "create", status: "active",
      request_schema: { type: "object", additionalProperties: false, required: ["model", "project_id"] } });
    expect(active.request_schema.properties.model).toBeDefined(); expect(active.request_schema.properties.model_variant).toBeUndefined();
    expect(fixture.legacySubmit.request_schema.properties.model_variant).toBeDefined();
    expect(fixture.taskStatusQuery).toMatchObject({ api_code: "task_status_query", operation: "query", status: "active" });
  });
  it.each(fixture.legacyModels)("matches exact catalog identity and input declaration: $model_name", model => {
    const item = fixture.catalogItems.find(entry => entry.id === model.model_variant)!;
    expect(item).toBeDefined(); expect(item.category).toBe("generation/image");
    expect(item.access).toContainEqual(expect.objectContaining({ api_code: "generation_submit", model_param: "model", model_value: model.model_variant }));
    expect(item.params.agent_schema).toEqual(model.agent_schema);
  });
  for (const withReference of [false, true]) it.each(fixture.legacyModels)(`plans an ordinary ${withReference ? "reference image" : "prompt-only image"} using the full active schema: $model_name`, model => {
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("No network"); }));
    const { task, plan } = planned(model, withReference);
    expect(plan).toMatchObject({ supported: true }); if (!plan.supported) throw Error(plan.reason);
    expect(plan.materials).toHaveLength(withReference ? 1 : 0);
    const selected = selectGenerationProtocol({ legacyBody: plan.body, modelVariant: model.model_variant,
      activeSubmitDocument: active, context, materials: plan.materials });
    expect(selected).toMatchObject({ apiCode: "generation_submit", queryApiCode: "task_status_query", body: { model: model.model_variant,
      project_id: context.project_id, avp_session_id: context.avp_session_id, prompt: task.promptSnapshot } });
    expect(selected.body).not.toHaveProperty("model_variant");
    if (withReference) selected.body.image = [{ material_id: 701 }]; // Synthetic confirmed-ID shape; no upload.
    expect(validateOfficialRequest(active.request_schema, selected.body)).toBeNull();
    expect(JSON.stringify(selected.body)).not.toMatch(/portrait-|source_asset_id|thumbnail_url|\/unused\//);
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each(["auto_portrait_audit", "tools", "prompt_optimizer", "enhance_video_hd"])("does not erase %s to make a legacy body fit the current active schema", field => {
    const model = fixture.legacyModels[0], { plan } = planned(model, false);
    expect(plan.supported).toBe(true); if (!plan.supported) throw Error(plan.reason);
    const body = { ...plan.body, [field]: field === "tools" ? [] : false }, before = structuredClone(body);
    const selected = selectGenerationProtocol({ legacyBody: body, modelVariant: model.model_variant, activeSubmitDocument: active, context });
    expect(selected).toMatchObject({ apiCode: "t2v_session_task_create", body: before });
    expect(selected.body[field]).toEqual(body[field]); expect(body).toEqual(before);
    expect(active.request_schema.properties[field]).toBeUndefined();
  });
  it("uses the current Nano Banana 3 8K/extreme-aspect declaration, not the unused common enum examples", () => {
    const model = fixture.legacyModels.find(entry => entry.model_variant === "gemini-nano-banana-3:txt2img")!;
    expect(model.agent_schema.params.resolution.options).toContain("8K");
    const { plan } = planned(model, false); expect(plan.supported).toBe(true); if (!plan.supported) throw Error(plan.reason);
    for (const aspect of model.agent_schema.params.aspect.options) {
      const body = { ...plan.body, resolution: "8K", aspect };
      const selected = selectGenerationProtocol({ legacyBody: body, modelVariant: model.model_variant, activeSubmitDocument: active, context });
      expect(selected).toMatchObject({ apiCode: "generation_submit", body: { resolution: "8K", aspect } });
      expect(validateOfficialRequest(active.request_schema, selected.body)).toBeNull();
    }
  });
  it("uses the actual active response contract without accepting an alternate legacy ID path", () => {
    const model = fixture.legacyModels[0], { plan } = planned(model, false); if (!plan.supported) throw Error(plan.reason);
    const selected = selectGenerationProtocol({ legacyBody: plan.body, modelVariant: model.model_variant, activeSubmitDocument: active, context });
    const response = { code: 0, status: "success", data: { task_id: 73, project_id: context.project_id, model: model.model_variant } };
    expect(validateOfficialResponse(active.response_schema, response)).toBeNull();
    expect(parseActiveGenerationReceipt(response, { body: selected.body, modelVariant: model.model_variant, context })).toMatchObject({ apiCode: "generation_submit", taskId: 73 });
    expect(() => parseActiveGenerationReceipt({ code: 0, data: { data: { base_task_id: 73 } } }, { body: selected.body, modelVariant: model.model_variant, context })).toThrow();
    const queryBody = { project_id: context.project_id, task_ids: [73] }, queryResponse = { code: 0, data: [{ task_id: 73, status: "SUCCESS",
      input_params: selected.body, artifacts: [{ state: "ready", media_type: "image", url: "https://example.invalid/original.png", width: 1024, height: 1024 }] }] };
    expect(validateOfficialRequest(fixture.taskStatusQuery.request_schema, queryBody)).toBeNull();
    expect(validateOfficialResponse(fixture.taskStatusQuery.response_schema, queryResponse)).toBeNull();
    expect(verifyActiveGenerationTaskReceipt(queryResponse, { body: selected.body, modelVariant: model.model_variant, context, ids: { taskId: 73 } })).toMatchObject({ taskId: 73, targetVerification: "task-detail" });
  });
});
