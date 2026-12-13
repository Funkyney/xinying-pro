import { describe, expect, it } from "vitest";
import type { Job } from "../src/shared/contracts";
import { portraitReviewRecovery, portraitReviewRecoveryMessage } from "../src/shared/portrait-review-recovery";

const job = (parameters: Job["parameters"] = {}, patch: Partial<Job> = {}) => ({ id: "original-review", kind: "portrait-review", parameters,
  platformTaskId: null, platformExecutionId: null, submittedAt: null, ...patch } as Job);
describe("portrait recovery routes are not new-write permission", () => {
  it("separates never-sent preparation, uncertain upload, uncertain registration and query-only", () => {
    expect(portraitReviewRecovery(job())).toBe("not-sent");
    expect(portraitReviewRecovery(job({ officialUploadPending: { returnedMaterialId: 101 } }))).toBe("upload-unconfirmed");
    expect(portraitReviewRecovery(job({ officialPortraitAttempt: { state: "sending" } }))).toBe("registration-unconfirmed");
    expect(portraitReviewRecovery(job({}, { platformTaskId: "official-portrait-pending:original-review" }))).toBe("registration-unconfirmed");
    expect(portraitReviewRecovery(job({ officialPortraitReceipt: {} }))).toBe("query-only"); // Inspector must still reject this malformed receipt.
  });
  it("never treats legacy task identifiers or a web submission as a pristine request", () => {
    expect(portraitReviewRecovery(job({}, { platformTaskId: "portrait:old" }))).toBe("registration-unconfirmed");
    expect(portraitReviewRecovery(job({ executionEngine: "web" }, { submittedAt: "2026-12-01T00:00:00Z" }))).toBe("registration-unconfirmed");
    expect(portraitReviewRecovery(job({}, { kind: "generation" }))).toBe("not-portrait");
  });
  it("gives a concrete original-task explanation without exposing any source data", () => {
    const value = job({ officialPortraitAttempt: { token: "PRIVATE", body: { display_name: "PRIVATE" } } });
    expect(portraitReviewRecoveryMessage(value)).toContain("original-review");
    expect(portraitReviewRecoveryMessage(value)).toContain("不代表登录失效");
    expect(portraitReviewRecoveryMessage(value)).not.toContain("PRIVATE");
  });
});
