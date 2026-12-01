import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAppPaths } from "../src/core/paths";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { JobWorker } from "../src/main/job-worker";
import type { PlaywrightXinyingAdapter } from "../src/main/playwright-adapter";
import { AppError } from "../src/core/errors";

describe("JobWorker", () => {
  let tempDir: string;
  let database: XinyingDatabase;
  let service: XinyingService;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-worker-test-"));
    const paths = createAppPaths(tempDir);
    database = new XinyingDatabase(paths.databasePath);
    service = new XinyingService(database, paths);
    const createProject = service.createProject.bind(service);
    service.createProject = (input) => createProject({
      platformWorkspaceId: "workspace-team",
      platformProjectId: "platform-project",
      platformUrl: "https://blueaivideo.com/avpAgent?projectId=platform-project&sessionId=test-session",
      ...input,
    });
  });

  afterEach(() => {
    database.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("recovers an explicit pending web receipt by its durable execution ID without resubmission or waking siblings", async () => {
    const project = service.createProject({ name: "Recover retained receipt", prompt: "exact prompt", mode: "text-to-video" });
    const batch = service.submitGenerationBatch(project.id, 3);
    const owner = batch.jobs[0];
    service.updateJob(owner.id, { status: "needs-human", errorCode: "WEB_SUBMISSION_RECEIPT_UNCONFIRMED",
      platformTaskId: "pending-chat:platform-project:test-session:0", platformExecutionId: "1001" });
    for (const sibling of batch.jobs.slice(1)) service.updateJob(sibling.id, { status: "needs-human", errorCode: "AI_SUBMISSION_PERMISSION_CHANGED" });
    const projectBefore = service.getProject(project.id);
    const inspect = vi.fn(async jobs => new Map([[owner.id, { status: "running", platformTaskId: jobs[0].platformTaskId,
      platformExecutionId: "1001", progressLabel: "Original receipt verified", message: "Read-only original task" }]]));
    const adapter = { inspectGenerationReceipts: inspect, submitGeneration: vi.fn(), inspectGenerationJobs: vi.fn(), inspectRunningJob: vi.fn() } as unknown as PlaywrightXinyingAdapter;
    const worker = new JobWorker(service, adapter);
    await worker.refreshGenerationReceipts([owner.id]);
    expect(inspect).toHaveBeenCalledOnce();
    expect(inspect.mock.calls[0]).toEqual([[expect.objectContaining({ id: owner.id, status: "running", platformTaskId: "chat:platform-project:test-session:0", platformExecutionId: "1001" })], true]);
    expect(service.getJob(owner.id)).toMatchObject({ status: "running", platformTaskId: "chat:platform-project:test-session:0", platformExecutionId: "1001", errorCode: null });
    expect(service.getJob(owner.id).parameters.webResultMonitor).toBe(true);
    expect(batch.jobs.slice(1).map(job => service.getJob(job.id).status)).toEqual(["needs-human", "needs-human"]);
    expect(service.listJobs()).toHaveLength(3); expect(service.getProject(project.id)).toEqual(projectBefore);
    expect(adapter.submitGeneration).not.toHaveBeenCalled(); expect(adapter.inspectGenerationJobs).not.toHaveBeenCalled(); expect(adapter.inspectRunningJob).not.toHaveBeenCalled();
  });

  it.each(["no-id", "official", "cancelled", "different-error", "already-sending"])("never recovers ineligible pending web state: %s", async scenario => {
    const project = service.createProject({ name: "Preserve unknown", prompt: "exact prompt", mode: "text-to-video" });
    const job = service.submitGeneration(project.id);
    if (scenario === "official") service.recordJobExecutionState(job.id, { executionEngine: "official-mcp" });
    service.updateJob(job.id, { status: scenario === "cancelled" ? "cancelled" : scenario === "already-sending" ? "submitting" : "needs-human",
      errorCode: scenario === "different-error" ? "OTHER_ERROR" : "WEB_SUBMISSION_RECEIPT_UNCONFIRMED",
      platformTaskId: "pending-chat:platform-project:test-session:0", platformExecutionId: scenario === "no-id" ? null : "1001" });
    const before = service.getJob(job.id);
    const adapter = { inspectGenerationReceipts: vi.fn(), submitGeneration: vi.fn() } as unknown as PlaywrightXinyingAdapter;
    const worker = new JobWorker(service, adapter);
    await worker.refreshGenerationReceipts([job.id]);
    expect(service.getJob(job.id)).toEqual(before); expect(adapter.inspectGenerationReceipts).not.toHaveBeenCalled(); expect(adapter.submitGeneration).not.toHaveBeenCalled();
  });

  it.each(["no-match", "busy", "changed", "foreign-task", "foreign-session"])("preserves a known pending receipt if read-only recovery is %s", async scenario => {
    const project = service.createProject({ name: "Guard recovery", prompt: "exact prompt", mode: "text-to-video" });
    const job = service.submitGeneration(project.id);
    service.updateJob(job.id, { status: "needs-human", errorCode: "WEB_SUBMISSION_RECEIPT_UNCONFIRMED", platformTaskId: "pending-chat:platform-project:test-session:0", platformExecutionId: "1001" });
    const before = service.getJob(job.id);
    const inspect = vi.fn(async () => {
      if (scenario === "changed") service.updateJob(job.id, { platformExecutionId: "2002" });
      return scenario === "no-match" ? new Map() : new Map([[job.id, { status: "running", platformTaskId: scenario === "foreign-session" ? "chat:platform-project:foreign:0" : "chat:platform-project:test-session:0",
        platformExecutionId: scenario === "foreign-task" ? "2002" : "1001", message: "Original task" }]]);
    });
    const adapter = { inspectGenerationReceipts: inspect, submitGeneration: vi.fn() } as unknown as PlaywrightXinyingAdapter;
    const worker = new JobWorker(service, adapter, undefined, scenario === "busy" ? async () => undefined : undefined);
    await expect(worker.refreshGenerationReceipts([job.id])).rejects.toMatchObject({ code: scenario === "busy" ? "AUTOMATION_BUSY" : "WEB_RESULT_UNVERIFIED" });
    expect(service.getJob(job.id)).toEqual(scenario === "changed" ? expect.objectContaining({ status: "needs-human", platformExecutionId: "2002" }) : before);
    expect(adapter.submitGeneration).not.toHaveBeenCalled();
  });

  it("refreshes a submitted video job only when completion is explicitly requested", async () => {
    const project = service.createProject({ name: "队列闭环", prompt: "固定机位", mode: "text-to-video" });
    const queued = service.submitGeneration(project.id);
    const adapter = {
      submitGeneration: vi.fn().mockResolvedValue({ status: "running", platformTaskId: "chat:platform-project:test-session:0", platformExecutionId: "1001", progress: 0, message: "已提交" }),
      submitPortraitReview: vi.fn(),
      inspectGenerationJobs: vi.fn().mockResolvedValue(new Map([["1001", { status: "completed", platformExecutionId: "1001", progress: 100, message: "已完成" }]])),
      inspectRunningJob: vi.fn().mockResolvedValue({ status: "completed", platformTaskId: "chat:platform-project:test-session:0", outputUrl: "https://media.example/result.mp4", message: "已完成" }),
      inspectPortraitReview: vi.fn(),
    } as unknown as PlaywrightXinyingAdapter;
    const worker = new JobWorker(service, adapter);

    await (worker as unknown as { processQueue(): Promise<void> }).processQueue();
    expect(service.getJob(queued.id).status).toBe("running");
    expect(service.getJob(queued.id).platformTaskId).toBe("chat:platform-project:test-session:0");

    await worker.refreshGenerationJobs([queued.id]);
    expect(service.getJob(queued.id)).toMatchObject({ status: "completed", platformExecutionId: "1001", progress: 100 });
    expect(adapter.inspectGenerationJobs).toHaveBeenCalledOnce();
    expect(adapter.inspectRunningJob).not.toHaveBeenCalled();
  });

  it("does not revisit generation jobs during the portrait background monitor", async () => {
    const project = service.createProject({ name: "生成任务让路", prompt: "固定机位", mode: "text-to-video" });
    const queued = service.submitGeneration(project.id);
    service.updateJob(queued.id, { status: "running", platformExecutionId: "1001" });
    const adapter = {
      inspectGenerationJobs: vi.fn(),
      inspectRunningJob: vi.fn(),
      inspectPortraitReview: vi.fn(),
    } as unknown as PlaywrightXinyingAdapter;
    const worker = new JobWorker(service, adapter);

    await (worker as unknown as { monitorRunning(): Promise<void> }).monitorRunning();

    expect(adapter.inspectGenerationJobs).not.toHaveBeenCalled();
    expect(adapter.inspectRunningJob).not.toHaveBeenCalled();
    expect(service.getJob(queued.id).status).toBe("running");
  });

  it("silently synchronizes only newly opted-in receipts, leaving old jobs and the selected session alone", async () => {
    const project = service.createProject({ name: "新任务后台结果", prompt: "固定机位", mode: "text-to-video" });
    const jobs = service.submitGenerationBatch(project.id, 3).jobs;
    const past = new Date(Date.now() - 60_000).toISOString();
    for (const [index, job] of jobs.entries()) service.updateJob(job.id, { status: "running", platformExecutionId: String(100 + index),
      platformTaskId: `chat:platform-project:accepted-session:${index}`, lastCheckedAt: past });
    for (const job of jobs.slice(0, 2)) service.recordJobExecutionState(job.id, { webResultMonitor: true });
    const inspect = vi.fn(async (selected: typeof jobs) => new Map(selected.map(job => [job.id, { status: "completed", platformTaskId: job.platformTaskId!,
      platformExecutionId: job.platformExecutionId!, outputUrl: `https://media.example/${job.id}.mp4`, message: "原片已返回" }])));
    const adapter = { inspectGenerationReceipts: inspect, inspectGenerationJobs: vi.fn(), inspectRunningJob: vi.fn() } as unknown as PlaywrightXinyingAdapter;
    const worker = new JobWorker(service, adapter);
    await (worker as any).monitorRunning();
    expect(inspect).toHaveBeenCalledOnce(); expect(inspect.mock.calls[0][0].map(j => j.id).sort()).toEqual(jobs.slice(0, 2).map(j => j.id).sort());
    expect(jobs.map(j => service.getJob(j.id).status)).toEqual(["completed", "completed", "running"]);
    expect(service.listResults(project.id)).toHaveLength(2);
    expect(service.getProject(project.id).platformUrl).toContain("sessionId=test-session");
    expect(adapter.inspectGenerationJobs).not.toHaveBeenCalled(); expect(adapter.inspectRunningJob).not.toHaveBeenCalled();
  });

  it("backs off an unverified background result without navigating, resubmitting or flooding events", async () => {
    const project = service.createProject({ name: "未确认后台结果", prompt: "固定机位", mode: "text-to-video" });
    const job = service.submitGeneration(project.id);
    service.updateJob(job.id, { status: "running", platformTaskId: "chat:platform-project:test-session:0", platformExecutionId: "100",
      lastCheckedAt: new Date(Date.now() - 60_000).toISOString() });
    service.recordJobExecutionState(job.id, { webResultMonitor: true });
    const inspect = vi.fn().mockResolvedValue(new Map());
    const worker = new JobWorker(service, { inspectGenerationReceipts: inspect } as unknown as PlaywrightXinyingAdapter);
    await (worker as any).monitorRunning(); await (worker as any).monitorRunning();
    expect(inspect).toHaveBeenCalledOnce(); expect(service.getJob(job.id).status).toBe("running");
    expect(service.listJobEvents(job.id).filter(e => e.code === "WEB_BACKGROUND_STATUS_UNAVAILABLE")).toHaveLength(1);
  });

  it("does not allow a queued/pending task to opt into accepted-result monitoring", () => {
    const project = service.createProject({ name: "同步门禁", prompt: "固定机位", mode: "text-to-video" });
    const job = service.submitGeneration(project.id);
    expect(() => service.recordJobExecutionState(job.id, { webResultMonitor: true })).toThrow(/正式任务回执/);
    expect(() => service.recordJobExecutionState(job.id, { webResultMonitor: false })).toThrow();
    expect(() => service.recordJobExecutionState(job.id, { prompt: "不能修改参数" })).toThrow(/快照/);
  });

  it("uses only the read-only API for an explicit batch result refresh, even when it returns no match", async () => {
    const project = service.createProject({ name: "仅查本批", prompt: "固定机位", mode: "text-to-video" });
    const jobs = service.submitGenerationBatch(project.id, 2).jobs;
    for (const [index, job] of jobs.entries()) service.updateJob(job.id, { status: "running", platformExecutionId: String(100 + index), platformTaskId: `chat:platform-project:test-session:${index}` });
    const inspect = vi.fn().mockResolvedValue(new Map());
    const adapter = { inspectGenerationReceipts: inspect, inspectGenerationJobs: vi.fn(), inspectRunningJob: vi.fn(), submitGeneration: vi.fn() } as unknown as PlaywrightXinyingAdapter;
    const worker = new JobWorker(service, adapter);
    await expect(worker.refreshGenerationReceipts([])).rejects.toMatchObject({ code: "INVALID_RESULT_REFRESH" });
    await expect(worker.refreshGenerationReceipts([jobs[0].id])).rejects.toMatchObject({ code: "WEB_RESULT_UNVERIFIED" });
    expect(inspect).toHaveBeenCalledWith([expect.objectContaining({ id: jobs[0].id })]);
    expect(adapter.inspectGenerationJobs).not.toHaveBeenCalled(); expect(adapter.inspectRunningJob).not.toHaveBeenCalled(); expect(adapter.submitGeneration).not.toHaveBeenCalled();
    expect(jobs.map(j => service.getJob(j.id).status)).toEqual(["running", "running"]);
  });

  it("never resurrects a task cancelled or rebound while an explicit result query is in flight", async () => {
    const project = service.createProject({ name: "同步期间取消", prompt: "固定机位", mode: "text-to-video" });
    const jobs = service.submitGenerationBatch(project.id, 2).jobs;
    for (const [index, job] of jobs.entries()) service.updateJob(job.id, { status: "running", platformExecutionId: String(100 + index), platformTaskId: `chat:platform-project:test-session:${index}` });
    let finish!: (value: Map<string, any>) => void;
    const inspect = vi.fn(() => new Promise<Map<string, any>>(resolve => { finish = resolve; }));
    const worker = new JobWorker(service, { inspectGenerationReceipts: inspect } as unknown as PlaywrightXinyingAdapter);
    const pending = worker.refreshGenerationReceipts(jobs.map(job => job.id));
    await vi.waitFor(() => expect(inspect).toHaveBeenCalledOnce());
    // Model an independently confirmed platform cancellation. The user-facing
    // local cancel API must continue rejecting unconfirmed running tasks.
    service.updateJob(jobs[0].id, { status: "cancelled" });
    service.updateJob(jobs[1].id, { platformTaskId: "chat:platform-project:different-receipt:0" });
    finish(new Map(jobs.map(job => [job.id, { status: "completed", outputUrl: "https://media.example/original.mp4", message: "旧查询结果" }])));
    await pending;
    expect(service.getJob(jobs[0].id).status).toBe("cancelled");
    expect(service.getJob(jobs[1].id)).toMatchObject({ status: "running", platformTaskId: "chat:platform-project:different-receipt:0" });
    expect(service.listResults(project.id)).toHaveLength(0);
  });

  it("locks a newly-created Heart conversation onto the local project after submission", async () => {
    const project = service.createProject({
      name: "自动锁定对话",
      prompt: "固定机位",
      mode: "text-to-video",
      platformUrl: "https://blueaivideo.com/avpAgent?projectId=platform-project",
    });
    const queued = service.submitGeneration(project.id);
    const adapter = {
      submitGeneration: vi.fn().mockResolvedValue({
        status: "running",
        platformTaskId: "chat:platform-project:new-session:0",
        generationUrl: "https://blueaivideo.com/avpAgent?projectId=platform-project&sessionId=new-session",
        message: "已提交",
      }),
      submitPortraitReview: vi.fn(),
    } as unknown as PlaywrightXinyingAdapter;
    const worker = new JobWorker(service, adapter);

    await (worker as unknown as { processQueue(): Promise<void> }).processQueue();

    expect(service.getProject(project.id).platformUrl).toContain("sessionId=new-session");
    expect(service.listJobEvents(queued.id).some((event) => event.code === "CONVERSATION_BOUND")).toBe(true);
  });

  it("moves a visible human checkpoint into the recoverable task state", async () => {
    const project = service.createProject({ name: "人工检查", prompt: "固定机位", mode: "text-to-video" });
    const queued = service.submitGeneration(project.id);
    const adapter = {
      submitGeneration: vi.fn().mockResolvedValue({
        status: "needs-human",
        checkpoint: { reason: "payment", message: "请人工确认付费" },
      }),
      submitPortraitReview: vi.fn(),
    } as unknown as PlaywrightXinyingAdapter;
    const worker = new JobWorker(service, adapter);

    await (worker as unknown as { processQueue(): Promise<void> }).processQueue();
    const paused = service.getJob(queued.id);
    expect(paused.status).toBe("needs-human");
    expect(paused.requiresHumanReason).toBe("请人工确认付费");
    expect(paused.recoveryState).toBe("manual");
    expect(service.listJobEvents(queued.id).at(-1)?.code).toBe("AUTO_RECOVERY_NEEDS_HUMAN");
  });

  it("automatically resets and retries transient portrait form failures", async () => {
    const project = service.createProject({ name: "无人值守人像", prompt: "固定机位", mode: "text-to-video" });
    const portraitPath = path.join(tempDir, "portrait.png");
    fs.writeFileSync(portraitPath, "image");
    const portrait = service.addPortraits([portraitPath], true)[0];
    const queued = service.submitPortraitReview(portrait.id, project.id);
    const adapter = {
      submitGeneration: vi.fn(),
      submitPortraitReview: vi.fn()
        .mockResolvedValueOnce({
          status: "needs-human",
          checkpoint: { reason: "approval", message: "心影未关闭虚拟人像提交表单，请人工检查页面提示" },
        })
        .mockResolvedValueOnce({ status: "running", platformTaskId: "portrait:approved-next", message: "已自动提交" }),
    } as unknown as PlaywrightXinyingAdapter;
    const worker = new JobWorker(service, adapter);

    await (worker as unknown as { processQueue(): Promise<void> }).processQueue();
    expect(service.getJob(queued.id)).toMatchObject({ status: "queued", retryCount: 1, requiresHumanReason: null });
    expect(service.getJob(queued.id)).toMatchObject({ automationStage: "recovering", recoveryState: "scheduled" });
    expect(service.listJobEvents(queued.id).at(-1)?.code).toBe("AUTO_RECOVERY_SCHEDULED");

    service.updateJob(queued.id, { nextRetryAt: new Date(Date.now() - 1).toISOString() });
    await (worker as unknown as { processQueue(): Promise<void> }).processQueue();
    expect(service.getJob(queued.id)).toMatchObject({ status: "running", platformTaskId: "portrait:approved-next" });
    expect(adapter.submitPortraitReview).toHaveBeenCalledTimes(2);
  });

  it("submits consecutive compatible portraits through one Heart form", async () => {
    const project = service.createProject({ name: "批量人像授权", prompt: "固定机位", mode: "text-to-video" });
    const portraitPaths = ["portrait-a.png", "portrait-b.png", "portrait-c.png"].map((name) => path.join(tempDir, name));
    portraitPaths.forEach((portraitPath) => fs.writeFileSync(portraitPath, "image"));
    const portraits = service.addPortraits(portraitPaths, true);
    const jobs = portraits.map((portrait) => service.submitPortraitReview(portrait.id, project.id));
    const adapter = {
      submitGeneration: vi.fn(),
      submitPortraitReview: vi.fn(),
      submitPortraitReviews: vi.fn().mockImplementation(async (entries: Array<{ job: { id: string } }>) => new Map(
        entries.map(({ job }, index) => [job.id, {
          status: "running",
          platformTaskId: `portrait:remote-${index + 1}`,
          message: "已批量提交",
        }]),
      )),
    } as unknown as PlaywrightXinyingAdapter;
    const worker = new JobWorker(service, adapter);

    await (worker as unknown as { processQueue(): Promise<void> }).processQueue();

    expect(adapter.submitPortraitReviews).toHaveBeenCalledOnce();
    expect(adapter.submitPortraitReview).not.toHaveBeenCalled();
    expect(adapter.submitPortraitReviews).toHaveBeenCalledWith(expect.arrayContaining([
      expect.objectContaining({ job: expect.objectContaining({ id: jobs[0].id }), portrait: expect.objectContaining({ id: portraits[0].id }) }),
      expect.objectContaining({ job: expect.objectContaining({ id: jobs[1].id }), portrait: expect.objectContaining({ id: portraits[1].id }) }),
      expect.objectContaining({ job: expect.objectContaining({ id: jobs[2].id }), portrait: expect.objectContaining({ id: portraits[2].id }) }),
    ]));
    expect(jobs.map((job) => service.getJob(job.id).status)).toEqual(["running", "running", "running"]);
    expect(jobs.map((job) => service.getJob(job.id).platformTaskId)).toEqual([
      "portrait:remote-1",
      "portrait:remote-2",
      "portrait:remote-3",
    ]);
  });

  it("recovers from a main-process EOF without creating or submitting a second job", async () => {
    const project = service.createProject({ name: "断线续跑", prompt: "固定机位", mode: "text-to-video" });
    const queued = service.submitGeneration(project.id);
    const adapter = {
      submitGeneration: vi.fn()
        .mockImplementationOnce(async () => {
          service.updateJob(queued.id, { platformTaskId: "pending-chat:platform-project:test-session:0" });
          throw new Error("write EOF");
        })
        .mockResolvedValueOnce({
          status: "running",
          platformTaskId: "chat:platform-project:test-session:0",
          message: "已在心影生成中",
        }),
      submitPortraitReview: vi.fn(),
    } as unknown as PlaywrightXinyingAdapter;
    const worker = new JobWorker(service, adapter);

    await (worker as unknown as { processQueue(): Promise<void> }).processQueue();
    expect(service.getJob(queued.id)).toMatchObject({
      status: "queued",
      retryCount: 1,
      recoveryState: "scheduled",
      platformTaskId: "pending-chat:platform-project:test-session:0",
    });
    expect(service.listJobsByKind("generation")).toHaveLength(1);
    expect(service.listJobEvents(queued.id).at(-1)?.metadata).toMatchObject({ verifiesPendingSubmission: true });

    service.updateJob(queued.id, { nextRetryAt: new Date(Date.now() - 1).toISOString() });
    await (worker as unknown as { processQueue(): Promise<void> }).processQueue();

    expect(service.getJob(queued.id)).toMatchObject({
      status: "running",
      platformTaskId: "chat:platform-project:test-session:0",
      recoveryState: "none",
      automationStage: "submitted",
    });
    expect(service.listJobsByKind("generation")).toHaveLength(1);
    expect(adapter.submitGeneration).toHaveBeenCalledTimes(2);
    expect(adapter.submitGeneration).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: queued.id, platformTaskId: "pending-chat:platform-project:test-session:0" }),
      undefined,
    );
  });

  it("submits the first take normally and chains later takes through Heart reuse editing", async () => {
    const project = service.createProject({ name: "连续三条", prompt: "固定机位，角色转身", mode: "text-to-video" });
    const batch = service.submitGenerationBatch(project.id, 3);
    const adapter = {
      submitGeneration: vi.fn().mockImplementation(async (job: { parameters: Record<string, unknown> }, reuseFrom?: string) => ({
        status: "running",
        platformTaskId: `chat:platform-project:test-session:${Number(job.parameters.takeNumber) - 1}`,
        message: reuseFrom ? "已复用上一条提交" : "已完整提交",
      })),
      submitPortraitReview: vi.fn(),
    } as unknown as PlaywrightXinyingAdapter;
    const worker = new JobWorker(service, adapter);

    await (worker as unknown as { processQueue(): Promise<void> }).processQueue();
    await (worker as unknown as { processQueue(): Promise<void> }).processQueue();
    await (worker as unknown as { processQueue(): Promise<void> }).processQueue();

    expect(adapter.submitGeneration).toHaveBeenNthCalledWith(1, expect.objectContaining({ id: batch.jobs[0].id }), undefined);
    expect(adapter.submitGeneration).toHaveBeenNthCalledWith(2, expect.objectContaining({ id: batch.jobs[1].id }), "chat:platform-project:test-session:0");
    expect(adapter.submitGeneration).toHaveBeenNthCalledWith(3, expect.objectContaining({ id: batch.jobs[2].id }), "chat:platform-project:test-session:1");
    expect(batch.jobs.map((job) => service.getJob(job.id).status)).toEqual(["running", "running", "running"]);
    expect(service.listJobEvents(batch.jobs[1].id).some((event) => event.code === "REUSING_PREVIOUS_TAKE")).toBe(true);
  });

  it("preserves a paid mismatched receipt but never chains the remaining batch or rebinds the workbench", async () => {
    const project = service.createProject({ name: "回执会话偏移", prompt: "固定机位", mode: "text-to-video" });
    const batch = service.submitGenerationBatch(project.id, 3);
    const adapter = { submitGeneration: vi.fn().mockResolvedValue({ status: "running",
      platformTaskId: "chat:platform-project:unexpected-session:0", platformExecutionId: "paid-123", message: "已提交" }),
    } as unknown as PlaywrightXinyingAdapter;
    const worker = new JobWorker(service, adapter);
    await (worker as any).processQueue();
    expect(service.getJob(batch.jobs[0].id)).toMatchObject({ status: "running", platformExecutionId: "paid-123",
      platformTaskId: "chat:platform-project:unexpected-session:0", progressLabel: expect.stringContaining("实际会话与方案不一致") });
    expect(service.getProject(project.id).platformUrl).toContain("sessionId=test-session");
    expect(service.listJobEvents(batch.jobs[0].id).some(e => e.code === "GENERATION_TARGET_MISMATCH")).toBe(true);
    await (worker as any).processQueue(); await (worker as any).processQueue();
    expect(adapter.submitGeneration).toHaveBeenCalledOnce();
    expect(batch.jobs.slice(1).map(j => service.getJob(j.id).status)).toEqual(["needs-human", "needs-human"]);
  });

  it.each([null, "pending-chat:platform-project:test-session:0"])("keeps the target and pending receipt after session access denial, never invoking AI recovery: %s", async platformTaskId => {
    const project = service.createProject({ name: "会话权限拒绝", prompt: "原方案提示词", mode: "text-to-video" });
    const batch = service.submitGenerationBatch(project.id, 3);
    if (platformTaskId) service.updateJob(batch.jobs[0].id, { platformTaskId });
    const adapter = { submitGeneration: vi.fn().mockRejectedValue(new AppError("GENERATION_SESSION_ACCESS_DENIED", "心影官网拒绝访问所选会话；不会改绑或新建")) } as unknown as PlaywrightXinyingAdapter;
    const advisor = { advise: vi.fn() };
    const worker = new JobWorker(service, adapter, undefined, undefined, advisor);
    await (worker as any).processQueue();
    expect(service.getJob(batch.jobs[0].id)).toMatchObject({ status: "needs-human", errorCode: "GENERATION_SESSION_ACCESS_DENIED",
      platformTaskId, retryCount: 0, nextRetryAt: null, requiresHumanReason: "心影官网拒绝访问所选会话；不会改绑或新建",
      progressLabel: "官网拒绝访问所选会话，已停止自动操作" });
    await (worker as any).processQueue();
    expect(adapter.submitGeneration).toHaveBeenCalledOnce(); expect(advisor.advise).not.toHaveBeenCalled();
    await (worker as any).processQueue();
    expect(batch.jobs.slice(1).map(item => service.getJob(item.id).status)).toEqual(["needs-human", "needs-human"]);
    expect(service.getProject(project.id).platformUrl).toBe(project.platformUrl);
    expect(service.getJob(batch.jobs[0].id).promptSnapshot).toBe("原方案提示词");
    expect(service.listJobEvents(batch.jobs[0].id).some(event => event.metadata?.failureCode === "GENERATION_SESSION_ACCESS_DENIED")).toBe(true);
  });

  it("starts a result-library reuse batch from the selected Heart task", async () => {
    const project = service.createProject({ name: "结果复用队列", prompt: "原提示词", mode: "text-to-video" });
    const sourceJob = service.submitGeneration(project.id);
    service.updateJob(sourceJob.id, { status: "running", platformTaskId: "chat:platform-project:test-session:5" });
    const [result] = service.syncPlatformResults(project.id, [{
      id: "remote-result",
      projectId: project.id,
      platformProjectId: project.platformProjectId,
      platformTaskId: "chat:platform-project:test-session:5",
      jobId: null,
      source: "personal",
      mediaKind: "video",
      name: "result.mp4",
      prompt: "原提示词",
      outputUrl: "https://media.example/result.mp4",
      previewUrl: null,
      outputPath: null,
      marked: false,
      available: true,
      createdAt: new Date().toISOString(),
      lastSeenAt: new Date().toISOString(),
    }]);
    const batch = service.submitResultReuse(result.id, {
      prompt: "新提示词",
      modelName: "Seedance 2.5 全能参考",
      mode: "text-to-video",
      aspectRatio: "16:9",
      duration: 5,
      resolution: "720p",
      audioEnabled: true,
      count: 2,
    });
    const adapter = {
      submitGeneration: vi.fn().mockImplementation(async (job: { parameters: Record<string, unknown> }, reuseFrom?: string) => ({
        status: "running",
        platformTaskId: `chat:platform-project:test-session:${Number(job.parameters.takeNumber) + 5}`,
        message: "已复用提交",
      })),
      submitPortraitReview: vi.fn(),
    } as unknown as PlaywrightXinyingAdapter;
    const worker = new JobWorker(service, adapter);

    await (worker as unknown as { processQueue(): Promise<void> }).processQueue();
    await (worker as unknown as { processQueue(): Promise<void> }).processQueue();

    expect(adapter.submitGeneration).toHaveBeenNthCalledWith(1, expect.objectContaining({ id: batch.jobs[0].id }), "chat:platform-project:test-session:5");
    expect(adapter.submitGeneration).toHaveBeenNthCalledWith(2, expect.objectContaining({ id: batch.jobs[1].id }), "chat:platform-project:test-session:6");
  });

  it("stops a later take when the previous take was not confirmed as submitted", async () => {
    const project = service.createProject({ name: "复用前置失败", prompt: "固定机位", mode: "text-to-video" });
    const batch = service.submitGenerationBatch(project.id, 2);
    const adapter = {
      submitGeneration: vi.fn().mockResolvedValue({
        status: "needs-human",
        checkpoint: { reason: "page-changed", message: "第一条未提交" },
      }),
      submitPortraitReview: vi.fn(),
    } as unknown as PlaywrightXinyingAdapter;
    const worker = new JobWorker(service, adapter);

    await (worker as unknown as { processQueue(): Promise<void> }).processQueue();
    await (worker as unknown as { processQueue(): Promise<void> }).processQueue();

    expect(adapter.submitGeneration).toHaveBeenCalledOnce();
    expect(service.getJob(batch.jobs[1].id).status).toBe("needs-human");
    expect(service.getJob(batch.jobs[1].id).requiresHumanReason).toContain("无法安全复用");
    expect(service.listJobEvents(batch.jobs[1].id).at(-1)?.code).toBe("REUSE_SOURCE_UNAVAILABLE");
  });

  it("serializes overlapping portrait-review monitor ticks for the shared heart page", async () => {
    const project = service.createProject({ name: "轮询串行化", prompt: "固定机位", mode: "text-to-video" });
    const portraitPath = path.join(tempDir, "portrait.png");
    fs.writeFileSync(portraitPath, "image");
    const portrait = service.addPortraits([portraitPath], true)[0];
    const job = service.submitPortraitReview(portrait.id, project.id);
    service.updateJob(job.id, { status: "running", platformTaskId: `portrait:${job.id}` });
    let release!: (value: { status: "running"; platformTaskId: string; message: string }) => void;
    const pending = new Promise<{ status: "running"; platformTaskId: string; message: string }>((resolve) => { release = resolve; });
    const adapter = {
      inspectRunningJob: vi.fn(),
      inspectPortraitReview: vi.fn().mockReturnValue(pending),
    } as unknown as PlaywrightXinyingAdapter;
    const worker = new JobWorker(service, adapter);

    const first = (worker as unknown as { monitorRunning(): Promise<void> }).monitorRunning();
    await vi.waitFor(() => expect(adapter.inspectPortraitReview).toHaveBeenCalledOnce());
    const overlapping = (worker as unknown as { monitorRunning(): Promise<void> }).monitorRunning();
    await overlapping;
    expect(adapter.inspectPortraitReview).toHaveBeenCalledOnce();
    release({ status: "running", platformTaskId: `portrait:${job.id}`, message: "仍在审核" });
    await first;
  });

  it("reconciles all due portraits in one silent background operation", async () => {
    const project = service.createProject({ name: "后台审核轮询", prompt: "固定机位", mode: "text-to-video" });
    const portraitPaths = [path.join(tempDir, "portrait-a.png"), path.join(tempDir, "portrait-b.png")];
    portraitPaths.forEach((portraitPath) => fs.writeFileSync(portraitPath, "image"));
    const portraits = service.addPortraits(portraitPaths, true);
    const jobs = portraits.map((portrait) => service.submitPortraitReview(portrait.id, project.id));
    jobs.forEach((job) => service.updateJob(job.id, { status: "running", platformTaskId: `portrait:${job.id}` }));
    const adapter = {
      inspectRunningJob: vi.fn(),
      inspectPortraitReview: vi.fn().mockImplementation(async (job: { id: string }) => ({
        status: "running",
        platformTaskId: `portrait:${job.id}`,
        message: "仍在审核",
      })),
    } as unknown as PlaywrightXinyingAdapter;
    const foreground = vi.fn(async <T>(operation: () => Promise<T>) => operation());
    const background = vi.fn(async <T>(operation: () => Promise<T>) => operation());
    const worker = new JobWorker(service, adapter, foreground, background);

    await (worker as unknown as { monitorRunning(): Promise<void> }).monitorRunning();
    expect(background).toHaveBeenCalledOnce();
    expect(foreground).not.toHaveBeenCalled();
    expect(adapter.inspectPortraitReview).toHaveBeenCalledTimes(2);
    expect(adapter.inspectPortraitReview).toHaveBeenCalledWith(
      expect.objectContaining({ id: jobs[0].id }),
      expect.objectContaining({ id: portraits[0].id }),
      { timeoutMs: 5_000 },
    );
    expect(adapter.inspectPortraitReview).toHaveBeenCalledWith(
      expect.objectContaining({ id: jobs[1].id }),
      expect.objectContaining({ id: portraits[1].id }),
      { timeoutMs: 5_000 },
    );

    await (worker as unknown as { monitorRunning(): Promise<void> }).monitorRunning();
    expect(adapter.inspectPortraitReview).toHaveBeenCalledTimes(2);
  });

  it("uses one batch status refresh for all due portraits when supported", async () => {
    const project = service.createProject({ name: "批量审核查询", prompt: "固定机位", mode: "text-to-video" });
    const portraitPaths = [path.join(tempDir, "portrait-c.png"), path.join(tempDir, "portrait-d.png")];
    portraitPaths.forEach((portraitPath) => fs.writeFileSync(portraitPath, "image"));
    const portraits = service.addPortraits(portraitPaths, true);
    const jobs = portraits.map((portrait) => service.submitPortraitReview(portrait.id, project.id));
    jobs.forEach((job) => service.updateJob(job.id, { status: "running", platformTaskId: `portrait:${job.id}` }));
    const inspectPortraitReviews = vi.fn().mockImplementation(async (entries: Array<{ job: { id: string } }>) => new Map(
      entries.map(({ job }) => [job.id, { status: "running", platformTaskId: `portrait:${job.id}`, message: "仍在审核" }]),
    ));
    const adapter = {
      inspectPortraitReview: vi.fn(),
      inspectPortraitReviews,
    } as unknown as PlaywrightXinyingAdapter;
    const worker = new JobWorker(service, adapter);

    await (worker as unknown as { monitorRunning(): Promise<void> }).monitorRunning();

    expect(inspectPortraitReviews).toHaveBeenCalledOnce();
    expect(inspectPortraitReviews).toHaveBeenCalledWith(expect.arrayContaining([
      expect.objectContaining({ job: expect.objectContaining({ id: jobs[0].id }) }),
      expect.objectContaining({ job: expect.objectContaining({ id: jobs[1].id }) }),
    ]), { timeoutMs: 5_000 });
    expect(adapter.inspectPortraitReview).not.toHaveBeenCalled();
  });

  it("defers portrait polling when foreground platform work is active", async () => {
    const project = service.createProject({ name: "审核让路", prompt: "固定机位", mode: "text-to-video" });
    const portraitPath = path.join(tempDir, "portrait.png");
    fs.writeFileSync(portraitPath, "image");
    const portrait = service.addPortraits([portraitPath], true)[0];
    const job = service.submitPortraitReview(portrait.id, project.id);
    service.updateJob(job.id, { status: "running", platformTaskId: `portrait:${job.id}` });
    const adapter = {
      inspectRunningJob: vi.fn(),
      inspectPortraitReview: vi.fn(),
    } as unknown as PlaywrightXinyingAdapter;
    const background = vi.fn(async () => undefined);
    const worker = new JobWorker(service, adapter, undefined, background);

    await (worker as unknown as { monitorRunning(): Promise<void> }).monitorRunning();
    await (worker as unknown as { monitorRunning(): Promise<void> }).monitorRunning();

    expect(background).toHaveBeenCalledOnce();
    expect(adapter.inspectPortraitReview).not.toHaveBeenCalled();
    expect(service.getJob(job.id).status).toBe("running");
  });
});
