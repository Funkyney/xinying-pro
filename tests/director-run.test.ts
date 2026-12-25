import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runDirectorManifest } from "../src/cli/director-run";
import { createAppPaths } from "../src/core/paths";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import type { DirectorManifest } from "../src/shared/contracts";

describe("director run", () => {
  const temporaryDirectories: string[] = [];

  afterEach(() => {
    temporaryDirectories.splice(0).forEach((directory) => fs.rmSync(directory, { recursive: true, force: true }));
  });

  it("returns once every take is confirmed as running without exposing prompt snapshots", async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-director-run-test-"));
    temporaryDirectories.push(directory);
    const database = new XinyingDatabase(createAppPaths(directory).databasePath);
    const service = new XinyingService(database, createAppPaths(directory));
    const project = service.createProject({
      name: "极速提交",
      prompt: "占位",
      mode: "text-to-video",
      platformWorkspaceId: "workspace-team",
      platformProjectId: "platform-project",
      platformUrl: "https://blueaivideo.com/avpAgent?projectId=platform-project&sessionId=test-session",
    });
    const manifest: DirectorManifest = {
      version: 1,
      projectId: project.id,
      prompt: "一段很长但不应出现在命令回传中的提示词",
      count: 2,
      replaceMaterials: true,
      settings: { mode: "text-to-video" },
      materials: [],
    };
    const ensureAppReady = vi.fn(async () => ({ ready: true }));

    const result = await runDirectorManifest(service, manifest, {
      timeoutMs: 10_000,
      ensureAppReady,
      sleep: async () => {
        service.listJobs().filter((job) => job.kind === "generation").forEach((job, index) => {
          service.updateJob(job.id, {
            status: "running",
            platformTaskId: `chat:platform-project:test-session:${index}`,
            progressLabel: "已在心影生成中",
          });
        });
      },
    });

    expect(ensureAppReady).toHaveBeenCalledOnce();
    expect(result.successBoundary).toBe("heart-generating");
    expect(result.batch.jobs.map((job) => job.status)).toEqual(["running", "running"]);
    expect(JSON.stringify(result)).not.toContain(manifest.prompt);
    database.close();
  });

  it("reuses an existing running batch when Codex repeats the same request id", async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-director-run-idempotency-test-"));
    temporaryDirectories.push(directory);
    const paths = createAppPaths(directory);
    const database = new XinyingDatabase(paths.databasePath);
    const service = new XinyingService(database, paths);
    const project = service.createProject({
      name: "请求去重",
      prompt: "占位",
      mode: "text-to-video",
      platformWorkspaceId: "workspace-team",
      platformProjectId: "platform-project",
      platformUrl: "https://blueaivideo.com/avpAgent?projectId=platform-project&sessionId=test-session",
    });
    const manifest: DirectorManifest = {
      version: 1,
      projectId: project.id,
      prompt: "固定机位",
      count: 1,
      replaceMaterials: true,
      settings: { mode: "text-to-video" },
      materials: [],
    };
    const options = {
      requestId: "codex-same-request",
      timeoutMs: 10_000,
      ensureAppReady: async () => ({ ready: true }),
      onProgress: vi.fn(),
      sleep: async () => {
        service.listJobsByKind("generation").forEach((job) => service.updateJob(job.id, {
          status: "running",
          platformTaskId: "chat:platform-project:test-session:0",
        }));
      },
    };

    const first = await runDirectorManifest(service, manifest, options);
    const second = await runDirectorManifest(service, manifest, options);

    expect(first.deduplicated).toBe(false);
    expect(second.deduplicated).toBe(true);
    expect(second.batch.jobs[0].id).toBe(first.batch.jobs[0].id);
    expect(service.listJobsByKind("generation")).toHaveLength(1);
    expect(options.onProgress.mock.calls.filter(([stage]) => stage === "submitting")).toHaveLength(2);
    database.close();
  });

  it("rolls back an unowned generation batch before queue observers can see it when the ownership commit fails", async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-director-run-owner-rollback-"));
    temporaryDirectories.push(directory);
    const paths = createAppPaths(directory), database = new XinyingDatabase(paths.databasePath), service = new XinyingService(database, paths);
    const project = service.createProject({ name: "原子授权入队", prompt: "占位", mode: "text-to-video", platformWorkspaceId: "workspace-team",
      platformProjectId: "platform-project", platformUrl: "https://blueaivideo.com/avpAgent?projectId=platform-project&sessionId=test-session" });
    const manifest: DirectorManifest = { version: 1, projectId: project.id, prompt: "固定机位", count: 1, replaceMaterials: true,
      settings: { mode: "text-to-video" }, materials: [] };
    const observed = vi.fn(), unsubscribe = service.onJobsChanged(observed), sleep = vi.fn(async () => undefined);
    const ownership = vi.fn(() => {
      expect(database.db.inTransaction).toBe(true);
      expect(service.listJobsByKind("generation")).toHaveLength(1);
      throw Error("Synthetic ownership persistence failure");
    });
    try {
      await expect(runDirectorManifest(service, manifest, { requestId: "atomic-owner-failure", timeoutMs: 2_000,
        ensureAppReady: async () => ({ ready: true }), sleep, preparationTransaction: prepare => database.transaction(prepare),
        onProgress: (stage) => { if (stage === "submitting") ownership(); },
      })).rejects.toThrow("Synthetic ownership persistence failure");
      await Promise.resolve();
      expect(ownership).toHaveBeenCalledOnce(); expect(sleep).not.toHaveBeenCalled();
      expect(service.listJobsByKind("generation")).toHaveLength(0);
      expect(service.generationBatchForRequest("atomic-owner-failure")).toBeNull();
      expect(observed).not.toHaveBeenCalled();
    } finally { unsubscribe(); database.close(); }
  });

  it("resumes an interrupted authorization and continues through generation without user intervention", async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-director-run-recovery-test-"));
    temporaryDirectories.push(directory);
    const paths = createAppPaths(directory);
    const database = new XinyingDatabase(paths.databasePath);
    const service = new XinyingService(database, paths);
    const personPath = path.join(directory, "person.png");
    fs.writeFileSync(personPath, "person");
    const project = service.createProject({
      name: "授权自动恢复",
      autoPortraitAudit: false,
      prompt: "@图1 向镜头挥手",
      mode: "reference-to-video",
      platformWorkspaceId: "workspace-team",
      platformProjectId: "platform-project",
      platformUrl: "https://blueaivideo.com/avpAgent?projectId=platform-project&sessionId=test-session",
    });
    const manifest: DirectorManifest = {
      version: 1,
      projectId: project.id,
      prompt: "@图1 向镜头挥手",
      count: 1,
      replaceMaterials: true,
      settings: { mode: "reference-to-video" },
      materials: [{ kind: "file", path: personPath, role: "character", containsPerson: true }],
    };
    const preparation = service.prepareDirectorRun(manifest);
    const interrupted = service.authorizeReference(preparation.authorizationReferenceIds[0], project.id, true);
    service.updateJob(interrupted.id, { status: "needs-human", requiresHumanReason: "心影未关闭虚拟人像提交表单" });

    const result = await runDirectorManifest(service, manifest, {
      timeoutMs: 10_000,
      ensureAppReady: async () => ({ ready: true }),
      sleep: async () => {
        const review = service.getJob(interrupted.id);
        if (review.status === "queued") {
          const portrait = service.getPortrait(review.portraitId!);
          service.approvePortraitFromPlatform(portrait.id, {
            id: "platform-person",
            displayName: portrait.displayName,
            previewUrl: "https://blueaivideo.com/platform-person.png",
            platformAssetId: "platform-person",
            workspaceId: "workspace-team",
            mediaKind: "image",
            sortOrder: 0,
            deleteSortOrder: 0,
            canDelete: true,
            available: true,
            lastSeenAt: new Date().toISOString(),
          }, "审核通过");
          service.updateJob(review.id, { status: "completed", completedAt: new Date().toISOString() });
        }
        service.listJobsByKind("generation").forEach((job) => service.updateJob(job.id, {
          status: "running",
          platformTaskId: "chat:platform-project:test-session:0",
        }));
      },
    });

    expect(result.successBoundary).toBe("heart-generating");
    expect(service.getJob(interrupted.id)).toMatchObject({ status: "completed", retryCount: 1 });
    expect(service.listJobEvents(interrupted.id).some((event) => event.code === "DIRECTOR_AUTO_RESUMED")).toBe(true);
    database.close();
  });
  it.each(["registration", "upload"])("does not resume or rewrite an earlier unknown %s while preparing a new batch", async kind => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-director-review-owner-")); temporaryDirectories.push(directory);
    const paths = createAppPaths(directory), database = new XinyingDatabase(paths.databasePath), service = new XinyingService(database, paths);
    try {
      const source = path.join(directory, "person.mp4"); fs.writeFileSync(source, "synthetic portrait video");
      const project = service.createProject({ name: "原审核保护", platformWorkspaceId: "team", platformProjectId: "catalog",
        platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=original" });
      const manifest: DirectorManifest = { version: 1, projectId: project.id, prompt: "@视频1 人物", count: 1, replaceMaterials: true,
        materials: [{ kind: "file", path: source, containsPerson: true }] };
      const prepared = service.prepareDirectorRun(manifest), review = service.authorizeReference(prepared.authorizationReferenceIds[0], project.id, true);
      service.recordJobExecutionState(review.id, kind === "registration" ? { officialPortraitAttempt: { state: "sending", materialId: 101 } }
        : { officialUploadPending: { returnedMaterialId: 101 } }, { status: "needs-human", errorCode: "OFFICIAL_MCP_REJECTED", errorMessage: "original rejection",
          ...(kind === "registration" ? { platformTaskId: `official-portrait-pending:${review.id}` } : {}) });
      const before = service.getJob(review.id), events = service.listJobEvents(review.id), resume = vi.spyOn(service, "resumeJob");
      await expect(runDirectorManifest(service, manifest, { requestId: "new-independent-batch", timeoutMs: 1000, ensureAppReady: async () => ({ ready: true }) }))
        .rejects.toMatchObject({ code: "DIRECTOR_AUTHORIZATION_BLOCKED", message: expect.stringContaining(review.id) });
      expect(resume).not.toHaveBeenCalled(); expect(service.getJob(review.id)).toEqual(before); expect(service.listJobEvents(review.id)).toEqual(events);
      expect(service.listJobsByKind("generation")).toEqual([]);
      expect(() => service.resumeJob(review.id)).toThrow(kind === "registration" ? "正式审核回执" : "上传回执待核实");
      expect(service.getJob(review.id)).toEqual(before);
      // An unrelated, separately approved generation is not globally blocked.
      await runDirectorManifest(service, { ...manifest, prompt: "无人风景", materials: [], settings: { mode: "text-to-video" } }, {
        requestId: "unrelated-clean-batch", timeoutMs: 1000, ensureAppReady: async () => ({ ready: true }),
        sleep: async () => { for (const pending of service.listJobsByKind("generation")) service.updateJob(pending.id, { status: "running", platformTaskId: "chat:remote:original:0" }); },
      });
      expect(service.listJobsByKind("generation")).toHaveLength(1); expect(service.getJob(review.id)).toEqual(before);
    } finally { database.close(); }
  });

  it("shares an in-flight request before preparation and rejects a conflicting count", async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-director-single-flight-"));
    temporaryDirectories.push(directory);
    const paths = createAppPaths(directory), database = new XinyingDatabase(paths.databasePath);
    const service = new XinyingService(database, paths);
    const project = service.createProject({ name: "并发请求", mode: "text-to-video", platformProjectId: "remote", platformWorkspaceId: "space", platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=s" });
    const manifest: DirectorManifest = { version: 1, projectId: project.id, prompt: "固定镜头", count: 1, replaceMaterials: true, materials: [] };
    let ready!: () => void;
    const ensureAppReady = vi.fn(() => new Promise<void>(resolve => { ready = resolve; }));
    const prepare = vi.spyOn(service, "prepareDirectorRun");
    const options = { requestId: "one-click", timeoutMs: 10_000, ensureAppReady, sleep: async () => {
      service.listJobsByKind("generation").forEach(job => service.updateJob(job.id, { status: "running", platformTaskId: "chat:remote:s:0" }));
    } };
    try {
      const first = runDirectorManifest(service, manifest, options);
      const second = runDirectorManifest(service, manifest, options);
      expect(first).toBe(second);
      await expect(runDirectorManifest(service, manifest, { ...options, count: 2 })).rejects.toMatchObject({ code: "DIRECTOR_RUN_KEY_CONFLICT" });
      await expect(runDirectorManifest(service, { ...manifest, prompt: "不同提示词，不能复用同一个请求" }, options)).rejects.toMatchObject({ code: "DIRECTOR_RUN_KEY_CONFLICT" });
      ready();
      const [a, b] = await Promise.all([first, second]);
      expect(a.batch.jobs).toEqual(b.batch.jobs);
      expect(ensureAppReady).toHaveBeenCalledOnce(); expect(prepare).toHaveBeenCalledOnce();
      expect(service.listJobsByKind("generation")).toHaveLength(1);
    } finally { database.close(); }
  });
});
