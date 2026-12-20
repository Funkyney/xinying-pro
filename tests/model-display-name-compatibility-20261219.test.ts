import { afterEach, describe, expect, it } from "vitest";
import observed from "./fixtures/official-generation-models-20261218.json";
import createDocument from "./fixtures/official-generation-create-20261218.json";
import live from "./fixtures/official-model-display-name-20261219.json";
import liveCreate from "./fixtures/official-generation-create-20261219.json";
import { officialModelAdaptationFailure } from "../src/main/official-mcp/model-adaptation-contract";
import { inspectGenerationModelCatalog } from "../src/main/official-mcp/generation-model-adapter";
import { replaceDynamicModelProfiles } from "../src/shared/model-profiles";
import { catalogCreateDocument, catalogImageModel, catalogVideoModel } from "./generation-model-catalog-fixture";

afterEach(() => replaceDynamicModelProfiles(null, []));

// The only extra top-level key observed on all 49 official model_list entries
// on 2026-12-19 was model_display_name:string. Historical fixtures stay intact.
const models = Object.values(observed.data.model_config_list).flat() as any[];

describe("official display labels do not revoke generation contracts", () => {
  it("preserves all 49 prior compatibility results when the observed display field is added", () => {
    expect(models).toHaveLength(49);
    const before = structuredClone(models);
    const withLabels = models.map(model => ({ ...structuredClone(model), model_display_name: model.model_name }));
    const baseline = inspectGenerationModelCatalog(models, createDocument);
    expect(baseline.every(item => item.status === "compatible")).toBe(true);
    expect(inspectGenerationModelCatalog(withLabels, createDocument)).toEqual(baseline);
    expect(models).toEqual(before);
  }, 30_000);

  it("checks the actual 49-entry December 19 response through the current full CREATE contract without generation", () => {
    const before = structuredClone(live);
    expect(live.models).toHaveLength(49);
    const checked = inspectGenerationModelCatalog(live.models, liveCreate);
    expect(checked).toHaveLength(49);
    expect(checked.filter(item => item.status !== "compatible")).toEqual([]);
    expect(checked.every(item => item.verifiedGeneration === false)).toBe(true);
    expect(live).toEqual(before);
  }, 30_000);

  it.each([catalogImageModel, catalogVideoModel])("keeps canonical identity and request projection independent of a different display label", makeModel => {
    const model = makeModel();
    const expected = inspectGenerationModelCatalog([model], catalogCreateDocument());
    model.model_display_name = "展示标签，不是提交模型编号";
    expect(officialModelAdaptationFailure(model, true)).toBeNull();
    expect(inspectGenerationModelCatalog([model], catalogCreateDocument())).toEqual(expected);
  });

  it.each([null, 1, true, [], { required: true }, "a".repeat(257)])("rejects malformed display metadata rather than ignoring a structure: %j", label => {
    const model = catalogVideoModel(); model.model_display_name = label;
    expect(officialModelAdaptationFailure(model, true)).toBe("模型显示名称声明无效");
    expect(inspectGenerationModelCatalog([model], catalogCreateDocument())[0]).toMatchObject({ status: "needs-adaptation", verifiedGeneration: false });
  });

  it.each(["display_metadata", "face_authorization", "required", "if"])("does not whitelist other top-level fields: %s", key => {
    const model = catalogVideoModel();
    model.model_display_name = model.model_name;
    model[key] = key === "required" ? ["consent"] : { required: true };
    expect(officialModelAdaptationFailure(model, true)).toContain("顶层声明");
  });

  it("still rejects a new nested audit mechanism alongside a valid display label", () => {
    const model = catalogImageModel(); model.model_display_name = model.model_name;
    model.agent_schema.params.face_authorization = { supported: true, required: true };
    expect(inspectGenerationModelCatalog([model], catalogCreateDocument())[0]).toMatchObject({ status: "needs-adaptation", reason: expect.stringContaining("审核") });
  });
});
