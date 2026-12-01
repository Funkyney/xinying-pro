import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import { AiGenerationPlanService } from "../src/main/ai/generation-plan";
import { AiGenerationSubmissionService } from "../src/main/ai/generation-submission";
import { JobWorker } from "../src/main/job-worker";
import type { AiGenerationPlanInput, AiGenerationSubmission } from "../src/shared/ai-contracts";
import type { PlaywrightXinyingAdapter } from "../src/main/playwright-adapter";
import { OfficialMcpService } from "../src/main/official-mcp/service";
import { context, model, properties } from "./official-mcp-fixture";
import { prepareWebCompatibilitySession } from "../src/main/web-compatibility-session";

describe("AI approved plan → shared director executor (fixtures only, zero network)", () => {
  let root: string; let content: string; let db: XinyingDatabase; let core: XinyingService; let store: AiStore;
  let workspace: AiWorkspaceService; let plans: AiGenerationPlanService; let runs: AiGenerationSubmissionService;
  let conversationId: string; let projectId: string; let events: AiGenerationSubmission[];
  const codec = { available: () => false, encrypt: (value: string) => value, decrypt: (value: string) => value };
  const file = (name: string) => { const target = path.join(content, name); fs.writeFileSync(target, name); return target; };
  const grant = (upload: boolean) => workspace.grant(conversationId, { root: content, mode: "read-only", cloudAnalysis: false, platformUpload: upload });
  const proposal = (patch: Partial<AiGenerationPlanInput> = {}) => plans.save(conversationId, {
    prompt: "  @图1 产品\n@图2 空间，保留原文。\n", count: 2,
    materials: [{ kind: "file", path: file("second.png") }, { kind: "file", path: file("first.png") }], ...patch,
  }, store.generationPlan(conversationId)?.revision ?? 0);
  const confirmJobs = () => { for (const job of core.listJobsByKind("generation")) core.updateJob(job.id, { status: "running", platformTaskId: `official:fixture-${job.id}` }); };
  const executor = (options: Partial<ConstructorParameters<typeof AiGenerationSubmissionService>[4]> = {}) => {
    runs = new AiGenerationSubmissionService(store, workspace, plans, core, { ensureAppReady: async () => ({ ready: true }), timeoutMs: 2000,
      sleep: async () => confirmJobs(), ...options }, value => events.push(structuredClone(value)));
    return runs;
  };
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-submit-")); content = path.join(root, "素材"); fs.mkdirSync(content);
    const paths = createAppPaths(path.join(root, "app-data")); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    const project = core.createProject({ name: "真实目标的隔离替身", prompt: "原工作台草稿", platformWorkspaceId: "team", platformProjectId: "catalog-project",
      platformUrl: "https://blueaivideo.com/agentlab?projectId=remote-project&sessionId=official-session" }); projectId = project.id;
    store = new AiStore(db, codec); conversationId = store.create(projectId).conversation.id;
    workspace = new AiWorkspaceService(store, db); plans = new AiGenerationPlanService(store, workspace, core); grant(true); events = []; executor();
    vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Test must never contact a real platform or API"); }));
  });
  afterEach(async () => {
    await runs.shutdown(); db.close(); vi.unstubAllGlobals(); vi.restoreAllMocks();
    if (path.dirname(root) === os.tmpdir() && path.basename(root).startsWith("xinying-ai-submit-")) fs.rmSync(root, { recursive: true, force: true });
  });
  it("requires explicit confirmation and independent platform upload permission", () => {
    const plan = proposal(); const before = core.getProject(projectId);
    expect(() => runs.start(conversationId, plan.revision, false as true)).toThrow("明确确认");
    grant(false); workspace.grant(conversationId, { ...store.getConversation(conversationId).workspace!, cloudAnalysis: true });
    expect(() => runs.start(conversationId, plan.revision, true)).toThrow("云端模型分析权限不等于心影上传");
    expect(core.listJobs()).toHaveLength(0); expect(core.getProject(projectId)).toEqual(before); expect(store.latestSubmission(conversationId)).toBeNull();
  });
  it("fails closed without a native gate and never treats a cancelled request as approval", async () => {
    const plan = proposal();
    await expect(runs.request(conversationId, plan.revision)).rejects.toThrow("原生生成确认尚未就绪");
    const confirm = vi.fn(async () => false); runs.setConfirmation(confirm);
    await expect(runs.request(conversationId, plan.revision)).rejects.toThrow("已取消生成");
    expect(confirm).toHaveBeenCalledExactlyOnceWith(plan, expect.any(AbortSignal));
    expect(core.listJobs()).toHaveLength(0); expect(store.latestSubmission(conversationId)).toBeNull();
  });
  it("does not ask for fees or infer upload permission from cloud analysis when uploads are disabled", async () => {
    const plan = proposal(); grant(false);
    workspace.grant(conversationId, { ...store.getConversation(conversationId).workspace!, cloudAnalysis: true });
    const confirm = vi.fn(async () => true); runs.setConfirmation(confirm);
    await expect(runs.request(conversationId, plan.revision)).rejects.toThrow("云端模型分析权限不等于心影上传");
    expect(confirm).not.toHaveBeenCalled(); expect(core.listJobs()).toHaveLength(0); expect(store.latestSubmission(conversationId)).toBeNull();
  });
  it("shares one approval gate, waits for existing execution once and never resubmits the same revision", async () => {
    const plan = proposal(); const confirm = vi.fn(async () => true); runs.setConfirmation(confirm);
    const approved = await runs.request(conversationId, plan.revision);
    const result = await runs.wait(approved.id);
    expect(result).toMatchObject({ status: "submitted", successBoundary: "heart-generating", count: 2 });
    expect((await runs.request(conversationId, plan.revision)).id).toBe(approved.id);
    expect((await runs.wait(approved.id)).id).toBe(approved.id);
    expect(confirm).toHaveBeenCalledOnce(); expect(core.listJobsByKind("generation")).toHaveLength(2);
  });
  it("rejects concurrent confirmation requests without stacking another native fee dialog", async () => {
    const plan = proposal(); let release!: (approved: boolean) => void;
    const confirm = vi.fn(() => new Promise<boolean>(resolve => { release = resolve; })); runs.setConfirmation(confirm);
    const first = runs.request(conversationId, plan.revision); const cancelled = expect(first).rejects.toThrow("已取消生成");
    await Promise.resolve();
    await expect(runs.request(conversationId, plan.revision)).rejects.toThrow("正在等待原生生成确认");
    expect(confirm).toHaveBeenCalledOnce(); release(false); await cancelled; expect(core.listJobs()).toHaveLength(0);
  });
  it.each(["session", "draft", "source", "revision", "permission"] as const)("rechecks %s after native approval before creating a submission", async change => {
    const plan = proposal();
    runs.setConfirmation(async () => {
      if (change === "session") core.updateProject(projectId, { platformUrl: plan.target.platformUrl.replace("official-session", "new-session") });
      if (change === "draft") core.updateProject(projectId, { prompt: "确认期间的新草稿" });
      if (change === "source") fs.appendFileSync(plan.sources[0].path, "changed");
      if (change === "revision") plans.save(conversationId, { prompt: "确认期间的新方案", count: 1, materials: [] }, plan.revision);
      if (change === "permission") grant(false);
      return true;
    });
    await expect(runs.request(conversationId, plan.revision)).rejects.toThrow();
    expect(core.listJobs()).toHaveLength(0); expect(store.latestSubmission(conversationId)).toBeNull();
  });
  it.each(["stop", "owner", "unregister", "replace"] as const)("does not accept a late native approval after %s", async action => {
    const plan = proposal(); const abort = new AbortController(); let owns = true;
    const release = runs.setConfirmation(async () => {
      if (action === "stop") abort.abort();
      if (action === "owner") owns = false;
      if (action === "unregister") release();
      if (action === "replace") runs.setConfirmation(async () => true);
      return true;
    });
    await expect(runs.request(conversationId, plan.revision, abort.signal, () => { if (!owns) throw new Error("旧轮次"); })).rejects.toThrow();
    expect(core.listJobs()).toHaveLength(0); expect(store.latestSubmission(conversationId)).toBeNull();
  });
  it("stopping the AI wait preserves an already-approved executor and its original request ID", async () => {
    let release!: () => void; executor({ ensureAppReady: () => new Promise<void>(resolve => { release = resolve; }) });
    const plan = proposal(); runs.setConfirmation(async () => true);
    const approved = await runs.request(conversationId, plan.revision); const abort = new AbortController();
    const waiting = runs.wait(approved.id, abort.signal); const cancelled = expect(waiting).rejects.toThrow("已停止");
    abort.abort(); await cancelled;
    expect(runs.latest(conversationId)?.status).toBe("running");
    release(); await runs.drain(); expect(runs.latest(conversationId)).toMatchObject({ id: approved.id, status: "submitted", successBoundary: "heart-generating" });
    expect(core.listJobsByKind("generation")).toHaveLength(2);
  });
  it("drains a pending native dialog on shutdown and rejects its late approval", async () => {
    const plan = proposal(); let release!: () => void; let nativeSignal!: AbortSignal;
    runs.setConfirmation((_plan, signal) => { nativeSignal = signal; return new Promise<boolean>(resolve => { release = () => resolve(true); }); });
    const requested = runs.request(conversationId, plan.revision); const cancelled = expect(requested).rejects.toThrow("已停止");
    await Promise.resolve(); let drained = false; const shutdown = runs.shutdown().then(() => { drained = true; });
    await Promise.resolve(); expect(nativeSignal.aborted).toBe(true); expect(drained).toBe(false);
    release(); await Promise.all([shutdown, cancelled]); expect(core.listJobs()).toHaveLength(0); expect(store.latestSubmission(conversationId)).toBeNull();
  });
  it("persists approval before execution, preserves exact prompt/order/count and stops at real generating receipts", async () => {
    const [old] = core.addReferences(projectId, [file("previous.png")]); const plan = proposal();
    const first = runs.start(conversationId, plan.revision, true);
    expect(first.status).toBe("running"); expect(core.listJobs()).toHaveLength(0);
    expect(core.getProject(projectId).studioHandoff).toBeUndefined();
    expect(store.submission(first.id).plan).toEqual(plan); expect(first.requestId).toContain(first.id);
    await runs.drain(); const result = runs.latest(conversationId)!;
    expect(result).toMatchObject({ status: "submitted", successBoundary: "heart-generating", count: 2, error: null });
    expect(core.getProject(projectId).studioHandoff).toEqual({ id: first.backupId, backupId: first.backupId, kind: "submission", count: 2, sequence: 1 });
    const jobs = core.listJobsByKind("generation"); expect(jobs).toHaveLength(2);
    for (const job of jobs) {
      expect(job.promptSnapshot).toBe(plan.manifest.prompt);
      expect(job.parameters).toMatchObject({ directorRunKey: first.requestId, platformUrl: plan.target.platformUrl, autoPortraitAudit: true, takeCount: 2 });
      expect(job.references.map(asset => asset.name)).toEqual(["second.png", "first.png"]);
    }
    expect(core.listJobsByKind("portrait-review")).toHaveLength(0); expect(fs.existsSync(old.filePath)).toBe(true);
    expect(events.some(item => item.stage === "submitting")).toBe(true); expect(fetch).not.toHaveBeenCalled();
    expect(store.get(conversationId).generationSubmission).toEqual(result);
    expect(runs.start(conversationId, plan.revision, true).id).toBe(first.id); expect(core.listJobsByKind("generation")).toHaveLength(2);
  });
  it("submits an already-applied plan using its refreshed workbench fingerprint", async () => {
    const plan = proposal(); const applied = plans.apply(conversationId, plan.revision, true);
    expect(applied.plan.workbenchVersion).toBe(plans.workbenchVersion(core.getProject(projectId)));
    runs.start(conversationId, applied.plan.revision, true); await runs.drain();
    expect(runs.latest(conversationId)?.status).toBe("submitted");
  });
  it("projects actual upload/audit steps from the shared executor without changing the approved plan or making another call", async () => {
    const steps = ["心影参考素材 1/2：正在上传/解析", "素材已确认，正在填写提示词并校验实际素材编号", "正在等待官网自动图片审核和正式任务回执"];
    executor({ sleep: async () => {
      const job = core.listJobsByKind("generation")[0];
      for (const progressLabel of steps) {
        core.updateJob(job.id, { status: "submitting", progressLabel });
        expect(runs.latest(conversationId)?.jobs.find(item => item.id === job.id)).toMatchObject({ progressLabel });
      }
      core.updateJob(job.id, { progressLabel: "素材 sk-fixtureonlysecret 处理中" });
      expect(runs.latest(conversationId)?.jobs.find(item => item.id === job.id)?.progressLabel).toBe("素材 [已隐藏] 处理中");
      confirmJobs();
    } });
    const plan = proposal(); const run = runs.start(conversationId, plan.revision, true);
    await runs.drain();
    expect(runs.latest(conversationId)?.status).toBe("submitted");
    expect(store.submission(run.id).plan).toEqual(plan);
    expect(core.listJobsByKind("generation")).toHaveLength(2);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("does not require a directory grant for a text-only plan", async () => {
    const plan = proposal({ prompt: "固定镜头海浪", materials: [], settings: { mode: "text-to-video" } }); workspace.revoke(conversationId);
    runs.start(conversationId, plan.revision, true); await runs.drain(); expect(runs.latest(conversationId)?.status).toBe("submitted");
  });
  it("coalesces double clicks before preparation and blocks another conversation's unresolved batch", async () => {
    let release!: () => void; executor({ ensureAppReady: () => new Promise<void>(resolve => { release = resolve; }) });
    const plan = proposal(); const first = runs.start(conversationId, plan.revision, true);
    expect(runs.start(conversationId, plan.revision, true).id).toBe(first.id);
    const other = store.create(projectId).conversation.id;
    plans.save(other, { prompt: "another", count: 1, materials: [], settings: { mode: "text-to-video" } }, 0);
    expect(() => runs.start(other, 1, true)).toThrow("待确认的生成提交");
    await Promise.resolve(); release(); await runs.drain(); expect(core.listJobsByKind("generation")).toHaveLength(2);
  });
  it.each(["session", "draft", "source", "revision", "permission"] as const)("revalidates %s after asynchronous readiness, without overwriting or submitting stale content", async change => {
    let release!: () => void; executor({ ensureAppReady: () => new Promise<void>(resolve => { release = resolve; }) });
    const plan = proposal(); runs.start(conversationId, plan.revision, true); await Promise.resolve();
    if (change === "session") core.updateProject(projectId, { platformUrl: plan.target.platformUrl.replace("official-session", "new-session") });
    if (change === "draft") core.updateProject(projectId, { prompt: "用户刚输入的草稿" });
    if (change === "source") fs.appendFileSync(plan.sources[0].path, "changed");
    if (change === "revision") plans.save(conversationId, { prompt: "用户新方案", count: 1, materials: [] }, plan.revision);
    if (change === "permission") grant(false);
    const before = core.getProject(projectId); release(); await runs.drain();
    expect(runs.latest(conversationId)?.status).toBe("failed"); expect(core.listJobs()).toHaveLength(0); expect(core.getProject(projectId)).toEqual(before);
  });
  it("does not call an unreceipted running task a success; restart only reconciles the same batch", async () => {
    executor({ timeoutMs: 5, sleep: async () => { for (const job of core.listJobsByKind("generation")) core.updateJob(job.id, { status: "running", platformTaskId: `official-pending:${job.id}` }); } });
    const plan = proposal(); const first = runs.start(conversationId, plan.revision, true); await runs.drain();
    expect(runs.latest(conversationId)).toMatchObject({ status: "attention", successBoundary: null });
    const before = core.listJobsByKind("generation").map(job => job.id); const ensureAppReady = vi.fn(async () => ({ ready: true })); executor({ ensureAppReady });
    expect(runs.start(conversationId, plan.revision, true).id).toBe(first.id); expect(ensureAppReady).not.toHaveBeenCalled();
    confirmJobs(); expect(runs.latest(conversationId)).toMatchObject({ status: "submitted", successBoundary: "heart-generating" });
    expect(core.listJobsByKind("generation").map(job => job.id)).toEqual(before);
  });
  it("retains partial batch receipts and never reruns successful or failed takes implicitly", async () => {
    executor({ sleep: async () => { core.listJobsByKind("generation").forEach((job, index) => core.updateJob(job.id,
      index === 0 ? { status: "running", platformTaskId: "official:accepted" } : { status: "failed", errorMessage: "fixture rejected" })); } });
    const plan = proposal(); const first = runs.start(conversationId, plan.revision, true); await runs.drain();
    const result = runs.latest(conversationId)!; expect(result.status).toBe("attention"); expect(result.jobs).toHaveLength(2);
    expect(result.jobs.some(job => job.platformTaskId === "official:accepted")).toBe(true);
    expect(runs.start(conversationId, plan.revision, true).id).toBe(first.id); expect(core.listJobsByKind("generation")).toHaveLength(2);
  });
  it.each(["web", "official-mcp"] as const)("corrects historical %s success with a mismatched receipt without changing jobs, plan or binding", async engine => {
    const plan = proposal(); const first = runs.start(conversationId, plan.revision, true); await runs.drain();
    expect(runs.latest(conversationId)?.status).toBe("submitted");
    const job = core.listJobsByKind("generation")[0];
    if (engine === "official-mcp") core.recordJobExecutionState(job.id, { executionEngine: engine,
      officialReceipt: { taskId: 123, eventId: 456, projectId: "remote-project", sessionId: "other-session" } });
    core.updateJob(job.id, { status: "completed", platformTaskId: engine === "web" ? "chat:remote-project:other-session:0" : "official:123" });
    const originalJobs = core.listJobsByKind("generation"), originalProject = core.getProject(projectId), originalPlan = store.submission(first.id).plan;
    const current = runs.latest(conversationId)!;
    expect(current).toMatchObject({ id: first.id, status: "failed", successBoundary: null, continuationCount: 0 });
    expect(current.error).toContain("实际项目或会话与批准目标不一致");
    expect(current.jobs.find(value => value.id === job.id)).toMatchObject({ status: "completed", receiptConfirmed: false,
      receiptTarget: { status: "mismatched", expected: { projectId: "remote-project", sessionId: "official-session" }, actual: { projectId: "remote-project", sessionId: "other-session" } } });
    expect(runs.start(conversationId, plan.revision, true).id).toBe(first.id);
    expect(() => runs.continuationToken(conversationId, first.id)).toThrow("不能自动重提");
    expect(core.listJobsByKind("generation")).toEqual(originalJobs); expect(core.getProject(projectId)).toEqual(originalProject);
    expect(store.submission(first.id).plan).toEqual(originalPlan); expect(fetch).not.toHaveBeenCalled();
  });
  it("blocks later dispatch within an active batch as soon as a sibling receipt exposes a different target", async () => {
    let checked = false;
    executor({ sleep: async () => {
      const [sent, untouched] = core.listJobsByKind("generation");
      core.updateJob(sent.id, { status: "running", platformTaskId: "chat:remote-project:other-session:0" });
      expect(() => runs.assertJobAllowed(untouched)).toThrow("回执目标与批准项目或会话不一致"); checked = true;
    } });
    const plan = proposal(); const first = runs.start(conversationId, plan.revision, true); await runs.drain();
    expect(checked).toBe(true); expect(runs.latest(conversationId)).toMatchObject({ status: "failed", successBoundary: null, continuationCount: 0 });
    expect(core.listJobsByKind("generation").filter(job => job.platformTaskId)).toHaveLength(1);
    expect(runs.start(conversationId, plan.revision, true).id).toBe(first.id); expect(fetch).not.toHaveBeenCalled();
  });
  it("continues only never-dispatched takes with the original request ID and immutable snapshots, even after a later draft edit", async () => {
    executor({ timeoutMs: 5, sleep: async () => undefined });
    const plan = proposal(); const first = runs.start(conversationId, plan.revision, true); await runs.drain();
    core.updateJob(core.listJobsByKind("generation")[0].id, { status: "running", platformTaskId: "official:already-accepted" });
    expect(runs.latest(conversationId)).toMatchObject({ status: "attention", continuationCount: 1 });
    const original = core.listJobsByKind("generation"), ids = original.map(job => job.id);
    core.updateProject(projectId, { prompt: "用户后来编辑的新草稿，不得覆盖或提交" });
    const before = core.getProject(projectId); executor();
    const preview = runs.continuationToken(conversationId, first.id); expect(preview.count).toBe(1);
    const result = runs.continue(conversationId, first.id, preview.token); expect(result.requestId).toBe(first.requestId);
    await runs.drain(); expect(runs.latest(conversationId)).toMatchObject({ status: "submitted", successBoundary: "heart-generating" });
    expect(core.listJobsByKind("generation").map(job => job.id)).toEqual(ids); expect(core.getProject(projectId)).toEqual(before);
    expect(core.listJobsByKind("generation").every(job => job.promptSnapshot === plan.manifest.prompt)).toBe(true); expect(fetch).not.toHaveBeenCalled();
  });
  it.each(["progress", "checked", "completed"] as const)("keeps native continuation consent valid when an already accepted take is %s", async change => {
    executor({ timeoutMs: 5, sleep: async () => undefined });
    const plan = proposal(), first = runs.start(conversationId, plan.revision, true); await runs.drain();
    const jobs = core.listJobsByKind("generation"), accepted = jobs[0], waiting = jobs[1];
    const owner = jobs.find(job => job.parameters.takeNumber === 1)!;
    core.recordJobExecutionState(owner.id, { executionEngine: "web" });
    await prepareWebCompatibilitySession(core.getJob(owner.id), core, async () => "https://blueaivideo.com/agentlab?projectId=remote-project&sessionId=owned-web-session");
    core.updateJob(accepted.id, { status: "running", platformTaskId: "chat:remote-project:owned-web-session:0", platformExecutionId: "1001", automationStage: "submitted" });
    executor({ sleep: async () => { core.updateJob(waiting.id, { status: "running", platformTaskId: "official:remaining-only" }); } });
    const preview = runs.continuationToken(conversationId, first.id); expect(preview.count).toBe(1);
    core.updateJob(accepted.id, change === "completed"
      ? { status: "completed", automationStage: "completed", progress: 100, outputUrl: "https://media.example/original.mp4", completedAt: new Date().toISOString(), lastCheckedAt: new Date().toISOString(), progressLabel: "生成完成" }
      : change === "progress" ? { progress: 65, progressLabel: "心影生成中", lastCheckedAt: new Date().toISOString() }
        : { lastCheckedAt: new Date().toISOString() });
    runs.latest(conversationId); // The real renderer also refreshes derived labels while the dialog is open.
    const acceptedBefore = core.getJob(accepted.id);
    expect(runs.continuationToken(conversationId, first.id).token).toBe(preview.token);
    expect(() => runs.continue(conversationId, first.id, preview.token)).not.toThrow(); await runs.drain();
    expect(runs.latest(conversationId)).toMatchObject({ id: first.id, requestId: first.requestId, status: "submitted", successBoundary: "heart-generating" });
    expect(core.getJob(accepted.id)).toEqual(acceptedBefore);
    expect(core.listJobsByKind("generation").map(job => job.id)).toEqual(jobs.map(job => job.id)); expect(fetch).not.toHaveBeenCalled();
  });
  it.each(["task", "execution", "parameters", "cancelled", "failed"] as const)("still invalidates continuation consent when an accepted take changes %s", async change => {
    executor({ timeoutMs: 5, sleep: async () => undefined });
    const plan = proposal(), first = runs.start(conversationId, plan.revision, true); await runs.drain();
    const jobs = core.listJobsByKind("generation"), job = jobs[0], owner = jobs.find(item => item.parameters.takeNumber === 1)!;
    core.recordJobExecutionState(owner.id, { executionEngine: "web" });
    await prepareWebCompatibilitySession(core.getJob(owner.id), core, async () => "https://blueaivideo.com/agentlab?projectId=remote-project&sessionId=owned-web-session");
    core.updateJob(job.id, { status: "running", platformTaskId: "chat:remote-project:owned-web-session:0", platformExecutionId: "1001" });
    const preview = runs.continuationToken(conversationId, first.id);
    if (change === "task") core.updateJob(job.id, { platformTaskId: "chat:remote-project:owned-web-session:1" });
    if (change === "execution") core.updateJob(job.id, { platformExecutionId: "1002" });
    if (change === "parameters") db.db.prepare("UPDATE jobs SET parameters_json = ? WHERE id = ?").run(JSON.stringify({ ...core.getJob(job.id).parameters, resolution: "4k" }), job.id);
    if (change === "cancelled" || change === "failed") core.updateJob(job.id, { status: change });
    const before = core.listJobsByKind("generation");
    expect(() => runs.continue(conversationId, first.id, preview.token)).toThrow();
    expect(core.listJobsByKind("generation")).toEqual(before); expect(fetch).not.toHaveBeenCalled();
  });
  it.each(["attempt", "upload", "sent", "unknown", "failure"] as const)("never treats %s as proof a take was not dispatched", async state => {
    executor({ timeoutMs: 5, sleep: async () => undefined }); const plan = proposal(); const first = runs.start(conversationId, plan.revision, true); await runs.drain();
    const job = core.listJobsByKind("generation")[0];
    if (state === "attempt") core.recordJobExecutionState(job.id, { officialAttempt: { state: "sending" } });
    if (state === "upload") core.recordJobExecutionState(job.id, { officialUploadPending: { sha256: "fixture" } });
    if (state === "sent") core.updateJob(job.id, { submittedAt: new Date().toISOString() });
    if (state === "unknown") core.updateJob(job.id, { platformTaskId: `pending-chat:${job.id}` });
    if (state === "failure") core.updateJob(job.id, { status: "failed", errorCode: "OTHER_FAILURE" });
    expect(runs.latest(conversationId)?.continuationCount).toBe(0);
    expect(() => runs.continuationToken(conversationId, first.id)).toThrow("不能自动重提"); expect(core.listJobsByKind("generation")).toHaveLength(2);
  });
  async function stoppedOwnedPreflight() {
    executor({ timeoutMs: 5, sleep: async () => undefined });
    const plan = proposal(), first = runs.start(conversationId, plan.revision, true); await runs.drain();
    const jobs = core.listJobsByKind("generation"), owner = jobs.find(job => job.parameters.takeNumber === 1)!;
    core.recordJobExecutionState(owner.id, { executionEngine: "web" });
    await prepareWebCompatibilitySession(core.getJob(owner.id), core, async () => "https://blueaivideo.com/agentlab?tab=generation&projectId=remote-project&sessionId=owned-web-session");
    core.updateJob(owner.id, { status: "needs-human", submittedAt: new Date().toISOString(), errorCode: "GENERATION_TARGET_MISMATCH" });
    for (const sibling of jobs.filter(job => job.id !== owner.id)) core.updateJob(sibling.id, { status: "needs-human", errorCode: "AI_SUBMISSION_PERMISSION_CHANGED" });
    return { first, plan, owner: core.getJob(owner.id), jobs: core.listJobsByKind("generation") };
  }
  it("continues a wholly unsent owned editor preflight batch in the SAME session and immutable jobs", async () => {
    const { first, plan, owner, jobs } = await stoppedOwnedPreflight();
    expect(runs.latest(conversationId)).toMatchObject({ status: "attention", continuationCount: 2 });
    const create = vi.fn(async () => { throw Error("Never create a second execution session"); });
    executor({ sleep: async () => {
      const recovered = await prepareWebCompatibilitySession(core.getJob(owner.id), core, create);
      expect(recovered.parameters.webCompatibilitySession).toEqual(owner.parameters.webCompatibilitySession);
      confirmJobs();
    } });
    const preview = runs.continuationToken(conversationId, first.id);
    runs.continue(conversationId, first.id, preview.token); await runs.drain();
    expect(runs.latest(conversationId)).toMatchObject({ id: first.id, requestId: first.requestId, status: "submitted", successBoundary: "heart-generating" });
    expect(core.listJobsByKind("generation").map(job => job.id)).toEqual(jobs.map(job => job.id));
    expect(core.listJobsByKind("generation").every(job => job.promptSnapshot === plan.manifest.prompt)).toBe(true);
    expect(core.getProject(projectId).platformUrl).toBe(plan.target.platformUrl); expect(create).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });
  it.each(["pending-click", "numeric-receipt", "official-attempt", "upload", "creating", "other-owner", "other-sibling", "sibling-sent", "different-error", "execution-policy"] as const)("does not continue an owned preflight batch with %s", async change => {
    const { first, owner, jobs } = await stoppedOwnedPreflight();
    if (change === "pending-click") core.updateJob(owner.id, { platformTaskId: "pending-chat:remote-project:owned-web-session:0" });
    if (change === "numeric-receipt") core.updateJob(owner.id, { platformExecutionId: "12345" });
    if (change === "official-attempt") core.recordJobExecutionState(owner.id, { officialAttempt: { state: "sending" } });
    if (change === "upload") core.recordJobExecutionState(owner.id, { officialUploadPending: { sha256: "fixture" } });
    if (["creating", "other-owner", "other-sibling", "execution-policy"].includes(change)) {
      const selected = change === "other-sibling" ? jobs.find(job => job.id !== owner.id)! : owner;
      const parameters = { ...selected.parameters, ...(change === "execution-policy" ? { generationExecution: undefined } : {
        webCompatibilitySession: { ...(selected.parameters.webCompatibilitySession as object), ...(change === "creating" ? { state: "creating", sessionId: undefined }
          : change === "other-owner" ? { ownerJobId: "unrelated" } : { sessionId: "different-session" }) },
      }) };
      db.db.prepare("UPDATE jobs SET parameters_json = ? WHERE id = ?").run(JSON.stringify(parameters), selected.id);
    }
    if (change === "sibling-sent") core.updateJob(jobs.find(job => job.id !== owner.id)!.id, { platformTaskId: "official:already-paid" });
    if (change === "different-error") core.updateJob(owner.id, { errorCode: "WEB_GENERATION_REJECTED" });
    expect(runs.latest(conversationId)?.continuationCount).toBe(0);
    expect(() => runs.continuationToken(conversationId, first.id)).toThrow("不能自动重提"); expect(core.listJobsByKind("generation")).toHaveLength(2);
  });
  it.each(["permission", "source", "target", "receipt"] as const)("rechecks %s after the continuation preview without creating a new batch", async change => {
    executor({ timeoutMs: 5, sleep: async () => undefined }); const plan = proposal(); const first = runs.start(conversationId, plan.revision, true); await runs.drain();
    const preview = runs.continuationToken(conversationId, first.id);
    if (change === "permission") grant(false);
    if (change === "source") fs.appendFileSync(plan.sources[0].path, "changed");
    if (change === "target") core.updateProject(projectId, { platformUrl: plan.target.platformUrl.replace("official-session", "other") });
    if (change === "receipt") { const job = core.listJobsByKind("generation")[0]; core.updateJob(job.id, { status: "running", platformTaskId: "official:late-receipt" }); }
    expect(() => runs.continue(conversationId, first.id, preview.token)).toThrow(); expect(core.listJobsByKind("generation")).toHaveLength(2);
    expect(runs.latest(conversationId)?.status).toBe("attention");
  });
  it("scopes receipt queries to the approved conversation and batch; never consults a model", async () => {
    executor({ timeoutMs: 5, sleep: async () => undefined }); const plan = proposal(); const first = runs.start(conversationId, plan.revision, true); await runs.drain();
    const job = core.listJobsByKind("generation")[0]; const gateway = { describe: vi.fn(), candidates: vi.fn(async () => ({ jobId: job.id, candidates: [], nextCursor: null, checkedAt: "now", message: "fixture" })), bind: vi.fn() }; runs.configureReceipts(gateway);
    const other = store.create(projectId).conversation.id;
    await expect(runs.candidates(other, first.id, job.id)).rejects.toThrow("不属于"); expect(gateway.candidates).not.toHaveBeenCalled();
    await expect(runs.candidates(conversationId, first.id, "foreign-job")).rejects.toThrow("不属于");
    await runs.candidates(conversationId, first.id, job.id); expect(gateway.candidates).toHaveBeenCalledOnce(); expect(fetch).not.toHaveBeenCalled();
  });
  it("drains a real pending receipt query at shutdown and rejects its late mutation", async () => {
    executor({ timeoutMs: 5, sleep: async () => undefined }); const plan = proposal(); const first = runs.start(conversationId, plan.revision, true); await runs.drain();
    const job = core.listJobsByKind("generation")[0]; let release!: () => void;
    runs.configureReceipts({ describe: vi.fn(), candidates: vi.fn(), bind: async (_job, _choice, guard) => {
      await new Promise<void>(resolve => { release = resolve; }); guard(); return job;
    } });
    const pending = runs.reconcile(conversationId, first.id, job.id, "fixture"); const rejected = expect(pending).rejects.toThrow("退出"); await Promise.resolve();
    let closed = false; const close = runs.shutdown().then(() => { closed = true; }); await Promise.resolve(); expect(closed).toBe(false);
    release(); await rejected; await close; expect(closed).toBe(true); expect(core.getJob(job.id).platformTaskId).toBeNull();
  });
  it("keeps person-containing video authorization on the existing shared path", async () => {
    executor({ sleep: async () => {
      for (const job of core.listJobsByKind("portrait-review")) if (job.status === "queued") {
        const portrait = core.getPortrait(job.portraitId!);
        core.approvePortraitFromPlatform(portrait.id, { id: "official-person", displayName: portrait.displayName, previewUrl: "https://blueaivideo.com/fixture-person.png",
          platformAssetId: "official-person", workspaceId: "team", mediaKind: "video", sortOrder: 0, deleteSortOrder: 0, canDelete: true, available: true, lastSeenAt: new Date().toISOString() }, "fixture authorization");
        core.updateJob(job.id, { status: "completed" });
      }
      confirmJobs();
    } });
    const plan = proposal({ materials: [{ kind: "file", path: file("person.mp4"), containsPerson: true }], prompt: "@视频1 人物挥手" });
    expect(plan.authorizationCount).toBe(1); runs.start(conversationId, plan.revision, true); await runs.drain();
    const result = runs.latest(conversationId)!;
    expect(result.status, JSON.stringify(result)).toBe("submitted"); expect(core.listJobsByKind("portrait-review")).toHaveLength(1);
    expect(events.some(item => item.stage === "authorizing")).toBe(true);
  });
  it("worker rechecks upload permission and never auto-recovers a revoked grant", async () => {
    let release!: () => void; executor({ sleep: () => new Promise<void>(resolve => { release = resolve; }) });
    const plan = proposal(); runs.start(conversationId, plan.revision, true);
    for (let i = 0; i < 20 && !release; i++) await Promise.resolve();
    grant(false);
    const official = { submitIfSupported: vi.fn(), inspect: vi.fn() }; const advisor = { advise: vi.fn() };
    const worker = new JobWorker(core, {} as PlaywrightXinyingAdapter, async action => action(), async action => action(), advisor, official, job => runs.assertJobAllowed(job));
    await (worker as any).processQueue();
    expect(official.submitIfSupported).not.toHaveBeenCalled(); expect(advisor.advise).not.toHaveBeenCalled();
    expect(core.listJobsByKind("generation").some(job => job.status === "needs-human" && job.lastRecoveryCode === "AI_SUBMISSION_PERMISSION_CHANGED")).toBe(true);
    release(); await runs.drain(); expect(runs.latest(conversationId)?.status).toBe("attention");
  });
  it("shutdown releases the waiting owner but preserves original queued jobs; a fresh process cannot dispatch them", async () => {
    let sleeping = false;
    executor({ sleep: async () => { sleeping = true; await new Promise(resolve => setTimeout(resolve, 2)); } });
    const plan = proposal(); runs.start(conversationId, plan.revision, true);
    for (let i = 0; i < 20 && !sleeping; i++) await Promise.resolve();
    await runs.shutdown(); const jobs = core.listJobsByKind("generation"); expect(jobs).toHaveLength(2);
    expect(runs.latest(conversationId)?.status).toBe("attention");
    executor(); expect(() => runs.assertJobAllowed(jobs[0])).toThrow("APP 已重启");
    expect(runs.start(conversationId, plan.revision, true).generationJobIds).toHaveLength(2); expect(core.listJobsByKind("generation")).toHaveLength(2);
  });
  it.each(["official", "web-audit-fallback"] as const)("runs the real shared worker and official preflight: %s, without model calls or result polling", async route => {
    let creates = 0;
    const transport = { reset: vi.fn(), callTool: vi.fn(async (name: string, args: Record<string, any> = {}) => {
      if (name === "get_current_context") return { active_context: { ...context, avp_session_id: "official-session" } };
      if (name === "blue_query_api_docs") return { data: { api_code: args.api_code, operation: args.api_code === "t2v_session_task_create" ? "create" : "query", request_schema: { properties: args.api_code === "model_list" ? { select_tag_list: {} } : args.api_code === "t2v_session_task_create" ? properties : {} } } };
      if (name === "blue_exec_api" && args.api_code === "model_list") return { data: { models: [model] } };
      if (name === "blue_exec_api" && args.api_code === "t2v_session_task_create") { creates++; return { data: { id: 100 + creates, data: { base_task_id: 200 + creates, project_id: context.project_id, avp_session_id: "official-session" } } }; }
      throw new Error(`Unexpected fixture call: ${name} ${args.api_code}`);
    }) };
    const oauth = { store: { available: () => true, read: () => ({ clientId: "fixture-client" }) }, connecting: false, accessToken: vi.fn() };
    const runtime = { available: vi.fn(async () => true), upload: vi.fn(), install: vi.fn() };
    const official = new OfficialMcpService(core, oauth as any, runtime, transport, job => runs.assertJobAllowed(job));
    const createWebSession = vi.fn(async () => "https://blueaivideo.com/agentlab?tab=generation&projectId=remote-project&sessionId=owned-web-session");
    const web = { submitGeneration: vi.fn(async (job: any) => {
      await prepareWebCompatibilitySession(job, core, createWebSession);
      return { status: "running", platformTaskId: `chat:remote-project:owned-web-session:${Number(job.parameters.takeNumber) - 1}`, platformExecutionId: String(900 + Number(job.parameters.takeNumber)), message: "fixture accepted" };
    }) };
    const worker = new JobWorker(core, web as unknown as PlaywrightXinyingAdapter, async action => action(), undefined, null, official, job => runs.assertJobAllowed(job));
    executor({ sleep: async () => { await (worker as any).processQueue(); } });
    const plan = proposal({ prompt: route === "official" ? "固定镜头海浪" : "@图1 人物挥手", materials: route === "official" ? [] : [{ kind: "file", path: file("person-image.png"), containsPerson: true }],
      settings: { mode: route === "official" ? "text-to-video" : "reference-to-video", smartBalance: true, networkEnabled: false, duration: 5, resolution: "720p", videoFormat: "mp4" } });
    runs.start(conversationId, plan.revision, true); await runs.drain(); const result = runs.latest(conversationId)!;
    expect(result.status, JSON.stringify(result)).toBe("submitted"); expect(result.jobs).toHaveLength(2);
    expect(creates).toBe(route === "official" ? 2 : 0); expect(web.submitGeneration).toHaveBeenCalledTimes(route === "official" ? 0 : 2);
    expect(createWebSession).toHaveBeenCalledTimes(route === "official" ? 0 : 1);
    expect(core.getProject(projectId).platformUrl).toBe(plan.target.platformUrl);
    if (route === "web-audit-fallback") expect(result.jobs.every(job => job.receiptTarget?.association === "pro-local" && job.receiptTarget.status === "matched")).toBe(true);
    expect(result.jobs.every(job => job.engine === (route === "official" ? "official-mcp" : "web"))).toBe(true);
    if (route !== "official") expect(result.jobs.every(job => Boolean(job.routeReason))).toBe(true);
    expect(transport.callTool.mock.calls.some(([, args]) => args?.api_code === "task_status")).toBe(false);
    expect(runtime.upload).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });
});
