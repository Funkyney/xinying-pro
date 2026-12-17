import { describe, expect, it } from "vitest";
import { fromOfficialMaterialDetailMetadata, fromOfficialMaterialDetailPayloadMetadata, metadataFailure } from "../src/main/official-mcp/native-material-constraints";
import { resolveOfficialMaterialDetail } from "../src/main/official-mcp/uploaded-material";
import { materialDetailDoc, materialDetailResult, materialDetailRootDoc } from "./official-material-fixture";

// Synthetic values matching the public flat field names. No account, original
// asset URL, actual material number or filename from the live probe is used.
const image = (): any => ({ material_id: 17, material_type: "ai_image", is_ai_generated: true,
  width: 2944, height: 1648, duration: 0, format: "PNG_PIPE" });
const video = (): any => ({ material_id: 17, material_type: "video", is_ai_generated: false,
  width: 1280, height: 720, duration: 5, format: "mov,mp4,m4a,3gp,3g2,mj2" });
const audio = (): any => ({ material_id: 17, material_type: "audio", is_ai_generated: false,
  width: 0, height: 0, duration: 5, format: "WAV" });
const declareSourceInfo = (doc: any) => {
  doc.response_schema.properties.source_info = { type: "object" };
  return doc;
};
const originalInfo = (kind = "image", patch: Record<string, unknown> = {}) => ({ SourceInfo: {
  NormalizedFileType: kind, NormalizedFormat: kind === "image" ? "png" : kind === "audio" ? "wav" : "mp4",
  Width: kind === "image" ? 2944 : 1280, Height: kind === "image" ? 1648 : 720, Size: 1024,
  ...(kind === "image" ? {} : { Duration: 5 }), ...patch,
} });

describe("declared flat official material metadata, without inferred originals", () => {
  it("reads the identity-verified current image payload and normalizes PNG_PIPE without assigning an image duration", () => {
    const doc = materialDetailRootDoc(), payload = image();
    const checked = resolveOfficialMaterialDetail(doc, { code: 0, status: "success", message: "synthetic", data: payload }, 17, "image/png");
    expect(fromOfficialMaterialDetailPayloadMetadata(checked, "image", doc)).toEqual({ kind: "image", width: 2944, height: 1648, format: "png" });
  });

  it.each([["PNG_PIPE", "png"], ["JPEG_PIPE", "jpg"], ["WEBP_PIPE", "webp"], ["JPEG", "jpg"], ["png", "png"]])("normalizes documented-format value %s to %s", (format, expected) => {
    expect(fromOfficialMaterialDetailPayloadMetadata({ ...image(), format }, "image", materialDetailRootDoc()).format).toBe(expected);
  });

  it("reads finite video duration, source dimensions and the declared original container list", () => {
    expect(fromOfficialMaterialDetailPayloadMetadata(video(), "video", materialDetailRootDoc())).toEqual({ kind: "video", width: 1280, height: 720,
      durationSeconds: 5, format: "mov,mp4,m4a,3gp,3g2,mj2" });
  });

  it("accepts audio zero geometry as absent rather than inventing source dimensions", () => {
    expect(fromOfficialMaterialDetailPayloadMetadata(audio(), "audio", materialDetailRootDoc())).toEqual({ kind: "audio", durationSeconds: 5, format: "wav" });
  });

  it("never invents byte size, frame rate, page count or name from extra payload fields or an image size", () => {
    const payload = { ...image(), fileSize: 1024, size: 1024, frameRate: 30, pages: 1, material_name: "synthetic.png",
      cdn_url: "https://example.invalid/1024-bytes-30fps-1page.png" };
    const metadata = fromOfficialMaterialDetailPayloadMetadata(payload, "image", materialDetailRootDoc());
    expect(metadata).not.toHaveProperty("fileSize"); expect(metadata).not.toHaveProperty("frameRate");
    expect(metadata).not.toHaveProperty("pages"); expect(metadata).not.toHaveProperty("name");
    expect(metadataFailure(metadata, { formats: ["png"], maxSize: 30 }, "image")).toContain("实际文件大小");
  });

  it("still blocks missing required frame rate, duration and geometry after flat extraction", () => {
    const doc = materialDetailRootDoc(), value = fromOfficialMaterialDetailPayloadMetadata(video(), "video", doc);
    expect(metadataFailure({ ...value, fileSize: 1024 }, { formats: ["mp4"], maxSize: 30, minFrame: 24 }, "video")).toContain("帧率");
    const noDuration = { ...video() }; delete noDuration.duration;
    const noGeometry = { ...video() }; delete noGeometry.width; delete noGeometry.height;
    expect(metadataFailure({ ...fromOfficialMaterialDetailPayloadMetadata(noDuration, "video", doc), fileSize: 1024 }, { formats: ["mp4"], maxSize: 30 }, "video")).toContain("实际时长");
    expect(metadataFailure({ ...fromOfficialMaterialDetailPayloadMetadata(noGeometry, "video", doc), fileSize: 1024 }, { formats: ["mp4"], maxSize: 30, minPixels: 100 }, "video")).toContain("宽高");
  });

  it("does not adopt any flat field that the same document does not declare", () => {
    const doc: any = materialDetailRootDoc();
    for (const key of ["width", "height", "duration", "format"]) delete doc.response_schema.properties[key];
    expect(fromOfficialMaterialDetailPayloadMetadata(image(), "image", doc)).toEqual({});
  });

  it("does not adopt an undeclared individual field even when neighboring flat fields are declared", () => {
    const doc: any = materialDetailRootDoc(); delete doc.response_schema.properties.width;
    expect(fromOfficialMaterialDetailPayloadMetadata(image(), "image", doc)).toEqual({ kind: "image", height: 1648, format: "png" });
  });

  it("ignores explicitly forbidden flat fields and undeclared SourceInfo rather than treating either as proof", () => {
    const doc: any = materialDetailRootDoc(); doc.response_schema.properties.width = false;
    const payload = { ...image(), source_info: originalInfo("video", { Width: 1, Height: 2, NormalizedFormat: "mp4" }) };
    expect(fromOfficialMaterialDetailPayloadMetadata(payload, "image", doc)).toEqual({ kind: "image", height: 1648, format: "png" });
  });

  it("keeps the historical wrapper and a declared legacy payload exactly equivalent", () => {
    const doc = materialDetailDoc(), result = materialDetailResult(17, "audio");
    expect(fromOfficialMaterialDetailPayloadMetadata(result.data, "audio", doc)).toEqual(fromOfficialMaterialDetailMetadata(result, "audio"));
    expect(fromOfficialMaterialDetailPayloadMetadata(result.data, "audio", doc)).toEqual({ kind: "audio", format: "wav", durationSeconds: 2.5 });
  });

  it("reads declared legacy SourceInfo at a current root location without requiring flat metadata", () => {
    const doc: any = declareSourceInfo(materialDetailRootDoc());
    for (const key of ["width", "height", "duration", "format"]) delete doc.response_schema.properties[key];
    const payload = { ...image(), source_info: originalInfo() };
    expect(fromOfficialMaterialDetailPayloadMetadata(payload, "image", doc)).toEqual({ kind: "image", format: "png", width: 2944, height: 1648, fileSize: 1024 });
  });

  it("combines matching flat and declared legacy evidence without inventing absent fields", () => {
    const doc = declareSourceInfo(materialDetailRootDoc());
    const payload = { ...image(), source_info: originalInfo() };
    expect(fromOfficialMaterialDetailPayloadMetadata(payload, "image", doc)).toEqual({ kind: "image", format: "png", width: 2944, height: 1648, fileSize: 1024 });
  });

  it.each(["root", "data"])("resolves metadata declarations at %s while retaining their original root $defs", location => {
    const doc: any = location === "root" ? materialDetailRootDoc() : materialDetailDoc();
    doc.response_schema.$defs = { dimension: { type: "integer" }, mediaFormat: { type: "string" } };
    const properties = location === "root" ? doc.response_schema.properties : doc.response_schema.properties.data.properties;
    properties.width = { $ref: "#/$defs/dimension" }; properties.height = { $ref: "#/$defs/dimension" };
    properties.duration = { type: "number" }; properties.format = { $ref: "#/$defs/mediaFormat" };
    expect(fromOfficialMaterialDetailPayloadMetadata(image(), "image", doc)).toEqual({ kind: "image", width: 2944, height: 1648, format: "png" });
  });

  it.each([0, -1, 1.5, Infinity, NaN, "2944", null])("rejects invalid declared image width %j", width => {
    expect(() => fromOfficialMaterialDetailPayloadMetadata({ ...image(), width }, "image", materialDetailRootDoc())).toThrowError(/width/);
  });

  it.each([0, -1, 1.5, Infinity, NaN, "720", null])("rejects invalid declared video height %j", height => {
    expect(() => fromOfficialMaterialDetailPayloadMetadata({ ...video(), height }, "video", materialDetailRootDoc())).toThrowError(/height/);
  });

  it.each([-1, Infinity, NaN, "0", null])("rejects invalid declared image duration %j", duration => {
    expect(() => fromOfficialMaterialDetailPayloadMetadata({ ...image(), duration }, "image", materialDetailRootDoc())).toThrowError(/duration/);
  });

  it.each(["video", "audio"] as const)("rejects absent-as-zero, negative or invalid %s duration", kind => {
    for (const duration of [0, -1, Infinity, NaN, "5", null]) {
      expect(() => fromOfficialMaterialDetailPayloadMetadata({ ...(kind === "audio" ? audio() : video()), duration }, kind, materialDetailRootDoc())).toThrowError(/duration/);
    }
  });

  it.each(["", "PNG PIPE", "png,", ",png", "png/png", "https://example.invalid/png", "x".repeat(65), Array(17).fill("png").join(","), null])("rejects invalid declared container format %j", format => {
    expect(() => fromOfficialMaterialDetailPayloadMetadata({ ...image(), format }, "image", materialDetailRootDoc())).toThrowError(/format/);
  });

  it.each(["video", "ai_video", "IMAGE", "unknown", false, null])("does not substitute an expected media kind for explicit %j", material_type => {
    expect(() => fromOfficialMaterialDetailPayloadMetadata({ ...image(), material_type }, "image", materialDetailRootDoc())).toThrowError(/媒体类型/);
  });

  it.each([
    ["width", { Width: 1280 }], ["height", { Height: 720 }], ["format", { NormalizedFormat: "jpeg" }],
  ] as const)("rejects a declared flat/legacy image %s conflict", (_name, patch) => {
    const doc = declareSourceInfo(materialDetailRootDoc()), payload = { ...image(), source_info: originalInfo("image", patch) };
    expect(() => fromOfficialMaterialDetailPayloadMetadata(payload, "image", doc)).toThrowError(/规格无效或相互冲突/);
  });

  it("rejects a declared flat/legacy video duration conflict", () => {
    const doc = declareSourceInfo(materialDetailRootDoc()), payload = { ...video(), source_info: originalInfo("video", { Duration: 4 }) };
    expect(() => fromOfficialMaterialDetailPayloadMetadata(payload, "video", doc)).toThrowError(/duration/);
  });

  it("rejects a declared flat image zero duration conflicting with legacy positive duration", () => {
    const doc = declareSourceInfo(materialDetailRootDoc()), payload = { ...image(), source_info: originalInfo("image", { Duration: 2 }) };
    expect(() => fromOfficialMaterialDetailPayloadMetadata(payload, "image", doc)).toThrowError(/duration/);
  });

  it("does not mutate the payload or schema while deriving normalized metadata", () => {
    const doc = materialDetailRootDoc(), payload = image(), before = JSON.stringify({ doc, payload });
    fromOfficialMaterialDetailPayloadMetadata(payload, "image", doc);
    expect(JSON.stringify({ doc, payload })).toBe(before);
  });
});
