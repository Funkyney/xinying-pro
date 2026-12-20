import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { createAppPaths } from "../src/core/paths";
import { XinyingService } from "../src/core/service";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import { AiGenerationPlanService, generationContextForModel } from "../src/main/ai/generation-plan";
import { AiGenerationSubmissionService } from "../src/main/ai/generation-submission";
import { AiDirectorService } from "../src/main/ai/service";
import { AiRuntime } from "../src/main/ai/runtime";
import { assertAiGenerationModel, DEFAULT_AI_GENERATION_MODELS, validateAiGenerationModels } from "../src/shared/ai-generation-models";
import { modelProfile, replaceDynamicModelProfiles } from "../src/shared/model-profiles";
import type { AiGenerationPlanInput } from "../src/shared/ai-contracts";

describe("single-Agent human model lock (isolated SQLite, no model or platform calls)", () => {
  let root: string, db: XinyingDatabase, core: XinyingService, store: AiStore, plans: AiGenerationPlanService, id: string;
  let runs: AiGenerationSubmissionService | undefined, ai: AiDirectorService | undefined;
  const codec = { available: () => false, encrypt: (s: string) => s, decrypt: (s: string) => s };
  const proposal = (image = false, modelName = image ? DEFAULT_AI_GENERATION_MODELS.imageModel : DEFAULT_AI_GENERATION_MODELS.videoModel): AiGenerationPlanInput => ({
    prompt: "保留原提示词，不改变素材和目标", count: 1, materials: [],
    settings: { mode: image ? "image-generation" : "text-to-video", modelName, resolution: image ? "2K" : "1080p", aspectRatio: "16:9", smartBalance: false, draftMode: false },
  });
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-agent-model-lock-"));
    const paths = createAppPaths(path.join(root, "data")); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    const project = core.createProject({ name: "模型选择隔离测试", mode: "text-to-video", platformWorkspaceId: "space", platformProjectId: "catalog", platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=official-session" });
    store = new AiStore(db, codec); id = store.create(project.id).conversation.id;
    plans = new AiGenerationPlanService(store, new AiWorkspaceService(store, db), core);
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("No network permitted"); }));
  });
  afterEach(async () => {
    await runs?.shutdown(); await ai?.shutdown(); runs = undefined; ai = undefined; db.close(); replaceDynamicModelProfiles(null, []); vi.unstubAllGlobals(); vi.restoreAllMocks();
    if (path.dirname(root) === os.tmpdir() && path.basename(root).startsWith("xinying-agent-model-lock-")) fs.rmSync(root, { recursive: true, force: true });
  });
  it("activates exact requested defaults once, without touching draft, workbench or historical plan", () => {
    const old = plans.save(id, proposal(), 0), project = core.getProject(old.project.id);
    store.update(id, { draft: "不能丢失的草稿" });
    const first = store.ensureGenerationModels(id);
    expect(first).toMatchObject({ generationModels: DEFAULT_AI_GENERATION_MODELS, generationModelsRevision: 1, draft: "不能丢失的草稿" });
    expect(store.ensureGenerationModels(id)).toEqual(first);
    expect(new AiStore(db, codec).getConversation(id).generationModels).toEqual(DEFAULT_AI_GENERATION_MODELS);
    expect(store.generationPlan(id)).toEqual(old); expect(core.getProject(old.project.id)).toEqual(project);
    expect(() => plans.assertCurrent(id, old.revision)).toThrow("模型选择已变化");
    expect(fetch).not.toHaveBeenCalled(); expect(core.listJobs()).toEqual([]);
  });
  it("retains independent choices per conversation and rejects stale writes", () => {
    const initial = store.ensureGenerationModels(id), other = store.create().conversation.id; store.ensureGenerationModels(other);
    const next = { ...DEFAULT_AI_GENERATION_MODELS, imageModel: "MiniMax H3 Image" };
    expect(store.setGenerationModels(id, next, initial.generationModelsRevision!).generationModelsRevision).toBe(2);
    expect(() => store.setGenerationModels(id, DEFAULT_AI_GENERATION_MODELS, 1)).toThrow("未覆盖");
    expect(store.getConversation(id).generationModels).toEqual(next);
    expect(store.getConversation(other).generationModels).toEqual(DEFAULT_AI_GENERATION_MODELS);
  });
  it.each([
    { imageModel: "Seedance 2.5 全能参考", videoModel: "Seedance 2.5 全能参考" },
    { imageModel: "Nanobanana 2.1 稳定版", videoModel: "Seedream 5.5" },
    { imageModel: "不存在的模型", videoModel: "Seedance 2.5 全能参考" },
    { ...DEFAULT_AI_GENERATION_MODELS, approved: true },
  ])("rejects invalid/category-swapped/extra choices without a fallback: %j", value => {
    const before = store.ensureGenerationModels(id);
    expect(() => validateAiGenerationModels(value)).toThrow("不会自动替换");
    expect(() => store.setGenerationModels(id, value, 1)).toThrow(); expect(store.getConversation(id)).toEqual(before);
  });
  it.each([false, true])("saves the exact locked model for image=%s, and blocks unauthorized alternatives", async image => {
    store.ensureGenerationModels(id);
    const wrong = proposal(image, image ? "Seedream 5.5" : "Seedance 2.5 全能参考(海外版)");
    await expect(plans.saveAsync(id, wrong, 0)).rejects.toThrow("生成模型已锁定");
    expect(store.generationPlan(id)).toBeNull(); expect(core.listJobs()).toEqual([]);
    const saved = await plans.saveAsync(id, proposal(image), 0);
    expect(saved.generationModelsRevision).toBe(1); expect(plans.assertCurrent(id, 1)).toEqual(saved);
    expect(saved.manifest.settings?.modelName).toBe(image ? DEFAULT_AI_GENERATION_MODELS.imageModel : DEFAULT_AI_GENERATION_MODELS.videoModel);
  });
  it.each([false, true])("does not let a removed unused image=%s preference block a current-mode plan", async unusedImage => {
    store.ensureGenerationModels(id);
    const name = "目录中曾可用的动态型号", original = modelProfile(unusedImage ? DEFAULT_AI_GENERATION_MODELS.imageModel : DEFAULT_AI_GENERATION_MODELS.videoModel)!;
    replaceDynamicModelProfiles("a".repeat(64), [{ ...structuredClone(original), name, outputKind: unusedImage ? "image" : "video" }], { projectId: "remote", sessionId: "official-session" });
    const choices = { ...DEFAULT_AI_GENERATION_MODELS, [unusedImage ? "imageModel" : "videoModel"]: name };
    store.setGenerationModels(id, choices, 1);
    replaceDynamicModelProfiles(null, []);

    // New pair selections still need both models to be valid. Only an
    // already-saved, unrelated choice is allowed to remain unresolved.
    expect(() => validateAiGenerationModels(choices)).toThrow("有效的生图模型和视频模型");
    const saved = await plans.saveAsync(id, proposal(!unusedImage), 0);
    expect(saved.manifest.settings?.modelName).toBe(unusedImage ? DEFAULT_AI_GENERATION_MODELS.videoModel : DEFAULT_AI_GENERATION_MODELS.imageModel);
    expect(store.getConversation(id).generationModels).toEqual(choices);
    expect(plans.assertCurrent(id, saved.revision)).toEqual(saved);
    expect(core.listJobs()).toEqual([]); expect(fetch).not.toHaveBeenCalled();
    await expect(plans.saveAsync(id, proposal(unusedImage, name), saved.revision)).rejects.toThrow("有效的生图模型和视频模型");
    expect(store.generationPlan(id)).toEqual(saved);
  });
  it.each([
    { mode: "image-generation", choices: { ...DEFAULT_AI_GENERATION_MODELS, imageModel: "不存在的型号" }, requested: "不存在的型号" },
    { mode: "text-to-video", choices: { ...DEFAULT_AI_GENERATION_MODELS, videoModel: "不存在的型号" }, requested: "不存在的型号" },
    { mode: "image-generation", choices: { ...DEFAULT_AI_GENERATION_MODELS, imageModel: DEFAULT_AI_GENERATION_MODELS.videoModel }, requested: DEFAULT_AI_GENERATION_MODELS.videoModel },
    { mode: "text-to-video", choices: { ...DEFAULT_AI_GENERATION_MODELS, videoModel: DEFAULT_AI_GENERATION_MODELS.imageModel }, requested: DEFAULT_AI_GENERATION_MODELS.imageModel },
  ])("still rejects a missing or wrong-output current model for $mode", ({ mode, choices, requested }) => {
    expect(() => assertAiGenerationModel(choices, mode, requested)).toThrow("有效的生图模型和视频模型");
  });
  it("does not permit a substitute model when the unused preference is missing", () => {
    const choices = { ...DEFAULT_AI_GENERATION_MODELS, videoModel: "已移除的无关视频型号" };
    expect(() => assertAiGenerationModel(choices, "image-generation", "Seedream 5.5")).toThrow("生成模型已锁定");
    expect(() => assertAiGenerationModel({ ...choices, approved: true } as any, "image-generation", choices.imageModel)).toThrow("有效的生图模型和视频模型");
  });
  it("exposes the lock separately from saved settings and readonly model discovery cannot change it", () => {
    store.ensureGenerationModels(id);
    const context = plans.context(id), result = generationContextForModel(context, "Seedream 5.5", true);
    expect(result.generationModelLock).toMatchObject({ ...DEFAULT_AI_GENERATION_MODELS, source: "human-composer", automaticModelSwitching: false, revision: 1 });
    expect(result.choices.modelName).toBe("Seedream 5.5");
    expect(store.getConversation(id).generationModels).toEqual(DEFAULT_AI_GENERATION_MODELS);
  });
  it("invalidates an older confirmation even after switching away and back to the same model", () => {
    store.ensureGenerationModels(id); const saved = plans.save(id, proposal(), 0);
    store.setGenerationModels(id, { ...DEFAULT_AI_GENERATION_MODELS, videoModel: "Seedance 2.5 全能参考(海外版)" }, 1);
    store.setGenerationModels(id, DEFAULT_AI_GENERATION_MODELS, 2);
    expect(() => plans.assertCurrent(id, saved.revision)).toThrow("模型选择已变化");
    expect(plans.save(id, proposal(), saved.revision).generationModelsRevision).toBe(3);
  });
  it("rechecks a model change after native confirmation, before creating any paid jobs", async () => {
    store.ensureGenerationModels(id); const saved = plans.save(id, proposal(), 0);
    const ready = vi.fn(async () => ({ ready: true }));
    runs = new AiGenerationSubmissionService(store, new AiWorkspaceService(store, db), plans, core, { ensureAppReady: ready });
    runs.setConfirmation(async () => { store.setGenerationModels(id, { ...DEFAULT_AI_GENERATION_MODELS, videoModel: "Seedance 2.5 全能参考(海外版)" }, 1); return true; });
    await expect(runs.request(id, saved.revision)).rejects.toThrow("生成模型已锁定");
    expect(ready).not.toHaveBeenCalled(); expect(core.listJobs()).toEqual([]); expect(store.latestSubmission(id)).toBeNull();
  });
  it("guards asynchronous preparation against a changed preference revision", async () => {
    store.ensureGenerationModels(id);
    vi.spyOn(core, "prepareMedia").mockImplementation(async (_paths, _count, action) => {
      store.setGenerationModels(id, { ...DEFAULT_AI_GENERATION_MODELS, imageModel: "Seedream 5.5" }, 1);
      return action();
    });
    await expect(plans.saveAsync(id, proposal(), 0)).rejects.toThrow("准备期间模型选择已变化");
    expect(store.generationPlan(id)).toBeNull();
  });
  it("blocks preference changes during an Agent turn and rejects stale displayed choices before engine launch", async () => {
    const runtime = new AiRuntime(path.join(root, "ai")), launch = vi.spyOn(runtime, "launch");
    ai = new AiDirectorService(store, runtime, undefined, core, null);
    ai.conversation(id);
    Object.defineProperty(ai, "busy", { value: true, writable: true, configurable: true });
    expect(() => ai!.setGenerationModels(id, { ...DEFAULT_AI_GENERATION_MODELS, imageModel: "Seedream 5.5" }, 1)).toThrow("请等待");
    Object.defineProperty(ai, "busy", { value: false, writable: true });
    await expect(ai.send({ conversationId: id, text: "生成海报", expectedGenerationModelsRevision: 0 })).rejects.toThrow("模型选择已变化");
    expect(launch).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });
});
