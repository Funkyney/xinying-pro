import { describe, expect, it } from "vitest";
import type { PlatformResult } from "../src/shared/contracts";
import { countResultQualities, imageDimensions, matchesResultQuality, normalizeVideoResolution, resultImageDimensions, resultVideoQuality } from "../src/shared/result-quality";

const result = (parameters?: Record<string, unknown>, extra: Partial<PlatformResult> = {}) => ({ mediaKind: "video", parameters, ...extra }) as PlatformResult;
describe("exact original image dimensions", () => {
  it("selects dimensions by original URL, not by the first output of a multi-image task", () => {
    const image = result({ resolution: "4k", officialOutputs: [{ url: "https://media.example/first.png", mediaKind: "image", width: 2048, height: 2048 }, { url: "https://media.example/second.png", mediaKind: "image", width: 1536, height: 2752 }] }, { mediaKind: "image", outputUrl: "https://media.example/second.png" });
    expect(resultImageDimensions(image)).toEqual({ width: 1536, height: 2752 });
    expect(resultImageDimensions({ ...image, outputUrl: "https://media.example/missing.png" })).toBeNull();
    expect(resultImageDimensions({ ...image, mediaKind: "video" })).toBeNull();
  });
  it.each([null, {}, { width: 0, height: 20 }, { width: -1, height: 20 }, { width: 20.5, height: 30 }, { width: "2048", height: 2048 }, { width: Infinity, height: 3 }])("rejects missing or invalid pixel dimensions %j", value => expect(imageDimensions(value)).toBeNull());
});
describe("original video quality", () => {
  it.each([["720p", "720p"], ["1080P", "1080p"], [" 4K ", "4k"], ["2160p", "4k"], ["1440p", "2k"], ["4320p", "8k"], ["480p", "480p"]])("normalizes explicit %s", (input, expected) => {
    expect(normalizeVideoResolution(input)).toBe(expected);
  });
  it.each([undefined, null, false, true, 2160, "auto", "1080", "ultra", "3840x2160", {}, []])("does not guess unknown metadata %j", value => {
    expect(normalizeVideoResolution(value)).toBeNull();
  });
  it("never labels a sample with its requested final resolution", () => {
    const draft = result({ draftMode: true, resolution: "4k" });
    expect(resultVideoQuality(draft)).toEqual({ draft: true, resolution: null });
    expect(matchesResultQuality(draft, "draft")).toBe(true);
    expect(matchesResultQuality(draft, "4k")).toBe(false);
    expect(matchesResultQuality(draft, "unknown")).toBe(false);
  });
  it("classifies final upgrades as 4K rather than a sample", () => {
    const final = result({ draftMode: false, resolution: "4k", draftUpgrade: { resolution: "4k" } });
    expect(resultVideoQuality(final)).toEqual({ draft: false, resolution: "4k" });
    expect(matchesResultQuality(final, "draft")).toBe(false);
    expect(matchesResultQuality(final, "4k")).toBe(true);
  });
  it("uses the small official projection before the local creation snapshot", () => {
    expect(resultVideoQuality(result({ resolution: "720p", draftMode: true }, {
      officialMaterial: { materialId: 42, remoteProjectId: "remote", videoQuality: { draft: false, resolution: "4k" } },
    }))).toEqual({ draft: false, resolution: "4k" });
  });
  it("does not inspect output/preview names, URL suffixes, dimensions or a draft-like file name", () => {
    const unknown = result(undefined, { name: "draft_4k.mp4", outputUrl: "https://media.example/original_4k.mp4", previewUrl: "https://media.example/preview_720p.mp4" });
    expect(resultVideoQuality(unknown)).toEqual({ draft: null, resolution: null });
    expect(matchesResultQuality(unknown, "unknown")).toBe(true);
    expect(matchesResultQuality(unknown, "720p")).toBe(false);
    expect(matchesResultQuality(unknown, "draft")).toBe(false);
  });
  it("ignores non-boolean draft values", () => {
    expect(resultVideoQuality(result({ draftMode: "true", resolution: "1080p" }))).toEqual({ draft: null, resolution: "1080p" });
  });
  it("excludes images from every video-quality bucket, but keeps them in all", () => {
    const image = result({ resolution: "4k", draftMode: true }, { mediaKind: "image" });
    expect(resultVideoQuality(image)).toBeNull();
    for (const key of ["draft", "720p", "1080p", "4k", "unknown"] as const) expect(matchesResultQuality(image, key)).toBe(false);
    expect(matchesResultQuality(image, "all")).toBe(true);
  });
  it("counts each video exactly once, including samples requesting a final 4K render", () => {
    const rows = [result({ draftMode: true, resolution: "4k" }), result({ resolution: "4k" }), result(), result({ resolution: "1080P" }), result(undefined, { mediaKind: "image" })];
    const counts = countResultQualities(rows);
    expect(counts).toMatchObject({ all: 5, draft: 1, "4k": 1, "1080p": 1, unknown: 1, "720p": 0 });
    for (const [key, count] of Object.entries(counts)) expect(rows.filter(row => matchesResultQuality(row, key as any))).toHaveLength(count);
  });
});
