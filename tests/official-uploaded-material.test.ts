import { describe, expect, it } from "vitest";
import { officialMaterialDetailContractFailure, resolveOfficialUploadedMaterial } from "../src/main/official-mcp/uploaded-material";
import { materialDetailDoc, materialDetailResult } from "./official-material-fixture";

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
