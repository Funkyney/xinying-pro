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
import type { PlatformPortrait } from "../src/shared/contracts";
import { JobWorker } from "../src/main/job-worker";
import { runDirectorManifest } from "../src/cli/director-run";
import { OfficialHistoryBindings } from "../src/core/official-history-bindings";
import { projectGenerationTarget } from "../src/main/ai/generation-target";

// Synthetic bytes test queue identity and authority only, never video decoding
// or official moderation. Real MCP video registration was verified separately.
describe("product-wide early video reference authorization", () => {
  let root: string, db: XinyingDatabase, core: XinyingService, projectId: string, video: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-video-preauth-"));
    const paths = createAppPaths(path.join(root, "data")); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    projectId = core.createProject({ name: "视频提前授权", prompt: "@视频1 运镜", platformWorkspaceId: "team", platformProjectId: "catalog",
      platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=session" }).id;
    video = path.join(root, "video.mp4"); fs.writeFileSync(video, "synthetic video A");
  });
  afterEach(() => {
    vi.restoreAllMocks();
    db.close();
    if (path.dirname(root) !== os.tmpdir() || !path.basename(root).startsWith("xinying-video-preauth-")) throw Error("Invalid cleanup target");
    fs.rmSync(root, { recursive: true, force: true });
  });
  const enable = () => core.videoAuthorizations.enable();
  const reviews = () => core.listJobsByKind("portrait-review");
  function approve() {
    const job = reviews()[0];
    const portrait: PlatformPortrait = { id: "official-video", officialPortraitId: "portrait-video", displayName: "视频", platformAssetId: "asset-video",
      previewUrl: "https://blueaivideo.com/asset-video.jpg", workspaceId: "team", mediaKind: "video", ownerType: "team", sortOrder: 0,
      deleteSortOrder: 0, canDelete: true, available: true, lastSeenAt: new Date().toISOString() };
    core.approvePortraitFromPlatform(job.portraitId!, portrait, "正式审核通过", job.references[0].sha256);
    core.updateJob(job.id, { status: "completed", completedAt: new Date().toISOString() });
    return portrait;
  }
  function ai(upload = true) {
    const store = new AiStore(db, { available: () => false, encrypt: s => s, decrypt: s => s });
    const id = store.create(projectId).conversation.id, workspace = new AiWorkspaceService(store, db);
    workspace.grant(id, { root, mode: "read-only", cloudAnalysis: true, platformUpload: upload });
    return { store, workspace, id, plans: new AiGenerationPlanService(store, workspace, core) };
  }
  it("never uploads from startup, listing old references, cache reads, or analysis", () => {
    core.addReferences(projectId, [video]); enable();
    for (let i = 0; i < 3; i++) { core.listReferences(projectId); core.previewSubmission(projectId); core.mediaAnalysisCache([video]); }
    expect(reviews()).toHaveLength(0);
  });
  it("queues immediately on workbench add, with exact immutable bytes, without generating", () => {
    enable(); const refs = core.addReferences(projectId, [video]);
    expect(refs[0].videoAuthorization?.status).toBe("authorizing");
    const job = reviews()[0]; expect(job.references[0].sha256).toBe(refs[0].sha256);
    expect(core.videoAuthorizations.assertAllowed(job)).toBe(true);
    expect(core.listJobsByKind("generation")).toHaveLength(0);
    expect(core.previewSubmission(projectId).warnings.join(" ")).toContain("正在授权");
    expect(core.mediaAnalysisCache([video])[0].containsPerson).toBeNull();
  });
  it("deduplicates repeated adds, shared-library references, and manual authorization by SHA", () => {
    enable(); const [ref] = core.addReferences(projectId, [video]);
    core.addReferences(projectId, [video]); core.addSharedMediaToProject(projectId, core.listSharedMedia()[0].id);
    expect(core.authorizeReference(ref.id, projectId, true).id).toBe(reviews()[0].id);
    expect(reviews()).toHaveLength(1);
  });
  it("waits for commit and does not authorize a rolled-back import", () => {
    enable(); expect(() => db.transaction(() => { core.addReferences(projectId, [video]); throw Error("rollback"); })).toThrow("rollback");
    expect(reviews()).toHaveLength(0); expect(core.listReferences(projectId)).toHaveLength(0);
  });
  it.each(["remove", "replace", "project", "bytes"] as const)("stops a queued write after %s changes", kind => {
    enable(); const [ref] = core.addReferences(projectId, [video]), job = reviews()[0];
    if (kind === "remove") core.removeReference(ref.id);
    if (kind === "replace") { const other = path.join(root, "other.mp4"); fs.writeFileSync(other, "synthetic B"); core.replaceReference(ref.id, other); }
    if (kind === "project") core.updateProject(projectId, { platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=other" });
    if (kind === "bytes") fs.writeFileSync(job.references[0].filePath, "changed snapshot");
    expect(() => core.videoAuthorizations.assertAllowed(core.getJob(job.id))).toThrow(/变化|移除|替换/);
  });
  it("reuses verified approval without changing editable reference cards, labels, or order", () => {
    enable(); const [ref] = core.addReferences(projectId, [video]); const portrait = approve();
    const actual = core.listReferences(projectId)[0]; expect(actual.id).toBe(ref.id); expect(actual.videoAuthorization?.status).toBe("authorized");
    const preview = core.previewSubmission(projectId);
    expect(preview.references).toHaveLength(0); expect(preview.selectedPortraits[0].id).toBe(portrait.id);
    expect(preview.project.materialOrder).toEqual([`portrait:${portrait.id}`]); expect(preview.orderedLabels[0]).toContain("@视频1");
    core.addReferences(projectId, [video]); expect(reviews()).toHaveLength(1);
    expect(core.getProject(projectId).materialOrder).toEqual([`reference:${ref.id}`]);
    const queued = core.submitGeneration(projectId); expect(queued.references).toHaveLength(0);
    expect((queued.parameters.platformPortraits as PlatformPortrait[])[0].mediaKind).toBe("video");
  });
  it("never claims approval from a completed queue entry alone", () => {
    enable(); const [ref] = core.addReferences(projectId, [video]); core.updateJob(reviews()[0].id, { status: "completed" });
    expect(core.listReferences(projectId)[0].videoAuthorization?.status).toBe("needs-human");
    expect(core.previewSubmission(projectId).ready).toBe(false); expect(core.listReferences(projectId)[0].id).toBe(ref.id);
  });
  it.each(["failed", "cancelled", "needs-human"] as const)("preserves %s requests and failure reasons without silent reapplication", status => {
    enable(); core.addReferences(projectId, [video]); const job = reviews()[0];
    core.updateJob(job.id, { status, errorCode: "OFFICIAL_PORTRAIT_VIDEO_CONSTRAINT", errorMessage: "视频超过30秒，请换用2–30秒视频" });
    core.addReferences(projectId, [video]); const state = core.listReferences(projectId)[0].videoAuthorization!;
    expect(state.message).toContain("超过30秒"); expect(["failed", "needs-human"]).toContain(state.status); expect(reviews()).toHaveLength(1);
  });
  it("protects an uncertain registration even if its local job was cancelled", () => {
    enable(); core.addReferences(projectId, [video]); const job = reviews()[0];
    core.updateJob(job.id, { status: "cancelled", platformTaskId: `official-portrait-pending:${job.id}`, parameters: { ...job.parameters, officialPortraitAttempt: {} } });
    core.addReferences(projectId, [video]); expect(reviews()).toHaveLength(1);
    expect(core.listReferences(projectId)[0].videoAuthorization).toMatchObject({ status: "needs-human", message: expect.stringContaining("不会重复注册") });
  });
  it("does not revive fresh write authority across process restart", () => {
    enable(); core.addReferences(projectId, [video]); const job = reviews()[0];
    const reopened = new XinyingService(db, core.paths); reopened.videoAuthorizations.enable();
    reopened.addReferences(projectId, [video]); expect(reopened.listJobsByKind("portrait-review")).toHaveLength(1);
    expect(() => reopened.videoAuthorizations.assertAllowed(job)).toThrow("重启");
  });
  it("uses exact-SHA no-person assessment without inventing an approval", () => {
    db.db.prepare("INSERT INTO media_analysis_cache(sha256,mime_type,contains_person,checked_at) VALUES(?,?,0,?)").run(core.mediaAnalysisCache([video])[0].sha256, "video/mp4", new Date().toISOString());
    enable(); const refs = core.addReferences(projectId, [video]);
    expect(refs[0].videoAuthorization?.status).toBe("not-required"); expect(reviews()).toHaveLength(0);
  });
  it("starts AI saved-plan preauthorization without filling or submitting the workbench", async () => {
    enable(); const { id, plans } = ai();
    const plan = await plans.saveAsync(id, { prompt: "@视频1 参考动作", materials: [{ kind: "file", path: video }] }, 0);
    expect(plan.manifest.materials[0]).toMatchObject({ authorizeAsPortrait: true });
    expect(reviews()).toHaveLength(1); expect(core.listReferences(projectId)).toHaveLength(0); expect(core.listJobsByKind("generation")).toHaveLength(0);
    expect(core.videoAuthorizations.assertAllowed(reviews()[0])).toBe(true);
  });
  it("shares one review between an unsaved AI draft and workbench, with independent live owners", async () => {
    enable(); const { id, plans } = ai(); await plans.videoReferences(id, [video], true);
    core.addReferences(projectId, [video]); await plans.videoReferences(id, [], true);
    expect(reviews()).toHaveLength(1); expect(core.videoAuthorizations.assertAllowed(reviews()[0])).toBe(true);
  });
  it.each(["grant", "remove", "target", "bytes"] as const)("stops an AI preauthorization when %s changes", async kind => {
    enable(); const { id, plans, workspace } = ai(); await plans.videoReferences(id, [video], true); const job = reviews()[0];
    if (kind === "grant") workspace.grant(id, { root, mode: "read-only", cloudAnalysis: true, platformUpload: false });
    if (kind === "remove") await plans.videoReferences(id, [], true);
    if (kind === "target") core.updateProject(projectId, { platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=new" });
    if (kind === "bytes") fs.writeFileSync(video, "changed original");
    expect(() => core.videoAuthorizations.assertAllowed(job)).toThrow();
  });
  it("does not turn file-read/cloud-analysis permission into platform-upload permission", async () => {
    enable(); const { id, plans } = ai(false);
    expect((await plans.videoReferences(id, [video], true))[video]).toMatchObject({ status: "idle", message: expect.stringContaining("权限") });
    expect(reviews()).toHaveLength(0);
  });
  it("resumes a saved generation reference only after a new explicit upload grant", async () => {
    enable(); const { id, plans, workspace, store } = ai(false);
    const plan = await plans.saveAsync(id, { prompt: "@视频1 参考动作", materials: [{ kind: "file", path: video }] }, 0);
    expect(reviews()).toHaveLength(0);
    expect((await plans.videoReferences(id, [video]))[video].status).toBe("idle");
    workspace.grant(id, { root, mode: "read-only", cloudAnalysis: true, platformUpload: true });
    const states = await plans.resumeVideoReferencesAfterUploadGrant(id, () => undefined);
    expect(states[video].status).toBe("authorizing"); expect(reviews()).toHaveLength(1);
    expect(core.videoAuthorizations.assertAllowed(reviews()[0])).toBe(true);
    expect(store.generationPlan(id)).toEqual(plan);
    expect(core.listReferences(projectId)).toHaveLength(0); expect(core.listJobsByKind("generation")).toHaveLength(0);
    await plans.resumeVideoReferencesAfterUploadGrant(id, () => undefined); expect(reviews()).toHaveLength(1);
    expect(core.videoAuthorizations.assertAllowed(reviews()[0])).toBe(true);
  });
  it("prefers the latest unsaved reference choice and preserves the saved plan", async () => {
    enable(); const { id, plans, workspace, store } = ai(false);
    const plan = await plans.saveAsync(id, { prompt: "@视频1 原方案", materials: [{ kind: "file", path: video }] }, 0);
    const other = path.join(root, "unsaved.mp4"); fs.writeFileSync(other, "synthetic unsaved current reference");
    await plans.videoReferences(id, [other], true);
    workspace.grant(id, { root, mode: "read-only", cloudAnalysis: true, platformUpload: true });
    const result = await plans.resumeVideoReferencesAfterUploadGrant(id, () => undefined);
    expect(Object.keys(result)).toEqual([other]); expect(reviews()).toHaveLength(1);
    expect(reviews()[0].references[0].sha256).toBe(core.mediaAnalysisCache([other])[0].sha256);
    expect(store.generationPlan(id)).toEqual(plan); expect(core.listJobsByKind("generation")).toHaveLength(0);
  });
  it("does not resurrect saved references after the live editor removed every video", async () => {
    enable(); const { id, plans, workspace, store } = ai(false);
    await plans.saveAsync(id, { prompt: "@视频1 原方案", materials: [{ kind: "file", path: video }] }, 0);
    await plans.videoReferences(id, [], true);
    workspace.grant(id, { root, mode: "read-only", cloudAnalysis: true, platformUpload: true });
    expect(await plans.resumeVideoReferencesAfterUploadGrant(id, () => undefined)).toEqual({});
    expect(store.generationPlan(id)?.sources).toHaveLength(1); expect(reviews()).toHaveLength(0);
  });
  it("never includes ordinary analysis attachments in an upload-grant continuation", async () => {
    enable(); const { id, plans, workspace, store } = ai(false);
    store.update(id, { draftAttachments: [{ id: "analysis-only", name: "analysis.mp4", path: video, kind: "video", size: fs.statSync(video).size,
      sourceVersion: workspace.generationSource(id, video).stamp }] });
    workspace.grant(id, { root, mode: "read-only", cloudAnalysis: true, platformUpload: true });
    expect(await plans.resumeVideoReferencesAfterUploadGrant(id, () => undefined)).toEqual({});
    expect(reviews()).toHaveLength(0); expect(core.listJobsByKind("generation")).toHaveLength(0);
    expect(store.getConversation(id).draftAttachments).toHaveLength(1);
  });
  it("may use an exact saved plan after restart only on the explicit host grant action", async () => {
    enable(); const { id, plans, workspace, store } = ai(false);
    await plans.saveAsync(id, { prompt: "@视频1 已保存参考", materials: [{ kind: "file", path: video }] }, 0);
    const reopened = new AiGenerationPlanService(store, workspace, core);
    await reopened.videoReferences(id, [video]); expect(reviews()).toHaveLength(0);
    workspace.grant(id, { root, mode: "read-only", cloudAnalysis: true, platformUpload: true });
    await reopened.resumeVideoReferencesAfterUploadGrant(id, () => undefined);
    expect(reviews()).toHaveLength(1); expect(core.videoAuthorizations.assertAllowed(reviews()[0])).toBe(true);
  });
  it.each(["live", "saved"] as const)("does not transfer %s reference authority to a different target", async kind => {
    enable(); const { id, plans, workspace, store } = ai(false);
    await plans.saveAsync(id, { prompt: "@视频1 旧目标", materials: [{ kind: "file", path: video }] }, 0);
    const changed = core.updateProject(projectId, { platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=different" });
    store.update(id, { generationTarget: projectGenerationTarget(changed), targetRevision: 1 });
    workspace.grant(id, { root, mode: "read-only", cloudAnalysis: true, platformUpload: true });
    if (kind === "live") await expect(plans.resumeVideoReferencesAfterUploadGrant(id, () => undefined)).rejects.toThrow("目标已变化");
    else expect(await new AiGenerationPlanService(store, workspace, core).resumeVideoReferencesAfterUploadGrant(id, () => undefined)).toEqual({});
    expect(reviews()).toHaveLength(0);
  });
  it.each(["grant", "target", "bytes", "owner", "selection"] as const)("rechecks %s during upload-grant preparation before queuing a review", async change => {
    enable(); const { id, plans, workspace } = ai(false);
    await plans.videoReferences(id, [video], true);
    workspace.grant(id, { root, mode: "read-only", cloudAnalysis: true, platformUpload: true });
    let ownerValid = true; const prepare = core.prepareMedia.bind(core);
    vi.spyOn(core, "prepareMedia").mockImplementationOnce(async (files, copies, commit, check) => {
      if (change === "grant") workspace.grant(id, { root, mode: "read-only", cloudAnalysis: true, platformUpload: false });
      if (change === "target") core.updateProject(projectId, { platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=other" });
      if (change === "bytes") fs.writeFileSync(video, "changed bytes before approval queue");
      if (change === "owner") ownerValid = false;
      if (change === "selection") await plans.videoReferences(id, [], true);
      return prepare(files, copies, commit, check);
    });
    await expect(plans.resumeVideoReferencesAfterUploadGrant(id, () => { if (!ownerValid) throw Error("window gone"); })).rejects.toThrow();
    expect(reviews()).toHaveLength(0); expect(core.listJobsByKind("generation")).toHaveLength(0);
  });
  it.each(["failed", "unknown"] as const)("does not replay %s authorization after a fresh permission upgrade", async kind => {
    enable(); const { id, plans, workspace } = ai();
    await plans.videoReferences(id, [video], true); const job = reviews()[0];
    core.updateJob(job.id, kind === "failed" ? { status: "failed", errorCode: "OFFICIAL_PORTRAIT_VIDEO_CONSTRAINT", errorMessage: "synthetic rejection" }
      : { status: "cancelled", platformTaskId: `official-portrait-pending:${job.id}`, parameters: { ...job.parameters, officialPortraitAttempt: {} } });
    workspace.grant(id, { root, mode: "read-only", cloudAnalysis: true, platformUpload: false });
    await plans.videoReferences(id, [video], true);
    workspace.grant(id, { root, mode: "read-only", cloudAnalysis: true, platformUpload: true });
    const result = await plans.resumeVideoReferencesAfterUploadGrant(id, () => undefined);
    expect(["failed", "needs-human"]).toContain(result[video].status);
    expect(reviews()).toHaveLength(1); expect(reviews()[0].id).toBe(job.id);
    expect(core.listJobsByKind("generation")).toHaveLength(0);
  });
  it("does not invalidate plan/workbench fingerprints merely because authorization progressed", async () => {
    enable(); core.addReferences(projectId, [video]); const { id, plans } = ai(); const version = plans.workbenchVersion(core.getProject(projectId));
    approve(); expect(plans.workbenchVersion(core.getProject(projectId))).toBe(version);
    const before = reviews().length; await plans.videoReferences(id, [video]); expect(reviews()).toHaveLength(before);
  });
  it("accepts long source names without inventing person metadata", async () => {
    const sourceName = `片段-${"long-source-".repeat(11)}.mp4`;
    expect(sourceName.length).toBeGreaterThan(128);
    expect(Buffer.byteLength(sourceName, "utf8")).toBeLessThanOrEqual(255);
    const long = path.join(root, sourceName); fs.writeFileSync(long, "long name video"); enable();
    const { id, plans } = ai(); await plans.videoReferences(id, [long], true);
    const portrait = core.getPortrait(reviews()[0].portraitId!);
    expect(portrait.name).toBe(sourceName);
    expect(path.basename(portrait.filePath)).toBe(`${portrait.id}.mp4`);
    expect(portrait.displayName.length).toBeLessThanOrEqual(50);
    expect([portrait.gender, portrait.ageGroup, portrait.ethnicity]).toEqual(["其他", "其他", "其他"]);
  });
  it("keeps a validated no-person AI video on ordinary upload without requesting a portrait", async () => {
    enable(); const { id, plans } = ai();
    await plans.saveAsync(id, { prompt: "@视频1 无人场景", materials: [{ kind: "file", path: video, containsPerson: false }] }, 0);
    expect(reviews()).toHaveLength(0);
    expect((await plans.videoReferences(id, [video]))[video].status).toBe("not-required");
  });
  it("pauses an invalidated queued authorization without any remote request or retry", async () => {
    enable(); const [ref] = core.addReferences(projectId, [video]); const job = reviews()[0]; core.removeReference(ref.id);
    let writes = 0;
    const worker = new JobWorker(core, { submitIfSupported: async () => { writes++; return null; }, inspect: async () => { throw Error("no read expected"); },
      submitPortraitReview: async () => { writes++; throw Error("no upload expected"); } });
    await (worker as any).processQueue();
    expect(core.getJob(job.id)).toMatchObject({ status: "needs-human", retryCount: 0, errorCode: "VIDEO_AUTHORIZATION_SELECTION_CHANGED" });
    expect(writes).toBe(0);
  });
  it("preserves history identity and @video position while projecting a newly authorized local reference", () => {
    enable(); const [ref] = core.selectHistoryReferences(projectId, [video]);
    const source = new OfficialHistoryBindings(db).register(projectId, "a".repeat(64), { remoteProjectId: "remote", sessionId: "session", eventId: "12", prompt: "历史记录", materials: [] });
    core.updateProject(projectId, { historySource: { ...source, materialOrder: [`reference:${ref.id}`] } }); approve();
    const preview = core.previewSubmission(projectId);
    expect(preview.project.historySource).toMatchObject({ bindingId: source.bindingId, eventId: "12", materialOrder: ["portrait:official-video"] });
    expect(preview.references).toHaveLength(0); expect(preview.selectedPortraits[0].id).toBe("official-video");
    expect(core.getProject(projectId).historySource?.materialOrder).toEqual([`reference:${ref.id}`]);
    expect(core.submitGeneration(projectId).parameters.conversationHistorySource).toMatchObject({ bindingId: source.bindingId, materialOrder: ["portrait:official-video"] });
  });
  it("hands an early in-flight review to the normal director executor without a second application", async () => {
    enable(); core.addReferences(projectId, [video]); const original = reviews()[0].id;
    const result = await runDirectorManifest(core, { version: 1, projectId, prompt: "@视频1 参考动作", count: 1, replaceMaterials: true,
      materials: [{ kind: "file", path: video, authorizeAsPortrait: true }], settings: { mode: "reference-to-video" } }, {
      requestId: "test-early-video-handoff", timeoutMs: 5000, ensureAppReady: async () => ({ ready: true }),
      sleep: async () => {
        if (reviews()[0].status !== "completed") approve();
        for (const job of core.listJobsByKindAndStatus("generation", "queued")) core.updateJob(job.id, {
          status: "running", platformTaskId: "official:123", platformExecutionId: "123",
        });
      },
    });
    expect(result.successBoundary).toBe("heart-generating"); expect(reviews()).toHaveLength(1); expect(reviews()[0].id).toBe(original);
    expect(core.listJobsByKind("generation")[0].references).toHaveLength(0);
  });
  it("revokes history-reference selection even when its reusable local file remains", () => {
    enable(); const [ref] = core.selectHistoryReferences(projectId, [video]); const job = reviews()[0];
    const source = new OfficialHistoryBindings(db).register(projectId, "a".repeat(64), { remoteProjectId: "remote", sessionId: "session", eventId: "12", prompt: "旧记录", materials: [] });
    core.updateProject(projectId, { historySource: { ...source, materialOrder: [`reference:${ref.id}`] } });
    core.updateProject(projectId, { historySource: { ...source, materialOrder: [] } });
    expect(core.listReferences(projectId)).toHaveLength(1);
    expect(() => core.videoAuthorizations.assertAllowed(job)).toThrow("移除");
  });
  it("does not register the same bytes twice when two project entrances race in one workspace", () => {
    enable(); core.addReferences(projectId, [video]);
    const other = core.createProject({ name: "另一个项目", platformWorkspaceId: "team", platformProjectId: "catalog-2", platformUrl: "https://blueaivideo.com/agentlab?projectId=remote-2&sessionId=session-2" });
    const refs = core.addReferences(other.id, [video]);
    expect(reviews()).toHaveLength(1); expect(refs[0].videoAuthorization?.status).toBe("authorizing");
  });
  it("does not turn an unknown receipt into a fresh application by switching project or conversation", () => {
    enable(); core.addReferences(projectId, [video]); const job = reviews()[0];
    core.updateJob(job.id, { status: "cancelled", platformTaskId: `official-portrait-pending:${job.id}` });
    core.updateProject(projectId, { platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=other" });
    const [ref] = core.addReferences(projectId, [video]);
    expect(reviews()).toHaveLength(1); expect(ref.videoAuthorization?.status).toBe("needs-human");
    expect(core.authorizeReference(ref.id, projectId, true).id).toBe(job.id);
  });
  it("never treats malformed early-authorization provenance as an ordinary unguarded job", () => {
    enable(); core.addReferences(projectId, [video]); const job = reviews()[0];
    expect(() => core.videoAuthorizations.assertAllowed({ ...job, parameters: { ...job.parameters, videoReferenceAuthorization: "damaged" } })).toThrow("无法核对");
  });
});
