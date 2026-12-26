import { describe, expect, it } from "vitest";
import { isExactOfficialResolutionCaseVariant } from "../src/shared/official-resolution";

describe("official resolution unit case normalization", () => {
  it.each([["4K", "4k"], ["4k", "4K"], ["1080p", "1080P"], ["720P", "720p"], ["1.5K", "1.5k"]])(
    "accepts only unit-case-equivalent %s / %s", (expected, returned) => {
      expect(isExactOfficialResolutionCaseVariant(expected, returned)).toBe(true);
    });
  it.each([
    ["4K", "2160p"], ["720p", "1080p"], ["4K", "4.0k"], ["2K", "2048x1024"],
    ["auto", "AUTO"], ["4K", " 4k"], ["4K", "4k "], ["4K", "4k\n"], ["4K", "04k"],
    ["4K", "4Ｋ"], ["4K\n", "4k\n"], ["1080P\r\n", "1080p\r\n"],
    ["4K", null], ["4K", undefined], ["4K", 4], [4, "4K"],
    ["4K", { resolution: "4k" }], ["4K", ["4k"]], ["3840x2160", "3840X2160"],
  ])("does not infer an alias or coerce %s / %s", (expected, returned) => {
    expect(isExactOfficialResolutionCaseVariant(expected, returned)).toBe(false);
  });
});
