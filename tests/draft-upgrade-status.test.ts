import { describe, expect, it } from "vitest";
import type { Job } from "../src/shared/contracts";
import { activeDraftUpgrade, draftUpgradeMatches, draftUpgradeProgress } from "../src/shared/draft-upgrade";
import { jobPresentationFromSnapshot } from "../src/shared/job-presentation";

const job = (patch: Partial<Job> = {}): Job => ({ projectId: "local", status: "running", progress: null, kind: "generation", references: [],
  parameters: { draftUpgrade: { sourceTaskId: 100, resolution: "4k", remoteProjectId: "remote", actor: "private", engineId: "private" } }, ...patch } as Job);

describe("draft upgrade display-only correlation", () => {
  it("projects only safe source identity, not actor, engine or submission authority", () => {
    const view = jobPresentationFromSnapshot("generation", job().parameters);
    expect(view.draftUpgrade).toEqual({ sourceTaskId: 100, resolution: "4k", remoteProjectId: "remote" });
    expect(JSON.stringify(view)).not.toContain("private");
    expect(draftUpgradeMatches(job({ parameters: {}, presentation: view }), { projectId: "local", taskId: 100 })).toBe(true);
  });
  it("matches an exact local source or the verified remote project across local conversation copies", () => {
    expect(draftUpgradeMatches(job(), { projectId: "local", taskId: 100 })).toBe(true);
    expect(draftUpgradeMatches(job(), { projectId: "another-local-view", remoteProjectId: "remote", taskId: 100 })).toBe(true);
    expect(draftUpgradeMatches(job(), { projectId: "local", remoteProjectId: "wrong", taskId: 100 })).toBe(false);
    expect(draftUpgradeMatches(job(), { projectId: "other", taskId: 100 })).toBe(false);
    expect(draftUpgradeMatches(job(), { projectId: "local", taskId: 101 })).toBe(false);
  });
  it.each([null, {}, { sourceTaskId: "100", resolution: "4k", remoteProjectId: "remote" },
    { sourceTaskId: 100, resolution: "8k", remoteProjectId: "remote" }, { sourceTaskId: 100, resolution: "4k", remoteProjectId: "" }])("does not infer status from malformed/legacy source %j", draftUpgrade => {
    expect(draftUpgradeMatches(job({ parameters: { draftUpgrade } }), { projectId: "local", taskId: 100 })).toBe(false);
  });
  it.each(["queued", "submitting", "running"] as const)("counts %s as active only with an upgrade source", status => {
    expect(activeDraftUpgrade(job({ status }))).toBe(true); expect(activeDraftUpgrade(job({ status, parameters: {} }))).toBe(false);
  });
  it.each(["failed", "completed", "needs-human", "needs-login", "cancelled", "draft"] as const)("does not report %s as actively upgrading", status => {
    expect(activeDraftUpgrade(job({ status }))).toBe(false);
  });
  it.each([null, NaN, Infinity, -1, 101])("never invents a percentage for %s", progress => { expect(draftUpgradeProgress(job({ progress }))).toBeNull(); });
  it.each([0, 35, 99.6, 100])("shows supplied official progress %s without inferring completion", progress => {
    expect(draftUpgradeProgress(job({ progress }))).toBe(Math.round(progress));
    expect(draftUpgradeProgress(job({ status: "failed", progress }))).toBeNull();
    expect(draftUpgradeProgress(job({ status: "queued", progress }))).toBeNull();
  });
});
