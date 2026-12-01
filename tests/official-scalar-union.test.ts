import { describe, expect, it } from "vitest";
import { officialRequestProperties, preflightOfficialRequest, projectOfficialRequestProperties, validateOfficialRequest } from "../src/main/official-mcp/request-contract";
import { planOfficialJob } from "../src/main/official-mcp/plan";
import { context, job, model, properties, reference } from "./official-mcp-fixture";

// The installed .40 observed aspect / anyOf-cardinality, not the real branch
// values. These are synthetic exact-union cases, never a copy of that schema.
describe("exact bounded scalar unions, without branch selection or defaults", () => {
  it.each(["anyOf", "oneOf"])("retains multiple %s literal alternatives and a root default", keyword => {
    const spec = { [keyword]: [{ const: "4:3" }, { const: "16:9" }, { type: "null" }], default: null };
    const schema = { properties: { aspect: spec } }, before = JSON.stringify(schema);
    expect(officialRequestProperties(schema)).toEqual({ aspect: spec });
    expect(JSON.stringify(schema)).toBe(before);
    const body = {};
    expect(preflightOfficialRequest(schema, body, [])).toBeNull();
    expect(body).toEqual({});
  });

  it.each([undefined, "https://json-schema.org/draft/2019-09/schema", "https://json-schema.org/draft/2020-12/schema"])("preserves alternative and overlap validation in dialect %s", $schema => {
    const alternatives = [
      [{ type: "string", minLength: 2, maxLength: 4 }, { type: "number", minimum: 2, maximum: 4 }, { type: "null" }],
      [{ type: "integer", minimum: 0 }, { type: "number", maximum: 2 }, { const: null }],
      [{ type: "boolean", enum: [true] }, { type: "null", const: null }],
      [{ type: ["boolean", "null"] }, { type: "null" }],
      [{ enum: ["4:3", "16:9"] }, { const: "4:3" }, { const: "9:16" }],
      [{ type: "string" }],
    ];
    const values = [null, true, false, -1, 0, 1, 1.5, 2, 3, 5, "", "a", "abc", "longer", "4:3", "16:9", "9:16", [], {}, [1]];
    for (const keyword of ["anyOf", "oneOf"]) for (const branches of alternatives) {
      const schema = { ...($schema ? { $schema } : {}), properties: { aspect: { [keyword]: branches } } };
      const projected = officialRequestProperties(schema);
      expect(projected).not.toBeNull();
      for (const aspect of values) {
        const body = { aspect }, before = JSON.stringify(body);
        const originalValid = validateOfficialRequest(schema, body) === null;
        expect(validateOfficialRequest({ ...($schema ? { $schema } : {}), properties: projected }, body) === null).toBe(originalValid);
        expect(preflightOfficialRequest(schema, body, []) === null).toBe(originalValid);
        expect(JSON.stringify(body)).toBe(before);
      }
    }
  });

  it("resolves referenced alternatives without leaking or applying their annotations", () => {
    const schema = { $defs: { wide: { const: "16:9", description: "private annotation" }, tall: { type: "string", enum: ["9:16"] } }, properties: {
      aspect: { anyOf: [{ $ref: "#/$defs/wide" }, { $ref: "#/$defs/tall" }, { type: "null" }], default: null },
    } };
    const before = JSON.stringify(schema), projected = officialRequestProperties(schema);
    expect(projected).toEqual({ aspect: { anyOf: [{ const: "16:9" }, { type: "string", enum: ["9:16"] }, { type: "null" }], default: null } });
    expect(JSON.stringify(schema)).toBe(before);
    projected!.aspect.anyOf[0].const = "changed";
    expect(JSON.stringify(schema)).toBe(before);
  });

  it.each([
    [{ type: "string", default: "16:9" }, { const: "9:16" }, { type: "null" }],
    [{ type: "string" }, { type: "null", default: null }],
  ])("keeps ambiguous defaults refused %#", (...branches) => {
    // Vitest expands array rows; keep the actual complete branch list.
    const schema = { properties: { aspect: { anyOf: branches } } };
    expect(projectOfficialRequestProperties(schema).status).toBe("unresolved");
  });

  it.each([
    [{ type: "string" }, {}],
    [{ type: "string" }, { enum: [{ nested: "not-scalar" }] }, { type: "null" }],
    [{ type: "string" }, { type: "object" }, { type: "null" }],
    [{ type: "string" }, { not: { const: "16:9" } }, { type: "null" }],
  ])("retains formerly opaque broad/non-scalar alternatives exactly %#", (...branches) => {
    for (const keyword of ["anyOf", "oneOf"]) {
      const schema = { properties: { aspect: { [keyword]: branches } } }, projected = officialRequestProperties(schema);
      expect(projected).toEqual(schema.properties);
      for (const aspect of [null, true, 0, "16:9", "9:16", {}, { nested: "not-scalar" }, []]) {
        expect(validateOfficialRequest({ properties: projected }, { aspect }) === null).toBe(validateOfficialRequest(schema, { aspect }) === null);
      }
    }
  });

  it("does not lose an earlier union when references supply the same keyword", () => {
    const schema = { $defs: { value: { anyOf: [{ const: "16:9" }, { const: "4:3" }, { type: "null" }] } }, properties: {
      aspect: { $ref: "#/$defs/value", anyOf: [{ const: "9:16" }, { const: "1:1" }, { type: "null" }] },
    } };
    expect(projectOfficialRequestProperties(schema).status).toBe("unresolved");
  });

  it("keeps planned network, audit, format, ordered references and full pre-upload validation", () => {
    const refs = [reference("first"), reference("second")];
    const task = job({ references: refs });
    task.parameters.networkEnabled = true;
    task.parameters.videoFormat = "mov";
    task.parameters.materialOrder = ["reference:second", "reference:first"];
    const schema = { properties: { ...properties,
      aspect: { anyOf: [{ const: "16:9" }, { const: "9:16" }, { type: "null" }] },
      web_search: { type: "boolean" }, auto_portrait_audit: { type: "boolean" },
      enhance_video_hd: { type: "boolean" }, output_format: { enum: ["mp4", "mov"] },
    } };
    const projected = officialRequestProperties(schema);
    expect(projected).not.toBeNull();
    const planned = planOfficialJob(task, context, [model], projected!);
    expect(planned.supported).toBe(true);
    if (!planned.supported) throw new Error(planned.reason);
    expect(planned.body).toMatchObject({ aspect: "16:9", web_search: true, auto_portrait_audit: true, output_format: "mov" });
    expect(planned.materials.map(item => item.reference?.id)).toEqual(["second", "first"]);
    expect(preflightOfficialRequest(schema, planned.body, planned.materials)).toBeNull();
    expect(preflightOfficialRequest(schema, { ...planned.body, aspect: "1:1" }, planned.materials)).not.toBeNull();
  });
});
