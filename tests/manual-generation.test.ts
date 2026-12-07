import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import type { ManualGenerationRequest, ProjectInput } from "../src/shared/contracts";

describe("durable manual submission intent and immutable approval", () => {
  let directory: string, database: XinyingDatabase, service: XinyingService;
  let paths: ReturnType<typeof createAppPaths>, projectId: string;
  const create = (input: Partial<ProjectInput> = {}) => service.createProject({ name: "手动方案", mode: "text-to-video", prompt: "海浪", modelName: "Seedance 2.5 全能参考",
    platformWorkspaceId: "team", platformProjectId: "catalog", platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=session", ...input });
  const request = (): ManualGenerationRequest => ({ requestId: crypto.randomUUID(), snapshotDigest: service.previewManualSubmission(projectId).snapshotDigest });
  const snapshotDirectories = () => fs.readdirSync(paths.jobSnapshotsDir).sort();
  function withReferences() {
    service.updateProject(projectId, { mode: "reference-to-video", prompt: "@图1 @图2" });
    const files = ["one.png", "two.png"].map(name => { const file = path.join(directory, name); fs.writeFileSync(file, name); return file; });
    return service.addReferences(projectId, files);
  }
  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-manual-intent-"));
    paths = createAppPaths(path.join(directory, "data")); database = new XinyingDatabase(paths.databasePath); service = new XinyingService(database, paths);
    projectId = create().id;
  });
  afterEach(() => {
    vi.restoreAllMocks(); database.close();
    expect(path.dirname(directory)).toBe(fs.realpathSync(os.tmpdir())); expect(path.basename(directory)).toMatch(/^xinying-manual-intent-/);
    fs.rmSync(directory, { recursive: true, force: true });
  });
  it("returns a stable digest unaffected by status, timestamps or presentation metadata", () => {
    const preview = service.previewManualSubmission(projectId);
    expect(preview.snapshotDigest).toMatch(/^[a-f0-9]{64}$/);
    service.updateProject(projectId, { name: "改个标题", description: "本地说明" });
    database.db.prepare("UPDATE projects SET status='completed', updated_at=? WHERE id=?").run(new Date().toISOString(), projectId);
    expect(service.previewManualSubmission(projectId).snapshotDigest).toBe(preview.snapshotDigest);
  });
  it.each([
    { prompt: "新动作" }, { duration: 8 }, { resolution: "1080p" }, { aspectRatio: "9:16" }, { audioEnabled: false },
    { networkEnabled: false }, { autoPortraitAudit: false }, { promptOptimizer: true }, { draftMode: true }, { smartBalance: true },
    { videoFormat: "mov" }, { inspiration: { camera: "pan" } }, { modelName: "Seedance 2.0 全能参考", mode: "reference-to-video" },
    { platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=other" }, { platformWorkspaceId: "other-team" }, { platformProjectId: "other-project" },
  ] as Partial<ProjectInput>[])("blocks stale approval when an effective field changes: %j", patch => {
    const original = request(); service.updateProject(projectId, patch);
    expect(() => service.submitManualGeneration(projectId, 1, original)).toThrow(/自预览后已变化/);
    expect(service.listJobs()).toHaveLength(0); expect(service.manualSubmissionState(projectId, 1, original)).toEqual({ state: "not-found" });
  });
  it("freezes arbitrary file order and rejects pre-submit reorder/replacement/role changes", () => {
    const references = withReferences(), original = request();
    service.reorderReferences(projectId, references.map(item => item.id).reverse());
    expect(() => service.submitManualGeneration(projectId, 1, original)).toThrow(/自预览后已变化/);
    const next = request(); service.updateReferenceRole(references[0].id, "scene");
    expect(() => service.submitManualGeneration(projectId, 1, next)).toThrow(/自预览后已变化/);
    const beforeReplacement = request(), replacement = path.join(directory, "replacement.png"); fs.writeFileSync(replacement, "replacement-content");
    service.replaceReference(references[0].id, replacement);
    expect(() => service.submitManualGeneration(projectId, 1, beforeReplacement)).toThrow(/自预览后已变化/);
    const final = request(), batch = service.submitManualGeneration(projectId, 2, final);
    expect(batch.jobs).toHaveLength(2); expect(batch.deduplicated).toBe(false);
    expect(batch.jobs[0].parameters.materialOrder).toEqual(service.previewSubmission(projectId).project.materialOrder);
    expect(batch.jobs[0].references.map(item => item.sha256)).toEqual(service.listReferences(projectId).map(item => item.sha256));
  });
  it("returns the original batch after true SQLite reopen, draft edits, and deleted source files", () => {
    withReferences(); const intent = request(); const first = service.submitManualGeneration(projectId, 2, intent);
    service.updateJob(first.jobs[0].id, { status: "running", platformTaskId: "official:12345" });
    const dirs = snapshotDirectories();
    database.close(); database = new XinyingDatabase(paths.databasePath); service = new XinyingService(database, paths);
    service.updateProject(projectId, { prompt: "后来写的提示词", duration: 8 });
    for (const reference of service.listReferences(projectId)) fs.unlinkSync(reference.filePath);
    const replay = service.submitManualGeneration(projectId, 2, intent);
    expect(replay).toMatchObject({ batchId: first.batchId, deduplicated: true, count: 2 });
    expect(replay.jobs.map(job => job.id)).toEqual(first.jobs.map(job => job.id));
    expect(replay.jobs[0].platformTaskId).toBe("official:12345"); expect(service.listJobs()).toHaveLength(2);
    expect(snapshotDirectories()).toEqual(dirs);
  });
  it("allows a fresh explicit batch but rejects reusing a key for another project, digest or count", () => {
    const original = request(), batch = service.submitManualGeneration(projectId, 1, original);
    expect(() => service.submitManualGeneration(projectId, 2, original)).toThrow(/标识已用于不同/);
    expect(() => service.submitManualGeneration(create().id, 1, original)).toThrow(/标识已用于不同/);
    expect(() => service.submitManualGeneration(projectId, 1, { ...original, snapshotDigest: "b".repeat(64) })).toThrow(/标识已用于不同/);
    expect(service.submitManualGeneration(projectId, 1, request()).batchId).not.toBe(batch.batchId);
    expect(service.listJobs()).toHaveLength(2);
  });
  it("derives inherited execution ownership from the approved preview, never an earlier independent project read", () => {
    const original = request(), getProject = service.getProject.bind(service);
    // Simulate another local process changing provenance between independent
    // reads. The preview/approval has no local-conversation execution policy.
    vi.spyOn(service, "getProject").mockImplementationOnce(id => ({ ...getProject(id), generationExecution: {
      conversationScope: "pro-local", webCompatibility: "new-owned-session",
    } }));
    // The first project read is itself the approved preview read. A changed
    // policy there must invalidate approval rather than queue a different one.
    expect(() => service.submitManualGeneration(projectId, 1, original)).toThrow(/自预览后已变化/);
    expect(service.listJobs()).toHaveLength(0);
  });
  it.each([undefined, null, {}, { requestId: "old-key", snapshotDigest: "a".repeat(64) },
    { requestId: crypto.randomUUID(), snapshotDigest: "not-a-digest" }, { requestId: crypto.randomUUID(), snapshotDigest: "a".repeat(64), confirm: true }])("fails closed for invalid request %j", input => {
    expect(() => service.submitManualGeneration(projectId, 1, input as ManualGenerationRequest)).toThrow(/标识或方案校验无效/);
    expect(service.listJobs()).toHaveLength(0);
  });
  it.each([0, 21, 1.5, NaN, "1"])("rejects invalid count %j before creating anything", count => {
    expect(() => service.submitManualGeneration(projectId, count as number, request())).toThrow(); expect(service.listJobs()).toHaveLength(0);
  });
  it("rechecks the approval in the queue transaction after file copy, without orphan snapshots", () => {
    withReferences(); const original = request(), copy = fs.copyFileSync;
    let changed = false;
    vi.spyOn(fs, "copyFileSync").mockImplementation((...args) => {
      copy(...args); if (!changed) { changed = true; service.updateProject(projectId, { prompt: "复制期间发生编辑" }); }
    });
    expect(() => service.submitManualGeneration(projectId, 1, original)).toThrow(/自预览后已变化/);
    expect(service.listJobs()).toHaveLength(0); expect(snapshotDirectories()).toEqual([]);
  });
  it("a second SQLite connection can win the race; the first returns that exact batch and removes only its unused snapshots", () => {
    withReferences(); const original = request(), copy = fs.copyFileSync;
    const otherDb = new XinyingDatabase(paths.databasePath), otherService = new XinyingService(otherDb, paths);
    let submitted = false, winner: ReturnType<XinyingService["submitManualGeneration"]>;
    try {
      vi.spyOn(fs, "copyFileSync").mockImplementation((...args) => {
        copy(...args); if (!submitted) { submitted = true; winner = otherService.submitManualGeneration(projectId, 1, original); }
      });
      const replay = service.submitManualGeneration(projectId, 1, original);
      expect(replay.batchId).toBe(winner!.batchId); expect(replay.deduplicated).toBe(true); expect(service.listJobs()).toHaveLength(1);
      expect(snapshotDirectories()).toEqual([winner!.jobs[0].id]);
    } finally { otherDb.close(); }
  });
  it("atomic abandonment prevents an already delayed submission from creating a batch", () => {
    withReferences(); const original = request(), copy = fs.copyFileSync;
    let abandoned = false;
    vi.spyOn(fs, "copyFileSync").mockImplementation((...args) => {
      copy(...args); if (!abandoned) { abandoned = true; expect(service.abandonManualSubmission(projectId, 1, original)).toEqual({ state: "abandoned" }); }
    });
    expect(() => service.submitManualGeneration(projectId, 1, original)).toThrow(/请求已取消/);
    expect(service.listJobs()).toHaveLength(0); expect(snapshotDirectories()).toEqual([]);
    expect(() => service.submitManualGeneration(projectId, 1, original)).toThrow(/请求已取消/);
  });
  it("never cancels a queued batch while attempting to abandon an apparently missing IPC response", () => {
    const original = request(), batch = service.submitManualGeneration(projectId, 1, original);
    expect(service.abandonManualSubmission(projectId, 1, original)).toMatchObject({ state: "queued", batch: { batchId: batch.batchId } });
    expect(service.getJob(batch.jobs[0].id).status).toBe("queued");
  });
  it("rolls back queue+ledger together and cleans snapshots if persisting the durable receipt fails", () => {
    withReferences(); const original = request(), notifications: unknown[] = [];
    service.onJobsChanged(value => notifications.push(value));
    database.db.exec(`CREATE TRIGGER fail_manual_receipt BEFORE INSERT ON settings WHEN NEW.key LIKE 'manual_generation_request_v1:%' BEGIN SELECT RAISE(ABORT, 'synthetic receipt failure'); END`);
    expect(() => service.submitManualGeneration(projectId, 1, original)).toThrow("synthetic receipt failure");
    expect(service.listJobs()).toHaveLength(0); expect(snapshotDirectories()).toEqual([]); expect(notifications).toEqual([]);
    expect(service.manualSubmissionState(projectId, 1, original)).toEqual({ state: "not-found" });
    database.db.exec("DROP TRIGGER fail_manual_receipt");
    expect(service.submitManualGeneration(projectId, 1, original).jobs).toHaveLength(1);
  });
  it("a failure after commit is recoverable without creating another batch", () => {
    const original = request(); vi.spyOn(service, "addJobEvent").mockImplementationOnce(() => { throw Error("synthetic IPC failure after commit"); });
    expect(() => service.submitManualGeneration(projectId, 1, original)).toThrow("synthetic IPC failure after commit");
    expect(service.manualSubmissionState(projectId, 1, original).state).toBe("queued");
    expect(service.submitManualGeneration(projectId, 1, original).deduplicated).toBe(true); expect(service.listJobs()).toHaveLength(1);
  });
  it.each(["job", "project", "corrupt", "extra-job"])("never treats %s receipt damage/deletion as permission to generate again", action => {
    const original = request(), first = service.submitManualGeneration(projectId, 1, original);
    if (action === "job") database.db.prepare("DELETE FROM jobs WHERE id=?").run(first.jobs[0].id);
    if (action === "project") database.db.prepare("DELETE FROM projects WHERE id=?").run(projectId);
    if (action === "corrupt") database.db.prepare("UPDATE settings SET value_json='invalid' WHERE key=?").run(`manual_generation_request_v1:${original.requestId}`);
    if (action === "extra-job") {
      const other = service.submitGeneration(projectId);
      database.db.prepare("UPDATE jobs SET parameters_json=? WHERE id=?").run(JSON.stringify({ ...other.parameters, batchId: first.batchId }), other.id);
    }
    expect(() => service.submitManualGeneration(projectId, 1, original)).toThrow(/不能确认回执/);
    expect(database.db.prepare("SELECT 1 FROM settings WHERE key=?").get(`manual_generation_request_v1:${original.requestId}`)).toBeTruthy();
  });
  it("stores no raw prompt, paths or tokens in the durable request ledger", () => {
    const original = request(); service.submitManualGeneration(projectId, 1, original);
    const row = database.db.prepare("SELECT value_json FROM settings WHERE key=?").get(`manual_generation_request_v1:${original.requestId}`) as { value_json: string };
    expect(row.value_json).not.toContain("海浪"); expect(row.value_json).not.toContain(directory);
    expect(Object.keys(JSON.parse(row.value_json)).sort()).toEqual(["batchId", "count", "jobIds", "projectId", "requestId", "snapshotDigest", "state", "version"]);
  });
});
