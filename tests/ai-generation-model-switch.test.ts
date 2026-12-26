import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { AiStore } from "../src/main/ai/store";
import { AiDirectorService } from "../src/main/ai/service";
import { AiRuntime } from "../src/main/ai/runtime";
import { inspectGenerationModelCatalog } from "../src/main/official-mcp/generation-model-adapter";
import { mergeOfficialGenerationCatalog } from "../src/main/official-mcp/generation-catalog-source";
import { DEFAULT_AI_GENERATION_MODELS } from "../src/shared/ai-generation-models";
import { replaceDynamicModelProfiles, type XinyingModelProfile } from "../src/shared/model-profiles";
import type { AiEvent, AiGenerationPlan, AiGenerationPlanInput } from "../src/shared/ai-contracts";
import type { DirectorMaterialInput } from "../src/shared/contracts";
import official from "./fixtures/official-generation-model-update-20261223.json";
import { pngImageFixture } from "./fixtures/png-image";

// Frozen public contract + private temporary SQLite only. A model selection
// is not permission to upload, start reference authorization or create a job.
describe("explicit composer model switch atomically adapts its existing proposal", () => {
  let root: string, content: string, db: XinyingDatabase, core: XinyingService, store: AiStore, ai: AiDirectorService;
  let conversationId: string, projectId: string, kling: XinyingModelProfile;
  let events: AiEvent[];
  let expectedVideoReferenceCalls: number, expectedAsyncSaves: number;
  let videoReferences: ReturnType<typeof vi.spyOn>, asyncSave: ReturnType<typeof vi.spyOn>;
  const codec = { available: () => false, encrypt: (value: string) => value, decrypt: (value: string) => value };
  const image = (name: string): DirectorMaterialInput => {
    const source = path.join(content, name); fs.writeFileSync(source, pngImageFixture(name));
    return { kind: "file", path: source, role: "other" };
  };
  const save = (materials: DirectorMaterialInput[], overrides: Partial<AiGenerationPlanInput> = {}) => ai.generationPlans!.save(conversationId, {
    prompt: materials.length ? materials.map((_item, index) => `@图${index + 1} 保留画面和素材顺序`).join("\n") : "保持原镜头设计与创意",
    count: 2, materials,
    settings: { modelName: DEFAULT_AI_GENERATION_MODELS.videoModel, mode: materials.length ? "reference-to-video" : "text-to-video",
      aspectRatio: "9:16", duration: 0, resolution: "4k", videoFormat: "mov", audioEnabled: true,
      autoPortraitAudit: true, promptOptimizer: true, smartBalance: true, draftMode: false, networkEnabled: true },
    ...overrides,
  }, store.generationPlan(conversationId)?.revision ?? 0);
  const selectKling = (expectedRevision = store.getConversation(conversationId).generationModelsRevision!) => ai.setGenerationModels(conversationId,
    { ...store.getConversation(conversationId).generationModels!, videoModel: kling.name }, expectedRevision);
  const identities = (plan: AiGenerationPlan) => plan.manifest.materials.map(material => material.kind === "file" ? material.path : material.portraitId);

  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("Model-switch fixture forbids network"); }));
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-model-switch-")); content = path.join(root, "content"); fs.mkdirSync(content);
    const paths = createAppPaths(path.join(root, "data")); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    const project = core.createProject({ name: "模型切换隔离测试", prompt: "不可覆盖的工作台草稿", mode: "reference-to-video",
      platformWorkspaceId: "team", platformProjectId: "catalog-project",
      platformUrl: "https://blueaivideo.com/avpAgent?projectId=remote-project&sessionId=official-session" }); projectId = project.id;
    store = new AiStore(db, codec); conversationId = store.create(projectId).conversation.id; store.ensureGenerationModels(conversationId);
    ai = new AiDirectorService(store, new AiRuntime(path.join(root, "private-ai")), undefined, core, null);
    ai.workspace.grant(conversationId, { root: content, mode: "read-only", cloudAnalysis: true, platformUpload: false });
    const merged = mergeOfficialGenerationCatalog(official.models, { code: 0, data: { total: official.catalog.length, items: official.catalog } });
    const entry = inspectGenerationModelCatalog(merged.filter(model => model.model_variant === "kling-v4-5-preview:img2video"), official.createDocument)[0];
    expect(entry).toMatchObject({ status: "compatible", profile: { officialApiCode: "generation_submit" } });
    kling = entry.profile!;
    replaceDynamicModelProfiles("c".repeat(64), [kling], { projectId: "remote-project", sessionId: "official-session" });
    videoReferences = vi.spyOn(ai.generationPlans!, "videoReferences"); asyncSave = vi.spyOn(ai.generationPlans!, "saveAsync");
    expectedVideoReferenceCalls = 0; expectedAsyncSaves = 0;
    events = []; ai.on("event", (event: AiEvent) => events.push(event));
  });
  afterEach(async () => {
    expect(core.listJobs()).toEqual([]); expect(fetch).not.toHaveBeenCalled();
    expect(videoReferences).toHaveBeenCalledTimes(expectedVideoReferenceCalls); expect(asyncSave).toHaveBeenCalledTimes(expectedAsyncSaves);
    await ai.shutdown(); db.close(); replaceDynamicModelProfiles(null, []); vi.restoreAllMocks(); vi.unstubAllGlobals();
    if (path.dirname(root) !== os.tmpdir() || !path.basename(root).startsWith("xinying-ai-model-switch-")) throw Error("Unsafe model-switch fixture cleanup");
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("adapts Seedance's existing single image to the exact Kling first-frame contract without touching the workbench", () => {
    const first = save([image("storyboard-01.png")]), workbench = core.getProject(projectId), models = store.getConversation(conversationId);
    const changed = selectKling(), current = store.generationPlan(conversationId)!;
    expect(changed.generationModels).toEqual({ ...models.generationModels, videoModel: kling.name });
    expect(changed.generationModelsRevision).toBe(models.generationModelsRevision! + 1);
    expect(current.revision).toBe(first.revision + 1); expect(current.generationModelsRevision).toBe(changed.generationModelsRevision);
    expect(current.manifest.settings).toMatchObject({ modelName: kling.name, mode: "image-to-video", aspectRatio: "自适应", resolution: "1080p",
      duration: 30, videoFormat: "mp4", audioEnabled: false, autoPortraitAudit: false, promptOptimizer: false,
      smartBalance: false, draftMode: false, networkEnabled: false, inspiration: {} });
    expect(current.manifest.materials[0].role).toBe("first-frame");
    expect(identities(current)).toEqual(identities(first)); expect(current.manifest.prompt).toBe(first.manifest.prompt);
    expect(current.manifest.count).toBe(first.manifest.count); expect(current.target).toEqual(first.target);
    expect(current.referenceReview).toBeUndefined(); expect(core.getProject(projectId)).toEqual(workbench);
    expect(ai.generationPlans!.assertCurrent(conversationId, current.revision)).toEqual(current);
    const updatedEvents = events.filter(event => event.type === "generation-plan");
    expect(updatedEvents).toHaveLength(1); expect(updatedEvents[0]).toMatchObject({ conversationId, plan: { revision: current.revision } });
  });

  it("retains two-image order and deterministically assigns first/last frame roles", () => {
    const first = save([image("second-listed-first.png"), image("first-listed-second.png")]);
    selectKling(); const current = store.generationPlan(conversationId)!;
    expect(current.manifest.settings).toMatchObject({ modelName: kling.name, mode: "first-last-frame", aspectRatio: "自适应" });
    expect(current.manifest.materials.map(material => material.role)).toEqual(["first-frame", "last-frame"]);
    expect(identities(current)).toEqual(identities(first)); expect(current.manifest.prompt).toBe(first.manifest.prompt);
    expect(current.materialLabels).toEqual(first.materialLabels); expect(current.referenceReview).toBeUndefined();
  });

  it("rejects a stale displayed model revision without changing either the model lock or proposal", () => {
    const first = save([image("original.png")]), before = store.getConversation(conversationId);
    expect(() => selectKling(before.generationModelsRevision! - 1)).toThrow("模型选择已变化");
    expect(store.getConversation(conversationId)).toEqual(before); expect(store.generationPlan(conversationId)).toEqual(first);
    expect(events.filter(event => event.type === "generation-plan")).toEqual([]);
  });

  it.each(["three-images", "video"])("does not discard %s to fit Kling; model and proposal remain atomic", kind => {
    let materials: DirectorMaterialInput[];
    if (kind === "three-images") materials = [image("one.png"), image("two.png"), image("three.png")];
    else {
      // The switch classifier only uses the exact saved media kind. This
      // synthetic file is never probed, uploaded or treated as real footage.
      const source = path.join(content, "synthetic-reference.mp4"); fs.writeFileSync(source, "synthetic-video-identity-only");
      materials = [{ kind: "file", path: source, containsPerson: false, role: "other" }];
    }
    const first = save(materials, { prompt: kind === "video" ? "参考 @视频1 的运镜" : "@图1 @图2 @图3 保留全部素材" });
    const before = store.getConversation(conversationId), workbench = core.getProject(projectId);
    expect(() => selectKling()).toThrow(/素材|参考|支持/);
    expect(store.getConversation(conversationId)).toEqual(before); expect(store.generationPlan(conversationId)).toEqual(first);
    expect(core.getProject(projectId)).toEqual(workbench); expect(identities(store.generationPlan(conversationId)!)).toEqual(identities(first));
    expect(events.filter(event => event.type === "generation-plan")).toEqual([]);
  });

  it("rebinds a video proposal after changing only the unused image preference, preserving every current parameter", () => {
    const first = save([image("video-reference.png")]), before = store.getConversation(conversationId);
    const changed = ai.setGenerationModels(conversationId, { ...before.generationModels!, imageModel: "Seedream 5.5" }, before.generationModelsRevision!);
    const current = store.generationPlan(conversationId)!;
    expect(current.revision).toBe(first.revision + 1); expect(current.generationModelsRevision).toBe(changed.generationModelsRevision);
    expect(current.manifest).toEqual(first.manifest); expect(current.materialLabels).toEqual(first.materialLabels);
    expect(ai.generationPlans!.assertCurrent(conversationId, current.revision)).toEqual(current);
  });

  it("treats selecting the same model pair as a no-op, including proposal revision and events", () => {
    const first = save([image("no-op.png")]), before = store.getConversation(conversationId);
    const changed = ai.setGenerationModels(conversationId, before.generationModels!, before.generationModelsRevision!);
    expect(changed).toEqual(before); expect(store.generationPlan(conversationId)).toEqual(first);
    expect(events.filter(event => event.type === "generation-plan")).toEqual([]);
  });

  it("rolls back the new model preference if saving the adapted proposal fails and publishes no partial plan", () => {
    const first = save([image("rollback.png")]), before = store.getConversation(conversationId);
    vi.spyOn(ai.generationPlans!, "save").mockImplementationOnce(() => { throw Error("SYNTHETIC_PLAN_SAVE_FAILURE"); });
    expect(() => selectKling()).toThrow("SYNTHETIC_PLAN_SAVE_FAILURE");
    expect(store.getConversation(conversationId)).toEqual(before); expect(store.generationPlan(conversationId)).toEqual(first);
    expect(events.filter(event => event.type === "generation-plan")).toEqual([]);
  });

  it.each(["sync", "async"] as const)("uses the locked target video model's output type before adapting an old image mode on a %s save", async route => {
    const first = save([image("image-proposal-to-video.png")], { prompt: "@图1 保持主体，镜头推进", count: 1,
      settings: { modelName: DEFAULT_AI_GENERATION_MODELS.imageModel, mode: "image-generation", aspectRatio: "1:1", resolution: "2K",
        draftMode: false, smartBalance: false, imageBackground: "default", imageOutputFormat: "default" } });
    expect(first.manifest.settings?.mode).toBe("image-generation");
    const request: AiGenerationPlanInput = { prompt: first.manifest.prompt, count: first.manifest.count,
      materials: first.manifest.materials, settings: { modelName: DEFAULT_AI_GENERATION_MODELS.videoModel } };
    if (route === "async") {
      // This tests the regular explicit SAVE path, not selection. Its existing
      // post-save authorization hook is stubbed and counted exactly once.
      expectedAsyncSaves = 1; expectedVideoReferenceCalls = 1;
      vi.mocked(ai.generationPlans!.videoReferences).mockResolvedValue({});
    }
    const current = route === "async" ? await ai.generationPlans!.saveAsync(conversationId, request, first.revision)
      : ai.generationPlans!.save(conversationId, request, first.revision);
    expect(current.manifest.settings).toMatchObject({ modelName: DEFAULT_AI_GENERATION_MODELS.videoModel, mode: "reference-to-video", autoPortraitAudit: true });
    expect(current.generationModelsRevision).toBe(store.getConversation(conversationId).generationModelsRevision);
    expect(current.manifest.prompt).toBe(first.manifest.prompt); expect(identities(current)).toEqual(identities(first));
    expect(ai.generationPlans!.assertCurrent(conversationId, current.revision)).toEqual(current);
  });

  it.each(["sync", "async"] as const)("uses the locked target image model's output type before adapting an old video mode on a %s save", async route => {
    const first = save([image("video-proposal-to-image.png")]);
    const request: AiGenerationPlanInput = { prompt: first.manifest.prompt, count: first.manifest.count,
      materials: first.manifest.materials, settings: { modelName: DEFAULT_AI_GENERATION_MODELS.imageModel } };
    if (route === "async") {
      expectedAsyncSaves = 1; expectedVideoReferenceCalls = 1;
      vi.mocked(ai.generationPlans!.videoReferences).mockResolvedValue({});
    }
    const current = route === "async" ? await ai.generationPlans!.saveAsync(conversationId, request, first.revision)
      : ai.generationPlans!.save(conversationId, request, first.revision);
    expect(current.manifest.settings).toMatchObject({ modelName: DEFAULT_AI_GENERATION_MODELS.imageModel, mode: "image-generation",
      draftMode: false, smartBalance: false, audioEnabled: false });
    expect(current.manifest.prompt).toBe(first.manifest.prompt); expect(identities(current)).toEqual(identities(first));
    expect(ai.generationPlans!.assertCurrent(conversationId, current.revision)).toEqual(current);
  });
});
