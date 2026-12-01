import { afterEach, describe, expect, it, vi } from "vitest";
import { acceptsOnlyMediaKind, waitForMaterialUpload, type MaterialUploadSnapshot } from "../src/main/reference-upload";

afterEach(() => vi.useRealTimers());
describe("dedicated generation upload accept types", () => {
  it("accepts only the requested media kind, never generic chat attachments", () => {
    expect(acceptsOnlyMediaKind(".png,.jpg,.jpeg", "image")).toBe(true);
    expect(acceptsOnlyMediaKind("image/*", "image")).toBe(true);
    expect(acceptsOnlyMediaKind(".mp4,.mov", "video")).toBe(true);
    expect(acceptsOnlyMediaKind(".wav,.mp3", "audio")).toBe(true);
    for (const accept of ["", "*/*", ".png,.mp4,.wav,.txt", ".png,.pdf", ".png,application/json", ".mp4"]) {
      expect(acceptsOnlyMediaKind(accept, "image")).toBe(false);
    }
  });
});

describe("observable material upload waits", () => {
  it("returns immediately for fully attached material slots", async () => {
    await expect(waitForMaterialUpload(async () => ({ count: 7, pending: false }), 7)).resolves.toBeUndefined();
  });
  it("fails after 15 seconds of no activity instead of repeating 90-second waits", async () => {
    vi.useFakeTimers();
    const read = vi.fn(async () => ({ count: 0, pending: false }));
    const wait = expect(waitForMaterialUpload(read, 7)).rejects.toMatchObject({ code: "MATERIAL_UPLOAD_NOT_STARTED" });
    await vi.advanceTimersByTimeAsync(15_000); await wait;
    expect(read).toHaveBeenCalledTimes(61);
  });
  it("does not cut off an upload that has actually started", async () => {
    vi.useFakeTimers();
    let state: MaterialUploadSnapshot = { count: 7, pending: true };
    const progress = vi.fn(), done = vi.fn();
    const wait = waitForMaterialUpload(async () => state, 7, { onProgress: progress }).then(done);
    await vi.advanceTimersByTimeAsync(30_000); expect(done).not.toHaveBeenCalled();
    state = { count: 7, pending: false };
    await vi.advanceTimersByTimeAsync(250); await wait;
    expect(progress.mock.calls).toEqual([[7, true], [7, false]]);
  });
  it("detects a partial batch that stalled without clearing or repeating it", async () => {
    vi.useFakeTimers();
    const wait = expect(waitForMaterialUpload(async () => ({ count: 3, pending: false }), 7)).rejects.toMatchObject({ code: "MATERIAL_UPLOAD_NOT_STARTED", message: expect.stringContaining("3/7") });
    await vi.advanceTimersByTimeAsync(15_000); await wait;
  });
  it("reports an explicit rejection immediately even if placeholders exist", async () => {
    await expect(waitForMaterialUpload(async () => ({ count: 7, pending: false, failure: "文件过大" }), 7)).rejects.toMatchObject({ code: "MATERIAL_UPLOAD_REJECTED", message: expect.stringContaining("文件过大") });
  });
  it("keeps a bounded timeout for a genuinely stuck active upload", async () => {
    vi.useFakeTimers();
    const wait = expect(waitForMaterialUpload(async () => ({ count: 1, pending: true }), 7)).rejects.toMatchObject({ code: "MATERIAL_UPLOAD_TIMEOUT" });
    await vi.advanceTimersByTimeAsync(90_000); await wait;
  });
});
