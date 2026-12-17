import { describe, expect, it } from "vitest";
import { officialMaterialDetailContractFailure, resolveOfficialMaterialDetail, resolveOfficialUploadedMaterial } from "../src/main/official-mcp/uploaded-material";
import { officialSchemaPropertiesAt, validateOfficialResponse } from "../src/main/official-mcp/request-contract";
import { materialDetailDoc, materialDetailResult, materialDetailRootDoc, materialDetailRootResult } from "./official-material-fixture";

describe("official uploaded material identity (synthetic runtime fixtures)", () => {
  it.each(["image/png", "video/mp4", "audio/wav"])("projects only the verified numeric ID for %s", mime => {
    for (const kind of [mime.split("/")[0], `ai_${mime.split("/")[0]}`]) {
      const doc = materialDetailDoc(), result = materialDetailResult(17, kind), before = JSON.stringify({ doc, result });
      expect(officialMaterialDetailContractFailure(doc, 17, mime)).toBeNull();
      expect(resolveOfficialUploadedMaterial(doc, result, 17, mime)).toEqual({ material_id: 17 });
      expect(JSON.stringify({ doc, result })).toBe(before);
    }
  });
  it("does not require optional audio SourceInfo or forward server-enriched fields", () => {
    const doc = materialDetailDoc(), result: any = materialDetailResult(17);
    delete (doc.response_schema.properties.data.properties as any).source_info;
    delete result.data.source_info;
    result.data.cdn_url = "server-private-value-not-forwarded";
    expect(officialMaterialDetailContractFailure(doc, 17, "audio/wav")).toBeNull();
    expect(resolveOfficialUploadedMaterial(doc, result, 17, "audio/wav")).toEqual({ material_id: 17 });
  });
  it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, "17", null])("rejects invalid upload/cache ID %j", id => {
    expect(officialMaterialDetailContractFailure(materialDetailDoc(), id as number, "image/png")).not.toBeNull();
  });
  it.each([
    (doc: any) => { doc.operation = "create"; },
    (doc: any) => { doc.api_code = "other"; },
    (doc: any) => { delete doc.request_schema.properties.material_id; },
    (doc: any) => { doc.request_schema.required.push("project_id"); },
    (doc: any) => { doc.response_schema = { properties: { result: doc.response_schema.properties.data } }; },
    (doc: any) => { delete doc.response_schema.properties.data.properties.material_type; },
    (doc: any) => { delete doc.response_schema.properties.data.properties.material_id; },
    (doc: any) => { doc.response_schema = { anyOf: [doc.response_schema, {}] }; },
    (doc: any) => { doc.response_schema.$ref = "https://invalid.example/schema"; },
  ])("rejects undeclared/ambiguous identity contracts before upload", change => {
    const doc = materialDetailDoc(); change(doc);
    expect(officialMaterialDetailContractFailure(doc, 17, "image/png")).not.toBeNull();
  });
  it.each([
    { data: { material_id: 18, material_type: "image" } },
    { data: { material_id: "17", material_type: "image" } },
    { data: { id: 17, material_type: "image" } },
    { material_id: 17, material_type: "image" },
    { result: { data: { material_id: 17, material_type: "image" } } },
    { data: [{ material_id: 17, material_type: "image" }] },
    { data: { material_id: 17, nested: { material_type: "image" } } },
  ])("does not recursively guess identity, media kind, aliases or envelopes", patch => {
    expect(() => resolveOfficialUploadedMaterial(materialDetailDoc(), patch, 17, "image/png")).toThrow();
  });
  it.each(["audio", "video", "unknown", "IMAGE", "", null])("rejects a mismatched/unknown material_type %j", kind => {
    const result: any = materialDetailResult(17); result.data.material_type = kind;
    expect(() => resolveOfficialUploadedMaterial(materialDetailDoc(), result, 17, "image/png")).toThrowError(/素材|官方/);
  });
  it.each([{ code: 500 }, { success: false }, { status: "FAILED" }, { data: { code: 500 } }])("rejects failure markers despite matching IDs", failure => {
    const result = materialDetailResult(17, "image"), value = { ...result, ...failure, data: { ...result.data, ...failure.data } };
    expect(() => resolveOfficialUploadedMaterial(materialDetailDoc(), value, 17, "image/png")).toThrow();
  });
  it("still validates the full original response without coercion/defaults", () => {
    const doc: any = materialDetailDoc();
    doc.response_schema.properties.data.properties.material_id.enum = [18];
    expect(() => resolveOfficialUploadedMaterial(doc, materialDetailResult(17, "image"), 17, "image/png")).toThrow();
  });
});

describe("current root and legacy data material detail declarations", () => {
  it.each(["root", "mcp-success", "legacy"])("verifies every media kind using %s without mutating or forwarding metadata", shape => {
    for (const [mime, kind] of [["image/png", "image"], ["video/mp4", "video"], ["audio/wav", "audio"]]) {
      for (const materialType of [kind, `ai_${kind}`]) {
        const doc = shape === "legacy" ? materialDetailDoc() : materialDetailRootDoc();
        const payload = shape === "legacy" ? materialDetailResult(17, materialType).data : materialDetailRootResult(17, materialType);
        const result = shape === "root" ? payload : shape === "legacy" ? { data: payload }
          : { code: 0, status: "success", message: "synthetic success", data: payload };
        const before = JSON.stringify({ doc, result });
        expect(officialMaterialDetailContractFailure(doc, undefined, mime)).toBeNull();
        expect(officialMaterialDetailContractFailure(doc, 17, mime)).toBeNull();
        expect(resolveOfficialMaterialDetail(doc, result, 17, mime)).toBe(payload);
        expect(resolveOfficialUploadedMaterial(doc, result, 17, mime)).toEqual({ material_id: 17 });
        expect(JSON.stringify({ doc, result })).toBe(before);
      }
    }
  });

  it("accepts the exact string-zero MCP success code without broad success aliases", () => {
    const payload = materialDetailRootResult(17);
    expect(resolveOfficialMaterialDetail(materialDetailRootDoc(), { code: "0", data: payload }, 17, "image/png")).toBe(payload);
  });

  it.each(["leaf", "object", "allOf"])("retains the original root for legacy data %s references", composition => {
    const doc: any = materialDetailDoc();
    const data = doc.response_schema.properties.data;
    doc.response_schema.$defs = { id: { type: "integer", minimum: 1 }, kind: { type: "string" } };
    data.properties.material_id = { $ref: "#/$defs/id" };
    data.properties.material_type = { $ref: "#/$defs/kind" };
    if (composition === "object") {
      doc.response_schema.$defs.payload = data;
      doc.response_schema.properties.data = { $ref: "#/$defs/payload" };
    } else if (composition === "allOf") {
      doc.response_schema.$defs.payload = data;
      doc.response_schema.properties.data = { allOf: [{ $ref: "#/$defs/payload" }] };
    }
    const result = materialDetailResult(17, "image");
    expect(validateOfficialResponse(doc.response_schema, result)).toBeNull();
    expect(officialSchemaPropertiesAt(doc.response_schema, ["data"])?.material_id).toMatchObject({ type: "integer" });
    expect(officialMaterialDetailContractFailure(doc, 17, "image/png")).toBeNull();
    expect(resolveOfficialMaterialDetail(doc, result, 17, "image/png")).toBe(result.data);
  });

  it("supports root declarations through local references and independent unconditional allOf facets", () => {
    const doc: any = materialDetailRootDoc(), payload = materialDetailRootResult(17);
    doc.response_schema = { $defs: { payload: doc.response_schema }, allOf: [{ $ref: "#/$defs/payload" }] };
    expect(officialMaterialDetailContractFailure(doc, 17, "image/png")).toBeNull();
    expect(resolveOfficialMaterialDetail(doc, { code: 0, data: payload }, 17, "image/png")).toBe(payload);
  });

  it("keeps the full root response rules including required non-identity fields", () => {
    const doc: any = materialDetailRootDoc(), payload: any = materialDetailRootResult(17);
    delete payload.is_ai_generated;
    expect(() => resolveOfficialMaterialDetail(doc, { code: 0, data: payload }, 17, "image/png")).toThrowError(/官方素材详情/);
    payload.is_ai_generated = false;
    doc.response_schema.additionalProperties = false;
    expect(resolveOfficialMaterialDetail(doc, { code: 0, status: "success", data: payload }, 17, "image/png")).toBe(payload);
    payload.unknownField = "must not be removed";
    expect(() => resolveOfficialMaterialDetail(doc, { code: 0, data: payload }, 17, "image/png")).toThrow();
    expect(payload.unknownField).toBe("must not be removed");
  });

  const badDeclarations: Array<[string, (doc: any) => void]> = [
    ["missing type", doc => { delete doc.response_schema.properties.material_type; }],
    ["missing ID", doc => { delete doc.response_schema.properties.material_id; }],
    ["false ID", doc => { doc.response_schema.properties.material_id = false; }],
    ["root and data", doc => { doc.response_schema.properties.data = materialDetailDoc().response_schema.properties.data; }],
    ["partial second identity", doc => { doc.response_schema.properties.data = { type: "object", properties: { material_id: { type: "integer" } } }; }],
    ["branch second identity", doc => { doc.response_schema.properties.data = { anyOf: [materialDetailDoc().response_schema.properties.data, {}] }; }],
    ["split identities", doc => { delete doc.response_schema.properties.material_type; doc.response_schema.properties.data = { type: "object", properties: { material_type: { type: "string" } } }; }],
    ["alternative locations", doc => { doc.response_schema = { anyOf: [doc.response_schema, materialDetailDoc().response_schema] }; }],
    ["result alias", doc => { doc.response_schema = { properties: { result: doc.response_schema } }; }],
    ["remote reference", doc => { doc.response_schema = { $ref: "https://example.invalid/material-schema" }; }],
    ["unresolved local reference", doc => { doc.response_schema.properties.material_id = { $ref: "#/$defs/missing" }; }],
    ["cyclic local reference", doc => { doc.response_schema.$defs = { loop: { $ref: "#/$defs/loop" } }; }],
    ["scalar payload", doc => { doc.response_schema.type = "string"; }],
    ["wrong API", doc => { doc.api_code = "unrelated"; }],
    ["non-query API", doc => { doc.operation = "create"; }],
    ["missing request ID", doc => { delete doc.request_schema.properties.material_id; }],
    ["request constraint", doc => { doc.request_schema.properties.material_id.enum = [18]; }],
    ["extra required parameter", doc => { doc.request_schema.required.push("project_id"); }],
    ["conflicting allOf identity", doc => { doc.response_schema.allOf = [{ properties: { material_id: { type: "string" } } }]; }],
    ["unknown validation keyword", doc => { doc.response_schema.properties.material_id.unrecognizedConstraint = true; }],
    ["oversized declaration", doc => { doc.response_schema.description = "x".repeat(513 * 1024); }],
  ];
  it.each(badDeclarations)("rejects %s before upload with a fixed safe reason", (_name, change) => {
    const doc: any = materialDetailRootDoc(); change(doc);
    const message = officialMaterialDetailContractFailure(doc, 17, "image/png");
    expect(message).toMatch(/官方素材详情契约/);
    expect(message).not.toMatch(/https:|unrelated|unrecognizedConstraint|\$defs|missing|project_id/);
    expect(() => resolveOfficialMaterialDetail(doc, materialDetailRootResult(17), 17, "image/png")).toThrow();
  });

  const badResponses: Array<[string, () => any]> = [
    ["wrong ID", () => ({ ...materialDetailRootResult(18) })],
    ["string ID", () => ({ ...materialDetailRootResult(17), material_id: "17" })],
    ["zero ID", () => ({ ...materialDetailRootResult(17), material_id: 0 })],
    ["unsafe ID", () => ({ ...materialDetailRootResult(17), material_id: Number.MAX_SAFE_INTEGER + 1 })],
    ["wrong media kind", () => materialDetailRootResult(17, "video")],
    ["upper-case kind", () => materialDetailRootResult(17, "IMAGE")],
    ["unknown kind", () => materialDetailRootResult(17, "unknown")],
    ["missing identity", () => ({ material_id: 17, is_ai_generated: false })],
    ["false kind", () => ({ ...materialDetailRootResult(17), material_type: false })],
    ["MCP nonzero code", () => ({ code: 503, data: materialDetailRootResult(17) })],
    ["MCP missing code", () => ({ success: true, data: materialDetailRootResult(17) })],
    ["MCP false success", () => ({ code: 0, success: false, data: materialDetailRootResult(17) })],
    ["MCP failed status", () => ({ code: 0, status: "FAILED", data: materialDetailRootResult(17) })],
    ["payload failed code", () => ({ code: 0, data: { ...materialDetailRootResult(17), code: 500 } })],
    ["payload false success", () => ({ ...materialDetailRootResult(17), success: false })],
    ["payload failed status", () => ({ ...materialDetailRootResult(17), status: "error" })],
    ["array payload", () => ({ code: 0, data: [materialDetailRootResult(17)] })],
    ["recursive data envelope", () => ({ code: 0, data: { code: 0, data: materialDetailRootResult(17) } })],
    ["result alias", () => ({ result: materialDetailRootResult(17) })],
    ["root plus data identities", () => ({ ...materialDetailRootResult(17), data: materialDetailRootResult(17) })],
    ["partial outer identity", () => ({ code: 0, material_id: 17, data: materialDetailRootResult(17) })],
    ["false outer identity", () => ({ code: 0, material_type: false, data: materialDetailRootResult(17) })],
    ["nested extra identity", () => ({ code: 0, data: { ...materialDetailRootResult(17), data: { material_id: 17 } } })],
    ["identity alias", () => ({ id: 17, type: "image", is_ai_generated: false })],
  ];
  it.each(badResponses)("rejects %s without choosing or combining response fields", (_name, result) => {
    expect(() => resolveOfficialMaterialDetail(materialDetailRootDoc(), result(), 17, "image/png")).toThrowError(/官方素材详情/);
  });

  it("does not reinterpret a legacy declaration as an unwrapped current payload", () => {
    expect(() => resolveOfficialMaterialDetail(materialDetailDoc(), materialDetailRootResult(17), 17, "image/png")).toThrow();
    expect(() => resolveOfficialMaterialDetail(materialDetailDoc(), { code: 0, data: { data: materialDetailResult(17, "image").data } }, 17, "image/png")).toThrow();
  });

  it("does not apply schema defaults, infer type from source metadata, or accept non-media inputs", () => {
    const doc: any = materialDetailRootDoc(), payload: any = materialDetailRootResult(17);
    doc.response_schema.properties.material_type.default = "image";
    delete payload.material_type;
    payload.source_info = { SourceInfo: { NormalizedFileType: "image" } };
    expect(() => resolveOfficialMaterialDetail(doc, payload, 17, "image/png")).toThrow();
    expect(payload).not.toHaveProperty("material_type");
    expect(officialMaterialDetailContractFailure(doc, undefined, "application/octet-stream")).toMatch(/媒体类型输入无效/);
  });

  it("does not expose schema definition names, arbitrary annotations, or invalid diagnostic paths", () => {
    const doc: any = materialDetailRootDoc();
    doc.response_schema.$defs = { privateFixtureName: { $ref: "#/$defs/absentPrivateName" } };
    expect(officialMaterialDetailContractFailure(doc, 17, "image/png")).not.toMatch(/privateFixtureName|absentPrivateName/);
    expect(officialSchemaPropertiesAt(materialDetailRootDoc().response_schema, ["__proto__"])).toBeNull();
    expect(officialSchemaPropertiesAt(materialDetailRootDoc().response_schema, Array(9).fill("data"))).toBeNull();
  });
});
