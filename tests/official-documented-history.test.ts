import { describe, expect, it } from "vitest";
import { officialCreatePlanningContract } from "../src/main/official-mcp/documented-history";
import { officialRequestProperties, validateOfficialRequest } from "../src/main/official-mcp/request-contract";
import { planOfficialJob } from "../src/main/official-mcp/plan";
import { context, job, model, properties } from "./official-mcp-fixture";

// No claim of a newly declared live field. The independent official bundled
// TEXT2VIDEO contract explicitly describes root prompt/text history semantics.
function doc(additions: Record<string, unknown> = {}) {
  const fields: Record<string, unknown> = { ...properties }; delete fields.text;
  return { api_code: "t2v_session_task_create", operation: "create", request_schema: { type: "object", properties: fields, ...additions } };
}
describe("documented history supplement without weakening original schemas", () => {
  it("uses independent official text semantics without claiming it was a schema declaration", () => {
    const document = doc(), before = JSON.stringify(document);
    expect(officialRequestProperties(document.request_schema)).not.toHaveProperty("text");
    const contract = officialCreatePlanningContract(document)!;
    expect(contract.supplementedFields).toEqual(["text"]);
    expect(contract.properties.text).toEqual({ type: "string" });
    const task = job(), plan = planOfficialJob(task, context, [model], contract.properties);
    expect(plan).toMatchObject({ supported: true, body: { prompt: task.promptSnapshot, text: task.promptSnapshot } });
    if (plan.supported) expect(validateOfficialRequest(document.request_schema, plan.body)).toBeNull();
    expect(JSON.stringify(document)).toBe(before);
    expect(officialRequestProperties(document.request_schema)).not.toHaveProperty("text");
  });
  it.each([false, { type: "number" }])("does not bypass an original additionalProperties constraint %j", additionalProperties => {
    const document = doc({ additionalProperties }), contract = officialCreatePlanningContract(document)!;
    const plan = planOfficialJob(job(), context, [model], contract.properties);
    expect(plan.supported).toBe(true);
    if (plan.supported) expect(validateOfficialRequest(document.request_schema, plan.body)).not.toBeNull();
  });
  it("does not bypass original unevaluatedProperties or composed constraints", () => {
    const document = doc({ $schema: "https://json-schema.org/draft/2020-12/schema", unevaluatedProperties: false });
    const contract = officialCreatePlanningContract(document)!;
    const plan = planOfficialJob(job(), context, [model], contract.properties);
    expect(plan.supported).toBe(true);
    if (plan.supported) expect(validateOfficialRequest(document.request_schema, plan.body)).not.toBeNull();
  });
  it.each([false, { type: "number" }, { const: "different" }, { type: "string", maxLength: 1 }])("preserves an explicit original text restriction %j", text => {
    const document = doc(); document.request_schema.properties.text = text;
    const contract = officialCreatePlanningContract(document)!;
    expect(contract.supplementedFields).toEqual([]); expect(contract.properties.text).toEqual(text);
    const plan = planOfficialJob(job(), context, [model], contract.properties);
    if (plan.supported) expect(validateOfficialRequest(document.request_schema, plan.body)).not.toBeNull();
    else expect(plan.reason).toContain("prompt/text");
  });
  it.each(["auto_portrait_audit", "web_search", "output_format", "source_asset_id", "portrait_id", "input", "project_id", "avp_session_id"])("never supplements unrelated parameter %s", field => {
    const document = doc(); delete document.request_schema.properties[field];
    const contract = officialCreatePlanningContract(document)!;
    expect(contract.properties).not.toHaveProperty(field); expect(contract.supplementedFields).toEqual(["text"]);
  });
  it.each([
    { api_code: "other", operation: "create" }, { api_code: "t2v_session_task_create", operation: "query" },
  ])("does not extend a different API or operation", identity => {
    expect(officialCreatePlanningContract({ ...doc(), ...identity })).toBeNull();
  });
  it.each([
    { $ref: "https://invalid.example/remote-schema" },
    { properties: { prompt: {}, model_variant: {}, text: { if: {}, then: {} } } },
    { properties: { prompt: {}, model_variant: {}, aspect: { $ref: "#missing" } } },
  ])("does not bypass an unresolved original schema", schema => {
    expect(officialCreatePlanningContract({ ...doc(), request_schema: schema })).toBeNull();
  });
  it("requires the actual API's unconditional prompt/model declarations", () => {
    const document = doc(); delete document.request_schema.properties.prompt;
    expect(officialCreatePlanningContract(document)).toBeNull();
  });
});
