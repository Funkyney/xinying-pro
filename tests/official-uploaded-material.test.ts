import { describe, expect, it } from "vitest";
import { officialMaterialDetailContractFailure, resolveOfficialUploadedMaterial } from "../src/main/official-mcp/uploaded-material";
import { materialAudioInfo, materialDetailDoc, materialDetailResult } from "./official-material-fixture";

describe("official uploaded material metadata (synthetic runtime fixtures)", () => {
  it.each(["image/png", "video/mp4"])("resolves %s from the declared exact data path and matching numeric ID", mime => {
    const doc = materialDetailDoc(), result = materialDetailResult(17), before = JSON.stringify({ doc, result });
    expect(officialMaterialDetailContractFailure(doc, 17, mime)).toBeNull();
    expect(resolveOfficialUploadedMaterial(doc, result, 17, mime)).toEqual({ material_id: 17, cdn_url: result.data.cdn_url });
    expect(JSON.stringify({ doc, result })).toBe(before);
  });
  it("retains verified audio playback fields without importing unrelated metadata", () => {
    const result = materialDetailResult(17);
    Object.assign(result.data.source_info.SourceInfo, { PrivateMetadata: "not forwarded" });
    const value = resolveOfficialUploadedMaterial(materialDetailDoc(), result, 17, "audio/wav");
    expect(value).toEqual({ material_id: 17, cdn_url: result.data.cdn_url, source_info: materialAudioInfo() });
    value.source_info!.SourceInfo.Duration = 9;
    expect(result.data.source_info.SourceInfo.Duration).toBe(2.5);
  });
  it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, "17", null])("rejects an invalid upload/cache ID %j", id => {
    expect(officialMaterialDetailContractFailure(materialDetailDoc(), id as number, "image/png")).not.toBeNull();
  });
  it.each([
    (doc: any) => { doc.operation = "create"; },
    (doc: any) => { doc.api_code = "other"; },
    (doc: any) => { delete doc.request_schema.properties.material_id; },
    (doc: any) => { doc.request_schema.required.push("project_id"); },
    (doc: any) => { doc.response_schema = { properties: { result: doc.response_schema.properties.data } }; },
    (doc: any) => { delete doc.response_schema.properties.data.properties.cdn_url; },
    (doc: any) => { delete doc.response_schema.properties.data.properties.material_id; },
    (doc: any) => { doc.response_schema = { anyOf: [doc.response_schema, {}] }; },
    (doc: any) => { doc.response_schema.$ref = "https://invalid.example/schema"; },
  ])("rejects undeclared/ambiguous detail contracts before uploading", change => {
    const doc = materialDetailDoc(); change(doc);
    expect(officialMaterialDetailContractFailure(doc, 17, "image/png")).not.toBeNull();
  });
  it.each([
    { data: { material_id: 18, cdn_url: "https://media.example/17.png" } },
    { data: { material_id: "17", cdn_url: "https://media.example/17.png" } },
    { data: { id: 17, cdn_url: "https://media.example/17.png" } },
    { material_id: 17, cdn_url: "https://media.example/17.png" },
    { result: { data: { material_id: 17, cdn_url: "https://media.example/17.png" } } },
    { data: [{ material_id: 17, cdn_url: "https://media.example/17.png" }] },
    { data: { material_id: 17, nested: { cdn_url: "https://media.example/17.png" } } },
  ])("does not recursively guess an identity, alias or response envelope", result => {
    expect(() => resolveOfficialUploadedMaterial(materialDetailDoc(), result, 17, "image/png")).toThrow();
  });
  it.each(["", "http://media.example/a.png", "file:///a.png", "data:image/png;base64,AA", "https://user:secret@media.example/a.png", " https://media.example/a.png", "https://media.example/a.png#fragment", "https://media.example/a\n.png"])("rejects an unsafe/non-CDN URL without echoing it", cdn => {
    const result = materialDetailResult(17); result.data.cdn_url = cdn;
    expect(() => resolveOfficialUploadedMaterial(materialDetailDoc(), result, 17, "image/png")).toThrowError(/素材|官方/);
    try { resolveOfficialUploadedMaterial(materialDetailDoc(), result, 17, "image/png"); } catch (error) {
      expect(String(error)).not.toContain("user:secret");
    }
  });
  it.each([
    { code: 500 }, { success: false }, { status: "FAILED" }, { data: { code: 500 } },
  ])("does not accept success-shaped metadata with a failure marker", failure => {
    const result = materialDetailResult(17), value = { ...result, ...failure, data: { ...result.data, ...failure.data } };
    expect(() => resolveOfficialUploadedMaterial(materialDetailDoc(), value, 17, "image/png")).toThrow();
  });
  it.each([undefined, {}, { SourceInfo: {} }, { SourceInfo: { NormalizedFileType: "video", NormalizedFormat: "wav", Duration: 2 } },
    ...[0, -1, "2", null, Infinity].map(Duration => ({ SourceInfo: { NormalizedFileType: "audio", NormalizedFormat: "wav", Duration } })),
    { SourceInfo: { NormalizedFileType: "audio", NormalizedFormat: "", Duration: 2 } },
  ])("never fabricates missing or invalid audio playback metadata", info => {
    const result: any = materialDetailResult(17); result.data.source_info = info;
    expect(() => resolveOfficialUploadedMaterial(materialDetailDoc(), result, 17, "audio/wav")).toThrow();
  });
  it("requires an audio source_info declaration even if values happen to be returned", () => {
    const doc = materialDetailDoc(); delete (doc.response_schema.properties.data.properties as any).source_info;
    expect(officialMaterialDetailContractFailure(doc, 17, "audio/wav")).not.toBeNull();
  });
  it("validates complete original response constraints without coercion/defaults", () => {
    const doc: any = materialDetailDoc();
    doc.response_schema.properties.data.properties.material_id.enum = [18];
    expect(() => resolveOfficialUploadedMaterial(doc, materialDetailResult(17), 17, "image/png")).toThrow();
  });
});
