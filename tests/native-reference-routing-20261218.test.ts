import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { resolveDirectorMaterialRouting } from "../src/core/typesafe-material-router";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import { AiGenerationPlanService } from "../src/main/ai/generation-plan";
import { modelProfile, replaceDynamicModelProfiles, type XinyingModelProfile } from "../src/shared/model-profiles";
import { modelSeedancePortraitScope, modelUsesNativeReferenceModeration, officialSeedancePortraitScope } from "../src/shared/generation-reference-policy";
import type { DirectorManifest, PlatformPortrait } from "../src/shared/contracts";

// Local synthetic bytes exercise routing, identity and write authority, NOT
// decoding, successful official moderation or a paid generation.
describe("per-model native reference routing, 2026-12-18", () => {
  let root: string, db: XinyingDatabase, core: XinyingService, projectId: string, video: string, image: string;
  const nativeName = "HappyWan 全能参考";
  const nativeProfile = (): XinyingModelProfile => ({ ...modelProfile("Seedance 2.5 全能参考")!, name: nativeName,
    outputKind: "video",
    shortName: "HappyWan", officialModelVariant: "happywan-prime:reference2video", autoPortraitAuditSupported: false,
    controlDefaults: { autoPortraitAudit: false }, modes: ["reference-to-video"], networkSearchSupported: false,
    videoFormats: ["mp4"] });
  beforeEach(() => {
    replaceDynamicModelProfiles("a".repeat(64), [nativeProfile()], { projectId: "remote", sessionId: "session" });
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-native-routing-"));
    const paths = createAppPaths(path.join(root, "data")); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    projectId = core.createProject({ name: "模型原生素材审核", prompt: "@视频1 动作 @图1 场景", platformWorkspaceId: "team", platformProjectId: "catalog",
      platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=session" }).id;
    video = path.join(root, "reference.mp4"); image = path.join(root, "reference.png");
    fs.writeFileSync(video, "synthetic video"); fs.writeFileSync(image, "synthetic image"); core.videoAuthorizations.enable();
  });
  afterEach(() => {
    vi.restoreAllMocks(); replaceDynamicModelProfiles(null, []); db.close();
    if (path.dirname(root) !== os.tmpdir() || !path.basename(root).startsWith("xinying-native-routing-")) throw Error("invalid cleanup target");
    fs.rmSync(root, { recursive: true, force: true });
  });
  const manifest = (materials: DirectorManifest["materials"]): DirectorManifest => ({ version: 1, projectId, prompt: "@视频1 动作 @图1 场景", count: 1,
    replaceMaterials: true, settings: { modelName: nativeName, mode: "reference-to-video", resolution: "1080p", videoFormat: "mp4", networkEnabled: false, autoPortraitAudit: false }, materials });
  function ai() {
    const store = new AiStore(db, { available: () => false, encrypt: s => s, decrypt: s => s });
    const id = store.create(projectId).conversation.id, workspace = new AiWorkspaceService(store, db);
    workspace.grant(id, { root, mode: "read-only", cloudAnalysis: true, platformUpload: true });
    return { store, id, plans: new AiGenerationPlanService(store, workspace, core) };
  }
  it("matches only reviewed complete variants and exact legacy Seedance editions", () => {
    expect(modelUsesNativeReferenceModeration(nativeName)).toBe(true);
    expect(officialSeedancePortraitScope("happywan-prime:reference2video")).toBeUndefined();
    expect(officialSeedancePortraitScope("doubao-seedance-2-5-flash-261115:img2video")).toBe("seedance");
    expect(officialSeedancePortraitScope("dreamina-seedance-2-0-260128:img2video")).toBe("seedance_overseas");
    expect(officialSeedancePortraitScope("doubao-seedance-2-5-260628:unknown")).toBeUndefined();
    expect(modelSeedancePortraitScope("Seedance 2.5 全能参考(海外版)")).toBe("seedance_overseas");
    expect(modelSeedancePortraitScope("Seedance 2.5 未知新型号")).toBeUndefined();
    replaceDynamicModelProfiles(null, []); expect(modelUsesNativeReferenceModeration(nativeName)).toBe(false);
  });
  it("keeps native person images/videos ordinary without asserting no-person or creating portrait jobs", async () => {
    const input = manifest([{ kind: "file", path: video, containsPerson: true, role: "character" }, { kind: "file", path: image, containsPerson: true }]);
    const advisor = { assess: vi.fn(async () => []) };
    const routed = await resolveDirectorMaterialRouting(core, input, advisor);
    expect(routed.manifest.materials).toEqual(input.materials); expect(advisor.assess).not.toHaveBeenCalled();
    expect(core.validateDirectorRun(routed.manifest).authorizationCount).toBe(0);
    const prepared = core.prepareDirectorRun(routed.manifest);
    expect(prepared.authorizationReferenceIds).toEqual([]); expect(prepared.preview.ready).toBe(true);
    expect(prepared.preview.references).toHaveLength(2); expect(prepared.preview.selectedPortraits).toEqual([]);
    expect(core.listJobsByKind("portrait-review")).toEqual([]); expect(core.listPortraits()).toEqual([]);
    expect(core.mediaAnalysisCache([video])[0].containsPerson).toBe(true);
  });
  it("does not demand or manufacture person checks for native ordinary references", async () => {
    const input = manifest([{ kind: "file", path: video }, { kind: "file", path: image }]);
    const routed = await resolveDirectorMaterialRouting(core, input, null);
    expect(routed.summary.unresolved).toBe(0); expect(routed.manifest.materials).toEqual(input.materials);
    expect(core.validateDirectorRun(routed.manifest).authorizationCount).toBe(0);
    core.prepareDirectorRun(routed.manifest);
    expect(core.mediaAnalysisCache([video, image]).every(item => item.containsPerson === null)).toBe(true);
    expect(core.listJobsByKind("portrait-review")).toHaveLength(0);
  });
  it("does not pre-register native workbench video or turn another provider into a Seedance asset", () => {
    core.updateProject(projectId, { modelName: nativeName, autoPortraitAudit: false });
    const [reference] = core.addReferences(projectId, [video]);
    expect(reference.videoAuthorization?.status).toBe("not-required"); expect(core.listJobsByKind("portrait-review")).toHaveLength(0);
    expect(core.previewSubmission(projectId).references[0].id).toBe(reference.id);
    expect(() => core.authorizeReference(reference.id, projectId, true)).toThrow("无需注册 Seedance");
    expect(core.mediaAnalysisCache([video])[0].containsPerson).toBeNull();
  });
  it("retains Seedance's video authorization and permanently revokes an old workbench owner after switching away", () => {
    core.addReferences(projectId, [video]); const job = core.listJobsByKind("portrait-review")[0];
    expect(core.videoAuthorizations.assertAllowed(job)).toBe(true);
    core.updateProject(projectId, { modelName: nativeName, autoPortraitAudit: false });
    expect(() => core.videoAuthorizations.assertAllowed(job)).toThrow("移除");
    core.updateProject(projectId, { modelName: "Seedance 2.5 全能参考" });
    expect(() => core.videoAuthorizations.assertAllowed(job)).toThrow("移除"); expect(core.listJobsByKind("portrait-review")).toHaveLength(1);
  });
  it("retains unknown write checkpoints when a native model is selected, without reapplication", () => {
    core.addReferences(projectId, [video]); const original = core.listJobsByKind("portrait-review")[0];
    core.recordJobExecutionState(original.id, { officialPortraitAttempt: { sent: true } }, { status: "cancelled" });
    const frozen = core.getJob(original.id);
    core.updateProject(projectId, { modelName: nativeName, autoPortraitAudit: false }); core.addReferences(projectId, [video]);
    expect(core.listJobsByKind("portrait-review")).toHaveLength(1); expect(core.getJob(original.id)).toEqual(frozen);
  });
  it("uses the AI-selected model rather than the unrelated workbench model for video preparation", async () => {
    const { id, store, plans } = ai(); store.update(id, { generationModels: { imageModel: "Nanobanana 2.1 稳定版", videoModel: nativeName }, generationModelsRevision: 1 });
    const states = await plans.videoReferences(id, [video], true);
    expect(states[video].status).toBe("not-required"); expect(core.listJobsByKind("portrait-review")).toHaveLength(0);
    const plan = await plans.saveAsync(id, { prompt: "@视频1 动作", settings: { modelName: nativeName, mode: "reference-to-video", autoPortraitAudit: false }, materials: [{ kind: "file", path: video }] }, 0);
    expect(plan.authorizationCount).toBe(0); expect(plan.manifest.materials[0]).toMatchObject({ kind: "file", authorizeAsPortrait: false });
    expect(core.getProject(projectId).modelName).toBe("Seedance 2.5 全能参考"); expect(core.listJobsByKind("portrait-review")).toHaveLength(0);
  });
  it("revokes AI owner authority on a model selection revision even if the user selects back", async () => {
    const { id, store, plans } = ai(); await plans.videoReferences(id, [video], true);
    const job = core.listJobsByKind("portrait-review")[0]; expect(core.videoAuthorizations.assertAllowed(job)).toBe(true);
    store.update(id, { generationModels: { imageModel: "Nanobanana 2.1 稳定版", videoModel: nativeName }, generationModelsRevision: 1 });
    store.update(id, { generationModels: { imageModel: "Nanobanana 2.1 稳定版", videoModel: "Seedance 2.5 全能参考" }, generationModelsRevision: 2 });
    expect(() => core.videoAuthorizations.assertAllowed(job)).toThrow("项目已变化");
    expect(core.listJobsByKind("portrait-review")).toHaveLength(1);
  });
  it("does not auto-register an unverified model in a guessed Seedance scope", () => {
    replaceDynamicModelProfiles("a".repeat(64), [{ ...nativeProfile(), name: "Unknown Video", officialModelVariant: "unknown:reference2video" }], { projectId: "remote", sessionId: "session" });
    core.updateProject(projectId, { modelName: "Unknown Video", autoPortraitAudit: false });
    const [reference] = core.addReferences(projectId, [video]);
    expect(reference.videoAuthorization?.status).toBe("needs-human"); expect(core.listJobsByKind("portrait-review")).toHaveLength(0);
    expect(() => core.authorizeReference(reference.id, projectId, true)).toThrow("范围尚未确认");
  });
  it("does not label a domestic video approval as authorized for an overseas model or re-register it", () => {
    const [reference] = core.addReferences(projectId, [video]); const job = core.listJobsByKind("portrait-review")[0];
    const portrait: PlatformPortrait = { id: "reviewed-video", officialPortraitId: "portrait-domestic", displayName: "已授权视频",
      platformAssetId: "asset-domestic", previewUrl: "https://blueaivideo.com/video-cover.jpg", workspaceId: "team", mediaKind: "video",
      ownerType: "team", sortOrder: 0, deleteSortOrder: 0, canDelete: true, available: true, lastSeenAt: new Date().toISOString() };
    core.approvePortraitFromPlatform(job.portraitId!, portrait, "官方审核通过", job.references[0].sha256);
    core.updateJob(job.id, { status: "completed" });
    expect(core.videoAuthorizations.state(projectId, video).status).toBe("authorized");
    core.updateProject(projectId, { modelName: "Seedance 2.5 全能参考(海外版)" });
    expect(core.videoAuthorizations.state(projectId, video)).toMatchObject({ status: "needs-human", message: expect.stringContaining("国内／海外库") });
    core.addReferences(projectId, [video]); expect(core.listJobsByKind("portrait-review")).toHaveLength(1);
    expect(() => core.authorizeReference(reference.id, projectId, true)).toThrow("当前模型对应的国内／海外库");
    expect(core.previewSubmission(projectId).ready).toBe(false);
    core.updatePortraitMetadata(job.portraitId!, { applicationScope: "overseas" });
    expect(core.videoAuthorizations.state(projectId, video).status).toBe("needs-human");
  });
  it("uses the formal exact portrait receipt scope for a both-library registration, not its display name", () => {
    core.addReferences(projectId, [video]); const job = core.listJobsByKind("portrait-review")[0];
    core.updateJob(job.id, { status: "completed" });
    core.updatePortraitMetadata(job.portraitId!, { applicationScope: "both" });
    const portrait: PlatformPortrait = { id: "reviewed-both", officialPortraitId: "portrait-overseas", displayName: "国内人物也可叫任何名字",
      platformAssetId: "asset-overseas", previewUrl: "https://blueaivideo.com/video-cover.jpg", workspaceId: "team", mediaKind: "video",
      ownerType: "team", sortOrder: 0, deleteSortOrder: 0, canDelete: true, available: true, lastSeenAt: new Date().toISOString() };
    core.approvePortraitFromPlatform(job.portraitId!, portrait, "官方审核通过", job.references[0].sha256);
    expect(core.videoAuthorizations.state(projectId, video).status).toBe("needs-human");
    core.recordJobExecutionState(job.id, { officialPortraitReceipt: { sha256: job.references[0].sha256,
      items: [{ portraitId: "portrait-domestic", taskId: 1, scope: "seedance" }, { portraitId: "portrait-overseas", taskId: 2, scope: "seedance_overseas" }] } });
    expect(core.videoAuthorizations.state(projectId, video).status).toBe("needs-human");
    core.updateProject(projectId, { modelName: "Seedance 2.5 全能参考(海外版)" });
    expect(core.videoAuthorizations.state(projectId, video).status).toBe("authorized");
    expect(core.listJobsByKind("portrait-review")).toHaveLength(1);
  });
});
