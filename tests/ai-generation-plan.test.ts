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
import { modelProfile, replaceDynamicModelProfiles, XINYING_MODEL_PROFILES } from "../src/shared/model-profiles";
import { inspectGenerationModelCatalog } from "../src/main/official-mcp/generation-model-adapter";
import { AiSkillManager } from "../src/main/ai/skills";
import { AiToolServer, AI_FILE_TOOLS, AI_PLAN_TOOLS } from "../src/main/ai/tool-server";
import { parseMaterialKey } from "../src/shared/material-order";
import type { AiGenerationPlanInput } from "../src/shared/ai-contracts";
import { projectDraft, projectGenerationSettings, resolveProjectDraft } from "../src/shared/project-draft";

describe("AI generation plan → existing workbench (local fixtures, no platform calls)", () => {
  let root: string; let content: string; let db: XinyingDatabase; let core: XinyingService; let store: AiStore;
  let workspace: AiWorkspaceService; let plans: AiGenerationPlanService; let conversationId: string; let projectId: string;
  const codec = { available: () => false, encrypt: (text: string) => text, decrypt: (text: string) => text };
  const file = (name: string, text = name) => { const target = path.join(content, name); fs.writeFileSync(target, text); return target; };
  const proposal = (patch: Partial<AiGenerationPlanInput> = {}): AiGenerationPlanInput => ({ prompt: "  @图1 保留原文\n@图2 第二张\n", count: 3, materials: [{ kind: "file", path: file("second.png") }, { kind: "file", path: file("first.png") }], ...patch });
  const klingProposal = (): AiGenerationPlanInput => {
    const fixture = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "fixtures/official-generation-model-update-20261223.json"), "utf8"));
    const model = fixture.models.find((item: { model_variant: string }) => item.model_variant === "kling-v4-5-preview:img2video");
    const entry = inspectGenerationModelCatalog([model], fixture.createDocument)[0];
    expect(entry.status).toBe("compatible"); expect(entry.profile).toBeDefined();
    replaceDynamicModelProfiles("a".repeat(64), [entry.profile!], { projectId: "remote-project", sessionId: "official-session" });
    const value = proposal();
    return { ...value, materials: value.materials.map((item, index) => ({ ...item, role: index === 0 ? "first-frame" : "last-frame" })),
      settings: { modelName: entry.profile!.name, mode: "first-last-frame", aspectRatio: "自适应", duration: 5, resolution: "1080p",
        audioEnabled: false, autoPortraitAudit: false, promptOptimizer: false, smartBalance: false, draftMode: false, networkEnabled: false, videoFormat: "mp4" } };
  };
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-plan-")); content = path.join(root, "创作资料"); fs.mkdirSync(content);
    const paths = createAppPaths(path.join(root, "pro-data")); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    const project = core.createProject({ name: "广告片", prompt: "现有草稿", platformWorkspaceId: "team", platformProjectId: "catalog-id-not-remote-id",
      platformUrl: "https://blueaivideo.com/agentlab?projectId=remote-project&sessionId=official-session&tab=generation" }); projectId = project.id;
    store = new AiStore(db, codec); conversationId = store.create(projectId).conversation.id;
    workspace = new AiWorkspaceService(store, db); workspace.grant(conversationId, { root: content, mode: "read-only", cloudAnalysis: true, platformUpload: false });
    plans = new AiGenerationPlanService(store, workspace, core);
  });
  afterEach(() => {
    vi.restoreAllMocks(); replaceDynamicModelProfiles(null, []); db.close();
    if (path.dirname(root) === os.tmpdir() && path.basename(root).startsWith("xinying-ai-plan-")) fs.rmSync(root, { recursive: true, force: true });
  });
  it("saves exact prompt/order/count and distinct local, catalog, remote and official session IDs without mutating a project", () => {
    const input = proposal(); const original = core.getProject(projectId);
    const plan = plans.save(conversationId, input, 0, true);
    expect(plan.target).toMatchObject({ localProjectId: projectId, catalogProjectId: "catalog-id-not-remote-id", remoteProjectId: "remote-project", sessionId: "official-session" });
    expect(plan.target.sessionId).not.toBe(conversationId); expect(plan.manifest.prompt).toBe(input.prompt); expect(plan.manifest.count).toBe(3);
    expect(plan.manifest.materials).toEqual(input.materials.map(item => ({ ...item, authorizeAsPortrait: false })));
    expect(plan.materialLabels).toEqual(["@图1", "@图2"]); expect(plan.manifest.settings?.autoPortraitAudit).toBe(true); expect(plan.authorizationCount).toBe(0);
    expect(core.getProject(projectId)).toEqual(original); expect(core.listReferences(projectId)).toEqual([]); expect(core.listJobs()).toEqual([]);
    expect(new AiStore(db, codec).get(conversationId).generationPlan).toEqual(plan);
  });
  it("persists unresolved reference associations across manual/AI saves and requires a version-bound human review", () => {
    const first = plans.save(conversationId, proposal(), 0);
    const changed = { ...first.manifest, materials: [...first.manifest.materials].reverse() };
    const input = { prompt: changed.prompt, materials: changed.materials, count: changed.count, settings: changed.settings };
    const saved = plans.save(conversationId, input, first.revision);
    expect(saved.referenceReview?.materials).toEqual(first.manifest.materials);
    expect(() => plans.assertCurrent(conversationId, saved.revision)).toThrow("引用");
    const again = plans.save(conversationId, input, saved.revision, true);
    expect(new AiStore(db, codec).generationPlan(conversationId)?.referenceReview).toEqual(saved.referenceReview);
    expect(again.referenceReview).toEqual(saved.referenceReview);
    expect(() => plans.apply(conversationId, again.revision, true)).toThrow("引用");
    expect(() => plans.confirmReferences(conversationId, saved.revision)).toThrow("变化");
    const confirmed = plans.confirmReferences(conversationId, again.revision);
    expect(confirmed.referenceReview).toBeUndefined(); expect(confirmed.revision).toBe(again.revision + 1);
    expect(plans.assertCurrent(conversationId, confirmed.revision)).toEqual(confirmed);
    expect(core.listJobs()).toEqual([]);
  });
  it("accepts only an exact mechanically verified prompt remap, not arbitrary AI prose edits", () => {
    const first = plans.save(conversationId, proposal(), 0);
    const { prompt: _prompt, ...input } = { ...first.manifest, materials: [...first.manifest.materials].reverse() };
    const second = plans.save(conversationId, { count: input.count, materials: input.materials, settings: input.settings, prompt: "@图1 改写了整段" }, 1, true);
    expect(second.referenceReview).toBeDefined();
    const synced = first.manifest.prompt.replace("@图1", "@TEMP").replace("@图2", "@图1").replace("@TEMP", "@图2");
    const third = plans.save(conversationId, { count: input.count, materials: input.materials, settings: input.settings, prompt: synced }, 2);
    expect(third.referenceReview).toBeUndefined();
  });
  it("keeps a single surviving first image usable when its label/source did not change", () => {
    const first = plans.save(conversationId, klingProposal(), 0);
    const saved = plans.save(conversationId, { prompt: "仅使用 @图1 作为首帧，镜头缓慢推进。", count: 1,
      materials: [{ ...first.manifest.materials[0], role: "first-frame" }], settings: { ...first.manifest.settings, mode: "image-to-video" } }, first.revision, true);
    expect(saved.materialLabels).toEqual(["@图1"]); expect(saved.referenceReview).toBeUndefined();
    expect(saved.manifest.settings?.mode).toBe("image-to-video");
    expect(plans.assertCurrent(conversationId, saved.revision)).toEqual(saved);
    expect(new AiStore(db, codec).generationPlan(conversationId)?.referenceReview).toBeUndefined();
    expect(core.listJobs()).toEqual([]); expect(core.listReferences(projectId)).toEqual([]);
  });
  it("requires current-version review when @图1 now points to the old second image", () => {
    const first = plans.save(conversationId, klingProposal(), 0);
    const saved = plans.save(conversationId, { prompt: "仅使用 @图1 作为首帧", count: 1,
      materials: [{ ...first.manifest.materials[1], role: "first-frame" }], settings: { ...first.manifest.settings, mode: "image-to-video" } }, first.revision, true);
    expect(saved.referenceReview).toBeDefined(); expect(() => plans.assertCurrent(conversationId, saved.revision)).toThrow("引用");
    expect(() => plans.confirmReferences(conversationId, first.revision)).toThrow("变化");
    const confirmed = plans.confirmReferences(conversationId, saved.revision);
    expect(confirmed.referenceReview).toBeUndefined(); expect(plans.assertCurrent(conversationId, confirmed.revision)).toEqual(confirmed);
    expect(core.listJobs()).toEqual([]);
  });
  it("tells the model the local draft name is not the official project name without changing its target", () => {
    const before = core.getProject(projectId), context = plans.context(conversationId);
    const result = generationContextForModel(context, undefined, false, false);
    expect(result.notes).toContain("target.name只是本地草稿名，不是官网项目名；官网目标以remoteProjectId和sessionId为准，不能按名称推测、更换或新建项目会话。");
    expect(result.target).toEqual(context.target); expect(core.getProject(projectId)).toEqual(before); expect(core.listJobs()).toEqual([]);
  });
  it("distinguishes automatic video reference review from generation submission in the model-facing context", () => {
    const before = core.getProject(projectId), notes = plans.context(conversationId).notes.join("\n");
    expect(notes).toContain("已有素材上传权限"); expect(notes).toContain("提前在后台上传并申请独立审核");
    expect(notes).toContain("不等于审核通过"); expect(notes).not.toContain("不上传、不授权、不生成");
    expect(core.getProject(projectId)).toEqual(before); expect(core.listJobs()).toEqual([]);
  });
  it("retains the disclosed Pro-owned policy when a saved plan is applied then manually submitted, including after SQLite reopen", () => {
    const plan = plans.save(conversationId, proposal(), 0);
    const applied = plans.apply(conversationId, plan.revision, true);
    expect(applied.project).toHaveProperty("generationExecution", plan.manifest.execution);
    core.updateProject(projectId, { prompt: "@图1 手动改稿，@图2 保留原顺序" });
    const paths = core.paths; db.close(); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    const batch = core.submitGenerationBatch(projectId, 3);
    expect(batch.jobs).toHaveLength(3);
    for (const job of batch.jobs) {
      expect(job.parameters.generationExecution).toEqual(plan.manifest.execution);
      expect(job.parameters.platformUrl).toBe(plan.target.platformUrl);
      expect(job.parameters.networkEnabled).toBe(true); expect(job.parameters.autoPortraitAudit).toBe(true);
      expect(job.promptSnapshot).toBe("@图1 手动改稿，@图2 保留原顺序");
    }
  });
  it("clears inherited execution ownership on an explicit target change, and never enables it for a legacy manifest", () => {
    const plan = plans.save(conversationId, proposal(), 0); plans.apply(conversationId, plan.revision, true);
    expect(core.getProject(projectId).generationExecution).toEqual(plan.manifest.execution);
    const target = "https://blueaivideo.com/agentlab?projectId=remote-project&sessionId=native-session&tab=generation";
    core.updateProject(projectId, { platformUrl: target });
    expect(core.getProject(projectId).generationExecution).toBeUndefined();
    expect(core.submitGenerationBatch(projectId, 1).jobs[0].parameters.generationExecution).toBeUndefined();
    const legacy = { ...plan.manifest, execution: undefined };
    core.prepareDirectorRun(legacy);
    expect(core.getProject(projectId).generationExecution).toBeUndefined();
  });
  it("restores and redoes plan execution provenance with workbench backups without changing any queued job", () => {
    const plan = plans.save(conversationId, proposal(), 0);
    const applied = plans.apply(conversationId, plan.revision, true);
    const jobs = core.submitGenerationBatch(projectId, 1).jobs;
    core.cancelJob(jobs[0].id);
    const frozen = core.getJob(jobs[0].id);
    const preview = plans.workbench.preview(conversationId, applied.backupId);
    const restored = plans.workbench.restore(conversationId, applied.backupId, preview.token, true);
    expect(restored.project.generationExecution).toBeUndefined();
    const redoPreview = plans.workbench.preview(conversationId, restored.backupId);
    const redone = plans.workbench.restore(conversationId, restored.backupId, redoPreview.token, true);
    expect(redone.project.generationExecution).toEqual(plan.manifest.execution);
    expect(core.getJob(jobs[0].id)).toEqual(frozen);
  });
  it("cannot enable execution ownership with an ordinary renderer draft or silently keep it for a legacy preparation", () => {
    const execution = { conversationScope: "pro-local", webCompatibility: "new-owned-session" } as const;
    core.updateProject(projectId, { prompt: "a normal draft", generationExecution: execution } as never);
    expect(core.getProject(projectId).generationExecution).toBeUndefined();
    const plan = plans.save(conversationId, proposal(), 0); plans.apply(conversationId, plan.revision, true);
    expect(core.getProject(projectId).generationExecution).toEqual(execution);
    core.prepareDirectorRun({ ...plan.manifest, execution: undefined });
    expect(core.getProject(projectId).generationExecution).toBeUndefined();
  });
  it("rejects corrupted persisted execution metadata rather than silently treating it as an old exact-session draft", () => {
    db.db.prepare("UPDATE projects SET generation_options_json = ? WHERE id = ?")
      .run(JSON.stringify({ generationExecution: { conversationScope: "pro-local", webCompatibility: "adopt-current" } }), projectId);
    expect(() => core.getProject(projectId)).toThrow("执行策略已损坏");
    expect(core.listJobs()).toEqual([]);
  });
  it("carries WebP and mixed-media references through the AI plan, workbench and immutable batch without conversion or separate image authorization", () => {
    const webp = file("person.WEBP", "webp-original"), video = file("motion.mov"), audio = file("music.wav");
    const input = proposal({ prompt: "  @图1 人物参考，@视频1 动作，@音频1 节奏。\r\n", count: 2,
      materials: [{ kind: "file", path: video, containsPerson: false }, { kind: "file", path: webp, role: "character", containsPerson: true }, { kind: "file", path: audio }] });
    const plan = plans.save(conversationId, input, 0, true);
    expect(plan.materialLabels).toEqual(["@视频1", "@图1", "@音频1"]); expect(plan.authorizationCount).toBe(0);
    expect(core.listReferences(projectId)).toEqual([]); expect(core.listPortraits()).toEqual([]);
    const applied = plans.apply(conversationId, plan.revision, true);
    expect(applied.project.prompt).toBe(input.prompt); expect(applied.project.autoPortraitAudit).toBe(true);
    const batch = core.submitGenerationBatch(projectId, plan.manifest.count);
    for (const job of batch.jobs) {
      expect(job.promptSnapshot).toBe(input.prompt);
      expect(job.references.map(item => item.name)).toEqual(["motion.mov", "person.WEBP", "music.wav"]);
      expect(job.references.map(item => item.mimeType)).toEqual(["video/quicktime", "image/webp", "audio/wav"]);
      expect(job.parameters.autoPortraitAudit).toBe(true);
      expect(fs.readFileSync(job.references[1].filePath)).toEqual(fs.readFileSync(webp));
    }
    expect(core.listPortraits()).toEqual([]); expect(core.listJobs()).toHaveLength(2);
    expect(new AiStore(db, codec).get(conversationId).generationPlan?.materialLabels).toEqual(plan.materialLabels);
  });
  it("checks workspace/cloud access before the existing validator can read or hash a file", () => {
    const validate = vi.spyOn(core, "validateDirectorRun"); const outside = path.join(root, "outside.png"); fs.writeFileSync(outside, "outside");
    expect(() => plans.save(conversationId, proposal({ materials: [{ kind: "file", path: outside }] }), 0, true)).toThrow("超出授权");
    expect(validate).not.toHaveBeenCalled();
    workspace.grant(conversationId, { root: content, mode: "read-only", cloudAnalysis: false, platformUpload: false });
    expect(() => plans.save(conversationId, proposal(), 0, true)).toThrow("云端模型"); expect(validate).not.toHaveBeenCalled();
    const local = plans.save(conversationId, proposal(), 0); expect(local.revision).toBe(1);
    expect(() => plans.context(conversationId, true)).toThrow("云端模型");
    workspace.revoke(conversationId); validate.mockClear();
    expect(() => plans.apply(conversationId, 1, true)).toThrow("授权本地工作区"); expect(validate).not.toHaveBeenCalled();
  });
  it("saves the editor's frozen settings across live workbench drift and backs up the newer draft before explicit apply", () => {
    core.updateProject(projectId, { modelName: "Seedance 2.5 全能参考(海外版)", draftMode: true, resolution: "480p", videoFormat: "mp4",
      aspectRatio: "9:16", audioEnabled: false, networkEnabled: false, autoPortraitAudit: false, promptOptimizer: true });
    const input = proposal({ materials: [] }); const initial = plans.save(conversationId, input, 0);
    const settings = projectGenerationSettings(resolveProjectDraft(initial.project, { duration: 12 }));
    const live = core.updateProject(projectId, { prompt: "工作台另一处的新草稿", modelName: "Seedance 2.5 全能参考", draftMode: false, aspectRatio: "16:9",
      resolution: "1080p", videoFormat: "mov", audioEnabled: true, networkEnabled: true, autoPortraitAudit: true, promptOptimizer: false, smartBalance: true });
    const saved = plans.save(conversationId, { ...input, settings }, initial.revision);
    expect(saved.manifest.settings).toEqual(settings); expect(saved.project).toEqual(live); expect(core.getProject(projectId)).toEqual(live);
    expect(saved.target).toEqual(initial.target); expect(saved.manifest.prompt).toBe(input.prompt); expect(core.listJobs()).toEqual([]);
    const applied = plans.apply(conversationId, saved.revision, true);
    expect(projectGenerationSettings(applied.project)).toEqual(settings);
    const backup = db.db.prepare("SELECT data_json FROM ai_generation_plan_backups WHERE id = ?").get(applied.backupId) as { data_json: string };
    expect(JSON.parse(backup.data_json).project).toEqual(live); expect(core.listJobs()).toEqual([]);
  });
  it.each([undefined, "opaque", "transparent"] as const)("does not inherit a later image background over the displayed %s choice", imageBackground => {
    core.updateProject(projectId, { modelName: "GPT Image 2.5 Sunburst", mode: "image-generation", resolution: "2K", imageBackground, networkEnabled: false });
    const before = core.getProject(projectId), settings = projectGenerationSettings(before);
    const live = core.updateProject(projectId, { imageBackground: imageBackground === "transparent" ? "opaque" : "transparent" });
    const saved = plans.save(conversationId, proposal({ materials: [], settings }), 0);
    expect(saved.manifest.settings?.imageBackground).toBe(imageBackground ?? "default"); expect(core.getProject(projectId)).toEqual(live);
    expect(core.listJobs()).toEqual([]);
  });
  it("persists a transparent image proposal through the shared workbench and immutable job without model or platform execution", () => {
    const input = proposal({ prompt: " 原样保存透明贴纸提示词。\n", materials: [], settings: { modelName: "GPT Image 2.5 Sunburst", mode: "image-generation", resolution: "2K", imageBackground: "transparent", networkEnabled: false, smartBalance: false } });
    const before = core.getProject(projectId), plan = plans.save(conversationId, input, 0);
    expect(plan.manifest.settings?.imageBackground).toBe("transparent"); expect(core.getProject(projectId)).toEqual(before);
    const saved = store.generationPlan(conversationId)!;
    const applied = plans.apply(conversationId, saved.revision, true);
    expect(applied.project.imageBackground).toBe("transparent"); expect(core.getProject(projectId).imageBackground).toBe("transparent");
    const job = core.submitGeneration(projectId); expect(job.parameters.imageBackground).toBe("transparent");
    core.updateProject(projectId, { imageBackground: "opaque" }); expect(core.getJob(job.id).parameters.imageBackground).toBe("transparent");
    expect(() => plans.save(conversationId, { ...input, settings: { ...input.settings, imageBackground: "white" } }, applied.plan.revision)).toThrow();
  });
  it("rejects project/session/permission injection and stale writes without overwriting the user's plan", () => {
    const plan = plans.save(conversationId, proposal(), 0);
    expect(() => plans.save(conversationId, { ...proposal(), projectId: "other" }, 1)).toThrow();
    expect(() => plans.save(conversationId, proposal({ settings: { platformUrl: "https://example.org" } as any }), 1)).toThrow();
    expect(() => plans.save(conversationId, proposal({ settings: { name: "rename" } }), 1)).toThrow();
    expect(() => plans.save(conversationId, { ...proposal(), platformUpload: true }, 1)).toThrow();
    expect(() => plans.save(conversationId, proposal({ prompt: "stale overwrite" }), 0)).toThrow("未覆盖新版本");
    expect(store.generationPlan(conversationId)).toEqual(plan);
  });
  it("applies with local-only permission, backs up old workbench/media and never uploads or creates a job", () => {
    const [old] = core.addReferences(projectId, [file("old.png")]); const before = core.getProject(projectId);
    const plan = plans.save(conversationId, proposal(), 0); const submit = vi.spyOn(core, "submitGeneration");
    const result = plans.apply(conversationId, plan.revision, true);
    expect(result.submitted).toBe(false); expect(result.count).toBe(3); expect(result.plan.appliedAt).toBeTruthy(); expect(result.plan.revision).toBe(2);
    const project = core.getProject(projectId); const references = core.listReferences(projectId);
    expect(project.prompt).toBe(plan.manifest.prompt); expect(project.platformUrl).toBe(before.platformUrl);
    expect(project.materialOrder.map(key => references.find(item => item.id === parseMaterialKey(key)?.id)?.name)).toEqual(["second.png", "first.png"]);
    expect(fs.existsSync(old.filePath)).toBe(true); expect(submit).not.toHaveBeenCalled(); expect(core.listJobs()).toHaveLength(0);
    const row = db.db.prepare("SELECT data_json FROM ai_generation_plan_backups WHERE id = ?").get(result.backupId) as { data_json: string };
    expect(JSON.parse(row.data_json)).toEqual({ project: before, references: [old], reason: "before-plan", mediaCopies: [{ referenceId: old.id, fileName: `${old.id}.png` }] });
    expect(() => plans.apply(conversationId, result.plan.revision, true)).toThrow("已填入");
  });
  it.each(["session", "draft", "file"] as const)("does not apply an outdated %s snapshot", change => {
    const input = proposal(); const plan = plans.save(conversationId, input, 0);
    if (change === "session") core.updateProject(projectId, { platformUrl: "https://blueaivideo.com/agentlab?projectId=remote-project&sessionId=new-session" });
    if (change === "draft") core.updateProject(projectId, { prompt: "用户的新草稿" });
    if (change === "file") fs.writeFileSync((input.materials[0] as { path: string }).path, "changed bytes");
    const prepare = vi.spyOn(core, "prepareDirectorRun");
    expect(() => plans.apply(conversationId, plan.revision, true)).toThrow(/变化/); expect(prepare).not.toHaveBeenCalled();
    expect(core.listJobs()).toHaveLength(0); expect(store.generationPlan(conversationId)?.appliedAt).toBeNull();
  });
  it("requires a real selected official session; a local AI thread never becomes the platform session", () => {
    const unbound = store.create().conversation.id; expect(() => plans.context(unbound)).toThrow("尚未关联");
    core.updateProject(projectId, { platformUrl: "https://blueaivideo.com/agentlab?projectId=remote-project" });
    const plan = plans.save(conversationId, proposal({ materials: [] }), 0);
    expect(plan.target.sessionId).toBe(""); expect(() => plans.apply(conversationId, 1, true)).toThrow("不会自动新建");
    expect(() => plans.apply(conversationId, 1, false as true)).toThrow("确认填入");
  });
  it("preserves old file copies and rolls back all database changes if handoff fails after preparation", () => {
    const [old] = core.addReferences(projectId, [file("old.png")]); const before = core.getProject(projectId);
    plans.save(conversationId, proposal(), 0);
    vi.spyOn(store, "saveGenerationPlan").mockImplementation(() => { throw new Error("fixture DB failure after prepare"); });
    expect(() => plans.apply(conversationId, 1, true)).toThrow("fixture DB failure");
    expect(core.getProject(projectId)).toEqual(before); expect(core.listReferences(projectId)).toEqual([old]); expect(fs.existsSync(old.filePath)).toBe(true);
    expect(db.db.prepare("SELECT * FROM ai_generation_plan_backups").all()).toHaveLength(0); expect(core.listJobs()).toHaveLength(0);
    expect(fs.readdirSync(path.join(core.paths.dataDir, "ai-workbench-backups"))).toEqual([]);
  });
  it("keeps the official automatic image audit while retaining person-video authorization and model validation", () => {
    const input = proposal({ materials: [{ kind: "file", path: file("person.png"), role: "character", containsPerson: true }, { kind: "file", path: file("person.mp4"), containsPerson: true }] });
    const plan = plans.save(conversationId, input, 0); expect(plan.authorizationCount).toBe(1);
    const previous = structuredClone(plan);
    const switched = plans.save(conversationId, proposal({ settings: { modelName: "Seedance 2.0 全能参考", duration: 30 } }), plan.revision);
    expect(switched.manifest.settings).toMatchObject({ modelName: "Seedance 2.0 全能参考", duration: 15, autoPortraitAudit: true });
    expect(plan).toEqual(previous); expect(switched.authorizationCount).toBe(0);
    expect(() => plans.save(conversationId, proposal({ settings: { modelName: "Seedance 2.0 全能参考", duration: 30 } }), switched.revision)).toThrow("时长范围");
    expect(store.generationPlan(conversationId)).toEqual(switched);
    const conservative = plans.save(conversationId, proposal({ materials: [{ kind: "file", path: file("unknown.mp4") }] }), switched.revision);
    expect(conservative.authorizationCount).toBe(1); expect(conservative.manifest.settings?.autoPortraitAudit).toBe(true);
    expect(conservative.manifest.materials[0]).toMatchObject({ authorizeAsPortrait: true });
    expect((conservative.manifest.materials[0] as any).containsPerson).toBeUndefined();
    expect(core.mediaAnalysisCache([file("unknown.mp4")])[0].containsPerson).toBeNull();
  });
  it.each(["unread", "parameters", "materials", "turn"] as const)("requires a current model-read generation context after %s changes", async kind => {
    const input = proposal(); const initial = plans.save(conversationId, input, 0); const events: unknown[] = [];
    let turnToken = "first-turn";
    const server = new AiToolServer(workspace, new AiSkillManager(path.join(root, "private-ai")), () => ({ conversationId, turnToken }), plans, plan => events.push(plan));
    const call = async (name: string, args: unknown = {}) => {
      const response = await server.handle(new Request("http://127.0.0.1/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }));
      return (await response.json() as any).result;
    };
    try {
      if (kind !== "unread") expect((await call("get_generation_context")).isError).not.toBe(true);
      if (kind === "parameters") core.updateProject(projectId, { duration: 7 });
      if (kind === "materials") core.addReferences(projectId, [file("live-only.png")]);
      if (kind === "turn") turnToken = "second-turn";
      const before = core.getProject(projectId), refs = core.listReferences(projectId);
      const rejected = await call("save_generation_plan", { ...input, expectedRevision: initial.revision });
      expect(rejected.isError).toBe(true); expect(rejected.content[0].text).toContain("get_generation_context");
      expect(store.generationPlan(conversationId)).toEqual(initial); expect(events).toEqual([]);
      expect(core.getProject(projectId)).toEqual(before); expect(core.listReferences(projectId)).toEqual(refs); expect(core.listJobs()).toEqual([]);
      const fresh = await call("get_generation_context"); expect(fresh.isError).not.toBe(true);
      const saved = await call("save_generation_plan", { ...input, expectedRevision: initial.revision });
      expect(saved.isError).not.toBe(true); expect(store.generationPlan(conversationId)?.revision).toBe(2); expect(events).toHaveLength(1);
      const followup = await call("save_generation_plan", { ...input, expectedRevision: 2 });
      expect(followup.isError).not.toBe(true); expect(events).toHaveLength(2); expect(core.listJobs()).toEqual([]);
    } finally { server.close(); }
  });
  it("sends one canonical saved proposal rather than its duplicate workbench and validation snapshots to the model", async () => {
    const workbenchPrompt = "  当前工作台的原始长提示词，不可被方案替换。\r\n".repeat(500);
    const proposalPrompt = "  @图1 角色，@图2 场景；完整保留导演提示词。\r\n".repeat(300);
    core.updateProject(projectId, { prompt: workbenchPrompt, description: "项目说明原文", modelName: "Seedance 2.5 全能参考(海外版)",
      aspectRatio: "9:16", duration: 12, resolution: "480p", videoFormat: "mp4", draftMode: true, audioEnabled: false, networkEnabled: false });
    const initial = plans.save(conversationId, proposal({ prompt: proposalPrompt }), 0);
    const full = plans.context(conversationId, true), before = structuredClone(full);
    const server = new AiToolServer(workspace, new AiSkillManager(path.join(root, "private-ai")), () => ({ conversationId, turnToken: "compact-context" }), plans);
    try {
      const response = await server.handle(new Request("http://127.0.0.1/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_generation_context", arguments: {} } }) }));
      const result = (await response.json() as any).result; expect(result.isError).not.toBe(true);
      const received = JSON.parse(result.content[0].text);
      expect(received.plan).not.toHaveProperty("project");
      expect(received.plan).not.toHaveProperty("sources"); expect(received.plan).not.toHaveProperty("workbenchVersion");
      const { project: _snapshot, sources: _sources, workbenchVersion: _fingerprint, ...proposalForModel } = initial;
      expect(received.plan).toEqual(proposalForModel);
      expect(received.project).toEqual({ id: full.project.id, ...projectDraft(full.project) });
      expect(received.project.prompt).toBe(workbenchPrompt); expect(received.project.description).toBe("项目说明原文");
      expect(received.plan.manifest.prompt).toBe(proposalPrompt); expect(received.plan.manifest.materials).toEqual(initial.manifest.materials);
      expect(received.target).toEqual(initial.target); expect(received.planRevision).toBe(1);
      expect(received.notes.slice(0, full.notes.length)).toEqual(full.notes); expect(received.notes).toHaveLength(full.notes.length + 1);
      expect(received.notes.at(-1)).toBe(received.nextAction);
      expect(received.referenceReview).toMatchObject({ required: false, revision: 1, agentMayConfirm: false });
      expect(received.referenceReadiness).toMatchObject({ scope: "local-plan-reference-review-only", ready: true, blockers: [],
        completeSubmissionPreflight: false, submissionApproved: false, officialAcceptanceVerified: false });
      expect(received.nextStep).toMatchObject({ action: "keep-local-plan-or-open-workbench", actor: "user", tool: null, revision: 1 });
      expect(Buffer.byteLength(result.content[0].text)).toBeLessThan(Buffer.byteLength(JSON.stringify(full)) * 0.75);
      expect(plans.context(conversationId, true)).toEqual(before); expect(store.generationPlan(conversationId)).toEqual(initial);
      expect(core.getProject(projectId)).toEqual(before.project); expect(core.listJobs()).toEqual([]);
    } finally { server.close(); }
  });
  it("exposes the current workbench menu without treating selected values as the only choices or granting submission", () => {
    core.updateProject(projectId, { modelName: "Seedance 2.5 全能参考(海外版)", mode: "reference-to-video", duration: 30, aspectRatio: "9:16" });
    const before = plans.context(conversationId, true), received = generationContextForModel(before);
    expect(received.project).toMatchObject({ mode: "reference-to-video", duration: 30, aspectRatio: "9:16" });
    expect(received.choices).toMatchObject({ source: "local-workbench-presets", officialAcceptanceVerified: false,
      modelName: "Seedance 2.5 全能参考(海外版)", settings: { modes: ["text-to-video", "reference-to-video"],
        duration: { min: 4, max: 30, step: 1 }, materialsByMode: { "text-to-video": "forbidden", "reference-to-video": "required" },
        videoFormats: ["mp4", "mov"], audioSupported: true, networkSearchSupported: true } });
    expect(received.choices.settings?.aspectRatios).toContain("16:9");
    expect(received.choices).not.toHaveProperty("models");
    expect(received.choices.note).toContain("最终提交仍核对官方契约");
    const plan = plans.save(conversationId, proposal({ materials: [], settings: { mode: "text-to-video", duration: 5, aspectRatio: "16:9" } }), 0, true);
    expect(plan.manifest.settings).toMatchObject({ mode: "text-to-video", duration: 5, aspectRatio: "16:9", autoPortraitAudit: true });
    expect(plan.target).toEqual(before.target); expect(core.getProject(projectId)).toEqual(before.project);
    expect(core.listReferences(projectId)).toEqual([]); expect(core.listJobs()).toEqual([]);
  });
  it("keeps a short saved proposal compact while including usable menus and loading model discovery only on demand", () => {
    const plan = plans.save(conversationId, { prompt: "杯子", count: 1, materials: [], settings: { mode: "text-to-video", duration: 5, aspectRatio: "16:9" } }, 0);
    const full = plans.context(conversationId), before = structuredClone(full), received = generationContextForModel(full);
    expect(Buffer.byteLength(JSON.stringify(received))).toBeLessThan(Buffer.byteLength(JSON.stringify(full)));
    expect(received.plan?.manifest).toEqual(plan.manifest); expect(received.target).toEqual(full.target);
    expect(received.project).toEqual({ id: full.project.id, ...projectDraft(full.project) });
    expect(received.notes).toEqual(full.notes); expect(received.choices).not.toHaveProperty("models");
    expect(received.choices.settings?.duration).toEqual({ min: 4, max: 30, step: 1 });
    const catalog = generationContextForModel(full, undefined, true);
    expect(catalog.choices.models).toEqual(XINYING_MODEL_PROFILES.map(profile => ({ modelName: profile.name, outputKind: profile.outputKind ?? "video" })));
    expect(catalog.choices.settings).toEqual(received.choices.settings);
    expect(plans.context(conversationId)).toEqual(before); expect(core.listJobs()).toEqual([]);
  });
  it("lets explicit saved-plan reads omit only the workbench draft while preserving the full proposal and default contract", () => {
    core.updateProject(projectId, { prompt: "工作台另一个故事。".repeat(1000), description: "完整工作台说明" });
    const input = proposal({ settings: { duration: 6, aspectRatio: "4:3", autoPortraitAudit: true, networkEnabled: true } });
    const plan = plans.save(conversationId, input, 0), context = plans.context(conversationId), before = structuredClone(context);
    const standard = generationContextForModel(context), planOnly = generationContextForModel(context, undefined, false, false);
    expect(standard.workbenchDraftIncluded).toBe(true); expect(standard.project).toEqual({ id: context.project.id, ...projectDraft(context.project) });
    expect(planOnly.workbenchDraftIncluded).toBe(false); expect(planOnly.project).toEqual({ id: context.project.id });
    expect(planOnly.plan).toEqual(standard.plan); expect(planOnly.plan?.manifest).toEqual(plan.manifest);
    expect(planOnly.plan?.manifest.prompt).toBe(input.prompt); expect(planOnly.plan?.manifest.materials).toEqual(plan.manifest.materials);
    expect(planOnly.target).toEqual(standard.target); expect(planOnly.planRevision).toBe(standard.planRevision); expect(planOnly.choices).toEqual(standard.choices); expect(planOnly.notes).toEqual(standard.notes);
    expect(Buffer.byteLength(JSON.stringify(standard)) - Buffer.byteLength(JSON.stringify(planOnly))).toBeGreaterThan(Buffer.byteLength(context.project.prompt));
    expect(plans.context(conversationId)).toEqual(before); expect(store.generationPlan(conversationId)).toEqual(plan); expect(core.listJobs()).toEqual([]);
  });
  it("does not omit the only creative basis when a plan-only read has no saved proposal yet", () => {
    const context = plans.context(conversationId), received = generationContextForModel(context, undefined, false, false);
    expect(received.workbenchDraftIncluded).toBe(true); expect(received.project).toEqual({ id: context.project.id, ...projectDraft(context.project) });
    expect(received.plan).toBeNull(); expect(received.planRevision).toBe(0); expect(core.listJobs()).toEqual([]);
  });
  it.each([
    ["Seedance 2.5 全能参考", "国内版"],
    ["Seedance 2.5 全能参考(海外版)", "海外版"],
  ])("explicitly identifies the saved %s edition even when another model menu is queried", (modelName, edition) => {
    const plan = plans.save(conversationId, proposal({ settings: { modelName } }), 0);
    core.updateProject(projectId, { modelName: "GPT Image 2.5 Sunburst", mode: "image-generation", resolution: "2K" });
    const context = plans.context(conversationId), before = structuredClone(context);
    const selected = generationContextForModel(context, undefined, false, false);
    expect(selected.modelSelection).toEqual({ source: "saved-plan", modelName, seedance25Edition: edition });
    const queried = generationContextForModel(context, "GPT Image 2.5 Sunburst", false, false);
    expect(queried.modelSelection).toEqual(selected.modelSelection);
    expect(queried.choices.modelName).toBe("GPT Image 2.5 Sunburst");
    expect(selected.plan?.manifest).toEqual(plan.manifest); expect(queried.plan?.manifest).toEqual(plan.manifest);
    expect(context).toEqual(before); expect(store.generationPlan(conversationId)).toEqual(plan); expect(core.listJobs()).toEqual([]);
  });
  it("labels only exact registered Seedance 2.5 editions and never invents a domestic fallback", () => {
    const initial = plans.context(conversationId), before = structuredClone(initial);
    const received = generationContextForModel(initial);
    expect(received.modelSelection).toEqual({ source: "workbench", modelName: initial.project.modelName, seedance25Edition: "国内版" });
    for (const modelName of ["Seedance 2.0", "Seedance 2.5 全能参考(未知版本)", "GPT Image 2.5 Sunburst"]) {
      const context = { ...initial, project: { ...initial.project, modelName } };
      const queried = generationContextForModel(context);
      expect(queried.modelSelection).toEqual({ source: "workbench", modelName, seedance25Edition: null });
    }
    expect(initial).toEqual(before); expect(core.listJobs()).toEqual([]);
  });
  it("preserves real MCP save guards and permissions after an explicit plan-only read", async () => {
    const initial = plans.save(conversationId, proposal(), 0), original = plans.context(conversationId);
    const server = new AiToolServer(workspace, new AiSkillManager(path.join(root, "private-ai")), () => ({ conversationId, turnToken: "plan-only" }), plans);
    const query = async (name: string, args: unknown) => {
      const response = await server.handle(new Request("http://127.0.0.1/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }));
      return (await response.json() as any).result;
    };
    try {
      const result = await query("get_generation_context", { includeWorkbenchDraft: false }), received = JSON.parse(result.content[0].text);
      expect(result.isError).not.toBe(true); expect(received.workbenchDraftIncluded).toBe(false); expect(received.project).toEqual({ id: projectId });
      expect(received.plan.manifest).toEqual(initial.manifest); expect(received.target).toEqual(initial.target);
      core.updateProject(projectId, { prompt: "并发工作台修改不可覆盖" });
      const input = { prompt: initial.manifest.prompt, materials: initial.manifest.materials, count: initial.manifest.count, settings: initial.manifest.settings, expectedRevision: initial.revision };
      const conflict = await query("save_generation_plan", input); expect(conflict.isError).toBe(true); expect(conflict.content[0].text).toContain("工作台草稿或素材已变化");
      expect(store.generationPlan(conversationId)).toEqual(initial); expect(core.getProject(projectId).prompt).toBe("并发工作台修改不可覆盖");
      await query("get_generation_context", { includeWorkbenchDraft: false });
      const saved = await query("save_generation_plan", input); expect(saved.isError).not.toBe(true);
      const current = store.generationPlan(conversationId)!; expect(current.revision).toBe(2); expect(current.manifest).toEqual(initial.manifest); expect(current.target).toEqual(original.target);
      expect(core.listJobs()).toEqual([]); expect(store.getConversation(conversationId).workspace?.platformUpload).toBe(false);
      expect((await query("get_generation_context", { includeWorkbenchDraft: "false" })).isError).toBe(true);
      workspace.revoke(conversationId); expect((await query("get_generation_context", { includeWorkbenchDraft: false })).isError).toBe(true);
    } finally { server.close(); }
  });
  it.each(XINYING_MODEL_PROFILES.map(profile => profile.name))("projects only the existing %s menu, omitting inapplicable video controls for images", name => {
    const context = plans.context(conversationId), before = structuredClone(context);
    const received = generationContextForModel(context, name), profile = modelProfile(name)!;
    expect(received.choices.modelName).toBe(name);
    expect(received.choices.settings?.modes).toEqual(profile.modes);
    expect(received.choices.settings?.aspectRatios).toEqual(profile.aspectRatios);
    expect(received.choices.settings?.resolutions).toEqual(profile.resolutions);
    expect(received.choices.settings?.materialLimits).toEqual(profile.materialLimits);
    if (profile.outputKind === "image") {
      expect(received.choices.settings).not.toHaveProperty("duration"); expect(received.choices.settings).not.toHaveProperty("videoFormats");
      expect(received.choices.settings).not.toHaveProperty("audioSupported");
      expect(received.choices.settings).toHaveProperty("imageBackgrounds", ["default", ...(profile.imageBackgrounds ?? [])]);
      expect(received.choices.settings?.materialsByMode).toEqual({ "image-generation": "optional-images-only" });
    } else {
      expect(received.choices.settings).not.toHaveProperty("imageBackgrounds");
      expect(received.choices.settings?.duration).toEqual({ min: profile.minDuration, max: profile.maxDuration, step: 1 });
    }
    expect(context).toEqual(before); expect(plans.context(conversationId)).toEqual(before);
    expect(core.listJobs()).toEqual([]);
  });
  it("defaults to the saved proposal model rather than offering a stale workbench video menu for an image proposal", () => {
    const original = core.getProject(projectId);
    const plan = plans.save(conversationId, proposal({ materials: [], settings: { modelName: "GPT Image 2.5 Sunburst", mode: "image-generation", resolution: "2K", imageBackground: "transparent", smartBalance: false } }), 0);
    const context = plans.context(conversationId), received = generationContextForModel(context);
    expect(received.choices.modelName).toBe("GPT Image 2.5 Sunburst");
    expect(received.choices.settings?.modes).toEqual(["image-generation"]);
    expect(received.choices.settings).not.toHaveProperty("duration");
    const explicit = generationContextForModel(context, original.modelName);
    expect(explicit.choices.modelName).toBe(original.modelName); expect(explicit.choices.settings?.duration).toBeDefined();
    expect(store.generationPlan(conversationId)).toEqual(plan); expect(core.getProject(projectId)).toEqual(original);
  });
  it("queries another model over MCP without retargeting, falls closed on unknown menus and rejects injected changes", async () => {
    const before = plans.context(conversationId), server = new AiToolServer(workspace, new AiSkillManager(path.join(root, "private-ai")), () => ({ conversationId, turnToken: "choices" }), plans);
    const query = async (args: unknown) => {
      const response = await server.handle(new Request("http://127.0.0.1/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_generation_context", arguments: args } }) }));
      return (await response.json() as any).result;
    };
    try {
      const result = await query({ modelName: "GPT Image 2.5 Sunburst" }); expect(result.isError).not.toBe(true);
      const received = JSON.parse(result.content[0].text);
      expect(received.project).toEqual({ id: before.project.id, ...projectDraft(before.project) });
      expect(received.target).toEqual(before.target); expect(received.planRevision).toBe(0);
      expect(received.choices).toMatchObject({ officialAcceptanceVerified: false, modelName: "GPT Image 2.5 Sunburst",
        settings: { imageBackgrounds: ["default", "opaque", "transparent"], modes: ["image-generation"] } });
      const unknown = await query({ modelName: "Unrecognized model" }); expect(unknown.isError).not.toBe(true);
      expect(JSON.parse(unknown.content[0].text).choices).toMatchObject({ modelName: "Unrecognized model", settings: null, officialAcceptanceVerified: false });
      expect(received.choices).not.toHaveProperty("models");
      const catalog = await query({ includeModels: true }); expect(catalog.isError).not.toBe(true);
      expect(JSON.parse(catalog.content[0].text).choices.models).toEqual(XINYING_MODEL_PROFILES.map(profile => ({ modelName: profile.name, outputKind: profile.outputKind ?? "video" })));
      expect(JSON.parse((await query({ includeModels: false })).content[0].text).choices).not.toHaveProperty("models");
      expect((await query({ includeModels: "true" })).isError).toBe(true);
      expect((await query({ modelName: "" })).isError).toBe(true);
      expect((await query({ modelName: "Seedance 2.5 全能参考", mode: "text-to-video", confirm: true })).isError).toBe(true);
      expect(plans.context(conversationId)).toEqual(before); expect(store.generationPlan(conversationId)).toBeNull();
      expect(core.listJobs()).toEqual([]);
    } finally { server.close(); }
  });
  it("serves proposal tools over actual MCP but never exposes apply, submit or permission-grant tools", async () => {
    const events: unknown[] = [];
    const server = new AiToolServer(workspace, new AiSkillManager(path.join(root, "private-ai")), () => ({ conversationId, turnToken: "fixture-turn" }), plans, plan => events.push(plan));
    const request = async (method: string, params: unknown) => {
      const response = await server.handle(new Request("http://127.0.0.1/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }));
      return (await response.json() as any).result;
    };
    try {
      const catalog = await request("tools/list", {}); expect(catalog.tools.map((tool: any) => tool.name).sort()).toEqual([...AI_FILE_TOOLS, ...AI_PLAN_TOOLS].sort());
      const saveDescription = catalog.tools.find((tool: any) => tool.name === "save_generation_plan").description;
      expect(saveDescription).toContain("提前在后台上传并申请独立审核");
      expect(saveDescription).toContain("保存本身不提交图片或视频生成任务");
      expect(saveDescription).not.toContain("仅准备草稿，不上传");
      const context = await request("tools/call", { name: "get_generation_context", arguments: {} }); expect(JSON.parse(context.content[0].text).planRevision).toBe(0);
      const input = proposal(); const saved = await request("tools/call", { name: "save_generation_plan", arguments: { ...input, expectedRevision: 0 } });
      expect(saved.isError).not.toBe(true); expect(JSON.parse(saved.content[0].text)).toMatchObject({ revision: 1, submitted: false }); expect(events).toHaveLength(1);
      expect(JSON.parse(saved.content[0].text).nextAction).toContain("尚未提交生成");
      expect(JSON.parse(saved.content[0].text).nextAction).toContain("视频参考会在后台提前申请审核");
      expect(JSON.parse(saved.content[0].text).nextAction).not.toContain("未提交心影");
      expect(core.getProject(projectId).prompt).toBe("现有草稿"); expect(core.listJobs()).toHaveLength(0);
      const stale = await request("tools/call", { name: "save_generation_plan", arguments: { ...input, expectedRevision: 0 } }); expect(stale.isError).toBe(true); expect(events).toHaveLength(1);
    } finally { server.close(); }
  });
});
