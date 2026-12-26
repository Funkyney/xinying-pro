import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import { AiGenerationPlanService } from "../src/main/ai/generation-plan";
import { AiGenerationSubmissionService } from "../src/main/ai/generation-submission";
import { AiChatGenerationResults } from "../src/main/ai/chat-generation-results";
import type { AiGenerationSubmission, AiMessage } from "../src/shared/ai-contracts";
import { resultEditLocks } from "../src/main/result-edit-locks";
import { conversationMedia } from "../src/main/ai/conversation-media";
import sharp from "sharp";
import { replaceDynamicModelProfiles } from "../src/shared/model-profiles";
import { inspectGenerationModelCatalog } from "../src/main/official-mcp/generation-model-adapter";
import { planOfficialJob } from "../src/main/official-mcp/plan";
import { assertNativeImageConstraints } from "../src/main/official-mcp/image-constraints";
import { OFFICIAL_IMAGE_UPSCALE_VARIANT } from "../src/main/official-mcp/image-upscale";
import { resolutionReverificationHash, syntheticResolutionReverifiedJob } from "./helpers/official-resolution-reverification";

describe("durable chat generation results → shared result library (no network)", () => {
  let root: string, db: XinyingDatabase, core: XinyingService, store: AiStore, workspace: AiWorkspaceService;
  let plans: AiGenerationPlanService, runs: AiGenerationSubmissionService, cards: AiChatGenerationResults;
  let conversationId: string, projectId: string, submission: AiGenerationSubmission, emitted: AiMessage[];
  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-chat-results-"));
    const paths = createAppPaths(path.join(root, "app")); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    const project = core.createProject({ name: "生图隔离项目", platformWorkspaceId: "team", platformProjectId: "catalog",
      platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=session" }); projectId = project.id;
    store = new AiStore(db, { available: () => false, encrypt: x => x, decrypt: x => x }); conversationId = store.create(projectId).conversation.id;
    workspace = new AiWorkspaceService(store, db); workspace.grant(conversationId, { root, mode: "read-only", cloudAnalysis: true, platformUpload: false });
    store.update(conversationId, { draft: "保留下一条消息" });
    plans = new AiGenerationPlanService(store, workspace, core); emitted = [];
    cards = new AiChatGenerationResults(store, core, message => emitted.push(message));
    runs = new AiGenerationSubmissionService(store, workspace, plans, core, { ensureAppReady: async () => ({ ready: true }), timeoutMs: 1000,
      sleep: async () => { for (const [index, job] of core.listJobsByKind("generation").entries()) core.recordJobExecutionState(job.id,
        { executionEngine: "official-mcp", officialReceipt: { taskId: index + 1, projectId: "remote", contextSessionId: "session", conversationScope: "pro-local" } },
        { status: "running", platformTaskId: `official:${index + 1}` }); } }, value => cards.observe(value));
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("No live API/platform access in this fixture"); }));
    const plan = plans.save(conversationId, { prompt: "一张春日海边的图片", count: 1, materials: [], settings: { mode: "image-generation", modelName: "GPT Image 2.5 Sunburst", resolution: "2K", networkEnabled: false, smartBalance: false } }, 0);
    submission = runs.start(conversationId, plan.revision, true); await runs.drain(); submission = runs.latest(conversationId)!;
  });
  afterEach(async () => { cards.close(); await runs.shutdown(); await core.shutdownResultEdits(); await workspace.drainPending(); db.close(); replaceDynamicModelProfiles(null, []); vi.unstubAllGlobals(); vi.restoreAllMocks();
    if (path.dirname(root) === os.tmpdir() && path.basename(root).startsWith("xinying-chat-results-")) fs.rmSync(root, { recursive: true, force: true }); });
  const complete = async (urls = ["https://media.bluemediacdn.com/original-image.png"]) => {
    const job = core.getJob(submission.generationJobIds[0]);
    core.recordJobExecutionState(job.id, { officialOutputs: urls.map(url => ({ url, mediaKind: "image" })) });
    core.updateJob(job.id, { status: "completed", outputUrl: urls[0], completedAt: new Date().toISOString() });
    await Promise.resolve(); return core.getJob(job.id);
  };
  const resolutionReverifiedCheckpoint = (jobId = submission.generationJobIds[0]) => {
    const original = core.getJob(jobId);
    const synthetic = syntheticResolutionReverifiedJob({ ...original, parameters: { ...original.parameters,
      officialAttempt: { state: "accepted", projectId: "remote", sessionId: "session", contextRef: "PRIVATE_CONTEXT_REFERENCE",
        actor: resolutionReverificationHash("PRIVATE_CLIENT_IDENTITY"), body: { model_variant: "synthetic-chat-resolution-model", prompt: original.promptSnapshot } } } });
    const historicalInspection = { taskId: (synthetic.parameters.officialReceipt as any).taskId, status: "SUCCESS", checkedAt: "2026-12-25T00:00:00.000Z",
      receiptStillRejected: true as const, mismatches: [{ field: "resolution", label: "分辨率", expected: "4K", returned: "4k" }],
      optionMismatch: false, materialMismatch: false };
    return core.recordJobExecutionState(original.id, { officialAttempt: synthetic.parameters.officialAttempt,
      officialReceipt: synthetic.parameters.officialReceipt, officialReceiptInspection: historicalInspection },
    { status: "running", errorCode: null, errorMessage: null, requiresHumanReason: null });
  };
  const acceptedImages = async () => {
    const job = await complete(["https://media.bluemediacdn.com/one.png", "https://media.bluemediacdn.com/two.png"]);
    core.recordJobExecutionState(job.id, { officialAttempt: { state: "accepted", actor: "fixture-actor", projectId: "remote", sessionId: "session" } });
    return store.message(conversationId, submission.id).generationDelivery!.results.map(item => item.id);
  };
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jSvUAAAAASUVORK5CYII=", "base64");
  const staleAttentionBatch = async () => {
    const current = store.generationPlan(conversationId)!;
    const plan = plans.save(conversationId, { prompt: current.manifest.prompt, count: 2, materials: current.manifest.materials,
      settings: current.manifest.settings }, current.revision);
    const started = runs.start(conversationId, plan.revision, true); await runs.drain(); submission = store.submission(started.id).submission;
    const stale: AiGenerationSubmission = { ...submission, status: "attention", stage: "finished", successBoundary: null,
      error: "历史 CREATE 回显尚待核对", updatedAt: "2026-12-25T00:00:00.000Z" };
    store.saveSubmission(stale); cards.observe(stale);
    expect(store.message(conversationId, stale.id).generationDelivery!.status).toBe("attention");
    // Preserve the old attention card while the synthetic job checkpoints are
    // changed; hydration must derive its new view without rewriting history.
    cards.close();
    const jobs = stale.generationJobIds.map(id => resolutionReverifiedCheckpoint(id));
    return { stale, jobs };
  };
  const syntheticAuthorization = () => {
    const file = path.join(root, "synthetic-authorization.png"); fs.writeFileSync(file, png);
    const portrait = core.addPortraits([file], true)[0]; return core.submitPortraitReview(portrait.id, projectId);
  };
  const importRows = () => db.db.prepare("SELECT * FROM result_reuse_imports").all();
  const quickSource = async () => {
    const [resultId] = await acceptedImages(), file = path.join(root, "quick-original.png"); fs.writeFileSync(file, png);
    db.db.prepare("UPDATE platform_results SET output_path = ? WHERE id = ?").run(file, resultId);
    const input = { requestId: randomUUID(), prompt: "@图1 衣服改为西装，人物和背景保持不变", modelName: "GPT Image 2.5 Sunburst", aspectRatio: "1:1", resolution: "2K" };
    return { resultId, input };
  };
  const activateUpscale = () => {
    const fixture = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "fixtures/official-generation-model-update-20261223.json"), "utf8"));
    const row = fixture.models.find((item: any) => item.model_variant === OFFICIAL_IMAGE_UPSCALE_VARIANT);
    const catalog = fixture.catalog.find((item: any) => item.id === OFFICIAL_IMAGE_UPSCALE_VARIANT);
    const model = { ...row, __catalog: { id: catalog.id, use: catalog.use, access: catalog.access, category: catalog.category } };
    const profile = inspectGenerationModelCatalog([model], fixture.createDocument)[0].profile!;
    replaceDynamicModelProfiles("a".repeat(64), [profile], { projectId: "remote", sessionId: "session" });
    return { model, profile, properties: fixture.createDocument.request_schema.properties };
  };
  it("quick-upscales only the confirmed actual original with no prompt and no creative parameter substitution", async () => {
    const { resultId, input } = await quickSource(), { model, profile, properties } = activateUpscale();
    await sharp({ create: { width: 64, height: 64, channels: 3, background: "#808080" } }).png().toFile(core.getResult(resultId).outputPath!);
    const inspect = vi.fn(async (job: import("../src/shared/contracts").Job) => {
      const plan = planOfficialJob(job, { context_ref: "offline", project_id: "remote", avp_session_id: "session", mode: "capability" }, [model], properties);
      expect(plan.supported).toBe(true); if (plan.supported) expect(plan.body).not.toHaveProperty("prompt");
      await assertNativeImageConstraints(job.references, model, () => {}, job.parameters.resolution);
    });
    cards.configureImageEditPreflight(inspect);
    const value = { ...input, prompt: "", modelName: profile.name };
    await expect(cards.quickEdit(conversationId, submission.id, resultId, value, async () => true, () => {})).resolves.toMatchObject({ submitted: true });
    const task = core.listJobs().find(item => item.parameters.reuseResultId === resultId)!;
    expect(task.promptSnapshot).toBe(""); expect(task.references).toHaveLength(1); expect(inspect).toHaveBeenCalledOnce();
    expect(fetch).not.toHaveBeenCalled();
  });
  it("rejects nonempty clothing edits and another scope's empty-prompt upscale before importing or enqueueing", async () => {
    const { resultId, input } = await quickSource(), { profile } = activateUpscale();
    const preflight = vi.fn(async () => {}); cards.configureImageEditPreflight(preflight);
    await expect(cards.quickEdit(conversationId, submission.id, resultId, { ...input, modelName: profile.name }, async () => true, () => {})).rejects.toThrow("不接受换衣");
    replaceDynamicModelProfiles("b".repeat(64), [profile], { projectId: "other", sessionId: "session" });
    await expect(cards.quickEdit(conversationId, submission.id, resultId, { ...input, prompt: "", modelName: profile.name }, async () => true, () => {})).rejects.toThrow("当前项目与对话");
    expect(preflight).not.toHaveBeenCalled(); expect(importRows()).toEqual([]); expect(core.listJobs()).toHaveLength(1); expect(fetch).not.toHaveBeenCalled();
  });
  it("journals full editor batches and collects all their outputs in this conversation, preserving drafts and the workbench", async () => {
    const [resultId] = await acceptedImages(), initial = cards.editSource(conversationId, submission.id, resultId).initial;
    const input = { ...initial, requestId: randomUUID(), count: 2, prompt: "重新编辑后的图片" }, confirm = vi.fn(async () => true);
    const before = { conversation: store.getConversation(conversationId), plan: store.generationPlan(conversationId), project: core.getProject(projectId) };
    const batch = await cards.reedit(conversationId, submission.id, resultId, input, confirm, () => {});
    expect(batch.count).toBe(2); expect(batch.jobs).toHaveLength(2); expect(confirm).toHaveBeenCalledOnce();
    expect(cards.reeditState(conversationId, submission.id, resultId, input.requestId)).toMatchObject({ batch: { count: 2 }, pending: false });
    expect((await cards.reedit(conversationId, submission.id, resultId, input, confirm, () => {})).batchId).toBe(batch.batchId);
    expect(confirm).toHaveBeenCalledOnce();
    await expect(cards.reedit(conversationId, submission.id, resultId, { ...input, prompt: "同编号不同提示词" }, confirm, () => {})).rejects.toThrow("方案已变化");
    for (const [index, job] of batch.jobs.entries()) core.recordJobExecutionState(job.id, {
      officialAttempt: { state: "accepted", actor: "fixture", projectId: "remote", sessionId: "session" },
      officialReceipt: { taskId: 301 + index, projectId: "remote", contextSessionId: "session", conversationScope: "pro-local" },
      officialOutputs: [{ url: `https://media.bluemediacdn.com/full-edit-${index}.png`, mediaKind: "image" }],
    }, { status: "completed", platformTaskId: `official:${301 + index}`, outputUrl: `https://media.bluemediacdn.com/full-edit-${index}.png` });
    await Promise.resolve();
    const delivered = store.message(conversationId, input.requestId).generationDelivery!;
    expect(delivered.status).toBe("completed"); expect(delivered.results).toHaveLength(2);
    const gallery = conversationMedia(store, conversationId, {}, (submissionId, id) => cards.result(conversationId, submissionId, id));
    expect(gallery.items.filter(item => item.submissionId === input.requestId)).toHaveLength(2); expect(gallery.items.every(item => item.canReedit)).toBe(true);
    expect(store.getConversation(conversationId)).toEqual(before.conversation); expect(store.generationPlan(conversationId)).toEqual(before.plan); expect(core.getProject(projectId)).toEqual(before.project);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("does not journal cancelled full edits, foreign chats, or a changed confirmation window", async () => {
    const [resultId] = await acceptedImages(), initial = cards.editSource(conversationId, submission.id, resultId).initial;
    const input = { ...initial, requestId: randomUUID() };
    await expect(cards.reedit(conversationId, submission.id, resultId, input, async () => false, () => {})).rejects.toThrow("已取消");
    expect(store.imageEditMessage(input.requestId)).toBeNull();
    await expect(cards.reedit(store.create(projectId).conversation.id, submission.id, resultId, input, async () => true, () => {})).rejects.toThrow("不属于");
    let alive = true;
    await expect(cards.reedit(conversationId, submission.id, resultId, input, async () => { alive = false; return true; }, () => { if (!alive) throw Error("window changed"); })).rejects.toThrow("window changed");
    expect(store.imageEditMessage(input.requestId)).toBeNull(); expect(core.listJobs()).toHaveLength(1);
  });
  it("separates a generated video's playable original from its JPEG poster", async () => {
    const plan = plans.save(conversationId, { prompt: "视频", count: 1, materials: [], settings: { mode: "text-to-video", modelName: "Seedance 2.5 全能参考", duration: 5, resolution: "720p" } }, 1);
    const run = runs.start(conversationId, plan.revision, true); await runs.drain();
    const job = core.generationBatchForRequest(run.requestId)!.jobs[0];
    core.recordJobExecutionState(job.id, { officialOutputs: [{ url: "https://media.bluemediacdn.com/original.mp4", mediaKind: "video" }] }, { status: "completed", outputUrl: "https://media.bluemediacdn.com/original.mp4" });
    await Promise.resolve();
    const delivered = store.message(conversationId, run.id).generationDelivery!.results[0];
    // A later official-library sync may add a JPEG cover to this owned result.
    db.db.prepare("UPDATE platform_results SET preview_url = ? WHERE id = ?").run("https://media.bluemediacdn.com/poster.jpg", delivered.id);
    expect(cards.result(conversationId, run.id, delivered.id)).toMatchObject({ previewUrl: "https://media.bluemediacdn.com/original.mp4", posterUrl: "https://media.bluemediacdn.com/poster.jpg", canDownload: true });
    expect(conversationMedia(store, conversationId, { kind: "video" }, (submissionId, resultId) => cards.result(conversationId, submissionId, resultId)).items).toHaveLength(1);
  });
  it("quick-edits only the selected original and delivers new results to chat/library without changing the current plan", async () => {
    const { resultId, input } = await quickSource(), inspect = vi.fn(async () => {}), confirm = vi.fn(async () => true);
    cards.configureImageEditPreflight(inspect);
    const before = { project: core.getProject(projectId), conversation: store.getConversation(conversationId), plan: store.generationPlan(conversationId), source: core.getResult(resultId) };
    expect(await cards.quickEdit(conversationId, submission.id, resultId, input, confirm, () => {})).toMatchObject({ submitted: true, deliveryId: input.requestId });
    const task = core.listJobs().find(item => item.parameters.reuseResultId === resultId)!;
    expect(task.references).toHaveLength(1); expect(fs.readFileSync(task.references[0].filePath)).toEqual(png);
    // GPT image references use that image model's own moderation; selecting
    // it must not inherit the original Seedance workbench's portrait toggle.
    expect(task.promptSnapshot).toBe(input.prompt); expect(task.parameters).toMatchObject({ modelName: input.modelName, mode: "image-generation", autoPortraitAudit: false, networkEnabled: false });
    expect(task.parameters).not.toHaveProperty("officialReceipt"); expect(store.submissionsForJob(task.id)).toEqual([]);
    expect(inspect).toHaveBeenCalledOnce(); expect(confirm).toHaveBeenCalledOnce(); expect(fetch).not.toHaveBeenCalled();
    expect(core.getProject(projectId)).toEqual(before.project); expect(store.getConversation(conversationId)).toEqual(before.conversation);
    expect(store.generationPlan(conversationId)).toEqual(before.plan); expect(core.getResult(resultId)).toMatchObject({ outputUrl: before.source.outputUrl, outputPath: before.source.outputPath });
    core.recordJobExecutionState(task.id, { officialAttempt: { state: "accepted", actor: "fixture-actor", projectId: "remote", sessionId: "session" },
      officialReceipt: { taskId: 100, projectId: "remote", contextSessionId: "session", conversationScope: "pro-local" },
      officialOutputs: [{ url: "https://media.bluemediacdn.com/quick-edit.png", mediaKind: "image" }] }, { status: "completed", platformTaskId: "official:100", outputUrl: "https://media.bluemediacdn.com/quick-edit.png" });
    await Promise.resolve();
    const message = store.message(conversationId, input.requestId), delivered = message.generationDelivery!.results;
    expect(message.text).toContain(input.prompt); expect(message.generationDelivery?.status).toBe("completed"); expect(delivered).toHaveLength(1);
    expect(cards.result(conversationId, input.requestId, delivered[0].id)).toMatchObject({ mediaKind: "image", canReedit: true, canDownload: true });
    expect(core.listResults(projectId).some(item => item.id === delivered[0].id)).toBe(true);
    expect(() => cards.result(conversationId, input.requestId, resultId)).toThrow("不存在");
    cards.close(); cards = new AiChatGenerationResults(store, core, message => emitted.push(message)); cards.hydrate(conversationId);
    expect(store.message(conversationId, input.requestId)).toEqual(message);
    expect(cards.quickEditState(conversationId, submission.id, resultId, input.requestId)).toMatchObject({ submitted: true });
    expect(core.listJobs()).toHaveLength(2);
  });
  it("preserves an actual official model rejection before dialog or enqueue, preserving all user data", async () => {
    const { resultId, input } = await quickSource(), confirm = vi.fn(async () => true);
    cards.configureImageEditPreflight(async candidate => { expect(candidate.parameters.mode).toBe("image-generation"); throw Error("官方图片模型不支持此参考图规格"); });
    const before = { chat: store.getConversation(conversationId), jobs: core.listJobs(), plan: store.generationPlan(conversationId) };
    await expect(cards.quickEdit(conversationId, submission.id, resultId, input, confirm, () => {})).rejects.toThrow("参考图规格");
    expect(confirm).not.toHaveBeenCalled(); expect(core.listJobs()).toEqual(before.jobs);
    expect(store.getConversation(conversationId)).toEqual(before.chat); expect(store.generationPlan(conversationId)).toEqual(before.plan);
    expect(store.imageEditMessage(input.requestId)).toBeNull(); expect(resultEditLocks(core).has(resultId)).toBe(false);
  });
  it("keeps cancellations local and serializes double clicks while the native confirmation is open", async () => {
    const { resultId, input } = await quickSource(); cards.configureImageEditPreflight(async () => {});
    let release!: (allowed: boolean) => void, entered!: () => void;
    const began = new Promise<void>(resolve => { entered = resolve; });
    const first = cards.quickEdit(conversationId, submission.id, resultId, input, async () => { entered(); return new Promise<boolean>(resolve => { release = resolve; }); }, () => {});
    await began;
    expect(cards.quickEditState(conversationId, submission.id, resultId, input.requestId)).toMatchObject({ pending: true, submitted: false });
    await expect(cards.quickEdit(conversationId, submission.id, resultId, input, async () => true, () => {})).rejects.toThrow("等待");
    release(false); expect(await first).toMatchObject({ submitted: false }); expect(core.listJobs()).toHaveLength(1); expect(store.imageEditMessage(input.requestId)).toBeNull();
  });
  it("deduplicates a lost response, refuses changed payloads, and permits explicit experiments with a new request", async () => {
    const { resultId, input } = await quickSource(), confirm = vi.fn(async () => true); cards.configureImageEditPreflight(async () => {});
    await cards.quickEdit(conversationId, submission.id, resultId, input, confirm, () => {});
    const original = core.listJobs().length;
    await cards.quickEdit(conversationId, submission.id, resultId, input, confirm, () => {});
    expect(core.listJobs()).toHaveLength(original); expect(confirm).toHaveBeenCalledOnce();
    await expect(cards.quickEdit(conversationId, submission.id, resultId, { ...input, prompt: "改为白色西装" }, confirm, () => {})).rejects.toThrow("其他修改要求");
    await expect(cards.quickEdit(store.create(projectId).conversation.id, submission.id, resultId, input, confirm, () => {})).rejects.toThrow("不属于");
    await cards.quickEdit(conversationId, submission.id, resultId, { ...input, requestId: randomUUID(), modelName: "Nanobanana 2.1 稳定版" }, confirm, () => {});
    expect(core.listJobs()).toHaveLength(original + 1); expect(confirm).toHaveBeenCalledTimes(2);
  });
  it("journals before enqueue and never auto-resubmits an interrupted prepared journal", async () => {
    const { resultId, input } = await quickSource(); cards.configureImageEditPreflight(async () => {});
    const enqueue = vi.spyOn(core, "submitResultReuse").mockImplementationOnce(() => { throw Error("synthetic disk failure"); });
    await expect(cards.quickEdit(conversationId, submission.id, resultId, input, async () => true, () => {})).rejects.toThrow("disk failure");
    expect(store.imageEditMessage(input.requestId)?.imageEdit?.phase).toBe("prepared");
    cards.hydrate(conversationId); cards.hydrate(conversationId);
    expect(enqueue).toHaveBeenCalledOnce(); expect(core.listJobs()).toHaveLength(1);
    expect(cards.quickEditState(conversationId, submission.id, resultId, input.requestId)).toMatchObject({ pending: false, submitted: false });
  });
  it("rechecks source and window after confirmation and does not enqueue if either changed", async () => {
    const { resultId, input } = await quickSource(); cards.configureImageEditPreflight(async () => {});
    let alive = true;
    await expect(cards.quickEdit(conversationId, submission.id, resultId, input, async () => { alive = false; return true; }, () => { if (!alive) throw Error("window changed"); })).rejects.toThrow("window changed");
    expect(core.listJobs()).toHaveLength(1); expect(store.imageEditMessage(input.requestId)).toBeNull();
  });
  it("never mistakes a private reference imported for full re-edit for the selected output original", async () => {
    const { resultId, input } = await quickSource(); cards.configureImageEditPreflight(async () => {});
    const file = path.join(root, "different.png"); fs.writeFileSync(file, png);
    await core.importResultEditReferences(resultId, input.requestId, [file]);
    await expect(cards.quickEdit(conversationId, submission.id, resultId, input, async () => true, () => {})).rejects.toThrow("其他参考图");
    expect(core.listJobs()).toHaveLength(1);
  });
  it("adds the exact sibling original to private edit storage without mutating chat, workbench or original results", async () => {
    const [target, sibling] = await acceptedImages(), request = randomUUID();
    const before = { source: core.getResult(sibling), project: core.getProject(projectId), conversation: store.getConversation(conversationId), jobs: core.listJobs(), plan: store.generationPlan(conversationId) };
    const fetchOriginal = vi.fn(async (_url: unknown, _init?: RequestInit) => new Response(png, { headers: { "content-type": "image/png" } })); vi.stubGlobal("fetch", fetchOriginal);
    const assertion = vi.fn();
    const references = await cards.importEditReference(conversationId, submission.id, target, request, { conversationId, submissionId: submission.id, resultId: sibling }, assertion);
    expect(fetchOriginal).toHaveBeenCalledTimes(1); expect(String(fetchOriginal.mock.calls[0][0])).toBe(before.source.outputUrl);
    expect(fetchOriginal.mock.calls[0][1]).toMatchObject({ credentials: "omit", redirect: "manual" });
    expect(references).toHaveLength(1); expect(references[0]).toMatchObject({ projectId, mimeType: "image/png", fileSize: png.length, sha256: createHash("sha256").update(png).digest("hex") });
    expect(references[0].filePath).toContain(path.join("result-edit-imports", request)); expect(fs.readFileSync(references[0].filePath)).toEqual(png);
    expect(core.listResultEditReferences(target, request)).toEqual(references); expect(importRows()).toHaveLength(1);
    expect(core.getResult(sibling)).toEqual({ ...before.source, lastSeenAt: expect.any(String) }); expect(core.getProject(projectId)).toEqual(before.project);
    expect(core.listJobs()).toEqual(before.jobs); expect(store.getConversation(conversationId)).toEqual(before.conversation); expect(store.generationPlan(conversationId)).toEqual(before.plan);
    expect(fs.readdirSync(core.paths.outputsDir).filter(name => name.startsWith(".chat-edit-"))).toEqual([]); expect(assertion).toHaveBeenCalled();
  });
  it("uses only the selected result's exact local original, not a sibling's primary job cache", async () => {
    const [target, sibling] = await acceptedImages(), original = path.join(root, "sibling.png"), request = randomUUID(); fs.writeFileSync(original, png);
    db.db.prepare("UPDATE platform_results SET output_path = ? WHERE id = ?").run(original, sibling);
    const selected = core.getResult(sibling); expect(selected.outputPath).toBe(original);
    const references = await cards.importEditReference(conversationId, submission.id, target, request, { conversationId, submissionId: submission.id, resultId: sibling }, () => {});
    expect(fetch).not.toHaveBeenCalled(); expect(fs.readFileSync(references[0].filePath)).toEqual(png); expect(fs.readFileSync(original)).toEqual(png);
    expect(core.getResult(sibling).outputPath).toBe(original); expect(core.getJob(submission.generationJobIds[0]).outputPath).toBeNull();
  });
  it("rejects other chats, unrelated results and lock conflicts before fetching", async () => {
    const [target, sibling] = await acceptedImages(), request = randomUUID();
    const reference = { conversationId, submissionId: submission.id, resultId: sibling };
    await expect(cards.importEditReference(conversationId, submission.id, target, request, { ...reference, conversationId: store.create(projectId).conversation.id }, () => {})).rejects.toThrow("当前导演会话");
    await expect(cards.importEditReference(conversationId, submission.id, target, request, { ...reference, resultId: "https://evil.invalid/fake.png" }, () => {})).rejects.toThrow("不存在");
    resultEditLocks(core).add(target);
    await expect(cards.importEditReference(conversationId, submission.id, target, request, reference, () => {})).rejects.toThrow("等待"); resultEditLocks(core).delete(target);
    expect(fetch).not.toHaveBeenCalled(); expect(importRows()).toEqual([]);
  });
  it("cleans failed or revoked downloads and releases locks without creating jobs", async () => {
    const [target, sibling] = await acceptedImages(), request = randomUUID(), reference = { conversationId, submissionId: submission.id, resultId: sibling };
    vi.stubGlobal("fetch", vi.fn(async () => new Response("unavailable", { status: 503 })));
    await expect(cards.importEditReference(conversationId, submission.id, target, request, reference, () => {})).rejects.toThrow("503");
    let live = true; vi.stubGlobal("fetch", vi.fn(async () => { live = false; return new Response(png, { headers: { "content-type": "image/png" } }); }));
    await expect(cards.importEditReference(conversationId, submission.id, target, request, reference, () => { if (!live) throw Error("window revoked"); })).rejects.toThrow("window revoked");
    expect(resultEditLocks(core).has(target)).toBe(false); expect(importRows()).toEqual([]); expect(core.listJobs()).toHaveLength(1);
    expect(fs.readdirSync(core.paths.outputsDir).filter(name => name.startsWith(".chat-edit-"))).toEqual([]);
  });
  it("serializes imports and aborts active transfer on app shutdown", async () => {
    const [target, sibling] = await acceptedImages(), request = randomUUID(), reference = { conversationId, submissionId: submission.id, resultId: sibling };
    let began!: () => void; const started = new Promise<void>(resolve => { began = resolve; });
    vi.stubGlobal("fetch", vi.fn((_url, init) => { began(); return new Promise((_resolve, reject) => init.signal.addEventListener("abort", () => reject(Error("aborted")), { once: true })); }));
    const pending = cards.importEditReference(conversationId, submission.id, target, request, reference, () => {});
    const stopped = expect(pending).rejects.toThrow(); await started;
    await expect(cards.importEditReference(conversationId, submission.id, target, request, reference, () => {})).rejects.toThrow("等待");
    await core.shutdownResultEdits(); await stopped;
    expect(resultEditLocks(core).has(target)).toBe(false); expect(importRows()).toEqual([]); expect(core.listJobs()).toHaveLength(1);
  });
  it("creates one host task card, then updates it on the original job completion without AI polling", async () => {
    const first = store.message(conversationId, submission.id);
    expect(first.operation).toBe("generation-delivery"); expect(first.generationDelivery?.status).toBe("generating");
    const jobs = core.listJobs().length; await complete();
    const card = store.message(conversationId, submission.id); expect(card.generationDelivery?.status).toBe("completed");
    expect(card.generationDelivery?.results).toHaveLength(1); expect(core.listResults(projectId)).toHaveLength(1);
    expect(store.getConversation(conversationId).draft).toBe("保留下一条消息"); expect(core.listJobs()).toHaveLength(jobs); expect(fetch).not.toHaveBeenCalled();
    expect(cards.result(conversationId, submission.id, card.generationDelivery!.results[0].id)).toMatchObject({ mediaKind: "image", canDownload: true });
  });
  it("projects only the bounded independent reverification summary while keeping the rejected CREATE and old inspection intact in SQLite", async () => {
    const original = resolutionReverifiedCheckpoint(), before = structuredClone(original);
    const project = core.getProject(projectId), conversation = store.getConversation(conversationId), plan = store.generationPlan(conversationId);
    const enqueue = vi.spyOn(core, "submitGenerationBatch"), download = vi.spyOn(core, "exportResult"), start = vi.spyOn(runs, "start");
    cards.observe(submission); cards.hydrate(conversationId); await Promise.resolve();
    const card = store.message(conversationId, submission.id), row = card.generationDelivery!.jobs[0];
    expect(card.generationDelivery!.status).toBe("generating");
    expect(row.reverification).toEqual({ reason: "resolution-case-independent-task-detail", checkedAt: "2026-12-26T00:00:00.000Z", historicalRejectionRetained: true });
    expect(row).not.toHaveProperty("inspection"); expect(row).not.toHaveProperty("resolutionReverification");
    expect(card.generationDelivery!.results).toEqual([]);
    const proof: any = (original.parameters.officialReceipt as any).resolutionReverification, serialized = JSON.stringify(row);
    for (const hidden of ["PRIVATE_CONTEXT_REFERENCE", proof.actor, proof.bindingDigest, proof.detailDigest, proof.modelVariant, original.promptSnapshot])
      expect(serialized).not.toContain(hidden);
    expect(core.getJob(original.id)).toEqual(before); expect(core.getJob(original.id).parameters.officialReceiptInspection).toEqual(before.parameters.officialReceiptInspection);
    expect(core.getJob(original.id).parameters.officialAttempt).toMatchObject({ receiptRejected: true,
      inputMismatches: [{ field: "resolution", expected: "4K", returned: "4k" }] });
    cards.close(); cards = new AiChatGenerationResults(store, core, message => emitted.push(message)); cards.hydrate(conversationId);
    expect(store.message(conversationId, submission.id)).toEqual(card); expect(core.getJob(original.id)).toEqual(before);
    expect(core.getProject(projectId)).toEqual(project); expect(store.getConversation(conversationId)).toEqual(conversation); expect(store.generationPlan(conversationId)).toEqual(plan);
    expect(enqueue).not.toHaveBeenCalled(); expect(download).not.toHaveBeenCalled(); expect(start).not.toHaveBeenCalled();
    expect(core.listJobs()).toHaveLength(1); expect(fetch).not.toHaveBeenCalled();
  });
  it.each(["missing", "boolean", "binding", "actor"])("keeps inspection and attention when the independent projection proof is %s", async mutation => {
    const original = resolutionReverifiedCheckpoint(), receipt: any = structuredClone(original.parameters.officialReceipt);
    if (mutation === "missing") delete receipt.resolutionReverification;
    if (mutation === "boolean") receipt.resolutionReverification = true;
    if (mutation === "binding") receipt.resolutionReverification.bindingDigest = "0".repeat(64);
    if (mutation === "actor") receipt.resolutionReverification.actor = "f".repeat(64);
    core.recordJobExecutionState(original.id, { officialReceipt: receipt }, { status: "needs-human", errorCode: "OFFICIAL_SUBMISSION_UNKNOWN", errorMessage: "原任务等待独立核实" });
    const before = core.getJob(original.id), enqueue = vi.spyOn(core, "submitGenerationBatch"), download = vi.spyOn(core, "exportResult"), start = vi.spyOn(runs, "start");
    cards.observe(submission); cards.hydrate(conversationId); await Promise.resolve();
    const card = store.message(conversationId, submission.id), row = card.generationDelivery!.jobs[0];
    expect(card.generationDelivery!.status).toBe("attention"); expect(row).not.toHaveProperty("reverification");
    expect(row.inspection).toEqual(before.parameters.officialReceiptInspection); expect(card.generationDelivery!.results).toEqual([]);
    expect(row.errorCode).toBe("OFFICIAL_SUBMISSION_UNKNOWN"); expect(core.getJob(original.id)).toEqual(before);
    expect(core.getJob(original.id).parameters.officialAttempt).toMatchObject({ receiptRejected: true });
    expect(enqueue).not.toHaveBeenCalled(); expect(download).not.toHaveBeenCalled(); expect(start).not.toHaveBeenCalled();
    expect(core.listJobs()).toHaveLength(1); expect(fetch).not.toHaveBeenCalled();
  });
  it.each(["running", "completed", "authorization-completed"])("derives a current %s card for an entirely independently reverified batch without rewriting the stale attention submission", async state => {
    const { stale, jobs } = await staleAttentionBatch();
    if (state === "authorization-completed") {
      const review = syntheticAuthorization(); core.updateJob(review.id, { status: "completed" });
      stale.authorizationJobIds = [review.id]; store.saveSubmission(stale);
    }
    if (state === "completed") for (const [index, current] of jobs.entries()) {
      const url = `https://media.bluemediacdn.com/independently-reverified-${index}.png`;
      core.recordJobExecutionState(current.id, { officialOutputs: [{ url, mediaKind: "image" }] },
        { status: "completed", outputUrl: url, completedAt: "2026-12-26T00:00:00.000Z" });
    }
    const before = { submission: store.submission(stale.id).submission, jobs: core.listJobs(), project: core.getProject(projectId),
      conversation: store.getConversation(conversationId), plan: store.generationPlan(conversationId) };
    const enqueue = vi.spyOn(core, "submitGenerationBatch"), download = vi.spyOn(core, "exportResult"), start = vi.spyOn(runs, "start");
    cards = new AiChatGenerationResults(store, core, message => emitted.push(message)); cards.hydrate(conversationId); await Promise.resolve();
    const card = store.message(conversationId, stale.id), delivered = card.generationDelivery!;
    expect(delivered.status).toBe(state === "completed" ? "completed" : "generating"); expect(delivered.jobs).toHaveLength(2);
    for (const row of delivered.jobs) { expect(row.reverification?.historicalRejectionRetained).toBe(true); expect(row).not.toHaveProperty("inspection"); }
    if (state === "completed") {
      expect(delivered.results).toHaveLength(2);
      expect(delivered.results.map(result => core.getResult(result.id).outputUrl).sort()).toEqual([
        "https://media.bluemediacdn.com/independently-reverified-0.png", "https://media.bluemediacdn.com/independently-reverified-1.png" ]);
    } else expect(delivered.results).toEqual([]);
    expect(store.submission(stale.id).submission).toEqual(before.submission); expect(before.submission.status).toBe("attention");
    expect(core.listJobs()).toEqual(before.jobs); expect(core.getProject(projectId)).toEqual(before.project);
    expect(store.getConversation(conversationId)).toEqual(before.conversation); expect(store.generationPlan(conversationId)).toEqual(before.plan);
    expect(enqueue).not.toHaveBeenCalled(); expect(download).not.toHaveBeenCalled(); expect(start).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });
  it.each(["failed-sibling", "invalid-proof", "ordinary-accepted-sibling", "authorization-pending", "authorization-missing", "error-code", "error-message", "human-reason",
    "missing-job", "wrong-count", "wrong-target", "invalid-target", "missing-target", "failed-submission"])(
    "does not override historical submission attention for %s", async mutation => {
      const { stale, jobs } = await staleAttentionBatch(), sibling = jobs[1];
      if (mutation === "failed-sibling") core.updateJob(sibling.id, { status: "failed" });
      if (mutation === "invalid-proof") {
        const receipt: any = structuredClone(sibling.parameters.officialReceipt); receipt.resolutionReverification.bindingDigest = "0".repeat(64);
        core.recordJobExecutionState(sibling.id, { officialReceipt: receipt });
      }
      if (mutation === "ordinary-accepted-sibling") {
        const receipt: any = structuredClone(sibling.parameters.officialReceipt), attempt: any = structuredClone(sibling.parameters.officialAttempt);
        delete receipt.resolutionReverification; delete attempt.receiptRejected; delete attempt.inputMismatches;
        core.recordJobExecutionState(sibling.id, { officialReceipt: receipt, officialAttempt: attempt });
      }
      if (mutation === "authorization-pending") stale.authorizationJobIds = [syntheticAuthorization().id];
      if (mutation === "authorization-missing") stale.authorizationJobIds = [randomUUID()];
      if (mutation === "error-code") core.updateJob(sibling.id, { errorCode: "OFFICIAL_SUBMISSION_UNKNOWN" });
      if (mutation === "error-message") core.updateJob(sibling.id, { errorMessage: "仍有独立错误" });
      if (mutation === "human-reason") core.updateJob(sibling.id, { requiresHumanReason: "仍需人工处理" });
      if (mutation === "missing-job") db.db.prepare("DELETE FROM jobs WHERE id=?").run(sibling.id);
      if (mutation === "wrong-count") stale.count += 1;
      if (mutation === "wrong-target") stale.target = { ...stale.target, platformUrl: "https://blueaivideo.com/agentlab?projectId=other&sessionId=session" };
      if (mutation === "invalid-target") stale.target = { ...stale.target, platformUrl: "not-a-valid-approved-target" };
      if (mutation === "missing-target") stale.target = { ...stale.target, platformUrl: undefined } as any;
      if (mutation === "failed-submission") stale.status = "failed";
      store.saveSubmission(stale);
      const before = { submission: store.submission(stale.id).submission, jobs: core.listJobs(), project: core.getProject(projectId),
        conversation: store.getConversation(conversationId), plan: store.generationPlan(conversationId) };
      const enqueue = vi.spyOn(core, "submitGenerationBatch"), download = vi.spyOn(core, "exportResult"), start = vi.spyOn(runs, "start");
      cards = new AiChatGenerationResults(store, core, message => emitted.push(message)); cards.hydrate(conversationId); await Promise.resolve();
      expect(store.message(conversationId, stale.id).generationDelivery!.status).toBe("attention");
      expect(store.submission(stale.id).submission).toEqual(before.submission); expect(core.listJobs()).toEqual(before.jobs);
      expect(core.getProject(projectId)).toEqual(before.project); expect(store.getConversation(conversationId)).toEqual(before.conversation); expect(store.generationPlan(conversationId)).toEqual(before.plan);
      expect(enqueue).not.toHaveBeenCalled(); expect(download).not.toHaveBeenCalled(); expect(start).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
    });
  it("does not scan the result library on submission or in-flight progress", () => {
    const list = vi.spyOn(core, "listResults");
    cards.observe(submission); cards.hydrate(conversationId);
    core.updateJob(submission.generationJobIds[0], { progressLabel: "生成中 20%" });
    expect(list).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });
  it("keeps every artifact, shares library IDs, and routes download to that exact result", async () => {
    await complete(["https://media.bluemediacdn.com/one.png", "https://media.bluemediacdn.com/two.png"]);
    const card = store.message(conversationId, submission.id), ids = card.generationDelivery!.results.map(result => result.id);
    expect(ids).toHaveLength(2); expect(new Set(ids).size).toBe(2);
    expect(core.listResults(projectId).map(result => result.id).sort()).toEqual([...ids].sort());
    expect(cards.result(conversationId, submission.id, ids[0]).originalImageUrl).toBe(core.getResult(ids[0]).outputUrl);
    expect(cards.result(conversationId, submission.id, ids[1]).originalImageUrl).toBe(core.getResult(ids[1]).outputUrl);
    expect(cards.result(conversationId, submission.id, ids[0]).originalImageUrl).not.toBe(cards.result(conversationId, submission.id, ids[1]).originalImageUrl);
    const exportResult = vi.spyOn(core, "exportResult").mockImplementation(async (id, destination) => ({ ...core.getResult(id), outputPath: destination }));
    const destination = path.join(root, "selected.png"); await cards.download(conversationId, submission.id, ids[1], destination);
    expect(exportResult).toHaveBeenCalledExactlyOnceWith(ids[1], destination); expect(fetch).not.toHaveBeenCalled();
  });
  it("hydrates identical cards after recreation, with no duplicates or submission", async () => {
    await complete(); const before = store.message(conversationId, submission.id); const calls = emitted.length;
    cards.close(); cards = new AiChatGenerationResults(store, core, message => emitted.push(message)); cards.hydrate(conversationId); cards.hydrate(conversationId);
    expect(store.message(conversationId, submission.id)).toEqual(before); expect(emitted).toHaveLength(calls);
    expect(store.get(conversationId).messages.filter(message => message.operation === "generation-delivery")).toHaveLength(1);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("rejects other conversations, unrelated results, and model-supplied URLs", async () => {
    await complete(); const id = store.message(conversationId, submission.id).generationDelivery!.results[0].id;
    const other = store.create(projectId).conversation.id;
    expect(() => cards.result(other, submission.id, id)).toThrow("不属于");
    expect(() => cards.result(conversationId, submission.id, "https://evil.invalid/file.png")).toThrow("不存在");
    expect(() => cards.result(conversationId, submission.id, "other-id")).toThrow("不存在");
    expect(fetch).not.toHaveBeenCalled();
  });
  it("opens the exact accepted image snapshot for the existing editor without changing workbench or generating", async () => {
    await complete(["https://media.bluemediacdn.com/one.png", "https://media.bluemediacdn.com/two.png"]);
    const job = core.getJob(submission.generationJobIds[0]);
    core.recordJobExecutionState(job.id, { officialAttempt: { state: "accepted", actor: "fixture-actor", projectId: "remote", sessionId: "session" } });
    const results = store.message(conversationId, submission.id).generationDelivery!.results;
    const before = { project: core.getProject(projectId), conversation: store.getConversation(conversationId), jobs: core.listJobs().length };
    const source = cards.editSource(conversationId, submission.id, results[1].id);
    expect(source.result.id).toBe(results[1].id);
    expect(source.result.outputUrl).toBe(core.getResult(results[1].id).outputUrl);
    expect(source.initial).toMatchObject({ prompt: job.promptSnapshot, modelName: job.parameters.modelName, mode: "image-generation", count: 1,
      networkEnabled: job.parameters.networkEnabled, autoPortraitAudit: job.parameters.autoPortraitAudit });
    expect(cards.result(conversationId, submission.id, results[1].id).canReedit).toBe(true);
    const other = store.create(projectId).conversation.id;
    expect(() => cards.editSource(other, submission.id, results[1].id)).toThrow("不属于");
    expect(() => cards.editSource(conversationId, submission.id, "https://evil.invalid/fake.png")).toThrow("不存在");
    expect(core.getProject(projectId)).toEqual(before.project); expect(core.listJobs()).toHaveLength(before.jobs);
    expect(store.getConversation(conversationId)).toEqual(before.conversation); expect(fetch).not.toHaveBeenCalled();
  });
  it("does not guess incomplete source snapshots or enable their edit button", async () => {
    await complete(); const result = store.message(conversationId, submission.id).generationDelivery!.results[0];
    expect(cards.result(conversationId, submission.id, result.id)).toMatchObject({ canReedit: false, reeditIssue: expect.stringContaining("回执不完整") });
    expect(() => cards.editSource(conversationId, submission.id, result.id)).toThrow("回执不完整");
    expect(core.listJobs()).toHaveLength(1); expect(fetch).not.toHaveBeenCalled();
  });
  it("never exposes an untrusted or preview address as downloadable original", async () => {
    await complete(["https://evil.invalid/not-an-original.png"]);
    const id = store.message(conversationId, submission.id).generationDelivery!.results[0].id;
    expect(cards.result(conversationId, submission.id, id)).toMatchObject({ canDownload: false, previewUrl: null, originalImageUrl: null });
    const exported = vi.spyOn(core, "exportResult"); await expect(cards.download(conversationId, submission.id, id, path.join(root, "out.png"))).rejects.toThrow("原件尚未");
    expect(exported).not.toHaveBeenCalled();
  });
  it("does not recover or display a mismatched paid task, or resurrect a deleted chat", async () => {
    const job = core.getJob(submission.generationJobIds[0]); core.updateJob(job.id, { platformTaskId: "chat:remote:other-session:0" }); await complete();
    expect(store.message(conversationId, submission.id).generationDelivery?.results).toEqual([]);
    store.setConversationsDeleted([conversationId], true);
    cards.observe(submission); expect(() => cards.result(conversationId, submission.id, `job:${job.id}`)).toThrow("已删除");
    expect(fetch).not.toHaveBeenCalled();
  });
  it("shows the real stopped reason and original returned task ID in chat, with a diagnostic rather than false recovery capability", async () => {
    const job = core.getJob(submission.generationJobIds[0]);
    core.recordJobExecutionState(job.id, { officialReceipt: undefined, officialAttempt: { state: "sending", receiptRejected: true,
      returnedIdEvidence: { taskId: 2286845 }, returnedIds: { taskId: 2286845 } } }, {
      status: "needs-human", platformTaskId: `official-pending:${job.id}`, errorCode: "OFFICIAL_SUBMISSION_UNKNOWN",
      errorMessage: "分辨率回显冲突 sk-fixture_secret_should_not_appear", requiresHumanReason: "回执冲突" });
    await Promise.resolve();
    const card = store.message(conversationId, submission.id), row = card.generationDelivery!.jobs[0];
    expect(card.generationDelivery?.status).toBe("attention");
    expect(row).toMatchObject({ officialTaskId: 2286845, errorCode: "OFFICIAL_SUBMISSION_UNKNOWN", canRefresh: true });
    expect(row.error).toContain("分辨率回显冲突"); expect(row.error).not.toContain("sk-fixture");
    expect(card.generationDelivery?.results).toEqual([]);
    const current = runs.latest(conversationId)!;
    expect(current.jobs[0]).toMatchObject({ canRecoverOfficial: false, canInspectOfficial: true, canQueryOfficial: false });
    expect(core.listJobs()).toHaveLength(1); expect(fetch).not.toHaveBeenCalled();
  });
});
