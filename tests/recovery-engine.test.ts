import { describe, expect, it } from "vitest";
import { classifyAutomationFailure, classifyThrownAutomationError } from "../src/main/recovery-engine";
import type { Job } from "../src/shared/contracts";

function job(overrides: Partial<Job> = {}): Job {
  return {
    id: "job-1",
    kind: "generation",
    projectId: "project-1",
    portraitId: null,
    status: "submitting",
    platformTaskId: null,
    platformExecutionId: null,
    progress: 0,
    progressLabel: "正在提交",
    lastCheckedAt: null,
    promptSnapshot: "固定机位",
    parameters: {},
    references: [],
    outputPath: null,
    outputUrl: null,
    errorCode: null,
    errorMessage: null,
    requiresHumanReason: null,
    retryCount: 0,
    automationStage: "submitting",
    recoveryState: "none",
    nextRetryAt: null,
    lastRecoveryCode: null,
    createdAt: new Date().toISOString(),
    submittedAt: new Date().toISOString(),
    completedAt: null,
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

describe("automation recovery classification", () => {
  it.each(["OFFICIAL_IMAGE_REFERENCE_INVALID", "OFFICIAL_IMAGE_CONTRACT_INVALID"])("does not retry deterministic image validation failures: %s", code => {
    for (const pendingSubmission of [true, false]) {
      expect(classifyAutomationFailure(job(), { code, message: "图片尺寸或目录限制无法确认 network timeout 429", pendingSubmission }))
        .toMatchObject({ action: "manual", category: "page-state", source: "rules", maxAttempts: 0, delayMs: 0 });
    }
  });
  it.each([true, false])("never retries or asks an AI to reinterpret an explicit web rejection (pending %s)", pendingSubmission => {
    expect(classifyAutomationFailure(job(), { code: "WEB_GENERATION_REJECTED", message: "页面 busy 429，上传未完成", reason: "approval", pendingSubmission }))
      .toMatchObject({ action: "manual", category: "human-approval", maxAttempts: 0, delayMs: 0, source: "rules" });
  });
  it("never retries an explicit session permission denial, including an unknown paid receipt", () => {
    for (const pendingSubmission of [true, false]) expect(classifyAutomationFailure(job(), {
      code: "GENERATION_SESSION_ACCESS_DENIED", message: "心影页面无权限，403；原回执待确认", reason: "page-changed", pendingSubmission,
    })).toMatchObject({ action: "manual", category: "human-approval", maxAttempts: 0, delayMs: 0, source: "rules" });
  });
  it("never retries unconfirmed upload inputs, rejected uploads or inactive material slots", () => {
    for (const code of ["REFERENCE_UPLOAD_INPUT_UNCONFIRMED", "MATERIAL_UPLOAD_NOT_STARTED", "MATERIAL_UPLOAD_TIMEOUT", "MATERIAL_UPLOAD_REJECTED"]) {
      expect(classifyAutomationFailure(job(), { code, message: "心影素材槽上传未完成，官网页面状态待确认" })).toMatchObject({ action: "manual", category: "page-state", maxAttempts: 0 });
    }
  });
  it.each(["PORTRAIT_UPLOAD_IDENTITY_UNCONFIRMED", "PORTRAIT_UPLOAD_TIMEOUT", "PORTRAIT_UPLOAD_REJECTED"])("does not replay or ask a model to override a portrait upload gate: %s", code => {
    for (const message of ["无法唯一核对本批人像文件", "心影上传表单超时 network 429", "已上传但页面状态待确认"]) {
      expect(classifyAutomationFailure(job({ kind: "portrait-review", portraitId: "portrait-1" }), { code, message }))
        .toMatchObject({ action: "manual", category: "page-state", source: "rules", maxAttempts: 0, delayMs: 0 });
    }
  });
  it("does not retry deterministic file transport limits or ambiguous handoffs", () => {
    for (const failure of [
      { code: "INTERNAL_ERROR", message: "Cannot transfer files larger than 50Mb to a browser not co-located with the server" },
      { code: "LOCAL_FILE_HANDOFF_FAILED", message: "本地文件交接中断" },
    ]) expect(classifyAutomationFailure(job(), failure)).toMatchObject({ action: "manual", maxAttempts: 0 });
    expect(classifyAutomationFailure(job(), { code: "LOCAL_FILE_HANDOFF_UNAVAILABLE", message: "本地交接不可用" })).toMatchObject({ action: "manual", category: "page-state", maxAttempts: 0 });
    expect(classifyAutomationFailure(job(), { code: "NEEDS_UNKNOWN", message: "心影未确认关闭自适应时长，已停止", reason: "unknown" })).toMatchObject({ action: "manual", category: "page-state", maxAttempts: 0 });
  });
  it("retries a main-process EOF as a bounded connection recovery", () => {
    const decision = classifyThrownAutomationError(job(), new Error("write EOF"));

    expect(decision).toMatchObject({ action: "retry", category: "connection", maxAttempts: 4 });
    expect(decision.delayMs).toBeGreaterThan(0);
  });

  it("checks a persisted pending submission before safely continuing", () => {
    const decision = classifyAutomationFailure(job({ platformTaskId: "pending-chat:p:s:3" }), {
      code: "INTERNAL_ERROR",
      message: "connection closed",
      pendingSubmission: true,
    });

    expect(decision).toMatchObject({ action: "retry", category: "connection", maxAttempts: 4 });
    expect(decision.message).toContain("查重");
  });

  it("never retries payment or login checkpoints", () => {
    expect(classifyAutomationFailure(job(), {
      code: "NEEDS_PAYMENT",
      message: "请确认付费",
      reason: "payment",
    }).action).toBe("manual");
    expect(classifyAutomationFailure(job(), {
      code: "NEEDS_LOGIN",
      message: "请扫码登录",
      reason: "login",
    })).toMatchObject({ action: "manual", category: "login" });
  });

  it("stops after the retry budget is exhausted", () => {
    const decision = classifyThrownAutomationError(job({ retryCount: 4 }), new Error("write EOF"));

    expect(decision).toMatchObject({ action: "manual", category: "connection", maxAttempts: 4 });
    expect(decision.message).toContain("自动修复已尝试");
  });

  it("fails permanent manifest and platform task errors immediately", () => {
    expect(classifyAutomationFailure(job(), {
      code: "PLATFORM_TASK_FAILED",
      message: "心影任务失败",
    })).toMatchObject({ action: "fail", category: "permanent", maxAttempts: 0 });
  });

  it("does not waste minutes retrying deterministic portrait metadata or identity failures", () => {
    const portraitJob = job({ kind: "portrait-review", portraitId: "portrait-1" });
    expect(classifyAutomationFailure(portraitJob, {
      code: "NEEDS_PAGE-CHANGED",
      message: "心影虚拟人像性别选项不可用：其他",
      reason: "page-changed",
    })).toMatchObject({ action: "manual", maxAttempts: 0 });
    expect(classifyAutomationFailure(job(), {
      code: "NEEDS_APPROVAL",
      message: "APP 无法唯一确认它的实际编号",
      reason: "approval",
    })).toMatchObject({ action: "manual", maxAttempts: 0 });
  });

  it("does not repeatedly upload when Heart material numbering cannot be parsed", () => {
    expect(classifyAutomationFailure(job(), {
      code: "NEEDS_PAGE-CHANGED",
      message: "心影批量接收了 4 项图片，但只返回 0 个可识别编号，已安全停止",
      reason: "page-changed",
    })).toMatchObject({ action: "manual", maxAttempts: 0 });
  });
});
