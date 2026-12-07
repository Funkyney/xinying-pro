import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { createAppPaths } from "../src/core/paths";
import { XinyingService } from "../src/core/service";
import { waitForDirectorGenerationReceipts } from "../src/cli/director-run";
import { JobWorker } from "../src/main/job-worker";
import type { Job } from "../src/shared/contracts";
import type { PlaywrightXinyingAdapter } from "../src/main/playwright-adapter";

describe("committed job notifications and prompt dispatch", () => {
  let database: XinyingDatabase, service: XinyingService;
  const workers: JobWorker[] = [];
  const browserSubmits: ReturnType<typeof vi.fn>[] = [];
  beforeEach(() => {
    vi.useFakeTimers();
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-job-events-test-"));
    const paths = createAppPaths(directory);
    database = new XinyingDatabase(paths.databasePath);
    service = new XinyingService(database, paths);
  });
  afterEach(async () => {
    for (const worker of workers.splice(0)) { worker.stop(); await worker.drain(); }
    for (const submit of browserSubmits.splice(0)) expect(submit).not.toHaveBeenCalled();
    if (database.db.open) database.close();
    vi.useRealTimers(); vi.restoreAllMocks();
    // Keep isolated fixtures for diagnosis; never touch installed app data.
  });
  const flush = () => vi.advanceTimersByTimeAsync(10);
  function project() {
    return service.createProject({ name: "事件驱动隔离测试", prompt: "固定机位", mode: "text-to-video",
      platformWorkspaceId: "workspace-test", platformProjectId: "project-test",
      platformUrl: "https://blueaivideo.com/avpAgent?projectId=project-test&sessionId=session-test" });
  }
  function officialFor(submit: (job: Job) => Promise<any>) {
    return { submitIfSupported: vi.fn(async (job: Job) => {
      const outcome = await submit(job);
      const matched = /^official:([1-9]\d*)$/.exec(outcome.platformTaskId ?? "");
      if (outcome.status === "running" && matched) service.recordJobExecutionState(job.id, { executionEngine: "official-mcp",
        officialReceipt: { taskId: Number(matched[1]), projectId: "project-test", contextSessionId: "session-test", conversationScope: "pro-local" } });
      return outcome;
    }), inspect: vi.fn() };
  }
  function workerFor(submit = vi.fn<(job: Job) => Promise<any>>(async job => ({ status: "running" as const,
    platformTaskId: `official:${1000 + Number(job.parameters.takeNumber ?? 1)}`, message: "合成官方回执" }))) {
    const browser = vi.fn(); browserSubmits.push(browser);
    const adapter = { submitGeneration: browser } as unknown as PlaywrightXinyingAdapter;
    const worker = new JobWorker(service, officialFor(submit)); workers.push(worker);
    return { worker, submit, adapter };
  }

  it("coalesces changes after the outer commit and exposes only committed state", async () => {
    const p = project(), seen: string[][] = [], states: string[] = [];
    service.onJobsChanged(ids => { seen.push([...ids]); states.push(service.getJob(ids[0]).status); });
    let id = "";
    database.transaction(() => {
      const job = service.submitGeneration(p.id); id = job.id;
      database.transaction(() => service.updateJob(id, { status: "submitting" }));
      service.updateJob(id, { status: "running", platformTaskId: "chat:p:s:1" });
      expect(seen).toEqual([]);
    });
    expect(seen).toEqual([]); await flush();
    expect(seen).toEqual([[id]]); expect(states).toEqual(["running"]);
  });

  it("does not emit rolled-back insertions or updates", async () => {
    const p = project(), job = service.submitGeneration(p.id); await flush();
    const listener = vi.fn(); service.onJobsChanged(listener);
    expect(() => database.transaction(() => {
      service.updateJob(job.id, { status: "running", platformTaskId: "chat:p:s:1" });
      service.submitGeneration(p.id); throw new Error("rollback");
    })).toThrow("rollback");
    await flush(); expect(listener).not.toHaveBeenCalled();
    expect(service.getJob(job.id).status).toBe("queued"); expect(service.listJobs()).toHaveLength(1);
  });

  it("discards a rolled-back nested savepoint without losing the outer notification", async () => {
    const p = project(), ids: string[] = [];
    service.onJobsChanged(changed => ids.push(...changed));
    let kept = "";
    database.transaction(() => {
      kept = service.submitGeneration(p.id).id;
      expect(() => database.transaction(() => { service.submitGeneration(p.id); throw new Error("inner"); })).toThrow("inner");
    });
    await flush(); expect(ids).toEqual([kept]); expect(service.listJobs()).toHaveLength(1);
  });

  it("does not expose managed savepoints inside unmanaged raw transactions", async () => {
    const p = project(), listener = vi.fn(); service.onJobsChanged(listener);
    database.db.transaction(() => service.submitGeneration(p.id))();
    await flush(); expect(listener).not.toHaveBeenCalled(); expect(service.listJobs()).toHaveLength(1);
    expect(() => database.db.transaction(() => { service.submitGeneration(p.id); throw new Error("raw rollback"); })()).toThrow();
    await flush(); expect(listener).not.toHaveBeenCalled(); expect(service.listJobs()).toHaveLength(1);
  });

  it("does not turn an observer failure into a reported commit failure", async () => {
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const job = service.submitGeneration(project().id);
    expect(() => database.transaction(() => {
      service.updateJob(job.id, { status: "running", platformTaskId: "chat:p:s:1" });
      database.afterCommit(() => { throw new Error("postcommit"); });
    })).not.toThrow();
    expect(service.getJob(job.id).status).toBe("running"); await flush();
  });

  it("notifies execution checkpoint, explicit resume and terminal removal changes", async () => {
    const job = service.submitGeneration(project().id); await flush();
    const listener = vi.fn(); service.onJobsChanged(listener);
    service.recordJobExecutionState(job.id, { executionEngine: "official-mcp" }, { status: "needs-human" });
    await flush(); expect(listener).toHaveBeenCalledWith([job.id]); listener.mockClear();
    service.resumeJob(job.id); await flush(); expect(listener).toHaveBeenCalledWith([job.id]); listener.mockClear();
    service.cancelJob(job.id); await flush(); listener.mockClear();
    service.removeJob(job.id); await flush(); expect(listener).toHaveBeenCalledWith([job.id]);
  });

  it("isolates bad listeners and honors unsubscribe before delivery", async () => {
    const output = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    service.onJobsChanged(() => { throw new Error("listener must not escape"); });
    const removed = vi.fn(), unsubscribe = service.onJobsChanged(removed), kept = vi.fn(); service.onJobsChanged(kept);
    const job = service.submitGeneration(project().id); unsubscribe();
    await flush(); expect(removed).not.toHaveBeenCalled(); expect(kept).toHaveBeenCalledWith([job.id]);
    expect(output).toHaveBeenCalled();
  });

  it("does not deliver pending notifications after SQLite closes", async () => {
    const listener = vi.fn(); service.onJobsChanged(listener);
    service.submitGeneration(project().id); database.close();
    await flush(); expect(listener).not.toHaveBeenCalled();
  });

  it("does not wake observers for audit-only log entries", async () => {
    const job = service.submitGeneration(project().id); await flush();
    const listener = vi.fn(); service.onJobsChanged(listener);
    service.addJobEvent(job.id, "info", "FIXTURE", "synthetic log"); await flush();
    expect(listener).not.toHaveBeenCalled();
  });

  it("starts a newly queued batch and subsequent takes before the 2-second fallback", async () => {
    const p = project(), { worker, submit } = workerFor(); worker.start();
    const startedAt = Date.now(), batch = service.submitGenerationBatch(p.id, 3);
    await flush();
    expect(submit).toHaveBeenCalledTimes(3);
    expect(batch.jobs.map(job => service.getJob(job.id).status)).toEqual(["running", "running", "running"]);
    expect(Date.now() - startedAt).toBeLessThan(2_000);
    expect(submit.mock.calls[1]).toEqual([expect.objectContaining({ id: batch.jobs[1].id, promptSnapshot: "固定机位" })]);
    expect(batch.jobs.map(job => service.getJob(job.id).platformTaskId)).toEqual(["official:1001", "official:1002", "official:1003"]);
  });

  it("keeps a single submission lock during notification storms", async () => {
    let finish!: (value: any) => void;
    const submit = vi.fn((_job: Job) => new Promise<any>(resolve => { finish = resolve; }));
    const { worker } = workerFor(submit), p = project(); worker.start();
    const first = service.submitGeneration(p.id); await flush();
    const second = service.submitGeneration(p.id);
    for (let index = 0; index < 20; index++) service.updateJob(first.id, { progress: index });
    await flush(); expect(submit).toHaveBeenCalledOnce();
    submit.mockResolvedValue({ status: "running", platformTaskId: "official:1002", message: "synthetic" });
    finish({ status: "running", platformTaskId: "official:1001", message: "synthetic" });
    await flush(); expect(submit).toHaveBeenCalledTimes(2); expect(service.getJob(second.id).status).toBe("running");
  });

  it("does not dispatch rolled-back jobs and does not dispatch after stop", async () => {
    const p = project(), { worker, submit } = workerFor(); worker.start();
    expect(() => database.transaction(() => { service.submitGeneration(p.id); throw new Error("rollback"); })).toThrow();
    await flush(); expect(submit).not.toHaveBeenCalled();
    const job = service.submitGeneration(p.id); worker.stop(); await flush();
    expect(submit).not.toHaveBeenCalled(); expect(service.getJob(job.id).status).toBe("queued");
    worker.start(); worker.start(); await flush(); expect(submit).toHaveBeenCalledOnce();
  });

  it("stop plus drain waits for the active submission without starting the next take", async () => {
    let finish!: (value: any) => void;
    const submit = vi.fn((_job: Job) => new Promise<any>(resolve => { finish = resolve; }));
    const { worker } = workerFor(submit), p = project(); worker.start();
    const batch = service.submitGenerationBatch(p.id, 2); await flush(); worker.stop();
    let drained = false; const drain = worker.drain().then(() => { drained = true; });
    await flush(); expect(drained).toBe(false);
    finish({ status: "running", platformTaskId: "official:1001", message: "synthetic" });
    await drain; await flush(); expect(submit).toHaveBeenCalledOnce();
    expect(service.getJob(batch.jobs[1].id).status).toBe("queued");
  });

  it("wakes a queued submission after an explicit result query releases the shared lock", async () => {
    const p = project(), old = service.submitGeneration(p.id);
    service.recordJobExecutionState(old.id, { executionEngine: "official-mcp" });
    service.updateJob(old.id, { status: "running", platformTaskId: "official:1000", platformExecutionId: "1000" });
    await flush(); let release!: (value: any) => void;
    const submit = vi.fn(async () => ({ status: "running", platformTaskId: "official:1001", message: "synthetic" }));
    const browser = vi.fn(); browserSubmits.push(browser);
    const worker = new JobWorker(service, { ...officialFor(submit), inspect: () => new Promise(resolve => { release = resolve; }) });
    workers.push(worker); worker.start(); const refreshing = worker.refreshGenerationJobs([old.id]);
    const next = service.submitGeneration(p.id); await flush(); expect(submit).not.toHaveBeenCalled();
    release({ status: "running", platformTaskId: "official:1000", platformExecutionId: "1000", message: "synthetic" }); await refreshing; await flush();
    expect(submit).toHaveBeenCalledOnce(); expect(service.getJob(next.id).status).toBe("running");
  });

  it("backs off to reconciliation rather than spinning after an infrastructure failure", async () => {
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const job = service.submitGeneration(project().id), { worker, submit } = workerFor();
    const update = vi.spyOn(service, "updateJob").mockImplementation(() => { throw new Error("storage unavailable"); });
    worker.start(); await flush(); const attempts = update.mock.calls.length;
    expect(attempts).toBeGreaterThan(0); await flush(); expect(update).toHaveBeenCalledTimes(attempts); expect(submit).not.toHaveBeenCalled();
    update.mockRestore(); await vi.advanceTimersByTimeAsync(2_000);
    expect(submit).toHaveBeenCalledOnce(); expect(service.getJob(job.id).status).toBe("running");
  });

  it("does not bypass retry deadlines when a change notification arrives", async () => {
    const p = project(), job = service.submitGeneration(p.id), { worker, submit } = workerFor();
    service.updateJob(job.id, { nextRetryAt: new Date(Date.now() + 3_000).toISOString() }); worker.start();
    await flush(); expect(submit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2_000); expect(submit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2_000); expect(submit).toHaveBeenCalledOnce();
  });

  it("retains periodic reconciliation for changes made by another SQLite connection", async () => {
    const p = project(), job = service.submitGeneration(p.id); service.updateJob(job.id, { status: "needs-human" });
    await flush(); const { worker, submit } = workerFor(); worker.start();
    const other = new XinyingDatabase(service.paths.databasePath);
    try { other.db.prepare("UPDATE jobs SET status = 'queued' WHERE id = ?").run(job.id); } finally { other.close(); }
    await flush(); expect(submit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2_000); expect(submit).toHaveBeenCalledOnce();
  });

  it("never submits later batch takes after an unknown paid receipt", async () => {
    const submit = vi.fn(async (job: Job) => ({ status: "needs-human" as const, platformTaskId: `official-pending:${job.id}`,
      checkpoint: { reason: "payment" as const, message: "回执未知，禁止重提" } }));
    const { worker } = workerFor(submit as any), batch = service.submitGenerationBatch(project().id, 3); worker.start();
    await flush(); expect(submit).toHaveBeenCalledOnce();
    expect(batch.jobs.map(job => service.getJob(job.id).status)).toEqual(["needs-human", "needs-human", "needs-human"]);
    await vi.advanceTimersByTimeAsync(4_000); expect(submit).toHaveBeenCalledOnce();
  });

  it("keeps direct single-step worker calls single-step until start is requested", async () => {
    const batch = service.submitGenerationBatch(project().id, 2), { worker, submit } = workerFor();
    await (worker as unknown as { processQueue(): Promise<void> }).processQueue(); await flush();
    expect(submit).toHaveBeenCalledOnce(); expect(service.getJob(batch.jobs[1].id).status).toBe("queued");
  });

  it("returns promptly after authoritative receipts without waiting for the 1-second poll", async () => {
    const job = service.submitGeneration(project().id); await flush();
    let done = false;
    const result = waitForDirectorGenerationReceipts(service, [job.id], { timeoutMs: 10_000 }).then(value => { done = true; return value; });
    service.updateJob(job.id, { status: "running", platformTaskId: "chat:project-test:session-test:1" });
    await flush(); expect(done).toBe(true); expect((await result)[0].id).toBe(job.id);
  });

  it("ignores unrelated job events and never mistakes a pending task id for success", async () => {
    const p = project(), job = service.submitGeneration(p.id), unrelated = service.submitGeneration(p.id); await flush();
    let done = false;
    const result = waitForDirectorGenerationReceipts(service, [job.id], { timeoutMs: 10_000 }).then(value => { done = true; return value; });
    service.updateJob(unrelated.id, { status: "running", platformTaskId: "chat:project-test:session-test:2" }); await flush(); expect(done).toBe(false);
    service.updateJob(job.id, { status: "running", platformTaskId: "pending-chat:p:s" }); await flush(); expect(done).toBe(false);
    service.updateJob(job.id, { platformTaskId: "chat:project-test:session-test:1" }); await flush(); expect(done).toBe(true); await result;
  });

  it("aborts a pending receipt wait promptly and removes its listener and timer", async () => {
    const job = service.submitGeneration(project().id); await flush();
    const subscribe = service.onJobsChanged.bind(service), removed = vi.fn();
    const observe = vi.spyOn(service, "onJobsChanged").mockImplementation(listener => {
      const unsubscribe = subscribe(listener); return () => { removed(); unsubscribe(); };
    }), controller = new AbortController();
    const pending = waitForDirectorGenerationReceipts(service, [job.id], { timeoutMs: 10_000, signal: controller.signal });
    const assertion = expect(pending).rejects.toMatchObject({ name: "AbortError" }); controller.abort(); await assertion;
    expect(observe).toHaveBeenCalledOnce(); expect(removed).toHaveBeenCalledOnce(); expect(vi.getTimerCount()).toBe(0);
  });

  it("rejects an already-aborted wait without installing a listener", async () => {
    const job = service.submitGeneration(project().id); await flush();
    const observe = vi.spyOn(service, "onJobsChanged"), controller = new AbortController(); controller.abort();
    await expect(waitForDirectorGenerationReceipts(service, [job.id], { timeoutMs: 10_000, signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(observe).not.toHaveBeenCalled(); expect(vi.getTimerCount()).toBe(0);
  });

  it("reports human checkpoints promptly instead of waiting for the fallback", async () => {
    const job = service.submitGeneration(project().id); await flush();
    const rejection = expect(waitForDirectorGenerationReceipts(service, [job.id], { timeoutMs: 10_000 })).rejects.toMatchObject({ code: "DIRECTOR_SUBMISSION_BLOCKED" });
    service.updateJob(job.id, { status: "needs-human", requiresHumanReason: "synthetic" });
    await flush(); await rejection; expect(vi.getTimerCount()).toBe(0);
  });

  it("rereads cross-process receipts on the fallback and times out without submitting", async () => {
    const job = service.submitGeneration(project().id); await flush();
    const pending = waitForDirectorGenerationReceipts(service, [job.id], { timeoutMs: 2_000 });
    database.db.prepare("UPDATE jobs SET status = 'running', platform_task_id = 'chat:project-test:session-test:1' WHERE id = ?").run(job.id);
    await vi.advanceTimersByTimeAsync(1_000); expect((await pending)[0].status).toBe("running");
    service.updateJob(job.id, { status: "queued", platformTaskId: null }); await flush();
    const timeout = expect(waitForDirectorGenerationReceipts(service, [job.id], { timeoutMs: 30 })).rejects.toMatchObject({ code: "DIRECTOR_RUN_TIMEOUT" });
    await vi.advanceTimersByTimeAsync(30); await timeout; expect(service.listJobs()).toHaveLength(1); expect(vi.getTimerCount()).toBe(0);
  });

  it("preserves explicitly injected sleep drivers", async () => {
    const job = service.submitGeneration(project().id), sleep = vi.fn(async () => {
      service.updateJob(job.id, { status: "running", platformTaskId: "chat:project-test:session-test:1" });
    });
    const result = await waitForDirectorGenerationReceipts(service, [job.id], { timeoutMs: 10_000, sleep });
    expect(result[0].status).toBe("running"); expect(sleep).toHaveBeenCalledOnce();
  });
});
