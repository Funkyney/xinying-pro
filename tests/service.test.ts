import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Sqlite from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAppPaths } from "../src/core/paths";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { referenceMaterialKey } from "../src/shared/material-order";
import type { DirectorManifest } from "../src/shared/contracts";
import { DEFAULT_XINYING_MODEL, modelProfile, replaceDynamicModelProfiles } from "../src/shared/model-profiles";

describe("XinyingService", () => {
  let tempDir: string;
  let database: XinyingDatabase;
  let service: XinyingService;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-director-test-"));
    const paths = createAppPaths(tempDir);
    database = new XinyingDatabase(paths.databasePath);
    service = new XinyingService(database, paths);
    const createProject = service.createProject.bind(service);
    service.createProject = (input) => createProject({
      platformWorkspaceId: "workspace-team",
      platformProjectId: "platform-project",
      platformUrl: "https://blueaivideo.com/avpAgent?projectId=platform-project&sessionId=test-session",
      ...input,
    });
  });

  afterEach(() => {
    replaceDynamicModelProfiles(null, []);
    vi.unstubAllGlobals();
    database.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  function fixture(name: string, content: string): string {
    const filePath = path.join(tempDir, name);
    fs.writeFileSync(filePath, content);
    return filePath;
  }

  it("creates and updates a project", () => {
    const project = service.createProject({ name: "产品广告" });
    expect(project.mode).toBe("reference-to-video");
    expect(project.modelName).toBe("Seedance 2.5 全能参考");
    expect(project.resolution).toBe("auto");
    const platformUrl = "https://blueaivideo.com/avpAgent?projectId=test-project&sessionId=test-session";
    const updated = service.updateProject(project.id, { prompt: "镜头缓慢推近", aspectRatio: "9:16", platformUrl });
    expect(updated.prompt).toBe("镜头缓慢推近");
    expect(updated.aspectRatio).toBe("9:16");
    expect(updated.platformUrl).toContain("sessionId=test-session");
  });

  it("saves a history draft without submitting, reuses only cloud materials on explicit submission, and clears it on session change", () => {
    const project = service.createProject({ name: "历史编辑", prompt: "本地草稿" });
    const [local] = service.addReferences(project.id, [fixture("old.png", "local")]);
    const source = { remoteProjectId: "platform-project", sessionId: "test-session", eventId: "123", prompt: "原提示词",
      materials: [{ key: "image:0", kind: "image" as const, name: "官网原图", previewUrl: "https://example.com/ref.png", label: "@图1" }] };
    service.updateProject(project.id, { historySource: source, prompt: "@图1 新动作", resolution: "1080p" });
    expect(service.listJobs()).toHaveLength(0);
    expect(service.getProject(project.id).historySource).toEqual(source);
    const preview = service.previewSubmission(project.id);
    expect(preview.ready).toBe(true); expect(preview.references).toEqual([]);
    expect(preview.orderedLabels).toEqual(["@图1 · 官网原素材 · 官网原图"]);
    const batch = service.submitGenerationBatch(project.id, 2);
    expect(batch.jobs).toHaveLength(2);
    expect(batch.jobs[0].parameters).toMatchObject({ conversationHistorySource: source, reuseUnknownMaterials: true });
    expect(batch.jobs[0].references).toEqual([]);
    expect(service.listReferences(project.id)[0].id).toBe(local.id);
    expect(fs.existsSync(local.filePath)).toBe(true);
    service.prepareDirectorRun({ version: 1, projectId: project.id, prompt: "新任务的本地图片", replaceMaterials: true, count: 1,
      materials: [{ kind: "file", path: fixture("fresh.png", "fresh"), containsPerson: false }] });
    expect(service.getProject(project.id).historySource).toBeNull();
    service.updateProject(project.id, { historySource: source });
    service.updateProject(project.id, { platformUrl: "https://blueaivideo.com/agentlab?projectId=platform-project&sessionId=next-session" });
    expect(service.getProject(project.id).historySource).toBeNull();
    expect(() => service.updateProject(project.id, { historySource: source })).toThrow(/不属于当前/);
  });

  it("snapshots only explicitly edited history references, preserving hidden originals and cloud order", () => {
    const project = service.createProject({ name: "可编辑历史", prompt: "原草稿" });
    const [hidden, added] = service.addReferences(project.id, [fixture("hidden.png", "old"), fixture("new.png", "new")]);
    const source = { remoteProjectId: "platform-project", sessionId: "test-session", eventId: "123", prompt: "原提示词",
      materials: [0, 1].map((i) => ({ key: `image:${i}`, kind: "image" as const, name: `云端${i}`, previewUrl: `https://example.com/${i}.png`, label: `@图${i + 1}` })),
      materialOrder: ["history:image:1", referenceMaterialKey(added.id), "history:image:0"] };
    service.updateProject(project.id, { historySource: source, prompt: "@图1 @图2 @图3", resolution: "1080p" });
    const preview = service.previewSubmission(project.id);
    expect(preview.ready).toBe(true);
    expect(preview.references.map((item) => item.id)).toEqual([added.id]);
    expect(preview.orderedLabels.map((label) => label.split(" · ").at(-1))).toEqual(["云端1", "new.png", "云端0"]);
    const generated = service.submitGenerationBatch(project.id, 2);
    expect(generated.jobs[0].references.map((item) => item.id)).toEqual([added.id]);
    expect(generated.jobs[0].parameters.materialOrder).toEqual(source.materialOrder);
    expect(fs.existsSync(hidden.filePath)).toBe(true);
    expect(service.getProject(project.id).historySource?.materials).toEqual(source.materials);
  });

  it("selects an already imported file again without duplicating or losing its history selection", () => {
    const project = service.createProject({ name: "重新选择已上传素材" });
    const first = fixture("first.png", "first"), second = fixture("second.png", "second");
    const originals = service.addReferences(project.id, [first, second]);
    expect(service.selectHistoryReferences(project.id, [second, first, second]).map((item) => item.id)).toEqual([originals[1].id, originals[0].id]);
    expect(service.listReferences(project.id)).toHaveLength(2);
    expect(fs.existsSync(first)).toBe(true);
  });

  it("blocks deleted, duplicate and missing history selections rather than reverting to old cloud references", () => {
    const project = service.createProject({ name: "历史校验", prompt: "@图1", resolution: "1080p" });
    const source = { remoteProjectId: "platform-project", sessionId: "test-session", eventId: "123", prompt: "原提示词", materials: [{ key: "image:0", kind: "image" as const, name: "云端", previewUrl: null, label: "@图1" }] };
    for (const materialOrder of [[], ["reference:missing"], ["history:image:0", "history:image:0"]]) {
      service.updateProject(project.id, { historySource: { ...source, materialOrder } });
      expect(service.previewSubmission(project.id).ready).toBe(false);
      expect(() => service.submitGeneration(project.id)).toThrow(/尚未达到/);
    }
    expect(service.listJobs()).toHaveLength(0);
  });

  it("caches exact-file person inspection results and never downgrades a known person", () => {
    const project = service.createProject({ name: "人物检查缓存", autoPortraitAudit: false });
    const person = fixture("cached-person.png", "person-image-bytes");
    expect(service.mediaAnalysisCache([person])[0]).toMatchObject({
      hit: false,
      containsPerson: null,
      mediaKind: "image",
    });

    const manifest: DirectorManifest = {
      version: 1,
      projectId: project.id,
      prompt: "@图1中的人物看向镜头",
      count: 1,
      replaceMaterials: true,
      materials: [{ kind: "file", path: person, role: "character", containsPerson: true }],
    };
    service.prepareDirectorRun(manifest);

    expect(service.mediaAnalysisCache([person])[0]).toMatchObject({ hit: true, containsPerson: true });
    expect(() => service.validateDirectorRun({
      ...manifest,
      materials: [{ kind: "file", path: person, role: "scene", containsPerson: false }],
    })).toThrow(/不能降级为普通参考素材/);
  });

  it("loads lightweight job summaries for the dashboard and fetches details on demand", () => {
    const project = service.createProject({
      name: "轻量任务列表",
      prompt: "长提示词".repeat(5_000),
      mode: "text-to-video",
    });
    const queued = service.submitGeneration(project.id);

    const [summary] = service.listJobSummaries();
    expect(summary).toMatchObject({ id: queued.id, promptSnapshot: "", parameters: {}, references: [] });
    expect(service.getJob(queued.id).promptSnapshot.length).toBeGreaterThan(10_000);
  });

  it("builds a deduplicated shared image, video, and audio library", () => {
    const image = fixture("library-image.png", "image-bytes");
    const duplicateImage = fixture("same-image.png", "image-bytes");
    const video = fixture("library-video.mp4", "video-bytes");
    const audio = fixture("library-audio.mp3", "audio-bytes");

    const library = service.addSharedMedia([image, duplicateImage, video, audio]);
    expect(library).toHaveLength(3);
    expect(library.map((asset) => asset.mediaKind).sort()).toEqual(["audio", "image", "video"]);
    expect(library.every((asset) => asset.filePath.startsWith(service.paths.sharedMediaDir))).toBe(true);
    expect(library.every((asset) => fs.existsSync(asset.filePath))).toBe(true);
  });

  it("preserves WebP originals across manual import, history selection, replacement and shared-library reuse", () => {
    const source = fixture("person.WEBP", "webp-original-bytes"), replacement = fixture("scene.webp", "replacement-webp-bytes");
    const project = service.createProject({ name: "WebP素材", prompt: "@图1 保持人物与场景", autoPortraitAudit: true });
    const [reference] = service.addReferences(project.id, [source]);
    expect(reference).toMatchObject({ mimeType: "image/webp", name: "person.WEBP" });
    expect(fs.readFileSync(reference.filePath)).toEqual(fs.readFileSync(source));
    expect(service.selectHistoryReferences(project.id, [source]).map(item => item.id)).toEqual([reference.id]);
    expect(service.mediaAnalysisCache([source])[0]).toMatchObject({ mimeType: "image/webp", mediaKind: "image" });
    const [shared] = service.listSharedMedia();
    const secondProject = service.createProject({ name: "共享WebP", prompt: "@图1", autoPortraitAudit: true });
    const [reused] = service.addSharedMediaToProject(secondProject.id, shared.id);
    expect(reused.mimeType).toBe("image/webp"); expect(fs.readFileSync(reused.filePath)).toEqual(fs.readFileSync(source));
    const replaced = service.replaceReference(reference.id, replacement);
    expect(replaced.mimeType).toBe("image/webp"); expect(replaced.position).toBe(reference.position);
    expect(fs.readFileSync(replaced.filePath)).toEqual(fs.readFileSync(replacement));
    expect(service.batchReplaceReferences(project.id, [source])[0].mimeType).toBe("image/webp");
    const preview = service.previewSubmission(project.id);
    expect(preview.ready).toBe(true); expect(preview.references[0].mimeType).toBe("image/webp");
    expect(fs.readFileSync(source, "utf8")).toBe("webp-original-bytes"); expect(service.listJobs()).toEqual([]);
  });

  it("reuses shared media across projects without coupling project copies to the library master", () => {
    const source = fixture("shared-product.png", "shared-product-image");
    const [shared] = service.addSharedMedia([source]);
    const firstProject = service.createProject({ name: "共享素材项目一" });
    const secondProject = service.createProject({ name: "共享素材项目二" });

    const firstReferences = service.addSharedMediaToProject(firstProject.id, shared.id);
    const secondReferences = service.addSharedMediaToProject(secondProject.id, shared.id);
    expect(firstReferences[0].sourceSharedMediaId).toBe(shared.id);
    expect(secondReferences[0].sourceSharedMediaId).toBe(shared.id);
    expect(firstReferences[0].filePath).not.toBe(secondReferences[0].filePath);
    expect(firstReferences[0].filePath).not.toBe(shared.filePath);
    expect(service.addSharedMediaToProject(firstProject.id, shared.id)).toHaveLength(1);

    service.removeSharedMedia(shared.id);
    expect(service.listSharedMedia()).toEqual([]);
    expect(fs.existsSync(firstReferences[0].filePath)).toBe(true);
    expect(fs.existsSync(secondReferences[0].filePath)).toBe(true);
    expect(service.listReferences(firstProject.id)[0].sourceSharedMediaId).toBeNull();
    expect(service.listReferences(secondProject.id)[0].sourceSharedMediaId).toBeNull();
  });

  it("automatically publishes direct project uploads and removes only the selected project copy", () => {
    const source = fixture("direct-audio.wav", "audio-reference");
    const project = service.createProject({ name: "直接上传同步共享库" });
    const [reference] = service.addReferences(project.id, [source]);
    const [shared] = service.listSharedMedia();
    expect(shared.name).toBe("direct-audio.wav");
    expect(reference.sourceSharedMediaId).toBe(shared.id);

    expect(service.removeSharedMediaFromProject(project.id, shared.id)).toEqual([]);
    expect(service.listSharedMedia()).toHaveLength(1);
    expect(fs.existsSync(shared.filePath)).toBe(true);
  });

  it("backfills existing unlinked project references into the shared library on startup", () => {
    const project = service.createProject({ name: "旧素材回填" });
    const [reference] = service.addReferences(project.id, [fixture("legacy-scene.png", "legacy-scene")]);
    const [oldShared] = service.listSharedMedia();
    service.removeSharedMedia(oldShared.id);
    expect(service.listReferences(project.id)[0].sourceSharedMediaId).toBeNull();
    database.db.prepare("DELETE FROM settings WHERE key = 'shared_media_library_migration_v1'").run();

    database.close();
    const paths = createAppPaths(tempDir);
    database = new XinyingDatabase(paths.databasePath);
    service = new XinyingService(database, paths);
    const [backfilled] = service.listSharedMedia();
    expect(backfilled.name).toBe("legacy-scene.png");
    expect(service.listReferences(project.id)[0]).toMatchObject({ id: reference.id, sourceSharedMediaId: backfilled.id });

    service.removeSharedMedia(backfilled.id);
    database.close();
    database = new XinyingDatabase(paths.databasePath);
    service = new XinyingService(database, paths);
    expect(service.listSharedMedia()).toEqual([]);
    expect(service.listReferences(project.id)[0].sourceSharedMediaId).toBeNull();
  });

  it("blocks generation until a Heart workspace and project are selected", () => {
    const project = service.createProject({
      name: "未绑定项目",
      prompt: "固定机位",
      mode: "text-to-video",
      platformWorkspaceId: "",
      platformProjectId: "",
      platformUrl: "",
    });
    const preview = service.previewSubmission(project.id);
    expect(preview.ready).toBe(false);
    expect(preview.warnings.some((warning) => warning.includes("空间") && warning.includes("项目"))).toBe(true);
    expect(() => service.submitGeneration(project.id)).toThrow(/提交条件/);
  });

  it("persists personal and team workspaces and binds a selected Heart project", () => {
    const catalog = service.syncPlatformCatalog({
      workspaces: [
        { id: "team", name: "团队空间", kind: "team", sortOrder: 1, isCurrent: true },
        { id: "personal", name: "个人空间", kind: "personal", sortOrder: 0, isCurrent: false },
      ],
      projects: [
        { id: "team:remote-1", workspaceId: "team", remoteId: "remote-1", name: "共享项目", shortId: "000001", sortOrder: 0, isCurrent: true },
      ],
      currentWorkspaceId: "team",
      currentProjectId: "team:remote-1",
      customerOptions: ["客户A", "客户A", "客户B"],
      creationTypeOptions: ["类型A"],
      syncedAt: "2026-08-21T00:00:00.000Z",
    });
    expect(catalog.workspaces.map((workspace) => workspace.kind)).toEqual(["personal", "team"]);
    expect(catalog.customerOptions).toEqual(["客户A", "客户B"]);

    const bound = service.bindPlatformProject({
      workspace: catalog.workspaces[1],
      project: catalog.projects[0],
      generationUrl: "https://blueaivideo.com/avpAgent?projectId=remote-1&sessionId=session-1",
    });
    expect(bound.platformWorkspaceId).toBe("team");
    expect(bound.platformProjectId).toBe("team:remote-1");
    expect(service.getPlatformCatalog().currentProjectId).toBe("team:remote-1");
  });

  it("keeps a discovered full Heart project id across later catalog refreshes", () => {
    const initial = service.syncPlatformCatalog({
      workspaces: [{ id: "team", name: "团队空间", kind: "team", sortOrder: 0, isCurrent: true }],
      projects: [{
        id: "team:project-a", workspaceId: "team", remoteId: "full-remote-project-id", name: "项目A",
        shortId: "000001", homeUrl: "https://blueaivideo.com/home?projectId=full-remote-project-id", sortOrder: 0, isCurrent: true,
      }],
      currentWorkspaceId: "team",
      currentProjectId: "team:project-a",
      customerOptions: [],
      creationTypeOptions: [],
      syncedAt: "2026-08-21T00:00:00.000Z",
    });
    expect(initial.projects[0].remoteId).toBe("full-remote-project-id");

    const refreshed = service.syncPlatformCatalog({
      ...initial,
      projects: [{ ...initial.projects[0], remoteId: "", homeUrl: "", isCurrent: false }],
      currentProjectId: "",
      syncedAt: "2026-08-24T00:00:00.000Z",
    });
    expect(refreshed.projects[0].remoteId).toBe("full-remote-project-id");
    expect(refreshed.projects[0].homeUrl).toContain("full-remote-project-id");
  });

  it("migrates an existing project database without losing rows", () => {
    database.close();
    const databasePath = path.join(tempDir, "xinying.sqlite3");
    fs.rmSync(databasePath, { force: true });
    const legacy = new Sqlite(databasePath);
    legacy.exec(`CREATE TABLE projects (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', prompt TEXT NOT NULL DEFAULT '',
      mode TEXT NOT NULL DEFAULT 'reference-to-video', aspect_ratio TEXT NOT NULL DEFAULT '16:9', duration INTEGER NOT NULL DEFAULT 5,
      resolution TEXT NOT NULL DEFAULT '720p', audio_enabled INTEGER NOT NULL DEFAULT 1, status TEXT NOT NULL DEFAULT 'draft',
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE jobs (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL, project_id TEXT, portrait_id TEXT, status TEXT NOT NULL,
      platform_task_id TEXT, prompt_snapshot TEXT NOT NULL DEFAULT '', parameters_json TEXT NOT NULL DEFAULT '{}',
      references_json TEXT NOT NULL DEFAULT '[]', output_path TEXT, output_url TEXT, error_code TEXT,
      error_message TEXT, requires_human_reason TEXT, retry_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL, submitted_at TEXT, completed_at TEXT, updated_at TEXT NOT NULL
    )`);
    legacy.prepare("INSERT INTO projects VALUES (?, ?, '', '', 'reference-to-video', '16:9', 5, '720p', 1, 'draft', ?, ?)")
      .run("legacy", "旧项目", "2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z");
    legacy.prepare("INSERT INTO jobs VALUES (?, 'generation', ?, NULL, 'running', ?, '', '{}', '[]', NULL, NULL, NULL, NULL, NULL, 0, ?, ?, NULL, ?)")
      .run("legacy-job", "legacy", "chat:legacy:session:0", "2026-01-01T00:00:00.000Z", "2026-01-01T00:00:01.000Z", "2026-01-01T00:00:01.000Z");
    legacy.close();

    database = new XinyingDatabase(databasePath);
    service = new XinyingService(database, createAppPaths(tempDir));
    const migrated = service.getProject("legacy");
    expect(migrated.name).toBe("旧项目");
    expect(migrated.modelName).toBe("Seedance 2.5 全能参考");
    expect(migrated.platformUrl).toBe("");
    expect(service.getJob("legacy-job")).toMatchObject({
      status: "running",
      automationStage: "monitoring",
      recoveryState: "none",
      nextRetryAt: null,
    });
  });

  it("rejects unsafe platform URLs and out-of-range durations", () => {
    expect(() => service.createProject({ name: "错误链接", platformUrl: "https://example.com/avpAgent?projectId=a&sessionId=b" })).toThrow(/心影/);
    expect(() => service.createProject({ name: "错误时长", duration: 2 })).toThrow(/4 到 30/);
    expect(() => service.createProject({ name: "错误分辨率", resolution: "8K" })).toThrow(/分辨率/);
  });

  it("allows a newly created Heart project before its first session id exists", () => {
    const project = service.createProject({
      name: "新心影项目",
      platformWorkspaceId: "personal",
      platformProjectId: "catalog-project",
      platformUrl: "https://blueaivideo.com/avpAgent?projectId=remote-project",
    });
    expect(project.platformUrl).toContain("projectId=remote-project");
    expect(project.platformUrl).not.toContain("sessionId=");
    expect(() => service.createProject({ name: "缺项目编号", platformUrl: "https://blueaivideo.com/avpAgent?sessionId=session" })).toThrow(/projectId/);
  });

  it("persists the selected or newly-created Heart conversation for later generations", () => {
    const project = service.createProject({
      name: "持续对话项目",
      platformWorkspaceId: "personal",
      platformProjectId: "catalog-project",
      platformUrl: "https://blueaivideo.com/avpAgent?projectId=remote-project",
    });
    const remembered = service.rememberProjectConversation(
      project.id,
      "https://blueaivideo.com/avpAgent?projectId=remote-project&sessionId=session-selected",
      "chat:remote-project:session-selected:3",
    );
    expect(remembered.platformUrl).toContain("sessionId=session-selected");
    expect(service.getProject(project.id).platformUrl).toContain("sessionId=session-selected");
    const mismatched = service.rememberProjectConversation(
      project.id,
      "https://blueaivideo.com/avpAgent?projectId=another-project&sessionId=wrong-session",
    );
    expect(mismatched.platformUrl).toContain("sessionId=session-selected");
    const delayedReceipt = service.rememberProjectConversation(
      project.id,
      "https://blueaivideo.com/agentlab?tab=generation&projectId=remote-project&sessionId=previously-queued-session",
      "chat:remote-project:previously-queued-session:3",
    );
    expect(delayedReceipt.platformUrl).toContain("sessionId=session-selected");
  });

  it("matches the live Heart capabilities for Seedance 2.0 and 2.5", () => {
    const fourK = service.createProject({
      name: "2.0 4K",
      modelName: "Seedance 2.0 全能参考",
      mode: "reference-to-video",
      resolution: "4k",
      duration: 15,
    });
    expect(fourK.resolution).toBe("4k");
    expect(() => service.createProject({ name: "2.0 超时", modelName: "Seedance 2.0 全能参考", duration: 16 })).toThrow(/4 到 15/);
    expect(() => service.createProject({ name: "2.0 文生", modelName: "Seedance 2.0 全能参考", mode: "text-to-video" })).toThrow(/不支持该生成模式/);
    expect(service.createProject({ name: "2.5 4K", modelName: "Seedance 2.5 全能参考", resolution: "4k" }).resolution).toBe("4k");
    expect(service.createProject({ name: "2.5 30秒", modelName: "Seedance 2.5 全能参考", duration: 30 }).duration).toBe(30);
  });

  it("accepts Seedance 2.5's official 30 image, 10 video, and 10 audio reference limit", () => {
    const project = service.createProject({
      name: "2.5 五十项素材",
      prompt: "参考 @图30、@视频10 与 @音频10",
      modelName: "Seedance 2.5 全能参考",
    });
    const files = [
      ...Array.from({ length: 30 }, (_, index) => fixture(`limit-image-${index}.png`, `image-${index}`)),
      ...Array.from({ length: 10 }, (_, index) => fixture(`limit-video-${index}.mp4`, `video-${index}`)),
      ...Array.from({ length: 10 }, (_, index) => fixture(`limit-audio-${index}.mp3`, `audio-${index}`)),
    ];
    service.addReferences(project.id, files);
    const allowed = service.previewSubmission(project.id);
    expect(allowed.references).toHaveLength(50);
    expect(allowed.ready).toBe(true);
    expect(allowed.warnings).toEqual([]);

    service.addReferences(project.id, [fixture("limit-image-overflow.png", "image-overflow")]);
    const overflow = service.previewSubmission(project.id);
    expect(overflow.ready).toBe(false);
    expect(overflow.warnings).toContain("SEEDANCE 2.5 参考素材合计最多 50 项，当前为 51 项");
    expect(overflow.warnings).toContain("SEEDANCE 2.5 最多使用 30 张图片（含虚拟人像），当前为 31 张");
  });

  it("allows a 50-item Seedance 2.5 director manifest instead of the old nine-item ceiling", () => {
    const project = service.createProject({ name: "导演五十项" });
    const materials: DirectorManifest["materials"] = [
      ...Array.from({ length: 30 }, (_, index) => ({ kind: "file" as const, path: fixture(`director-limit-image-${index}.png`, `director-image-${index}`), role: "scene" as const, containsPerson: false })),
      ...Array.from({ length: 10 }, (_, index) => ({ kind: "file" as const, path: fixture(`director-limit-video-${index}.mp4`, `director-video-${index}`), role: "motion" as const, containsPerson: false })),
      ...Array.from({ length: 10 }, (_, index) => ({ kind: "file" as const, path: fixture(`director-limit-audio-${index}.mp3`, `director-audio-${index}`), role: "other" as const })),
    ];
    const validation = service.validateDirectorRun({
      version: 1,
      projectId: project.id,
      prompt: "按素材顺序生成",
      count: 1,
      replaceMaterials: true,
      materials,
    });
    expect(validation.materialCount).toBe(50);
  });

  it("preserves explicit reference order and roles", () => {
    const project = service.createProject({ name: "排序测试" });
    const first = fixture("first.png", "first");
    const second = fixture("second.png", "second");
    const added = service.addReferences(project.id, [first, second]);
    expect(added.map((item) => item.position)).toEqual([0, 1]);
    expect(added[0].role).toBe("first-frame");

    const reordered = service.reorderReferences(project.id, [added[1].id, added[0].id]);
    expect(reordered.map((item) => item.name)).toEqual(["second.png", "first.png"]);
    const role = service.updateReferenceRole(reordered[0].id, "product");
    expect(role.role).toBe("product");
    expect(() => service.reorderReferences(project.id, [added[0].id, added[0].id])).toThrow(/完整包含/);
    expect(() => service.updateReferenceRole(reordered[0].id, "invalid" as never)).toThrow(/素材用途/);
  });

  it("validates every imported reference before copying any project asset", () => {
    const project = service.createProject({ name: "导入预检" });
    expect(() => service.addReferences(project.id, [fixture("valid.png", "valid"), path.join(tempDir, "missing.png")])).toThrow(/找不到文件/);
    expect(service.listReferences(project.id)).toEqual([]);
    const projectDir = path.join(service.paths.assetsDir, project.id);
    expect(fs.existsSync(projectDir) ? fs.readdirSync(projectDir) : []).toEqual([]);
  });

  it("requires exactly two ordered roles for first/last-frame mode", () => {
    replaceDynamicModelProfiles("a".repeat(64), [{ ...structuredClone(modelProfile(DEFAULT_XINYING_MODEL)!), name: "Seedance 2.5 首尾帧", outputKind: "video",
      modes: ["first-last-frame"], }], { projectId: "platform-project", sessionId: "test-session" });
    const project = service.createProject({ name: "首尾帧", prompt: "人物从远处走近", mode: "first-last-frame", modelName: "Seedance 2.5 首尾帧" });
    const one = service.addReferences(project.id, [fixture("start.png", "start")]);
    expect(service.previewSubmission(project.id).ready).toBe(false);
    const two = service.addReferences(project.id, [fixture("end.png", "end")]);
    service.updateReferenceRole(one[0].id, "first-frame");
    service.updateReferenceRole(two[1].id, "last-frame");
    expect(service.previewSubmission(project.id).ready).toBe(true);

    expect(() => service.createProject({ name: "模型不匹配", prompt: "固定机位", mode: "text-to-video", modelName: "Seedance 2.5 首尾帧" })).toThrow("不支持该生成模式");
  });

  it("accepts image, video, and Heart-supported wav/mp3 audio references with independent numbering", () => {
    const project = service.createProject({ name: "多模态素材", prompt: "@图1、@视频1、@音频1、@图2依次参考" });
    const references = service.addReferences(project.id, [
      fixture("image-a.png", "image-a"),
      fixture("motion.mov", "video"),
      fixture("voice.wav", "audio"),
      fixture("image-b.jpg", "image-b"),
    ]);
    expect(references.map((item) => item.mimeType)).toEqual(["image/png", "video/quicktime", "audio/wav", "image/jpeg"]);
    expect(references.map((item) => item.role)).toEqual(["first-frame", "motion", "other", "other"]);
    expect(service.previewSubmission(project.id).orderedLabels.map((label) => label.split(" / ")[0])).toEqual(["@图1", "@视频1", "@音频1", "@图2"]);
    expect(service.previewSubmission(project.id).ready).toBe(true);
    expect(() => service.authorizeReference(references[2].id, project.id, true)).toThrow(/音频参考不能授权/);
    expect(() => service.addReferences(project.id, [fixture("unsupported.m4a", "audio")])).toThrow(/不支持/);
  });

  it("batch replaces files without changing reference ids or positions", () => {
    const project = service.createProject({ name: "批量替换" });
    const original = service.addReferences(project.id, [fixture("a.png", "a"), fixture("b.png", "b")]);
    const replaced = service.batchReplaceReferences(project.id, [fixture("c.png", "c"), fixture("d.png", "d")]);
    expect(replaced.map((item) => item.id)).toEqual(original.map((item) => item.id));
    expect(replaced.map((item) => item.name)).toEqual(["c.png", "d.png"]);
    expect(replaced.map((item) => item.position)).toEqual([0, 1]);
    expect(fs.readdirSync(path.dirname(replaced[0].filePath)).some((name) => name.startsWith(".replace-") || name.startsWith(".backup-"))).toBe(false);
  });

  it("validates every batch replacement before changing the first slot", () => {
    const project = service.createProject({ name: "批量替换预检" });
    const original = service.addReferences(project.id, [fixture("old-1.png", "old-1"), fixture("old-2.png", "old-2")]);
    expect(() => service.batchReplaceReferences(project.id, [fixture("new-1.png", "new-1"), path.join(tempDir, "missing.png")])).toThrow(/找不到文件/);
    const unchanged = service.listReferences(project.id);
    expect(unchanged.map((item) => item.name)).toEqual(original.map((item) => item.name));
    expect(unchanged.map((item) => item.sha256)).toEqual(original.map((item) => item.sha256));
  });

  it("deletes a middle reference and closes the numbering gap", () => {
    const project = service.createProject({ name: "删除中间参考图" });
    const references = service.addReferences(project.id, [
      fixture("one.png", "one"),
      fixture("two.png", "two"),
      fixture("three.png", "three"),
    ]);
    const removedPath = references[1].filePath;

    service.removeReference(references[1].id);

    const remaining = service.listReferences(project.id);
    expect(remaining.map((item) => item.id)).toEqual([references[0].id, references[2].id]);
    expect(remaining.map((item) => item.position)).toEqual([0, 1]);
    expect(service.getProject(project.id).materialOrder).toEqual([
      referenceMaterialKey(references[0].id),
      referenceMaterialKey(references[2].id),
    ]);
    expect(fs.existsSync(removedPath)).toBe(false);
  });

  it("creates a reproducible queued generation snapshot", () => {
    const project = service.createProject({ name: "任务", prompt: "固定机位，产品旋转", mode: "text-to-video" });
    const preview = service.previewSubmission(project.id);
    expect(preview.ready).toBe(true);
    const job = service.submitGeneration(project.id);
    expect(job.status).toBe("queued");
    expect(job.promptSnapshot).toBe("固定机位，产品旋转");
    expect(job.parameters.modelName).toBe("Seedance 2.5 全能参考");
    expect(job.parameters.resolution).toBe("auto");
    expect(job.parameters.videoFormat).toBe("mp4");
    expect(job.parameters.networkEnabled).toBe(true);
    expect(service.listJobEvents(job.id)[0].code).toBe("JOB_QUEUED");
  });

  it("persists the selected Seedance 2.5 edition in projects and immutable job snapshots", () => {
    const project = service.createProject({ name: "版本切换", prompt: "固定机位，产品缓慢旋转", mode: "text-to-video", duration: 30,
      resolution: "4k", videoFormat: "mov", networkEnabled: true, autoPortraitAudit: true });
    service.updateProject(project.id, { modelName: "Seedance 2.5 全能参考(海外版)" });
    expect(service.getProject(project.id)).toMatchObject({ modelName: "Seedance 2.5 全能参考(海外版)", duration: 30,
      resolution: "4k", videoFormat: "mov", networkEnabled: false, autoPortraitAudit: true, prompt: project.prompt });
    const overseasJob = service.submitGeneration(project.id);
    expect(overseasJob.parameters.modelName).toBe("Seedance 2.5 全能参考(海外版)");
    service.updateProject(project.id, { modelName: "Seedance 2.5 全能参考" });
    expect(service.getJob(overseasJob.id).parameters.modelName).toBe("Seedance 2.5 全能参考(海外版)");
    expect(service.submitGeneration(project.id).parameters.modelName).toBe("Seedance 2.5 全能参考");
    expect(() => service.updateProject(project.id, { modelName: "Seedance 2.5 全能参考(海外版)", duration: 31 })).toThrow();
  });

  it("persists Seedance 2.5 MOV and network-search settings into queued jobs", () => {
    const project = service.createProject({
      name: "MOV 联网生成",
      prompt: "查找当日天气后生成",
      mode: "text-to-video",
      videoFormat: "mov",
      networkEnabled: true,
    });
    expect(service.getProject(project.id)).toMatchObject({ videoFormat: "mov", networkEnabled: true });
    const job = service.submitGeneration(project.id);
    expect(job.parameters).toMatchObject({ videoFormat: "mov", networkEnabled: true });
    expect(service.updateProject(project.id, { videoFormat: "mp4", networkEnabled: false }))
      .toMatchObject({ videoFormat: "mp4", networkEnabled: false });
  });

  it("keeps immutable per-job reference files after project assets change", () => {
    const project = service.createProject({ name: "素材快照", prompt: "产品缓慢旋转" });
    const asset = service.addReferences(project.id, [fixture("original.png", "original-bytes")])[0];
    service.updateReferenceRole(asset.id, "product");
    const job = service.submitGeneration(project.id);
    const snapshot = job.references[0];

    expect(snapshot.filePath).not.toBe(asset.filePath);
    expect(snapshot.filePath.startsWith(path.join(service.paths.jobSnapshotsDir, job.id))).toBe(true);
    expect(fs.readFileSync(snapshot.filePath, "utf8")).toBe("original-bytes");
    service.replaceReference(asset.id, fixture("replacement.jpg", "replacement-bytes"));
    expect(fs.readFileSync(snapshot.filePath, "utf8")).toBe("original-bytes");
    service.removeReference(asset.id);
    expect(fs.readFileSync(snapshot.filePath, "utf8")).toBe("original-bytes");
  });

  it("resumes a failed or human-paused job without losing its snapshot", () => {
    const project = service.createProject({ name: "恢复任务", prompt: "固定机位", mode: "text-to-video" });
    const job = service.submitGeneration(project.id);
    service.updateJob(job.id, { status: "needs-login", requiresHumanReason: "请登录" });
    const resumed = service.resumeJob(job.id);
    expect(resumed.status).toBe("queued");
    expect(resumed.retryCount).toBe(1);
    expect(resumed.promptSnapshot).toBe("固定机位");
    expect(service.listJobEvents(job.id).at(-1)?.code).toBe("JOB_RESUMED");
  });

  it("recovers an interrupted submitting job by verifying the persisted pending reference first", () => {
    const project = service.createProject({ name: "中断恢复", prompt: "固定机位", mode: "text-to-video" });
    const job = service.submitGeneration(project.id);
    service.updateJob(job.id, {
      status: "submitting",
      submittedAt: new Date().toISOString(),
      platformTaskId: "pending-chat:project:session:3",
    });
    const recovered = service.recoverInterruptedJobs();
    expect(recovered).toHaveLength(1);
    expect(recovered[0].status).toBe("queued");
    expect(recovered[0].automationStage).toBe("recovering");
    expect(recovered[0].recoveryState).toBe("scheduled");
    expect(recovered[0].errorCode).toBe("APP_RESTART_DURING_SUBMIT");
    expect(recovered[0].platformTaskId).toBe("pending-chat:project:session:3");
    expect(service.listJobEvents(job.id).at(-1)?.code).toBe("APP_RESTART_AUTO_RECOVERY");
  });

  it("deduplicates a director batch by request id to prevent duplicate charges", () => {
    const project = service.createProject({ name: "防重复提交", prompt: "固定机位", mode: "text-to-video" });
    const first = service.submitGenerationBatch(project.id, 2, "codex-request-001");
    const second = service.submitGenerationBatch(project.id, 2, "codex-request-001");

    expect(second.batchId).toBe(first.batchId);
    expect(first.deduplicated).toBe(false);
    expect(second.deduplicated).toBe(true);
    expect(second.jobs.map((job) => job.id)).toEqual(first.jobs.map((job) => job.id));
    expect(service.listJobsByKind("generation")).toHaveLength(2);
    expect(service.listJobEvents(first.jobs[0].id).at(-1)?.code).toBe("DIRECTOR_RUN_DEDUPLICATED");
    expect(() => service.submitGenerationBatch(project.id, 1, "codex-request-001")).toThrow(/防止重复扣费/);
  });

  it("exports a completed result without replacing the result-library source", async () => {
    const project = service.createProject({ name: "结果导出", prompt: "固定机位", mode: "text-to-video" });
    const job = service.submitGeneration(project.id);
    const libraryPath = path.join(service.paths.outputsDir, `${job.id}-library.mp4`);
    const destination = path.join(tempDir, "exports", "copy.mp4");
    const original = Buffer.from("\x00\x00\x00\x18ftypisommanaged-result");
    fs.writeFileSync(libraryPath, original);
    service.updateJob(job.id, { status: "completed", outputPath: libraryPath, completedAt: new Date().toISOString() });

    const exported = await service.downloadJob(job.id, destination);
    expect(fs.readFileSync(destination)).toEqual(original);
    expect(exported.outputPath).toBe(libraryPath);
    expect(service.getJob(job.id).outputPath).toBe(libraryPath);
    expect(service.listJobEvents(job.id).at(-1)?.metadata).toMatchObject({ destination, libraryPath });
    await expect(service.downloadJob(job.id, libraryPath)).resolves.toMatchObject({ outputPath: libraryPath });
  });

  it("replaces a cached 720p preview with the original Heart render", async () => {
    const project = service.createProject({ name: "原片下载", prompt: "固定机位", mode: "text-to-video" });
    const job = service.submitGeneration(project.id);
    const previewUrl = "https://blueai-video-global.bluemediacdn.com/vlc-toc/task/img2video/seedance_v2/render_720p.mp4";
    const originalUrl = "https://blueai-video-global.bluemediacdn.com/vlc-toc/task/img2video/seedance_v2/render.mp4";
    const previewPath = path.join(service.paths.outputsDir, "cached-preview.mp4");
    const destination = path.join(tempDir, "exports", "original.mp4");
    fs.writeFileSync(previewPath, "preview-bytes");
    service.updateJob(job.id, {
      status: "completed",
      outputUrl: previewUrl,
      outputPath: previewPath,
      completedAt: new Date().toISOString(),
    });
    const original = Buffer.from("\x00\x00\x00\x18ftypisomoriginal-1080p-bytes");
    const fetchMock = vi.fn(async () => new Response(original, {
      status: 200,
      headers: { "content-type": "video/mp4" },
    }));
    vi.stubGlobal("fetch", fetchMock);

    const downloaded = await service.downloadJob(job.id, destination);

    expect(fetchMock).toHaveBeenCalledWith(new URL(originalUrl), expect.objectContaining({ redirect: "manual", credentials: "omit" }));
    expect(fs.readFileSync(destination)).toEqual(original);
    expect(downloaded.outputUrl).toBe(originalUrl);
    expect(downloaded.outputPath).not.toBe(previewPath);
  });

  it("requires explicit portrait authorization before review", () => {
    const portrait = service.addPortraits([fixture("portrait.png", "portrait")], false)[0];
    expect(portrait.displayName).toBe("portrait");
    expect([portrait.gender, portrait.ageGroup, portrait.ethnicity]).toEqual(["其他", "其他", "其他"]);
    expect(portrait.applicationScope).toBe("domestic");
    expect(() => service.submitPortraitReview(portrait.id)).toThrow(/授权/);
  });

  it("caches Heart portraits and snapshots selected roles before local references", () => {
    const synced = service.syncPlatformPortraits([{
      id: "portrait-platform-1",
      displayName: "已授权角色",
      previewUrl: "https://blueai-video-global.bluemediacdn.com/vlc-toc/team/asset.png?x-tos-process=image/quality,q_40",
      platformAssetId: "asset",
      mediaKind: "image",
      available: true,
      lastSeenAt: "2026-08-21T00:00:00.000Z",
    }]);
    expect(synced).toHaveLength(1);
    const project = service.createProject({ name: "角色调用", prompt: "@图1走入画面", portraitIds: [synced[0].id] });
    service.addReferences(project.id, [fixture("scene.png", "scene")]);
    const preview = service.previewSubmission(project.id);
    expect(preview.ready).toBe(true);
    expect(preview.orderedLabels[0]).toContain("@图1 / @Image1 · 心影虚拟人像 · 已授权角色");
    expect(preview.orderedLabels[1]).toContain("@图2 / @Image2");
    const job = service.submitGeneration(project.id);
    expect(job.parameters.portraitIds).toEqual([synced[0].id]);
    expect(job.parameters.platformPortraits).toEqual([synced[0]]);
  });

  it("persists one unified draggable order for local references and Heart portraits", () => {
    const portraits = service.syncPlatformPortraits([
      {
        id: "portrait-a",
        displayName: "角色 A",
        previewUrl: "https://blueai-video-global.bluemediacdn.com/portrait-a.png",
        platformAssetId: "portrait-a",
        mediaKind: "image",
        available: true,
        lastSeenAt: "2026-08-21T00:00:00.000Z",
      },
      {
        id: "portrait-b",
        displayName: "角色 B",
        previewUrl: "https://blueai-video-global.bluemediacdn.com/portrait-b.png",
        platformAssetId: "portrait-b",
        mediaKind: "image",
        available: true,
        lastSeenAt: "2026-08-21T00:00:00.000Z",
      },
    ]);
    const project = service.createProject({ name: "混合排序", prompt: "按编号出场" });
    const references = service.addReferences(project.id, [fixture("scene-a.png", "a"), fixture("scene-b.png", "b")]);
    const materialOrder = [
      `reference:${references[0].id}`,
      `portrait:${portraits[1].id}`,
      `portrait:${portraits[0].id}`,
      `reference:${references[1].id}`,
    ];
    service.updateProject(project.id, { portraitIds: [portraits[1].id, portraits[0].id], materialOrder });

    const preview = service.previewSubmission(project.id);
    expect(preview.ready).toBe(true);
    expect(preview.project.materialOrder).toEqual(materialOrder);
    expect(preview.orderedLabels[0]).toContain("scene-a.png");
    expect(preview.orderedLabels[1]).toContain("角色 B");
    expect(preview.orderedLabels[2]).toContain("角色 A");
    expect(preview.orderedLabels[3]).toContain("scene-b.png");
    const job = service.submitGeneration(project.id);
    expect(job.parameters.materialOrder).toEqual(materialOrder);
    expect((job.parameters.platformPortraits as Array<{ id: string }>).map((portrait) => portrait.id)).toEqual([portraits[1].id, portraits[0].id]);

    const freelyInterleaved = [materialOrder[1], materialOrder[0], materialOrder[2], materialOrder[3]];
    service.updateProject(project.id, { materialOrder: freelyInterleaved });
    const interleavedPreview = service.previewSubmission(project.id);
    expect(interleavedPreview.ready).toBe(true);
    expect(interleavedPreview.project.materialOrder).toEqual(freelyInterleaved);
    expect(interleavedPreview.warnings.some((warning) => warning.includes("自由顺序已保存"))).toBe(false);
    expect(interleavedPreview.orderedLabels.map((label) => label.match(/角色 B|scene-a\.png|角色 A|scene-b\.png/)?.[0])).toEqual([
      "角色 B",
      "scene-a.png",
      "角色 A",
      "scene-b.png",
    ]);
  });

  it("marks missing Heart portraits unavailable after the next sync", () => {
    service.syncPlatformPortraits([{
      id: "old-role",
      displayName: "旧角色",
      previewUrl: "https://blueai-video-global.bluemediacdn.com/old.png",
      platformAssetId: "old",
      available: true,
      lastSeenAt: "2026-08-21T00:00:00.000Z",
    }]);
    service.syncPlatformPortraits([]);
    expect(service.listPlatformPortraits()[0].available).toBe(false);
    expect(() => service.createProject({ name: "不可用角色", portraitIds: ["old-role"] })).toThrow(/不可用/);
  });

  it("stores, marks, and exports synchronized Heart project results", async () => {
    const project = service.createProject({ name: "远端结果", prompt: "固定机位" });
    const libraryPath = path.join(service.paths.outputsDir, "remote-result.mp4");
    const original = Buffer.from("\x00\x00\x00\x18ftypisomremote-video");
    fs.writeFileSync(libraryPath, original);
    const synced = service.syncPlatformResults(project.id, [{
      id: "remote-result-1",
      projectId: project.id,
      platformProjectId: project.platformProjectId,
      platformTaskId: "chat:platform-project:session-1:0",
      jobId: null,
      source: "personal",
      mediaKind: "video",
      name: "remote-result.mp4",
      prompt: "远端历史提示词",
      outputUrl: null,
      previewUrl: null,
      outputPath: libraryPath,
      marked: false,
      available: true,
      createdAt: "2026-08-21T08:00:00.000Z",
      lastSeenAt: "2026-08-21T08:00:00.000Z",
    }]);
    expect(synced).toHaveLength(1);
    expect(service.markResults([synced[0].id], true)[0].marked).toBe(true);
    const destination = path.join(tempDir, "exports", "remote-copy.mp4");
    await service.exportResult(synced[0].id, destination);
    expect(fs.readFileSync(destination)).toEqual(original);
  });

  it("invalidates a legacy cached preview when sync discovers the original result URL", () => {
    const project = service.createProject({ name: "原片缓存修复", prompt: "固定机位" });
    const previewPath = path.join(service.paths.outputsDir, "legacy-preview.mp4");
    fs.writeFileSync(previewPath, "720p-preview");
    const originalUrl = "https://blueai-video-global.bluemediacdn.com/vlc-toc/task/img2video/seedance_v2/original.mp4";
    const previewUrl = "https://blueai-video-global.bluemediacdn.com/vlc-toc/task/img2video/seedance_v2/original_720p.mp4";
    const input = {
      id: "legacy-preview-result",
      projectId: project.id,
      platformProjectId: project.platformProjectId,
      platformTaskId: "chat:platform-project:session-preview:0",
      jobId: null,
      source: "personal" as const,
      mediaKind: "video" as const,
      name: "original.mp4",
      prompt: "固定机位",
      outputUrl: originalUrl,
      previewUrl: null,
      outputPath: null,
      marked: false,
      available: true,
      createdAt: "2026-08-25T00:00:00.000Z",
      lastSeenAt: "2026-08-25T00:00:00.000Z",
    };
    service.syncPlatformResults(project.id, [input]);
    database.db.prepare("UPDATE platform_results SET output_url = ?, output_path = ? WHERE id = ?")
      .run(previewUrl, previewPath, input.id);

    const [repaired] = service.syncPlatformResults(project.id, [input]);

    expect(repaired.outputUrl).toBe(originalUrl);
    expect(repaired.outputPath).toBeNull();
  });

  it("refreshes a result's Heart project binding when the catalog identity changes", () => {
    const project = service.createProject({
      name: "重命名后的心影项目",
      platformUrl: "https://blueaivideo.com/avpAgent?projectId=remote-project&sessionId=session-1",
      platformProjectId: "catalog-project-old",
    });
    const base = {
      id: "stable-remote-result",
      projectId: project.id,
      platformTaskId: "chat:remote-project:session-1:0",
      jobId: null,
      source: "personal" as const,
      mediaKind: "video" as const,
      name: "result.mp4",
      prompt: "固定机位",
      outputUrl: "https://media.example/result.mp4",
      previewUrl: "https://media.example/result.jpg",
      outputPath: null,
      marked: false,
      available: true,
      createdAt: "2026-09-10T00:00:00.000Z",
      lastSeenAt: "2026-09-10T00:00:00.000Z",
    };
    service.syncPlatformResults(project.id, [{ ...base, platformProjectId: "catalog-project-old" }]);
    service.updateProject(project.id, { platformProjectId: "catalog-project-new" });

    const [refreshed] = service.syncPlatformResults(project.id, [{ ...base, platformProjectId: "catalog-project-new" }]);

    expect(refreshed.platformProjectId).toBe("catalog-project-new");
  });

  it("completes a submitted generation only when result sync finds its Heart video", () => {
    const project = service.createProject({ name: "人工查看结果", prompt: "固定机位", mode: "text-to-video" });
    const job = service.submitGeneration(project.id);
    service.updateJob(job.id, { status: "running", platformTaskId: "chat:platform-project:session-2:0" });

    const [result] = service.syncPlatformResults(project.id, [{
      id: "remote-result-2",
      projectId: project.id,
      platformProjectId: project.platformProjectId,
      platformTaskId: "chat:platform-project:session-2:0",
      jobId: null,
      source: "personal",
      mediaKind: "video",
      name: "result-2.mp4",
      prompt: "固定机位",
      outputUrl: "https://media.example/result-2.mp4",
      previewUrl: "https://media.example/result-2.jpg",
      outputPath: null,
      marked: false,
      available: true,
      createdAt: "2026-08-24T08:00:00.000Z",
      lastSeenAt: "2026-08-24T08:00:00.000Z",
    }]);

    expect(result.jobId).toBe(job.id);
    expect(service.getJob(job.id).status).toBe("completed");
    expect(service.getJob(job.id).outputUrl).toBe("https://media.example/result-2.mp4");
    expect(service.listJobEvents(job.id).at(-1)?.code).toBe("COMPLETED_ON_RESULT_SYNC");
  });

  it("keeps personal generation and project-wide image/video sync independent", () => {
    const project = service.createProject({ name: "双来源结果库", prompt: "" });
    const base = {
      projectId: project.id,
      platformProjectId: project.platformProjectId,
      jobId: null,
      outputPath: null,
      marked: false,
      available: true,
      createdAt: "2026-08-24T08:00:00.000Z",
      lastSeenAt: "2026-08-24T08:00:00.000Z",
    };
    service.syncPlatformResults(project.id, [{
      ...base,
      id: "personal-video",
      platformTaskId: "chat:project:session:0",
      source: "personal",
      mediaKind: "video",
      name: "我的生成.mp4",
      prompt: "个人提示词",
      outputUrl: "https://media.example/personal.mp4",
      previewUrl: "https://media.example/personal.jpg",
    }], "personal");
    service.syncPlatformResults(project.id, [{
      ...base,
      id: "project-image",
      platformTaskId: "material:project:1",
      source: "project",
      mediaKind: "image",
      name: "团队图片.png",
      prompt: "",
      outputUrl: "https://media.example/project.png",
      previewUrl: "https://media.example/project.png",
    }], "project");

    expect(service.listResults(project.id).map((result) => [result.source, result.mediaKind, result.name])).toEqual([
      ["project", "image", "团队图片.png"],
      ["personal", "video", "我的生成.mp4"],
    ]);
    service.syncPlatformResults(project.id, [], "project");
    expect(service.listResults(project.id).map((result) => result.id)).toEqual(["personal-video"]);
  });

  it("keeps Heart portraits newest-first and invalidates only the synced workspace", () => {
    service.syncPlatformPortraits([
      {
        id: "team-new",
        displayName: "团队最新人像",
        previewUrl: "https://blueai-video-global.bluemediacdn.com/team/new.png",
        platformAssetId: "team-new",
        workspaceId: "team",
        sortOrder: 0,
        available: true,
        lastSeenAt: "2026-08-21T02:00:00.000Z",
      },
      {
        id: "team-old",
        displayName: "团队较早人像",
        previewUrl: "https://blueai-video-global.bluemediacdn.com/team/old.png",
        platformAssetId: "team-old",
        workspaceId: "team",
        sortOrder: 1,
        available: true,
        lastSeenAt: "2026-08-21T01:00:00.000Z",
      },
    ], "team");
    service.syncPlatformPortraits([{
      id: "personal-role",
      displayName: "个人空间人像",
      previewUrl: "https://blueai-video-global.bluemediacdn.com/personal/role.png",
      platformAssetId: "personal-role",
      workspaceId: "personal",
      sortOrder: 0,
      available: true,
      lastSeenAt: "2026-08-21T03:00:00.000Z",
    }], "personal");

    expect(service.listPlatformPortraits("team").map((portrait) => portrait.id)).toEqual(["team-new", "team-old"]);
    service.syncPlatformPortraits([{
      id: "team-new",
      displayName: "团队最新人像",
      previewUrl: "https://blueai-video-global.bluemediacdn.com/team/new.png",
      platformAssetId: "team-new",
      workspaceId: "team",
      sortOrder: 0,
      available: true,
      lastSeenAt: "2026-08-21T04:00:00.000Z",
    }], "team");
    expect(service.listPlatformPortraits("team").find((portrait) => portrait.id === "team-old")?.available).toBe(false);
    expect(service.listPlatformPortraits("personal")[0].available).toBe(true);
  });

  it("does not invalidate cached portraits when Heart returns a non-authoritative lazy-loaded window", () => {
    const workspaceId = "workspace-large";
    const portraits = Array.from({ length: 120 }, (_, index) => ({
      id: `portrait-${index}`,
      displayName: `角色 ${index}`,
      previewUrl: `https://blueai-video-global.bluemediacdn.com/portrait-${index}.png`,
      platformAssetId: `asset-${index}`,
      workspaceId,
      ownerType: "public" as const,
      mediaKind: "image" as const,
      sortOrder: index,
      deleteSortOrder: null,
      canDelete: false,
      available: true,
      lastSeenAt: new Date().toISOString(),
    }));
    service.syncPlatformPortraits(portraits, workspaceId);
    service.syncPlatformPortraits(portraits.slice(0, 60), workspaceId, false);

    expect(service.listPlatformPortraits(workspaceId).filter((portrait) => portrait.available)).toHaveLength(120);
    expect(service.listPlatformPortraits(workspaceId)[0].ownerType).toBe("public");
  });

  it("retires only a proven ambiguous legacy portrait alias and preserves the original project selection", () => {
    const legacy = {id:"old-thumbnail-only",displayName:"合成重复角色",previewUrl:"https://blueai-video-global.bluemediacdn.com/same.png",platformAssetId:"same",
      workspaceId:"workspace-team",ownerType:"team" as const,mediaKind:"image" as const,sortOrder:0,deleteSortOrder:0,canDelete:true,available:true,lastSeenAt:"2026-12-01T00:00:00Z"};
    service.syncPlatformPortraits([legacy],"workspace-team");
    const project = service.createProject({name:"保留既有角色方案",prompt:"@图1 微笑",portraitIds:[legacy.id]});
    const before = service.getProject(project.id);
    service.syncPlatformPortraits([
      {...legacy,id:"exact-local-a",officialPortraitId:"official-a"},
      {...legacy,id:"exact-local-b",officialPortraitId:"official-b"},
    ],"workspace-team",false);
    const stored = service.listPlatformPortraits("workspace-team");
    expect(stored.filter(r=>r.available).map(r=>r.officialPortraitId).sort()).toEqual(["official-a","official-b"]);
    expect(stored.find(r=>r.id===legacy.id)).toMatchObject({available:false,canDelete:false});
    expect(service.getProject(project.id)).toEqual(before);
    expect(()=>service.validatePlatformPortraitDeletion([legacy.id],"workspace-team")).toThrow();
    expect(service.listJobs()).toEqual([]);
  });

  it("keeps an explicit official portrait's old local ID across duplicate-content syncs without rebinding another project", () => {
    const legacy = {id:"old-explicit-local",officialPortraitId:"official-b",displayName:"合成重复角色",previewUrl:"https://blueai-video-global.bluemediacdn.com/same.png",platformAssetId:"same",
      workspaceId:"workspace-team",ownerType:"team" as const,mediaKind:"image" as const,sortOrder:0,deleteSortOrder:0,canDelete:true,available:true,lastSeenAt:"2026-12-01T00:00:00Z"};
    service.syncPlatformPortraits([legacy],"workspace-team");
    const project = service.createProject({name:"保留明确角色",prompt:"@图1 微笑",portraitIds:[legacy.id]});
    const before = service.getProject(project.id);
    service.syncPlatformPortraits([
      {...legacy,id:"new-local-a",officialPortraitId:"official-a"},
      {...legacy,id:"new-local-b",officialPortraitId:"official-b"},
    ],"workspace-team",false);
    const rows = service.listPlatformPortraits("workspace-team").filter(r=>r.available);
    expect(rows).toHaveLength(2);
    expect(rows.find(r=>r.officialPortraitId==="official-b")?.id).toBe(legacy.id);
    expect(service.getProject(project.id)).toEqual(before);
    const next = service.syncPlatformPortraits(rows.map(r=>({...r,id:`next-${r.officialPortraitId}`})),"workspace-team",false).filter(r=>r.available);
    expect(next.map(r=>[r.id,r.officialPortraitId])).toEqual(rows.map(r=>[r.id,r.officialPortraitId]));
    expect(service.listJobs()).toEqual([]);
  });

  it("validates remote deletion permissions and removes deleted portraits from live projects only", () => {
    const synced = service.syncPlatformPortraits([
      {
        id: "owned-role",
        displayName: "我上传的角色",
        previewUrl: "https://blueai-video-global.bluemediacdn.com/team/owned.png",
        platformAssetId: "owned",
        workspaceId: "workspace-team",
        sortOrder: 0,
        canDelete: true,
        available: true,
        lastSeenAt: "2026-08-21T04:00:00.000Z",
      },
      {
        id: "shared-role",
        displayName: "同事共享的角色",
        previewUrl: "https://blueai-video-global.bluemediacdn.com/team/shared.png",
        platformAssetId: "shared",
        workspaceId: "workspace-team",
        sortOrder: 1,
        canDelete: false,
        available: true,
        lastSeenAt: "2026-08-21T03:00:00.000Z",
      },
    ], "workspace-team");
    expect(synced.map((portrait) => portrait.canDelete)).toEqual([true, false]);
    expect(service.validatePlatformPortraitDeletion(["owned-role"], "workspace-team")[0].displayName).toBe("我上传的角色");
    expect(() => service.validatePlatformPortraitDeletion(["shared-role"], "workspace-team")).toThrow(/没有删除|权限/);
    expect(() => service.validatePlatformPortraitDeletion(["owned-role"], "other-workspace")).toThrow(/不属于当前/);

    const project = service.createProject({ name: "删除角色引用", prompt: "角色离开画面", portraitIds: ["owned-role"] });
    const reference = service.addReferences(project.id, [fixture("delete-scene.png", "scene")])[0];
    const queued = service.submitGeneration(project.id);
    expect(queued.parameters.portraitIds).toEqual(["owned-role"]);

    service.markPlatformPortraitsDeleted(["owned-role"], "workspace-team");
    expect(service.listPlatformPortraits("workspace-team").find((portrait) => portrait.id === "owned-role")?.available).toBe(false);
    expect(service.getProject(project.id).portraitIds).toEqual([]);
    expect(service.getProject(project.id).materialOrder).toEqual([`reference:${reference.id}`]);
    expect(service.getJob(queued.id).parameters.portraitIds).toEqual(["owned-role"]);
  });

  it("authorizes a face reference and queues its review in the selected Heart project", () => {
    const project = service.createProject({ name: "人像授权项目" });
    const reference = service.addReferences(project.id, [fixture("face.png", "synthetic-face")])[0];
    expect(() => service.authorizeReference(reference.id, project.id, false)).toThrow(/承诺|授权/);

    const job = service.authorizeReference(reference.id, project.id, true);
    expect(job.kind).toBe("portrait-review");
    expect(job.projectId).toBe(project.id);
    expect(job.parameters.platformProjectId).toBe("platform-project");
    expect(service.getPortrait(job.portraitId!).consentConfirmed).toBe(true);
    expect(service.getPortrait(job.portraitId!).sourceReferenceId).toBe(reference.id);
    const repeated = service.authorizeReference(reference.id, project.id, true);
    expect(repeated.id).toBe(job.id);
    expect(service.listPortraits().filter((portrait) => portrait.sourceReferenceId === reference.id)).toHaveLength(1);
  });

  it("prepares an ordered director manifest and replaces an approved face in place", () => {
    const face = fixture("director-face.png", "director-face");
    const audio = fixture("director-voice.mp3", "director-audio");
    const scene = fixture("director-scene.png", "director-scene");
    const stale = fixture("stale.png", "stale");
    const project = service.createProject({ name: "导演自动化", autoPortraitAudit: false });
    service.addReferences(project.id, [stale]);
    const manifest: DirectorManifest = {
      version: 1,
      projectId: project.id,
      prompt: "@图1 说话，参考 @音频1；场景参考 @图2。",
      count: 3,
      replaceMaterials: true,
      settings: { mode: "reference-to-video", duration: 8, aspectRatio: "16:9", audioEnabled: true },
      materials: [
        // A positive person check must override a wrong ordinary role and force portrait authorization.
        { kind: "file", path: face, role: "scene", containsPerson: true },
        { kind: "file", path: audio, role: "other" },
        { kind: "file", path: scene, role: "scene", containsPerson: false },
      ],
    };

    const prepared = service.prepareDirectorRun(manifest);
    expect(prepared.authorizationReferenceIds).toHaveLength(1);
    expect(prepared.materials.map((material) => material.authorizationState)).toEqual(["required", "not-needed", "not-needed"]);
    expect(prepared.materials[0]).toMatchObject({ role: "character", containsPerson: true });
    expect(prepared.preview.warnings).toContain(`人物图片/视频必须先通过虚拟人像授权并替换原素材：director-face.png`);
    expect(prepared.preview.orderedLabels.map((label) => label.split(" / ")[0])).toEqual(["@图1", "@音频1", "@图2"]);
    expect(service.listReferences(project.id).some((reference) => reference.name === "stale.png")).toBe(false);

    const review = service.authorizeReference(prepared.authorizationReferenceIds[0], project.id, true);
    service.updateJob(review.id, { status: "completed", completedAt: new Date().toISOString() });
    const localPortrait = service.updatePortraitReviewState(review.portraitId!, "approved", "审核通过");
    service.approvePortraitFromPlatform(localPortrait.id, {
      id: "director-platform-face",
      displayName: localPortrait.displayName,
      previewUrl: "https://blueaivideo.com/director-face.png",
      platformAssetId: "director-face-asset",
      workspaceId: "workspace-team",
      mediaKind: "image",
      sortOrder: 0,
      deleteSortOrder: 0,
      canDelete: true,
      available: true,
      lastSeenAt: new Date().toISOString(),
    }, "已核实原素材指纹和平台身份");

    const resolved = service.prepareDirectorRun(manifest);
    expect(resolved.authorizationReferenceIds).toEqual([]);
    expect(resolved.materials[0]).toMatchObject({
      referenceId: null,
      platformPortraitId: "director-platform-face",
      authorizationState: "approved",
    });
    expect(resolved.project.materialOrder[0]).toBe("portrait:director-platform-face");
    expect(resolved.preview.orderedLabels.map((label) => label.split(" / ")[0])).toEqual(["@图1", "@音频1", "@图2"]);
    expect(service.getPortrait(localPortrait.id).platformAssetId).toBe("director-face-asset");
  });

  it("links a renamed Heart approval back to the local portrait", () => {
    const project = service.createProject({ name: "改名审核回认" });
    const reference = service.addReferences(project.id, [fixture("renamed-face.png", "same-face")])[0];
    const review = service.authorizeReference(reference.id, project.id, true);
    const linked = service.approvePortraitFromPlatform(review.portraitId!, {
      id: "renamed-platform-portrait",
      displayName: "WechatIMG-heart-name",
      previewUrl: "https://blueaivideo.com/approved-face.png",
      platformAssetId: "approved-face",
      workspaceId: "workspace-team",
      mediaKind: "image",
      sortOrder: 0,
      deleteSortOrder: null,
      canDelete: false,
      available: true,
      lastSeenAt: new Date().toISOString(),
    }, "已按素材指纹确认通过");

    expect(linked).toMatchObject({
      platformStatus: "approved",
      platformAssetId: "approved-face",
      reviewNote: "已按素材指纹确认通过",
    });
    expect(service.listPlatformPortraits("workspace-team")[0]).toMatchObject({
      id: "renamed-platform-portrait",
      displayName: "WechatIMG-heart-name",
    });
  });

  it("requires person checks for images and videos and routes any positive video through portrait authorization", () => {
    const project = service.createProject({ name: "视频人物硬门禁", prompt: "参考 @视频1 与 @图1" });
    const personVideo = fixture("person-motion.mp4", "person-video");
    const emptyScene = fixture("empty-scene.png", "empty-scene");
    const base: Omit<DirectorManifest, "materials"> = {
      version: 1,
      projectId: project.id,
      prompt: "参考 @视频1 与 @图1",
      count: 1,
      replaceMaterials: true,
    };

    expect(() => service.validateDirectorRun({
      ...base,
      materials: [{ kind: "file", path: personVideo, role: "motion" }],
    })).toThrow(/containsPerson/);

    const prepared = service.prepareDirectorRun({
      ...base,
      materials: [
        { kind: "file", path: personVideo, role: "motion", containsPerson: true },
        { kind: "file", path: emptyScene, role: "scene", containsPerson: false },
      ],
    });
    expect(prepared.materials).toMatchObject([
      { role: "character", containsPerson: true, authorizationState: "required", platformPortraitId: null },
      { role: "scene", containsPerson: false, authorizationState: "not-needed", platformPortraitId: null },
    ]);
    expect(prepared.authorizationReferenceIds).toHaveLength(1);
    expect(prepared.preview.ready).toBe(false);
    expect(() => service.submitGeneration(project.id)).toThrow(/提交条件/);
  });

  it("creates an atomic multi-take generation batch", () => {
    const project = service.createProject({ name: "三条成片", prompt: "固定机位", mode: "text-to-video" });
    const batch = service.submitGenerationBatch(project.id, 3);
    expect(batch.count).toBe(3);
    expect(batch.jobs).toHaveLength(3);
    expect(new Set(batch.jobs.map((job) => job.id)).size).toBe(3);
    expect(batch.jobs.map((job) => job.parameters.takeNumber)).toEqual([1, 2, 3]);
    expect(batch.jobs.every((job) => job.parameters.batchId === batch.batchId && job.status === "queued")).toBe(true);
    expect(() => service.submitGenerationBatch(project.id, 0)).toThrow(/1 到 20/);
  });

  it("preserves an opaque legacy result without queuing a webpage reuse job", () => {
    const project = service.createProject({ name: "结果复用", prompt: "原提示词 @图1", mode: "reference-to-video" });
    service.addReferences(project.id, [fixture("reuse-reference.png", "image")]);
    const sourceJob = service.submitGeneration(project.id);
    service.updateJob(sourceJob.id, { status: "running", platformTaskId: "chat:platform-project:test-session:3" });
    const [result] = service.syncPlatformResults(project.id, [{
      id: "remote-result",
      projectId: project.id,
      platformProjectId: project.platformProjectId,
      platformTaskId: "chat:platform-project:test-session:3",
      jobId: null,
      source: "personal",
      mediaKind: "video",
      name: "result.mp4",
      prompt: "原提示词 @图1",
      outputUrl: "https://media.example/result.mp4",
      previewUrl: "https://media.example/preview.jpg",
      outputPath: null,
      marked: false,
      available: true,
      createdAt: new Date().toISOString(),
      lastSeenAt: new Date().toISOString(),
    }]);

    expect(result.references).toHaveLength(1);
    expect(() => service.submitResultReuse(result.id, {
      prompt: "修改后的提示词 @图1",
      modelName: "Seedance 2.5 全能参考",
      mode: "reference-to-video",
      aspectRatio: "9:16",
      duration: 8,
      resolution: "1080p",
      audioEnabled: true,
      count: 2,
    })).toThrow("本地官方生成快照");
    expect(service.listJobsByKind("generation")).toHaveLength(1);
    expect(service.getResult(result.id).references).toHaveLength(1);
  });

  it("prevents duplicate portrait reviews and deletion while work is active", () => {
    const portrait = service.addPortraits([fixture("authorized.png", "portrait")], true)[0];
    const renamed = service.updatePortraitMetadata(portrait.id, { displayName: "自动角色", applicationScope: "both" });
    expect(renamed.displayName).toBe("自动角色");
    expect(renamed.applicationScope).toBe("both");
    const job = service.submitPortraitReview(portrait.id);
    expect(() => service.submitPortraitReview(portrait.id)).toThrow(/活动审核任务/);
    expect(() => service.removePortrait(portrait.id)).toThrow(/关联的审核任务/);
    service.cancelJob(job.id);
    expect(service.getPortrait(portrait.id).platformStatus).toBe("local");
    expect(() => service.removePortrait(portrait.id)).not.toThrow();
  });

  it("prevents deleting a project that still has an active job", () => {
    const project = service.createProject({ name: "活动项目", prompt: "固定机位", mode: "text-to-video" });
    const job = service.submitGeneration(project.id);
    expect(() => service.removeProject(project.id)).toThrow(/活动任务/);
    service.updateJob(job.id, { status: "needs-human", requiresHumanReason: "参数不兼容" });
    const cancelled = service.cancelJob(job.id);
    expect(cancelled.requiresHumanReason).toBeNull();
    expect(() => service.removeProject(project.id)).not.toThrow();
  });

  it("permanently removes only ended task records and keeps generated results", () => {
    const project = service.createProject({ name: "任务记录清理", prompt: "固定机位", mode: "text-to-video" });
    const active = service.submitGeneration(project.id);
    const ended = service.submitGeneration(project.id);
    service.updateJob(ended.id, {
      status: "completed",
      platformTaskId: "chat:platform-project:test-session:9",
      platformExecutionId: "1687009",
      progress: 100,
      outputUrl: "https://media.example/final.mp4",
      completedAt: new Date().toISOString(),
    });
    expect(service.listResults(project.id).some((result) => result.jobId === ended.id)).toBe(true);
    const snapshotDir = path.join(service.paths.jobSnapshotsDir, ended.id);
    fs.mkdirSync(snapshotDir, { recursive: true });
    fs.writeFileSync(path.join(snapshotDir, "snapshot.txt"), "fixture");

    const result = service.removeJobs([active.id, ended.id]);
    expect(result).toEqual({
      requestedIds: [active.id, ended.id],
      removedIds: [ended.id],
      skipped: [{ id: active.id, status: "queued" }],
    });
    expect(() => service.getJob(ended.id)).toThrow(/不存在/);
    expect(service.getJob(active.id).status).toBe("queued");
    expect(fs.existsSync(snapshotDir)).toBe(false);
    expect(service.listResults(project.id).some((item) => item.platformTaskId === "chat:platform-project:test-session:9" && item.jobId === null)).toBe(true);
  });
});
