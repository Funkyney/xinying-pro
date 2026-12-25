import { describe, expect, it } from "vitest";
import { exactActiveGenerationModel, mergeOfficialGenerationCatalog } from "../src/main/official-mcp/generation-catalog-source";
import official from "./fixtures/official-generation-model-update-20261223.json";
import { inspectGenerationModelCatalog } from "../src/main/official-mcp/generation-model-adapter";

const schema = { input_slots: [{ slot: "prompt", required: true }], params: { resolution: { options: ["2K"] } } };
const legacy = () => ({ model_name: "Synthetic image", model_variant: "synthetic:txt2img", agent_schema: structuredClone(schema), function_list: [{ inner_task_type: "txt2img", inputConfig: {}, outputConfig: {} }] });
const item = () => ({ id: "synthetic:txt2img", name: "Synthetic image", category: "generation/image", use: "txt2img", params: { agent_schema: structuredClone(schema) },
  quota: { remaining: 123, private: "PRIVATE" }, access: [{ api_code: "generation_submit", mode: "async", model_param: "model", model_value: "synthetic:txt2img" }] });
const reply = () => ({ code: 0, data: { total: 1, items: [item()] } });

describe("exact active directory identity plus legacy material constraints", () => {
  it("joins all 58 actual official entries without defaulting routes or losing processing identities", () => {
    const merged = mergeOfficialGenerationCatalog(official.models, { code: 0, data: { total: official.catalog.length, items: official.catalog } });
    expect(merged).toHaveLength(58); expect(merged.filter(model => model.__catalog.issue).map(model => ({ name: model.model_name, issue: model.__catalog.issue }))).toEqual([]);
  });
  it.each(official.catalog.map(item => ({ id: item.id, name: item.name })))("keeps the exact active access and fully probes $name", ({ id }) => {
    const models = mergeOfficialGenerationCatalog(official.models, { code: 0, data: { total: official.catalog.length, items: official.catalog } });
    const inspected = inspectGenerationModelCatalog(models.filter(model => model.model_variant === id), official.createDocument);
    expect(inspected).toHaveLength(1); expect(inspected[0]).toMatchObject({ status: "compatible", verifiedGeneration: false,
      profile: { officialApiCode: "generation_submit", officialModelVariant: id } });
    if (id === "gemini-nano-banana-3_hd_enhanced:txt2img") expect(inspected[0].profile?.officialTaskType).toBe("image_upscale");
  });
  it("joins exact ID and equivalent schema without creating function defaults or retaining quotas", () => {
    const old = legacy(), response = reply(), before = JSON.stringify([old, response]);
    const [merged] = mergeOfficialGenerationCatalog([old], response);
    expect(merged).toMatchObject({ ...old, __catalog: { id: old.model_variant, use: "txt2img", category: "generation/image", access: item().access } });
    expect(merged.__catalog).not.toHaveProperty("issue"); expect(JSON.stringify(merged)).not.toContain("PRIVATE");
    expect(JSON.stringify([old, response])).toBe(before); expect(exactActiveGenerationModel(old, response)).toEqual(merged);
  });
  it("keeps a new unsupported model visible without fabricating an upload/function contract", () => {
    const [merged] = mergeOfficialGenerationCatalog([], reply());
    expect(merged.__catalog.issue).toContain("完整"); expect(merged).not.toHaveProperty("function_list");
  });
  it.each(["changed-schema", "extra-schema", "name", "endpoint", "fixed-args", "use", "category"])("retains a needs-adaptation reason for %s", change => {
    const response: any = reply();
    if (change === "changed-schema") response.data.items[0].params.agent_schema.params.resolution.options = ["4K"];
    if (change === "extra-schema") response.data.items[0].params.agent_schema.futureRule = true;
    if (change === "name") response.data.items[0].name = "Renamed official image";
    if (change === "endpoint") response.data.items[0].access[0].model_value = "foreign:txt2img";
    if (change === "fixed-args") response.data.items[0].access[0].fixed_args = { hidden: true };
    if (change === "use") response.data.items[0].use = "img2video";
    if (change === "category") response.data.items[0].category = "generation/video";
    const [merged] = mergeOfficialGenerationCatalog([legacy()], response);
    expect(merged.model_name).toBe(response.data.items[0].name); expect(merged.__catalog.issue).toBeTruthy();
    expect(() => exactActiveGenerationModel(legacy(), response)).toThrow();
  });
  it.each(["partial", "empty", "rejected", "duplicate", "wrong-category", "duplicate-legacy"])("does not replace the complete directory with %s", change => {
    const response: any = reply(), rows = [legacy()];
    if (change === "partial") response.data.total = 2;
    if (change === "empty") { response.data.items = []; response.data.total = 0; }
    if (change === "rejected") response.success = false;
    if (change === "duplicate") { response.data.items.push(item()); response.data.total = 2; }
    if (change === "wrong-category") response.data.items[0].category = "chat/llm";
    if (change === "duplicate-legacy") rows.push(legacy());
    expect(() => mergeOfficialGenerationCatalog(rows, response)).toThrow();
  });
});
