import { afterEach, describe, expect, it, vi } from "vitest";
import { officialMaterialDetailContractFailure } from "../src/main/official-mcp/uploaded-material";
import { preflightOfficialMaterialDetailRequest, validateOfficialRequest } from "../src/main/official-mcp/request-contract";
import { materialDetailRootDoc } from "./official-material-fixture";
import observed from "./fixtures/official-material-detail-20261217.json";

afterEach(() => vi.unstubAllGlobals());
const request = (): Record<string, any> => ({ type: "object", properties: { material_id: { type: "integer", minimum: 1 } },
  required: ["material_id"], additionalProperties: false });

describe("material-detail request preflight before any upload receipt exists", () => {
  it("accepts the exact observed public request declaration without a fabricated dispatched ID", () => {
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("No networking from a declaration preflight"); }));
    const before = JSON.stringify(observed);
    expect(preflightOfficialMaterialDetailRequest(observed.request_schema)).toBeNull();
    expect(officialMaterialDetailContractFailure(observed, undefined, "image/png")).toBeNull();
    expect(JSON.stringify(observed)).toBe(before); expect(fetch).not.toHaveBeenCalled();
  });
  it.each(["project_id", "session_id", "future_required_parameter"])("rejects additional required %s rather than adopting a default", field => {
    const schema = request(); schema.required.push(field); schema.properties[field] = { type: "string", default: "not-consent" };
    const before = JSON.stringify(schema);
    expect(preflightOfficialMaterialDetailRequest(schema)).not.toBeNull();
    const doc = materialDetailRootDoc(); doc.request_schema = schema as any;
    expect(officialMaterialDetailContractFailure(doc, undefined, "image/png")).toContain("上传前请求参数");
    expect(JSON.stringify(schema)).toBe(before);
  });
  it.each(["$defs", "definitions"])("keeps the original root for %s references and their required fields", definitions => {
    const schema = { [definitions]: { request: request(), id: { type: "integer", minimum: 1 } }, $ref: `#/${definitions}/request` };
    (schema[definitions] as any).request.properties.material_id = { $ref: `#/${definitions}/id` };
    expect(preflightOfficialMaterialDetailRequest(schema)).toBeNull();
    (schema[definitions] as any).request.required.push("project_id");
    expect(preflightOfficialMaterialDetailRequest(schema)).not.toBeNull();
  });
  it("retains independent allOf object constraints without moving them into a different evaluation scope", () => {
    expect(preflightOfficialMaterialDetailRequest({ allOf: [request(), { minProperties: 1, maxProperties: 1 }] })).toBeNull();
    expect(preflightOfficialMaterialDetailRequest({ allOf: [request(), { required: ["project_id"] }] })).not.toBeNull();
  });
  it.each([{ minProperties: 2 }, { maxProperties: 0 }])("does not defer object-wide property limits %j", bound => {
    expect(preflightOfficialMaterialDetailRequest({ ...request(), ...bound })).not.toBeNull();
  });
  it("does not apply optional defaults, persist a placeholder or mutate the original schema", () => {
    const schema = request(); schema.properties.project_id = { type: "string", default: "not-sent" };
    const before = JSON.stringify(schema);
    expect(preflightOfficialMaterialDetailRequest(schema)).toBeNull();
    expect(JSON.stringify(schema)).toBe(before);
    expect(validateOfficialRequest(schema, { material_id: 17 })).toBeNull();
    expect(validateOfficialRequest(schema, { material_id: null })).not.toBeNull();
  });
  it.each([
    { if: { required: ["material_id"] }, then: { required: ["project_id"] } },
    { then: {} }, { else: {} }, { anyOf: [{}, {}] }, { oneOf: [{}, {}] }, { not: {} },
    { dependencies: { material_id: ["project_id"] } }, { dependentRequired: { material_id: ["project_id"] } },
    { dependentSchemas: { material_id: { required: ["project_id"] } } },
    { enum: [{ material_id: 17 }] }, { const: { material_id: 17 } },
  ])("does not guess value-dependent root constraints %j", extra => {
    expect(preflightOfficialMaterialDetailRequest({ ...request(), ...extra })).not.toBeNull();
  });
  it.each([false, { allOf: [false] }])("rejects a forbidden material identity declaration %j", spec => {
    const schema = request(); schema.properties.material_id = spec;
    expect(preflightOfficialMaterialDetailRequest(schema)).not.toBeNull();
  });
  it.each([
    {}, false, null, { $ref: "https://example.invalid/request.json" },
    { $defs: { loop: { $ref: "#/$defs/loop" } }, $ref: "#/$defs/loop" },
  ])("rejects missing, malformed, remote or cyclic request declarations %j", schema => {
    expect(preflightOfficialMaterialDetailRequest(schema)).not.toBeNull();
  });
  it("still validates the REAL numeric receipt against the unmodified complete declaration", () => {
    const doc = materialDetailRootDoc();
    (doc.request_schema.properties.material_id as any).enum = [18];
    expect(officialMaterialDetailContractFailure(doc, undefined, "image/png")).toBeNull();
    expect(officialMaterialDetailContractFailure(doc, 17, "image/png")).not.toBeNull();
    expect(officialMaterialDetailContractFailure(doc, 18, "image/png")).toBeNull();
    expect(officialMaterialDetailContractFailure(doc, "18" as unknown as number, "image/png")).not.toBeNull();
  });
});
