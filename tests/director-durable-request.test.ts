import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runDirectorManifest } from "../src/cli/director-run";
import { createAppPaths } from "../src/core/paths";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import type { DirectorManifest } from "../src/shared/contracts";
import { directorManifestDigest } from "../src/core/director-batch";
import { manualSnapshotDigest } from "../src/core/generation-snapshot";

describe("director retry observes original immutable batch before all preparation", () => {
  let root: string, db: XinyingDatabase, core: XinyingService, manifest: DirectorManifest;
  const options = () => ({ requestId: "one-user-generation", timeoutMs: 2000, ensureAppReady: vi.fn(async () => ({ ready: true })),
    sleep: async () => { for (const job of core.listJobsByKind("generation")) core.updateJob(job.id, { status: "running", platformTaskId: `chat:remote:session:${job.parameters.takeNumber}` }); } });
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-director-durable-")); const paths = createAppPaths(path.join(root, "data"));
    db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    const project = core.createProject({ name: "稳定批次", prompt: "草稿", mode: "reference-to-video", platformProjectId: "catalog", platformWorkspaceId: "team",
      platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=session" });
    const file = path.join(root, "image.png"); fs.writeFileSync(file, "reference-content");
    manifest = { version: 1, projectId: project.id, prompt: "@图1 固定机位", count: 2, replaceMaterials: true,
      settings: { mode: "reference-to-video", autoPortraitAudit: true }, materials: [{ kind: "file", path: file }] };
  });
  afterEach(() => { vi.restoreAllMocks(); db.close(); expect(path.dirname(root)).toBe(fs.realpathSync(os.tmpdir())); expect(path.basename(root)).toMatch(/^xinying-director-durable-/); fs.rmSync(root, { recursive: true, force: true }); });
  it("reopens SQLite, removes sources, changes workbench, then returns original jobs without readiness/routing/preparation/authorization", async () => {
    const first = await runDirectorManifest(core, manifest, options()), paths = core.paths;
    db.close(); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    fs.unlinkSync(manifest.materials[0].kind === "file" ? manifest.materials[0].path : "invalid");
    core.updateProject(manifest.projectId, { prompt: "后来的草稿不应被覆盖", duration: 8 });
    const before = core.getProject(manifest.projectId), prepare = vi.spyOn(core, "prepareDirectorRun"), authorize = vi.spyOn(core, "authorizeReference"), config = options();
    const second = await runDirectorManifest(core, manifest, config);
    expect(second).toMatchObject({ deduplicated: true, successBoundary: "heart-generating", batch: first.batch, mapping: first.mapping, authorization: first.authorization });
    expect(config.ensureAppReady).not.toHaveBeenCalled(); expect(prepare).not.toHaveBeenCalled(); expect(authorize).not.toHaveBeenCalled();
    expect(core.getProject(manifest.projectId)).toEqual(before); expect(core.listJobsByKind("generation")).toHaveLength(2);
  });
  it.each(["prompt", "count", "order", "settings"])("rejects sequential same-key %s drift before touching the workbench", async drift => {
    await runDirectorManifest(core, manifest, options());
    const changed = structuredClone(manifest);
    if (drift === "prompt") changed.prompt = "新提示词";
    if (drift === "count") changed.count = 1;
    if (drift === "order") changed.materials = [];
    if (drift === "settings") changed.settings!.duration = 8;
    const prepare = vi.spyOn(core, "prepareDirectorRun"), config = options();
    await expect(runDirectorManifest(core, changed, config)).rejects.toMatchObject({ code: "DIRECTOR_RUN_KEY_CONFLICT" });
    expect(prepare).not.toHaveBeenCalled(); expect(config.ensureAppReady).not.toHaveBeenCalled(); expect(core.listJobsByKind("generation")).toHaveLength(2);
  });
  it("does not mistake JSON object property order for a new plan", async () => {
    const first = await runDirectorManifest(core, manifest, options());
    const reordered = { ...manifest, settings: { autoPortraitAudit: true, mode: "reference-to-video" as const } };
    expect((await runDirectorManifest(core, reordered, options())).batch).toEqual(first.batch);
  });
  it("blocks an entirely deleted batch before preparation instead of recreating it", async () => {
    await runDirectorManifest(core, manifest, options()); db.db.prepare("DELETE FROM jobs").run();
    const prepare = vi.spyOn(core, "prepareDirectorRun"), config = options();
    await expect(runDirectorManifest(core, manifest, config)).rejects.toMatchObject({ code: "GENERATION_BATCH_UNAVAILABLE" });
    expect(prepare).not.toHaveBeenCalled(); expect(config.ensureAppReady).not.toHaveBeenCalled(); expect(core.listJobs()).toHaveLength(0);
  });
  it("rejects prepared snapshot drift during file copy without orphan jobs or copies", async () => {
    const copy = fs.promises.copyFile.bind(fs.promises);
    vi.spyOn(fs.promises, "copyFile").mockImplementation(async (...args) => {
      await copy(...args);
      if (String(args[0]).startsWith(core.paths.assetsDir + path.sep)) core.updateProject(manifest.projectId, { prompt: "其他进程写入" });
    });
    await expect(runDirectorManifest(core, manifest, options())).rejects.toMatchObject({ code: "DIRECTOR_SNAPSHOT_CHANGED" });
    expect(core.listJobsByKind("generation")).toHaveLength(0); expect(fs.readdirSync(core.paths.jobSnapshotsDir)).toEqual([]);
  });
  it("binds the original request before readiness and rejects changed input after SQLite reopen, even with no queued batch", async () => {
    const first = { ...options(), ensureAppReady: vi.fn(async () => ({ ready: false })) };
    await expect(runDirectorManifest(core, manifest, first)).rejects.toMatchObject({ code: "APP_NOT_READY" });
    expect(core.listJobs()).toHaveLength(0);
    const paths = core.paths; db.close(); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    const config = options(), prepare = vi.spyOn(core, "prepareDirectorRun");
    await expect(runDirectorManifest(core, { ...manifest, prompt: "中断后换成的另一份提示词" }, config)).rejects.toMatchObject({ code: "DIRECTOR_RUN_KEY_CONFLICT" });
    expect(config.ensureAppReady).not.toHaveBeenCalled(); expect(prepare).not.toHaveBeenCalled(); expect(core.listJobs()).toHaveLength(0);
    const result = await runDirectorManifest(core, manifest, config);
    expect(result).toMatchObject({ successBoundary: "heart-generating", batch: { count: 2 } });
    expect(core.listJobsByKind("generation")).toHaveLength(2);
  });
  it("binds the first in-flight input across separate SQLite handles before preparation", async () => {
    const otherDb = new XinyingDatabase(core.paths.databasePath), other = new XinyingService(otherDb, core.paths);
    let release!: (value: { ready: boolean }) => void;
    const first = runDirectorManifest(core, manifest, { ...options(), ensureAppReady: () => new Promise<{ ready: boolean }>(resolve => { release = resolve; }) });
    try {
      const config = options();
      await expect(runDirectorManifest(other, { ...manifest, count: 1 }, config)).rejects.toMatchObject({ code: "DIRECTOR_RUN_KEY_CONFLICT" });
      expect(config.ensureAppReady).not.toHaveBeenCalled(); expect(core.listJobs()).toHaveLength(0);
    } finally { release({ ready: true }); try { await first; } finally { otherDb.close(); } }
    expect(core.listJobsByKind("generation")).toHaveLength(2);
  });
  it("keeps input immutable while awaiting readiness, rather than submitting later caller edits", async () => {
    const original = structuredClone(manifest);
    let release!: (value: { ready: boolean }) => void;
    const first = runDirectorManifest(core, manifest, { ...options(), ensureAppReady: () => new Promise<{ ready: boolean }>(resolve => { release = resolve; }) });
    manifest.prompt = "等待时被调用者改动"; manifest.count = 1; manifest.materials = [];
    release({ ready: true });
    const submitted = await first;
    expect(submitted.batch.count).toBe(2);
    expect(core.listJobsByKind("generation").map(job => job.promptSnapshot)).toEqual([original.prompt, original.prompt]);
    expect(core.listJobsByKind("generation").every(job => job.references.length === 1)).toBe(true);
    expect((await runDirectorManifest(core, original, options())).batch).toEqual(submitted.batch);
  });
  it.each([true, false])("rechecks another handle's accepted original batch after readiness=%s without preparing over a later draft", async ready => {
    const otherDb = new XinyingDatabase(core.paths.databasePath), other = new XinyingService(otherDb, core.paths);
    let release!: (value: { ready: boolean }) => void;
    const first = runDirectorManifest(core, manifest, { ...options(), ensureAppReady: () => new Promise<{ ready: boolean }>(resolve => { release = resolve; }) });
    try {
      const winner = await runDirectorManifest(other, manifest, options());
      other.updateProject(manifest.projectId, { prompt: "另一入口已经提交，后来手工编辑的草稿", duration: 8 });
      const before = core.getProject(manifest.projectId), prepare = vi.spyOn(core, "prepareDirectorRun");
      release({ ready });
      const observed = await first;
      expect(observed.batch).toEqual(winner.batch); expect(observed.deduplicated).toBe(true);
      expect(prepare).not.toHaveBeenCalled(); expect(core.getProject(manifest.projectId)).toEqual(before);
      expect(core.listJobsByKind("generation")).toHaveLength(2);
    } finally { release({ ready: true }); try { await first; } finally { otherDb.close(); } }
  });
  it("rechecks the original batch under the writer lock when another handle wins immediately before prepare", async () => {
    const otherDb = new XinyingDatabase(core.paths.databasePath), other = new XinyingService(otherDb, core.paths);
    const prepare = core.prepareDirectorRun.bind(core), onPrepared = vi.fn();
    let winnerIds: string[] = [], laterPrompt = "";
    try {
      vi.spyOn(core, "prepareDirectorRun").mockImplementationOnce((...args) => {
        const prepared = other.prepareDirectorRun(manifest);
        const winner = other.submitGenerationBatch(manifest.projectId, manifest.count, "one-user-generation", manifest.execution, {
          inputDigest: directorManifestDigest(manifest, manifest.count), snapshotDigest: manualSnapshotDigest(prepared.preview),
          summary: { materialRouting: null, authorization: { required: 0, reused: 0, jobs: [] },
            mapping: { materialCount: prepared.materialCount, orderedLabels: prepared.preview.orderedLabels } },
        });
        winnerIds = winner.jobs.map(job => job.id);
        for (const job of winner.jobs) other.updateJob(job.id, { status: "running", platformTaskId: `chat:remote:session:${job.parameters.takeNumber}` });
        laterPrompt = "在最后一瞬间提交后编辑的草稿"; other.updateProject(manifest.projectId, { prompt: laterPrompt });
        return prepare(...args);
      });
      const result = await runDirectorManifest(core, manifest, { ...options(), onPrepared });
      expect(result.batch.jobs.map(job => job.id)).toEqual(winnerIds); expect(result.deduplicated).toBe(true);
      expect(onPrepared).not.toHaveBeenCalled(); expect(core.getProject(manifest.projectId).prompt).toBe(laterPrompt);
      expect(core.listJobsByKind("generation")).toHaveLength(2);
    } finally { otherDb.close(); }
  });
});
