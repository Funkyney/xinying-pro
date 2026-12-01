import { describe, expect, it } from "vitest";
import { officialRequestProperties, preflightOfficialRequest, projectOfficialRequestProperties, validateOfficialRequest } from "../src/main/official-mcp/request-contract";
import { setOfficialBooleanOption } from "../src/main/official-mcp/boolean-options";
import { reference } from "./official-mcp-fixture";
import type { OfficialMaterial } from "../src/main/official-mcp/plan";

describe("unambiguous property references and composition (synthetic, no platform calls)", () => {
  it("resolves escaped local property references with their omission default intact", () => {
    const schema = { $defs: { "flag/value~": { type: "boolean", default: true } }, properties: { web_search: { $ref: "#/$defs/flag~1value~0" } } };
    const before = JSON.stringify(schema), properties = officialRequestProperties(schema);
    expect(properties).toEqual({ web_search: { type: "boolean", default: true } });
    const body = {};
    expect(setOfficialBooleanOption(body, "web_search", false, { supported: false }, properties!.web_search)).toBe(false);
    expect(body).toEqual({});
    properties!.web_search.default = false;
    expect(JSON.stringify(schema)).toBe(before);
  });
  it("merges only disjoint or identical allOf facets, preserving a referenced default", () => {
    const schema = { definitions: { flag: { type: "boolean", default: true } }, properties: {
      web_search: { allOf: [{ $ref: "#/definitions/flag" }, { type: "boolean" }] },
      prompt: { allOf: [{ type: "string", minLength: 2 }, { maxLength: 8 }] },
    } };
    expect(officialRequestProperties(schema)).toEqual({ web_search: { type: "boolean", default: true }, prompt: { type: "string", minLength: 2, maxLength: 8 } });
  });
  it.each(["anyOf", "oneOf"])("projects a %s nullable typed branch without selecting or applying a default", keyword => {
    const schema = { $defs: { flag: { type: "boolean" } }, properties: {
      web_search: { [keyword]: [{ $ref: "#/$defs/flag" }, { type: "null" }], default: null },
      prompt: { [keyword]: [{ type: "string", minLength: 3 }, { type: "null" }] },
    } };
    const before = JSON.stringify(schema), properties = officialRequestProperties(schema);
    expect(properties).toEqual({ web_search: { type: ["boolean", "null"], default: null }, prompt: { type: ["string", "null"], minLength: 3 } });
    for (const web_search of [true, false, null]) expect(validateOfficialRequest(schema, { web_search, prompt: "abc" })).toBeNull();
    expect(validateOfficialRequest(schema, { web_search: "false", prompt: "abc" })).not.toBeNull();
    expect(validateOfficialRequest(schema, { web_search: false, prompt: "ab" })).not.toBeNull();
    expect(JSON.stringify(schema)).toBe(before);
  });
  it("preserves a false referenced property and never promotes a nested field", () => {
    expect(officialRequestProperties({ $defs: { forbidden: false, nested: { properties: { web_search: {} } } }, properties: {
      is_draft: { $ref: "#/$defs/forbidden" }, options: { $ref: "#/$defs/nested" },
    } })).toEqual({ is_draft: false, options: { properties: { web_search: {} } } });
  });
  it.each([
    { allOf: [{ default: false }, { default: true }] },
    { allOf: [{ type: "boolean" }, { type: "string" }] },
    { allOf: [{ minimum: 1 }, { minimum: 2 }] },
    { anyOf: [{ type: "boolean", default: true }, { type: "null" }] },
    { anyOf: [{ type: "boolean" }, { type: "null", default: null }] },
    { if: {}, then: { default: true }, else: { default: false } },
    { allOf: [{ contains: { type: "integer" } }, { minContains: 0 }] },
    { allOf: [{ items: [{ type: "integer" }] }, { additionalItems: false }] },
    { allOf: [{ properties: { private: {} } }, { additionalProperties: false }] },
  ])("refuses conflicting defaults, opaque branches and non-equivalent facet merges %#", spec => {
    expect(projectOfficialRequestProperties({ properties: { web_search: spec } }).status).toBe("unresolved");
  });
  it("retains a default-free negated alternative without flattening away its constraint", () => {
    const schema = { properties: { web_search: { anyOf: [{ type: "boolean", not: {} }, { type: "null" }] } } }, projected = officialRequestProperties(schema);
    expect(projected).toEqual(schema.properties);
    expect(validateOfficialRequest({ properties: projected }, { web_search: true })).not.toBeNull();
    expect(validateOfficialRequest({ properties: projected }, { web_search: null })).toBeNull();
  });
  it("does not expose arbitrary reference names or values in unresolved diagnostics", () => {
    const privateName = "PRIVATE_REF_4c7ef", schema = { $defs: { [privateName]: { anyOf: [{ const: privateName }, { default: privateName }] } }, properties: { prompt: { $ref: `#/$defs/${privateName}` } } };
    const report = projectOfficialRequestProperties(schema);
    expect(report).toEqual({ status: "unresolved", issue: { reason: "opaque-property", field: "prompt", construct: "anyOf-branches" } });
    expect(JSON.stringify(report)).not.toContain(privateName);
  });
  it.each([undefined, "https://json-schema.org/draft/2019-09/schema", "https://json-schema.org/draft/2020-12/schema"])("keeps original and projected value acceptance equivalent in dialect %s", $schema => {
    const branches = [{ type: "boolean" }, { type: "string", minLength: 2, maxLength: 4 }, { type: "integer", minimum: 1 },
      { type: "number", maximum: 2 }, { type: "array", minItems: 1, items: { type: "integer" } },
      { type: "object", required: ["x"], properties: { x: { type: "integer", default: 7 } }, additionalProperties: false }];
    const values = [null, true, false, -1, 0, 1, 1.5, 3, "", "a", "abc", "longer", [], [1], [1, 2], ["x"], {}, { x: 1 }, { x: "x" }, { x: 1, y: 2 }];
    for (const keyword of ["anyOf", "oneOf"]) for (const branch of branches) {
      const schema = { ...($schema ? { $schema } : {}), $defs: { value: branch }, properties: { prompt: { [keyword]: [{ type: "null" }, { $ref: "#/$defs/value" }] } } };
      const properties = officialRequestProperties(schema);
      expect(properties).not.toBeNull();
      for (const value of values) {
        expect(validateOfficialRequest({ ...($schema ? { $schema } : {}), properties }, { prompt: value }) === null)
          .toBe(validateOfficialRequest(schema, { prompt: value }) === null);
      }
    }
  });
  it("bounds property expansion even for a bounded reference graph with large annotation literals", () => {
    const large = "x".repeat(180_000), schema = { $defs: { flag: { type: "boolean", default: large } },
      properties: Object.fromEntries(Array.from({ length: 20 }, (_, index) => [`f${index}`, { $ref: "#/$defs/flag" }])) };
    expect(projectOfficialRequestProperties(schema)).toEqual({ status: "unresolved", issue: { reason: "resource-limit" } });
  });
  it("never co-locates draft2020 items and prefixItems from different allOf scopes", () => {
    const schema = { $schema: "https://json-schema.org/draft/2020-12/schema", properties: { image: {
      allOf: [{ prefixItems: [{ type: "string" }] }, { items: { type: "integer" } }],
    } } };
    expect(projectOfficialRequestProperties(schema)).toEqual({ status: "unresolved", issue: { reason: "opaque-property", field: "image", construct: "tuple-scope" } });
    expect(validateOfficialRequest(schema, { image: ["not-an-integer"] })).not.toBeNull();
  });
});

describe("location-isolated material preflight for local references", () => {
  const id = { type: "object", required: ["material_id"], properties: { material_id: { type: "integer", minimum: 1 } }, additionalProperties: false };
  const materials: OfficialMaterial[] = [{ slot: "image", reference: reference("first") }, { slot: "image", value: { material_id: 7 } }];
  const base = () => ({ required: ["prompt", "image"], properties: { prompt: { type: "string", minLength: 3 }, image: { $ref: "#/$defs/images" } } });
  const schema = () => ({ $defs: { id, images: { type: "array", minItems: 2, maxItems: 2, items: { $ref: "#/$defs/id" }, uniqueItems: true }, request: base() }, $ref: "#/$defs/request" });
  it("expands only the root and slot locations, leaving the source and complete actual-ID gate intact", () => {
    const contract = schema(), before = JSON.stringify(contract);
    expect(preflightOfficialRequest(contract, { prompt: "abc" }, materials)).toBeNull();
    expect(preflightOfficialRequest(contract, { prompt: "ab" }, materials)).not.toBeNull();
    expect(preflightOfficialRequest(contract, { prompt: "abc" }, materials.slice(0, 1))).not.toBeNull();
    expect(preflightOfficialRequest(contract, { prompt: "abc" }, [materials[0], { slot: "image", value: { material_id: 0 } }])).not.toBeNull();
    expect(validateOfficialRequest(contract, { prompt: "abc", image: [{ material_id: 3 }, { material_id: 7 }] })).toBeNull();
    for (const first of [null, { material_id: 0 }, { material_id: 7 }, { material_id: "3" }]) {
      expect(validateOfficialRequest(contract, { prompt: "abc", image: [first, { material_id: 7 }] })).not.toBeNull();
    }
    expect(JSON.stringify(contract)).toBe(before);
  });
  it("does not weaken a definition shared by another slot or nested request", () => {
    const contract = schema() as Record<string, any>;
    contract.$defs.request.properties.saved = { $ref: "#/$defs/images" };
    contract.$defs.request.properties.nested = { $ref: "#/$defs/request" };
    // Acyclic nested alias to the original request declaration.
    contract.$defs.original = base();
    contract.$defs.request.properties.nested.$ref = "#/$defs/original";
    const before = JSON.stringify(contract), good = { prompt: "abc", saved: [{ material_id: 8 }, { material_id: 9 }], nested: { prompt: "abc", image: [{ material_id: 8 }, { material_id: 9 }] } };
    expect(preflightOfficialRequest(contract, good, materials)).toBeNull();
    expect(preflightOfficialRequest(contract, { ...good, saved: [null, { material_id: 9 }] }, materials)).not.toBeNull();
    expect(preflightOfficialRequest(contract, { ...good, nested: { ...good.nested, image: [null, { material_id: 9 }] } }, materials)).not.toBeNull();
    expect(JSON.stringify(contract)).toBe(before);
  });
  it.each(["anyOf", "oneOf"])("keeps nullable %s slot counts while deferring only pending identities", keyword => {
    const contract = { properties: { image: { [keyword]: [{ type: "array", minItems: 2, maxItems: 2, items: id }, { type: "null" }] } } };
    expect(preflightOfficialRequest(contract, {}, materials)).toBeNull();
    expect(preflightOfficialRequest(contract, {}, materials.slice(1))).not.toBeNull();
    expect(validateOfficialRequest(contract, { image: [null, { material_id: 7 }] })).not.toBeNull();
  });
  it("keeps property allOf bounds and rejects opaque contains instead of dropping it", () => {
    const contract = { properties: { image: { allOf: [{ type: "array", items: id }, { minItems: 2, maxItems: 2 }] } } };
    expect(preflightOfficialRequest(contract, {}, materials)).toBeNull();
    expect(preflightOfficialRequest(contract, {}, materials.slice(1))).not.toBeNull();
    expect(preflightOfficialRequest({ properties: { image: { allOf: [contract.properties.image, { contains: id }] } } }, {}, materials)).not.toBeNull();
  });
  it.each([false, { allOf: [id, false] }, { $ref: "#/$defs/forbidden" }])("does not defer an explicitly forbidden referenced identity %#", items => {
    const contract = { $defs: { forbidden: false }, properties: { image: { type: "array", items } } };
    expect(preflightOfficialRequest(contract, {}, [materials[0]])).not.toBeNull();
  });
});
