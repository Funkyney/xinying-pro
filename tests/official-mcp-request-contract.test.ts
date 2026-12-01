import { afterEach, describe, expect, it, vi } from "vitest";
import { officialRequestProperties, preflightOfficialRequest, validateOfficialRequest } from "../src/main/official-mcp/request-contract";
import { reference } from "./official-mcp-fixture";
import type { OfficialMaterial } from "../src/main/official-mcp/plan";

const property = (schema: unknown) => ({ properties: { prompt: schema } });
const material = { type: "object", oneOf: [
  { required: ["material_id"], properties: { material_id: { type: "integer", minimum: 1 } }, additionalProperties: false },
  { required: ["portrait_id"], properties: { portrait_id: { type: "string", minLength: 8 } }, additionalProperties: false },
] };
const materials: OfficialMaterial[] = [{ slot: "image", reference: reference("first") }, { slot: "image", value: { portrait_id: "portrait-p" } }, { slot: "image", reference: reference("last") }];

describe("unconditional request declarations used by official planning", () => {
  it("combines root/allOf declarations and local references without inventing nested body paths", () => {
    const schema = { definitions: { "common/fields~": { properties: { prompt: { type: "string", maxLength: 10 } } },
      unused: { properties: { guessed_flag: {} } } }, properties: { model_variant: {} },
      allOf: [{ $ref: "#/definitions/common~1fields~0" }, { properties: { web_search: { type: "boolean", default: false } } }],
      anyOf: [{ properties: { branch_only: {} } }, {}],
      if: { properties: { condition_only: {} } }, then: { properties: { then_only: {} } } };
    const before = JSON.stringify(schema), result = officialRequestProperties(schema);
    expect(result).toEqual({ model_variant: {}, prompt: { type: "string", maxLength: 10 }, web_search: { type: "boolean", default: false } });
    expect(JSON.stringify(schema)).toBe(before);
    result!.web_search.default = true;
    expect(JSON.stringify(schema)).toBe(before);
  });
  it("never flattens a nested options object or an unreferenced definition into request fields", () => {
    const result = officialRequestProperties({ properties: { options: { properties: { web_search: { type: "boolean" } } } },
      definitions: { hidden: { properties: { auto_portrait_audit: {} } } } });
    expect(Object.keys(result!)).toEqual(["options"]);
    expect(result!.web_search).toBeUndefined(); expect(result!.auto_portrait_audit).toBeUndefined();
  });
  it("retains explicit false schemas and equal repeated declarations", () => {
    expect(officialRequestProperties({ properties: { prompt: {}, is_draft: false }, allOf: [{ properties: { prompt: {} } }] }))
      .toEqual({ prompt: {}, is_draft: false });
  });
  it.each([
    { properties: { web_search: { default: false } }, allOf: [{ properties: { web_search: { default: true } } }] },
    { properties: { duration: { minimum: 4 } }, allOf: [{ properties: { duration: { maximum: 10 } } }] },
    { properties: { web_search: { anyOf: [{ const: false }, { const: true, default: true }] } } },
    { properties: { prompt: {} }, allOf: [false] },
    { $ref: "#/definitions/missing" }, { $ref: "https://private.example/schema" },
    { definitions: { loop: { $ref: "#/definitions/loop" } }, $ref: "#/definitions/loop" },
  ])("refuses ambiguity/opaque defaults/unsafe references before planning %#", schema => {
    expect(officialRequestProperties(schema)).toBeNull();
  });
  it.each([
    { definitions: { option: { type: "boolean", default: true } }, properties: { web_search: { $ref: "#/definitions/option" } } },
    { properties: { web_search: { allOf: [{ type: "boolean" }, { default: true }] } } },
  ])("preserves an unambiguous referenced/composed default instead of hiding it %#", schema => {
    expect(officialRequestProperties(schema)).toEqual({ web_search: { type: "boolean", default: true } });
    expect(validateOfficialRequest(schema, { web_search: false })).toBeNull();
    expect(validateOfficialRequest(schema, { web_search: "false" })).not.toBeNull();
  });
});

describe("official request JSON Schema validation (no network, defaults or body rewriting)", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  it("enforces object properties and required even without an explicit root type", () => {
    const schema = { ...property({ type: "string", minLength: 3 }), required: ["prompt"] };
    expect(validateOfficialRequest(schema, { prompt: "abc" })).toBeNull();
    for (const value of [{}, { prompt: "ab" }, { prompt: 123 }]) expect(validateOfficialRequest(schema, value)).not.toBeNull();
  });
  it.each([
    [{ enum: ["abcd"], maxLength: 3 }, "abcd"],
    [{ const: "abcd", maxLength: 3 }, "abcd"],
    [{ enum: [4], type: "string" }, 4],
    [{ const: 4, minimum: 5 }, 4],
    [{ type: "integer", enum: [1.5] }, 1.5],
    [{ type: "string", minLength: 3 }, "ab"],
    [{ type: "number", minimum: 2 }, 1],
    [{ type: "number", exclusiveMaximum: 2 }, 2],
    [{ type: "number", multipleOf: 2 }, 3],
  ])("does not lose sibling constraints %#", (schema, prompt) => {
    expect(validateOfficialRequest(property(schema), { prompt })).not.toBeNull();
  });
  it.each([
    [{ type: "array", minItems: 2 }, [1]],
    [{ type: "array", maxItems: 1 }, [1, 2]],
    [{ minItems: 2 }, [1]],
    [{ uniqueItems: true }, [{ id: 1, name: "a" }, { name: "a", id: 1 }]],
    [{ minProperties: 2 }, { a: 1 }],
    [{ maxProperties: 1 }, { a: 1, b: 2 }],
  ])("checks collection bounds even when items/type are omitted %#", (schema, prompt) => {
    expect(validateOfficialRequest(property(schema), { prompt })).not.toBeNull();
  });
  it("never inserts defaults, removes properties, coerces values or mutates frozen inputs", () => {
    const schema = { required: ["duration"], properties: { duration: { type: "integer", default: 5 } }, additionalProperties: false };
    const body = Object.freeze({}); expect(validateOfficialRequest(schema, body)).not.toBeNull(); expect(body).toEqual({});
    expect(validateOfficialRequest(schema, { duration: "5" })).not.toBeNull();
    const extra = Object.freeze({ duration: 5, private: "do-not-remove" }); expect(validateOfficialRequest(schema, extra)).not.toBeNull(); expect(extra.private).toBe("do-not-remove");
    const prompt = "  原样提示词。\r\n😀  ";
    const exact = Object.freeze({ prompt, image: Object.freeze([Object.freeze({ material_id: 7 }), Object.freeze({ material_id: 2 })]) });
    expect(validateOfficialRequest({ properties: { prompt: { const: prompt }, image: { type: "array", items: material } } }, exact)).toBeNull();
    expect(exact.prompt).toBe(prompt); expect(exact.image.map(item => item.material_id)).toEqual([7, 2]);
    expect(schema.properties.duration.default).toBe(5);
  });
  it("supports exact oneOf/allOf/not/if and local definitions without weakening branches", () => {
    const schema = { definitions: { value: { type: "integer", minimum: 1 } }, properties: { duration: { $ref: "#/definitions/value" } },
      allOf: [{ required: ["duration"] }, { not: { properties: { duration: { const: 2 } } } }],
      if: { properties: { duration: { const: 1 } } }, then: { required: ["prompt"] },
      oneOf: [{ properties: { duration: { maximum: 2 } } }, { properties: { duration: { minimum: 2 } } }] };
    expect(validateOfficialRequest(schema, { duration: 1, prompt: "exact" })).toBeNull();
    expect(validateOfficialRequest(schema, { duration: 3 })).toBeNull();
    for (const body of [{ duration: 0 }, { duration: 1 }, { duration: 2 }, { duration: "3" }]) expect(validateOfficialRequest(schema, body)).not.toBeNull();
  });
  it.each(["https://json-schema.org/draft/2019-09/schema", "https://json-schema.org/draft/2020-12/schema"])("honors %s dependencies and unevaluated properties", $schema => {
    const schema = { $schema, properties: { prompt: { type: "string" }, duration: { type: "integer" } }, dependentRequired: { prompt: ["duration"] }, unevaluatedProperties: false };
    expect(validateOfficialRequest(schema, { prompt: "abc", duration: 5 })).toBeNull();
    expect(validateOfficialRequest(schema, { prompt: "abc" })).not.toBeNull();
    expect(validateOfficialRequest(schema, { prompt: "abc", duration: 5, extra: true })).not.toBeNull();
  });
  it("supports escaped local JSON pointers and root IDs, but not new nested reference scopes", () => {
    const schema = { $id: "https://contracts.example/not-fetched", $defs: { "a/b~c": { type: "integer" } }, properties: { duration: { $ref: "#/$defs/a~1b~0c" } } };
    expect(validateOfficialRequest(schema, { duration: 5 })).toBeNull();
    expect(validateOfficialRequest(schema, { duration: "5" })).not.toBeNull();
    expect(validateOfficialRequest({ properties: { prompt: { $id: "local", type: "string" } } }, { prompt: "a" })).not.toBeNull();
  });
  it("validates real calendar dates and bounded format strings, not a fast approximation", () => {
    expect(validateOfficialRequest(property({ format: "date" }), { prompt: "2024-02-29" })).toBeNull();
    expect(validateOfficialRequest(property({ format: "date" }), { prompt: "2026-02-31" })).not.toBeNull();
    expect(validateOfficialRequest(property({ format: "uri" }), { prompt: "https://media.example/original.png" })).toBeNull();
    expect(validateOfficialRequest(property({ format: "uri" }), { prompt: "https://example/" + "x".repeat(8192) })).not.toBeNull();
  });
  it.each([
    { properties: { prompt: { pattern: "(a+)+$" } } }, { $ref: "https://example/private" }, { $ref: "#/missing" },
    { $async: true }, { properties: { prompt: { transform: ["trim"] } } }, { properties: { prompt: { format: "unrecognized" } } },
    { properties: { prompt: { minimum: "5" } } }, { properties: { prompt: { minLength: -1 } } },
    { definitions: { value: { type: "string" } }, properties: { prompt: { $ref: "#/definitions/value", maxLength: 3 } } },
    { $schema: "http://json-schema.org/draft-04/schema#" }, { $ref: "#/enum/0", enum: [{ type: "integer" }] },
  ])("rejects unsupported or malformed contracts without network access %#", schema => {
    const fetch = vi.fn(() => { throw Error("network forbidden"); }); vi.stubGlobal("fetch", fetch);
    expect(validateOfficialRequest(schema, { prompt: "private-prompt" })).not.toBeNull(); expect(fetch).not.toHaveBeenCalled();
  });
  it("bounds depth, node count, total bytes, cycles and exponentially shared reference graphs", () => {
    let deep: unknown = {}; for (let i = 0; i < 34; i++) deep = { properties: { x: deep } };
    const defs: Record<string, unknown> = { n0: { type: "string" } };
    for (let i = 1; i < 20; i++) defs[`n${i}`] = { allOf: [{ $ref: `#/$defs/n${i - 1}` }, { $ref: `#/$defs/n${i - 1}` }] };
    const cyclic: Record<string, unknown> = {}; cyclic.self = cyclic;
    for (const schema of [deep, cyclic, { description: "x".repeat(512 * 1024) }, { properties: Object.fromEntries(Array.from({ length: 4097 }, (_, index) => [`x${index}`, {}])) },
      { $defs: { loop: { $ref: "#/$defs/loop" } } }, { $defs: defs, properties: { prompt: { $ref: "#/$defs/n19" } } }]) {
      expect(validateOfficialRequest(schema, {})).not.toBeNull();
    }
    expect(validateOfficialRequest({}, { prompt: "x".repeat(2 * 1024 * 1024) })).not.toBeNull();
    expect(validateOfficialRequest({}, { duration: Number.NaN })).not.toBeNull();
    expect(validateOfficialRequest({}, { duration: undefined })).not.toBeNull();
  });
  it("returns no private values, paths, arbitrary property names or compiler messages", () => {
    const secret = "SecretCustomerName", body = { [secret]: "C:\\private\\sensitive.png", prompt: "private prompt" };
    const failure = validateOfficialRequest({ properties: { [secret]: { const: "other-private-value" } } }, body)!;
    for (const privateValue of [secret, body[secret], body.prompt, "other-private-value", "validate0"]) expect(failure).not.toContain(privateValue);
  });
});

describe("local-only material preflight and full receipt-ID validation", () => {
  const schema = () => ({ required: ["prompt", "image"], properties: { prompt: { type: "string", minLength: 1 }, image: { type: "array", minItems: 3, maxItems: 3, items: material, uniqueItems: true } } });
  it("defers only uploaded identities and keeps exact known portraits/order/body/schema intact", () => {
    const contract = schema(), before = JSON.stringify(contract), body = Object.freeze({ prompt: "  原文\n" });
    expect(preflightOfficialRequest(contract, body, materials)).toBeNull();
    expect(body).toEqual({ prompt: "  原文\n" }); expect(JSON.stringify(contract)).toBe(before);
    const actual = { ...body, image: [{ material_id: 9 }, { portrait_id: "portrait-p" }, { material_id: 3 }] };
    expect(validateOfficialRequest(contract, actual)).toBeNull();
    expect(actual.image).toEqual([{ material_id: 9 }, { portrait_id: "portrait-p" }, { material_id: 3 }]);
    expect(validateOfficialRequest(contract, { ...actual, image: [null, ...actual.image.slice(1)] })).not.toBeNull();
  });
  it("still checks known portrait constraints even when the same array has pending uploads", () => {
    const invalid: OfficialMaterial[] = [...materials]; invalid[1] = { slot: "image", value: { portrait_id: "bad" } };
    expect(preflightOfficialRequest(schema(), { prompt: "abc" }, invalid)).not.toBeNull();
  });
  it("catches scalars, new required fields and array counts before upload", () => {
    expect(preflightOfficialRequest(schema(), { prompt: 5 }, materials)).not.toBeNull();
    expect(preflightOfficialRequest({ ...schema(), required: ["new_field"] }, { prompt: "abc" }, materials)).not.toBeNull();
    expect(preflightOfficialRequest(schema(), { prompt: "abc" }, materials.slice(0, 2))).not.toBeNull();
    expect(preflightOfficialRequest({ properties: { image: { type: "array", maxItems: 2 } } }, { prompt: "abc" }, materials)).not.toBeNull();
  });
  it("fully validates actual material IDs and equality after uploads", () => {
    const body = { prompt: "abc", image: [{ material_id: 9 }, { portrait_id: "portrait-p" }, { material_id: 9 }] };
    expect(validateOfficialRequest(schema(), body)).not.toBeNull();
    body.image[2] = { material_id: -1 }; expect(validateOfficialRequest(schema(), body)).not.toBeNull();
    body.image[2] = { material_id: 8 }; expect(validateOfficialRequest(schema(), body)).toBeNull();
  });
  it.each([false, { type: "array", items: false }, { type: "array", items: [material], additionalItems: false }])("never relaxes forbidden slots/items or tuple bounds %#", image => {
    expect(preflightOfficialRequest({ properties: { image } }, { prompt: "abc" }, materials)).not.toBeNull();
  });
  it("supports draft2020 prefix items and original item fallback without changing the original contract", () => {
    const contract = { $schema: "https://json-schema.org/draft/2020-12/schema", properties: { image: { type: "array", prefixItems: [material], items: material, minItems: 3, maxItems: 3 } } };
    expect(preflightOfficialRequest(contract, { prompt: "abc" }, materials)).toBeNull();
    expect(contract.properties.image.prefixItems).toEqual([material]);
    expect(validateOfficialRequest(contract, { image: [{ material_id: 1 }, { portrait_id: "portrait-p" }, { material_id: 2 }] })).toBeNull();
    expect(validateOfficialRequest(contract, { image: [{ material_id: 1 }, { portrait_id: "bad" }, { material_id: 2 }] })).not.toBeNull();
  });
  it("validates all-known materials and referenced pending slots, but rejects opaque contains constraints", () => {
    const known: OfficialMaterial[] = [{ slot: "image", value: { portrait_id: "bad" } }];
    expect(preflightOfficialRequest({ properties: { image: { items: material } } }, {}, known)).not.toBeNull();
    expect(preflightOfficialRequest({ $defs: { slot: { type: "array", items: material } }, properties: { image: { $ref: "#/$defs/slot" } } }, {}, materials)).toBeNull();
    expect(preflightOfficialRequest({ $defs: { slot: { type: "array", items: material, contains: material } }, properties: { image: { $ref: "#/$defs/slot" } } }, {}, materials)).toContain("上传前安全核对");
  });
  it("keeps every root allOf constraint and the original schema while deferring only upload IDs", () => {
    const contract = { allOf: [schema(), { properties: { prompt: { minLength: 3 }, image: { minItems: 3, maxItems: 3 } } }] };
    const before = JSON.stringify(contract);
    expect(preflightOfficialRequest(contract, { prompt: "abc" }, materials)).toBeNull();
    expect(preflightOfficialRequest(contract, { prompt: "ab" }, materials)).not.toBeNull();
    expect(preflightOfficialRequest(contract, { prompt: "abc" }, materials.slice(1))).not.toBeNull();
    const actual = { prompt: "abc", image: [{ material_id: 9 }, { portrait_id: "portrait-p" }, { material_id: 3 }] };
    expect(validateOfficialRequest(contract, actual)).toBeNull();
    expect(validateOfficialRequest(contract, { ...actual, image: [null, ...actual.image.slice(1)] })).not.toBeNull();
    expect(JSON.stringify(contract)).toBe(before);
  });
  it("isolates root-referenced pending uploads while preserving a definition shared by another location", () => {
    const contract = { definitions: { request: schema(), saved: schema() }, $ref: "#/definitions/request" };
    Object.assign(contract.definitions.request.properties, { nested: { $ref: "#/definitions/saved" } });
    const before = JSON.stringify(contract);
    expect(preflightOfficialRequest(contract, { prompt: "abc" }, materials)).toBeNull();
    expect(preflightOfficialRequest(contract, { prompt: "abc", nested: { prompt: "abc", image: [null, null, null] } }, materials)).not.toBeNull();
    expect(JSON.stringify(contract)).toBe(before);
    const known: OfficialMaterial[] = materials.map((_item, i) => ({ slot: "image", value: { material_id: i + 1 } }));
    expect(preflightOfficialRequest(contract, { prompt: "abc" }, known)).toBeNull();
  });
  it("bounds expanded preflight tuples, so pending uploads cannot amplify validator compilation", () => {
    const broad = { properties: Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`f${i}`, { type: "string" }])) };
    const many: OfficialMaterial[] = Array.from({ length: 50 }, (_, i) => ({ slot: "image", ...(i === 0 ? { reference: reference("pending") } : { value: { portrait_id: `portrait-${i}` } }) }));
    expect(preflightOfficialRequest({ properties: { image: { type: "array", items: broad } } }, {}, many)).not.toBeNull();
  });
});
