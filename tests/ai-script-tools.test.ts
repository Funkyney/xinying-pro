import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { aiScriptTools } from "../src/main/ai/script-tools";

describe("script managed-tool information, never execution authorization", () => {
  it("returns explicit managed paths and real output restrictions without expanding PATH", () => {
    const resolve = vi.fn(name => path.resolve("fixture-managed-tools", name));
    const result = aiScriptTools(resolve);
    expect(resolve.mock.calls).toEqual([["ffmpeg"], ["ffprobe"]]);
    expect(result).toMatchObject({ pathLookup: "disabled", automaticInstall: false, executionAuthorized: false, sandboxed: false,
      media: { available: true, source: "pro-managed", ffmpeg: path.resolve("fixture-managed-tools", "ffmpeg"),
        imageOutputExtensions: [".jpg", ".jpeg", ".png"], audioOutputExtensions: [".wav"], protocols: ["file", "pipe"] } });
    expect(result.media.note).toContain("PNG"); expect(result.media.note).toContain("不能当作精确最终帧"); expect(result.note).toContain("原生确认");
  });
  it("fails closed for a missing tool and does not expose the resolver's arbitrary error content", () => {
    const result = aiScriptTools(() => { throw Error("fixture-private-value-must-not-leak"); });
    expect(result.media).toMatchObject({ available: false, source: "unavailable", ffmpeg: null, ffprobe: null });
    expect(JSON.stringify(result)).not.toContain("fixture-private-value");
  });
  it("rejects partial or relative executable paths instead of claiming a usable runtime", () => {
    expect(aiScriptTools(() => "ffmpeg").media.available).toBe(false);
    expect(aiScriptTools(name => { if (name === "ffprobe") throw Error("missing"); return path.resolve("ffmpeg"); }).media.available).toBe(false);
  });
});
