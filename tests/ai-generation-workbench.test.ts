import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import { AiGenerationPlanService } from "../src/main/ai/generation-plan";
import { projectGenerationTarget } from "../src/main/ai/generation-target";
import { projectDraft } from "../src/shared/project-draft";
import { referenceMaterialKey } from "../src/shared/material-order";

describe("local immutable workbench backup / human restore", () => {
  let root: string; let db: XinyingDatabase; let core: XinyingService; let store: AiStore;
  let workspace: AiWorkspaceService; let plans: AiGenerationPlanService; let id: string; let projectId: string;
  const codec = { available: () => false, encrypt: (value: string) => value, decrypt: (value: string) => value };
  const source = (name: string, text = name) => { const file = path.join(root, name); fs.writeFileSync(file, text); return file; };
  const applied = (extension = ".png") => {
    core.addReferences(projectId, [source(`old-a${extension}`), source(`old-b${extension}`)]);
    const references = core.listReferences(projectId); core.updateProject(projectId, { materialOrder: [...references].reverse().map(item => referenceMaterialKey(item.id)) });
    const before = core.getProject(projectId);
    const plan = plans.save(id, { prompt: "  新方案\n@图1 新图\n", count: 3, materials: [{ kind: "file", path: source("new.png") }], settings: { aspectRatio: "9:16", videoFormat: "mov" } }, 0);
    const result = plans.apply(id, plan.revision, true);
    return { before, references: references.slice().reverse().map((item, position) => ({ ...item, position })), ...result };
  };
  const copyPath = (backupId: string) => {
    const row = store.generationWorkbenchBackup(id, backupId); const copy = row.value.mediaCopies![0];
    return path.join(core.paths.dataDir, "ai-workbench-backups", backupId, copy.fileName);
  };
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-workbench-"));
    const paths = createAppPaths(path.join(root, "data")); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    projectId = core.createProject({ name: "原项目", prompt: "  原提示词\n不改空格。\n", platformWorkspaceId: "space", platformProjectId: "catalog", platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=official-session", videoFormat: "mp4", aspectRatio: "16:9" }).id;
    store = new AiStore(db, codec); id = store.create(projectId).conversation.id;
    workspace = new AiWorkspaceService(store, db); workspace.grant(id, { root, mode: "read-only", cloudAnalysis: false, platformUpload: false });
    plans = new AiGenerationPlanService(store, workspace, core);
  });
  afterEach(() => {
    vi.restoreAllMocks(); db.close();
    if (path.dirname(root) === os.tmpdir() && path.basename(root).startsWith("xinying-workbench-")) fs.rmSync(root, { recursive: true, force: true });
  });
  it("restores exact draft/order/identities from immutable copies after retained originals disappear, without source/cloud/upload permission", () => {
    const result = applied(); const manifest = store.generationPlan(id)!.manifest;
    for (const reference of result.references) fs.unlinkSync(reference.filePath);
    fs.unlinkSync(path.join(root, "old-a.png")); fs.unlinkSync(path.join(root, "old-b.png")); workspace.revoke(id);
    core.updateProject(projectId, { name: "项目已改名", description: "保留当前说明" });
    const submit = vi.spyOn(core, "submitGeneration"); const preview = plans.workbench.preview(id, result.backupId);
    expect(preview.issues).toEqual([]); expect(preview.project.prompt).toBe(result.before.prompt);
    const restored = plans.workbench.restore(id, result.backupId, preview.token, true);
    expect(projectDraft(restored.project)).toEqual({ ...projectDraft(result.before), name: "项目已改名", description: "保留当前说明" });
    expect(core.listReferences(projectId).map(({ filePath: _path, ...reference }) => reference)).toEqual(result.references.map(({ filePath: _path, ...reference }) => reference));
    for (const reference of core.listReferences(projectId)) expect(fs.readFileSync(reference.filePath, "utf8")).toBe(reference.name);
    expect(restored.plan.manifest).toEqual(manifest); expect(restored.plan.revision).toBe(3); expect(restored.plan.workbenchRestoredAt).toBeTruthy();
    expect(submit).not.toHaveBeenCalled(); expect(core.listJobs()).toHaveLength(0); expect(restored.submitted).toBe(false);
    expect(() => plans.assertCurrent(id, 3)).toThrow("重新保存方案");
    expect(store.generationWorkbenchBackup(id, restored.backupId).value.reason).toBe("before-restore");
  });
  it("backs up and restores WebP originals with the exact order, MIME and content after replacing the workbench", () => {
    const result = applied(".webp"), originalBytes = result.references.map(reference => fs.readFileSync(reference.filePath));
    for (const reference of result.references) fs.unlinkSync(reference.filePath);
    workspace.revoke(id);
    const preview = plans.workbench.preview(id, result.backupId);
    expect(preview.issues).toEqual([]);
    const restored = plans.workbench.restore(id, result.backupId, preview.token, true);
    expect(projectDraft(restored.project)).toEqual(projectDraft(result.before));
    const references = core.listReferences(projectId);
    expect(references.map(reference => reference.id)).toEqual(result.references.map(reference => reference.id));
    expect(references.map(reference => reference.mimeType)).toEqual(["image/webp", "image/webp"]);
    expect(references.map(reference => fs.readFileSync(reference.filePath))).toEqual(originalBytes);
    expect(core.listJobs()).toEqual([]);
  });
  it("can undo a restore again, retains the proposal, and requires a newly saved plan before re-applying", () => {
    const result = applied(); const after = projectDraft(core.getProject(projectId));
    const first = plans.workbench.restore(id, result.backupId, plans.workbench.preview(id, result.backupId).token, true);
    const second = plans.workbench.restore(id, first.backupId, plans.workbench.preview(id, first.backupId).token, true);
    expect(projectDraft(second.project)).toEqual(after); expect(core.listJobs()).toHaveLength(0);
    const saved = plans.save(id, { prompt: result.plan.manifest.prompt, count: 3, materials: [], settings: { mode: "text-to-video" } }, second.plan.revision);
    expect(saved.workbenchRestoredAt).toBeUndefined(); expect(saved.referenceReview).toBeDefined();
    expect(() => plans.assertCurrent(id, saved.revision)).toThrow("引用");
    const reviewed = plans.confirmReferences(id, saved.revision); expect(plans.assertCurrent(id, reviewed.revision)).toEqual(reviewed);
  });
  it("commits ordered handoff receipts with draft changes and rejects a delayed save from an older editor", () => {
    const result = applied();
    expect(result.project.studioHandoff).toEqual({ id: result.backupId, backupId: result.backupId, kind: "plan", sequence: 1, count: 3 });
    const restored = plans.workbench.restore(id, result.backupId, plans.workbench.preview(id, result.backupId).token, true);
    expect(restored.project.studioHandoff).toEqual({ id: restored.backupId, backupId: restored.backupId, restoredBackupId: result.backupId, kind: "restore", sequence: 2 });
    expect(core.studioHandoffs(projectId, 0)).toEqual({ head: 2, items: [result.project.studioHandoff, restored.project.studioHandoff] });
    expect(core.studioHandoffs(projectId, 1).items).toEqual([restored.project.studioHandoff]);
    expect(() => core.updateProject(projectId, { prompt: "旧窗口回写" }, { studioHandoffId: null })).toThrow("延迟保存已停止");
    expect(() => core.updateProject(projectId, { prompt: "旧方案回写" }, { studioHandoffId: result.backupId })).toThrow("延迟保存已停止");
    expect(core.getProject(projectId).prompt).toBe(result.before.prompt);
    expect(core.updateProject(projectId, { prompt: "恢复之后的新编辑" }, { studioHandoffId: restored.backupId }).prompt).toBe("恢复之后的新编辑");
    const reopened = new XinyingService(db, core.paths);
    expect(reopened.studioHandoffs(projectId, 0).items).toHaveLength(2);
    expect(() => reopened.studioHandoffs(projectId, -1)).toThrow("游标无效");
    expect(() => reopened.studioHandoffs(projectId, 3)).toThrow("游标无效");
  });
  it("pages handoffs by project and never rewinds the head when a known submission is observed again", () => {
    const result = applied(); const input = { id: result.backupId, backupId: result.backupId, kind: "plan" as const, count: 3 };
    for (let index = 0; index < 52; index++) { const key = randomUUID(); core.recordStudioHandoff(projectId, { id: key, backupId: key, kind: "plan", count: 1 }); }
    expect(core.studioHandoffs(projectId, 0).items).toHaveLength(50); expect(core.studioHandoffs(projectId, 50).items).toHaveLength(3);
    const head = core.getProject(projectId).studioHandoff; core.recordStudioHandoff(projectId, input);
    expect(core.getProject(projectId).studioHandoff).toEqual(head);
    const other = core.createProject({ name: "另一个项目" }); expect(core.studioHandoffs(other.id, 0)).toEqual({ head: 0, items: [] });
    expect(() => core.recordStudioHandoff(other.id, input)).toThrow("编号冲突");
  });
  it.each(["draft", "plan", "target"])("rejects a stale preview after %s changes, without a backup or partial write", change => {
    const result = applied(); const preview = plans.workbench.preview(id, result.backupId);
    if (change === "draft") core.updateProject(projectId, { prompt: "之后的输入" });
    if (change === "plan") plans.save(id, { prompt: "之后的方案", count: 1, materials: [] }, 2);
    if (change === "target") store.update(id, { targetRevision: 1 });
    const before = core.getProject(projectId); const references = core.listReferences(projectId);
    expect(() => plans.workbench.restore(id, result.backupId, preview.token, true)).toThrow("已变化");
    expect(core.getProject(projectId)).toEqual(before); expect(core.listReferences(projectId)).toEqual(references);
    expect(plans.workbench.list(id).items).toHaveLength(1);
  });
  it("never switches back to an old project/session in order to recover", () => {
    const result = applied(); core.updateProject(projectId, { platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=other" });
    const preview = plans.workbench.preview(id, result.backupId); expect(preview.issues.join()).toContain("不会切换会话");
    expect(() => plans.workbench.restore(id, result.backupId, preview.token, true)).toThrow("会话已变化");
    expect(core.getProject(projectId).platformUrl).toContain("sessionId=other");
  });
  it.each(["missing", "changed", "link"])("refuses a %s immutable copy and never restores just the remaining material", kind => {
    const result = applied(); const file = copyPath(result.backupId); const before = core.getProject(projectId);
    if (kind === "changed") fs.writeFileSync(file, "changed bytes");
    else { fs.unlinkSync(file); if (kind === "link") fs.linkSync(source("outside.png", "old-b.png"), file); }
    // A hard link has identical bytes, unlike a symlink, and is safe to read.
    if (kind === "link") {
      fs.unlinkSync(file); const linkedDirectory = path.join(root, "linked"); fs.mkdirSync(linkedDirectory);
      const row = store.generationWorkbenchBackup(id, result.backupId); fs.writeFileSync(path.join(linkedDirectory, row.value.mediaCopies![0].fileName), "old-b.png");
      const directory = path.dirname(file); for (const name of fs.readdirSync(directory)) fs.unlinkSync(path.join(directory, name)); fs.rmdirSync(directory);
      fs.symlinkSync(linkedDirectory, directory, "junction");
    }
    const preview = plans.workbench.preview(id, result.backupId); expect(preview.issues.length).toBeGreaterThan(0);
    expect(() => plans.workbench.restore(id, result.backupId, preview.token, true)).toThrow();
    expect(core.getProject(projectId)).toEqual(before); expect(core.listReferences(projectId)).toHaveLength(1);
  });
  it("rejects old backups with a file path outside the owned project directory before reading it", () => {
    const result = applied(); const value = store.generationWorkbenchBackup(id, result.backupId).value;
    const outside = source("private.png"); delete value.mediaCopies; value.references[0].filePath = outside;
    const backupId = store.backupGenerationWorkbench(id, value);
    expect(plans.workbench.preview(id, backupId).issues.join()).toContain("超出 Pro 私有目录");
    expect(fs.readFileSync(outside, "utf8")).toBe("private.png");
  });
  it("supports intact legacy snapshots but fails clearly if their retained originals no longer match", () => {
    const result = applied(); const value = store.generationWorkbenchBackup(id, result.backupId).value; delete value.mediaCopies;
    const backupId = store.backupGenerationWorkbench(id, value);
    expect(plans.workbench.preview(id, backupId).issues).toEqual([]);
    fs.writeFileSync(value.references[0].filePath, "modified retained copy");
    expect(plans.workbench.preview(id, backupId).issues.length).toBe(1);
  });
  it("scopes history, previews and pagination to their AI conversation and persists across reopening", () => {
    const result = applied(); const second = store.create(projectId).conversation.id;
    expect(plans.workbench.list(second).items).toEqual([]);
    expect(() => plans.workbench.preview(second, result.backupId)).toThrow("不属于");
    expect(() => plans.workbench.list(second, result.backupId)).toThrow("不属于");
    for (let i = 0; i < 31; i++) store.backupGenerationWorkbench(id, { project: core.getProject(projectId), references: [] });
    const restarted = new AiGenerationPlanService(new AiStore(db, codec), workspace, core);
    const first = restarted.workbench.list(id); expect(first.items).toHaveLength(30); expect(first.nextCursor).toBeTruthy();
    const next = restarted.workbench.list(id, first.nextCursor!); expect(next.items).toHaveLength(2); expect(next.items[1].id).toBe(result.backupId); expect(next.nextCursor).toBeNull();
  });
  it.each(["queued", "submitting", "needs-login", "needs-human"] as const)("blocks restoration while a %s job can still mutate the workbench", status => {
    const result = applied(); const job = core.submitGeneration(projectId, true); core.updateJob(job.id, { status });
    const preview = plans.workbench.preview(id, result.backupId); expect(preview.issues.join()).toContain("待处理");
    expect(() => plans.workbench.restore(id, result.backupId, preview.token, true)).toThrow("待处理"); expect(core.listJobs()).toHaveLength(1);
  });
  it("preserves accepted generation jobs and receipts when only the local draft is restored", () => {
    const result = applied(); const job = core.submitGeneration(projectId, true); core.updateJob(job.id, { status: "running", platformTaskId: "official:accepted-receipt" });
    const original = core.getJob(job.id); const preview = plans.workbench.preview(id, result.backupId);
    expect(preview.issues).toEqual([]); plans.workbench.restore(id, result.backupId, preview.token, true);
    expect(core.getJob(job.id)).toEqual(original); expect(core.listJobs()).toHaveLength(1);
  });
  it("rejects pending/unknown batch records and late shutdown before restoring", () => {
    const result = applied();
    const submission = { id: randomUUID(), conversationId: id, planId: result.plan.id, planRevision: result.plan.revision, target: projectGenerationTarget(core.getProject(projectId)), status: "attention" };
    store.createSubmission(submission as any, result.plan);
    expect(plans.workbench.preview(id, result.backupId).issues.join()).toContain("回执待核对");
    plans.workbench.close(); expect(() => plans.workbench.preview(id, result.backupId)).toThrow("正在退出");
  });
  it("revalidates idle state at restore time even after a good preview", () => {
    const result = applied(); const assertIdle = vi.fn(); plans = new AiGenerationPlanService(store, workspace, core, assertIdle);
    const preview = plans.workbench.preview(id, result.backupId); assertIdle.mockImplementation(() => { throw Error("请先停止 AI 回复"); });
    expect(() => plans.workbench.restore(id, result.backupId, preview.token, true)).toThrow("停止 AI");
  });
  it("rolls back reference/project/plan changes on DB failure and keeps old files intact", () => {
    const result = applied(); const before = core.getProject(projectId); const references = core.listReferences(projectId); const plan = store.generationPlan(id);
    const preview = plans.workbench.preview(id, result.backupId);
    vi.spyOn(store, "saveGenerationPlan").mockImplementation(() => { throw Error("fixture commit failure"); });
    expect(() => plans.workbench.restore(id, result.backupId, preview.token, true)).toThrow("fixture commit failure");
    expect(core.getProject(projectId)).toEqual(before); expect(core.listReferences(projectId)).toEqual(references); expect(store.generationPlan(id)).toEqual(plan);
    references.forEach(reference => expect(fs.existsSync(reference.filePath)).toBe(true)); expect(plans.workbench.list(id).items).toHaveLength(1);
    expect(fs.readdirSync(path.join(core.paths.dataDir, "ai-workbench-backups"))).toEqual([result.backupId]);
    expect(core.studioHandoffs(projectId, 0)).toEqual({ head: 1, items: [result.project.studioHandoff] });
  });
  it("requires explicit confirmation and invalidates repeated restore tokens", () => {
    const result = applied(); const preview = plans.workbench.preview(id, result.backupId);
    expect(() => plans.workbench.restore(id, result.backupId, preview.token, false as true)).toThrow("先确认");
    plans.workbench.restore(id, result.backupId, preview.token, true);
    expect(() => plans.workbench.restore(id, result.backupId, preview.token, true)).toThrow("已变化"); expect(plans.workbench.list(id).items).toHaveLength(2);
  });
  it("recovers a deleted shared-library item's bytes without silently resurrecting the library entry", () => {
    const result = applied(); const sharedId = result.references[0].sourceSharedMediaId!;
    db.db.prepare("DELETE FROM shared_media_assets WHERE id = ?").run(sharedId);
    const preview = plans.workbench.preview(id, result.backupId); expect(preview.issues).toEqual([]); expect(preview.warnings?.join()).toContain("不重新添加共享库");
    plans.workbench.restore(id, result.backupId, preview.token, true);
    expect(core.listReferences(projectId).find(reference => reference.id === result.references[0].id)?.sourceSharedMediaId).toBeNull();
    expect(db.rows.sharedMediaAsset(sharedId)).toBeUndefined();
    expect(fs.readFileSync(core.listReferences(projectId)[0].filePath, "utf8")).toBe("old-b.png");
  });
  it("restores mixed audio/video/image/portrait ordering verbatim without reauthorizing or querying the portrait catalog", () => {
    const portrait = core.syncPlatformPortraits([{ id: "portrait-fixture", displayName: "原人像", previewUrl: "https://blueai-video-global.bluemediacdn.com/fixture.png", platformAssetId: "fixture", mediaKind: "image", available: true, lastSeenAt: "2026-11-27T00:00:00.000Z" }])[0];
    const references = core.addReferences(projectId, [source("image.png"), source("sound.wav"), source("person.mp4")]);
    const order = [referenceMaterialKey(references[1].id), `portrait:${portrait.id}`, referenceMaterialKey(references[0].id), referenceMaterialKey(references[2].id)];
    core.updateProject(projectId, { portraitIds: [portrait.id], materialOrder: order });
    const plan = plans.save(id, { prompt: "新文案", count: 1, materials: [] }, 0); const result = plans.apply(id, plan.revision, true);
    core.syncPlatformPortraits([]);
    const validatePortraits = vi.spyOn(core, "listPlatformPortraits"); const preview = plans.workbench.preview(id, result.backupId);
    const restored = plans.workbench.restore(id, result.backupId, preview.token, true);
    expect(restored.project.materialOrder).toEqual(order); expect(restored.project.portraitIds).toEqual([portrait.id]);
    expect(core.listReferences(projectId).map(reference => reference.mimeType)).toEqual(["audio/wav", "image/png", "video/mp4"]);
    expect(preview.warnings?.join()).toContain("不重新授权"); expect(validatePortraits).not.toHaveBeenCalled(); expect(core.listJobs()).toHaveLength(0);
  });
  it("restores historical re-edit binding and cloud material order as draft metadata without downloading it", () => {
    const historySource = { remoteProjectId: "remote", sessionId: "official-session", eventId: "9981", prompt: "历史原词", materials: [{ key: "cloud-image", name: "官方原素材", kind: "image" as const, previewUrl: null, label: "@图1" }], materialOrder: ["history:cloud-image"] };
    core.updateProject(projectId, { prompt: "历史编辑中的文案", historySource });
    const plan = plans.save(id, { prompt: "新文案", count: 1, materials: [] }, 0); const result = plans.apply(id, plan.revision, true);
    expect(core.getProject(projectId).historySource).toBeNull();
    const preview = plans.workbench.preview(id, result.backupId);
    const restored = plans.workbench.restore(id, result.backupId, preview.token, true);
    expect(restored.project.historySource).toEqual(historySource); expect(restored.project.prompt).toBe("历史编辑中的文案"); expect(core.listJobs()).toHaveLength(0);
  });
});
