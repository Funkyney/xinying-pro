import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createAppPaths } from "../src/core/paths";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";

describe("lightweight task identities", () => {
  let directory: string, db: XinyingDatabase, core: XinyingService, projectId: string;
  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-job-identity-"));
    const paths = createAppPaths(directory); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    projectId = core.createProject({ name: "同一个项目", prompt: "很长的提示词".repeat(3000), mode: "image-generation", modelName: "Nanobanana 2.1 稳定版", resolution: "2K",
      platformWorkspaceId: "team", platformProjectId: "project", platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=session" }).id;
  });
  afterEach(() => { db.close(); fs.rmSync(directory, { recursive: true, force: true }); });
  const aiKey = "ai-plan:11111111-1111-4111-8111-111111111111";
  it("keeps type, method, model and origin while omitting all heavy or private snapshots", () => {
    const job = core.submitGenerationBatch(projectId, 1, aiKey).jobs[0];
    core.recordJobExecutionState(job.id, { officialAttempt: { private: "DO_NOT_INCLUDE" } });
    const full = core.getJob(job.id), [summary] = core.listJobSummaries();
    expect(summary).toMatchObject({ promptSnapshot: "", parameters: {}, references: [], presentation: {
      category: "image", method: "text-to-image", origin: "ai-director", modelName: "Nanobanana 2.1 稳定版",
    } });
    expect(summary.presentation).toEqual(full.presentation);
    expect(JSON.stringify(summary)).not.toContain("DO_NOT_INCLUDE");
    expect(JSON.stringify(summary).length).toBeLessThan(1800);
  });
  it("freezes the source and mode, independently of later project edits and restarts", () => {
    const image = core.submitGeneration(projectId);
    core.updateProject(projectId, { mode: "text-to-video", modelName: "Seedance 2.5 全能参考", resolution: "1080p" });
    const video = core.submitGenerationBatch(projectId, 1, "external-generation").jobs[0];
    const paths = core.paths; db.close(); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    expect(core.getJob(image.id).presentation).toMatchObject({ category: "image", origin: "workbench" });
    expect(core.getJob(video.id).presentation).toMatchObject({ category: "video", origin: "automation" });
    expect(() => core.recordJobExecutionState(image.id, { taskOrigin: "ai-director" })).toThrow("不能修改");
    for (const item of core.listJobSummaries()) expect(item.presentation).toEqual(core.getJob(item.id).presentation);
  });
  it("distinguishes a manual workbench request from the CLI submission route", () => {
    const { snapshotDigest } = core.previewManualSubmission(projectId);
    const workbench = core.submitManualGeneration(projectId, 1, { requestId: "11111111-1111-4111-8111-111111111111", snapshotDigest });
    const automatic = core.submitManualGeneration(projectId, 1, { requestId: "22222222-2222-4222-8222-222222222222", snapshotDigest }, "automation");
    expect(workbench.jobs[0].presentation?.origin).toBe("workbench");
    expect(automatic.jobs[0].presentation?.origin).toBe("automation");
    expect(core.submitManualGeneration(projectId, 1, { requestId: "22222222-2222-4222-8222-222222222222", snapshotDigest }).jobs[0].id).toBe(automatic.jobs[0].id);
    expect(core.getJob(automatic.jobs[0].id).presentation?.origin).toBe("automation");
  });
  it.each([
    [{ mode: "image-generation", directorRunKey: aiKey }, "image", "text-to-image", "ai-director"],
    [{ mode: "image-generation", materialOrder: ["cloud:original"], conversationHistorySource: { secret: "DO_NOT_INCLUDE" } }, "image", "image-to-image", "reuse-edit"],
    [{ mode: "reference-to-video", manualSubmissionRequestId: "manual", conversationHistorySource: {} }, "video", "reference-to-video", "reuse-edit"],
    [{ mode: "image-generation", reuseResultId: "result" }, "image", "text-to-image", "reuse-edit"],
    [{ modelName: "Nanobanana 2.1 稳定版" }, "image", "text-to-image", "unknown"],
    [{ mode: "text-to-video", manualSubmissionRequestId: "manual" }, "video", "text-to-video", "workbench"],
    [{ mode: "reference-to-video", draftUpgrade: { secret: "DO_NOT_INCLUDE" } }, "draft-upgrade", "draft-upgrade", "draft-upgrade"],
    [{}, "unknown", "unknown", "unknown"],
    [{ modelName: { private: "DO_NOT_INCLUDE" }, taskOrigin: false, directorRunKey: ["DO_NOT_INCLUDE"] }, "unknown", "unknown", "unknown"],
    [{ mode: { private: "DO_NOT_INCLUDE" }, modelName: "Nanobanana 2.1 稳定版" }, "unknown", "unknown", "unknown"],
  ])("reads legacy evidence without rewriting it %#", (parameters, category, method, origin) => {
    const job = core.submitGeneration(projectId);
    db.db.prepare("UPDATE jobs SET parameters_json = ? WHERE id = ?").run(JSON.stringify(parameters), job.id);
    const before = db.db.prepare("SELECT parameters_json, updated_at FROM jobs WHERE id = ?").get(job.id);
    const changes = db.db.prepare("SELECT total_changes() AS n").get();
    const [summary] = core.listJobSummaries();
    expect(summary.presentation).toMatchObject({ category, method, origin });
    expect(summary.presentation).toEqual(core.getJob(job.id).presentation);
    expect(JSON.stringify(summary)).not.toContain("DO_NOT_INCLUDE");
    expect(db.db.prepare("SELECT parameters_json, updated_at FROM jobs WHERE id = ?").get(job.id)).toEqual(before);
    expect(db.db.prepare("SELECT total_changes() AS n").get()).toEqual(changes);
  });
  it("labels an upgrade as post-processing and keeps its durable deduplication", () => {
    const job = core.enqueueDraftUpgrade(projectId, "draft-upgrade:original", "原样片", { draftUpgrade: { sourceTaskId: 71 }, modelName: "Seedance 2.5 全能参考" });
    expect(job.presentation).toMatchObject({ category: "draft-upgrade", origin: "draft-upgrade" });
    expect(core.enqueueDraftUpgrade(projectId, "draft-upgrade:original", "原样片", {}).id).toBe(job.id);
  });
  it("restores upgrade source/progress in lightweight dashboard reads after a database reopen without exposing private execution fields", () => {
    const task = core.enqueueDraftUpgrade(projectId, "draft-upgrade:progress", "原样片提示词不应进入摘要", { draftUpgrade: {
      sourceTaskId: 100, resolution: "4k", remoteProjectId: "remote", actor: "DO_NOT_INCLUDE", engineId: "DO_NOT_INCLUDE" } });
    core.updateJob(task.id, { status: "running", progress: 37 });
    const paths = core.paths; db.close(); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    const summary = core.listJobSummaries().find(job => job.id === task.id)!;
    expect(summary).toMatchObject({ status: "running", progress: 37, parameters: {}, promptSnapshot: "", presentation: {
      draftUpgrade: { sourceTaskId: 100, resolution: "4k", remoteProjectId: "remote" } } });
    expect(summary.presentation).toEqual(core.getJob(task.id).presentation); expect(JSON.stringify(summary)).not.toContain("DO_NOT_INCLUDE");
    expect(JSON.stringify(summary)).not.toContain("原样片提示词");
    core.updateJob(task.id, { status: "completed", progress: 100 });
    expect(core.listJobSummaries().find(job => job.id === task.id)?.status).toBe("completed");
  });
});
