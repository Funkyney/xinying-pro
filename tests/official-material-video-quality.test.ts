import { describe, expect, it } from "vitest";
import { officialSourceVideoResolution as resolution } from "../src/main/official-mcp/material-video-quality";

const original = (width: unknown = 3840, height: unknown = 2160) => ({ SourceInfo: {
  FileType: "video", NormalizedFileType: "video", Width: width, Height: height,
  VideoStreamMeta: { Width: width, Height: height },
} });

describe("official original source video quality (independent of local jobs and creator)", () => {
  it.each([[3840, 2160, "4k"], [2160, 3840, "4k"], [1920, 1080, "1080p"], [1080, 1920, "1080p"],
    [1280, 720, "720p"], [720, 1280, "720p"], [854, 480, "480p"], [960, 540, "540p"], [640, 360, "360p"],
    [2560, 1440, "2k"], [7680, 4320, "8k"], [2160, 2160, "4k"]])("uses explicit original dimensions %s × %s", (width, height, expected) => {
    expect(resolution(original(width, height))).toBe(expected);
  });
  it.each([null, [], {}, { Width: 3840, Height: 2160 }, { PosterInfo: { Width: 3840, Height: 2160 } },
    { source_info: original() }, { SourceInfo: { FileType: "image", Width: 3840, Height: 2160 } },
    { SourceInfo: { Width: 3840, Height: 2160 } }, { SourceInfo: { ...original().SourceInfo, NormalizedFileType: "image" } },
    { SourceInfo: { ...original().SourceInfo, VideoStreamMeta: { Width: 1920, Height: 1080 } } },
    { SourceInfo: { ...original().SourceInfo, VideoStreamMeta: [] } },
    original("3840", 2160), original(3840, "2160"), original(3840, 0), original(-1, 2160), original(3840.5, 2160),
    original(Infinity, 2160), original(100_000, 2160), original(3840, 1600), original(4000, 3000)])("leaves malformed, conflicting, nonstandard or preview-only data unclassified: %j", value => {
    expect(resolution(value)).toBeNull();
  });
  it("does not require optional stream metadata, guess sample status, or inspect a filename/definition", () => {
    expect(resolution({ SourceInfo: { FileType: "video", Width: 854, Height: 480, FileName: "sample_4k.mp4", Definition: "4k" } })).toBe("480p");
  });
});
