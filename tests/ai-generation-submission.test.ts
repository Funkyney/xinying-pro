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
import { context, model, properties, normalizedOfficialGenerationInput } from "./official-mcp-fixture";
import { materialDetailDoc, materialDetailResult } from "./official-material-fixture";
import { prepareWebCompatibilitySession } from "../src/main/web-compatibility-session";
import { pngImageFixture } from "./fixtures/png-image";

describe("AI approved plan → shared director executor (fixtures only, zero network)", () => {
  let root: string; let content: string; let db: XinyingDatabase; let core: XinyingService; let store: AiStore;
  let workspace: AiWorkspaceService; let plans: AiGenerationPlanService; let runs: AiGenerationSubmissionService;
  let conversationId: string; let projectId: string; let events: AiGenerationSubmission[];
  const codec = { available: () => false, encrypt: (value: string) => value, decrypt: (value: string) => value };
  const file = (name: string) => { const target = path.join(content, name); fs.writeFileSync(target, name.endsWith(".png") ? pngImageFixture(name) : name); return target; };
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
  it("checks the approved model and mode again at worker dispatch, without substituting another model", async () => {
    let release!: () => void;
    executor({ sleep: () => new Promise<void>(resolve => { release = resolve; }) });
    const plan = proposal(); runs.start(conversationId, plan.revision, true);
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    const jobs = core.listJobsByKind("generation"); expect(jobs).toHaveLength(2);
    const job = jobs[0]; expect(() => runs.assertJobAllowed(job)).not.toThrow();
    expect(() => runs.assertJobAllowed({ ...job, parameters: { ...job.parameters, modelName: "not-the-approved-model" } })).toThrow("禁止自动更换模型");
    expect(() => runs.assertJobAllowed({ ...job, parameters: { ...job.parameters, mode: "image-generation" } })).toThrow("任务模型或生成模式");
    expect(core.getJob(job.id)).toEqual(job); expect(fetch).not.toHaveBeenCalled();
    confirmJobs(); release(); await runs.drain();
  });
  it("fails closed without a native gate and never treats a cancelled request as approval", async () => {
    const plan = proposal();
    await expect(runs.request(conversationId, plan.revision)).rejects.toThrow("生成提交通道尚未就绪");
    const confirm = vi.fn(async () => false); runs.setConfirmation(confirm);
    await expect(runs.request(conversationId, plan.revision)).rejects.toThrow("已取消生成");
    expect(confirm).toHaveBeenCalledExactlyOnceWith(plan, expect.any(AbortSignal));
    expect(core.listJobs()).toHaveLength(0); expect(store.latestSubmission(conversationId)).toBeNull();
  });
  it.each(["read-only", "full-access"] as const)("obtains native plan-only upload consent with %s access without enabling general uploads", async mode => {
    const plan = proposal(); grant(false);
    const permissions = workspace.grant(conversationId, { ...store.getConversation(conversationId).workspace!, mode, cloudAnalysis: true });
    const confirm = vi.fn(async () => true); runs.setConfirmation(confirm);
    const approved = await runs.request(conversationId, plan.revision); await runs.drain();
    expect(confirm).toHaveBeenCalledExactlyOnceWith(plan, expect.any(AbortSignal));
    expect(approved.uploadConsent).toEqual({ scope: "confirmed-plan", fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(runs.latest(conversationId)).toMatchObject({ status: "submitted", successBoundary: "heart-generating", uploadConsent: approved.uploadConsent });
    expect(store.getConversation(conversationId).workspace).toEqual(permissions);
    const next = plans.save(conversationId, { prompt: "另一个方案", count: 1, materials: plan.manifest.materials }, plan.revision);
    expect(() => runs.start(conversationId, next.revision, true)).toThrow("心影上传权限");
    expect(core.listJobsByKind("generation")).toHaveLength(2); expect(fetch).not.toHaveBeenCalled();
  });
  it("cancels plan-only upload consent without granting permissions or creating jobs", async () => {
    const plan = proposal(); grant(false); const before = store.getConversation(conversationId).workspace;
    const confirm = vi.fn(async () => false); runs.setConfirmation(confirm);
    await expect(runs.request(conversationId, plan.revision)).rejects.toThrow("已取消生成");
    expect(confirm).toHaveBeenCalledOnce(); expect(store.getConversation(conversationId).workspace).toEqual(before);
    expect(core.listJobs()).toHaveLength(0); expect(store.latestSubmission(conversationId)).toBeNull();
    expect(() => runs.start(conversationId, plan.revision, true)).toThrow("心影上传权限");
  });
  it.each(["revoke", "root", "mode", "cloud", "upload"] as const)("rejects %s changes during the scoped native upload confirmation", async change => {
    const plan = proposal(); grant(false);
    runs.setConfirmation(async () => {
      const permission = store.getConversation(conversationId).workspace!;
      if (change === "revoke") workspace.revoke(conversationId);
      else workspace.grant(conversationId, { ...permission,
        ...(change === "root" ? { root } : {}), ...(change === "mode" ? { mode: "full-access" } : {}),
        ...(change === "cloud" ? { cloudAnalysis: true } : {}), ...(change === "upload" ? { platformUpload: true } : {}),
      });
      return true;
    });
    await expect(runs.request(conversationId, plan.revision)).rejects.toThrow("心影上传权限已变化");
    expect(core.listJobs()).toHaveLength(0); expect(store.latestSubmission(conversationId)).toBeNull();
  });
  it("rechecks scoped upload consent at dispatch and preserves it without auto-replaying after SQLite reopen", async () => {
    let release!: () => void; executor({ sleep: () => new Promise<void>(resolve => { release = resolve; }) });
    const plan = proposal(); grant(false); runs.setConfirmation(async () => true);
    const submitted = await runs.request(conversationId, plan.revision);
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    const jobs = core.listJobsByKind("generation"); expect(jobs).toHaveLength(2);
    for (const job of jobs) expect(() => runs.assertJobAllowed(job)).not.toThrow();
    workspace.revoke(conversationId);
    for (const job of jobs) expect(() => runs.assertJobAllowed(job)).toThrow("原确认不再有效");
    const official = { submitIfSupported: vi.fn(), inspect: vi.fn() };
    const worker = new JobWorker(core, official, job => runs.assertJobAllowed(job));
    await (worker as any).processQueue(); expect(official.submitIfSupported).not.toHaveBeenCalled();
    release(); await runs.drain(); await runs.shutdown();
    const paths = core.paths; db.close(); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    store = new AiStore(db, codec); workspace = new AiWorkspaceService(store, db); plans = new AiGenerationPlanService(store, workspace, core); executor();
    expect(store.submission(submitted.id).submission.uploadConsent).toEqual(submitted.uploadConsent);
    expect(core.listJobsByKind("generation").map(job => job.id)).toEqual(jobs.map(job => job.id));
    for (const job of jobs) expect(() => runs.assertJobAllowed(job)).toThrow("APP 已重启");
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
  it.each(["one", "all"])("marks deleted %s batch members as attention after SQLite reopen and never resubmits", async damage => {
    const plan = proposal(), submitted = runs.start(conversationId, plan.revision, true); await runs.drain();
    const original = runs.refresh(submitted.id); expect(original.status).toBe("submitted");
    for (const id of damage === "one" ? original.generationJobIds.slice(0, 1) : original.generationJobIds) db.db.prepare("DELETE FROM jobs WHERE id=?").run(id);
    await runs.shutdown(); const paths = core.paths; db.close(); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    store = new AiStore(db, codec); workspace = new AiWorkspaceService(store, db); plans = new AiGenerationPlanService(store, workspace, core); executor();
    const restored = runs.refresh(submitted.id);
    expect(restored).toMatchObject({ status: "attention", successBoundary: null, continuationCount: 0, generationJobIds: original.generationJobIds });
    expect(restored.error).toMatch(/记录不完整/); expect(runs.start(conversationId, plan.revision, true).id).toBe(submitted.id);
    expect(core.listJobsByKind("generation")).toHaveLength(damage === "one" ? 1 : 0);
  });
  it("rejects concurrent confirmation requests without stacking another native fee dialog", async () => {
    const plan = proposal(); let release!: (approved: boolean) => void;
    const confirm = vi.fn(() => new Promise<boolean>(resolve => { release = resolve; })); runs.setConfirmation(confirm);
    const first = runs.request(conversationId, plan.revision); const cancelled = expect(first).rejects.toThrow("已取消生成");
    await Promise.resolve();
    await expect(runs.request(conversationId, plan.revision)).rejects.toThrow("正在处理原生成请求");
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
  it("explicitly repeats an accepted batch with exact content, a fresh request, and durable replay protection", async () => {
    const sleep = async () => { for (const job of core.listJobsByKind("generation").filter(item => item.status === "queued")) core.updateJob(job.id, { status: "running", platformTaskId: `official:fixture-${job.id}` }); };
    executor({ sleep });
    const plan = proposal(); const first = runs.start(conversationId, plan.revision, true); await runs.drain();
    const oldJobs = core.listJobsByKind("generation");
    const confirmation = vi.fn(async () => true); runs.setConfirmation(confirmation);
    const next = await runs.repeat(conversationId, plan.revision, first.id); await runs.drain();
    expect(next.plan.revision).toBe(plan.revision + 1); expect(next.plan.manifest).toEqual(plan.manifest);
    expect(next.plan.sources).toEqual(plan.sources); expect(next.plan.materialLabels).toEqual(plan.materialLabels);
    expect(next.submission).toMatchObject({ repeatedFromSubmissionId: first.id, planRevision: next.plan.revision });
    expect(next.submission.requestId).not.toBe(first.requestId); expect(confirmation).toHaveBeenCalledOnce();
    expect(confirmation).toHaveBeenCalledWith(next.plan, expect.any(AbortSignal), true);
    expect(runs.latest(conversationId)?.status).toBe("submitted");
    expect(core.listJobsByKind("generation")).toHaveLength(4);
    for (const original of oldJobs) expect(core.getJob(original.id)).toEqual(original);
    const repeated = core.listJobsByKind("generation").filter(job => job.parameters.directorRunKey === next.submission.requestId);
    expect(repeated).toHaveLength(2);
    for (const job of repeated) {
      expect(job.promptSnapshot).toBe(plan.manifest.prompt);
      expect(job.references.map(asset => asset.name)).toEqual(["second.png", "first.png"]);
      expect(job.parameters.modelName).toBe(plan.manifest.settings?.modelName);
    }
    expect((await runs.request(conversationId, next.plan.revision)).id).toBe(next.submission.id);
    // Simulate restart plus a lost IPC reply: the old intent still returns the exact batch.
    await runs.shutdown(); executor({ sleep }); runs.setConfirmation(confirmation);
    const replay = await runs.repeat(conversationId, plan.revision, first.id);
    expect(replay.submission.id).toBe(next.submission.id); expect(replay.plan).toEqual(next.plan);
    expect(confirmation).toHaveBeenCalledOnce(); expect(core.listJobsByKind("generation")).toHaveLength(4);
    const third = await runs.repeat(conversationId, next.plan.revision, next.submission.id); await runs.drain();
    expect(third.submission.id).not.toBe(next.submission.id); expect(confirmation).toHaveBeenCalledTimes(2);
    expect(core.listJobsByKind("generation")).toHaveLength(6); expect(fetch).not.toHaveBeenCalled();
  });
  it("cancelling a repeat neither advances the plan nor reserves an intent, and can be confirmed later", async () => {
    const plan = proposal(); const first = runs.start(conversationId, plan.revision, true); await runs.drain();
    runs.setConfirmation(async () => false);
    await expect(runs.repeat(conversationId, plan.revision, first.id)).rejects.toThrow("已取消生成");
    expect(store.generationPlan(conversationId)).toEqual(plan); expect(store.repeatedSubmission(first.id)).toBeNull();
    expect(core.listJobs()).toHaveLength(2);
    runs.setConfirmation(async () => true); await runs.repeat(conversationId, plan.revision, first.id); await runs.drain();
    expect(core.listJobs()).toHaveLength(4);
  });
  it("blocks concurrent repeat dialogs and accepts a new batch while the previous outputs are still rendering", async () => {
    const plan = proposal(); const first = runs.start(conversationId, plan.revision, true); await runs.drain();
    let approve!: (value: boolean) => void;
    const confirmation = vi.fn(() => new Promise<boolean>(resolve => { approve = resolve; })); runs.setConfirmation(confirmation);
    const requested = runs.repeat(conversationId, plan.revision, first.id);
    await vi.waitFor(() => expect(confirmation).toHaveBeenCalledOnce());
    await expect(runs.repeat(conversationId, plan.revision, first.id)).rejects.toThrow("正在处理原生成请求");
    expect(core.listJobsByKind("generation").every(job => job.status === "running")).toBe(true);
    approve(true); await requested; await runs.drain();
    expect(core.listJobs()).toHaveLength(4); expect(confirmation).toHaveBeenCalledOnce();
  });
  it.each(["plan", "model", "target", "file", "workbench", "permission", "owner"] as const)("rejects %s changes during repeat consent without advancing the plan or creating a batch", async change => {
    const plan = proposal(); const first = runs.start(conversationId, plan.revision, true); await runs.drain();
    let owner = true;
    runs.setConfirmation(async () => {
      if (change === "plan") plans.save(conversationId, { prompt: "更新的人工方案", count: 1, materials: [], settings: { mode: "text-to-video" } }, plan.revision);
      if (change === "model") store.ensureGenerationModels(conversationId);
      if (change === "target") store.update(conversationId, { targetRevision: 99 });
      if (change === "file") fs.appendFileSync(plan.sources[0].path, "changed");
      if (change === "workbench") core.updateProject(projectId, { prompt: "原生确认期间外部编辑" });
      if (change === "permission") workspace.grant(conversationId, { ...store.getConversation(conversationId).workspace!, platformUpload: false });
      if (change === "owner") owner = false;
      return true;
    });
    await expect(runs.repeat(conversationId, plan.revision, first.id, () => { if (!owner) throw Error("owner closed"); })).rejects.toThrow();
    expect(store.generationPlan(conversationId)?.revision).toBe(change === "plan" ? 2 : 1);
    expect(store.repeatedSubmission(first.id)).toBeNull(); expect(core.listJobs()).toHaveLength(2);
  });
  it("rolls back both revision and repeat intent when durable batch creation fails", async () => {
    const plan = proposal(); const first = runs.start(conversationId, plan.revision, true); await runs.drain();
    runs.setConfirmation(async () => true);
    const failure = vi.spyOn(store, "createSubmission").mockImplementation(() => { throw Error("synthetic storage failure"); });
    await expect(runs.repeat(conversationId, plan.revision, first.id)).rejects.toThrow("synthetic storage failure");
    expect(store.generationPlan(conversationId)).toEqual(plan); expect(store.repeatedSubmission(first.id)).toBeNull();
    expect(core.listJobs()).toHaveLength(2); failure.mockRestore();
    await runs.repeat(conversationId, plan.revision, first.id); await runs.drain(); expect(core.listJobs()).toHaveLength(4);
  });
  it.each(["incomplete", "wrong-target"])("permits a human-approved new batch after %s receipts without claiming or changing the old task", async failure => {
    const plan = proposal(); const first = runs.start(conversationId, plan.revision, true); await runs.drain();
    const confirmation = vi.fn(async () => true); runs.setConfirmation(confirmation);
    const other = store.create(projectId).conversation.id;
    await expect(runs.repeat(other, plan.revision, first.id)).rejects.toThrow("不属于");
    const job = core.listJobsByKind("generation")[0];
    core.updateJob(job.id, failure === "incomplete" ? { status: "needs-human", platformTaskId: `official-pending:${job.id}` }
      : { status: "running", platformTaskId: "chat:other-project:other-session:1" });
    const frozen = core.getJob(job.id);
    executor({ sleep: async () => core.listJobsByKind("generation").filter(value => value.status === "queued")
      .forEach(value => core.updateJob(value.id, { status: "running", platformTaskId: `official:new-${value.id}` })) });
    runs.setConfirmation(confirmation);
    const next = await runs.repeat(conversationId, plan.revision, first.id); await runs.drain();
    expect(next.submission.requestId).not.toBe(first.requestId); expect(next.plan.manifest).toEqual(plan.manifest);
    expect(confirmation).toHaveBeenCalledOnce(); expect(core.listJobs()).toHaveLength(4); expect(core.getJob(job.id)).toEqual(frozen);
    expect(runs.refresh(first.id).jobs.find(value => value.id === job.id)?.receiptConfirmed).not.toBe(true);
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
  it("coalesces double clicks and blocks only live shared-workbench submission, not stale old tasks", async () => {
    let release!: () => void; executor({ ensureAppReady: () => new Promise<void>(resolve => { release = resolve; }) });
    const plan = proposal(); const first = runs.start(conversationId, plan.revision, true);
    expect(runs.start(conversationId, plan.revision, true).id).toBe(first.id);
    const other = store.create(projectId).conversation.id;
    plans.save(other, { prompt: "another", count: 1, materials: [], settings: { mode: "text-to-video" } }, 0);
    expect(() => runs.start(other, 1, true)).toThrow("正在提交上一批");
    await Promise.resolve(); release(); await runs.drain(); expect(core.listJobsByKind("generation")).toHaveLength(2);
  });
  const terminalRejectedBatch = async () => {
    executor();
    const plan = proposal({ prompt: "旧的独立请求", count: 1, materials: [], settings: { mode: "text-to-video" } });
    const submission = runs.start(conversationId, plan.revision, true); await runs.drain();
    store.saveSubmission({ ...store.submission(submission.id).submission, status: "attention", successBoundary: null });
    const job = core.listJobsByKind("generation")[0];
    core.recordJobExecutionState(job.id, { executionEngine: "official-mcp", officialAttempt: { state: "sending", receiptRejected: true,
      returnedIdEvidence: { taskId: 2286845 }, returnedIds: { taskId: 2286845 }, body: { aspect: "21:9" } },
      officialReceiptInspection: { taskId: 2286845, status: "SUCCESS", checkedAt: new Date().toISOString(), receiptStillRejected: true,
        mismatches: [{ field: "aspect", label: "画面比例", expected: "21:9", returned: "3136x1344" }], optionMismatch: false, materialMismatch: false } },
    { status: "needs-human", platformTaskId: `official-pending:${job.id}`, errorCode: "OFFICIAL_SUBMISSION_UNKNOWN", errorMessage: "旧回执尚未通过" });
    runs.refresh(submission.id);
    executor({ sleep: async () => { for (const value of core.listJobsByKind("generation").filter(value => value.status === "queued")) core.updateJob(value.id, { status: "running", platformTaskId: `official:fixture-${value.id}` }); } });
    return { plan, submission, job: core.getJob(job.id) };
  };
  it("allows an independently native-approved new batch without a special old-task acknowledgement", async () => {
    const old = await terminalRejectedBatch();
    const plan = plans.save(conversationId, { prompt: "新的独立请求", count: 1, materials: [], settings: { mode: "text-to-video" } }, old.plan.revision);
    const confirm = vi.fn(async () => true); runs.setConfirmation(confirm);
    const next = await runs.request(conversationId, plan.revision); await runs.drain();
    expect(confirm).toHaveBeenCalledExactlyOnceWith(plan, expect.any(AbortSignal));
    expect(next.id).not.toBe(old.submission.id); expect(next.requestId).not.toBe(old.submission.requestId);
    expect(next.priorSubmissionConsent).toBeUndefined();
    expect(runs.latest(conversationId)?.status).toBe("submitted");
    expect(core.getJob(old.job.id)).toEqual(old.job); expect(store.submission(old.submission.id).plan).toEqual(old.plan);
    expect(runs.refresh(old.submission.id)).toMatchObject({ status: "attention", successBoundary: null });
    expect((await runs.request(conversationId, plan.revision)).id).toBe(next.id); expect(confirm).toHaveBeenCalledOnce();
    expect(core.listJobsByKind("generation")).toHaveLength(2); expect(fetch).not.toHaveBeenCalled();
  });
  it("cancelling standard generation confirmation keeps the new plan and old evidence without a new job", async () => {
    const old = await terminalRejectedBatch();
    const plan = plans.save(conversationId, { prompt: "新请求", count: 1, materials: [] }, old.plan.revision);
    runs.setConfirmation(async () => false);
    await expect(runs.request(conversationId, plan.revision)).rejects.toThrow("已取消生成");
    expect(store.generationPlan(conversationId)).toEqual(plan); expect(core.getJob(old.job.id)).toEqual(old.job);
    expect(core.listJobsByKind("generation")).toHaveLength(1);
  });
  it.each(["missing-inspection", "not-terminal", "wrong-id", "not-rejected", "bad-time"] as const)(
    "does not let %s old receipt evidence block a separately approved new batch", async change => {
      const old = await terminalRejectedBatch(), p = structuredClone(old.job.parameters);
      if (change === "missing-inspection") delete p.officialReceiptInspection;
      if (change === "not-terminal") p.officialReceiptInspection.status = "PROCESSING";
      if (change === "wrong-id") p.officialReceiptInspection.taskId = 999;
      if (change === "not-rejected") p.officialAttempt.receiptRejected = false;
      if (change === "bad-time") p.officialReceiptInspection.checkedAt = "not-a-date";
      core.recordJobExecutionState(old.job.id, { officialAttempt: p.officialAttempt, officialReceiptInspection: p.officialReceiptInspection ?? null });
      const frozen = core.getJob(old.job.id);
      const plan = plans.save(conversationId, { prompt: "明确新增的独立生成", count: 1, materials: [] }, old.plan.revision);
      const confirm = vi.fn(async () => true); runs.setConfirmation(confirm);
      const next = await runs.request(conversationId, plan.revision); await runs.drain();
      expect(next.requestId).not.toBe(old.submission.requestId); expect(confirm).toHaveBeenCalledOnce();
      expect(core.listJobsByKind("generation")).toHaveLength(2); expect(core.getJob(old.job.id)).toEqual(frozen);
    });
  it("does not invalidate an independently approved new batch when an old task status changes during the dialog", async () => {
    const old = await terminalRejectedBatch();
    const plan = plans.save(conversationId, { prompt: "新请求", count: 1, materials: [] }, old.plan.revision);
    runs.setConfirmation(async () => {
      core.recordJobExecutionState(old.job.id, { officialReceiptInspection: { ...old.job.parameters.officialReceiptInspection, status: "FAILED" } });
      return true;
    });
    const next = await runs.request(conversationId, plan.revision); await runs.drain();
    expect(next.requestId).not.toBe(old.submission.requestId); expect(core.listJobsByKind("generation")).toHaveLength(2);
    expect(core.getJob(old.job.id).parameters.officialReceiptInspection.status).toBe("FAILED");
  });
  it("never turns a request for the same original revision into a new batch or another approval", async () => {
    const old = await terminalRejectedBatch(), confirm = vi.fn(async () => true); runs.setConfirmation(confirm);
    expect((await runs.request(conversationId, old.plan.revision)).id).toBe(old.submission.id);
    expect(confirm).not.toHaveBeenCalled(); expect(core.getJob(old.job.id)).toEqual(old.job);
  });
  it("persists concrete not-ready preview reasons for both the AI result and execution card without submitting", async () => {
    const plan = proposal({ prompt: "@图2 不存在的参考图", count: 1, materials: [{ kind: "file", path: file("one-reference.png") }] });
    const initial = runs.start(conversationId, plan.revision, true);
    const result = await runs.wait(initial.id);
    expect(result).toMatchObject({ status: "failed", stage: "preparing", successBoundary: null, generationJobIds: [], authorizationJobIds: [] });
    expect(result.error).toContain("DIRECTOR_NOT_READY · 导演任务尚未达到提交条件");
    expect(result.error).toContain("提示词引用了不存在的编号：@图2");
    expect(store.submission(initial.id).submission.error).toBe(result.error);
    expect(events.some(event => event.error === result.error)).toBe(true);
    expect(core.listJobs()).toHaveLength(0); expect(fetch).not.toHaveBeenCalled();
  });
  it("permits a new batch in another creative conversation despite a stale pending task in the same project", async () => {
    const old = await terminalRejectedBatch(), other = store.create(projectId).conversation.id;
    const plan = plans.save(other, { prompt: "另一创作对话的新请求", count: 1, materials: [], settings: { mode: "text-to-video" } }, 0);
    expect(store.pendingSubmissions(projectId).map(value => value.id)).toContain(old.submission.id);
    const confirm = vi.fn(async () => true); runs.setConfirmation(confirm);
    const next = await runs.request(other, plan.revision); await runs.drain();
    expect(next.conversationId).toBe(other); expect(next.requestId).not.toBe(old.submission.requestId);
    expect(runs.latest(other)?.status).toBe("submitted"); expect(confirm).toHaveBeenCalledOnce();
    expect(core.getJob(old.job.id)).toEqual(old.job); expect(core.listJobsByKind("generation")).toHaveLength(2);
  });
  it.each(["prequeue-failure", "unknown-receipt"])("allows human regeneration of %s after reopening SQLite while replaying a lost new-batch reply idempotently", async failure => {
    const sleep = async () => { for (const job of core.listJobsByKind("generation").filter(item => item.status === "queued")) core.updateJob(job.id, { status: "running", platformTaskId: `official:new-${job.id}` }); };
    executor(failure === "prequeue-failure" ? { ensureAppReady: async () => { throw Error("fixture readiness failed"); } }
      : { sleep: async () => {
        for (const job of core.listJobsByKind("generation")) core.updateJob(job.id, { status: "running", platformTaskId: `official-pending:${job.id}` });
        // Deterministic lost-receipt boundary, not a 5ms scheduling race that
        // could expire before the synthetic worker ever sees the queued job.
        throw Error("fixture receipt wait interrupted");
      } });
    const plan = proposal({ prompt: "固定机位拍摄海浪", count: 1, materials: [], settings: { mode: "text-to-video" } });
    const first = runs.start(conversationId, plan.revision, true); await runs.drain();
    const previous = runs.latest(conversationId)!;
    expect(previous.status, previous.error ?? "").toBe(failure === "prequeue-failure" ? "failed" : "attention");
    const frozen = core.listJobsByKind("generation"), paths = core.paths;
    await runs.shutdown(); db.close(); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    store = new AiStore(db, codec); workspace = new AiWorkspaceService(store, db); plans = new AiGenerationPlanService(store, workspace, core);
    executor({ sleep }); const confirm = vi.fn(async () => true); runs.setConfirmation(confirm);
    const next = await runs.repeat(conversationId, plan.revision, first.id); await runs.drain();
    expect(next.submission.requestId).not.toBe(first.requestId); const completed = runs.latest(conversationId)!;
    expect(completed.status, completed.error ?? "").toBe("submitted");
    for (const job of frozen) expect(core.getJob(job.id)).toEqual(job);
    const replay = await runs.repeat(conversationId, plan.revision, first.id);
    expect(replay.submission.id).toBe(next.submission.id); expect(confirm).toHaveBeenCalledOnce();
    expect(core.listJobsByKind("generation")).toHaveLength(frozen.length + 1); expect(fetch).not.toHaveBeenCalled();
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
  async function stoppedOfficialDependencyBatch(count = 3) {
    let creates = 0;
    const transport = { reset: vi.fn(), callTool: vi.fn(async (name: string, args: Record<string, any> = {}) => {
      if (name === "get_current_context") return { active_context: { ...context, avp_session_id: "official-session" } };
      if (name === "blue_query_api_docs") return { data: { api_code: args.api_code,
        operation: args.api_code === "t2v_session_task_create" ? "create" : "query", request_schema: { type: "object", properties:
          args.api_code === "model_list" ? { select_tag_list: {} } : args.api_code === "task_detail" ? { project_id: {}, task_ids: {} } : properties } } };
      if (name === "blue_exec_api" && args.api_code === "model_list") return { data: { models: [model] } };
      if (name === "blue_exec_api" && args.api_code === "t2v_session_task_create") {
        creates++;
        return { data: { id: null, data: { base_task_id: 200 + creates, project_id: context.project_id,
          task_data: { input_params: creates === 1 ? {} : normalizedOfficialGenerationInput(args.body) } } } };
      }
      if (name === "blue_exec_api" && args.api_code === "task_detail") {
        const saved = core.listJobsByKind("generation").find(job => job.parameters.officialAttempt?.returnedIdEvidence?.taskId === args.body.task_ids[0])!;
        return { data: [{ task_id: args.body.task_ids[0], status: "RUNNING", input_params: normalizedOfficialGenerationInput(saved.parameters.officialAttempt.body) }] };
      }
      throw Error(`Unexpected synthetic continuation call: ${name}/${args.api_code}`);
    }) };
    const runtime = { available: vi.fn(async () => true), upload: vi.fn(), install: vi.fn() };
    const oauth = { store: { available: () => true, read: () => ({ clientId: "fixture-client" }) }, connecting: false };
    const official = new OfficialMcpService(core, oauth as any, runtime, transport, job => runs.assertJobAllowed(job));
    const worker = new JobWorker(core, official, job => runs.assertJobAllowed(job));
    executor({ sleep: async () => { await (worker as any).processQueue(); } });
    const plan = proposal({ count, prompt: "合成固定镜头海浪", materials: [], settings: { mode: "text-to-video", networkEnabled: false,
      smartBalance: true, duration: 5, resolution: "720p", videoFormat: "mp4" } });
    const first = runs.start(conversationId, plan.revision, true); await runs.drain();
    for (let index = 1; index < count; index++) await (worker as any).processQueue();
    const jobs = core.generationBatchForRequest(first.requestId)!.jobs;
    expect(jobs[0]).toMatchObject({ status: "needs-human", errorCode: "OFFICIAL_OPTION_READBACK_PENDING" });
    expect(jobs.slice(1).every(job => job.errorCode === "REUSE_SOURCE_UNAVAILABLE")).toBe(true);
    return { first, plan, jobs, worker, official, runtime, transport, creates: () => creates };
  }
  it("continues only the untouched dependency-paused N-1 takes after exact read-only recovery of the first receipt, with fresh execution ownership", async () => {
    const h = await stoppedOfficialDependencyBatch();
    try {
      expect(runs.latest(conversationId)).toMatchObject({ status: "attention", continuationCount: 0 });
      expect(() => runs.continuationToken(conversationId, h.first.id)).toThrow("不能自动重提");
      expect(h.creates()).toBe(1);
      await h.official.recoverKnownReceipt(h.jobs[0].id);
      const accepted = core.getJob(h.jobs[0].id);
      expect(accepted).toMatchObject({ status: "running", platformTaskId: "official:201" });
      expect(runs.latest(conversationId)).toMatchObject({ status: "attention", continuationCount: 2 });
      expect(() => runs.assertJobAllowed(core.getJob(h.jobs[1].id))).toThrow("授权执行已结束");
      await (h.worker as any).processQueue(); expect(h.creates()).toBe(1); // Merely recovering a receipt never resumes generation.
      const preview = runs.continuationToken(conversationId, h.first.id); expect(preview.count).toBe(2);
      runs.continue(conversationId, h.first.id, preview.token); await runs.drain();
      expect(runs.latest(conversationId)).toMatchObject({ id: h.first.id, requestId: h.first.requestId, status: "submitted", successBoundary: "heart-generating" });
      expect(h.creates()).toBe(3); expect(core.getJob(accepted.id)).toEqual(accepted);
      expect(core.generationBatchForRequest(h.first.requestId)!.jobs.map(job => job.id)).toEqual(h.jobs.map(job => job.id));
      expect(h.transport.callTool.mock.calls.filter(([name, args]) => name === "blue_exec_api" && args.api_code === "task_detail")).toHaveLength(1);
      expect(h.runtime.upload).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
    } finally { h.worker.stop(); await h.worker.drain(); }
  });
  it.each(["attempt", "receipt", "upload", "false-upload", "null-upload", "upload-copy", "task", "execution", "sent", "output", "output-url",
    "stage", "queued-status", "recovery", "last-code", "retry", "web-engine", "web-session", "first-take", "batch"] as const)(
    "never accepts a forged dependency-pause label with its own %s evidence or invalid worker markers", async change => {
      const h = await stoppedOfficialDependencyBatch(2);
      try {
        await h.official.recoverKnownReceipt(h.jobs[0].id);
        const waiting = h.jobs[1];
        if (change === "attempt") core.recordJobExecutionState(waiting.id, { officialAttempt: {} });
        if (change === "receipt") core.recordJobExecutionState(waiting.id, { officialReceipt: {} });
        if (change === "upload") core.recordJobExecutionState(waiting.id, { officialUploadPending: {} });
        if (change === "false-upload") core.recordJobExecutionState(waiting.id, { officialUploadPending: false });
        if (change === "null-upload") core.recordJobExecutionState(waiting.id, { officialUploadPending: null });
        if (change === "upload-copy") db.db.prepare("UPDATE jobs SET parameters_json=? WHERE id=?").run(
          JSON.stringify({ ...core.getJob(waiting.id).parameters, officialImageUploadCopies: [] }), waiting.id);
        if (change === "task") core.updateJob(waiting.id, { platformTaskId: `official-pending:${waiting.id}` });
        if (change === "execution") core.updateJob(waiting.id, { platformExecutionId: "999" });
        if (change === "sent") core.updateJob(waiting.id, { submittedAt: new Date().toISOString() });
        if (change === "output") core.updateJob(waiting.id, { outputPath: "retained-output.mp4" });
        if (change === "output-url") core.updateJob(waiting.id, { outputUrl: "https://media.example/retained.mp4" });
        if (change === "stage") core.updateJob(waiting.id, { automationStage: "submitting" });
        if (change === "queued-status") core.updateJob(waiting.id, { status: "queued" });
        if (change === "recovery") core.updateJob(waiting.id, { recoveryState: "scheduled" });
        if (change === "last-code") core.updateJob(waiting.id, { lastRecoveryCode: "OFFICIAL_SUBMISSION_UNKNOWN" });
        if (change === "retry") core.updateJob(waiting.id, { retryCount: 1 });
        if (["web-engine", "web-session", "first-take", "batch"].includes(change)) db.db.prepare("UPDATE jobs SET parameters_json=? WHERE id=?").run(
          JSON.stringify({ ...core.getJob(waiting.id).parameters, ...(change === "web-engine" ? { executionEngine: "web" }
            : change === "web-session" ? { webCompatibilitySession: { state: "creating" } } : change === "first-take" ? { takeNumber: 1 } : { batchId: "invalid" }) }), waiting.id);
        const before = core.getJob(waiting.id);
        expect(runs.latest(conversationId)?.continuationCount).toBe(0);
        expect(() => runs.continuationToken(conversationId, h.first.id)).toThrow();
        expect(core.getJob(waiting.id)).toEqual(before); expect(h.creates()).toBe(1); expect(fetch).not.toHaveBeenCalled();
      } finally { h.worker.stop(); await h.worker.drain(); }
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
  it("lets the unique current approved plan own an unsent shared portrait review, ignoring inactive historical observers", async () => {
    let release!: () => void; executor({ sleep: () => new Promise<void>(resolve => { release = resolve; }) });
    const plan = proposal({ count: 1, materials: [{ kind: "file", path: file("shared-person.mp4"), containsPerson: true }], prompt: "@视频1 人物" });
    const current = runs.start(conversationId, plan.revision, true);
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    const [review] = core.listJobsByKind("portrait-review"); expect(review.status).toBe("queued");
    for (let i = 0; i < 3; i++) {
      const previous = { ...current, id: `old-observer-${i}`, planId: `old-plan-${i}`, planRevision: 0, status: "attention" as const, authorizationJobIds: [review.id] };
      store.createSubmission(previous, { ...plan, id: previous.planId, revision: 0 }); store.linkSubmissionJobs(previous.id, [review.id]);
    }
    expect(store.submissionsForJob(review.id)).toHaveLength(4);
    expect(() => runs.assertJobAllowed(review)).not.toThrow();
    expect(() => runs.assertJobAllowed({ ...review, status: "submitting", parameters: { ...review.parameters, officialPortraitAttempt: { state: "sending", materialId: 101 } } })).not.toThrow();
    expect(() => runs.assertJobAllowed({ ...review, references: [{ ...review.references[0], sha256: "0".repeat(64) }] })).toThrow("当前方案明确授权的文件不一致");
    const active = (runs as any).active;
    const other = store.submission("old-observer-0").submission; store.saveSubmission({ ...other, status: "running" });
    active.set(other.id, { abort: new AbortController(), done: Promise.resolve() });
    expect(() => runs.assertJobAllowed(review)).toThrow("没有唯一的当前方案授权");
    active.delete(other.id); store.saveSubmission(other);
    expect(() => runs.assertJobAllowed(review)).not.toThrow();
    grant(false); expect(() => runs.assertJobAllowed(review)).toThrow("AI 生成授权已变化"); grant(true);
    core.updateJob(review.id, { status: "failed" }); release(); await runs.drain();
    expect(() => runs.assertJobAllowed(review)).toThrow("没有唯一的当前方案授权");
    expect(fetch).not.toHaveBeenCalled(); expect(core.listJobsByKind("generation")).toEqual([]);
  });
  it("does not requeue a historical unknown review or overwrite its rejection when generating a new batch after restart", async () => {
    const plan = proposal({ count: 1, materials: [{ kind: "file", path: file("unknown-person.mp4"), containsPerson: true }], prompt: "@视频1 人物" });
    const preparation = core.prepareDirectorRun(plan.manifest), original = core.authorizeReference(preparation.authorizationReferenceIds[0], projectId, true);
    core.recordJobExecutionState(original.id, { officialPortraitAttempt: { state: "sending", materialId: 101 } }, {
      status: "needs-human", platformTaskId: `official-portrait-pending:${original.id}`, errorCode: "OFFICIAL_MCP_REJECTED", errorMessage: "original registration rejection" });
    const before = core.getJob(original.id), eventCount = core.listJobEvents(original.id).length;
    const currentPlan = plans.save(conversationId, { prompt: plan.manifest.prompt, count: 1, materials: plan.manifest.materials, settings: plan.manifest.settings }, plan.revision);
    runs.start(conversationId, currentPlan.revision, true); await runs.drain();
    expect(runs.latest(conversationId)).toMatchObject({ status: "attention", error: expect.stringContaining("上次人像注册尚无可核验的正式审核回执"), authorizationJobIds: [original.id] });
    expect(core.getJob(original.id)).toEqual(before); expect(core.listJobEvents(original.id)).toHaveLength(eventCount);
    expect(() => runs.assertJobAllowed(before)).toThrow("正式审核回执");
    expect(core.listJobsByKind("portrait-review")).toHaveLength(1); expect(core.listJobsByKind("generation")).toEqual([]); expect(fetch).not.toHaveBeenCalled();
  });
  it("worker rechecks upload permission and never auto-recovers a revoked grant", async () => {
    let release!: () => void; executor({ sleep: () => new Promise<void>(resolve => { release = resolve; }) });
    const plan = proposal(); runs.start(conversationId, plan.revision, true);
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    grant(false);
    const official = { submitIfSupported: vi.fn(), inspect: vi.fn() }; const advisor = { advise: vi.fn() };
    const worker = new JobWorker(core, official, job => runs.assertJobAllowed(job));
    await (worker as any).processQueue();
    expect(official.submitIfSupported).not.toHaveBeenCalled(); expect(advisor.advise).not.toHaveBeenCalled();
    expect(core.listJobsByKind("generation").some(job => job.status === "needs-human" && job.lastRecoveryCode === "AI_SUBMISSION_PERMISSION_CHANGED")).toBe(true);
    release(); await runs.drain(); expect(runs.latest(conversationId)?.status).toBe("attention");
  });
  it("shutdown releases the waiting owner but preserves original queued jobs; a fresh process cannot dispatch them", async () => {
    let sleeping = false;
    executor({ sleep: async () => { sleeping = true; await new Promise(resolve => setTimeout(resolve, 2)); } });
    const plan = proposal(); runs.start(conversationId, plan.revision, true);
    await vi.waitFor(() => expect(sleeping).toBe(true));
    await runs.shutdown(); const jobs = core.listJobsByKind("generation"); expect(jobs).toHaveLength(2);
    expect(runs.latest(conversationId)?.status).toBe("attention");
    executor(); expect(() => runs.assertJobAllowed(jobs[0])).toThrow("APP 已重启");
    expect(runs.start(conversationId, plan.revision, true).generationJobIds).toHaveLength(2); expect(core.listJobsByKind("generation")).toHaveLength(2);
  });
  it.each(["text", "auto-portrait-audit", "portrait-replacement", "native-upload-consent"] as const)("runs the real shared worker purely through official preflight: %s, without model calls or result polling", async route => {
    let creates = 0;
    const transport = { reset: vi.fn(), callTool: vi.fn(async (name: string, args: Record<string, any> = {}) => {
      if (name === "get_current_context") return { active_context: { ...context, avp_session_id: "official-session" } };
      if (name === "blue_query_api_docs" && args.api_code === "material_detail") return { data: materialDetailDoc() };
      if (name === "blue_exec_api" && args.api_code === "material_detail") return materialDetailResult(args.body.material_id, "image");
      if (name === "create_runtime_lease") return { runtime_endpoint: "https://www.blueaivideo.com/runtime", runtime_lease: "synthetic-lease" };
      if (name === "blue_query_api_docs") return { data: { api_code: args.api_code, operation: args.api_code === "t2v_session_task_create" ? "create" : "query", request_schema: { properties: args.api_code === "model_list" ? { select_tag_list: {} } : args.api_code === "t2v_session_task_create" ? properties : {} } } };
      if (name === "blue_exec_api" && args.api_code === "model_list") return { data: { models: [model] } };
      if (name === "blue_exec_api" && args.api_code === "t2v_session_task_create") { creates++; return { data: { id: null, data: {
        base_task_id: 200 + creates, project_id: context.project_id, avp_session_id: "official-session",
        task_data: { input_params: normalizedOfficialGenerationInput(args.body) },
        ...(route !== "text" ? { auto_portrait_audit: { enabled: args.body.auto_portrait_audit } } : {}) } } }; }
      throw new Error(`Unexpected fixture call: ${name} ${args.api_code}`);
    }) };
    const oauth = { store: { available: () => true, read: () => ({ clientId: "fixture-client" }) }, connecting: false, accessToken: vi.fn() };
    let uploaded = 41;
    const runtime = { available: vi.fn(async () => true), upload: vi.fn(async () => ++uploaded), install: vi.fn() };
    const official = new OfficialMcpService(core, oauth as any, runtime, transport, job => runs.assertJobAllowed(job));
    const createWebSession = vi.fn(async () => "https://blueaivideo.com/agentlab?tab=generation&projectId=remote-project&sessionId=owned-web-session");
    const web = { submitGeneration: vi.fn() };
    const worker = new JobWorker(core, official, job => runs.assertJobAllowed(job));
    executor({ sleep: async () => { await (worker as any).processQueue(); } });
    let plan = proposal({ prompt: route === "text" ? "固定镜头海浪" : "@图1 人物挥手", materials: route === "text" ? [] : [{ kind: "file", path: file("person-image.png"), containsPerson: true }],
      settings: { mode: route === "text" ? "text-to-video" : "reference-to-video", smartBalance: true, networkEnabled: false, duration: 5, resolution: "720p", videoFormat: "mp4" } });
    let originalPortrait: unknown;
    if (route === "portrait-replacement") {
      const [portrait] = core.syncPlatformPortraits([{ id: "replaced-portrait", officialPortraitId: "portrait-old", displayName: "旧授权人物", workspaceId: "team", mediaKind: "image",
        previewUrl: "https://media.bluemediacdn.com/old.png", platformAssetId: "old-asset", available: true, lastSeenAt: new Date().toISOString() }]);
      const scene = file("scene.png"), prop = file("prop.png"), replacement = file("replacement-person.png");
      plan = proposal({ prompt: "@图1 人物，@图2 场景，@图3 道具", materials: [{ kind: "platform-portrait", portraitId: portrait.id }, { kind: "file", path: scene }, { kind: "file", path: prop }], settings: plan.manifest.settings });
      originalPortrait = structuredClone(core.listPlatformPortraits("team"));
      // Matches the human editor's explicit local replacement + reorder. The
      // previous cloud portrait must never survive in the queued snapshot.
      plan = proposal({ prompt: "@图1 道具，@图2 新人物，@图3 场景", materials: [{ kind: "file", path: prop }, { kind: "file", path: replacement }, { kind: "file", path: scene }], settings: plan.manifest.settings });
      plan = plans.confirmReferences(conversationId, plan.revision);
    }
    if (route === "native-upload-consent") { grant(false); runs.setConfirmation(async () => true); await runs.request(conversationId, plan.revision); }
    else runs.start(conversationId, plan.revision, true);
    await runs.drain(); const result = runs.latest(conversationId)!;
    expect(result.status, JSON.stringify(result)).toBe("submitted"); expect(result.jobs).toHaveLength(2);
    expect(creates).toBe(2); expect(web.submitGeneration).not.toHaveBeenCalled();
    expect(createWebSession).not.toHaveBeenCalled();
    expect(core.getProject(projectId).platformUrl).toBe(plan.target.platformUrl);
    expect(result.jobs.every(job => job.receiptTarget?.association === "pro-local" && job.receiptTarget.status === "matched")).toBe(true);
    expect(result.jobs.every(job => job.engine === "official-mcp")).toBe(true);
    expect(result.authorizationJobIds).toEqual([]);
    if (route !== "text") {
      const calls = transport.callTool.mock.calls.filter(([, args]) => args?.api_code === "t2v_session_task_create" && args.body);
      expect(calls).toHaveLength(2);
      const expectedIds = route === "portrait-replacement" ? [42, 43, 44] : [42];
      for (const [, args] of calls) expect(args.body).toMatchObject({ prompt: plan.manifest.prompt, auto_portrait_audit: true, image: expectedIds.map(material_id => ({ material_id })) });
      if (route === "portrait-replacement") {
        expect(core.listPlatformPortraits("team")).toEqual(originalPortrait);
        for (const job of core.listJobsByKind("generation")) {
          expect(job.parameters.platformPortraits).toEqual([]);
          expect((job.parameters.materialOrder as string[]).map(key => job.references.find(reference => key === `reference:${reference.id}`)?.name))
            .toEqual(["prop.png", "replacement-person.png", "scene.png"]);
        }
      }
    }
    expect(transport.callTool.mock.calls.some(([, args]) => args?.api_code === "task_status")).toBe(false);
    expect(runtime.upload).toHaveBeenCalledTimes(route === "text" ? 0 : route === "portrait-replacement" ? 3 : 1); expect(fetch).not.toHaveBeenCalled();
  });
});
