import { describe, expect, it, vi } from "vitest";
import type { Job } from "../src/shared/contracts";
import { confirmedWebExecutionId, confirmedWebSubmissionUrl, recoverableWebSubmission, recordWebSubmissionCheckpoint } from "../src/main/web-submission-recovery";
import { PlaywrightXinyingAdapter } from "../src/main/playwright-adapter";
import { classifyAutomationFailure } from "../src/main/recovery-engine";

const platformUrl = "https://blueaivideo.com/agentlab?projectId=project&sessionId=approved&tab=generation";
const task = (patch: Partial<Job> = {}) => ({ id: "test-job", kind: "generation", status: "submitting", retryCount: 0,
  parameters: { platformUrl, autoPortraitAudit: false, mode: "text-to-video" }, references: [],
  platformTaskId: "pending-chat:project:approved:0", platformExecutionId: "101", promptSnapshot: "same prompt", ...patch } as Job);
const record = (executionId = 101, patch: Record<string, unknown> = {}) => ({ event_id: 900, base_task_id: executionId, task_status: "PROCESSING",
  task_create_params: { text: "same prompt", model_name: "Seedance 2.5 全能参考", duration: 6, aspect: "4:3", resolution: "1080p" }, ...patch });
const payload = (records = [record()], extra = {}) => ({ code: 0, data: { project_id: "project", avp_session_id: "approved", grouped_records: records, has_more: false, ...extra } });
function fixture(response: unknown = payload()) {
  const page = { goto: vi.fn(), reload: vi.fn(), locator: vi.fn(), evaluate: vi.fn() };
  const adapter = Object.assign(Object.create(PlaywrightXinyingAdapter.prototype), {
    page: vi.fn(async () => page), authenticatedGet: vi.fn(async () => response), requireAuthenticatedPage: vi.fn(),
    ensureGenerationPage: vi.fn(), userForTask: vi.fn(async () => ({ userIndex: 0 })),
    submitGenerationInSelectedComposer: vi.fn(), inspectRunningJob: vi.fn(),
  });
  return { page, adapter };
}

describe("unambiguous web submission recovery", () => {
  it("keeps an accepted URL scoped to the original project/session without changing the task", () => {
    const job = task(), before = JSON.stringify(job);
    const actual = confirmedWebSubmissionUrl(job, platformUrl.replace("/agentlab", "/avpAgent"));
    expect(actual.pathname).toBe("/agentlab"); expect(actual.searchParams.get("sessionId")).toBe("approved");
    expect(JSON.stringify(job)).toBe(before);
  });
  it.each([
    platformUrl.replace("sessionId=approved", "sessionId=other"), platformUrl.replace("projectId=project", "projectId=other"),
    platformUrl.replace("&sessionId=approved", ""), platformUrl + "&sessionId=approved", platformUrl + "&projectId=other",
    platformUrl.replace("blueaivideo.com", "example.com"), platformUrl.replace("https:", "http:"), "about:blank",
  ])("never adopts a changed or ambiguous final location after a formal ID was saved: %s", url => {
    expect(() => confirmedWebSubmissionUrl(task(), url)).toThrow(expect.objectContaining({ code: "GENERATION_TARGET_MISMATCH" }));
  });
  it("requires a real session for an explicitly fresh task; missing final location is not running", () => {
    const job = task({ parameters: { platformUrl: "https://blueaivideo.com/agentlab?projectId=project" } });
    expect(confirmedWebSubmissionUrl(job, platformUrl).searchParams.get("sessionId")).toBe("approved");
    for (const url of [job.parameters.platformUrl as string, platformUrl.replace("sessionId=approved", "sessionId=uninitialized")]) {
      expect(() => confirmedWebSubmissionUrl(job, url)).toThrow(expect.objectContaining({ code: "WEB_SUBMISSION_RECEIPT_UNCONFIRMED" }));
    }
    expect(() => confirmedWebSubmissionUrl(job, platformUrl.replace("projectId=project", "projectId=other")))
      .toThrow(expect.objectContaining({ code: "GENERATION_TARGET_MISMATCH" }));
  });
  it.each([{ base_task_id: 101 }, { data: { base_task_id: "101" } }, { data: { task_data: { base_task_id: 101 } } },
    { base_task_id: "101", data: { task_data: { base_task_id: 101 } } }])("accepts only declared consistent numeric execution IDs: %j", body => {
    expect(confirmedWebExecutionId(body)).toBe("101");
  });
  it("accepts the observed generation_invoke event envelope, not its event or subtask IDs", () => {
    const response = { code: 0, status: "success", data: { id: 900, avp_event_id: "event-uuid", event_type: "generation",
      data: { project_id: "project", base_task_id: 101, sub_task_id: 202, auto_portrait_audit: {}, task_data: { base_task_id: 101 } } } };
    const original = JSON.stringify(response);
    expect(confirmedWebExecutionId(response)).toBe("101");
    expect(JSON.stringify(response)).toBe(original);
  });
  it.each([
    { code: 0, data: { data: { base_task_id: "101" } } },
    { data: { data: { task_data: { base_task_id: 101 } } } },
    { base_task_id: 101, data: { base_task_id: "101", data: { base_task_id: 101, task_data: { base_task_id: "101" } } } },
  ])("supports only the explicit new event task locations: %j", response => {
    expect(confirmedWebExecutionId(response)).toBe("101");
  });
  it.each([
    { data: { id: 101, data: { sub_task_id: 101 } } },
    { data: { data: { input_params: { base_task_id: 101 } } } },
    { data: { data: { arbitrary: { base_task_id: 101 } } } },
    { data: { data: [{ base_task_id: 101 }] } },
    { data: { data: { base_task_id: 101, task_data: { base_task_id: 102 } } } },
    { base_task_id: 102, data: { data: { base_task_id: 101 } } },
    { data: { base_task_id: 101, data: { base_task_id: null } } },
    { data: { data: { base_task_id: "00101" } } },
    { data: { data: { base_task_id: 0 } } },
    { data: { data: { base_task_id: 101, task_data: { base_task_id: "task-101" } } } },
  ])("refuses absent, malformed or conflicting event task evidence: %j", response => {
    expect(confirmedWebExecutionId(response)).toBeNull();
  });
  it.each([null, [], { data: { event_id: 101 } }, { data: { input_params: { video: [{ base_task_id: 101 }] } } },
    { data: { arbitrary: { base_task_id: 101 } } }, { base_task_id: 102, data: { base_task_id: 101 } },
    { base_task_id: 0 }, { base_task_id: -1 }, { base_task_id: Number.MAX_SAFE_INTEGER + 1 }, { base_task_id: "00101" },
    { base_task_id: "task-101" }, { base_task_id: " 101 " }])("never promotes an event, input reference or malformed/conflicting ID: %j", body => {
    expect(confirmedWebExecutionId(body)).toBeNull();
  });
  it("projects a query-only accepted identity without changing the actual task or original target", () => {
    const job = task(), before = JSON.stringify(job);
    expect(recoverableWebSubmission(job)).toMatchObject({ status: "running", platformTaskId: "chat:project:approved:0", platformExecutionId: "101" });
    expect(JSON.stringify(job)).toBe(before);
  });
  it.each(["pending-chat:other:approved:0", "pending-chat:project:other:0"])("rejects a saved target mismatch before any page work: %s", platformTaskId => {
    expect(() => recoverableWebSubmission(task({ platformTaskId }))).toThrow(/项目或会话与原方案不一致/);
  });
  it.each(["pending-chat:project:uninitialized:0", "pending-chat:project:approved:NaN", "pending-chat:project:approved:01", "pending-chat:project:approved:9007199254740992", "garbled"])("does not invent a query identity: %s", platformTaskId => {
    const job = task({ platformTaskId, parameters: { platformUrl: "https://blueaivideo.com/agentlab?projectId=project" } });
    expect(recoverableWebSubmission(job)).toBeNull();
  });
  it.each([true, false])("never navigates, reloads, inspects same-text bubbles or enters a form without an execution ID (audit %s)", async autoPortraitAudit => {
    const { adapter, page } = fixture();
    const job = task({ platformExecutionId: null, parameters: { platformUrl, autoPortraitAudit } });
    await expect(adapter.submitGeneration(job)).rejects.toMatchObject({ code: "WEB_SUBMISSION_RECEIPT_UNCONFIRMED" });
    expect(adapter.page).not.toHaveBeenCalled(); expect(adapter.ensureGenerationPage).not.toHaveBeenCalled();
    expect(adapter.userForTask).not.toHaveBeenCalled(); expect(adapter.submitGenerationInSelectedComposer).not.toHaveBeenCalled();
    expect(page.goto).not.toHaveBeenCalled(); expect(page.reload).not.toHaveBeenCalled(); expect(page.locator).not.toHaveBeenCalled();
  });
  it.each(["pending-chat:project:approved:0", "chat:project:approved:0"])("recovers an exact known receipt with one scoped GET, never through the editor: %s", async platformTaskId => {
    const { adapter, page } = fixture(), job = task({ platformTaskId }), before = JSON.stringify(job);
    await expect(adapter.submitGeneration(job)).resolves.toMatchObject({ status: "running", platformTaskId: "chat:project:approved:0", platformExecutionId: "101" });
    expect(adapter.authenticatedGet).toHaveBeenCalledExactlyOnceWith(page, "/api/generation_history?project_id=project&avp_session_id=approved");
    expect(adapter.ensureGenerationPage).not.toHaveBeenCalled(); expect(adapter.submitGenerationInSelectedComposer).not.toHaveBeenCalled();
    expect(adapter.userForTask).not.toHaveBeenCalled(); expect(adapter.inspectRunningJob).not.toHaveBeenCalled();
    expect(page.goto).not.toHaveBeenCalled(); expect(page.reload).not.toHaveBeenCalled(); expect(page.locator).not.toHaveBeenCalled(); expect(page.evaluate).not.toHaveBeenCalled();
    expect(JSON.stringify(job)).toBe(before);
  });
  it.each([[], [record(999)], [record(), record()], [record(101, { task_id: 999 })], [record(101, { task_status: "UNKNOWN" })]].map(records => ({ records })))("does not promote an absent, same-text, conflicting or unknown-state record: %j", async ({ records }) => {
    const { adapter } = fixture(payload(records));
    await expect(adapter.submitGeneration(task())).rejects.toMatchObject({ code: "WEB_SUBMISSION_RECEIPT_UNCONFIRMED" });
    expect(adapter.submitGenerationInSelectedComposer).not.toHaveBeenCalled(); expect(adapter.userForTask).not.toHaveBeenCalled();
  });
  it("recognizes an exact completed task as accepted without guessing an unavailable original file", async () => {
    const { adapter } = fixture(payload([record(101, { task_status: "SUCCESS" })]));
    const result = await adapter.submitGeneration(task()); expect(result).toMatchObject({ status: "running", platformExecutionId: "101" }); expect(result.outputUrl).toBeUndefined();
  });
  it("keeps an exact failed task terminal without retrying paid generation", async () => {
    const { adapter } = fixture(payload([record(101, { task_status: "FAIL" })]));
    await expect(adapter.submitGeneration(task())).resolves.toMatchObject({ status: "failed", code: "PLATFORM_TASK_FAILED", platformExecutionId: "101" });
    expect(adapter.submitGenerationInSelectedComposer).not.toHaveBeenCalled();
  });
  it("allows bounded connection recovery only on the read-only path", async () => {
    const { adapter } = fixture(); adapter.authenticatedGet.mockRejectedValueOnce(new Error("network EOF"));
    await expect(adapter.submitGeneration(task())).rejects.toThrow("network EOF");
    await expect(adapter.submitGeneration(task())).resolves.toMatchObject({ status: "running" });
    expect(adapter.authenticatedGet).toHaveBeenCalledTimes(2); expect(adapter.ensureGenerationPage).not.toHaveBeenCalled();
    expect(adapter.submitGenerationInSelectedComposer).not.toHaveBeenCalled();
  });
  it("never sends an unconfirmed receipt to retry or a model advisor", () => {
    expect(classifyAutomationFailure(task(), { code: "WEB_SUBMISSION_RECEIPT_UNCONFIRMED", message: "页面超时，尚未核验", pendingSubmission: true, reason: "page-changed" }))
      .toMatchObject({ action: "manual", category: "human-approval", maxAttempts: 0, delayMs: 0, source: "rules" });
  });
  it("uses the real main checkpoint projection and rejects malformed execution IDs before writes", () => {
    const service = { updateJob: vi.fn(), addJobEvent: vi.fn() };
    recordWebSubmissionCheckpoint(service as any, "job", "pending-chat:project:approved:0");
    expect(service.updateJob).toHaveBeenLastCalledWith("job", expect.not.objectContaining({ platformExecutionId: expect.anything() }));
    recordWebSubmissionCheckpoint(service as any, "job", "pending-chat:project:approved:0", "101");
    expect(service.updateJob).toHaveBeenLastCalledWith("job", expect.objectContaining({ platformTaskId: "pending-chat:project:approved:0", platformExecutionId: "101" }));
    expect(service.updateJob.mock.calls[1][1].status).toBeUndefined();
    expect(service.addJobEvent).toHaveBeenLastCalledWith("job", "info", "WEB_SUBMISSION_RECEIPT_RECORDED", expect.any(String));
    expect(() => recordWebSubmissionCheckpoint(service as any, "job", "pending-chat:project:approved:0", "garbled")).toThrow();
    expect(service.updateJob).toHaveBeenCalledTimes(2);
  });
});
