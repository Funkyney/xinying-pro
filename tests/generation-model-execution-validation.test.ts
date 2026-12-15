import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import { AiGenerationPlanService, generationContextForModel } from "../src/main/ai/generation-plan";
import { inspectGenerationModelCatalog } from "../src/main/official-mcp/generation-model-adapter";
import { catalogCreateDocument, catalogImageModel, catalogVideoModel } from "./generation-model-catalog-fixture";
import { replaceDynamicModelProfiles, dynamicModelTargetMatches } from "../src/shared/model-profiles";
import { DEFAULT_AI_GENERATION_MODELS } from "../src/shared/ai-generation-models";
import { defaultQuickOptions, quickPlanInput } from "../src/shared/ai-quick-generation";
import { parseDirectorManifest } from "../src/core/director-manifest";

describe("dynamic models traverse shared, Core, Agent plan, store and quick validators", () => {
  let temporary: string, database: XinyingDatabase, core: XinyingService, store: AiStore, plans: AiGenerationPlanService;
  const image = catalogImageModel().model_name as string, video = catalogVideoModel().model_name as string;
  const url = "https://blueaivideo.com/avpAgent?projectId=catalog-project&sessionId=catalog-session";
  const activate = () => {
    const entries = inspectGenerationModelCatalog([catalogImageModel(), catalogVideoModel()], catalogCreateDocument());
    replaceDynamicModelProfiles("a".repeat(64), entries.map(entry => entry.profile!), { projectId: "catalog-project", sessionId: "catalog-session" });
  };
  const project = (other = false) => core.createProject({ name: "Synthetic preserved draft", prompt: "Keep exact prompt", platformWorkspaceId: "space", platformProjectId: "catalog",
    platformUrl: other ? "https://blueaivideo.com/avpAgent?projectId=other-project&sessionId=other-session" : url });
  beforeEach(() => {
    temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-model-validation-test-")); const paths = createAppPaths(temporary);
    database = new XinyingDatabase(paths.databasePath); core = new XinyingService(database, paths);
    store = new AiStore(database, { available: () => false, encrypt: value => value, decrypt: value => value });
    plans = new AiGenerationPlanService(store, new AiWorkspaceService(store, database), core); activate();
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("No network"); }));
  });
  afterEach(() => {
    plans.workbench.close(); replaceDynamicModelProfiles(null, []); database.close(); vi.unstubAllGlobals();
    const target = path.resolve(temporary); if (path.dirname(target) !== os.tmpdir() || !path.basename(target).startsWith("xinying-model-validation-test-")) throw Error("Unexpected cleanup target");
    fs.rmSync(target, { recursive: true, force: true });
  });
  it("keeps manual draft selection separate from exact execution target admission", () => {
    const p = project(), before = structuredClone(p);
    expect(core.updateProject(p.id, { modelName: image, mode: "image-generation", resolution: "2K", aspectRatio: "1:1" })).toMatchObject({ modelName: image });
    const other = core.getProject(project(true).id);
    expect(core.updateProject(other.id, { modelName: image, mode: "image-generation", resolution: "2K", aspectRatio: "1:1" })).toMatchObject({ modelName: image, prompt: other.prompt, platformUrl: other.platformUrl });
    expect(core.previewSubmission(other.id)).toMatchObject({ ready: false, warnings: expect.arrayContaining([expect.stringContaining("当前项目与对话")]) });
    expect(() => core.submitGeneration(other.id)).toThrow(expect.objectContaining({ code: "PROJECT_NOT_READY" }));
    expect(core.listJobs()).toEqual([]); expect(before.prompt).toBe(core.getProject(p.id).prompt);
    expect(dynamicModelTargetMatches(image, "https://evil.invalid/?projectId=catalog-project&sessionId=catalog-session")).toBe(false);
    expect(dynamicModelTargetMatches(image, `${url}&sessionId=other`)).toBe(false);
  });
  it("does not widen sparse video duration constraints in Core", () => {
    const p = project();
    core.updateProject(p.id, { modelName: video, mode: "text-to-video", duration: 4, resolution: "720p", aspectRatio: "16:9", audioEnabled: false });
    expect(() => core.updateProject(p.id, { duration: 6 })).toThrow("明确支持");
    expect(core.getProject(p.id).duration).toBe(4);
  });
  it("saves a human-locked dynamic model through the real Agent plan and retains old conversations when scope disappears", () => {
    const p = project(), conversation = store.create(p.id).conversation; store.ensureGenerationModels(conversation.id);
    store.setGenerationModels(conversation.id, { ...DEFAULT_AI_GENERATION_MODELS, imageModel: image }, 1);
    const saved = plans.save(conversation.id, { prompt: "Exact unchanged prompt", count: 1, materials: [], settings: { modelName: image, mode: "image-generation", resolution: "2K", aspectRatio: "1:1", networkEnabled: false } }, 0);
    expect(saved.manifest.settings?.modelName).toBe(image);
    expect(generationContextForModel(plans.context(conversation.id), undefined, true).choices.models).toContainEqual({ modelName: image, outputKind: "image" });
    replaceDynamicModelProfiles(null, []);
    expect(store.ensureGenerationModels(conversation.id).generationModels?.imageModel).toBe(image); expect(store.generationPlan(conversation.id)).toEqual(saved);
    expect(() => plans.assertCurrent(conversation.id, saved.revision)).toThrow();
    expect(core.listJobs()).toEqual([]); expect(fetch).not.toHaveBeenCalled();
  });
  it("rejects another conversation target's dynamic choice before changing its saved lock", () => {
    const p = project(true), conversation = store.create(p.id).conversation, before = store.ensureGenerationModels(conversation.id);
    expect(() => store.setGenerationModels(conversation.id, { ...DEFAULT_AI_GENERATION_MODELS, imageModel: image }, 1)).toThrow("目标不同");
    expect(store.getConversation(conversation.id)).toEqual(before);
  });
  it("builds a quick image request with the same dynamic profile then validates the exact Core manifest without uploading", () => {
    const p = project(), options = { ...defaultQuickOptions("text-image"), mode: "text-image" as const, modelName: image, aspectRatio: "1:1", resolution: "2K", imageBackground: "default" as const };
    const input = quickPlanInput("Keep exact quick prompt", options, []);
    const manifest = parseDirectorManifest({ version: 1, projectId: p.id, ...input });
    expect(core.validateDirectorRun(manifest).manifest.settings?.modelName).toBe(image);
    expect(core.listJobs()).toEqual([]); expect(fetch).not.toHaveBeenCalled();
  });
});
