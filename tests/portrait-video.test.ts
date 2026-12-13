import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyPortraitVideoRange, preparePortraitVideo } from "../src/main/official-mcp/portrait-video";
import type { ReferenceAsset } from "../src/shared/contracts";

describe("independent video portrait preflight", () => {
  let directory: string;
  const info = () => ({ kind: "video" as const, format: "mov,mp4,m4a,3gp,3g2,mj2", durationSeconds: 8.125, frameRate: 24, width: 1920, height: 1080, hasAudio: true, warnings: [] });
  beforeEach(() => { directory = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-portrait-video-")); });
  afterEach(() => {
    expect(path.dirname(directory)).toBe(fs.realpathSync(os.tmpdir()));
    expect(path.basename(directory)).toMatch(/^xinying-portrait-video-/);
    fs.rmSync(directory, { recursive: true, force: true });
  });
  function reference(extension = "mov", mimeType = "video/quicktime") {
    const filePath = path.join(directory, `source.${extension}`), bytes = Buffer.from("synthetic; decoding is explicitly mocked");
    fs.writeFileSync(filePath, bytes);
    return { id: "reference", filePath, name: `source.${extension}`, mimeType, fileSize: bytes.length,
      sha256: crypto.createHash("sha256").update(bytes).digest("hex") } as ReferenceAsset;
  }
  it.each([[2, 24], [30, 60], [29.97, 29.97]])("keeps the entire compliant %ss, %sfps snapshot, including MOV", async (durationSeconds, frameRate) => {
    const ref = reference(), before = fs.readFileSync(ref.filePath), probe = vi.fn(async () => ({ ...info(), durationSeconds, frameRate }));
    expect(await preparePortraitVideo(ref, () => {}, probe)).toEqual({ durationSeconds, frameRate, width: 1920, height: 1080 });
    expect(probe).toHaveBeenCalledExactlyOnceWith(ref.filePath);
    expect(fs.readFileSync(ref.filePath)).toEqual(before); expect(fs.readdirSync(directory)).toEqual(["source.mov"]);
  });
  it.each([30.05, 30.0001, 1.999])("rejects %ss without rounding it into an accepted range or cropping", async durationSeconds => {
    const ref = reference(), before = fs.readFileSync(ref.filePath);
    const error = await preparePortraitVideo(ref, () => {}, async () => ({ ...info(), durationSeconds })).catch(error => error);
    expect(error).toMatchObject({ code: "OFFICIAL_PORTRAIT_VIDEO_CONSTRAINT" }); expect(error.message).toContain(String(durationSeconds));
    expect(error.message).toContain("未自动截取"); expect(fs.readFileSync(ref.filePath)).toEqual(before);
  });
  it.each([12, 61])("stops unsupported %sfps rather than changing playback speed", async frameRate => {
    await expect(preparePortraitVideo(reference(), () => {}, async () => ({ ...info(), frameRate })))
      .rejects.toMatchObject({ code: "OFFICIAL_PORTRAIT_VIDEO_CONSTRAINT" });
  });
  it.each([{ kind: "audio" }, { durationSeconds: undefined }, { durationSeconds: Infinity }, { width: 0 }, { frameRate: NaN }, { format: "matroska,webm" }])("does not fabricate missing or contradictory metadata: %j", async patch => {
    await expect(preparePortraitVideo(reference(), () => {}, async () => ({ ...info(), ...patch }) as any))
      .rejects.toMatchObject({ code: "OFFICIAL_PORTRAIT_VIDEO_INVALID" });
  });
  it("does not trust a renamed unsupported container or invoke a probe for images", async () => {
    const probe = vi.fn();
    await expect(preparePortraitVideo(reference("webm", "video/webm"), () => {}, probe)).rejects.toMatchObject({ code: "OFFICIAL_PORTRAIT_VIDEO_CONSTRAINT" });
    expect(await preparePortraitVideo(reference("png", "image/png"), () => {}, probe)).toBeUndefined(); expect(probe).not.toHaveBeenCalled();
  });
  it("rejects an oversized snapshot before starting the media component", async () => {
    const ref = reference(); fs.truncateSync(ref.filePath, 50 * 1024 * 1024 + 1); ref.fileSize = fs.statSync(ref.filePath).size;
    ref.sha256 = crypto.createHash("sha256").update(fs.readFileSync(ref.filePath)).digest("hex");
    const probe = vi.fn(); await expect(preparePortraitVideo(ref, () => {}, probe)).rejects.toMatchObject({ code: "OFFICIAL_PORTRAIT_VIDEO_CONSTRAINT" });
    expect(probe).not.toHaveBeenCalled();
  });
  it("redacts media errors and rejects a changed snapshot or cancelled target after the read", async () => {
    const ref = reference();
    const error = await preparePortraitVideo(ref, () => {}, async () => { throw Error(`PRIVATE ${ref.filePath}`); }).catch(error => error);
    expect(error.code).toBe("OFFICIAL_PORTRAIT_VIDEO_INVALID"); expect(error.message).not.toMatch(/PRIVATE|source.mov/);
    await expect(preparePortraitVideo(ref, () => {}, async () => { fs.appendFileSync(ref.filePath, "changed"); return info(); }))
      .rejects.toMatchObject({ code: "REFERENCE_CHANGED" });
    const source = reference(); let active = true;
    await expect(preparePortraitVideo(source, () => { if (!active) throw Error("target cancelled"); }, async () => { active = false; return info(); }))
      .rejects.toThrow("target cancelled");
  });
  const document = () => ({ request_schema: { type: "object", properties: { items: { type: "array", items: { type: "object", properties: {
    second_start: { anyOf: [{ type: "number" }, { type: "null" }] }, second_end: { anyOf: [{ type: "number" }, { type: "null" }] },
  } } } } } });
  it("sends documented paired endpoints for the full original, never asset_type or an inferred short sample", () => {
    const body = { items: [{ material_id: 2161900 }] }; applyPortraitVideoRange(document(), body, info());
    expect(body).toEqual({ items: [{ material_id: 2161900, second_start: 0, second_end: 8.125 }] });
  });
  it("stops missing, branch-only or disabled endpoint declarations before any write", () => {
    for (const doc of [{ request_schema: {} }, { request_schema: { anyOf: [document().request_schema, { type: "null" }] } },
      { request_schema: { properties: { items: { items: { properties: { second_start: false, second_end: {} } } } } } }]) {
      expect(() => applyPortraitVideoRange(doc, { items: [{}] }, info())).toThrow("未明确提供视频起止时间");
    }
    const body = { items: [{ material_id: 1 }] }; applyPortraitVideoRange({}, body, undefined); expect(body).toEqual({ items: [{ material_id: 1 }] });
  });
});
