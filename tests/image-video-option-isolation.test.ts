import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { parseDirectorManifest } from "../src/core/director-manifest";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import { AiGenerationPlanService } from "../src/main/ai/generation-plan";
import { generationOptions, resolveGenerationOptionsForOutput } from "../src/shared/generation-options";
import { projectGenerationSettings } from "../src/shared/project-draft";
import type { AiGenerationPlanInput } from "../src/shared/ai-contracts";
import type { ResultReuseInput } from "../src/shared/contracts";

describe("output-kind option isolation, not historical snapshot rewriting", () => {
  const video = { mode: "text-to-video" as const, modelName: "Seedance 2.5 全能参考", draftMode: true, smartBalance: true,
    autoPortraitAudit: false, promptOptimizer: true, inspiration: { camera: "static" } };

  it("keeps the historical generationOptions serializer unchanged and never mutates its inputs", () => {
    const before = structuredClone(video);
    expect(generationOptions(video)).toMatchObject({ draftMode: true, smartBalance: false, autoPortraitAudit: false, promptOptimizer: true });
    expect(video).toEqual(before);
  });

  it("clears only inherited video flags for an explicit image output without changing other options", () => {
    const before = structuredClone(video), patch = { mode: "image-generation" as const, modelName: "Seedream 5.5" };
    expect(resolveGenerationOptionsForOutput(video, patch)).toEqual({ supported: true, options: {
      autoPortraitAudit: false, promptOptimizer: true, draftMode: false, smartBalance: false, inspiration: { camera: "static" },
    } });
    expect(video).toEqual(before); expect(patch).toEqual({ mode: "image-generation", modelName: "Seedream 5.5" });
  });

  it.each(["draftMode", "smartBalance"] as const)("rejects an explicit image-only misuse of %s instead of silently clearing it", field => {
    expect(resolveGenerationOptionsForOutput(video, { mode: "image-generation", [field]: true })).toMatchObject({ supported: false, field, reason: expect.stringContaining("图片生成不支持") });
    expect(resolveGenerationOptionsForOutput(video, { mode: "image-generation", [field]: false }).supported).toBe(true);
  });

  it("preserves video draft semantics, explicit false and a normal video's balance setting", () => {
    expect(resolveGenerationOptionsForOutput(video, { draftMode: undefined })).toMatchObject({ supported: true, options: { draftMode: true, smartBalance: false } });
    expect(resolveGenerationOptionsForOutput(video, { draftMode: false })).toMatchObject({ supported: true, options: { draftMode: false, smartBalance: true } });
    expect(resolveGenerationOptionsForOutput({ ...video, draftMode: false }, {})).toMatchObject({ supported: true, options: { draftMode: false, smartBalance: true } });
  });

  it("does not infer an image mode merely because a model name changed", () => {
    expect(resolveGenerationOptionsForOutput(video, { modelName: "Seedream 5.5" })).toMatchObject({ supported: true, options: { draftMode: true } });
  });
});

describe("video draft to image plan: real isolated SQLite save/apply/job snapshots", () => {
  const parent = fs.realpathSync(os.tmpdir());
  const codec = { available: () => false, encrypt: (text: string) => text, decrypt: (text: string) => text };
  let temporary: string, db: XinyingDatabase, core: XinyingService, store: AiStore, plans: AiGenerationPlanService;
  let projectId: string, conversationId: string;
  const image = (settings: NonNullable<AiGenerationPlanInput["settings"]> = {}): AiGenerationPlanInput => ({
    prompt: "  保留现有创作内容。\n", count: 1, materials: [],
    settings: { mode: "image-generation", modelName: "Seedream 5.5", aspectRatio: "16:9", resolution: "2K", ...settings },
  });

  beforeEach(() => {
    temporary = fs.realpathSync(fs.mkdtempSync(path.join(parent, "xinying-output-option-isolation-")));
    const paths = createAppPaths(path.join(temporary, "synthetic-data"));
    db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    const project = core.createProject({ name: "Synthetic video draft", prompt: "旧视频草稿", modelName: "Seedance 2.5 全能参考", mode: "text-to-video",
      resolution: "480p", draftMode: true, smartBalance: false, autoPortraitAudit: false, promptOptimizer: true, networkEnabled: true,
      platformWorkspaceId: "synthetic-space", platformProjectId: "synthetic-project",
      platformUrl: "https://blueaivideo.com/agentlab?projectId=synthetic-project&sessionId=synthetic-session" });
    projectId = project.id; store = new AiStore(db, codec); conversationId = store.create(projectId).conversation.id;
    plans = new AiGenerationPlanService(store, new AiWorkspaceService(store, db), core);
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("Output isolation fixtures forbid every remote call"); }));
  });
  afterEach(() => {
    expect(fetch).not.toHaveBeenCalled(); vi.unstubAllGlobals(); vi.restoreAllMocks(); db.close();
    expect(path.dirname(temporary)).toBe(parent); expect(path.basename(temporary)).toMatch(/^xinying-output-option-isolation-/);
    expect(fs.lstatSync(temporary).isSymbolicLink()).toBe(false); expect(fs.realpathSync(temporary)).toBe(temporary);
    fs.rmSync(temporary, { recursive: true, force: true });
  });

  it("saves Seedream 5.5 16:9 2K from a 480p video draft without requiring false fields or modifying the workbench", () => {
    const before = core.getProject(projectId), input = image();
    const saved = plans.save(conversationId, input, 0);
    expect(saved.manifest.settings).toMatchObject({ mode: "image-generation", modelName: "Seedream 5.5", resolution: "2K", aspectRatio: "16:9",
      draftMode: false, smartBalance: false, autoPortraitAudit: false, promptOptimizer: true, networkEnabled: true });
    expect(saved.manifest.prompt).toBe(input.prompt); expect(saved.target.sessionId).toBe("synthetic-session");
    expect(core.getProject(projectId)).toEqual(before); expect(store.generationPlan(conversationId)).toEqual(saved); expect(core.listJobs()).toEqual([]);
    const edited = plans.save(conversationId, { ...image(), prompt: "只改提示词，不再重复手写开关" }, saved.revision);
    expect(edited.manifest.settings).toMatchObject({ resolution: "2K", draftMode: false, smartBalance: false });
    expect(core.getProject(projectId)).toEqual(before); expect(core.listJobs()).toEqual([]);
  });

  it("applies the same 2K/false settings and snapshots one local image job, without starting a worker or remote request", () => {
    const saved = plans.save(conversationId, image(), 0), applied = plans.apply(conversationId, saved.revision, true);
    expect(applied.project).toMatchObject({ mode: "image-generation", resolution: "2K", draftMode: false, smartBalance: false });
    expect(applied.plan.manifest.settings).toMatchObject({ mode: "image-generation", resolution: "2K", draftMode: false, smartBalance: false });
    const job = core.submitGeneration(projectId);
    expect(job.parameters).toMatchObject({ mode: "image-generation", modelName: "Seedream 5.5", aspectRatio: "16:9", resolution: "2K", draftMode: false, smartBalance: false });
    expect(job.status).toBe("queued"); expect(core.listJobs()).toHaveLength(1);
  });

  it("uses identical isolation for a direct manifest's validation and preparation, not just the Agent wrapper", () => {
    const manifest = parseDirectorManifest({ version: 1, projectId, ...image(), replaceMaterials: true });
    const before = core.getProject(projectId), validated = core.validateDirectorRun(manifest);
    expect(validated.project).toEqual(before); expect(core.getProject(projectId)).toEqual(before);
    const prepared = core.prepareDirectorRun(manifest);
    expect(prepared.project).toMatchObject({ mode: "image-generation", resolution: "2K", draftMode: false, smartBalance: false });
    expect(core.listJobs()).toEqual([]);
  });

  it("isolates the manual workbench update without changing network, audit, optimization or identity settings", () => {
    core.updateProject(projectId, { draftMode: false, smartBalance: true, resolution: "1080p" });
    const before = core.getProject(projectId);
    const next = core.updateProject(projectId, { mode: "image-generation", modelName: "Seedream 5.5", resolution: "2K" });
    expect(next).toMatchObject({ mode: "image-generation", resolution: "2K", draftMode: false, smartBalance: false,
      networkEnabled: before.networkEnabled, autoPortraitAudit: before.autoPortraitAudit, promptOptimizer: before.promptOptimizer,
      platformUrl: before.platformUrl, platformProjectId: before.platformProjectId, platformWorkspaceId: before.platformWorkspaceId });
    expect(core.listJobs()).toEqual([]);
  });

  it.each(["draftMode", "smartBalance"] as const)("rejects explicit image %s=true before replacing a good proposal, applying or enqueueing", field => {
    const valid = plans.save(conversationId, image(), 0), before = core.getProject(projectId);
    expect(() => plans.save(conversationId, image({ [field]: true }), valid.revision)).toThrow(expect.objectContaining({ code: "IMAGE_VIDEO_OPTION_UNSUPPORTED" }));
    expect(() => core.updateProject(projectId, { ...image().settings, [field]: true })).toThrow(expect.objectContaining({ code: "IMAGE_VIDEO_OPTION_UNSUPPORTED" }));
    const manifest = parseDirectorManifest({ version: 1, projectId, ...image({ [field]: true }), replaceMaterials: true });
    expect(() => core.validateDirectorRun(manifest)).toThrow(expect.objectContaining({ code: "IMAGE_VIDEO_OPTION_UNSUPPORTED" }));
    expect(() => core.prepareDirectorRun(manifest)).toThrow(expect.objectContaining({ code: "IMAGE_VIDEO_OPTION_UNSUPPORTED" }));
    expect(store.generationPlan(conversationId)).toEqual(valid); expect(core.getProject(projectId)).toEqual(before); expect(core.listJobs()).toEqual([]);
  });

  it("preserves the old full video settings and restores legitimate 480p draft behavior on an explicit switch back", () => {
    const before = core.getProject(projectId), videoSettings = projectGenerationSettings(before);
    const saved = plans.save(conversationId, image(), 0), applied = plans.apply(conversationId, saved.revision, true);
    expect(before.draftMode).toBe(true); expect(applied.project.draftMode).toBe(false); expect(videoSettings.draftMode).toBe(true);
    const video = plans.save(conversationId, { prompt: "恢复原视频样片方案", count: 1, materials: [], settings: videoSettings }, applied.plan.revision);
    expect(core.getProject(projectId).mode).toBe("image-generation");
    expect(video.manifest.settings).toMatchObject({ mode: "text-to-video", draftMode: true, resolution: "480p" });
    const restored = plans.apply(conversationId, video.revision, true);
    expect(restored.project).toMatchObject({ mode: "text-to-video", modelName: before.modelName, resolution: "480p", draftMode: true, videoFormat: "mp4" });
    expect(core.listJobs()).toEqual([]);
  });

  it("preserves revision fencing and refuses a stale image proposal after a newer edit", () => {
    const initial = plans.save(conversationId, image(), 0);
    const latest = plans.save(conversationId, { ...image(), prompt: "后来的编辑" }, initial.revision);
    expect(() => plans.save(conversationId, image(), initial.revision)).toThrow("生成方案已被修改");
    expect(store.generationPlan(conversationId)).toEqual(latest); expect(core.listJobs()).toEqual([]);
  });

  it("rejects an explicit image draft on creation rather than inventing a 480p image project", () => {
    const count = core.listProjects().length;
    expect(() => core.createProject({ name: "invalid", ...image({ draftMode: true }).settings })).toThrow(expect.objectContaining({ code: "IMAGE_VIDEO_OPTION_UNSUPPORTED" }));
    expect(core.listProjects()).toHaveLength(count);
  });

  function legacyImageResult() {
    core.updateProject(projectId, { ...image().settings });
    const job = core.submitGeneration(projectId);
    core.recordJobExecutionState(job.id, { executionEngine: "official-mcp" });
    core.recordJobExecutionState(job.id, { executionEngine: "official-mcp",
      officialReceipt: { taskId: 901, eventId: 801, projectId: "synthetic-project", sessionId: "synthetic-session" },
      officialAttempt: { state: "accepted", actor: "a".repeat(64), projectId: "synthetic-project", sessionId: "synthetic-session" },
      officialOutputs: [{ url: "https://fixture.invalid/never-requested.png", mediaKind: "image" }],
    }, { status: "completed", platformTaskId: "official:901", outputUrl: "https://fixture.invalid/never-requested.png" });
    // A synthetic old snapshot, never a real receipt or filesystem original.
    // New reuse must not copy these obsolete video flags or rewrite the source.
    const parameters = { ...core.getJob(job.id).parameters, draftMode: true, smartBalance: true };
    db.db.prepare("UPDATE jobs SET parameters_json = ? WHERE id = ?").run(JSON.stringify(parameters), job.id);
    const result = core.listResults(projectId)[0], original = core.getJob(job.id);
    const input: ResultReuseInput = { requestId: randomUUID(), prompt: "只修改图片", mode: "image-generation", modelName: "Seedream 5.5",
      aspectRatio: "16:9", resolution: "2K", count: 1, duration: 5, audioEnabled: false, videoFormat: "mp4", networkEnabled: true };
    return { result, original, input };
  }

  it("isolates inherited video flags in result re-edit snapshots while leaving an old image result immutable", () => {
    const source = legacyImageResult(), preview = core.previewResultReuse(source.result.id, source.input);
    const batch = core.submitResultReuse(source.result.id, source.input, preview.fingerprint);
    expect(batch.jobs).toHaveLength(1);
    expect(batch.jobs[0].parameters).toMatchObject({ mode: "image-generation", resolution: "2K", draftMode: false, smartBalance: false });
    expect(core.getJob(source.original.id)).toEqual(source.original); expect(core.listJobs()).toHaveLength(2);
  });

  it.each(["draftMode", "smartBalance"] as const)("rejects an explicit image re-edit %s flag without another local job", field => {
    const source = legacyImageResult(), input = { ...source.input, [field]: true };
    expect(() => core.previewResultReuse(source.result.id, input)).toThrow(expect.objectContaining({ code: "IMAGE_VIDEO_OPTION_UNSUPPORTED" }));
    expect(() => core.submitResultReuse(source.result.id, input)).toThrow(expect.objectContaining({ code: "IMAGE_VIDEO_OPTION_UNSUPPORTED" }));
    expect(core.getJob(source.original.id)).toEqual(source.original); expect(core.listJobs()).toHaveLength(1);
  });
});
