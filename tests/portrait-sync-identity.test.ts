import { describe, expect, it } from "vitest";
import type { PlatformPortrait } from "../src/shared/contracts";
import { enrichPortraitSyncIdentities, preservePortraitCacheIdentities } from "../src/core/portrait-sync-identity";

const row = (extra: Partial<PlatformPortrait> = {}): PlatformPortrait => ({
  id: "legacy-local", displayName: "合成角色", previewUrl: "https://cdn.bluemediacdn.com/synthetic.png?quality=40",
  platformAssetId: "synthetic", workspaceId: "workspace-a", ownerType: "team", mediaKind: "image",
  canDelete: true, available: true, sortOrder: 1, deleteSortOrder: 1, lastSeenAt: "2026-12-01T00:00:00Z", ...extra,
});
const observed = (portraitId: string, extra = {}) => ({
  portraitId, displayName: "合成角色", previewUrl: "https://cdn.bluemediacdn.com/synthetic.png?quality=80",
  ownerType: "team" as const, mediaKind: "image" as const, ...extra,
});

describe("naturally observed official portrait identity", () => {
  it("does not collapse distinct official records with the same name and thumbnail", () => {
    const input = row(), result = enrichPortraitSyncIdentities([input], [observed("role-a"), observed("role-b")]);
    expect(result).toHaveLength(2);
    expect(new Set(result.map(r => r.id)).size).toBe(2);
    expect(result.map(r => r.officialPortraitId)).toEqual(["role-a", "role-b"]);
    expect(result.every(r => r.id !== input.id && r.workspaceId === input.workspaceId)).toBe(true);
    expect(input.officialPortraitId).toBeUndefined();
  });
  it("uses stable IDs regardless of response or list order, isolated by workspace", () => {
    const a = observed("role-a"), b = observed("role-b");
    const first = enrichPortraitSyncIdentities([row()], [a, b]);
    const second = enrichPortraitSyncIdentities([row()], [b, a]);
    expect(new Set(first.map(r => r.id))).toEqual(new Set(second.map(r => r.id)));
    expect(enrichPortraitSyncIdentities([row({workspaceId:"workspace-b"})], [a,b]).map(r => r.id))
      .not.toEqual(first.map(r => r.id));
  });
  it("deduplicates repeated observations of one real ID and retains the historical local ID", () => {
    const result = enrichPortraitSyncIdentities([row()], [observed("role-a"), observed("role-a")]);
    expect(result).toHaveLength(1); expect(result[0].id).toBe("legacy-local");
    expect(result[0].officialPortraitId).toBe("role-a");
  });
  it("does not infer an official ID from names alone or from a different source asset", () => {
    const input = row();
    expect(enrichPortraitSyncIdentities([input], [observed("role-a", {previewUrl:"https://cdn.bluemediacdn.com/other.png"})])).toEqual([input]);
    expect(enrichPortraitSyncIdentities([input], [observed("")])).toEqual([input]);
  });
  it("does not grant deletion rights or misclassify official public portraits as team-owned", () => {
    expect(enrichPortraitSyncIdentities([row({canDelete:false})], [observed("role-a"), observed("role-b")]).every(r => !r.canDelete)).toBe(true);
    const [publicRow] = enrichPortraitSyncIdentities([row()], [observed("public-a", {ownerType:"public"})]);
    expect(publicRow.ownerType).toBe("public"); expect(publicRow.canDelete).toBe(false);
  });
  it("uses actual API media type without changing the input rows", () => {
    const input = row({mediaKind:"unknown"});
    expect(enrichPortraitSyncIdentities([input], [observed("role-a", {mediaKind:"video"})])[0].mediaKind).toBe("video");
    expect(input.mediaKind).toBe("unknown");
  });
});

describe("safe existing portrait cache reconciliation", () => {
  const split = () => enrichPortraitSyncIdentities([row()], [observed("role-a"), observed("role-b")]);
  it("preserves a previously known explicit official binding and local project reference ID", () => {
    const result = preservePortraitCacheIdentities(split(), [row({officialPortraitId:"role-b"})], "workspace-a");
    expect(result.portraits.find(r => r.officialPortraitId === "role-b")?.id).toBe("legacy-local");
    expect(new Set(result.portraits.map(r => r.id)).size).toBe(2); expect(result.retireLegacyIds).toEqual([]);
  });
  it("retires a proven ambiguous legacy alias without assigning it to an arbitrary real role", () => {
    const old = row(), result = preservePortraitCacheIdentities(split(), [old], "workspace-a");
    expect(result.retireLegacyIds).toEqual(["legacy-local"]);
    expect(result.portraits.every(r => r.id !== old.id)).toBe(true);
    expect(old.available).toBe(true); expect(old.officialPortraitId).toBeUndefined();
  });
  it("does not retire unrelated cached content or another workspace during an incremental sync", () => {
    const old = [row({id:"other",previewUrl:"https://cdn.bluemediacdn.com/other.png"}), row({workspaceId:"workspace-b"})];
    expect(preservePortraitCacheIdentities(split(), old, "workspace-a").retireLegacyIds).toEqual([]);
  });
  it("does not choose among duplicate old explicit bindings", () => {
    const old = [row({id:"old-a",officialPortraitId:"role-a"}),row({id:"old-b",officialPortraitId:"role-a"})];
    const result = preservePortraitCacheIdentities(split(), old, "workspace-a");
    expect(result.portraits.some(r => ["old-a","old-b"].includes(r.id))).toBe(false);
    expect(result.retireLegacyIds).toEqual([]);
  });
});
