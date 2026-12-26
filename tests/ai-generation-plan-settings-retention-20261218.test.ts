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
import { inspectGenerationModelCatalog } from "../src/main/official-mcp/generation-model-adapter";
import { DEFAULT_AI_GENERATION_MODELS } from "../src/shared/ai-generation-models";
import { replaceDynamicModelProfiles } from "../src/shared/model-profiles";
import type { AiGenerationPlanInput } from "../src/shared/ai-contracts";
import type { JsonObject } from "../src/main/official-mcp/transport";

const fixture = (name: string): JsonObject => JSON.parse(fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));
const models = Object.values(fixture("official-generation-models-20261218.json").data.model_config_list).flat() as JsonObject[];
const profiles = inspectGenerationModelCatalog(models.filter(model => model.model_variant.startsWith("happywan-prime:")), fixture("official-generation-create-20261218.json")).map(entry => entry.profile!);
const target = { projectId: "retained-plan-project", sessionId: "retained-plan-session" };
const platformUrl = `https://blueaivideo.com/agentlab?projectId=${target.projectId}&sessionId=${target.sessionId}`;
const parent = fs.realpathSync(os.tmpdir()), codec = { available: () => false, encrypt: (value: string) => value, decrypt: (value: string) => value };

describe("AI proposal partial settings retain the same-target saved model, not the unrelated workbench", () => {
  let directory: string, db: XinyingDatabase, core: XinyingService, store: AiStore, plans: AiGenerationPlanService, projectId: string, conversationId: string;
  const firstInput = (): AiGenerationPlanInput => ({ prompt: "Original proposal", count: 1, materials: [], settings: {
    modelName: "HappyWan 首尾帧", mode: "text-to-video", duration: 37, aspectRatio: "4:3", resolution: "720p", videoFormat: "mp4",
    audioEnabled: false, networkEnabled: false, draftMode: false, smartBalance: false, promptOptimizer: false, autoPortraitAudit: false,
    imageBackground: "default", imageOutputFormat: "default", inspiration: {},
  } });
  const promptOnly = (): AiGenerationPlanInput => ({ prompt: "Only change the prompt", count: 1, materials: [] });
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("Plan-retention tests must not call a remote service"); }));
    replaceDynamicModelProfiles("a".repeat(64), profiles, target);
    directory = fs.realpathSync(fs.mkdtempSync(path.join(parent, "xinying-plan-settings-retention-")));
    const paths = createAppPaths(path.join(directory, "synthetic-data")); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    const project = core.createProject({ name: "Unrelated workbench draft", prompt: "Do not overwrite this", platformWorkspaceId: "synthetic-space", platformProjectId: "synthetic-catalog", platformUrl,
      modelName: "Seedance 2.5 全能参考", mode: "text-to-video", duration: 8, resolution: "1080p", aspectRatio: "16:9", videoFormat: "mp4",
      autoPortraitAudit: true, audioEnabled: true, networkEnabled: true, smartBalance: true, promptOptimizer: true, draftMode: false });
    projectId = project.id; store = new AiStore(db, codec); conversationId = store.create(projectId).conversation.id;
    const workspace = new AiWorkspaceService(store, db); workspace.grant(conversationId, { root: directory, mode: "read-only", cloudAnalysis: true, platformUpload: false });
    plans = new AiGenerationPlanService(store, workspace, core);
  });
  afterEach(() => {
    expect(fetch).not.toHaveBeenCalled(); expect(core.listJobs()).toEqual([]); expect(core.listPortraits()).toEqual([]);
    vi.restoreAllMocks(); vi.unstubAllGlobals(); replaceDynamicModelProfiles(null, []); db.close();
    if (path.dirname(directory) !== parent || !path.basename(directory).startsWith("xinying-plan-settings-retention-")
      || fs.lstatSync(directory).isSymbolicLink() || fs.realpathSync(directory) !== directory) throw Error("Unexpected synthetic retention fixture cleanup target");
    fs.rmSync(directory, { recursive: true, force: true });
  });

  it.each(["sync", "async"] as const)("retains every saved setting on a %s prompt-only save while the workbench uses another model", async route => {
    const originalProject = core.getProject(projectId), first = plans.save(conversationId, firstInput(), 0), request = promptOnly(), before = structuredClone(request);
    const next = route === "async" ? await plans.saveAsync(conversationId, request, first.revision) : plans.save(conversationId, request, first.revision);
    expect(next.manifest.settings).toEqual(first.manifest.settings);
    expect(next.manifest.prompt).toBe(request.prompt); expect(next.target).toEqual(first.target);
    expect(core.getProject(projectId)).toEqual(originalProject); expect(request).toEqual(before);
    expect(store.generationPlan(conversationId)).toEqual(next);
  });

  it("merges only explicitly changed settings and preserves resolution, aspect, duration and model", () => {
    const first = plans.save(conversationId, firstInput(), 0);
    const next = plans.save(conversationId, { ...promptOnly(), settings: { audioEnabled: true } }, first.revision);
    expect(next.manifest.settings).toEqual({ ...first.manifest.settings, audioEnabled: true });
    const sameModel = plans.save(conversationId, { ...promptOnly(), settings: { modelName: "HappyWan 首尾帧" } }, next.revision);
    expect(sameModel.manifest.settings).toEqual(next.manifest.settings);
  });

  it.each(["sync", "async"] as const)("enforces the saved model against a changed human model lock on a %s omitted-model save", async route => {
    const first = plans.save(conversationId, firstInput(), 0);
    store.setGenerationModels(conversationId, { ...DEFAULT_AI_GENERATION_MODELS, videoModel: "HappyWan 首尾帧" }, 0);
    store.setGenerationModels(conversationId, { ...DEFAULT_AI_GENERATION_MODELS }, 1);
    const prepare = vi.spyOn(core, "prepareMedia");
    if (route === "async") await expect(plans.saveAsync(conversationId, promptOnly(), first.revision)).rejects.toThrow("模型已锁定");
    else expect(() => plans.save(conversationId, promptOnly(), first.revision)).toThrow("模型已锁定");
    expect(prepare).not.toHaveBeenCalled(); expect(store.generationPlan(conversationId)).toEqual(first);
  });

  it("accepts an unchanged HappyWan lock with omitted settings even though the workbench is Seedance", async () => {
    const first = plans.save(conversationId, firstInput(), 0);
    store.setGenerationModels(conversationId, { ...DEFAULT_AI_GENERATION_MODELS, videoModel: "HappyWan 首尾帧" }, 0);
    const next = await plans.saveAsync(conversationId, promptOnly(), first.revision);
    expect(next.manifest.settings).toEqual(first.manifest.settings); expect(next.generationModelsRevision).toBe(1);
  });

  it("adapts an explicitly selected new model while preserving valid fields and rejecting invalid same-model edits", () => {
    const first = plans.save(conversationId, firstInput(), 0), historical = structuredClone(first), workbench = core.getProject(projectId);
    const requested = { ...promptOnly(), settings: { modelName: "Seedance 2.5 全能参考" } }, before = structuredClone(requested);
    const next = plans.save(conversationId, requested, first.revision);
    expect(next.manifest.settings).toMatchObject({ modelName: "Seedance 2.5 全能参考", duration: 30, aspectRatio: "4:3", resolution: "720p", autoPortraitAudit: true,
      promptOptimizer: false, smartBalance: false, networkEnabled: false, draftMode: false, videoFormat: "mp4", audioEnabled: false });
    expect(next.manifest.prompt).toBe(requested.prompt); expect(next.manifest.materials).toEqual(first.manifest.materials);
    expect(next.manifest.count).toBe(first.manifest.count); expect(next.target).toEqual(first.target);
    expect(first).toEqual(historical); expect(requested).toEqual(before); expect(core.getProject(projectId)).toEqual(workbench);
    expect(() => plans.save(conversationId, { ...promptOnly(), settings: { modelName: "Seedance 2.5 全能参考", duration: 37 } }, next.revision)).toThrow("时长范围");
    expect(store.generationPlan(conversationId)).toEqual(next);
    const explicitSameModel = plans.save(conversationId, { ...promptOnly(), settings: { modelName: "Seedance 2.5 全能参考", duration: 8, autoPortraitAudit: false } }, next.revision);
    expect(explicitSameModel.manifest.settings).toEqual({ ...next.manifest.settings, duration: 8, autoPortraitAudit: false });
    expect(core.getProject(projectId)).toEqual(workbench);
  });

  it.each(["target", "target-revision"] as const)("does not inherit another %s's old proposal settings", kind => {
    const first = plans.save(conversationId, firstInput(), 0);
    if (kind === "target-revision") store.update(conversationId, { targetRevision: (first.targetRevision ?? 0) + 1 });
    else store.saveGenerationPlan({ ...first, revision: 2, target: { ...first.target, sessionId: "old-other-session", platformUrl: platformUrl.replace(target.sessionId, "old-other-session") } }, first.revision);
    const next = plans.save(conversationId, promptOnly(), kind === "target" ? 2 : first.revision);
    expect(next.manifest.settings).toMatchObject({ modelName: "Seedance 2.5 全能参考", duration: 8, resolution: "1080p", aspectRatio: "16:9" });
    expect(next.target.sessionId).toBe(target.sessionId);
  });

  it("rejects a stale save revision before source preparation instead of merging any stale settings", async () => {
    const first = plans.save(conversationId, firstInput(), 0), prepare = vi.spyOn(core, "prepareMedia");
    await expect(plans.saveAsync(conversationId, promptOnly(), 0)).rejects.toThrow("已被修改");
    expect(prepare).not.toHaveBeenCalled(); expect(store.generationPlan(conversationId)).toEqual(first);
  });

  it("does not carry asynchronously frozen settings across a new human target revision", async () => {
    const first = plans.save(conversationId, firstInput(), 0), prepare = core.prepareMedia.bind(core);
    vi.spyOn(core, "prepareMedia").mockImplementationOnce((files, count, action, guard) => {
      store.update(conversationId, { targetRevision: (first.targetRevision ?? 0) + 1 });
      return prepare(files, count, action, guard);
    });
    await expect(plans.saveAsync(conversationId, promptOnly(), first.revision)).rejects.toThrow("生成目标已变化");
    expect(store.generationPlan(conversationId)).toEqual(first);
  });

  it("uses the retained plan's model for new video material routing instead of registering the workbench's Seedance portrait", () => {
    const image = path.join(directory, "synthetic.png"), video = path.join(directory, "synthetic.mp4");
    fs.writeFileSync(image, "offline image identity; never decoded/uploaded"); fs.writeFileSync(video, "offline video identity; never decoded/uploaded");
    const first = plans.save(conversationId, { ...firstInput(), settings: { ...firstInput().settings, modelName: "HappyWan 全能参考", mode: "reference-to-video" }, materials: [{ kind: "file", path: image }] }, 0);
    const next = plans.save(conversationId, { ...promptOnly(), materials: [{ kind: "file", path: video }] }, first.revision);
    expect(next.manifest.settings?.modelName).toBe("HappyWan 全能参考");
    expect(next.authorizationCount).toBe(0); expect(next.manifest.materials[0]).toMatchObject({ authorizeAsPortrait: false });
    expect(next.manifest.materials[0]).not.toHaveProperty("containsPerson", false);
  });
});
