import { describe, expect, it } from "vitest";
import type { Job, PortraitAsset } from "../src/shared/contracts";
import { portraitReviewStatus } from "../src/shared/portrait-review-status";

const portrait = (patch: Partial<PortraitAsset> = {}) => ({ id: "local", platformStatus: "queued", reviewNote: "", ...patch } as PortraitAsset);
const job = (patch: Partial<Job> = {}) => ({ id: "latest", portraitId: "local", kind: "portrait-review", status: "needs-human",
  createdAt: "2026-12-06T00:00:00Z", parameters: {}, platformTaskId: "official-portrait-pending:latest",
  errorMessage: "官方注册请求被拒绝", ...patch } as Job);

describe("portrait review card status", () => {
  it("projects the original stale queued card from the public summary without requiring private request parameters", () => {
    expect(portraitReviewStatus(portrait(), [job()])).toMatchObject({ status: "needs-human", label: "提交待核实", locked: true,
      attention: true, jobId: "latest", message: expect.stringContaining("官方注册请求被拒绝") });
  });
  it.each(["queued", "submitting"] as const)("does not confuse local %s membership with official acceptance", status => {
    expect(portraitReviewStatus(portrait(), [job({ status, platformTaskId: null })])).toMatchObject({ status: "queued", locked: true, attention: false });
  });
  it("requires an official audit identity before claiming the platform is reviewing", () => {
    expect(portraitReviewStatus(portrait(), [job({ status: "running" })]).label).toBe("提交待核实");
    expect(portraitReviewStatus(portrait(), [job({ status: "running", platformTaskId: "official-portrait:101,102" })]))
      .toMatchObject({ status: "reviewing", label: "官方审核中", locked: true });
  });
  it("distinguishes a connection checkpoint from a moderation failure", () => {
    expect(portraitReviewStatus(portrait(), [job({ status: "needs-login", platformTaskId: null })]))
      .toMatchObject({ status: "needs-human", label: "连接需恢复", locked: true });
    expect(portraitReviewStatus(portrait(), [job({ status: "failed", platformTaskId: "official-portrait:101", errorCode: "OFFICIAL_PORTRAIT_REVIEW_REJECTED" })]))
      .toMatchObject({ status: "rejected", label: "审核未通过", locked: false });
    expect(portraitReviewStatus(portrait(), [job({ status: "failed", platformTaskId: null, errorCode: "OFFICIAL_RUNTIME_REQUIRED" })]))
      .toMatchObject({ status: "local", label: "提交未完成", locked: false });
  });
  it.each(["failed", "cancelled"] as const)("keeps uncertain writes protected even after local %s", status => {
    expect(portraitReviewStatus(portrait(), [job({ status })]))
      .toMatchObject({ status: "needs-human", label: "提交待核实", locked: true, attention: true });
    expect(portraitReviewStatus(portrait(), [job({ status, platformTaskId: null, parameters: { officialUploadPending: { returnedMaterialId: 101 } } })]))
      .toMatchObject({ status: "needs-human", label: "上传待核实", locked: true });
  });
  it("uses exact local identity and the latest review, never a display-name or generation-job match", () => {
    const jobs = [job({ id: "older", status: "queued", createdAt: "2026-12-05" }), job(),
      job({ id: "wrong-portrait", portraitId: "different", status: "completed", createdAt: "2026-12-07" }),
      job({ id: "generation", kind: "generation", status: "completed", createdAt: "2026-12-08" })];
    expect(portraitReviewStatus(portrait(), jobs).jobId).toBe("latest");
    expect(jobs[0].id).toBe("older"); // Never mutate the shared snapshot array.
  });
  it("never derives approval from a completed local job alone or overwrites an already verified portrait", () => {
    expect(portraitReviewStatus(portrait(), [job({ status: "completed", platformTaskId: "official-portrait:101" })]))
      .toMatchObject({ status: "needs-human", label: "授权待核实", locked: true });
    expect(portraitReviewStatus(portrait({ platformStatus: "approved", reviewNote: "已核实" }), [job()]))
      .toMatchObject({ status: "approved", label: "已授权", message: "已核实", locked: false, attention: false });
  });
  it("distinguishes a video preflight problem from official moderation, while uncertain receipts remain protected", () => {
    expect(portraitReviewStatus(portrait(), [job({ platformTaskId: null, errorCode: "OFFICIAL_PORTRAIT_VIDEO_CONSTRAINT" })]).label).toBe("视频规格不符");
    expect(portraitReviewStatus(portrait(), [job({ platformTaskId: null, errorCode: "OFFICIAL_PORTRAIT_VIDEO_INVALID" })]).label).toBe("视频需检查");
    expect(portraitReviewStatus(portrait({ platformStatus: "local" }), [job({ status: "failed", platformTaskId: null, errorCode: "OFFICIAL_PORTRAIT_VIDEO_CONSTRAINT" })]))
      .toMatchObject({ label: "视频规格不符", locked: false, attention: true });
    expect(portraitReviewStatus(portrait(), [job({ errorCode: "OFFICIAL_PORTRAIT_VIDEO_CONSTRAINT" })])).toMatchObject({ label: "提交待核实", locked: true });
  });
  it("explains a historical resumed registration as an unknown receipt, not a request to log in again", () => {
    const value = portraitReviewStatus(portrait(), [job({ errorCode: "AI_SUBMISSION_PERMISSION_CHANGED", errorMessage: "old expired AI owner" })]);
    expect(value.label).toBe("提交待核实"); expect(value.message).toContain("正式审核回执");
    expect(value.message).toContain("不代表登录失效"); expect(value.message).not.toContain("old expired AI owner");
  });
  it.each(["OFFICIAL_DIRECTORY_INVALID", "OFFICIAL_PORTRAIT_PROJECT_UNVERIFIED"])("distinguishes %s before upload from an official moderation result", errorCode => {
    const value = portraitReviewStatus(portrait(), [job({ platformTaskId: null, errorCode })]);
    expect(value).toMatchObject({ status: "needs-human", label: "送审前检查未完成", locked: true, attention: true });
    if (errorCode === "OFFICIAL_DIRECTORY_INVALID") {
      expect(value.message).toContain("尚未上传或提交官方审核");
      expect(value.message).not.toContain("目录同步未完成");
    }
    expect(portraitReviewStatus(portrait(), [job({ errorCode })]).label).toBe("提交待核实");
    expect(portraitReviewStatus(portrait(), [job({ errorCode, platformTaskId: null,
      parameters: { officialUploadPending: {} } })]).label).toBe("上传待核实");
    expect(portraitReviewStatus(portrait(), [job({ errorCode, platformTaskId: null, status: "cancelled" })]).label).toBe("已取消");
    expect(portraitReviewStatus(portrait({ platformStatus: "approved" }), [job({ errorCode, platformTaskId: null })]).label).toBe("已授权");
  });
});
