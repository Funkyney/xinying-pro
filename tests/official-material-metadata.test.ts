import { afterEach, describe, expect, it, vi } from "vitest";
import { fromOfficialMaterialDetailMetadata as extract, metadataFailure } from "../src/main/official-mcp/native-material-constraints";
import { materialDetailResult } from "./official-material-fixture";

const source = () => ({ NormalizedFileType: "video", FileType: "video", NormalizedFormat: "mp4", Format: "MP4", Size: 1024 * 1024,
  Width: 1280, Height: 720, Duration: 5, FrameRate: 30, VideoStreamMeta: { Width: 1280, Height: 720, FrameRate: 30 } });
const detail = (SourceInfo: Record<string, unknown>) => ({ data: { material_id: 7, material_type: "video", material_name: "not-evidence-4k.mp4",
  cdn_url: "https://not-fetched.invalid/video.mp4", source_info: { SourceInfo, PosterInfo: { Width: 3840, Height: 2160 } } } });
const rule = () => ({ formats: ["mp4"], maxSize: 100, minDuration: 2, maxDuration: 30, minFrame: 24, maxFrame: 60,
  minAspectRatio: .4, maxAspectRatio: 2.5, ShortSiderange: [300, 6000] });
afterEach(() => vi.unstubAllGlobals());

describe("exact original-cloud-material metadata projection after separate identity verification", () => {
  it("extracts only exact SourceInfo values without networking, copying URLs or mutating the detail", () => {
    const input = detail(source()), original = structuredClone(input);
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("No network during pure projection"); }));
    const metadata = extract(input, "video");
    expect(metadata).toEqual({ kind: "video", format: "mp4", fileSize: 1024 * 1024, width: 1280, height: 720, durationSeconds: 5, frameRate: 30 });
    expect(metadataFailure(metadata, rule(), "video")).toBeUndefined();
    expect(input).toEqual(original); expect(fetch).not.toHaveBeenCalled();
    expect(metadata).not.toHaveProperty("name"); expect(JSON.stringify(metadata)).not.toContain("https:");
  });

  it("retains partial observed audio SourceInfo instead of inventing missing bytes or dimensions", () => {
    const metadata = extract(materialDetailResult(7, "audio"), "audio");
    expect(metadata).toEqual({ kind: "audio", format: "wav", durationSeconds: 2.5 });
    expect(metadataFailure(metadata, { formats: ["wav"], maxSize: 15, minDuration: 2, maxDuration: 30 }, "audio")).toContain("文件大小");
  });

  it("does not fill missing original fields from a poster, filename, CDN path or nearby response fields", () => {
    const input: any = detail(source()); delete input.data.source_info.SourceInfo;
    Object.assign(input.data, { Width: 3840, Height: 2160, Duration: 5, Size: 1024 });
    expect(extract(input, "video")).toEqual({});
    expect(extract({ SourceInfo: source() }, "video")).toEqual({});
    expect(extract({ data: { source_info: { data: { SourceInfo: source() } } } }, "video")).toEqual({});
    expect(metadataFailure(extract(input, "video"), rule(), "video")).toContain("真实媒体类型");
  });

  it("does not promote stream-only dimensions or expectedKind into absent original metadata", () => {
    const value: any = source(); delete value.Width; delete value.FileType; delete value.NormalizedFileType;
    const metadata = extract(detail(value), "video");
    expect(metadata).not.toHaveProperty("kind"); expect(metadata).not.toHaveProperty("width");
    value.FileType = "video";
    expect(metadataFailure(extract(detail(value), "video"), rule(), "video")).toContain("宽高");
  });

  it("accepts exact semantic label aliases while retaining numeric fractional frame rates", () => {
    const image = { NormalizedFileType: "IMAGE", FileType: "image", NormalizedFormat: "JPEG", Format: "jpg", Size: 1024, Width: 640, Height: 480 };
    expect(extract(detail(image), "image")).toEqual({ kind: "image", format: "jpg", fileSize: 1024, width: 640, height: 480 });
    const value = source(); value.FrameRate = 29.97; value.VideoStreamMeta.FrameRate = 29.97;
    expect(extract(detail(value), "video").frameRate).toBe(29.97);
  });

  it.each([
    { FileType: "audio" }, { NormalizedFileType: "image" }, { FileType: "not-a-media-kind" },
    { Format: "mov" }, { Format: "https://not-evidence.invalid/file.mp4" }, { Format: { value: "mp4" } },
    { Size: "1048576" }, { Size: 1.5 }, { Width: 0 }, { Height: Infinity }, { Duration: NaN },
    { FrameRate: "30/1" }, { VideoStreamMeta: [] }, { VideoStreamMeta: { FrameRate: 60 } },
    { VideoStreamMeta: { Width: 640 } }, { VideoStreamMeta: { Height: 0 } },
  ])("rejects contradictory or malformed exact-source fields: %j", patch => {
    expect(() => extract(detail({ ...source(), ...patch }), "video")).toThrowError(expect.objectContaining({ code: "OFFICIAL_MATERIAL_DETAIL_INVALID" }));
  });

  it("rejects mismatched verified media expectations and non-object SourceInfo envelopes", () => {
    expect(() => extract(detail(source()), "image")).toThrow("媒体类型");
    expect(() => extract({ data: { source_info: "not an object" } }, "video")).toThrow("SourceInfo");
    expect(() => extract({ data: { source_info: { SourceInfo: [] } } }, "video")).toThrow("SourceInfo");
  });
});
