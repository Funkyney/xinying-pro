import { describe, expect, it } from "vitest";
import { officialCreatePlanningContract } from "../src/main/official-mcp/documented-history";
import { officialRequestProperties, validateOfficialRequest } from "../src/main/official-mcp/request-contract";
import { planOfficialJob } from "../src/main/official-mcp/plan";
import { context, job, model, properties } from "./official-mcp-fixture";

// The Dec 2 live contract supersedes the old bundled prompt+text notes.
// These are synthetic schema constraints, not paid/live API fixtures.
function doc(additions: Record<string, unknown> = {}) {
  const fields: Record<string, unknown> = { ...properties, tools: { type: "array" }, enhance_video_hd: { type: "boolean" } }; delete fields.text;
  return { api_code: "t2v_session_task_create", operation: "create", request_schema: { type: "object", properties: fields, ...additions } };
}
describe("canonical prompt contract without alias supplementation", () => {
  it.each([{}, { additionalProperties: false }, { additionalProperties: { type: "number" } }])("uses only prompt under original constraints %j", additions => {
    const document = doc(additions), before = JSON.stringify(document);
    const contract = officialCreatePlanningContract(document)!;
    expect(contract).not.toHaveProperty("supplementedFields");
    expect(contract.properties).not.toHaveProperty("text");
    const task = job(), plan = planOfficialJob(task, context, [model], contract.properties);
    expect(plan).toMatchObject({ supported: true, body: { prompt: task.promptSnapshot } });
    if (plan.supported) {
      expect(plan.body).not.toHaveProperty("text"); expect(plan.body).not.toHaveProperty("input");
      expect(validateOfficialRequest(document.request_schema, plan.body)).toBeNull();
    }
    expect(JSON.stringify(document)).toBe(before);
    expect(officialRequestProperties(document.request_schema)).not.toHaveProperty("text");
  });
  it("preserves original unevaluatedProperties constraints without adding aliases", () => {
    const document = doc({ $schema: "https://json-schema.org/draft/2020-12/schema", unevaluatedProperties: false });
    const plan = planOfficialJob(job(), context, [model], officialCreatePlanningContract(document)!.properties);
    expect(plan.supported).toBe(true);
    if (plan.supported) expect(validateOfficialRequest(document.request_schema, plan.body)).toBeNull();
  });
  it.each([false, { type: "number" }, { const: "different" }, { type: "string", maxLength: 1 }])("does not send an optional text alias with restriction %j", text => {
    const document = doc(); document.request_schema.properties.text = text;
    const contract = officialCreatePlanningContract(document)!;
    expect(contract.properties.text).toEqual(text);
    const plan = planOfficialJob(job(), context, [model], contract.properties);
    expect(plan.supported).toBe(true);
    if (plan.supported) {
      expect(plan.body).not.toHaveProperty("text");
      expect(validateOfficialRequest(document.request_schema, plan.body)).toBeNull();
    }
  });
  it("does not weaken a schema that explicitly requires an obsolete alias", () => {
    const document = doc({ required: ["text"] });
    const plan = planOfficialJob(job(), context, [model], officialCreatePlanningContract(document)!.properties);
    expect(plan.supported).toBe(true);
    if (plan.supported) expect(validateOfficialRequest(document.request_schema, plan.body)).not.toBeNull();
  });
  it.each(["auto_portrait_audit", "web_search", "output_format", "source_asset_id", "portrait_id", "input", "project_id", "avp_session_id"])("never invents request property %s", field => {
    const document = doc(); delete document.request_schema.properties[field];
    expect(officialCreatePlanningContract(document)!.properties).not.toHaveProperty(field);
  });
  it.each([{ api_code: "other", operation: "create" }, { api_code: "t2v_session_task_create", operation: "query" }])("requires exact API identity/operation", identity => {
    expect(officialCreatePlanningContract({ ...doc(), ...identity })).toBeNull();
  });
  it.each([
    { $ref: "https://invalid.example/remote-schema" },
    { properties: { prompt: {}, model_variant: {}, text: { if: {}, then: {} } } },
    { properties: { prompt: {}, model_variant: {}, aspect: { $ref: "#missing" } } },
  ])("does not bypass unresolved original schema constraints", schema => {
    expect(officialCreatePlanningContract({ ...doc(), request_schema: schema })).toBeNull();
  });
  it.each(["prompt", "model_variant"])("requires an unconditional own %s declaration", name => {
    const document = doc(); delete document.request_schema.properties[name];
    expect(officialCreatePlanningContract(document)).toBeNull();
  });
});
