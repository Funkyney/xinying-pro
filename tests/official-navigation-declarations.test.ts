import { describe, expect, it } from "vitest";
import { inspectOfficialCapabilityContract } from "../src/main/official-mcp/capability-inspection";

const inspect = (response: unknown, request: unknown = {}) => inspectOfficialCapabilityContract({ api_code: "mproject_list", operation: "query",
  request_schema: request, response_schema: response }, "mproject_list") as any;
const survey = (response: unknown) => inspect(response).navigationDeclarations?.response;

describe("readonly directory, conversation and favorite schema observations", () => {
  it("sees nested session declarations even when an unrelated constraint prevents executable projection", () => {
    const schema = { type: "object", properties: { data: { properties: { list: { type: "array", items: { properties: {
      avp_session_id: { type: "string", pattern: "^[a-z]+$" }, session_name: { type: "string" }, is_favorite: { type: "boolean" },
    } } } } } } };
    const report = inspect(schema, { properties: { filter_avp_session_id: { type: "string", pattern: "x" } } });
    expect(report.requestProjection.status).toBe("unresolved");
    expect(report.navigationDeclarations.request.fields).toContainEqual(expect.objectContaining({ path: "filter_avp_session_id", types: ["string"] }));
    expect(report.navigationDeclarations.response).toMatchObject({ status: "inspected", incompleteReasons: [], fields: expect.arrayContaining([
      { path: "data.list[].avp_session_id", locations: ["nested"], types: ["string"], booleanSchemas: [] },
      { path: "data.list[].is_favorite", locations: ["nested"], types: ["boolean"], booleanSchemas: [] },
    ]) });
  });
  it("exports a fixed vocabulary, not examples, defaults, annotations, raw schemas or secrets", () => {
    const input = { properties: { data: { properties: { access_token: { type: "string", default: "secret-value" },
      context_ref: {}, private_container: { properties: { session_id: { const: "private-id" } } },
      "data.session_id": {}, favorite: { type: "boolean", default: true, description: "private-description" },
    } } }, examples: [{ session_id: "private-example" }], $defs: { unused: { properties: { conversation_id: {} } } } };
    const before = JSON.stringify(input), result = survey(input);
    expect(result.status).toBe("inspected"); expect(result.omittedFieldCount).toBe(4);
    expect(result.fields.map((field: any) => field.path)).toEqual(["data", "data.favorite"]);
    expect(JSON.stringify(result)).not.toMatch(/private|secret|access_token|context_ref|default|description|examples|unused|const/);
    expect(JSON.stringify(input)).toBe(before);
  });
  it("follows bounded local references at their actual data paths and not unused definitions", () => {
    const result = survey({ $defs: { row: { properties: { session_id: { type: "string" } } }, unused: { properties: { favorite_status: {} } } },
      properties: { data: { type: "array", items: { $ref: "#/$defs/row" } }, items: { $ref: "#/$defs/row" } } });
    expect(result.incompleteReasons).toEqual([]);
    expect(result.fields.map((field: any) => field.path)).toEqual(["data", "data[]", "data[].session_id", "items", "items.session_id"]);
  });
  it("keeps branch, tuple, contains and negated sightings separate from unconditional fields", () => {
    const result = survey({ anyOf: [{ properties: { session_id: { type: "string" } } }], not: { properties: { session_id: { type: "null" } } },
      properties: { items: { type: "array", items: [{ properties: { favorite: true } }], contains: { properties: { favorite: false } } } } });
    expect(result.fields).toContainEqual({ path: "session_id", locations: ["branch", "negated"], types: ["null", "string"], booleanSchemas: [] });
    expect(result.fields).toContainEqual({ path: "items[].favorite", locations: ["branch"], types: [], booleanSchemas: [false, true] });
  });
  it.each(["https://invalid/schema", "#/$defs/missing", "#/$defs/bad~2pointer", 5])("marks unresolved references without guessing or fetching %s", reference => {
    const result = survey({ properties: { session_id: { type: "string" } }, $ref: reference });
    expect(result.status).toBe("inspected"); expect(result.incompleteReasons).toContain("unresolved-reference");
    expect(result.fields.map((field: any) => field.path)).toEqual(["session_id"]);
    expect(JSON.stringify(result)).not.toContain("invalid/schema");
  });
  it("does not reinterpret nested reference scopes as root references", () => {
    const result = survey({ $defs: { row: { properties: { conversation_id: {} } } }, properties: {
      data: { $id: "https://invalid/scope", $ref: "#/$defs/row", properties: { session_id: {} } },
    } });
    expect(result.incompleteReasons).toEqual(["reference-scope-not-interpreted", "unresolved-reference"]);
    expect(result.fields.map((field: any) => field.path)).toEqual(["data", "data.session_id"]);
  });
  it.each(["#/examples/0", "#/default", "#/arbitrary", "#/$defs/row/description"])("does not treat an annotation or arbitrary JSON object as a schema via %s", reference => {
    const fake = { properties: { session_id: { type: "string" } } };
    const result = survey({ examples: [fake], default: fake, arbitrary: fake, $defs: { row: { description: fake } }, $ref: reference });
    expect(result.fields).toEqual([]); expect(result.incompleteReasons).toContain("unresolved-reference");
  });
  it("does not compile schema regexes or invent names for dynamic properties", () => {
    const result = survey({ properties: { is_collect: { type: "boolean", pattern: "(a+)+$" } },
      patternProperties: { "(a+)+$": { properties: { session_id: {} } } }, additionalProperties: { properties: { conversation_id: {} } } });
    expect(result.incompleteReasons).toEqual(["dynamic-properties-not-inspected"]);
    expect(result.fields.map((field: any) => field.path)).toEqual(["is_collect"]);
  });
  it("retains bounded observations while marking a cyclic local reference incomplete", () => {
    const result = survey({ $defs: { row: { properties: { session_id: {} }, allOf: [{ $ref: "#/$defs/row" }] } }, $ref: "#/$defs/row" });
    expect(result.status).toBe("inspected"); expect(result.incompleteReasons).toContain("reference-cycle");
    expect(result.fields.map((field: any) => field.path)).toEqual(["session_id"]);
  });
  it.each([null, [], "private-text", { properties: { data: { type: "string", default: "x".repeat(512 * 1024) } } }])("does not call invalid or oversized metadata complete %#", input => {
    expect(survey(input)).toEqual({ status: "unresolved" });
  });
  it("marks malformed structural containers incomplete without returning their payload", () => {
    const result = survey({ properties: { data: { properties: "private-payload" }, session_id: { type: "private-type" } }, allOf: "private-branch" });
    expect(result.incompleteReasons).toEqual(["invalid-schema-shape"]); expect(JSON.stringify(result)).not.toContain("private");
  });
  it("distinguishes absent metadata from an observed empty schema", () => {
    expect(survey(undefined)).toEqual({ status: "not-declared" });
    expect(survey({})).toEqual({ status: "inspected", fields: [], omittedFieldCount: 0, incompleteReasons: [] });
  });
  it("bounds nesting, graph expansion and cyclic JSON without partial success", () => {
    let deep: any = {}; for (let i = 0; i < 35; i++) deep = { properties: { data: deep } };
    const cyclic: any = {}; cyclic.properties = { data: cyclic };
    const wide = { allOf: Array.from({ length: 129 }, () => ({})) };
    for (const input of [deep, cyclic, wide]) expect(survey(input)).toEqual({ status: "unresolved" });
  });
});
