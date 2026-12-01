import { describe, expect, it } from "vitest";
import { inspectOfficialCapabilityContract } from "../src/main/official-mcp/capability-inspection";

const inspect = (request: unknown = {}, response?: unknown) => (inspectOfficialCapabilityContract({ api_code: "material_detail", operation: "query",
  request_schema: request, ...(response === undefined ? {} : { response_schema: response }) }, "material_detail") as any).mediaDeclarations;
const field = (survey: any, path: string) => survey.fields.find((item: any) => item.path === path);

describe("bounded media request/response declaration diagnostics", () => {
  it("shows exact known item paths and explicit types without values or requiredness inference", () => {
    const request = { properties: { image: { type: "array", items: { type: "object", required: ["material_id", "cdn_url"], properties: {
      material_id: { type: "integer" }, cdn_url: { type: "string", default: "https://private.invalid/?token=secret" },
    } } } } };
    const before = JSON.stringify(request), report = inspect(request);
    expect(field(report.request, "image[].cdn_url")).toEqual({ path: "image[].cdn_url", locations: ["nested"], types: ["string"], booleanSchemas: [] });
    expect(field(report.request, "image[].material_id").types).toEqual(["integer"]);
    expect(JSON.stringify(report)).not.toMatch(/private|token|default|required/); expect(JSON.stringify(request)).toBe(before);
  });
  it("resolves reachable local references at their original data locations, not unused definitions", () => {
    const request = { $defs: { roots: { properties: { text: { type: "string" } } }, entry: { properties: { source_asset_id: { type: "string" }, cdn_url: { type: "string" } } },
      unused: { properties: { prompt: { type: "number" } } } }, allOf: [{ $ref: "#/$defs/roots" }],
      properties: { firstFrame: { type: "array", items: { $ref: "#/$defs/entry" } } } };
    const report = inspect(request).request;
    expect(field(report, "text").locations).toEqual(["root"]);
    expect(field(report, "firstFrame[].source_asset_id").locations).toEqual(["nested"]);
    expect(field(report, "prompt")).toBeUndefined();
  });
  it.each(["oneOf", "anyOf"])("labels %s-only item fields as branch observations", keyword => {
    const report = inspect({ properties: { image: { type: "array", items: { [keyword]: [{ properties: { cdn_url: { type: "string" } } }, {}] } } } }).request;
    expect(field(report, "image[].cdn_url").locations).toEqual(["branch"]);
  });
  it("does not turn a tuple position or contains clause into an all-items declaration", () => {
    const report = inspect({ properties: { audio: { type: "array", items: [{ properties: { cdn_url: { type: "string" } } }],
      contains: { properties: { material_id: { type: "integer" } } } } } }).request;
    expect(field(report, "audio[].cdn_url").locations).toEqual(["branch"]);
    expect(field(report, "audio[].material_id").locations).toEqual(["branch"]);
  });
  it("keeps negated and conditional sightings separate from ordinary declarations", () => {
    const report = inspect({ not: { properties: { text: { type: "string" } } }, if: { properties: { prompt: { type: "string" } } } }).request;
    expect(field(report, "text").locations).toEqual(["negated"]); expect(field(report, "prompt").locations).toEqual(["branch"]);
  });
  it("records true and false schemas instead of describing every present key as supported", () => {
    const report = inspect({ properties: { text: false, prompt: true } }).request;
    expect(field(report, "text").booleanSchemas).toEqual([false]); expect(field(report, "prompt").booleanSchemas).toEqual([true]);
  });
  it("does not fabricate types from enum, const, examples, annotations or permissive fields", () => {
    const report = inspect({ properties: { prompt: { const: "private prompt", examples: [{ properties: { text: { type: "number" } } }] } },
      additionalProperties: true, examples: [{ properties: { text: { type: "string" } } }] }).request;
    expect(field(report, "prompt").types).toEqual([]); expect(field(report, "text")).toBeUndefined();
    expect(JSON.stringify(report)).not.toContain("private prompt");
  });
  it("keeps request and response declarations separate, including exact audio metadata paths", () => {
    const response = { properties: { data: { properties: { material_id: { type: "integer" }, cdn_url: { type: "string" }, source_info: {
      properties: { SourceInfo: { properties: { NormalizedFileType: { type: "string" }, NormalizedFormat: { type: "string" }, Duration: { type: "number" } } } },
    } } } } };
    const report = inspect({ properties: { material_id: { type: "integer" } } }, response);
    expect(field(report.request, "cdn_url")).toBeUndefined(); expect(field(report.response, "data.cdn_url").types).toEqual(["string"]);
    expect(field(report.response, "data.source_info.SourceInfo.Duration").types).toEqual(["number"]);
  });
  it("observes documented-shape array positions without promoting them to a singular envelope", () => {
    const report = inspect({}, { properties: { data: { type: "array", items: { properties: { material_id: { type: "integer" } } } } } }).response;
    expect(field(report, "data[].material_id").types).toEqual(["integer"]); expect(field(report, "data.material_id")).toBeUndefined();
  });
  it("does not expose private container names or use a nested coincidence as a root material field", () => {
    const report = inspect({ properties: { confidential_project: { properties: { text: { type: "string" } } }, password: { type: "string" } } },
      { properties: { secret_token: { properties: { cdn_url: { type: "string" } } } } });
    expect(report.request.fields).toEqual([]); expect(report.response.fields).toEqual([]);
    expect(JSON.stringify(report)).not.toMatch(/confidential|password|secret|token/);
  });
  it("explicitly reports an absent response contract as not declared", () => {
    expect(inspect().response).toEqual({ status: "not-declared" });
  });
  it.each(["image[].cdn_url", "data.cdn_url"])("does not treat the literal property %s as a nested path", name => {
    const report = inspect({ properties: { [name]: { type: "string" } } }, { properties: { [name]: { type: "string" } } });
    expect(report.request.fields).toEqual([]); expect(report.response.fields).toEqual([]);
  });
  it.each([null, [], false, { $ref: "https://untrusted.invalid/private" }, { properties: { cdn_url: { pattern: "private-regex" } } }])("keeps an invalid response contract unresolved without leaking it: %j", response => {
    const report = inspect({}, response);
    expect(report.request.status).toBe("inspected"); expect(report.response.status).toBe("unresolved");
    expect(JSON.stringify(report)).not.toMatch(/untrusted|private-regex/);
  });
  it("bounds oversized and cyclic declarations", () => {
    const cyclic: any = {}; cyclic.properties = { data: cyclic };
    for (const response of [cyclic, { description: "x".repeat(513 * 1024) }]) expect(inspect({}, response).response.status).toBe("unresolved");
  });
});
