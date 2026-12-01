import { describe, expect, it } from "vitest";
import { officialRequestProperties, preflightOfficialRequest, projectOfficialRequestProperties, validateOfficialRequest } from "../src/main/official-mcp/request-contract";
import { planOfficialJob } from "../src/main/official-mcp/plan";
import { context, job, model, properties, reference } from "./official-mcp-fixture";

// .41 observed background_color / anyOf-cardinality; its actual branches are
// unknown. These schemas are synthetic equivalence and refusal counterexamples.
const dialects = [undefined, "https://json-schema.org/draft/2019-09/schema", "https://json-schema.org/draft/2020-12/schema"];
const values = [null, false, true, -1, 0, 1, 1.5, 2, 3, "", "a", "ab", "abc", "longer", [], [1], [1, 2], ["x"],
  {}, { x: 1 }, { x: "x" }, { x: 1, y: 2 }, { y: 1 }, { nested: {} }, { nested: { x: 1 } }];

describe("exact non-scalar alternatives, without branch/default selection", () => {
  it.each(dialects)("preserves scalar/object/array/boolean/overlap semantics in dialect %s", $schema => {
    const alternatives = [
      [{ type: "string", minLength: 2 }, { type: "object", required: ["x"], properties: { x: { type: "integer" } }, additionalProperties: false }, { type: "null" }],
      [{ type: "array", items: { type: "integer" }, minItems: 1, maxItems: 2 }, { type: "number", minimum: 1 }, { type: "null" }],
      [{ enum: [{ x: 1 }, [1]] }, { const: { x: 1 } }, { type: "null" }],
      [{ type: "object", properties: { x: { type: "integer", default: 7 } } }, { type: "object", required: ["x"] }],
      [{ anyOf: [{ type: "integer", minimum: 1 }, { type: "array", items: { type: "string" } }] }, { const: null }],
      [{ type: "string" }, {}], [{ type: "string" }, true], [false, { type: "array" }], [false],
      [{ not: { const: "abc" } }, { type: "null" }],
    ];
    for (const keyword of ["anyOf", "oneOf"]) for (const branches of alternatives) {
      const schema = { ...($schema ? { $schema } : {}), properties: { background_color: { [keyword]: branches, default: null } } };
      const before = JSON.stringify(schema), projected = officialRequestProperties(schema);
      expect(projected, JSON.stringify(branches)).not.toBeNull();
      for (const background_color of values) {
        const body = { background_color }, bodyBefore = JSON.stringify(body);
        const originalValid = validateOfficialRequest(schema, body) === null;
        expect(validateOfficialRequest({ ...($schema ? { $schema } : {}), properties: projected }, body) === null).toBe(originalValid);
        expect(preflightOfficialRequest(schema, body, []) === null).toBe(originalValid);
        expect(JSON.stringify(body)).toBe(bodyBefore);
      }
      const body = {};
      expect(preflightOfficialRequest(schema, body, [])).toBeNull();
      expect(body).toEqual({});
      expect(JSON.stringify(schema)).toBe(before);
    }
  });

  it.each(dialects)("retains object allOf evaluation scopes instead of merging them in dialect %s", $schema => {
    const branch = { type: "object", allOf: [{ properties: { x: { type: "integer" } } }, { additionalProperties: false }] };
    const schema = { ...($schema ? { $schema } : {}), properties: { background_color: { anyOf: [branch, { type: "string" }, { type: "null" }] } } };
    const projected = officialRequestProperties(schema);
    expect(projected).toEqual(schema.properties);
    expect(validateOfficialRequest({ ...($schema ? { $schema } : {}), properties: projected }, { background_color: { x: 1 } })).not.toBeNull();
    expect(validateOfficialRequest({ ...($schema ? { $schema } : {}), properties: projected }, { background_color: {} })).toBeNull();
  });

  it("retains draft2020 tuple scopes and unevaluated item accounting", () => {
    const $schema = "https://json-schema.org/draft/2020-12/schema";
    const branch = { type: "array", allOf: [{ prefixItems: [{ type: "string" }] }, { items: { type: "integer" } }] };
    const spec = { oneOf: [branch, { type: "object", anyOf: [{ properties: { x: { type: "integer" } } }, { properties: { y: { type: "integer" } } }], unevaluatedProperties: false }, { type: "null" }] };
    const schema = { $schema, properties: { background_color: spec } }, projected = officialRequestProperties(schema);
    expect(projected).toEqual(schema.properties);
    for (const background_color of [...values, ["a"], { z: 1 }]) {
      expect(validateOfficialRequest({ $schema, properties: projected }, { background_color }) === null)
        .toBe(validateOfficialRequest(schema, { background_color }) === null);
    }
    expect(validateOfficialRequest({ $schema, properties: projected }, { background_color: ["a"] })).not.toBeNull();
  });

  it("does not flatten a two-branch nullable union whose typed branch retains allOf scopes", () => {
    const $schema = "https://json-schema.org/draft/2020-12/schema";
    for (const typed of [
      { type: "array", allOf: [{ prefixItems: [{ type: "string" }] }, { not: { type: "null" } }] },
      { type: "object", allOf: [{ properties: { x: { type: "integer" } } }, { additionalProperties: false }] },
    ]) for (const keyword of ["anyOf", "oneOf"]) {
      const schema = { $schema, properties: { background_color: { [keyword]: [typed, { type: "null" }] } } }, projected = officialRequestProperties(schema);
      expect(projected).toEqual(schema.properties);
      expect(validateOfficialRequest({ $schema, properties: projected }, { background_color: null })).toBeNull();
      for (const background_color of [...values, ["a"]]) {
        expect(validateOfficialRequest({ $schema, properties: projected }, { background_color }) === null)
          .toBe(validateOfficialRequest(schema, { background_color }) === null);
      }
    }
  });

  it("expands references at every schema location without interpreting JSON literal keys", () => {
    const literal = { $ref: "this-is-data", default: "literal", if: "literal" };
    const schema = { $defs: { "value/~": { type: "integer", minimum: 1 }, object: {
      type: "object", properties: { x: { $ref: "#/$defs/value~1~0" } }, required: ["x"], additionalProperties: false,
    } }, properties: { background_color: { anyOf: [{ $ref: "#/$defs/object" }, { type: "array", items: { $ref: "#/$defs/value~1~0" } }, { const: literal }] } } };
    const before = JSON.stringify(schema), projected = officialRequestProperties(schema);
    expect(projected).not.toBeNull();
    expect(projected!.background_color.anyOf[0].properties.x).toEqual({ type: "integer", minimum: 1 });
    expect(projected!.background_color.anyOf[2].const).toEqual(literal);
    for (const background_color of [...values, literal, { x: 0 }]) {
      expect(validateOfficialRequest({ properties: projected }, { background_color }) === null).toBe(validateOfficialRequest(schema, { background_color }) === null);
    }
    projected!.background_color.anyOf[0].properties.x.minimum = -1;
    projected!.background_color.anyOf[2].const.default = "changed";
    expect(JSON.stringify(schema)).toBe(before);
  });

  it.each([
    { anyOf: [{ type: "array", default: [] }, { type: "null" }] },
    { anyOf: [{ allOf: [{ type: "object" }, { default: {} }] }, { type: "null" }] },
    { oneOf: [{ anyOf: [{ type: "string", default: "x" }, { type: "array" }] }, { type: "null" }] },
    { anyOf: [{ not: { const: 1, default: 2 } }, { type: "array" }] },
    { anyOf: [{ type: "object", dependentSchemas: { x: { default: {} } } }, { type: "null" }] },
    { anyOf: [{ if: {}, then: { type: "array" } }, { type: "null" }] },
  ])("still refuses defaults and conditions at the union's own data location %#", spec => {
    expect(projectOfficialRequestProperties({ properties: { background_color: spec } }).status).toBe("unresolved");
  });

  it("does not hide an omission default behind an alias", () => {
    const schema = { $defs: { branch: { type: "object", default: {} } }, properties: {
      background_color: { anyOf: [{ $ref: "#/$defs/branch" }, { type: "string" }, { type: "null" }] },
    } };
    expect(projectOfficialRequestProperties(schema)).toEqual({ status: "unresolved", issue: { reason: "opaque-property", field: "background_color", construct: "anyOf-cardinality" } });
  });

  it("keeps defaults and conditions at child data locations exact and does not apply them", () => {
    const branch = { type: "object", properties: { nested: { if: { required: ["x"] }, then: { properties: { x: { type: "integer", default: 7 } } }, default: {} } } };
    const schema = { properties: { background_color: { anyOf: [branch, { type: "array" }, { type: "null" }], default: null } } };
    const before = JSON.stringify(schema), projected = officialRequestProperties(schema);
    expect(projected).toEqual(schema.properties);
    const body = { background_color: { nested: {} } };
    expect(validateOfficialRequest({ properties: projected }, body)).toBeNull();
    expect(body).toEqual({ background_color: { nested: {} } });
    expect(JSON.stringify(schema)).toBe(before);
  });

  it.each(["anyOf", "oneOf"])("does not turn a projected material %s into permission to upload ambiguous identities", keyword => {
    const id = { type: "object", required: ["material_id"], properties: { material_id: { type: "integer", minimum: 1 } }, additionalProperties: false };
    const schema = { properties: { image: { [keyword]: [{ type: "array", minItems: 1, items: id }, { type: "array", minItems: 2, items: id }, { type: "null" }] } } };
    expect(projectOfficialRequestProperties(schema).status).toBe("resolved");
    expect(preflightOfficialRequest(schema, {}, [{ slot: "image", reference: reference("first") }])).toContain("上传前安全核对");
    expect(preflightOfficialRequest(schema, {}, [{ slot: "image", value: { material_id: 7 } }])).toBeNull();
    expect(validateOfficialRequest(schema, { image: [{ material_id: 0 }] })).not.toBeNull();
  });

  it("an unrelated mixed union no longer blocks valid video planning or weakens the full request gate", () => {
    const task = job({ references: [reference("first"), reference("second")] });
    task.parameters.networkEnabled = true;
    task.parameters.videoFormat = "mov";
    task.parameters.materialOrder = ["reference:second", "reference:first"];
    const schema = { properties: { ...properties, web_search: { type: "boolean" }, auto_portrait_audit: { type: "boolean" },
      output_format: { enum: ["mp4", "mov"] }, enhance_video_hd: { type: "boolean" },
      background_color: { anyOf: [{ type: "string", minLength: 2 }, { type: "object", required: ["x"], properties: { x: { type: "integer" } }, additionalProperties: false }, { type: "null" }], default: null },
    } };
    const projected = officialRequestProperties(schema);
    expect(projected).not.toBeNull();
    const planned = planOfficialJob(task, context, [model], projected!);
    expect(planned.supported).toBe(true);
    if (!planned.supported) throw Error(planned.reason);
    expect(planned.body).toMatchObject({ web_search: true, auto_portrait_audit: true, output_format: "mov" });
    expect(planned.body).not.toHaveProperty("background_color");
    expect(planned.materials.map(item => item.reference?.id)).toEqual(["second", "first"]);
    expect(preflightOfficialRequest(schema, planned.body, planned.materials)).toBeNull();
    expect(preflightOfficialRequest(schema, { ...planned.body, background_color: { x: "wrong" } }, planned.materials)).not.toBeNull();
  });

  it("still rejects unsupported constraints and bounded expansion before planning", () => {
    for (const branch of [{ type: "string", pattern: "(a+)+$" }, { $ref: "https://not-fetched.example/schema" }]) {
      expect(projectOfficialRequestProperties({ properties: { background_color: { anyOf: [branch, { type: "array" }] } } }).status).toBe("unresolved");
    }
    const large = { type: "object", properties: { nested: { default: "x".repeat(180_000) } } };
    const schema = { $defs: { large }, properties: Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`f${i}`, { anyOf: [{ $ref: "#/$defs/large" }, { type: "null" }] }])) };
    expect(projectOfficialRequestProperties(schema)).toEqual({ status: "unresolved", issue: { reason: "resource-limit" } });
  });
});
