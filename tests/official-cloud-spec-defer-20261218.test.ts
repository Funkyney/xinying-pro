import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import document from "./fixtures/official-material-detail-capabilities-v1-20261218.json";
import { assertNativeMaterialConstraints, fromOfficialMaterialDetailPayloadMetadata, fromVerifiedOfficialCloudMaterialDetail, metadataFailure } from "../src/main/official-mcp/native-material-constraints";
import type { OfficialMaterial } from "../src/main/official-mcp/plan";
import type { JsonObject } from "../src/main/official-mcp/transport";

const imageRule = () => ({ formats: ["png", "jpg"], maxSize: 30, minSize: 0, maxCount: 3, is_required: false,
  ShortSiderange: [300, 6000], LongSiderange: [300, 6000], minAspectRatio: .4, maxAspectRatio: 2.5 });
const videoRule = () => ({ formats: ["mp4", "mov"], maxSize: 200, minSize: 0, maxCount: 3, is_required: false,
  minDuration: 2, maxDuration: 30, limitTotalDuration: 30, minFrame: 24, maxFrame: 60, minPixels: 409600, maxPixels: 2086876 });
const model = (): JsonObject => ({ model_name: "Synthetic reviewed native model", model_variant: "happywan-prime:reference2video",
  agent_schema: { params: {}, input_slots: [{ slot: "prompt", required: true }, { slot: "image", required: false, max_count: 3 }, { slot: "video", required: false, max_count: 3 }] },
  function_list: [{ inner_task_type: "reference2video", inputConfig: { imageValidation: imageRule(), videoValidation: videoRule() }, outputConfig: {} }] });
const image = (patch: JsonObject = {}): JsonObject => ({ material_id: 7, material_type: "ai_image", is_ai_generated: true, width: 1024, height: 1024, format: "PNG_PIPE", ...patch });
const video = (patch: JsonObject = {}): JsonObject => ({ material_id: 8, material_type: "video", is_ai_generated: false, width: 1280, height: 720, duration: 5, format: "mp4", ...patch });
const cloud = (id = 7, slot: "image" | "video" = "image"): OfficialMaterial => ({ slot, value: { material_id: id } });
let tempDir: string | undefined;
afterEach(() => {
  vi.restoreAllMocks();
  if (tempDir) {
    if (path.dirname(tempDir) !== os.tmpdir() || !path.basename(tempDir).startsWith("cloud-spec-defer-")) throw Error("invalid fixture cleanup target");
    fs.rmSync(tempDir, { recursive: true, force: true }); tempDir = undefined;
  }
});

describe("identity-bound official cloud metadata deferral", () => {
  it("keeps a normalized existing original usable without inventing its byte size", async () => {
    const material = cloud(), payload = image();
    const metadata = fromVerifiedOfficialCloudMaterialDetail(document, { code: 0, data: payload }, 7, "image");
    expect(metadata).toEqual({ kind: "image", width: 1024, height: 1024, format: "png" });
    expect(Object.isFrozen(metadata)).toBe(true); expect(metadataFailure(metadata, imageRule(), "image")).toBeUndefined();
    const report = await assertNativeMaterialConstraints([material], model(), () => {}, { probe: vi.fn() }, new Map([[material, metadata]]));
    expect(report).toEqual({ deferredCloudChecks: [{ materialId: 7, slot: "image", fields: ["fileSize"] }], deferredAssetChecks: [] });
    expect(payload).not.toHaveProperty("fileSize"); expect(metadata).not.toHaveProperty("fileSize");
  });
  it("does not grant deferral to generic metadata, spreads, JSON, or a different material ID", async () => {
    const material = cloud(), verified = fromVerifiedOfficialCloudMaterialDetail(document, image(), 7, "image");
    const unverified = fromOfficialMaterialDetailPayloadMetadata(image(), "image", document);
    for (const metadata of [unverified, { ...verified }, JSON.parse(JSON.stringify(verified))]) {
      expect(metadataFailure(metadata, imageRule(), "image")).toContain("文件大小");
      await expect(assertNativeMaterialConstraints([material], model(), () => {}, undefined, new Map([[material, metadata]]))).rejects.toThrow("文件大小");
    }
    const wrong = cloud(99);
    await expect(assertNativeMaterialConstraints([wrong], model(), () => {}, undefined, new Map([[wrong, verified]]))).rejects.toThrow("原素材编号");
  });
  it("defers only unobservable bytes/fps for video while enforcing duration, pixels and total caps", async () => {
    const material = cloud(8, "video"), metadata = fromVerifiedOfficialCloudMaterialDetail(document, video(), 8, "video");
    const report = await assertNativeMaterialConstraints([material], model(), () => {}, undefined, new Map([[material, metadata]]));
    expect(report.deferredCloudChecks[0].fields).toEqual(["fileSize", "frameRate"]);
    expect(metadata).not.toHaveProperty("fileSize"); expect(metadata).not.toHaveProperty("frameRate");
    const limited = model(); limited.function_list[0].inputConfig.videoValidation.limitTotalDuration = 4;
    await expect(assertNativeMaterialConstraints([material], limited, () => {}, undefined, new Map([[material, metadata]]))).rejects.toThrow("总时长");
    const missing = video(); delete missing.duration;
    const withoutDuration = fromVerifiedOfficialCloudMaterialDetail(document, missing, 8, "video");
    await expect(assertNativeMaterialConstraints([material], model(), () => {}, undefined, new Map([[material, withoutDuration]]))).rejects.toThrow("实际时长");
  });
  it.each([{ width: 0 }, { height: -1 }, { format: "" }, { material_type: "video" }, { material_id: 99 }])("rejects returned invalid identity or observable metadata %j", patch => {
    expect(() => fromVerifiedOfficialCloudMaterialDetail(document, image(patch), 7, "image")).toThrow();
  });
  it.each(["fileSize", "file_size", "bytes", "frameRate", "frame_rate", "fps"])("does not ignore a newly returned %s value", field => {
    expect(() => fromVerifiedOfficialCloudMaterialDetail(document, image({ [field]: 0 }), 7, "image")).toThrow("未忽略已返回字段");
  });
  it.each([{}, { type: "number" }])("does not defer an unknown or missing size field after its schema is declared: %j", schema => {
    const changed: JsonObject = structuredClone(document); changed.response_schema.properties.file_size = schema;
    expect(() => fromVerifiedOfficialCloudMaterialDetail(changed, image(), 7, "image")).toThrow("规格声明尚未适配");
  });
  it("does not defer when the normalized media contract itself is incomplete", async () => {
    const changed: JsonObject = structuredClone(document); changed.response_schema.properties.width = {};
    const material = cloud(), metadata = fromVerifiedOfficialCloudMaterialDetail(changed, image(), 7, "image");
    await expect(assertNativeMaterialConstraints([material], model(), () => {}, undefined, new Map([[material, metadata]]))).rejects.toThrow("文件大小");
  });
  it("does not loosen an observable geometry or format restriction", async () => {
    const material = cloud(), wrongSize = fromVerifiedOfficialCloudMaterialDetail(document, image({ width: 200 }), 7, "image");
    await expect(assertNativeMaterialConstraints([material], model(), () => {}, undefined, new Map([[material, wrongSize]]))).rejects.toThrow("宽高比");
    const wrongFormat = fromVerifiedOfficialCloudMaterialDetail(document, image({ format: "gif" }), 7, "image");
    await expect(assertNativeMaterialConstraints([material], model(), () => {}, undefined, new Map([[material, wrongFormat]]))).rejects.toThrow("实际素材格式");
  });
  it("still rejects a bad local original before any upload or inferred cloud approval can occur", async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cloud-spec-defer-"));
    const bytes = Buffer.from("synthetic unprobed original"), filePath = path.join(tempDir, "local.mp4"); fs.writeFileSync(filePath, bytes);
    const local: OfficialMaterial = { slot: "video", reference: { id: "local", projectId: "fixture", sourceSharedMediaId: null, name: "local.mp4", filePath,
      mimeType: "video/mp4", fileSize: bytes.length, sha256: crypto.createHash("sha256").update(bytes).digest("hex"), role: "reference", position: 0, createdAt: "" } };
    const material = cloud(), metadata = fromVerifiedOfficialCloudMaterialDetail(document, image(), 7, "image"), probe = vi.fn(async () => ({ kind: "video" as const, format: "mp4", width: 1280, height: 720, durationSeconds: 5, warnings: [] }));
    await expect(assertNativeMaterialConstraints([material, local], model(), () => {}, { probe }, new Map([[material, metadata]]))).rejects.toThrow("帧率");
    const limited = model(); limited.function_list[0].inputConfig.videoValidation.maxSize = .000001; probe.mockClear();
    await expect(assertNativeMaterialConstraints([material, local], limited, () => {}, { probe }, new Map([[material, metadata]]))).rejects.toThrow("上传限制");
    expect(probe).not.toHaveBeenCalled(); expect(fs.readFileSync(filePath)).toEqual(bytes);
  });
});
