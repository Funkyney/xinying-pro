import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAppPaths } from "../src/core/paths";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { JobWorker } from "../src/main/job-worker";
import type { AdapterOutcome, PlaywrightXinyingAdapter } from "../src/main/playwright-adapter";
import type { Job } from "../src/shared/contracts";
import { AppError } from "../src/core/errors";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import { AiGenerationPlanService } from "../src/main/ai/generation-plan";
import { AiGenerationSubmissionService } from "../src/main/ai/generation-submission";
import { officialCreateIds } from "../src/main/official-mcp/create-receipt";
import { pngImageFixture } from "./fixtures/png-image";

describe("JobWorker", () => {
  let tempDir: string;
  let database: XinyingDatabase;
  let service: XinyingService;

  // An independent official executor double. Never route through the browser
  // mock: every new-submission test asserts submitGeneration stays untouched.
  function officialExecutor() {
    return {
      submitIfSupported: vi.fn(async (job: Job): Promise<AdapterOutcome> => {
        const taskId = 1000 + Number(job.parameters.takeNumber ?? 1);
        const receipt = { taskId, projectId: "platform-project", contextSessionId: "test-session", conversationScope: "pro-local" };
        service.recordJobExecutionState(job.id, { executionEngine: "official-mcp", officialReceipt: receipt });
        return { status: "running", platformTaskId: `official:${taskId}`, platformExecutionId: String(taskId), message: "官方已接收" };
      }),
      inspect: vi.fn(async (job: Job): Promise<AdapterOutcome> => ({ status: "completed", platformTaskId: job.platformTaskId!,
        platformExecutionId: job.platformExecutionId!, progress: 100, outputUrl: "https://media.example/original.mp4", message: "官方已完成" })),
    };
  }

  function aiBatchDriver(submit: (job: Job) => Promise<AdapterOutcome>, count = 5) {
    const project = service.createProject({ name: "同批暂停归因", prompt: "@图1 固定镜头", mode: "reference-to-video" });
    const store = new AiStore(database, { available: () => false, encrypt: value => value, decrypt: value => value });
    const conversationId = store.create(project.id).conversation.id, workspace = new AiWorkspaceService(store, database);
    workspace.grant(conversationId, { root: tempDir, mode: "read-only", cloudAnalysis: false, platformUpload: true });
    const source = path.join(tempDir, "reference.png"); fs.writeFileSync(source, pngImageFixture("batch-dependency"));
    const plans = new AiGenerationPlanService(store, workspace, service);
    const plan = plans.save(conversationId, { prompt: "@图1 固定镜头", count, materials: [{ kind: "file", path: source }],
      settings: { mode: "reference-to-video", networkEnabled: false } }, 0);
    const controls = { waitOnly: false };
    const options: ConstructorParameters<typeof AiGenerationSubmissionService>[4] = { ensureAppReady: async () => ({ ready: true }), timeoutMs: 2_000, sleep: async () => {
      if (controls.waitOnly) await new Promise(resolve => setTimeout(resolve, 1));
      else await (worker as unknown as { processQueue(): Promise<void> }).processQueue();
    } };
    const runs = new AiGenerationSubmissionService(store, workspace, plans, service, options);
    const official = { submitIfSupported: vi.fn(submit), inspect: vi.fn(), submitPortraitReview: vi.fn() };
    const worker = new JobWorker(service, official, job => runs.assertJobAllowed(job));
    return { store, conversationId, workspace, plans, plan, controls, runs, official, worker, options,
      async close() { worker.stop(); await worker.drain(); await runs.shutdown(); plans.workbench.close(); } };
  }

  function holdGenerationMediaCleanup() {
    let entered!: () => void, release!: () => void, held = false;
    const reached = new Promise<void>(resolve => { entered = resolve; });
    const released = new Promise<void>(resolve => { release = resolve; });
    const remove = fs.promises.rmdir.bind(fs.promises);
    const cleanup = vi.spyOn(fs.promises, "rmdir").mockImplementation(async (directory, options) => {
      const candidate = path.resolve(String(directory)), relative = path.relative(tempDir, candidate);
      if (!held && !relative.startsWith("..") && !path.isAbsolute(relative) && path.basename(candidate).startsWith(".media-prepare-")
        && service.listJobsByKind("generation").length) {
        held = true; entered(); await released;
      }
      return remove(directory, options);
    });
    return { reached, release, restore: () => cleanup.mockRestore() };
  }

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

  it("waits on the reconciliation timer without spinning or changing a queued batch while the official channel is busy", async () => {
    vi.useFakeTimers();
    let busy = true;
    const official = { ...officialExecutor(), isBusy: vi.fn(() => busy) };
    const project = service.createProject({ name: "Channel admission", prompt: "One original shot", mode: "text-to-video" });
    const batch = service.submitGenerationBatch(project.id, 3), before = batch.jobs.map(job => service.getJob(job.id));
    const worker = new JobWorker(service, official);
    try {
      worker.start();
      await vi.advanceTimersByTimeAsync(6_001); // Include the bounded wake scheduled at the 6s tick.
      expect(official.submitIfSupported).not.toHaveBeenCalled();
      expect(batch.jobs.map(job => service.getJob(job.id))).toEqual(before);
      expect(official.isBusy.mock.calls.length).toBeLessThanOrEqual(5);
      expect(vi.getTimerCount()).toBe(2); // Only reconciliation + background monitor; no tight continuation.
      busy = false;
      await vi.advanceTimersByTimeAsync(2_005);
      expect(official.submitIfSupported).toHaveBeenCalledTimes(3);
      expect(official.submitIfSupported.mock.calls.map(([job]) => job.id)).toEqual(batch.jobs.map(job => job.id));
      expect(batch.jobs.map(job => service.getJob(job.id))).toEqual(expect.arrayContaining([
        expect.objectContaining({ status: "running", retryCount: 0 }),
        expect.objectContaining({ status: "running", retryCount: 0 }),
        expect.objectContaining({ status: "running", retryCount: 0 }),
      ]));
    } finally { worker.stop(); await worker.drain(); vi.useRealTimers(); }
  });

  it.each(["stop", "cancel"])("never revives a waiting task after %s when the official channel becomes free", async action => {
    vi.useFakeTimers();
    let busy = true;
    const official = { ...officialExecutor(), isBusy: vi.fn(() => busy) };
    const project = service.createProject({ name: "Waiting task lifecycle", prompt: "One original shot", mode: "text-to-video" });
    const task = service.submitGeneration(project.id), worker = new JobWorker(service, official);
    try {
      worker.start();
      await vi.advanceTimersByTimeAsync(2_000);
      if (action === "stop") { worker.stop(); await worker.drain(); }
      else service.cancelJob(task.id);
      const retained = service.getJob(task.id);
      busy = false;
      await vi.advanceTimersByTimeAsync(10_000);
      expect(official.submitIfSupported).not.toHaveBeenCalled();
      expect(service.getJob(task.id)).toEqual(retained);
      if (action === "stop") expect(vi.getTimerCount()).toBe(0);
    } finally { worker.stop(); await worker.drain(); vi.useRealTimers(); }
  });

  it("preserves an explicit legacy pending receipt without browser recovery, resubmission or waking siblings", async () => {
    const project = service.createProject({ name: "Recover retained receipt", prompt: "exact prompt", mode: "text-to-video" });
    const batch = service.submitGenerationBatch(project.id, 3);
    const owner = batch.jobs[0];
    service.updateJob(owner.id, { status: "needs-human", errorCode: "WEB_SUBMISSION_RECEIPT_UNCONFIRMED",
      platformTaskId: "pending-chat:platform-project:test-session:0", platformExecutionId: "1001" });
    for (const sibling of batch.jobs.slice(1)) service.updateJob(sibling.id, { status: "needs-human", errorCode: "AI_SUBMISSION_PERMISSION_CHANGED" });
    const projectBefore = service.getProject(project.id);
    const before = service.getJob(owner.id);
    const inspect = vi.fn(async jobs => new Map([[owner.id, { status: "running", platformTaskId: jobs[0].platformTaskId,
      platformExecutionId: "1001", progressLabel: "Original receipt verified", message: "Read-only original task" }]]));
    const adapter = { inspectGenerationReceipts: inspect, submitGeneration: vi.fn(), inspectGenerationJobs: vi.fn(), inspectRunningJob: vi.fn() } as unknown as PlaywrightXinyingAdapter;
    const worker = new JobWorker(service);
    await expect(worker.refreshGenerationReceipts([owner.id])).rejects.toMatchObject({ code: "OFFICIAL_LEGACY_RECEIPT_UNVERIFIED" });
    expect(inspect).not.toHaveBeenCalled();
    expect(service.getJob(owner.id)).toEqual(before);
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
    const worker = new JobWorker(service);
    if (["no-id", "different-error"].includes(scenario)) {
      await expect(worker.refreshGenerationReceipts([job.id])).rejects.toMatchObject({ code: "OFFICIAL_LEGACY_RECEIPT_UNVERIFIED" });
    } else await worker.refreshGenerationReceipts([job.id]);
    expect(service.getJob(job.id)).toEqual(before); expect(adapter.inspectGenerationReceipts).not.toHaveBeenCalled(); expect(adapter.submitGeneration).not.toHaveBeenCalled();
  });

  it.each(["no-match", "busy", "changed", "foreign-task", "foreign-session"])("does not invoke a legacy browser recovery even when its result would be %s", async scenario => {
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
    const worker = new JobWorker(service);
    await expect(worker.refreshGenerationReceipts([job.id])).rejects.toMatchObject({ code: "OFFICIAL_LEGACY_RECEIPT_UNVERIFIED" });
    expect(service.getJob(job.id)).toEqual(before);
    expect(inspect).not.toHaveBeenCalled();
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
    const official = officialExecutor();
    const worker = new JobWorker(service, official);

    await (worker as unknown as { processQueue(): Promise<void> }).processQueue();
    expect(service.getJob(queued.id).status).toBe("running");
    expect(service.getJob(queued.id).platformTaskId).toBe("official:1001");
    expect(official.inspect).not.toHaveBeenCalled();

    await worker.refreshGenerationJobs([queued.id]);
    expect(service.getJob(queued.id)).toMatchObject({ status: "completed", platformExecutionId: "1001", progress: 100 });
    expect(official.inspect).toHaveBeenCalledOnce();
    expect(adapter.submitGeneration).not.toHaveBeenCalled();
    expect(adapter.inspectGenerationJobs).not.toHaveBeenCalled();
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
    const worker = new JobWorker(service);

    await (worker as unknown as { monitorRunning(): Promise<void> }).monitorRunning();

    expect(adapter.inspectGenerationJobs).not.toHaveBeenCalled();
    expect(adapter.inspectRunningJob).not.toHaveBeenCalled();
    expect(service.getJob(queued.id).status).toBe("running");
  });

  it("does not use legacy monitoring opt-ins to query the browser or alter the selected session", async () => {
    const project = service.createProject({ name: "新任务后台结果", prompt: "固定机位", mode: "text-to-video" });
    const jobs = service.submitGenerationBatch(project.id, 3).jobs;
    const past = new Date(Date.now() - 60_000).toISOString();
    for (const [index, job] of jobs.entries()) service.updateJob(job.id, { status: "running", platformExecutionId: String(100 + index),
      platformTaskId: `chat:platform-project:accepted-session:${index}`, lastCheckedAt: past });
    for (const job of jobs.slice(0, 2)) service.recordJobExecutionState(job.id, { webResultMonitor: true });
    const inspect = vi.fn(async (selected: typeof jobs) => new Map(selected.map(job => [job.id, { status: "completed", platformTaskId: job.platformTaskId!,
      platformExecutionId: job.platformExecutionId!, outputUrl: `https://media.example/${job.id}.mp4`, message: "原片已返回" }])));
    const adapter = { inspectGenerationReceipts: inspect, inspectGenerationJobs: vi.fn(), inspectRunningJob: vi.fn() } as unknown as PlaywrightXinyingAdapter;
    const worker = new JobWorker(service);
    await (worker as any).monitorRunning();
    expect(inspect).not.toHaveBeenCalled();
    expect(jobs.map(j => service.getJob(j.id).status)).toEqual(["running", "running", "running"]);
    expect(service.listResults(project.id)).toHaveLength(0);
    expect(service.getProject(project.id).platformUrl).toContain("sessionId=test-session");
    expect(adapter.inspectGenerationJobs).not.toHaveBeenCalled(); expect(adapter.inspectRunningJob).not.toHaveBeenCalled();
  });

  it("leaves unverified legacy background results untouched without navigating or flooding events", async () => {
    const project = service.createProject({ name: "未确认后台结果", prompt: "固定机位", mode: "text-to-video" });
    const job = service.submitGeneration(project.id);
    service.updateJob(job.id, { status: "running", platformTaskId: "chat:platform-project:test-session:0", platformExecutionId: "100",
      lastCheckedAt: new Date(Date.now() - 60_000).toISOString() });
    service.recordJobExecutionState(job.id, { webResultMonitor: true });
    const inspect = vi.fn().mockResolvedValue(new Map());
    const worker = new JobWorker(service);
    await (worker as any).monitorRunning(); await (worker as any).monitorRunning();
    expect(inspect).not.toHaveBeenCalled(); expect(service.getJob(job.id).status).toBe("running");
    expect(service.listJobEvents(job.id).filter(e => e.code === "WEB_BACKGROUND_STATUS_UNAVAILABLE")).toHaveLength(0);
  });

  it("does not allow a queued/pending task to opt into accepted-result monitoring", () => {
    const project = service.createProject({ name: "同步门禁", prompt: "固定机位", mode: "text-to-video" });
    const job = service.submitGeneration(project.id);
    expect(() => service.recordJobExecutionState(job.id, { webResultMonitor: true })).toThrow(/正式任务回执/);
    expect(() => service.recordJobExecutionState(job.id, { webResultMonitor: false })).toThrow();
    expect(() => service.recordJobExecutionState(job.id, { prompt: "不能修改参数" })).toThrow(/快照/);
  });

  it("rejects an unverified legacy batch refresh without invoking a browser read-only API", async () => {
    const project = service.createProject({ name: "仅查本批", prompt: "固定机位", mode: "text-to-video" });
    const jobs = service.submitGenerationBatch(project.id, 2).jobs;
    for (const [index, job] of jobs.entries()) service.updateJob(job.id, { status: "running", platformExecutionId: String(100 + index), platformTaskId: `chat:platform-project:test-session:${index}` });
    const inspect = vi.fn().mockResolvedValue(new Map());
    const adapter = { inspectGenerationReceipts: inspect, inspectGenerationJobs: vi.fn(), inspectRunningJob: vi.fn(), submitGeneration: vi.fn() } as unknown as PlaywrightXinyingAdapter;
    const worker = new JobWorker(service);
    await expect(worker.refreshGenerationReceipts([])).rejects.toMatchObject({ code: "INVALID_RESULT_REFRESH" });
    await expect(worker.refreshGenerationReceipts([jobs[0].id])).rejects.toMatchObject({ code: "OFFICIAL_LEGACY_RECEIPT_UNVERIFIED" });
    expect(inspect).not.toHaveBeenCalled();
    expect(adapter.inspectGenerationJobs).not.toHaveBeenCalled(); expect(adapter.inspectRunningJob).not.toHaveBeenCalled(); expect(adapter.submitGeneration).not.toHaveBeenCalled();
    expect(jobs.map(j => service.getJob(j.id).status)).toEqual(["running", "running"]);
  });

  it("never resurrects a task cancelled or rebound while an explicit result query is in flight", async () => {
    const project = service.createProject({ name: "同步期间取消", prompt: "固定机位", mode: "text-to-video" });
    const jobs = service.submitGenerationBatch(project.id, 2).jobs;
    for (const [index, job] of jobs.entries()) {
      service.recordJobExecutionState(job.id, { executionEngine: "official-mcp" });
      service.updateJob(job.id, { status: "running", platformExecutionId: String(100 + index), platformTaskId: `official:${100 + index}` });
    }
    let finish!: (value: AdapterOutcome) => void;
    const inspect = vi.fn(() => new Promise<AdapterOutcome>(resolve => { finish = resolve; }));
    const adapter = { inspectGenerationReceipts: vi.fn() } as unknown as PlaywrightXinyingAdapter;
    const worker = new JobWorker(service, { ...officialExecutor(), inspect });
    const pending = worker.refreshGenerationReceipts(jobs.map(job => job.id));
    await vi.waitFor(() => expect(inspect).toHaveBeenCalledOnce());
    // Model an independently confirmed platform cancellation. The user-facing
    // local cancel API must continue rejecting unconfirmed running tasks.
    service.updateJob(jobs[0].id, { status: "cancelled" });
    // The first query was cancelled. The next read is separately rebound while
    // its own exact receipt is in flight, and must also remain unchanged.
    finish({ status: "completed", outputUrl: "https://media.example/original.mp4", message: "旧查询结果" });
    await vi.waitFor(() => expect(inspect).toHaveBeenCalledTimes(2));
    service.updateJob(jobs[1].id, { platformTaskId: "official:999" });
    finish({ status: "completed", outputUrl: "https://media.example/original.mp4", message: "旧查询结果" });
    await pending;
    expect(service.getJob(jobs[0].id).status).toBe("cancelled");
    expect(service.getJob(jobs[1].id)).toMatchObject({ status: "running", platformTaskId: "official:999" });
    expect(service.listResults(project.id)).toHaveLength(0);
    expect(adapter.inspectGenerationReceipts).not.toHaveBeenCalled();
  });

  it("keeps the approved official context without inventing or rebinding a website conversation", async () => {
    const project = service.createProject({
      name: "自动锁定对话",
      prompt: "固定机位",
      mode: "text-to-video",
      platformUrl: "https://blueaivideo.com/avpAgent?projectId=platform-project&sessionId=test-session",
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
    const official = officialExecutor();
    const worker = new JobWorker(service, official);

    await (worker as unknown as { processQueue(): Promise<void> }).processQueue();

    expect(service.getProject(project.id).platformUrl).toBe(project.platformUrl);
    expect(service.getJob(queued.id)).toMatchObject({ status: "running", platformTaskId: "official:1001" });
    expect(service.listJobEvents(queued.id).some((event) => event.code === "CONVERSATION_BOUND")).toBe(false);
    expect(adapter.submitGeneration).not.toHaveBeenCalled();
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
    const official = officialExecutor();
    official.submitIfSupported.mockImplementationOnce(async job => {
      service.recordJobExecutionState(job.id, { executionEngine: "official-mcp" });
      return { status: "needs-human", checkpoint: { reason: "payment", message: "请人工确认付费" } };
    });
    const worker = new JobWorker(service, official);

    await (worker as unknown as { processQueue(): Promise<void> }).processQueue();
    const paused = service.getJob(queued.id);
    expect(paused.status).toBe("needs-human");
    expect(paused.requiresHumanReason).toBe("请人工确认付费");
    expect(paused.recoveryState).toBe("manual");
    expect(service.listJobEvents(queued.id).at(-1)?.code).toBe("AUTO_RECOVERY_NEEDS_HUMAN");
    expect(adapter.submitGeneration).not.toHaveBeenCalled();
  });

  it("never invokes browser portrait recovery when the official route is unavailable", async () => {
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
    const worker = new JobWorker(service);

    await (worker as unknown as { processQueue(): Promise<void> }).processQueue();
    expect(service.getJob(queued.id)).toMatchObject({ status: "needs-human", retryCount: 0, errorCode: "OFFICIAL_PORTRAIT_ROUTE_UNAVAILABLE" });
    expect(service.getJob(queued.id)).toMatchObject({ automationStage: "attention", recoveryState: "manual" });
    expect(service.listJobEvents(queued.id).at(-1)?.code).toBe("AUTO_RECOVERY_NEEDS_HUMAN");

    service.updateJob(queued.id, { nextRetryAt: new Date(Date.now() - 1).toISOString() });
    await (worker as unknown as { processQueue(): Promise<void> }).processQueue();
    expect(service.getJob(queued.id).status).toBe("needs-human");
    expect(adapter.submitPortraitReview).not.toHaveBeenCalled();
  });

  it("submits consecutive portrait snapshots independently through MCP without one failure corrupting siblings", async () => {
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
    const official = { ...officialExecutor(), submitPortraitReview: vi.fn(async (job: Job): Promise<AdapterOutcome> => {
      if (job.id === jobs[1].id) throw new AppError("OFFICIAL_PORTRAIT_SUBMISSION_UNKNOWN", "原注册回执丢失，未自动重投");
      return { status: "running", platformTaskId: `official-portrait:${job.id}`, message: "官方已接收" };
    }) };
    const worker = new JobWorker(service, official);

    await (worker as unknown as { processQueue(): Promise<void> }).processQueue();

    expect(adapter.submitPortraitReviews).not.toHaveBeenCalled();
    expect(adapter.submitPortraitReview).not.toHaveBeenCalled();
    expect(official.submitPortraitReview).toHaveBeenCalledTimes(3);
    expect(jobs.map((job) => service.getJob(job.id).status)).toEqual(["running", "needs-human", "running"]);
    expect(jobs.map((job) => service.getJob(job.id).platformTaskId)).toEqual([
      `official-portrait:${jobs[0].id}`,
      null,
      `official-portrait:${jobs[2].id}`,
    ]);
  });

  it("preserves an unknown official submission after EOF without retrying CREATE or invoking browser recovery", async () => {
    const project = service.createProject({ name: "断线续跑", prompt: "固定机位", mode: "text-to-video" });
    const queued = service.submitGeneration(project.id);
    const adapter = { submitGeneration: vi.fn(), submitPortraitReview: vi.fn() } as unknown as PlaywrightXinyingAdapter;
    const official = officialExecutor(), advisor = { advise: vi.fn() };
    const attempt = { state: "sending", requestDigest: "frozen-digest", body: { prompt: "固定机位" } };
    official.submitIfSupported.mockImplementationOnce(async () => {
      service.recordJobExecutionState(queued.id, { executionEngine: "official-mcp", officialAttempt: attempt },
        { platformTaskId: `official-pending:${queued.id}` });
      throw new Error("write EOF");
    });
    const worker = new JobWorker(service, official);

    await (worker as unknown as { processQueue(): Promise<void> }).processQueue();
    expect(service.getJob(queued.id)).toMatchObject({
      status: "needs-human",
      retryCount: 0,
      recoveryState: "manual",
      nextRetryAt: null,
      platformTaskId: `official-pending:${queued.id}`,
    });
    expect(service.listJobsByKind("generation")).toHaveLength(1);
    await (worker as unknown as { processQueue(): Promise<void> }).processQueue();
    expect(service.getJob(queued.id).parameters.officialAttempt).toEqual(attempt);
    expect(service.listJobsByKind("generation")).toHaveLength(1);
    expect(official.submitIfSupported).toHaveBeenCalledOnce();
    expect(official.inspect).not.toHaveBeenCalled();
    expect(advisor.advise).not.toHaveBeenCalled();
    expect(adapter.submitGeneration).not.toHaveBeenCalled();
  });

  it.each(["generation", "portrait-review", "portrait-batch"] as const)("does not resurrect cancelled %s work after a late upload/submission rejection", async kind => {
    const project = service.createProject({ name: "取消期间的晚到错误", prompt: "原提示词", mode: "text-to-video" });
    let jobs: Job[];
    if (kind === "generation") jobs = [service.submitGeneration(project.id)];
    else {
      const files = (kind === "portrait-batch" ? ["a", "b", "c"] : ["a"]).map(name => {
        const file = path.join(tempDir, `${name}.png`);
        fs.writeFileSync(file, name);
        return file;
      });
      jobs = service.addPortraits(files, true).map(portrait => service.submitPortraitReview(portrait.id, project.id));
    }
    let rejectUpload!: (error: Error) => void;
    const submit = vi.fn(async (job: Job): Promise<AdapterOutcome> => {
      if (job.id === jobs[0].id) return new Promise((_resolve, reject) => { rejectUpload = reject; });
      return { status: "running", platformTaskId: `official-portrait:${job.id}`, message: "已受理" };
    });
    const adapter = { submitGeneration: vi.fn(), submitPortraitReviews: vi.fn(), submitPortraitReview: vi.fn() } as unknown as PlaywrightXinyingAdapter;
    const official = { ...officialExecutor(), submitIfSupported: submit, submitPortraitReview: submit };
    const worker = new JobWorker(service, official);
    const pending = (worker as any).processQueue();
    await vi.waitFor(() => expect(submit).toHaveBeenCalledOnce());
    for (const job of jobs) service.updateJob(job.id, { status: "cancelled", progressLabel: "已取消" });
    const before = jobs.map(job => service.getJob(job.id));
    rejectUpload(new AppError("OFFICIAL_UPLOAD_UNKNOWN", "上传连接中断"));
    await pending;
    expect(jobs.map(job => service.getJob(job.id))).toEqual(before);
    expect(submit).toHaveBeenCalledOnce();
    expect(jobs.flatMap(job => service.listJobEvents(job.id)).some(event => event.code === "AUTO_RECOVERY_NEEDS_HUMAN")).toBe(false);
    expect(adapter.submitGeneration).not.toHaveBeenCalled();
    expect(adapter.submitPortraitReview).not.toHaveBeenCalled();
    expect(adapter.submitPortraitReviews).not.toHaveBeenCalled();
  });

  it("submits each frozen take through the official executor without browser reuse editing", async () => {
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
    const official = officialExecutor();
    const worker = new JobWorker(service, official);

    await (worker as unknown as { processQueue(): Promise<void> }).processQueue();
    service.updateProject(project.id, { prompt: "编辑中的新提示词，不得混入已批准批次" });
    await (worker as unknown as { processQueue(): Promise<void> }).processQueue();
    await (worker as unknown as { processQueue(): Promise<void> }).processQueue();

    for (const [index, job] of batch.jobs.entries()) expect(official.submitIfSupported).toHaveBeenNthCalledWith(index + 1,
      expect.objectContaining({ id: job.id, promptSnapshot: "固定机位，角色转身" }));
    expect(batch.jobs.map((job) => service.getJob(job.id).status)).toEqual(["running", "running", "running"]);
    expect(batch.jobs.map(job => service.getJob(job.id).platformTaskId)).toEqual(["official:1001", "official:1002", "official:1003"]);
    expect(adapter.submitGeneration).not.toHaveBeenCalled();
  });

  it("preserves a paid mismatched receipt but never chains the remaining batch or rebinds the workbench", async () => {
    const project = service.createProject({ name: "回执会话偏移", prompt: "固定机位", mode: "text-to-video" });
    const batch = service.submitGenerationBatch(project.id, 3);
    service.updateJob(batch.jobs[0].id, { status: "running", platformTaskId: "chat:platform-project:unexpected-session:0", platformExecutionId: "paid-123" });
    const before = service.getJob(batch.jobs[0].id);
    const adapter = { submitGeneration: vi.fn() } as unknown as PlaywrightXinyingAdapter;
    const official = officialExecutor();
    const worker = new JobWorker(service, official);
    expect(service.getProject(project.id).platformUrl).toContain("sessionId=test-session");
    await (worker as any).processQueue(); await (worker as any).processQueue();
    expect(service.getJob(batch.jobs[0].id)).toEqual(before);
    expect(official.submitIfSupported).not.toHaveBeenCalled();
    expect(adapter.submitGeneration).not.toHaveBeenCalled();
    expect(batch.jobs.slice(1).map(j => service.getJob(j.id).status)).toEqual(["needs-human", "needs-human"]);
  });

  it.each([false, true])("keeps the target and pending receipt after official access denial, never invoking AI recovery: pending=%s", async pending => {
    const project = service.createProject({ name: "会话权限拒绝", prompt: "原方案提示词", mode: "text-to-video" });
    const batch = service.submitGenerationBatch(project.id, 3);
    const platformTaskId = pending ? `official-pending:${batch.jobs[0].id}` : null;
    if (platformTaskId) service.updateJob(batch.jobs[0].id, { platformTaskId });
    const adapter = { submitGeneration: vi.fn() } as unknown as PlaywrightXinyingAdapter;
    const official = officialExecutor();
    official.submitIfSupported.mockRejectedValue(new AppError("OFFICIAL_MCP_REJECTED", "官方拒绝访问所选会话；不会改绑或新建"));
    const advisor = { advise: vi.fn() };
    const worker = new JobWorker(service, official);
    await (worker as any).processQueue();
    expect(service.getJob(batch.jobs[0].id)).toMatchObject({ status: "needs-human", errorCode: "OFFICIAL_MCP_REJECTED",
      platformTaskId, retryCount: 0, nextRetryAt: null, requiresHumanReason: "官方拒绝访问所选会话；不会改绑或新建" });
    await (worker as any).processQueue();
    expect(official.submitIfSupported).toHaveBeenCalledOnce(); expect(adapter.submitGeneration).not.toHaveBeenCalled(); expect(advisor.advise).not.toHaveBeenCalled();
    await (worker as any).processQueue();
    expect(batch.jobs.slice(1).map(item => service.getJob(item.id).status)).toEqual(["needs-human", "needs-human"]);
    expect(service.getProject(project.id).platformUrl).toBe(project.platformUrl);
    expect(service.getJob(batch.jobs[0].id).promptSnapshot).toBe("原方案提示词");
    expect(service.listJobEvents(batch.jobs[0].id).some(event => event.metadata?.failureCode === "OFFICIAL_MCP_REJECTED")).toBe(true);
  });

  it("does not replay an unconverted legacy result reuse through the browser", async () => {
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
    const reuse = {
      prompt: "新提示词",
      modelName: "Seedance 2.5 全能参考",
      mode: "text-to-video" as const,
      aspectRatio: "16:9",
      duration: 5,
      resolution: "720p",
      audioEnabled: true,
      count: 2,
    };
    const sourceBefore = service.getJob(sourceJob.id);
    const adapter = {
      submitGeneration: vi.fn().mockImplementation(async (job: { parameters: Record<string, unknown> }, reuseFrom?: string) => ({
        status: "running",
        platformTaskId: `chat:platform-project:test-session:${Number(job.parameters.takeNumber) + 5}`,
        message: "已复用提交",
      })),
      submitPortraitReview: vi.fn(),
    } as unknown as PlaywrightXinyingAdapter;
    const official = officialExecutor();
    official.submitIfSupported.mockRejectedValue(new AppError("OFFICIAL_ROUTE_UNAVAILABLE", "旧网页重新编辑快照尚未转换为可验证的官方素材请求，未重提生成"));
    const worker = new JobWorker(service, official);

    expect(() => service.submitResultReuse(result.id, reuse)).toThrow("本地官方生成快照");
    await (worker as unknown as { processQueue(): Promise<void> }).processQueue();
    expect(official.submitIfSupported).not.toHaveBeenCalled();
    expect(adapter.submitGeneration).not.toHaveBeenCalled();
    expect(service.getJob(sourceJob.id)).toEqual(sourceBefore);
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
    const official = officialExecutor();
    official.submitIfSupported.mockResolvedValueOnce({ status: "needs-human", checkpoint: { reason: "approval", message: "第一条未提交" } });
    const worker = new JobWorker(service, official);

    await (worker as unknown as { processQueue(): Promise<void> }).processQueue();
    await (worker as unknown as { processQueue(): Promise<void> }).processQueue();

    expect(official.submitIfSupported).toHaveBeenCalledOnce();
    expect(adapter.submitGeneration).not.toHaveBeenCalled();
    expect(service.getJob(batch.jobs[1].id).status).toBe("needs-human");
    expect(service.getJob(batch.jobs[1].id).requiresHumanReason).toContain("无法安全复用");
    expect(service.listJobEvents(batch.jobs[1].id).at(-1)?.code).toBe("REUSE_SOURCE_UNAVAILABLE");
  });

  it("pauses all four untouched AI siblings after one UNKNOWN receipt without misreporting permission loss or uploading again", async () => {
    const network = vi.spyOn(globalThis, "fetch").mockImplementation(async () => { throw Error("Synthetic batch must not contact a real service"); });
    const uploads = vi.fn(async () => 41), dispatches = vi.fn(async () => ({ code: 0, data: {} }));
    const h = aiBatchDriver(async job => {
      await uploads();
      service.recordJobExecutionState(job.id, { executionEngine: "official-mcp", officialAttempt: { state: "sending", body: { prompt: job.promptSnapshot } } },
        { platformTaskId: `official-pending:${job.id}` });
      officialCreateIds(await dispatches()); // The real strict parser produces the screenshot's first error.
      throw Error("A missing task receipt must not be accepted");
    });
    try {
      const grantBefore = structuredClone(h.store.getConversation(h.conversationId).workspace);
      const submission = h.runs.start(h.conversationId, h.plan.revision, true);
      await h.runs.drain(); // The real AI executor ends because the first take is blocked; no restart or revocation.
      expect(h.runs.latest(h.conversationId)).toMatchObject({ id: submission.id, status: "attention", successBoundary: null });
      expect(h.store.getConversation(h.conversationId).workspace).toEqual(grantBefore);
      const jobs = service.listJobsByKind("generation").sort((a, b) => Number(a.parameters.takeNumber) - Number(b.parameters.takeNumber));
      expect(jobs).toHaveLength(5);
      const first = service.getJob(jobs[0].id);
      expect(first).toMatchObject({ status: "needs-human", errorCode: "OFFICIAL_SUBMISSION_UNKNOWN", parameters: { officialAttempt: { state: "sending" } } });
      h.worker.start(); // Exercise the real event-driven sibling wake chain after the AI owner has ended.
      await vi.waitFor(() => expect(jobs.slice(1).map(job => service.getJob(job.id).status)).toEqual(Array(4).fill("needs-human")));
      for (const sibling of jobs.slice(1).map(job => service.getJob(job.id))) {
        expect(sibling).toMatchObject({ status: "needs-human", errorCode: "REUSE_SOURCE_UNAVAILABLE", submittedAt: null, platformTaskId: null,
          platformExecutionId: null, progressLabel: "同批前序结果待核对 · 本条未提交", retryCount: 0 });
        expect(sibling.errorMessage).toContain("本条尚未上传或提交");
        expect(sibling.errorMessage).not.toMatch(/权限|授权执行|重启/);
        expect(sibling.parameters.officialAttempt).toBeUndefined(); expect(sibling.parameters.officialUploadPending).toBeUndefined();
        expect(service.listJobEvents(sibling.id).at(-1)?.code).toBe("REUSE_SOURCE_UNAVAILABLE");
      }
      expect(service.getJob(first.id)).toEqual(first);
      expect(h.runs.start(h.conversationId, h.plan.revision, true).id).toBe(submission.id);
      await (h.worker as unknown as { processQueue(): Promise<void> }).processQueue();
      expect(uploads).toHaveBeenCalledOnce(); expect(dispatches).toHaveBeenCalledOnce(); expect(h.official.submitIfSupported).toHaveBeenCalledOnce();
      expect(h.official.submitPortraitReview).not.toHaveBeenCalled(); expect(h.official.inspect).not.toHaveBeenCalled();
      expect(network).not.toHaveBeenCalled();
    } finally { try { await h.close(); } finally { network.mockRestore(); } }
  });

  it.each(["revoked", "restarted"] as const)("retains the real AI permission error for an independent %s first take", async change => {
    const dispatch = vi.fn(async (): Promise<AdapterOutcome> => { throw Error("No upload or submit is permitted"); });
    const h = aiBatchDriver(dispatch, 1); h.controls.waitOnly = true;
    const cleanup = holdGenerationMediaCleanup();
    let restarted: AiGenerationSubmissionService | undefined;
    try {
      const submission = h.runs.start(h.conversationId, h.plan.revision, true);
      await cleanup.reached;
      await vi.waitFor(() => expect(service.listJobsByKind("generation")).toHaveLength(1));
      const queued = service.listJobsByKind("generation")[0];
      expect(h.store.submissionsForJob(queued.id).map(owner => owner.submission.id)).toEqual([submission.id]);
      let worker = h.worker;
      if (change === "revoked") h.workspace.grant(h.conversationId, { ...h.store.getConversation(h.conversationId).workspace!, platformUpload: false });
      else {
        cleanup.release();
        await h.runs.shutdown();
        restarted = new AiGenerationSubmissionService(h.store, h.workspace, h.plans, service, h.options);
        worker = new JobWorker(service, h.official, job => restarted!.assertJobAllowed(job));
      }
      await (worker as unknown as { processQueue(): Promise<void> }).processQueue();
      const job = service.listJobsByKind("generation")[0];
      expect(job).toMatchObject({ status: "needs-human", errorCode: "AI_SUBMISSION_PERMISSION_CHANGED", submittedAt: null, platformTaskId: null });
      expect(job.errorMessage).toContain(change === "revoked" ? "心影上传权限" : "APP 已重启");
      expect(dispatch).not.toHaveBeenCalled(); expect(h.official.submitIfSupported).not.toHaveBeenCalled();
    } finally { cleanup.release(); cleanup.restore(); await restarted?.shutdown(); await h.close(); }
  });

  it("commits AI ownership before the cleanup-window worker wake and submits a permitted first take only once", async () => {
    const accepted = officialExecutor(), h = aiBatchDriver(accepted.submitIfSupported, 1); h.controls.waitOnly = true;
    const cleanup = holdGenerationMediaCleanup(), links = vi.spyOn(h.store, "linkSubmissionJobs");
    const observedOwners: number[] = [];
    const unsubscribe = service.onJobsChanged(ids => {
      for (const id of ids) {
        const job = service.getJob(id);
        if (job.kind === "generation") observedOwners.push(h.store.submissionsForJob(id).length);
      }
    });
    try {
      const submission = h.runs.start(h.conversationId, h.plan.revision, true);
      await cleanup.reached;
      const queued = service.listJobsByKind("generation")[0];
      expect(queued).toMatchObject({ status: "queued", submittedAt: null });
      expect(h.store.submissionsForJob(queued.id).map(owner => owner.submission.id)).toEqual([submission.id]);
      h.worker.start();
      await vi.waitFor(() => expect(service.getJob(queued.id).status).toBe("running"));
      await h.worker.drain();
      expect(h.official.submitIfSupported).toHaveBeenCalledOnce(); expect(accepted.submitIfSupported).toHaveBeenCalledOnce();
      expect(observedOwners.length).toBeGreaterThan(0); expect(observedOwners.every(count => count === 1)).toBe(true);
      cleanup.release();
      await h.runs.drain();
      expect(h.runs.latest(h.conversationId)).toMatchObject({ id: submission.id, status: "submitted", successBoundary: "heart-generating" });
      expect(links.mock.calls.filter(([, ids]) => ids.includes(queued.id))).toHaveLength(1);
      expect(h.official.submitIfSupported).toHaveBeenCalledOnce();
      expect(h.official.submitPortraitReview).not.toHaveBeenCalled(); expect(h.official.inspect).not.toHaveBeenCalled();
    } finally { unsubscribe(); cleanup.release(); cleanup.restore(); links.mockRestore(); await h.close(); }
  });

  it("still checks a later take's current permission when its predecessor has a valid receipt", async () => {
    const project = service.createProject({ name: "真实后续撤权", prompt: "固定镜头", mode: "text-to-video" });
    const batch = service.submitGenerationBatch(project.id, 2), official = officialExecutor();
    await (new JobWorker(service, official) as unknown as { processQueue(): Promise<void> }).processQueue();
    const guard = vi.fn(() => { throw new AppError("AI_SUBMISSION_PERMISSION_CHANGED", "fixture upload permission revoked"); });
    const worker = new JobWorker(service, official, guard);
    await (worker as unknown as { processQueue(): Promise<void> }).processQueue();
    expect(guard).toHaveBeenCalledOnce(); expect(official.submitIfSupported).toHaveBeenCalledOnce();
    expect(service.getJob(batch.jobs[1].id)).toMatchObject({ status: "needs-human", errorCode: "AI_SUBMISSION_PERMISSION_CHANGED" });
  });

  it.each(["attempt", "receipt", "upload", "false-upload", "submitted", "task", "execution", "output", "retry", "web-session"])("does not label a sibling's own %s evidence as an unsent dependency pause", async evidence => {
    const project = service.createProject({ name: "保留本条提交证据", prompt: "固定镜头", mode: "text-to-video" });
    const batch = service.submitGenerationBatch(project.id, 2), [first, sibling] = batch.jobs;
    service.updateJob(first.id, { status: "needs-human", errorCode: "OFFICIAL_SUBMISSION_UNKNOWN" });
    const patch = evidence === "attempt" ? { officialAttempt: {} } : evidence === "receipt" ? { officialReceipt: {} }
      : evidence === "upload" ? { officialUploadPending: {} } : evidence === "false-upload" ? { officialUploadPending: false } : {};
    service.recordJobExecutionState(sibling.id, patch, { ...(evidence === "submitted" ? { submittedAt: new Date().toISOString() } : {}),
      ...(evidence === "task" ? { platformTaskId: `official-pending:${sibling.id}` } : {}), ...(evidence === "execution" ? { platformExecutionId: "1002" } : {}),
      ...(evidence === "output" ? { outputPath: "retained-output.mp4" } : {}), ...(evidence === "retry" ? { retryCount: 1 } : {}) });
    if (evidence === "web-session") database.db.prepare("UPDATE jobs SET parameters_json=? WHERE id=?").run(
      JSON.stringify({ ...service.getJob(sibling.id).parameters, webCompatibilitySession: { version: 1, state: "ready", ownerJobId: first.id,
        batchId: batch.batchId, projectId: "remote-project", contextSessionId: "remote-session", sessionId: "owned-web-session" } }), sibling.id);
    const before = service.getJob(sibling.id), official = officialExecutor();
    const guard = vi.fn(() => { throw new AppError("AI_SUBMISSION_PERMISSION_CHANGED", "fixture owner ended"); });
    await (new JobWorker(service, official, guard) as unknown as { processQueue(): Promise<void> }).processQueue();
    expect(guard).toHaveBeenCalledOnce(); expect(official.submitIfSupported).not.toHaveBeenCalled();
    expect(service.getJob(sibling.id)).toMatchObject({ errorCode: "AI_SUBMISSION_PERMISSION_CHANGED", submittedAt: before.submittedAt,
      platformTaskId: before.platformTaskId, platformExecutionId: before.platformExecutionId, parameters: before.parameters, outputPath: before.outputPath,
      retryCount: before.retryCount });
  });

  it.each(["missing", "null", "unsupported", "unclassified-error", "auth-required"])("never falls back or retries a new generation when the official executor is %s", async scenario => {
    const project = service.createProject({ name: "纯 MCP 边界", prompt: "保留原提示词", mode: "text-to-video" });
    const queued = service.submitGeneration(project.id), official = officialExecutor();
    if (scenario === "null") official.submitIfSupported.mockResolvedValueOnce(null as unknown as AdapterOutcome);
    if (scenario === "unsupported") official.submitIfSupported.mockRejectedValueOnce(new AppError("OFFICIAL_ROUTE_UNAVAILABLE", "官方未开放所选功能；未提交"));
    if (scenario === "unclassified-error") official.submitIfSupported.mockRejectedValueOnce(new Error("write EOF"));
    if (scenario === "auth-required") official.submitIfSupported.mockRejectedValueOnce(new AppError("OFFICIAL_AUTH_REQUIRED", "请恢复原官方连接"));
    const adapter = { submitGeneration: vi.fn(), submitPortraitReview: vi.fn() } as unknown as PlaywrightXinyingAdapter;
    const foreground = vi.fn(async <T>(operation: () => Promise<T>) => operation()), advisor = { advise: vi.fn() };
    const worker = new JobWorker(service, scenario === "missing" ? null : official);
    await (worker as any).processQueue(); await (worker as any).processQueue();
    expect(service.getJob(queued.id)).toMatchObject({ status: scenario === "auth-required" ? "needs-login" : "needs-human", retryCount: 0, nextRetryAt: null, promptSnapshot: "保留原提示词" });
    expect(service.getJob(queued.id).progressLabel).not.toBe("需要人工完成安全检查");
    expect(service.listJobsByKind("generation")).toHaveLength(1);
    expect(official.submitIfSupported).toHaveBeenCalledTimes(scenario === "missing" ? 0 : 1);
    expect(adapter.submitGeneration).not.toHaveBeenCalled(); expect(adapter.submitPortraitReview).not.toHaveBeenCalled();
    expect(foreground).not.toHaveBeenCalled(); expect(advisor.advise).not.toHaveBeenCalled();
  });

  it("serializes overlapping official portrait-review monitor ticks without opening a webpage", async () => {
    const project = service.createProject({ name: "轮询串行化", prompt: "固定机位", mode: "text-to-video" });
    const portraitPath = path.join(tempDir, "portrait.png");
    fs.writeFileSync(portraitPath, "image");
    const portrait = service.addPortraits([portraitPath], true)[0];
    const job = service.submitPortraitReview(portrait.id, project.id);
    service.updateJob(job.id, { status: "running", platformTaskId: `portrait:${job.id}` });
    service.recordJobExecutionState(job.id, { executionEngine: "official-mcp", officialPortraitReceipt: { syntheticWorkerFixture: true } });
    let release!: (value: { status: "running"; platformTaskId: string; message: string }) => void;
    const pending = new Promise<{ status: "running"; platformTaskId: string; message: string }>((resolve) => { release = resolve; });
    const adapter = {
      inspectRunningJob: vi.fn(),
      inspectPortraitReview: vi.fn().mockReturnValue(pending),
    } as unknown as PlaywrightXinyingAdapter;
    const official = { ...officialExecutor(), inspectPortraitReviews: vi.fn(async () => new Map([[job.id, await pending]])) };
    const worker = new JobWorker(service, official);

    const first = (worker as unknown as { monitorRunning(): Promise<void> }).monitorRunning();
    await vi.waitFor(() => expect(official.inspectPortraitReviews).toHaveBeenCalledOnce());
    const overlapping = (worker as unknown as { monitorRunning(): Promise<void> }).monitorRunning();
    await overlapping;
    expect(official.inspectPortraitReviews).toHaveBeenCalledOnce(); expect(adapter.inspectPortraitReview).not.toHaveBeenCalled();
    release({ status: "running", platformTaskId: `portrait:${job.id}`, message: "仍在审核" });
    await first;
  });

  it("reads due portraits through MCP and respects the bounded monitor schedule", async () => {
    const project = service.createProject({ name: "后台审核轮询", prompt: "固定机位", mode: "text-to-video" });
    const portraitPaths = [path.join(tempDir, "portrait-a.png"), path.join(tempDir, "portrait-b.png")];
    portraitPaths.forEach((portraitPath) => fs.writeFileSync(portraitPath, "image"));
    const portraits = service.addPortraits(portraitPaths, true);
    const jobs = portraits.map((portrait) => service.submitPortraitReview(portrait.id, project.id));
    jobs.forEach((job) => service.updateJob(job.id, { status: "running", platformTaskId: `portrait:${job.id}` }));
    jobs.forEach(job => service.recordJobExecutionState(job.id, { executionEngine: "official-mcp", officialPortraitReceipt: { syntheticWorkerFixture: true } }));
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
    const official = { ...officialExecutor(), inspectPortraitReviews: vi.fn(async (due: Job[]) => new Map(due.map(job => [job.id, { status: "running" as const, message: "原编号审核中" }]))) };
    const worker = new JobWorker(service, official);

    await (worker as unknown as { monitorRunning(): Promise<void> }).monitorRunning();
    expect(background).not.toHaveBeenCalled();
    expect(foreground).not.toHaveBeenCalled();
    expect(adapter.inspectPortraitReview).not.toHaveBeenCalled(); expect(official.inspectPortraitReviews).toHaveBeenCalledTimes(2);
    expect(official.inspectPortraitReviews).toHaveBeenCalledWith([expect.objectContaining({ id: jobs[0].id })]);
    expect(official.inspectPortraitReviews).toHaveBeenCalledWith([expect.objectContaining({ id: jobs[1].id })]);

    await (worker as unknown as { monitorRunning(): Promise<void> }).monitorRunning();
    expect(official.inspectPortraitReviews).toHaveBeenCalledTimes(2);
  });

  it("preserves legacy portrait jobs without reading web forms or guessing an official review ID", async () => {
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
    const worker = new JobWorker(service);

    await (worker as unknown as { monitorRunning(): Promise<void> }).monitorRunning();

    expect(inspectPortraitReviews).not.toHaveBeenCalled();
    expect(adapter.inspectPortraitReview).not.toHaveBeenCalled();
    expect(jobs.map(job => service.getJob(job.id).status)).toEqual(["needs-human", "needs-human"]);
    expect(jobs.map(job => service.getJob(job.id).errorCode)).toEqual(["OFFICIAL_LEGACY_PORTRAIT_UNAVAILABLE", "OFFICIAL_LEGACY_PORTRAIT_UNAVAILABLE"]);
  });

  it("backs off an unavailable official portrait read without calling browser foreground/background runners", async () => {
    const project = service.createProject({ name: "审核让路", prompt: "固定机位", mode: "text-to-video" });
    const portraitPath = path.join(tempDir, "portrait.png");
    fs.writeFileSync(portraitPath, "image");
    const portrait = service.addPortraits([portraitPath], true)[0];
    const job = service.submitPortraitReview(portrait.id, project.id);
    service.updateJob(job.id, { status: "running", platformTaskId: `portrait:${job.id}` });
    service.recordJobExecutionState(job.id, { executionEngine: "official-mcp", officialPortraitReceipt: { syntheticWorkerFixture: true } });
    const adapter = {
      inspectRunningJob: vi.fn(),
      inspectPortraitReview: vi.fn(),
    } as unknown as PlaywrightXinyingAdapter;
    const background = vi.fn(async () => undefined);
    const official = { ...officialExecutor(), inspectPortraitReviews: vi.fn(async (): Promise<Map<string, AdapterOutcome>> => { throw new AppError("OFFICIAL_BUSY", "官方通道忙"); }) };
    const worker = new JobWorker(service, official);

    await (worker as unknown as { monitorRunning(): Promise<void> }).monitorRunning();
    await (worker as unknown as { monitorRunning(): Promise<void> }).monitorRunning();

    expect(background).not.toHaveBeenCalled(); expect(official.inspectPortraitReviews).toHaveBeenCalledOnce();
    expect(adapter.inspectPortraitReview).not.toHaveBeenCalled();
    expect(service.getJob(job.id).status).toBe("running");
  });
});
