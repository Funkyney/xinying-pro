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
import type { PlatformCatalogSnapshot, PlatformPortrait } from "../src/shared/contracts";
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
  function verifiedOwnerPair(kind: "personal" | "different-team" | "same-team" = "personal") {
    const target = core.createProject({ name: "独立目标空间", prompt: "@视频1 新空间参考", platformWorkspaceId: "other-workspace",
      platformProjectId: "other-catalog", platformUrl: "https://blueaivideo.com/agentlab?projectId=other-remote&sessionId=other-session" });
    const at = "2026-12-20T00:00:00Z", accountScope = "a".repeat(64), groupId = "official-group";
    const team = kind === "personal" ? "" : kind === "same-team" ? "official-team" : "different-official-team";
    const catalog: PlatformCatalogSnapshot = { workspaces: [
      { id: "team", name: "旧团队空间", kind: "team", description: "", available: true, isCurrent: false, sortOrder: 0, lastSeenAt: at,
        officialIdentity: { teamId: "official-team", groupId, accountScope } },
      { id: "other-workspace", name: "新空间", kind: kind === "personal" ? "personal" : "team", description: "", available: true, isCurrent: true, sortOrder: 1, lastSeenAt: at,
        officialIdentity: { teamId: team, groupId, accountScope } },
    ], projects: [
      { id: "catalog", workspaceId: "team", name: "原项目", shortId: "old", remoteId: "remote", remoteTeamId: "official-team", remoteGroupId: groupId,
        homeUrl: "https://blueaivideo.com/home?projectId=remote", available: true, isCurrent: false, sortOrder: 0, lastSeenAt: at },
      { id: "other-catalog", workspaceId: "other-workspace", name: "当前项目", shortId: "new", remoteId: "other-remote", remoteTeamId: team, remoteGroupId: groupId,
        homeUrl: "https://blueaivideo.com/home?projectId=other-remote", available: true, isCurrent: true, sortOrder: 1, lastSeenAt: at },
    ], currentWorkspaceId: "other-workspace", currentProjectId: "other-catalog", customerOptions: [], creationTypeOptions: [], syncedAt: at,
      officialDirectory: { checkedAt: at, complete: true } };
    core.syncPlatformCatalog(catalog); return { target, catalog };
  }
  function legacyApprovedReview() {
    enable(); core.addReferences(projectId, [video]); const job = reviews()[0]; approve();
    core.recordJobExecutionState(job.id, {}, { status: "needs-human", platformTaskId: "portrait:old-legacy-task", errorCode: "AI_SUBMISSION_PERMISSION_CHANGED" });
    return core.getJob(job.id);
  }
  it.each(["personal", "different-team"] as const)("does not let another verified owner's old approval block a fresh %s application", kind => {
    const old = legacyApprovedReview(), originalEvents = core.listJobEvents(old.id);
    const { target } = verifiedOwnerPair(kind);
    expect(core.videoAuthorizations.state(target.id, video)).toMatchObject({ status: "idle", jobId: null });
    core.listReferences(target.id); core.previewSubmission(target.id);
    const restarted = new XinyingService(db, core.paths); restarted.videoAuthorizations.enable();
    restarted.recoverInterruptedJobs();
    expect(restarted.videoAuthorizations.state(target.id, video).status).toBe("idle");
    expect(restarted.listJobsByKind("portrait-review")).toHaveLength(1); // Reads/restart never apply.
    // Existing service startup backfills source-reference IDs. Compare the old
    // portrait immediately before this new action to isolate its own effects.
    const originalPortrait = restarted.getPortrait(old.portraitId!);
    const [reference] = restarted.addReferences(target.id, [video]);
    const next = restarted.listJobsByKind("portrait-review").find(job => job.projectId === target.id)!;
    expect(next).toBeDefined(); expect(next.id).not.toBe(old.id); expect(next.portraitId).not.toBe(old.portraitId);
    expect(next.references[0].sha256).toBe(old.references[0].sha256);
    expect(reference.videoAuthorization).toMatchObject({ status: "authorizing", jobId: next.id });
    expect(restarted.videoAuthorizations.assertAllowed(next)).toBe(true);
    expect(restarted.getJob(old.id)).toEqual(old);
    expect(restarted.getPortrait(old.portraitId!)).toEqual(originalPortrait);
    expect(restarted.listJobEvents(old.id)).toEqual(originalEvents);
    expect(restarted.approvedPortraitForFile(video, target.platformWorkspaceId)).toBeNull();
    expect(restarted.previewSubmission(target.id).ready).toBe(false);
    expect(restarted.listJobsByKind("generation")).toHaveLength(0);
    restarted.addReferences(target.id, [video]); expect(restarted.listJobsByKind("portrait-review")).toHaveLength(2);
  });
  it("retains uncertain-write protection for aliases of the same verified real team", () => {
    const old = legacyApprovedReview(), { target } = verifiedOwnerPair("same-team");
    core.addReferences(target.id, [video]);
    expect(reviews()).toHaveLength(1); expect(core.getJob(old.id)).toEqual(old);
    expect(core.videoAuthorizations.state(target.id, video)).toMatchObject({ status: "needs-human", label: "其他空间授权待核实", jobId: old.id });
  });
  it.each(["partial", "not-recorded"] as const)("uses exact owner anchors even when full directory enumeration is %s", completeness => {
    const old = legacyApprovedReview(), { target, catalog } = verifiedOwnerPair();
    if (completeness === "partial") catalog.officialDirectory!.complete = false; else delete catalog.officialDirectory;
    core.syncPlatformCatalog(catalog);
    expect(core.videoAuthorizations.state(target.id, video).status).toBe("idle");
    core.addReferences(target.id, [video]);
    expect(reviews()).toHaveLength(2); expect(core.getJob(old.id)).toEqual(old);
  });
  it.each(["homeUrl", "remoteId"] as const)("accepts a single exact project locator when legacy %s is absent", omitted => {
    const old = legacyApprovedReview(), { target, catalog } = verifiedOwnerPair();
    catalog.projects[1][omitted] = ""; core.syncPlatformCatalog(catalog);
    // syncPlatformCatalog preserves a previous remote ID, so make the raw
    // legacy absence explicit only for this synthetic historical fixture.
    db.db.prepare("UPDATE settings SET value_json=? WHERE key='platform_catalog'").run(JSON.stringify(catalog));
    expect(core.videoAuthorizations.state(target.id, video).status).toBe("idle");
    core.addReferences(target.id, [video]);
    expect(reviews()).toHaveLength(2); expect(core.getJob(old.id)).toEqual(old);
  });
  it.each(["missing-identity", "different-account", "invalid-account", "conflicting-kind", "empty-group",
    "project-team-conflict", "project-group-conflict", "project-workspace-conflict", "project-remote-conflict", "project-url-conflict",
    "unavailable-workspace", "unavailable-project", "missing-project"])("keeps other-space unknown writes protected when ownership evidence has %s", change => {
    const old = legacyApprovedReview(), { target, catalog } = verifiedOwnerPair();
    const workspace = catalog.workspaces[1], project = catalog.projects[1];
    if (change === "missing-identity") delete workspace.officialIdentity;
    if (change === "different-account") workspace.officialIdentity!.accountScope = "b".repeat(64);
    if (change === "invalid-account") workspace.officialIdentity!.accountScope = "account";
    if (change === "conflicting-kind") workspace.kind = "team";
    if (change === "empty-group") workspace.officialIdentity!.groupId = "";
    if (change === "project-team-conflict") project.remoteTeamId = "unconfirmed-team";
    if (change === "project-group-conflict") project.remoteGroupId = "unconfirmed-group";
    if (change === "project-workspace-conflict") project.workspaceId = "team";
    if (change === "project-remote-conflict") project.remoteId = "unconfirmed-remote";
    if (change === "project-url-conflict") project.homeUrl = "https://blueaivideo.com/home?projectId=other";
    if (change === "unavailable-workspace") workspace.available = false;
    if (change === "unavailable-project") project.available = false;
    if (change === "missing-project") catalog.projects.pop();
    core.syncPlatformCatalog(catalog); core.addReferences(target.id, [video]);
    expect(reviews()).toHaveLength(1); expect(core.getJob(old.id)).toEqual(old);
    expect(core.videoAuthorizations.state(target.id, video)).toMatchObject({ status: "needs-human", jobId: old.id });
    expect(core.listJobsByKind("generation")).toHaveLength(0);
  });
  it.each(["same-owner", "lost-account-proof", "changed-project-anchor"])("rechecks %s separation evidence before the queued independent application's write", async change => {
    const old = legacyApprovedReview(), { target, catalog } = verifiedOwnerPair();
    core.addReferences(target.id, [video]);
    const current = reviews().find(job => job.projectId === target.id)!;
    expect(core.videoAuthorizations.assertAllowed(current)).toBe(true);
    const originalTarget = core.getProject(target.id);
    if (change === "same-owner") {
      catalog.workspaces[1].kind = "team"; catalog.workspaces[1].officialIdentity!.teamId = "official-team";
      catalog.projects[1].remoteTeamId = "official-team";
    }
    if (change === "lost-account-proof") delete catalog.workspaces[1].officialIdentity!.accountScope;
    if (change === "changed-project-anchor") catalog.projects[1].remoteId = "unverified-project";
    core.syncPlatformCatalog(catalog);
    expect(core.getProject(target.id)).toEqual(originalTarget); // Local binding and media have not changed.
    expect(() => core.videoAuthorizations.assertAllowed(core.getJob(current.id))).toThrow("归属或旧任务回执");
    const remote = { submitIfSupported: vi.fn(), inspect: vi.fn(), submitPortraitReview: vi.fn() };
    await new JobWorker(core, remote).processQueue();
    expect(remote.submitPortraitReview).not.toHaveBeenCalled(); expect(remote.submitIfSupported).not.toHaveBeenCalled();
    expect(core.getJob(current.id)).toMatchObject({ status: "needs-human", errorCode: "VIDEO_AUTHORIZATION_SELECTION_CHANGED" });
    expect(core.getJob(old.id)).toEqual(old);
  });
  it("retains a new application's own pending checkpoint when its owner-separation proof changes", () => {
    const old = legacyApprovedReview(), { target, catalog } = verifiedOwnerPair();
    core.addReferences(target.id, [video]); const current = reviews().find(job => job.projectId === target.id)!;
    core.recordJobExecutionState(current.id, { officialUploadPending: { returnedMaterialId: 101 } }, { status: "submitting" });
    delete catalog.workspaces[1].officialIdentity!.accountScope; core.syncPlatformCatalog(catalog);
    const before = core.getJob(current.id);
    expect(() => core.videoAuthorizations.assertAllowed(before)).toThrow("归属或旧任务回执");
    expect(core.getJob(current.id)).toEqual(before); expect(core.getJob(old.id)).toEqual(old);
  });
  it("requires a fresh upload-permitted AI selection before an independent owner gets a new application", async () => {
    const old = legacyApprovedReview(), { target } = verifiedOwnerPair(); projectId = target.id;
    const { id, plans, workspace } = ai(false);
    await plans.videoReferences(id, [video]); await plans.videoReferences(id, [video], true);
    expect(reviews()).toHaveLength(1); expect(core.getJob(old.id)).toEqual(old);
    workspace.grant(id, { root, mode: "read-only", cloudAnalysis: true, platformUpload: true });
    await plans.videoReferences(id, [video]); expect(reviews()).toHaveLength(1);
    const states = await plans.videoReferences(id, [video], true);
    expect(states[video].status).toBe("authorizing"); expect(reviews()).toHaveLength(2);
    const current = reviews().find(job => job.projectId === target.id)!;
    expect(current.id).not.toBe(old.id); expect(core.videoAuthorizations.assertAllowed(current)).toBe(true);
    workspace.grant(id, { root, mode: "read-only", cloudAnalysis: true, platformUpload: false });
    expect(() => core.videoAuthorizations.assertAllowed(current)).toThrow("权限");
    expect(core.getJob(old.id)).toEqual(old);
  });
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
  it.each(["OFFICIAL_DIRECTORY_INVALID", "OFFICIAL_PORTRAIT_PROJECT_UNVERIFIED"])("restores an unsent %s only on a fresh reference action, retaining the original job", code => {
    enable(); core.addReferences(projectId, [video]); const job = reviews()[0];
    core.updateJob(job.id, { status: "needs-human", errorCode: code, errorMessage: "项目资料无法核实" });
    const originalEvents = core.listJobEvents(job.id).length;
    const reopened = new XinyingService(db, core.paths); reopened.videoAuthorizations.enable();
    reopened.recoverInterruptedJobs();
    expect(reopened.listReferences(projectId)[0].videoAuthorization?.status).toBe("needs-human");
    expect(reopened.getJob(job.id).status).toBe("needs-human");
    expect(() => reopened.videoAuthorizations.assertAllowed(job)).toThrow("重启");
    reopened.addReferences(projectId, [video]);
    const resumed = reopened.getJob(job.id);
    expect(resumed).toMatchObject({ id: job.id, status: "queued", retryCount: 1, errorCode: null, completedAt: null });
    expect(resumed.references).toEqual(job.references); expect(resumed.parameters).toEqual(job.parameters);
    expect(reopened.listJobsByKind("portrait-review")).toHaveLength(1); expect(reopened.listPortraits()).toHaveLength(1);
    expect(reopened.videoAuthorizations.assertAllowed(resumed)).toBe(true);
    expect(reopened.listJobEvents(job.id).length).toBeGreaterThan(originalEvents);
    expect(reopened.listJobEvents(job.id).some(event => event.code === "VIDEO_REFERENCE_METADATA_PREFLIGHT_RESUMED")).toBe(true);
    expect(reopened.listJobsByKind("generation")).toHaveLength(0);
    // Repeated delivery while queued shares this job, without another retry.
    reopened.addReferences(projectId, [video]);
    expect(reopened.getJob(job.id)).toMatchObject({ status: "queued", retryCount: 1 });
    // A later fresh reference action is allowed to recheck an unsent failure;
    // reads and old recovery markers must not permanently lock it out.
    reopened.updateJob(job.id, { status: "needs-human", errorCode: code, errorMessage: "仍无法核实" });
    reopened.listReferences(projectId); reopened.videoAuthorizations.state(projectId, video);
    expect(reopened.getJob(job.id)).toMatchObject({ status: "needs-human", retryCount: 1 });
    reopened.addReferences(projectId, [video]);
    expect(reopened.getJob(job.id)).toMatchObject({ status: "queued", retryCount: 2, errorMessage: null });
    reopened.updateJob(job.id, { status: "needs-human", errorCode: code });
    const explicit = reopened.resumeJob(job.id);
    expect(explicit).toMatchObject({ status: "queued", retryCount: 3 });
    expect(reopened.videoAuthorizations.assertAllowed(explicit)).toBe(true);
  });
  it.each(["cancelled", "upload", "attempt", "receipt", "task", "execution", "rejected"])("never restores a protected metadata failure (%s)", kind => {
    enable(); core.addReferences(projectId, [video]); const job = reviews()[0];
    core.recordJobExecutionState(job.id, { ...(kind === "upload" ? { officialUploadPending: {} } : {}), ...(kind === "attempt" ? { officialPortraitAttempt: {} } : {}),
      ...(kind === "receipt" ? { officialPortraitReceipt: {} } : {}) },
    { status: kind === "cancelled" ? "cancelled" : "needs-human", errorCode: kind === "rejected" ? "OFFICIAL_PORTRAIT_REVIEW_REJECTED" : "OFFICIAL_DIRECTORY_INVALID",
      ...(kind === "task" ? { platformTaskId: "official-portrait-pending:original" } : {}), ...(kind === "execution" ? { platformExecutionId: "123" } : {}) });
    const original = core.getJob(job.id); core.addReferences(projectId, [video]);
    expect(core.getJob(job.id)).toEqual(original); expect(reviews()).toHaveLength(1);
    expect(core.listJobEvents(job.id).some(event => event.code === "VIDEO_REFERENCE_METADATA_PREFLIGHT_RESUMED")).toBe(false);
  });
  it("restores exact unsent metadata on explicit authorization and revokes it when that reference is removed", () => {
    enable(); const [ref] = core.addReferences(projectId, [video]); const job = reviews()[0];
    core.updateJob(job.id, { status: "failed", completedAt: new Date().toISOString(), errorCode: "OFFICIAL_DIRECTORY_INVALID" });
    const reopened = new XinyingService(db, core.paths); reopened.videoAuthorizations.enable();
    expect(reopened.authorizeReference(ref.id, projectId, true)).toMatchObject({ id: job.id, status: "queued", retryCount: 1 });
    expect(reopened.videoAuthorizations.assertAllowed(reopened.getJob(job.id))).toBe(true);
    reopened.removeReference(ref.id);
    expect(() => reopened.videoAuthorizations.assertAllowed(reopened.getJob(job.id))).toThrow("移除");
  });
  it("retains a director retry's live permission guard through subsequent upload/registration boundaries", async () => {
    enable(); core.addReferences(projectId, [video]); const job = reviews()[0];
    core.updateJob(job.id, { status: "needs-human", errorCode: "OFFICIAL_DIRECTORY_INVALID" });
    // A restarted app has no independent live workbench owner. Only this new
    // explicitly approved director execution can grant the retry permission.
    core = new XinyingService(db, core.paths); core.videoAuthorizations.enable();
    let permitted = true, checked = false;
    await expect(runDirectorManifest(core, { version: 1, projectId, prompt: "@视频1 参考动作", count: 1, replaceMaterials: true,
      materials: [{ kind: "file", path: video, authorizeAsPortrait: true }], settings: { mode: "reference-to-video" } }, {
      requestId: "test-metadata-retry-live-permission", timeoutMs: 1000, ensureAppReady: async () => ({ ready: true }),
      beforeMutation: () => { if (!permitted) throw Error("Upload permission revoked"); },
      onProgress: (stage, jobs) => {
        if (stage !== "authorizing") return;
        expect(jobs).toHaveLength(1); expect(jobs[0].id).toBe(job.id);
        expect(core.videoAuthorizations.assertAllowed(core.getJob(job.id))).toBe(true);
        permitted = false;
        expect(() => core.videoAuthorizations.assertAllowed(core.getJob(job.id))).toThrow("权限");
        checked = true; throw Error("Stopped after verifying the revoked permission");
      },
    })).rejects.toThrow("Stopped after verifying");
    permitted = true;
    expect(() => core.videoAuthorizations.assertAllowed(core.getJob(job.id))).toThrow("权限"); // The execution has ended.
    expect(checked).toBe(true); expect(reviews()).toHaveLength(1); expect(core.listJobsByKind("generation")).toHaveLength(0);
  });
  it("does not revoke an independent live workbench owner when another retry owner loses permission", () => {
    enable(); const [ref] = core.addReferences(projectId, [video]); const job = reviews()[0];
    core.updateJob(job.id, { status: "needs-human", errorCode: "OFFICIAL_DIRECTORY_INVALID" });
    let permitted = true;
    core.authorizeReference(ref.id, projectId, true, () => { if (!permitted) throw Error("AI permission revoked"); });
    permitted = false;
    expect(core.videoAuthorizations.assertAllowed(core.getJob(job.id))).toBe(true);
    core.removeReference(ref.id);
    expect(() => core.videoAuthorizations.assertAllowed(core.getJob(job.id))).toThrow("权限");
  });
  it("does not mutate a blocked preflight when the retrying caller's permission is already revoked", () => {
    enable(); const [ref] = core.addReferences(projectId, [video]); const job = reviews()[0];
    core.updateJob(job.id, { status: "needs-human", errorCode: "OFFICIAL_DIRECTORY_INVALID" });
    const before = core.getJob(job.id), events = core.listJobEvents(job.id);
    expect(() => core.authorizeReference(ref.id, projectId, true, () => { throw Error("Upload permission revoked"); })).toThrow("Upload permission revoked");
    expect(core.getJob(job.id)).toEqual(before); expect(core.listJobEvents(job.id)).toEqual(events);
    expect(db.db.prepare("SELECT key FROM settings WHERE key=?").get(`video_reference_metadata_recovery:v1:${job.id}`)).toBeUndefined();
  });
  it("allows a new live reference action after an unsent continuation failed and the app restarted", () => {
    enable(); const [ref] = core.addReferences(projectId, [video]); const job = reviews()[0];
    core.updateJob(job.id, { status: "needs-human", errorCode: "OFFICIAL_DIRECTORY_INVALID" });
    core.addReferences(projectId, [video]); expect(core.getJob(job.id)).toMatchObject({ status: "queued", retryCount: 1 });
    core.updateJob(job.id, { status: "needs-human", errorCode: "OFFICIAL_PORTRAIT_PROJECT_UNVERIFIED" });
    const reopened = new XinyingService(db, core.paths); reopened.videoAuthorizations.enable();
    reopened.listReferences(projectId); expect(reopened.getJob(job.id)).toMatchObject({ status: "needs-human", retryCount: 1 });
    expect(() => reopened.videoAuthorizations.assertAllowed(reopened.getJob(job.id))).toThrow("重启");
    reopened.addReferences(projectId, [video]); expect(reopened.getJob(job.id)).toMatchObject({ status: "queued", retryCount: 2 });
    reopened.updateJob(job.id, { status: "needs-human", errorCode: "OFFICIAL_PORTRAIT_PROJECT_UNVERIFIED" });
    const resumed = reopened.authorizeReference(ref.id, projectId, true);
    expect(resumed).toMatchObject({ id: job.id, status: "queued", retryCount: 3 });
    expect(reopened.videoAuthorizations.assertAllowed(resumed)).toBe(true);
    expect(resumed.references).toEqual(job.references); expect(resumed.parameters).toEqual(job.parameters);
    expect(reopened.listJobsByKind("portrait-review")).toHaveLength(1); expect(reopened.listJobsByKind("generation")).toHaveLength(0);
  });
  it.each(["upload", "registration", "cancelled"])("does not override protected %s state on explicit metadata retry after restart", kind => {
    enable(); const [ref] = core.addReferences(projectId, [video]); const job = reviews()[0];
    core.updateJob(job.id, { status: "needs-human", errorCode: "OFFICIAL_DIRECTORY_INVALID" });
    core.addReferences(projectId, [video]);
    core.recordJobExecutionState(job.id, { ...(kind === "upload" ? { officialUploadPending: {} } : {}), ...(kind === "registration" ? { officialPortraitAttempt: {} } : {}) },
      { status: kind === "cancelled" ? "cancelled" : "needs-human", errorCode: "OFFICIAL_PORTRAIT_PROJECT_UNVERIFIED" });
    const original = core.getJob(job.id), reopened = new XinyingService(db, core.paths); reopened.videoAuthorizations.enable();
    expect(reopened.authorizeReference(ref.id, projectId, true)).toEqual(original);
    expect(reopened.getJob(job.id)).toEqual(original); expect(reopened.listJobsByKind("portrait-review")).toHaveLength(1);
    expect(() => reopened.videoAuthorizations.assertAllowed(original)).toThrow("重启");
  });
  it("adopts the exact legacy unsent manual job only under a new live reference action", () => {
    const [ref] = core.addReferences(projectId, [video]); const job = core.authorizeReference(ref.id, projectId, true);
    core.updateJob(job.id, { status: "needs-human", errorCode: "OFFICIAL_DIRECTORY_INVALID" }); enable();
    const original = core.getJob(job.id), originalSnapshot = fs.readFileSync(job.references[0].filePath);
    expect(original.parameters.videoReferenceAuthorization).toBeUndefined();
    const reopened = new XinyingService(db, core.paths); reopened.videoAuthorizations.enable(); reopened.recoverInterruptedJobs();
    reopened.listReferences(projectId); reopened.videoAuthorizations.state(projectId, video);
    expect(reopened.getJob(job.id)).toEqual(original);
    expect(reopened.videoAuthorizations.assertAllowed(original)).toBe(false);
    const resumed = reopened.authorizeReference(ref.id, projectId, true);
    expect(resumed).toMatchObject({ id: job.id, portraitId: job.portraitId, status: "queued", retryCount: 1 });
    const { videoReferenceAuthorization, ...parameters } = resumed.parameters;
    expect(parameters).toEqual(original.parameters);
    expect(videoReferenceAuthorization).toMatchObject({ id: expect.any(String), modelName: original.parameters.modelName, sha256: job.references[0].sha256 });
    expect(resumed.references).toEqual(original.references); expect(fs.readFileSync(job.references[0].filePath)).toEqual(originalSnapshot);
    expect(reopened.listJobsByKind("portrait-review")).toHaveLength(1); expect(reopened.listPortraits()).toHaveLength(1);
    expect(reopened.videoAuthorizations.assertAllowed(resumed)).toBe(true);
    expect(reopened.listJobEvents(job.id).filter(event => event.code === "VIDEO_REFERENCE_AUTHORIZATION_ADOPTED")).toHaveLength(1);
    reopened.addReferences(projectId, [video]);
    expect(reopened.getJob(job.id).retryCount).toBe(1);
    reopened.removeReference(ref.id);
    expect(() => reopened.videoAuthorizations.assertAllowed(resumed)).toThrow("移除");
    expect(reopened.listJobsByKind("generation")).toHaveLength(0);
  });
  it("does not let a historical retry marker permanently bar a newly permitted legacy reference use", () => {
    const [portrait] = core.addPortraits([video], true), job = core.submitPortraitReview(portrait.id, projectId);
    core.updateJob(job.id, { status: "needs-human", errorCode: "OFFICIAL_PORTRAIT_PROJECT_UNVERIFIED" });
    db.db.prepare("INSERT INTO settings(key,value_json,updated_at) VALUES(?,?,?)")
      .run(`video_reference_metadata_recovery:v1:${job.id}`, JSON.stringify({ errorCode: "OFFICIAL_DIRECTORY_INVALID" }), new Date().toISOString());
    enable(); let permitted = true;
    const state = core.videoAuthorizations.start(projectId, video, () => { if (!permitted) throw Error("revoked"); });
    expect(state).toMatchObject({ status: "authorizing", jobId: job.id });
    expect(core.listReferences(projectId)).toHaveLength(0);
    expect(core.videoAuthorizations.assertAllowed(core.getJob(job.id))).toBe(true);
    permitted = false;
    expect(() => core.videoAuthorizations.assertAllowed(core.getJob(job.id))).toThrow("权限");
  });
  it.each(["Seedance 2.5 全能参考", "Seedance 2.5 全能参考(海外版)"])("does not expand a new %s reference use into a legacy two-library application", modelName => {
    core.updateProject(projectId, { modelName });
    const [portrait] = core.addPortraits([video], true);
    core.updatePortraitMetadata(portrait.id, { applicationScope: "both" });
    const job = core.submitPortraitReview(portrait.id, projectId);
    core.updateJob(job.id, { status: "needs-human", errorCode: "OFFICIAL_DIRECTORY_INVALID" }); enable();
    const before = core.getJob(job.id), originalPortrait = core.getPortrait(portrait.id), events = core.listJobEvents(job.id);
    core.videoAuthorizations.start(projectId, video, () => undefined, modelName);
    expect(core.getJob(job.id)).toEqual(before); expect(core.getPortrait(portrait.id)).toEqual(originalPortrait); expect(core.listJobEvents(job.id)).toEqual(events);
    expect(reviews()).toHaveLength(1); expect(core.videoAuthorizations.assertAllowed(before)).toBe(false);
  });
  it.each(["cancelled", "rejection", "wrong-error", "missing-snapshot", "array-snapshot", "snapshot-id", "snapshot-consent", "current-consent",
    "display-name", "gender", "age", "ethnicity", "scope", "current-scope", "model", "workspace", "project-target", "url-target",
    "ref-id", "ref-project", "ref-role", "ref-sha", "extra-reference", "portrait-approved", "portrait-rejected", "portrait-reviewing", "portrait-asset", "approval-record",
    "upload", "upload-false", "upload-null", "attempt", "attempt-false", "receipt", "receipt-false", "official-unknown", "official-reapplication", "web", "bad-engine", "task", "execution"])("does not adopt an ineligible legacy preflight (%s)", change => {
    const [portrait] = core.addPortraits([video], true), job = core.submitPortraitReview(portrait.id, projectId);
    const snapshot = { ...(job.parameters.portraitReviewSnapshot as Record<string, unknown>) }, parameters = { ...job.parameters, portraitReviewSnapshot: snapshot };
    const references = job.references.map(reference => ({ ...reference }));
    core.updateJob(job.id, { status: change === "cancelled" ? "cancelled" : "needs-human",
      errorCode: change === "rejection" ? "OFFICIAL_PORTRAIT_REVIEW_REJECTED" : change === "wrong-error" ? "OFFICIAL_PORTRAIT_VIDEO_INVALID" : "OFFICIAL_DIRECTORY_INVALID",
      ...(change === "task" ? { platformTaskId: "pending-original" } : {}), ...(change === "execution" ? { platformExecutionId: "123" } : {}) });
    if (change === "missing-snapshot") delete (parameters as Record<string, unknown>).portraitReviewSnapshot;
    if (change === "array-snapshot") (parameters as Record<string, unknown>).portraitReviewSnapshot = [];
    if (change === "snapshot-id") snapshot.id = "other-portrait";
    if (change === "snapshot-consent") snapshot.consentConfirmed = false;
    if (change === "current-consent") db.db.prepare("UPDATE portrait_assets SET consent_confirmed=0 WHERE id=?").run(portrait.id);
    if (change === "display-name") snapshot.displayName = " ";
    if (change === "gender") snapshot.gender = "unknown";
    if (change === "age") snapshot.ageGroup = "unknown";
    if (change === "ethnicity") snapshot.ethnicity = "unknown";
    if (change === "scope") snapshot.applicationScope = "overseas";
    if (change === "current-scope") db.db.prepare("UPDATE portrait_assets SET application_scope='overseas' WHERE id=?").run(portrait.id);
    if (change === "model") parameters.modelName = "Seedance 2.5 全能参考(海外版)";
    if (change === "workspace") parameters.platformWorkspaceId = "other-team";
    if (change === "project-target") parameters.platformProjectId = "other-catalog";
    if (change === "url-target") parameters.platformUrl = "https://blueaivideo.com/agentlab?projectId=other&sessionId=other";
    if (change === "ref-id") references[0].id = "other";
    if (change === "ref-project") references[0].projectId = "other";
    if (change === "ref-role") references[0].role = "other";
    if (change === "ref-sha") references[0].sha256 = "b".repeat(64);
    if (change === "extra-reference") references.push({ ...references[0], id: "other" });
    if (change === "portrait-approved" || change === "portrait-rejected" || change === "portrait-reviewing") core.updatePortraitReviewState(portrait.id, change.slice("portrait-".length) as "approved" | "rejected" | "reviewing", "old state");
    if (change === "portrait-asset") db.db.prepare("UPDATE portrait_assets SET platform_asset_id='old-asset' WHERE id=?").run(portrait.id);
    if (change === "approval-record") db.db.prepare("INSERT INTO settings(key,value_json,updated_at) VALUES(?,?,?)").run(`portrait_approved_content_v1:${portrait.id}`, "{}", new Date().toISOString());
    const checkpoints: Record<string, Record<string, unknown>> = { upload: { officialUploadPending: {} }, "upload-false": { officialUploadPending: false }, "upload-null": { officialUploadPending: null },
      attempt: { officialPortraitAttempt: {} }, "attempt-false": { officialPortraitAttempt: false }, receipt: { officialPortraitReceipt: {} }, "receipt-false": { officialPortraitReceipt: false },
      "official-unknown": { officialUnknownWrite: false }, "official-reapplication": { officialPortraitReapplication: {} }, web: { executionEngine: "web" }, "bad-engine": { executionEngine: null } };
    Object.assign(parameters, checkpoints[change] ?? {});
    db.db.prepare("UPDATE jobs SET parameters_json=?,references_json=? WHERE id=?").run(JSON.stringify(parameters), JSON.stringify(references), job.id);
    enable(); const before = core.getJob(job.id), beforePortrait = core.getPortrait(portrait.id), events = core.listJobEvents(job.id);
    core.videoAuthorizations.start(projectId, video, () => undefined);
    expect(core.getJob(job.id)).toEqual(before); expect(core.getPortrait(portrait.id)).toEqual(beforePortrait); expect(core.listJobEvents(job.id)).toEqual(events);
    expect(core.getJob(job.id).parameters.videoReferenceAuthorization).toBeUndefined();
    // A different stored SHA or workspace can describe a genuinely distinct
    // request; it must never be adopted as the old exact-target review.
    expect(reviews()).toHaveLength(["workspace", "ref-sha"].includes(change) ? 2 : 1);
    expect(core.listJobsByKind("generation")).toHaveLength(0);
  });
  it("rolls back legacy adoption when its live guard is revoked during snapshot verification", () => {
    const [portrait] = core.addPortraits([video], true), job = core.submitPortraitReview(portrait.id, projectId);
    core.updateJob(job.id, { status: "needs-human", errorCode: "OFFICIAL_DIRECTORY_INVALID" }); enable();
    const before = core.getJob(job.id), events = core.listJobEvents(job.id); let calls = 0;
    expect(() => core.videoAuthorizations.start(projectId, video, () => { if (++calls > 2) throw Error("revoked now"); })).toThrow("revoked now");
    expect(core.getJob(job.id)).toEqual(before); expect(core.listJobEvents(job.id)).toEqual(events);
  });
  it("rolls back fresh provenance and its event if resuming the original legacy job fails", () => {
    const [portrait] = core.addPortraits([video], true), job = core.submitPortraitReview(portrait.id, projectId);
    core.updateJob(job.id, { status: "needs-human", errorCode: "OFFICIAL_DIRECTORY_INVALID" }); enable();
    const before = core.getJob(job.id), beforePortrait = core.getPortrait(portrait.id), events = core.listJobEvents(job.id);
    vi.spyOn(core, "resumeJob").mockImplementationOnce(() => { throw Error("resume transaction failed"); });
    expect(() => core.videoAuthorizations.start(projectId, video, () => undefined)).toThrow("resume transaction failed");
    expect(core.getJob(job.id)).toEqual(before); expect(core.getPortrait(portrait.id)).toEqual(beforePortrait); expect(core.listJobEvents(job.id)).toEqual(events);
    expect(db.db.prepare("SELECT key FROM settings WHERE key=?").get(`video_reference_metadata_recovery:v1:${job.id}`)).toBeUndefined();
    expect(core.videoAuthorizations.assertAllowed(before)).toBe(false);
  });
  it.each([false, null, {}])("does not adopt around another same-SHA request's uncertain upload marker (%j)", marker => {
    const [portrait] = core.addPortraits([video], true), old = core.submitPortraitReview(portrait.id, projectId);
    core.updateJob(old.id, { status: "failed", errorCode: "OFFICIAL_PORTRAIT_PROJECT_UNVERIFIED" });
    const other = core.createProject({ name: "另一个同空间项目", platformWorkspaceId: "team", platformProjectId: "other-catalog",
      platformUrl: "https://blueaivideo.com/agentlab?projectId=other&sessionId=other" });
    const ids = new Set(core.listPortraits().map(value => value.id));
    const another = core.addPortraits([video], true).find(value => !ids.has(value.id))!;
    const unknown = core.submitPortraitReview(another.id, other.id);
    core.recordJobExecutionState(unknown.id, { officialUploadPending: marker }, { status: "cancelled" });
    enable(); const before = core.getJob(old.id), unknownBefore = core.getJob(unknown.id);
    core.videoAuthorizations.start(projectId, video, () => undefined);
    expect(core.getJob(old.id)).toEqual(before); expect(core.getJob(unknown.id)).toEqual(unknownBefore); expect(reviews()).toHaveLength(2);
    expect(core.videoAuthorizations.assertAllowed(before)).toBe(false);
  });
  it("does not adopt around a different active review for the same portrait", () => {
    const [portrait] = core.addPortraits([video], true), old = core.submitPortraitReview(portrait.id, projectId);
    core.updateJob(old.id, { status: "failed", errorCode: "OFFICIAL_DIRECTORY_INVALID" });
    const active = core.submitPortraitReview(portrait.id, projectId);
    // A corrupted/different reference SHA must not hide the same-portrait
    // active-review conflict behind the narrower same-SHA queue lookup.
    db.db.prepare("UPDATE jobs SET references_json=? WHERE id=?")
      .run(JSON.stringify([{ ...active.references[0], sha256: "b".repeat(64) }]), active.id);
    enable(); const before = core.getJob(old.id), activeBefore = core.getJob(active.id);
    core.videoAuthorizations.start(projectId, video, () => undefined);
    expect(core.getJob(old.id)).toEqual(before); expect(core.getJob(active.id)).toEqual(activeBefore);
    expect(core.videoAuthorizations.assertAllowed(before)).toBe(false);
  });
  it("does not resume an unnecessary legacy review when the exact video is already authorized", () => {
    const [portrait] = core.addPortraits([video], true), old = core.submitPortraitReview(portrait.id, projectId);
    core.updateJob(old.id, { status: "failed", errorCode: "OFFICIAL_DIRECTORY_INVALID" });
    const ids = new Set(core.listPortraits().map(value => value.id));
    const approved = core.addPortraits([video], true).find(value => !ids.has(value.id))!;
    const review = core.submitPortraitReview(approved.id, projectId);
    core.approvePortraitFromPlatform(approved.id, { id: "new-authorized-video", officialPortraitId: "123", displayName: "授权视频", platformAssetId: "asset-video",
      previewUrl: "https://blueaivideo.com/asset-video.jpg", workspaceId: "team", mediaKind: "video", ownerType: "team", sortOrder: 0,
      deleteSortOrder: 0, canDelete: true, available: true, lastSeenAt: new Date().toISOString() }, "正式审核通过", old.references[0].sha256);
    core.updateJob(review.id, { status: "completed" }); enable(); const before = core.getJob(old.id), events = core.listJobEvents(old.id);
    expect(core.videoAuthorizations.start(projectId, video, () => undefined)).toMatchObject({ status: "authorized" });
    expect(core.getJob(old.id)).toEqual(before); expect(core.listJobEvents(old.id)).toEqual(events); expect(reviews()).toHaveLength(2);
  });
  it("requires a fresh AI reference-use action and upload grant before restoring metadata preflight", async () => {
    // Only the AI owns this selection. An independently selected workbench
    // reference would legitimately retain its own upload permission.
    enable(); const { id, plans, workspace } = ai();
    await plans.videoReferences(id, [video], true); const job = reviews()[0];
    core.updateJob(job.id, { status: "needs-human", errorCode: "OFFICIAL_DIRECTORY_INVALID" });
    workspace.grant(id, { root, mode: "read-only", cloudAnalysis: true, platformUpload: false });
    await plans.videoReferences(id, [video]); await plans.videoReferences(id, [video], true);
    expect(core.getJob(job.id)).toMatchObject({ status: "needs-human", retryCount: 0 });
    workspace.grant(id, { root, mode: "read-only", cloudAnalysis: true, platformUpload: true });
    await plans.videoReferences(id, [video]);
    expect(core.getJob(job.id).status).toBe("needs-human");
    expect((await plans.videoReferences(id, [video], true))[video].status).toBe("authorizing");
    expect(core.getJob(job.id)).toMatchObject({ status: "queued", retryCount: 1 }); expect(reviews()).toHaveLength(1);
    workspace.grant(id, { root, mode: "read-only", cloudAnalysis: true, platformUpload: false });
    expect(() => core.videoAuthorizations.assertAllowed(core.getJob(job.id))).toThrow("权限");
  });
  it.each(["target", "snapshot"])("does not restore an unsent metadata preflight after its %s changed", kind => {
    enable(); core.addReferences(projectId, [video]); const job = reviews()[0];
    core.updateJob(job.id, { status: "needs-human", errorCode: "OFFICIAL_DIRECTORY_INVALID" });
    if (kind === "target") core.updateProject(projectId, { platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=other" });
    else fs.writeFileSync(job.references[0].filePath, "different snapshot");
    core.addReferences(projectId, [video]);
    expect(core.getJob(job.id)).toMatchObject({ status: "needs-human", retryCount: 0 }); expect(reviews()).toHaveLength(1);
    expect(core.listJobEvents(job.id).some(event => event.code === "VIDEO_REFERENCE_METADATA_PREFLIGHT_RESUMED")).toBe(false);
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
