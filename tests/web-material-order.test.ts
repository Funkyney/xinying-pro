import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { emptyHistoryMaterials } from "../src/main/history-composer";
import { assertWebMaterialOrder, assertWebRequestMaterialOrder, matchUploadedMaterialRun, waitForUploadedMaterialRun } from "../src/main/web-material-order";
import { classifyAutomationFailure } from "../src/main/recovery-engine";
import type { Job } from "../src/shared/contracts";

const material = (name: string, id: number) => ({ material_name: name, material_id: id, cdn_url: `https://example.com/${id}.png`, _uid: `native-${id}`, auto_audit: { preserved: true } });
const source = (name: string) => ({ filePath: path.join("snapshots", name) });
const lion = material("001-lion.png", 3), flight = material("002-flight.png", 2), palette = material("003-palette.png", 1);
const expected = () => ({ ...emptyHistoryMaterials(), image: [lion, flight, palette] });
const finished = () => ({ ...emptyHistoryMaterials(), image: [palette, flight, lion] });
const refs = [source(lion.material_name), source(flight.material_name), source(palette.material_name)];

describe("native batch material identity, not upload completion order", () => {
  it("reproduces the lion/flight/palette reversal and resolves every original cloud record by its exact selected filename", () => {
    const after = finished(), original = JSON.stringify(after);
    const ordered = matchUploadedMaterialRun(emptyHistoryMaterials(), after, "image", refs);
    expect(ordered).toEqual(expected().image);
    expect(ordered[0]).toBe(lion); expect(ordered[2]).toBe(palette);
    expect(JSON.stringify(after)).toBe(original);
    expect(() => assertWebMaterialOrder(after, expected())).toThrowError(expect.objectContaining({ code: "GENERATION_MATERIAL_ORDER_MISMATCH" }));
    expect(() => assertWebMaterialOrder(after, expected(), true)).not.toThrow();
  });
  it.each(["image", "video", "audio", "firstFrame", "tailFrame"] as const)("supports the actual native %s slot without changing any cloud or approval metadata", slot => {
    const before = { ...emptyHistoryMaterials(), [slot]: [material("existing", 8)] };
    const after = { ...before, [slot]: [...before[slot], palette, flight, lion] };
    expect(matchUploadedMaterialRun(before, after, slot, refs)).toEqual([lion, flight, palette]);
  });
  it("preserves mixed portrait/local inventory while restoring image numbering", () => {
    const portrait = { portrait_id: "portrait-existing", cdn_url: "https://example.com/portrait", review_status: "approved" };
    const before = { ...emptyHistoryMaterials(), image: [portrait] };
    const after = { ...before, image: [palette, portrait, flight, lion] };
    const local = matchUploadedMaterialRun(before, after, "image", refs);
    const ordered = { ...before, image: [local[0], portrait, local[1], local[2]] };
    expect(() => assertWebMaterialOrder(after, ordered, true)).not.toThrow();
    expect(ordered.image[1]).toBe(portrait);
  });
  it.each([
    () => ({ ...finished(), image: [palette, flight, { ...lion, material_name: undefined }] }),
    () => ({ ...finished(), image: [palette, flight, { ...lion, material_name: flight.material_name }] }),
    () => ({ ...finished(), image: [palette, flight, { material_name: lion.material_name, _uid: "placeholder" }] }),
    () => ({ ...finished(), image: [palette, flight] }),
    () => ({ ...finished(), image: [palette, flight, lion, material("unexpected.png", 9)] }),
  ])("refuses missing, ambiguous, placeholder or extra materials instead of assigning positional labels", build => {
    expect(() => matchUploadedMaterialRun(emptyHistoryMaterials(), build(), "image", refs)).toThrowError(expect.objectContaining({ code: "GENERATION_MATERIAL_ORDER_MISMATCH" }));
  });
  it("does not confuse duplicate original names or renamed/case-folded paths", () => {
    expect(() => matchUploadedMaterialRun(emptyHistoryMaterials(), finished(), "image", [refs[0], refs[0], refs[2]])).toThrow();
    expect(() => matchUploadedMaterialRun(emptyHistoryMaterials(), finished(), "image", [source("001-LION.png"), refs[1], refs[2]])).toThrow();
  });
  it("detects removed prior materials and changes in another slot", () => {
    const old = material("prior.png", 99), before = { ...emptyHistoryMaterials(), image: [old] };
    expect(() => matchUploadedMaterialRun(before, { ...finished(), image: [material("foreign.png", 10), ...finished().image] }, "image", refs)).toThrow();
    expect(() => matchUploadedMaterialRun(emptyHistoryMaterials(), { ...finished(), audio: [old] }, "image", refs)).toThrow();
  });
  it("waits for real native config after DOM placeholders, and performs no upload or submission", async () => {
    const read = vi.fn().mockResolvedValueOnce(emptyHistoryMaterials()).mockResolvedValueOnce({ ...finished(), image: [palette] }).mockResolvedValue(finished());
    expect(await waitForUploadedMaterialRun(read, emptyHistoryMaterials(), "image", refs, { pollMs: 1 })).toEqual(expected().image);
    expect(read).toHaveBeenCalledTimes(3);
    await expect(waitForUploadedMaterialRun(async () => emptyHistoryMaterials(), emptyHistoryMaterials(), "image", refs, { timeoutMs: 0 })).rejects.toMatchObject({ code: "GENERATION_MATERIAL_ORDER_MISMATCH" });
  });
  it("guards the final request, accepting regenerated widget keys but refusing reorder, replacement, loss, or extra slots", () => {
    const exact = { ...expected(), image: expected().image.map(item => ({ ...item, _uid: "regenerated" })), prompt: "keep original" };
    expect(() => assertWebRequestMaterialOrder(JSON.stringify(exact), expected())).not.toThrow();
    for (const payload of [finished(), { image: [lion, palette, flight] }, { image: [lion, flight] }, { ...expected(), audio: [material("foreign.mp3", 9)] }, { ...expected(), image: null }]) {
      expect(() => assertWebRequestMaterialOrder(JSON.stringify(payload), expected())).toThrow();
    }
    for (const body of [null, "null", "[]", "invalid"]) expect(() => assertWebRequestMaterialOrder(body, expected())).toThrow();
  });
  it("does not automatically retry or re-upload an unconfirmed material order", () => {
    expect(classifyAutomationFailure({ kind: "generation", status: "submitting", retryCount: 0 } as Job,
      { code: "GENERATION_MATERIAL_ORDER_MISMATCH", message: "素材顺序发生变化，未提交", reason: "page-changed" })).toMatchObject({ action: "manual", maxAttempts: 0 });
  });
});
