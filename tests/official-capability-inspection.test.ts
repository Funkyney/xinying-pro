import { describe, expect, it } from "vitest";
import { inspectOfficialCapabilityContract, officialCapabilityCodes } from "../src/main/official-mcp/capability-inspection";

describe("bounded readonly official capability metadata", () => {
  it("projects unique catalogue identifiers, not entries, examples or unrelated metadata", () => {
    const payload = { data: { categories: [{ apis: [{ api_code: "video_create", description: "private description", examples: [{ api_code: "fake_example" }] },
      { api_code: "image_create" }, { api_code: "video_create" }] }] }, metadata: [{ api_code: "fake_metadata" }], examples: [{ api_code: "fake_root_example" }] };
    const before = JSON.stringify(payload);
    expect(officialCapabilityCodes(payload)).toEqual(["image_create", "video_create"]);
    expect(JSON.stringify(payload)).toBe(before);
  });
  it.each([null, [], {}, { apis: [] }, { descriptions: [{ api_code: "not_catalogue" }] }, { apis: [{ api_code: "https://invalid" }] },
    { apis: [{ api_code: "x".repeat(97) }] }, { apis: [{ api_code: "valid" }, { api_code: 1 }] },
    { apis: Array.from({ length: 513 }, (_, i) => ({ api_code: `api_${i}` })) }, { data: "x".repeat(1024 * 1024) },
  ].map(payload => ({ payload })))("rejects unknown, empty or oversized catalogues without a no-API conclusion %#", ({ payload }) => {
    expect(() => officialCapabilityCodes(payload)).toThrow(/无法安全识别/);
  });
  it("rejects cycles, excessive depth and traversal size", () => {
    const cyclic: any = {}; cyclic.data = cyclic;
    let deep: any = { apis: [{ api_code: "api" }] }; for (let i = 0; i < 22; i++) deep = { data: deep };
    for (const value of [cyclic, deep, { data: Array.from({ length: 8200 }, () => ({})) }]) expect(() => officialCapabilityCodes(value)).toThrow();
  });
  it("returns public root field names only, resolves local references, and does not leak defaults or raw fields", () => {
    const document = { api_code: "video_create", operation: "create", description: "private-description", request_schema: {
      type: "object", $defs: { base: { properties: { prompt: { type: "string", default: "private-prompt" }, tools: { type: "array", items: { type: "string" } } } } },
      allOf: [{ $ref: "#/$defs/base" }], properties: { access_token: { type: "string" }, context_ref: {}, password: {},
        "not a public identifier": {}, auto_portrait_audit: { type: "boolean", default: false } },
    } };
    const before = JSON.stringify(document), report = inspectOfficialCapabilityContract(document, "video_create");
    expect(report).toMatchObject({ apiCode: "video_create", operation: "create", requestProjection: { status: "resolved", fields: ["auto_portrait_audit", "prompt", "tools"], omittedFieldCount: 4 } });
    expect(JSON.stringify(report)).not.toMatch(/private|password|access_token|context_ref|default|request_schema/);
    expect(JSON.stringify(document)).toBe(before);
  });
  it.each([{}, { api_code: "other", request_schema: {} }, { api_code: "video_create", request_schema: [] }])("rejects mismatched document identities %#", document => {
    expect(() => inspectOfficialCapabilityContract(document, "video_create")).toThrow();
  });
  it("reports unresolved declarations rather than inventing paths or support", () => {
    expect(inspectOfficialCapabilityContract({ api_code: "video_create", request_schema: { $ref: "https://invalid/schema" } }, "video_create"))
      .toMatchObject({ operation: "other", requestProjection: { status: "unresolved", issue: { reason: "unsupported-reference" } } });
  });
});
