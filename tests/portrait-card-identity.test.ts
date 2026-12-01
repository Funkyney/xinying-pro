import { describe, expect, it } from "vitest";
import { uniquePortraitCardIndex } from "../src/main/portrait-card-identity";
import { adapterInternals } from "../src/main/playwright-adapter";

const portrait = { displayName: "同名", previewUrl: "https://cdn.bluemediacdn.com/same.png", platformAssetId: "same", officialPortraitId: "role-b" };
const card = (officialPortraitId?: string, identityStatus: "confirmed" | "missing" | "conflict" | "unavailable" = officialPortraitId ? "confirmed" : "missing") => ({
  displayName: portrait.displayName, previewUrl: portrait.previewUrl, officialPortraitId, identityStatus,
});
const locate = (rows: ReturnType<typeof card>[], target = portrait) => uniquePortraitCardIndex(rows, row => adapterInternals.platformPortraitCardMatches(target, row));

describe("official role selection never uses first identical thumbnail", () => {
  it("selects the real ID regardless of thumbnail duplication or list order", () => {
    expect(locate([card("role-a"), card("role-b")])).toBe(1);
    expect(locate([card("role-b"), card("role-a")])).toBe(0);
  });
  it("accepts an exact official ID despite a renamed/replaced cover", () => {
    expect(locate([{ ...card("role-b"), displayName: "新名", previewUrl: "https://cdn.bluemediacdn.com/changed.png" }])).toBe(0);
  });
  it.each(["missing", "conflict", "unavailable"] as const)("rejects %s identity even if the cover matches", status => {
    expect(locate([card(status === "missing" ? undefined : "role-b", status)])).toBeNull();
  });
  it("does not fall back to another official role when the target is absent", () => {
    expect(locate([card("role-a"), card()])).toBeNull();
  });
  it("does not choose one of duplicate exact official IDs", () => {
    expect(locate([card("role-b"), card("role-b")])).toBeNull();
  });
  it("allows a unique legacy match but rejects duplicate legacy covers", () => {
    const legacy = { ...portrait, officialPortraitId: undefined };
    expect(locate([card("role-a")], legacy)).toBe(0);
    expect(locate([card("role-a"), card("role-b")], legacy)).toBeNull();
  });
  it("never falls back on conflicting or unavailable legacy mappings", () => {
    const legacy = { ...portrait, officialPortraitId: undefined };
    expect(locate([card(undefined, "conflict")], legacy)).toBeNull();
    expect(locate([card(undefined, "unavailable")], legacy)).toBeNull();
  });
});
