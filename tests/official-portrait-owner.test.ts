import { describe, expect, it } from "vitest";
import type { Job } from "../src/shared/contracts";
import { officialPortraitRegistration, officialPortraitReviewOwner, parseOfficialPortraitQuery } from "../src/main/official-mcp/portrait-review";
import { portraitRecord } from "./official-portrait-fixture";

const job = (parameters: Record<string, unknown> = {}) => ({ kind: "portrait-review", portraitId: "local",
  parameters: { portraitReviewSnapshot: { id: "local", consentConfirmed: true, displayName: "Synthetic person", applicationScope: "domestic",
    gender: "其他", ageGroup: "其他", ethnicity: "其他" }, ...parameters } } as unknown as Job);
const items = [{ taskId: 201, portraitId: "portrait-one", scope: "seedance" }];
const result = (owner = "team", patch: Record<string, unknown> = {}) => ({ code: 0, status: "success", data: { tasks: [
  { task_id: 201, material_id: 101, status: "SUCCESS", portrait: portraitRecord("one", { owner_type: owner, asset_type: "Video", material_type: "video", ...patch }) },
] } });
const owned = (ownerType: "team" | "user") => job({
  officialPortraitReceipt: { ownerType, ...(ownerType === "team" ? { teamId: "exact-team" } : {}) },
  officialPortraitAttempt: { state: "accepted", body: { owner_type: ownerType, ...(ownerType === "team" ? { team_id: "exact-team" } : {}) } },
});

describe("standalone portrait registration uses the verified owner namespace", () => {
  it("keeps the legacy explicit team argument and explicit team object equivalent", () => {
    const legacy = officialPortraitRegistration(job(), 101, "exact-team");
    expect(legacy).toEqual(officialPortraitRegistration(job(), 101, { ownerType: "team", teamId: "exact-team" }));
    expect(legacy).toMatchObject({ owner_type: "team", team_id: "exact-team", agreement_confirmed: true, application_scope_list: ["seedance"] });
  });
  it("registers a personal owner explicitly without manufacturing or sending a team field", () => {
    const value = officialPortraitRegistration(job(), 101, { ownerType: "user" });
    expect(value).toMatchObject({ owner_type: "user", agreement_confirmed: true, items: [{ material_id: 101 }] });
    expect(Object.hasOwn(value, "team_id")).toBe(false);
  });
  it.each(["", " team", "team ", "team\n", "team\u0000", "t".repeat(513)])("rejects malformed team identity %j", teamId => {
    expect(() => officialPortraitRegistration(job(), 101, { ownerType: "team", teamId })).toThrow();
  });
  it.each([{ ownerType: "user", teamId: "wrong-team" }, { ownerType: "public" }, { ownerType: "team" }, { ownerType: "user", extra: true }])("rejects ambiguous/unsupported ownership %j", owner => {
    expect(() => officialPortraitRegistration(job(), 101, owner as any)).toThrow();
  });
  it.each(["team", "user"] as const)("never supplies consent for an unconfirmed %s registration", ownerType => {
    const unconfirmed = job(); (unconfirmed.parameters.portraitReviewSnapshot as any).consentConfirmed = false;
    expect(() => officialPortraitRegistration(unconfirmed, 101, ownerType === "team" ? { ownerType, teamId: "team" } : { ownerType })).toThrow();
  });
});

describe("portrait owner readback is anchored in the immutable accepted intent", () => {
  it.each(["team", "user"] as const)("reads an explicitly matching %s receipt and request", owner => {
    expect(officialPortraitReviewOwner(owned(owner))).toBe(owner);
  });
  it("retains team-only readback for legacy receipts without an ownership body", () => {
    expect(officialPortraitReviewOwner(job({ officialPortraitReceipt: {} }))).toBe("team");
    expect(officialPortraitReviewOwner(job({ officialPortraitReceipt: {}, officialPortraitAttempt: { state: "accepted" } }))).toBe("team");
    expect(officialPortraitReviewOwner(job({ officialPortraitReceipt: {}, officialPortraitAttempt: { body: { owner_type: "team", team_id: "team" } } }))).toBe("team");
  });
  it.each([
    { officialPortraitReceipt: { ownerType: "user" } },
    { officialPortraitReceipt: {}, officialPortraitAttempt: { body: { owner_type: "user" } } },
    { officialPortraitReceipt: {}, officialPortraitAttempt: { body: { team_id: "team" } } },
    { officialPortraitReceipt: { ownerType: "team", teamId: "one" }, officialPortraitAttempt: { body: { owner_type: "team", team_id: "two" } } },
    { officialPortraitReceipt: { ownerType: "team" }, officialPortraitAttempt: { body: { owner_type: "team", team_id: "team" } } },
    { officialPortraitReceipt: { ownerType: "user" }, officialPortraitAttempt: { body: { owner_type: "team", team_id: "team" } } },
    { officialPortraitReceipt: { ownerType: "user", teamId: null }, officialPortraitAttempt: { body: { owner_type: "user" } } },
    { officialPortraitReceipt: { ownerType: "user" }, officialPortraitAttempt: { body: { owner_type: "user", team_id: null } } },
    { officialPortraitReceipt: { ownerType: "public" }, officialPortraitAttempt: { body: { owner_type: "public" } } },
    { officialPortraitReceipt: {}, officialPortraitAttempt: { body: null } },
  ])("rejects missing/conflicting ownership without treating it as personal: %j", parameters => {
    expect(() => officialPortraitReviewOwner(job(parameters))).toThrow();
  });
});

describe("official portrait query checks the expected owner, not a broad owner allowlist", () => {
  it("keeps team as the default for existing callers", () => {
    expect(parseOfficialPortraitQuery(result(), items, 101, "video").state).toBe("completed");
    expect(() => parseOfficialPortraitQuery(result("user"), items, 101, "video")).toThrow();
  });
  it("accepts personal only for a proven personal registration", () => {
    const parsed = parseOfficialPortraitQuery(result("user"), items, 101, "video", "user");
    expect(parsed.state).toBe("completed"); expect(parsed.records[0].owner).toBe("personal");
    expect(() => parseOfficialPortraitQuery(result("team"), items, 101, "video", "user")).toThrow();
  });
  it.each(["public", "foreign", null])("never accepts %j as either registered owner", owner => {
    for (const expected of ["team", "user"] as const) expect(() => parseOfficialPortraitQuery(result(owner as any), items, 101, "video", expected)).toThrow();
  });
  it("retains the full media/portrait/material/scope checks for personal approvals", () => {
    for (const patch of [{ portrait_id: "portrait-other" }, { application_scope: "seedance_overseas" }, { material_type: "image", asset_type: "Image" }]) {
      expect(() => parseOfficialPortraitQuery(result("user", patch), items, 101, "video", "user")).toThrow();
    }
    expect(() => parseOfficialPortraitQuery(result("user"), items, 102, "video", "user")).toThrow();
    expect(parseOfficialPortraitQuery(result("user", { liveness_status: "reviewing" }), items, 101, "video", "user").state).toBe("running");
  });
});
