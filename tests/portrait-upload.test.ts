import { afterEach, describe, expect, it, vi } from "vitest";
import { namedPortraitUploadReceiptIds, portraitUploadFileNames, portraitUploadRowOrder, waitForPortraitUploadRows, type PortraitUploadRow } from "../src/main/portrait-upload";
import { adapterInternals } from "../src/main/playwright-adapter";

const row = (fileName: string, patch: Partial<PortraitUploadRow> = {}): PortraitUploadRow => ({ fileName, uploading: false, previewUrl: `https://cdn.example/${fileName}`, nameInputPresent: true, ...patch });
afterEach(() => vi.useRealTimers());

describe("saved portrait upload readiness", () => {
  it("does not treat an editable 99/100-percent placeholder as saved", () => {
    expect(portraitUploadRowOrder([row("a.mp4", { uploading: true })], ["a.mp4"])).toBeNull();
    expect(portraitUploadRowOrder([row("a.mp4", { previewUrl: "blob:local" })], ["a.mp4"])).toBeNull();
    expect(portraitUploadRowOrder([row("a.mp4", { nameInputPresent: false })], ["a.mp4"])).toBeNull();
  });
  it("rematches exact filenames after native completion-order remounts", () => {
    expect(portraitUploadRowOrder([row("b.mp4"), row("a.png")], ["a.png", "b.mp4"])).toEqual([1, 0]);
  });
  it("refuses missing, extra, duplicated and changed material identities", () => {
    for (const rows of [[], [row("b.png")], [row("a.png"), row("extra.png")], [row("a.png"), row("a.png")]]) {
      expect(portraitUploadRowOrder(rows, ["a.png"])).toBeNull();
    }
    expect(portraitUploadFileNames(["C:\\managed\\a.png", "/other/a.png"])).toBeNull();
    expect(portraitUploadFileNames([`${"a".repeat(50)}1.png`, `${"a".repeat(50)}2.png`])).toBeNull();
    expect(portraitUploadFileNames(["C:\\managed\\a.png", "/managed/b.mp4"])).toEqual(["a.png", "b.mp4"]);
  });
  it("waits for save, not input visibility, and returns immediately once ready", async () => {
    vi.useFakeTimers();
    let rows = [row("a.png", { uploading: true })];
    const done = vi.fn();
    const waiting = waitForPortraitUploadRows(async () => ({ rows }), ["a.png"]).then(done);
    await vi.advanceTimersByTimeAsync(4_000); expect(done).not.toHaveBeenCalled();
    rows = [row("a.png")]; await vi.advanceTimersByTimeAsync(250); await waiting;
    expect(done).toHaveBeenCalledWith({ status: "ready", order: [0] });
  });
  it("rejects explicit failures immediately and bounds a stuck upload", async () => {
    await expect(waitForPortraitUploadRows(async () => ({ rows: [row("a.png")], failure: "上传失败" }), ["a.png"]))
      .resolves.toMatchObject({ status: "failed", code: "PORTRAIT_UPLOAD_REJECTED" });
    vi.useFakeTimers();
    const wait = waitForPortraitUploadRows(async () => ({ rows: [row("a.mp4", { uploading: true })] }), ["a.mp4"], { timeoutMs: 1_000 });
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(wait).resolves.toMatchObject({ code: "PORTRAIT_UPLOAD_TIMEOUT" });
  });
  it("fails closed on complete but mismatched rows without waiting or submission", async () => {
    await expect(waitForPortraitUploadRows(async () => ({ rows: [row("other.png")] }), ["a.png"]))
      .resolves.toMatchObject({ code: "PORTRAIT_UPLOAD_IDENTITY_UNCONFIRMED" });
  });
});

describe("portrait receipt association", () => {
  it("never assigns unkeyed response IDs to the selection order", () => {
    expect(namedPortraitUploadReceiptIds({ data: { portrait_ids: ["b", "a"] } }, ["角色-a", "角色-b"]).size).toBe(0);
    expect(namedPortraitUploadReceiptIds({ data: { items: [{ portrait_id: "b" }, { portrait_id: "a" }] } }, ["角色-a", "角色-b"]).size).toBe(0);
  });
  it("uses complete unique keyed associations regardless of response order", () => {
    const result = namedPortraitUploadReceiptIds({ data: { items: [{ display_name: "角色-b", portrait_id: "b" }, { display_name: "角色-a", portrait_id: 123 }] } }, ["角色-a", "角色-b"]);
    expect(result.get("角色-a")).toBe("123"); expect(result.get("角色-b")).toBe("b");
  });
  it("refuses partial, duplicate-name, duplicate-ID and unrelated associations", () => {
    for (const items of [
      [{ display_name: "a", portrait_id: "one" }],
      [{ display_name: "a", portrait_id: "one" }, { display_name: "a", portrait_id: "two" }],
      [{ display_name: "a", portrait_id: "one" }, { display_name: "b", portrait_id: "one" }],
      [{ display_name: "a", portrait_id: "one" }, { display_name: "other", portrait_id: "two" }],
    ]) expect(namedPortraitUploadReceiptIds({ data: { items } }, ["a", "b"]).size).toBe(0);
  });

  it("reconciles staged video roles by unique assigned name AND source, never byte size alone", () => {
    const records = adapterInternals.platformPortraitApiRecords({ data: { portraits: [
      { portrait_id: "old", display_name: "其他同大小视频", thumbnail_url: "https://cdn.example/old.mp4", asset_type: "Video", source_info: { SourceInfo: { Size: 12345 } } },
      { portrait_id: "new", display_name: "新上传-b", thumbnail_url: "https://cdn.example/new.mp4", asset_type: "Video", source_info: { SourceInfo: { Size: 12345 } } },
    ] } });
    const fingerprint = { md5: "", size: 12345, mediaKind: "video" as const };
    expect(adapterInternals.matchStagedPortraitApiRecord(records, "新上传-b", fingerprint)?.portraitId).toBe("new");
    expect(adapterInternals.matchStagedPortraitApiRecord(records, "不存在", fingerprint)).toBeNull();
    expect(adapterInternals.matchStagedPortraitApiRecord(records, "新上传-b", { ...fingerprint, size: 888 })).toBeNull();
    expect(adapterInternals.matchStagedPortraitApiRecord([...records, { ...records[1], portraitId: "duplicate" }], "新上传-b", fingerprint)).toBeNull();
  });
  it("requires image hash as well as assigned name, size and media kind for staged receipts", () => {
    const record = { portraitId: "new", displayName: "新图", previewUrl: "https://cdn.example/new.png", ownerType: "team" as const, md5: "abc", size: 123, mediaKind: "image" as const };
    const fingerprint = { md5: "abc", size: 123, mediaKind: "image" as const };
    expect(adapterInternals.matchStagedPortraitApiRecord([record], "新图", fingerprint)).toEqual(record);
    for (const wrong of [{ md5: "other" }, { md5: "" }, { size: 0 }, { mediaKind: "video" as const }]) {
      expect(adapterInternals.matchStagedPortraitApiRecord([record], "新图", { ...fingerprint, ...wrong })).toBeNull();
    }
  });
});
