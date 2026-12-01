import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { preservePortraitCacheIdentities } from "./portrait-sync-identity";
import type {
  DirectorAuthorizationState,
  DirectorManifest,
  DirectorPreparedMaterial,
  DirectorRunPreparation,
  DirectorRunValidation,
  GenerationBatch,
  GenerationExecutionPolicy,
  Job,
  JobDeleteResult,
  JobEvent,
  MediaAnalysisCacheEntry,
  PlatformCatalogSnapshot,
  PlatformProjectBinding,
  PlatformPortrait,
  PlatformResult,
  PlatformResultSource,
  PortraitAsset,
  PortraitMetadataInput,
  Project,
  ProjectInput,
  ProjectUpdateGuard,
  StudioHandoff,
  StudioHandoffPage,
  ReferenceAsset,
  ReferenceRole,
  ResultReuseInput,
  SharedMediaAsset,
  SubmissionPreview,
} from "../shared/contracts";
import { assignMediaLabels, canonicalizePromptMaterialReferences, mediaKindEnglishLabel, mediaKindFromMime } from "../shared/media";
import { canonicalPlatformOutputUrl, isPlatformPreviewOutputUrl, resultMediaExtension } from "../shared/platform-results";
import { DEFAULT_XINYING_MODEL, modelProfile } from "../shared/model-profiles";
import { generationOptions, nativeImageAuditEnabled } from "../shared/generation-options";
import { imageBackgroundLabel, validImageBackground } from "../shared/image-background";
import { historySourceMatches } from "../shared/conversation-history";
import { historyMaterialOrder, resolveHistoryMaterials } from "../shared/history-material-order";
import {
  parseMaterialKey,
  portraitMaterialKey,
  reconcileMaterialOrder,
  referenceMaterialKey,
} from "../shared/material-order";
import type { AppPaths } from "./paths";
import { AppError } from "./errors";
import { XinyingDatabase } from "./database";
import { exportMarkedClip } from "./export-clip-markers";
import { mergedResultAnnotations, resultAnnotationGroups } from "../shared/result-annotations";
import { imageResultReuseIssue } from "../shared/result-reuse";
import { officialReceiptContextSession } from "../shared/official-receipt";
import { ResultReuseImports, RESULT_EDIT_REQUEST } from "./result-reuse-imports";
import { PORTRAIT_FILE_EXTENSIONS, REFERENCE_FILE_EXTENSIONS } from "../shared/reference-formats";
import { generationRequestIdentity } from "../shared/generation-receipt-target";
import { proLocalExecutionPolicy, webCompatibilitySession, type WebCompatibilitySession } from "../shared/web-compatibility-session";

const REFERENCE_EXTENSIONS = new Set(REFERENCE_FILE_EXTENSIONS.map(extension => `.${extension}`));
const PORTRAIT_EXTENSIONS = new Set(PORTRAIT_FILE_EXTENSIONS.map(extension => `.${extension}`));
const PROJECT_MODES = new Set(["text-to-video", "image-to-video", "reference-to-video", "first-last-frame", "image-generation"]);
const REFERENCE_ROLES = new Set(["first-frame", "last-frame", "character", "scene", "product", "style", "motion", "other"]);
const ASPECT_RATIOS = new Set(["9:16", "16:9", "4:3", "1:1", "3:4", "21:9", "自适应", "auto", "3:2", "2:3", "4:5", "5:4", "9:21"]);
const RESOLUTIONS = new Set(["auto", "480p", "720p", "1080p", "1K", "1.5K", "2K", "4K", "4k"]);
const VIDEO_FORMATS = new Set(["mp4", "mov"]);
const PORTRAIT_GENDERS = new Set(["男", "女", "其他"]);
const PORTRAIT_AGE_GROUPS = new Set(["儿童（0-12）", "少年（13-18）", "青年（19-35）", "中年（36-55）", "老年（55+）", "其他"]);
const PORTRAIT_ETHNICITIES = new Set(["东亚裔", "东南亚裔", "南亚裔", "中亚裔", "中东/北非", "白人/西欧", "白人/东欧", "黑人/非洲", "西语/拉丁裔", "太平洋岛民", "其他"]);
const PORTRAIT_SCOPES = new Set(["domestic", "overseas", "both"]);
const TERMINAL_JOB_STATUSES = new Set(["completed", "failed", "cancelled"]);
const FILE_HASH_CACHE = new Map<string, string>();

const EMPTY_PLATFORM_CATALOG: PlatformCatalogSnapshot = {
  workspaces: [],
  projects: [],
  currentWorkspaceId: "",
  currentProjectId: "",
  customerOptions: [],
  creationTypeOptions: [],
  syncedAt: "",
};

interface PreparedReferenceReplacement {
  asset: ReferenceAsset;
  sourcePath: string;
  targetPath: string;
  stagingPath: string;
  backupPath: string | null;
  hadOriginal: boolean;
  name: string;
  mimeType: string;
  fileSize: number;
  sha256: string;
  sourceSharedMediaId: string;
}

type DirectorFileMaterial = Extract<DirectorManifest["materials"][number], { kind: "file" }>;

function requiresDirectorPortraitAuthorization(material: DirectorFileMaterial, nativeImageAudit = false): boolean {
  if (nativeImageAudit && mimeFromExtension(material.path).startsWith("image/")) return false;
  return material.containsPerson === true || material.authorizeAsPortrait === true || material.role === "character";
}

function now(): string {
  return new Date().toISOString();
}

function mimeFromExtension(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return (
    {
      ".png": "image/png",
      ".jpg": "image/jpeg",
      ".jpeg": "image/jpeg",
      ".webp": "image/webp",
      ".bmp": "image/bmp",
      ".mp4": "video/mp4",
      ".mov": "video/quicktime",
      ".webm": "video/webm",
      ".wav": "audio/wav",
      ".mp3": "audio/mpeg",
    }[ext] ?? "application/octet-stream"
  );
}

function ensureFile(filePath: string, allowed: Set<string>): void {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    throw new AppError("FILE_NOT_FOUND", `找不到文件：${filePath}`);
  }
  if (!allowed.has(path.extname(filePath).toLowerCase())) {
    throw new AppError("UNSUPPORTED_FILE", `不支持的文件格式：${path.extname(filePath)}`);
  }
}

function hashFile(filePath: string): string {
  const stat = fs.statSync(filePath);
  const cacheKey = `${path.resolve(filePath).toLowerCase()}\0${stat.size}\0${stat.mtimeMs}\0${stat.ctimeMs}`;
  const cached = FILE_HASH_CACHE.get(cacheKey);
  if (cached) return cached;
  const hash = crypto.createHash("sha256");
  const descriptor = fs.openSync(filePath, "r");
  const buffer = Buffer.allocUnsafe(4 * 1024 * 1024);
  try {
    let bytesRead = 0;
    do {
      bytesRead = fs.readSync(descriptor, buffer, 0, buffer.length, null);
      if (bytesRead > 0) hash.update(buffer.subarray(0, bytesRead));
    } while (bytesRead > 0);
  } finally {
    fs.closeSync(descriptor);
  }
  const digest = hash.digest("hex");
  FILE_HASH_CACHE.set(cacheKey, digest);
  if (FILE_HASH_CACHE.size > 512) FILE_HASH_CACHE.delete(FILE_HASH_CACHE.keys().next().value!);
  return digest;
}

function samePath(left: string, right: string): boolean {
  return path.resolve(left).toLowerCase() === path.resolve(right).toLowerCase();
}

function safeOutputName(value: string): string {
  const sanitized = path.basename(value).replace(/[<>:"/\\|?*]+/g, "-").trim();
  return sanitized || "result.mp4";
}

function platformResultExtension(result: Pick<PlatformResult, "mediaKind" | "name" | "outputUrl" | "previewUrl">): string {
  const candidates = [result.outputUrl, result.name, result.previewUrl];
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const pathname = /^https?:\/\//i.test(candidate) ? new URL(candidate).pathname : candidate;
      const extension = path.extname(pathname).toLowerCase();
      if ([".mp4", ".mov", ".webm", ".png", ".jpg", ".jpeg", ".webp"].includes(extension)) return extension;
    } catch {
      // Try the next available name or URL.
    }
  }
  return result.mediaKind === "image" ? ".jpg" : ".mp4";
}

function automaticPortraitDisplayName(reference: ReferenceAsset): string {
  const suffix = reference.id.slice(0, 6);
  const base = path.parse(reference.name).name.trim().replace(/\s+/g, " ") || "自动角色";
  return `${base.slice(0, Math.max(1, 49 - suffix.length))}-${suffix}`;
}

function normalizePlatformUrl(rawUrl: string | undefined): string {
  const value = rawUrl?.trim() ?? "";
  if (!value) return "";
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new AppError("INVALID_PLATFORM_URL", "心影生成链接不是有效网址");
  }
  if (url.protocol !== "https:" || url.hostname !== "blueaivideo.com" || !["/avpAgent", "/agentlab"].includes(url.pathname)) {
    throw new AppError("INVALID_PLATFORM_URL", "心影生成链接必须是官网 AgentLab 或旧版 avpAgent 页面");
  }
  if (!url.searchParams.get("projectId")) {
    throw new AppError("INVALID_PLATFORM_URL", "心影项目链接缺少 projectId");
  }
  // Old avpAgent links now redirect to designer/creation. Preserve the bound
  // project/session but explicitly select AgentLab's generation tab.
  url.pathname = "/agentlab";
  url.searchParams.delete("view");
  url.searchParams.delete("homeView");
  url.searchParams.set("tab", "generation");
  return url.toString();
}

function remoteProjectIdFromUrl(rawUrl: string): string {
  try {
    return new URL(rawUrl).searchParams.get("projectId") ?? "";
  } catch {
    return "";
  }
}

function validateProjectSettings(input: Pick<Project, "modelName" | "mode" | "aspectRatio" | "duration" | "resolution"> & Partial<Pick<Project, "videoFormat" | "imageBackground">>): void {
  if (input.imageBackground !== undefined && !validImageBackground(input.imageBackground)) throw new AppError("INVALID_IMAGE_BACKGROUND", "图片背景设置无效，请重新选择；未改为模型默认");
  if (!PROJECT_MODES.has(input.mode)) throw new AppError("INVALID_MODE", `不支持的生成模式：${input.mode}`);
  if (!ASPECT_RATIOS.has(input.aspectRatio)) throw new AppError("INVALID_ASPECT_RATIO", `不支持的画面比例：${input.aspectRatio}`);
  if (!Number.isInteger(input.duration) || input.duration < 4 || input.duration > 30) {
    throw new AppError("INVALID_DURATION", "心影当前视频时长必须是 4 到 30 秒的整数");
  }
  if (!RESOLUTIONS.has(input.resolution)) throw new AppError("INVALID_RESOLUTION", `不支持的分辨率：${input.resolution}`);
  if (input.videoFormat && !VIDEO_FORMATS.has(input.videoFormat)) throw new AppError("INVALID_VIDEO_FORMAT", `不支持的视频格式：${input.videoFormat}`);
  const profile = modelProfile(input.modelName);
  if (input.mode === "image-generation" && profile?.outputKind !== "image") throw new AppError("MODEL_MODE_MISMATCH", "图片生成必须选择已适配的图片模型，不能使用视频模型或未知模型提交");
  if (!profile) return;
  if (input.mode === "image-generation" && input.imageBackground !== undefined && input.imageBackground !== "default" && !profile.imageBackgrounds?.includes(input.imageBackground)) throw new AppError("MODEL_IMAGE_BACKGROUND_MISMATCH", "所选图片模型不支持此背景模式，请明确选择；未关闭透明背景或改用默认值");
  if (!profile.modes.includes(input.mode)) {
    throw new AppError("MODEL_MODE_MISMATCH", `${profile.shortName} 当前不支持该生成模式`);
  }
  if (!profile.aspectRatios.includes(input.aspectRatio)) {
    throw new AppError("MODEL_ASPECT_RATIO_MISMATCH", `${profile.shortName} 不支持画面比例：${input.aspectRatio}`);
  }
  if (input.resolution !== "auto" && !profile.resolutions.includes(input.resolution)) {
    throw new AppError("MODEL_RESOLUTION_MISMATCH", `${profile.shortName} 不支持分辨率：${input.resolution}`);
  }
  if (input.duration < profile.minDuration || input.duration > profile.maxDuration) {
    throw new AppError("MODEL_DURATION_MISMATCH", `${profile.shortName} 当前时长范围为 ${profile.minDuration} 到 ${profile.maxDuration} 秒`);
  }
  if (input.mode !== "image-generation" && input.videoFormat && !profile.videoFormats.includes(input.videoFormat)) {
    throw new AppError("MODEL_VIDEO_FORMAT_MISMATCH", `${profile.shortName} 不支持视频格式：${input.videoFormat.toUpperCase()}`);
  }
}

function materialLimitWarnings(modelName: string, kinds: Array<"image" | "video" | "audio" | "unknown">): string[] {
  const profile = modelProfile(modelName);
  if (!profile) return [];
  const counts = kinds.reduce((result, kind) => {
    const normalized = kind === "unknown" ? "image" : kind;
    result[normalized] += 1;
    return result;
  }, { image: 0, video: 0, audio: 0 });
  const warnings: string[] = [];
  if (kinds.length > profile.materialLimits.maxTotal) {
    warnings.push(`${profile.shortName} 参考素材合计最多 ${profile.materialLimits.maxTotal} 项，当前为 ${kinds.length} 项`);
  }
  if (counts.image > profile.materialLimits.image) {
    warnings.push(`${profile.shortName} 最多使用 ${profile.materialLimits.image} 张图片（含虚拟人像），当前为 ${counts.image} 张`);
  }
  if (counts.video > profile.materialLimits.video) {
    warnings.push(`${profile.shortName} 最多使用 ${profile.materialLimits.video} 条视频，当前为 ${counts.video} 条`);
  }
  if (counts.audio > profile.materialLimits.audio) {
    warnings.push(`${profile.shortName} 最多使用 ${profile.materialLimits.audio} 条音频，当前为 ${counts.audio} 条`);
  }
  return warnings;
}

function normalizePortraitIds(value: string[] | undefined): string[] {
  if (!value) return [];
  const normalized = value.map((item) => item.trim()).filter(Boolean);
  if (normalized.length !== new Set(normalized).size) throw new AppError("DUPLICATE_PLATFORM_PORTRAIT", "虚拟人像不能重复选择");
  return normalized;
}

function validateRemotePortraitUrl(rawUrl: string): string {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new AppError("INVALID_PORTRAIT_PREVIEW", "心影虚拟人像预览地址无效");
  }
  const allowed = url.protocol === "https:" && (url.hostname === "blueaivideo.com" || url.hostname.endsWith(".blueaivideo.com") || url.hostname === "bluemediacdn.com" || url.hostname.endsWith(".bluemediacdn.com"));
  if (!allowed) throw new AppError("INVALID_PORTRAIT_PREVIEW", "心影虚拟人像预览地址不在允许域名内");
  return url.toString();
}

function validatePortraitMetadata(portrait: Pick<PortraitAsset, "displayName" | "gender" | "ageGroup" | "ethnicity" | "applicationScope">): void {
  if (!portrait.displayName.trim() || portrait.displayName.trim().length > 50) {
    throw new AppError("INVALID_PORTRAIT_NAME", "虚拟人像名称必须是 1 到 50 个字符");
  }
  if (!PORTRAIT_GENDERS.has(portrait.gender)) throw new AppError("INVALID_PORTRAIT_GENDER", "请选择虚拟人像性别");
  if (!PORTRAIT_AGE_GROUPS.has(portrait.ageGroup)) throw new AppError("INVALID_PORTRAIT_AGE", "请选择虚拟人像年龄段");
  if (!PORTRAIT_ETHNICITIES.has(portrait.ethnicity)) throw new AppError("INVALID_PORTRAIT_ETHNICITY", "请选择虚拟人像人种");
  if (!PORTRAIT_SCOPES.has(portrait.applicationScope)) throw new AppError("INVALID_PORTRAIT_SCOPE", "请选择有效的虚拟人像应用范围");
}

export class XinyingService {
  private resultEditsClosing = false;
  private readonly resultEditOperations = new Set<Promise<unknown>>();
  private readonly jobChangeListeners = new Set<(ids: readonly string[]) => void>();
  private readonly pendingJobChanges = new Set<string>();
  private jobChangeScheduled = false;

  /** Local wake hints, never receipts. Consumers must reread committed jobs. */
  onJobsChanged(listener: (ids: readonly string[]) => void): () => void {
    this.jobChangeListeners.add(listener);
    return () => { this.jobChangeListeners.delete(listener); };
  }

  private notifyJobsChanged(ids: readonly string[]): void {
    if (!this.jobChangeListeners.size || !ids.length) return;
    this.database.afterCommit(() => {
      if (!this.jobChangeListeners.size) return;
      for (const id of ids) this.pendingJobChanges.add(id);
      if (this.jobChangeScheduled) return;
      this.jobChangeScheduled = true;
      queueMicrotask(() => {
        this.jobChangeScheduled = false;
        const changed = Object.freeze([...this.pendingJobChanges]);
        this.pendingJobChanges.clear();
        if (!this.database.db.open) return;
        for (const listener of [...this.jobChangeListeners]) {
          if (!this.jobChangeListeners.has(listener)) continue;
          try { listener(changed); } catch {
            process.stderr.write("[jobs] change observer failed; periodic reconciliation remains active\n");
          }
        }
      });
    });
  }

  async shutdownResultEdits(): Promise<void> {
    this.resultEditsClosing = true;
    await Promise.allSettled([...this.resultEditOperations]);
  }

  constructor(
    readonly database: XinyingDatabase,
    readonly paths: AppPaths,
  ) {
    this.backfillPortraitSourceReferences();
    this.backfillSharedMediaLibrary();
    this.reconcileResultAnnotations();
  }

  private backfillPortraitSourceReferences(): void {
    const candidates = this.database.db.prepare(
      "SELECT id, name FROM portrait_assets WHERE source_reference_id IS NULL",
    ).all() as Array<{ id: string; name: string }>;
    const update = this.database.db.prepare("UPDATE portrait_assets SET source_reference_id = ? WHERE id = ?");
    for (const candidate of candidates) {
      const referenceId = path.parse(candidate.name).name;
      if (this.database.rows.reference(referenceId)) update.run(referenceId, candidate.id);
    }
  }

  private backfillSharedMediaLibrary(): void {
    const migrationKey = "shared_media_library_migration_v1";
    const migrated = this.database.db.prepare("SELECT 1 FROM settings WHERE key = ?").get(migrationKey);
    if (migrated) return;
    const rows = this.database.db.prepare(
      "SELECT * FROM reference_assets WHERE source_shared_media_id IS NULL ORDER BY created_at ASC",
    ).all() as Array<{ id: string; name: string; file_path: string }>;
    const update = this.database.db.prepare("UPDATE reference_assets SET source_shared_media_id = ? WHERE id = ?");
    for (const row of rows) {
      if (!fs.existsSync(row.file_path)) continue;
      const shared = this.ensureSharedMediaAsset(row.file_path, row.name);
      update.run(shared.id, row.id);
    }
    this.database.db.prepare("INSERT INTO settings (key, value_json, updated_at) VALUES (?, 'true', ?)")
      .run(migrationKey, now());
  }

  listProjects(): Project[] {
    return this.database.rows.projects().map((row) => this.database.mapProject(row));
  }

  getProject(id: string): Project {
    const row = this.database.rows.project(id);
    if (!row) throw new AppError("PROJECT_NOT_FOUND", `项目不存在：${id}`);
    return this.database.mapProject(row);
  }

  getPlatformCatalog(): PlatformCatalogSnapshot {
    const row = this.database.db.prepare("SELECT value_json FROM settings WHERE key = 'platform_catalog'").get() as { value_json: string } | undefined;
    if (!row) return EMPTY_PLATFORM_CATALOG;
    try {
      const parsed = JSON.parse(row.value_json) as PlatformCatalogSnapshot;
      return {
        ...EMPTY_PLATFORM_CATALOG,
        ...parsed,
        workspaces: Array.isArray(parsed.workspaces) ? parsed.workspaces : [],
        projects: Array.isArray(parsed.projects) ? parsed.projects : [],
        customerOptions: Array.isArray(parsed.customerOptions) ? parsed.customerOptions : [],
        creationTypeOptions: Array.isArray(parsed.creationTypeOptions) ? parsed.creationTypeOptions : [],
      };
    } catch {
      return EMPTY_PLATFORM_CATALOG;
    }
  }

  mediaAnalysisCache(filePaths: string[]): MediaAnalysisCacheEntry[] {
    const lookup = this.database.db.prepare(
      "SELECT mime_type, contains_person, checked_at FROM media_analysis_cache WHERE sha256 = ?",
    );
    return filePaths.map((inputPath) => {
      const filePath = path.resolve(inputPath);
      ensureFile(filePath, REFERENCE_EXTENSIONS);
      const mimeType = mimeFromExtension(filePath);
      const mediaKind = mediaKindFromMime(mimeType);
      const sha256 = hashFile(filePath);
      if (mediaKind === "audio") {
        return { path: filePath, sha256, mimeType, mediaKind, hit: true, containsPerson: null, checkedAt: null };
      }
      const row = lookup.get(sha256) as { mime_type: string; contains_person: number; checked_at: string } | undefined;
      return {
        path: filePath,
        sha256,
        mimeType,
        mediaKind,
        hit: Boolean(row),
        containsPerson: row ? Boolean(row.contains_person) : null,
        checkedAt: row?.checked_at ?? null,
      };
    });
  }

  private rememberDirectorMediaAnalyses(manifest: DirectorManifest): void {
    const nativeImageAudit = this.directorUsesNativeImageAudit(manifest);
    const statement = this.database.db.prepare(`INSERT INTO media_analysis_cache
      (sha256, mime_type, contains_person, checked_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(sha256) DO UPDATE SET
        mime_type = excluded.mime_type,
        contains_person = CASE
          WHEN media_analysis_cache.contains_person = 1 OR excluded.contains_person = 1 THEN 1
          ELSE 0
        END,
        checked_at = excluded.checked_at`);
    const timestamp = now();
    this.database.transaction(() => {
      for (const material of manifest.materials) {
        if (material.kind !== "file" || material.containsPerson === undefined) continue;
        const mimeType = mimeFromExtension(material.path);
        if (mediaKindFromMime(mimeType) === "audio" || nativeImageAudit && mimeType.startsWith("image/")) continue;
        statement.run(hashFile(material.path), mimeType, material.containsPerson ? 1 : 0, timestamp);
      }
    });
  }

  syncPlatformCatalog(catalog: PlatformCatalogSnapshot): PlatformCatalogSnapshot {
    const previousProjects = new Map(this.getPlatformCatalog().projects.map((project) => [project.id, project]));
    const projectsWithStableBindings = catalog.projects.map((project) => {
      const previous = previousProjects.get(project.id);
      return {
        ...project,
        remoteId: project.remoteId || previous?.remoteId || "",
        homeUrl: project.homeUrl || previous?.homeUrl || "",
      };
    });
    const workspaceIds = new Set<string>();
    for (const workspace of catalog.workspaces) {
      if (!workspace.id.trim() || !workspace.name.trim() || workspaceIds.has(workspace.id)) {
        throw new AppError("INVALID_PLATFORM_CATALOG", "心影空间目录包含无效或重复空间");
      }
      workspaceIds.add(workspace.id);
    }
    const projectIds = new Set<string>();
    for (const project of projectsWithStableBindings) {
      if (!project.id.trim() || !project.name.trim() || !workspaceIds.has(project.workspaceId) || projectIds.has(project.id)) {
        throw new AppError("INVALID_PLATFORM_CATALOG", "心影项目目录包含无效、重复或无归属的项目");
      }
      projectIds.add(project.id);
    }
    const normalized: PlatformCatalogSnapshot = {
      ...catalog,
      workspaces: [...catalog.workspaces].sort((a, b) => a.sortOrder - b.sortOrder),
      projects: [...projectsWithStableBindings].sort((a, b) => a.sortOrder - b.sortOrder),
      customerOptions: [...new Set(catalog.customerOptions.map((item) => item.trim()).filter(Boolean))],
      creationTypeOptions: [...new Set(catalog.creationTypeOptions.map((item) => item.trim()).filter(Boolean))],
      syncedAt: catalog.syncedAt || now(),
    };
    this.database.db.prepare(`INSERT INTO settings (key, value_json, updated_at) VALUES ('platform_catalog', ?, ?)
      ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`)
      .run(JSON.stringify(normalized), now());
    return normalized;
  }

  bindPlatformProject(binding: PlatformProjectBinding): Project {
    const catalog = this.getPlatformCatalog();
    const workspaces = catalog.workspaces.map((item) => item.id === binding.workspace.id ? binding.workspace : item);
    if (!workspaces.some((item) => item.id === binding.workspace.id)) workspaces.push(binding.workspace);
    const projects = catalog.projects.map((item) => item.id === binding.project.id ? binding.project : item);
    if (!projects.some((item) => item.id === binding.project.id)) projects.push(binding.project);
    this.syncPlatformCatalog({
      ...catalog,
      workspaces: workspaces.map((item) => ({ ...item, isCurrent: item.id === binding.workspace.id })),
      projects: projects.map((item) => ({ ...item, isCurrent: item.id === binding.project.id })),
      currentWorkspaceId: binding.workspace.id,
      currentProjectId: binding.project.id,
      syncedAt: now(),
    });
    const existing = this.listProjects().find((item) => item.platformProjectId === binding.project.id
      || (binding.project.remoteId && remoteProjectIdFromUrl(item.platformUrl) === binding.project.remoteId));
    if (existing) {
      return this.updateProject(existing.id, {
        platformUrl: binding.generationUrl,
        platformWorkspaceId: binding.workspace.id,
        platformProjectId: binding.project.id,
      });
    }
    return this.createProject({
      name: binding.project.name,
      platformUrl: binding.generationUrl,
      platformWorkspaceId: binding.workspace.id,
      platformProjectId: binding.project.id,
    });
  }

  createProject(input: ProjectInput): Project {
    const name = input.name?.trim();
    if (!name) throw new AppError("INVALID_PROJECT", "项目名称不能为空");
    const timestamp = now();
    const project: Project = {
      id: crypto.randomUUID(),
      name,
      description: input.description?.trim() ?? "",
      prompt: input.prompt ?? "",
      modelName: input.modelName?.trim() ?? DEFAULT_XINYING_MODEL,
      platformUrl: normalizePlatformUrl(input.platformUrl),
      platformWorkspaceId: input.platformWorkspaceId?.trim() ?? (input.platformUrl ? "legacy" : ""),
      platformProjectId: input.platformProjectId?.trim() ?? (input.platformUrl ? remoteProjectIdFromUrl(input.platformUrl) : ""),
      mode: input.mode ?? "reference-to-video",
      aspectRatio: input.aspectRatio ?? "16:9",
      duration: input.duration ?? 5,
      resolution: input.resolution ?? "auto",
      audioEnabled: input.audioEnabled ?? true,
      videoFormat: input.videoFormat ?? "mp4",
      networkEnabled: input.networkEnabled ?? true,
      ...generationOptions({ ...input, modelName: input.modelName ?? DEFAULT_XINYING_MODEL }),
      portraitIds: normalizePortraitIds(input.portraitIds),
      materialOrder: [],
      status: "draft",
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    project.materialOrder = reconcileMaterialOrder(input.materialOrder, project.portraitIds, []);
    if (project.draftMode) { project.resolution = "480p"; project.videoFormat = "mp4"; }
    validateProjectSettings(project);
    this.validatePlatformPortraitSelection(project.portraitIds);
    this.database.db
      .prepare(`INSERT INTO projects
        (id, name, description, prompt, model_name, platform_url, platform_workspace_id, platform_project_id, mode, aspect_ratio, duration, resolution, audio_enabled, video_format, network_enabled, generation_options_json, portrait_ids_json, material_order_json, status, created_at, updated_at)
        VALUES (@id, @name, @description, @prompt, @modelName, @platformUrl, @platformWorkspaceId, @platformProjectId, @mode, @aspectRatio, @duration, @resolution, @audioEnabled, @videoFormat, @networkEnabled, @generationOptionsJson, @portraitIdsJson, @materialOrderJson, @status, @createdAt, @updatedAt)`)
      .run({ ...project, generationOptionsJson: JSON.stringify(generationOptions(project)), audioEnabled: project.audioEnabled ? 1 : 0, networkEnabled: project.networkEnabled ? 1 : 0, portraitIdsJson: JSON.stringify(project.portraitIds), materialOrderJson: JSON.stringify(project.materialOrder) });
    return project;
  }

  /** Called inside the same transaction as the accepted local draft change.
   * Keep the ordered log so a renderer can replay multiple missed transitions.
   */
  recordStudioHandoff(projectId: string, input: Omit<StudioHandoff, "sequence">): Project {
    return this.database.transaction(() => {
      const project = this.getProject(projectId);
      const row = this.database.db.prepare("SELECT project_id, data_json FROM studio_handoffs WHERE id = ?").get(input.id) as { project_id: string; data_json: string } | undefined;
      if (row) {
        const { sequence: _sequence, ...saved } = JSON.parse(row.data_json) as StudioHandoff;
        if (row.project_id !== projectId || saved.id !== input.id || saved.backupId !== input.backupId || saved.kind !== input.kind
          || saved.restoredBackupId !== input.restoredBackupId || saved.count !== input.count) throw new Error("工作台交接编号冲突，未覆盖原记录");
        return project;
      }
      const receipt: StudioHandoff = { ...input, sequence: (project.studioHandoff?.sequence ?? 0) + 1 };
      this.database.db.prepare("INSERT INTO studio_handoffs (project_id, sequence, id, data_json) VALUES (?, ?, ?, ?)").run(projectId, receipt.sequence, receipt.id, JSON.stringify(receipt));
      this.database.db.prepare("UPDATE projects SET studio_handoff_json = ? WHERE id = ?").run(JSON.stringify(receipt), projectId);
      return this.getProject(projectId);
    });
  }

  studioHandoffs(projectId: string, afterSequence: number): StudioHandoffPage {
    const project = this.getProject(projectId); const head = project.studioHandoff?.sequence ?? 0;
    if (!Number.isSafeInteger(afterSequence) || afterSequence < 0 || afterSequence > head) throw new Error("工作台交接游标无效，请保留草稿并重新核对");
    const rows = this.database.db.prepare("SELECT data_json FROM studio_handoffs WHERE project_id = ? AND sequence > ? ORDER BY sequence LIMIT 50").all(projectId, afterSequence) as Array<{ data_json: string }>;
    return { items: rows.map(row => JSON.parse(row.data_json)), head };
  }

  updateProject(id: string, input: Partial<ProjectInput>, guard?: ProjectUpdateGuard): Project {
    const current = this.getProject(id);
    if (guard !== undefined && (!guard || !Object.prototype.hasOwnProperty.call(guard, "studioHandoffId") || (guard.studioHandoffId !== null && typeof guard.studioHandoffId !== "string") || guard.studioHandoffId !== (current.studioHandoff?.id ?? null))) {
      throw new AppError("STUDIO_HANDOFF_CHANGED", "工作台已填入或恢复新内容，旧编辑器的延迟保存已停止；请等待刷新后继续，原输入保留在本机备份");
    }
    const next: Project = {
      ...current,
      ...(input.name !== undefined ? { name: input.name.trim() } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.prompt !== undefined ? { prompt: input.prompt } : {}),
      ...(input.modelName !== undefined ? { modelName: input.modelName.trim() } : {}),
      ...(input.platformUrl !== undefined ? { platformUrl: normalizePlatformUrl(input.platformUrl) } : {}),
      ...(input.platformWorkspaceId !== undefined ? { platformWorkspaceId: input.platformWorkspaceId.trim() } : {}),
      ...(input.platformProjectId !== undefined ? { platformProjectId: input.platformProjectId.trim() } : {}),
      ...(input.mode !== undefined ? { mode: input.mode } : {}),
      ...(input.aspectRatio !== undefined ? { aspectRatio: input.aspectRatio } : {}),
      ...(input.duration !== undefined ? { duration: input.duration } : {}),
      ...(input.resolution !== undefined ? { resolution: input.resolution } : {}),
      ...(input.audioEnabled !== undefined ? { audioEnabled: input.audioEnabled } : {}),
      ...(input.videoFormat !== undefined ? { videoFormat: input.videoFormat } : {}),
      ...(input.networkEnabled !== undefined ? { networkEnabled: input.networkEnabled } : {}),
      ...(input.historySource !== undefined ? { historySource: input.historySource } : {}),
      ...generationOptions({ ...current, ...input }),
      ...(input.portraitIds !== undefined ? { portraitIds: normalizePortraitIds(input.portraitIds) } : {}),
      updatedAt: now(),
    };
    const references = this.listReferences(id);
    next.materialOrder = reconcileMaterialOrder(
      input.materialOrder ?? current.materialOrder,
      next.portraitIds,
      references.map((reference) => reference.id),
    );
    if (!next.name) throw new AppError("INVALID_PROJECT", "项目名称不能为空");
    if (next.historySource && !historySourceMatches(next.historySource, next.platformUrl)) {
      // Switching conversations exits the old history draft; never carry it to another session.
      if (input.historySource === undefined && input.platformUrl !== undefined) next.historySource = null;
      else throw new AppError("HISTORY_SCOPE_MISMATCH", "历史记录不属于当前项目对话，请重新选择后编辑");
    }
    if (next.draftMode) { next.resolution = "480p"; next.videoFormat = "mp4"; }
    // Execution ownership belongs to the explicitly applied plan, not any
    // later website/history selection or stale renderer draft.
    if (next.platformUrl !== current.platformUrl || next.platformWorkspaceId !== current.platformWorkspaceId
      || next.platformProjectId !== current.platformProjectId || next.historySource) delete next.generationExecution;
    validateProjectSettings(next);
    if (input.portraitIds !== undefined && !next.historySource) this.validatePlatformPortraitSelection(next.portraitIds);

    this.database.db.prepare(`UPDATE projects SET
      name = @name, description = @description, prompt = @prompt, model_name = @modelName,
      platform_url = @platformUrl, platform_workspace_id = @platformWorkspaceId, platform_project_id = @platformProjectId, mode = @mode,
      aspect_ratio = @aspectRatio, duration = @duration, resolution = @resolution,
      audio_enabled = @audioEnabled, video_format = @videoFormat, network_enabled = @networkEnabled,
      portrait_ids_json = @portraitIdsJson, material_order_json = @materialOrderJson,
      status = @status, updated_at = @updatedAt, generation_options_json = @generationOptionsJson, history_source_json = @historySourceJson
      WHERE id = @id`).run({ ...next, historySourceJson: JSON.stringify(next.historySource ?? null), generationOptionsJson: JSON.stringify({ ...generationOptions(next), ...(next.generationExecution ? { generationExecution: next.generationExecution } : {}) }), audioEnabled: next.audioEnabled ? 1 : 0, networkEnabled: next.networkEnabled ? 1 : 0, portraitIdsJson: JSON.stringify(next.portraitIds), materialOrderJson: JSON.stringify(next.materialOrder) });
    if (input.materialOrder !== undefined) this.persistReferencePositions(id, next.materialOrder);
    return next;
  }

  rememberProjectConversation(projectId: string, generationUrl?: string, platformTaskId?: string): Project {
    const project = this.getProject(projectId);
    let target: URL | null = null;
    let current: URL | null = null;
    try {
      current = project.platformUrl ? new URL(project.platformUrl) : null;
    } catch {
      current = null;
    }
    if (generationUrl) {
      try {
        target = new URL(normalizePlatformUrl(generationUrl));
      } catch {
        target = null;
      }
    }
    if (!target?.searchParams.get("sessionId") && !current?.searchParams.get("sessionId") && platformTaskId?.startsWith("chat:")) {
      const parts = platformTaskId.split(":");
      if (current && parts.length === 4 && parts[1] && parts[2] && parts[2] !== "uninitialized") {
        target = new URL(current.toString());
        target.searchParams.set("projectId", parts[1]);
        target.searchParams.set("sessionId", parts[2]);
      }
    }
    const sessionId = target?.searchParams.get("sessionId") ?? "";
    if (!target || !sessionId) return project;
    // A job queued in A may report after the user has selected B. Its receipt
    // must never silently switch the project's next generation back to A.
    const selectedSessionId = current?.searchParams.get("sessionId");
    if (selectedSessionId && selectedSessionId !== sessionId) return project;
    const currentRemoteId = remoteProjectIdFromUrl(project.platformUrl);
    if (currentRemoteId && target.searchParams.get("projectId") !== currentRemoteId) return project;
    const normalized = target.toString();
    return normalized === project.platformUrl ? project : this.updateProject(projectId, { platformUrl: normalized });
  }

  directorUsesNativeImageAudit(manifest: DirectorManifest): boolean {
    return nativeImageAuditEnabled({ ...this.getProject(manifest.projectId), ...manifest.settings });
  }

  validateDirectorRun(manifest: DirectorManifest): DirectorRunValidation {
    const project = this.getProject(manifest.projectId);
    if (manifest.version !== 1) throw new AppError("DIRECTOR_MANIFEST_VERSION_UNSUPPORTED", `不支持的导演任务清单版本：${manifest.version}`);
    if (!manifest.prompt.trim()) throw new AppError("DIRECTOR_PROMPT_EMPTY", "导演任务提示词不能为空");
    if (!Number.isInteger(manifest.count) || manifest.count < 1 || manifest.count > 20) {
      throw new AppError("INVALID_GENERATION_COUNT", "单次导演任务生成数量必须是 1 到 20 的整数");
    }
    const settings = manifest.settings ?? {};
    const targetModelName = settings.modelName ?? project.modelName;
    const nativeImageAudit = this.directorUsesNativeImageAudit(manifest);

    const seenFiles = new Set<string>();
    const seenPortraits = new Set<string>();
    const materialKinds: Array<"image" | "video" | "audio" | "unknown"> = [];
    for (const material of manifest.materials) {
      if (material.kind === "platform-portrait") {
        if (seenPortraits.has(material.portraitId)) throw new AppError("DUPLICATE_PLATFORM_PORTRAIT", "导演任务不能重复使用同一个心影虚拟人像");
        seenPortraits.add(material.portraitId);
        const portrait = this.listPlatformPortraits().find((item) => item.id === material.portraitId);
        if (!portrait?.available) throw new AppError("PLATFORM_PORTRAIT_NOT_AVAILABLE", `心影虚拟人像不可用：${material.portraitId}`);
        if (project.platformWorkspaceId && portrait.workspaceId !== project.platformWorkspaceId) {
          throw new AppError("PLATFORM_PORTRAIT_WORKSPACE_MISMATCH", `虚拟人像不属于当前心影空间：${portrait.displayName}`);
        }
        materialKinds.push(portrait.mediaKind);
        continue;
      }
      ensureFile(material.path, REFERENCE_EXTENSIONS);
      const mediaKind = mediaKindFromMime(mimeFromExtension(material.path));
      materialKinds.push(mediaKind);
      if ((mediaKind === "video" || mediaKind === "image" && !nativeImageAudit) && material.containsPerson === undefined) {
        throw new AppError(
          "DIRECTOR_PERSON_CHECK_REQUIRED",
          `图片或视频必须先完成人物检查并填写 containsPerson；有人填 true、确认完全无人填 false：${material.path}`,
        );
      }
      const fingerprint = hashFile(material.path);
      const cached = mediaKind === "image" && nativeImageAudit ? undefined : this.database.db.prepare(
        "SELECT contains_person FROM media_analysis_cache WHERE sha256 = ?",
      ).get(fingerprint) as { contains_person: number } | undefined;
      if (cached?.contains_person === 1 && material.containsPerson === false) {
        throw new AppError(
          "DIRECTOR_PERSON_CACHE_CONFLICT",
          `该素材此前已确认包含人物，不能降级为普通参考素材：${material.path}`,
        );
      }
      if (seenFiles.has(fingerprint)) throw new AppError("DUPLICATE_DIRECTOR_MATERIAL", `导演任务不能重复使用同一份本地素材：${material.path}`);
      seenFiles.add(fingerprint);
      if (requiresDirectorPortraitAuthorization(material, nativeImageAudit) && mediaKind === "audio") {
        throw new AppError("AUDIO_PORTRAIT_UNSUPPORTED", `音频不能授权为虚拟人像：${material.path}`);
      }
    }

    const limitWarnings = materialLimitWarnings(targetModelName, materialKinds);
    if (limitWarnings.length) throw new AppError("DIRECTOR_MATERIAL_LIMIT", limitWarnings.join("；"));

    validateProjectSettings({
      modelName: targetModelName,
      mode: settings.mode ?? project.mode,
      aspectRatio: settings.aspectRatio ?? project.aspectRatio,
      duration: settings.duration ?? project.duration,
      resolution: (settings.draftMode ?? project.draftMode) ? "480p" : settings.resolution ?? project.resolution,
      videoFormat: (settings.draftMode ?? project.draftMode) ? "mp4" : settings.videoFormat ?? project.videoFormat,
      imageBackground: settings.imageBackground ?? project.imageBackground,
    });
    return {
      manifest,
      project,
      materialCount: manifest.materials.length,
      authorizationCount: manifest.materials.filter((item): item is DirectorFileMaterial => item.kind === "file")
        .filter((material) => requiresDirectorPortraitAuthorization(material, nativeImageAudit)).length,
      estimatedGenerationTasks: manifest.count,
    };
  }

  private reusablePlatformPortrait(filePath: string, workspaceId: string): PlatformPortrait | null {
    const sourceHash = hashFile(filePath);
    const localPortraits = this.listPortraits().filter((portrait) =>
      portrait.platformStatus === "approved" && fs.existsSync(portrait.filePath) && hashFile(portrait.filePath) === sourceHash);
    const available = this.listPlatformPortraits(workspaceId).filter((portrait) => portrait.available);
    for (const local of localPortraits) {
      let match = local.platformAssetId
        ? available.find((portrait) => portrait.platformAssetId === local.platformAssetId)
        : undefined;
      if (!match) {
        const named = available.filter((portrait) => portrait.displayName === local.displayName);
        if (named.length === 1) match = named[0];
      }
      if (match) {
        if (local.platformAssetId !== match.platformAssetId) {
          this.database.db.prepare("UPDATE portrait_assets SET platform_asset_id = ?, updated_at = ? WHERE id = ?")
            .run(match.platformAssetId, now(), local.id);
        }
        return match;
      }
    }
    return null;
  }

  private directorAuthorization(referenceId: string): {
    state: DirectorAuthorizationState;
    jobId: string | null;
  } {
    const portraits = this.listPortraits().filter((portrait) => portrait.sourceReferenceId === referenceId);
    const portraitIds = new Set(portraits.map((portrait) => portrait.id));
    const jobs = this.listJobsByKind("portrait-review").filter((job) => Boolean(job.portraitId && portraitIds.has(job.portraitId)));
    const latestJob = [...jobs].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0];
    const portrait = latestJob?.portraitId
      ? portraits.find((item) => item.id === latestJob.portraitId)
      : portraits[0];
    if (!portrait) return { state: "required", jobId: null };
    const state: DirectorAuthorizationState = portrait.platformStatus === "local" ? "required"
      : portrait.platformStatus === "queued" ? "queued"
        : portrait.platformStatus === "reviewing" ? "reviewing"
          : portrait.platformStatus === "approved" ? "approved"
            : portrait.platformStatus === "needs-human" ? "needs-human"
              : "rejected";
    return { state, jobId: latestJob?.id ?? null };
  }

  prepareDirectorRun(manifest: DirectorManifest, options?: { preserveRemovedFiles?: boolean }): DirectorRunPreparation {
    if (manifest.execution !== undefined && !proLocalExecutionPolicy(manifest.execution)) throw new AppError("INVALID_EXECUTION_POLICY", "生成执行会话策略无效");
    const validation = this.validateDirectorRun(manifest);
    const nativeImageAudit = this.directorUsesNativeImageAudit(manifest);
    this.rememberDirectorMediaAnalyses(manifest);
    const project = validation.project;
    const existingReferences = this.listReferences(project.id);
    const selectedFiles = manifest.materials
      .filter((material): material is Extract<DirectorManifest["materials"][number], { kind: "file" }> => material.kind === "file")
      .map((material) => ({ material, shared: this.ensureSharedMediaAsset(material.path) }));
    const existingBySharedId = new Map(existingReferences
      .filter((reference) => reference.sourceSharedMediaId)
      .map((reference) => [reference.sourceSharedMediaId!, reference]));

    const reusableByPath = new Map<string, PlatformPortrait>();
    for (const { material } of selectedFiles) {
      if (!requiresDirectorPortraitAuthorization(material, nativeImageAudit)) continue;
      const reusable = this.reusablePlatformPortrait(material.path, project.platformWorkspaceId);
      if (reusable) reusableByPath.set(material.path, reusable);
    }
    const missingPaths = selectedFiles
      .filter(({ material, shared }) => !reusableByPath.has(material.path) && !existingBySharedId.has(shared.id))
      .map(({ material }) => material.path);
    if (missingPaths.length) this.addReferences(project.id, missingPaths);

    const referencesBySharedId = new Map(this.listReferences(project.id)
      .filter((reference) => reference.sourceSharedMediaId)
      .map((reference) => [reference.sourceSharedMediaId!, reference]));
    const selectedReferenceIds = new Set<string>();
    const selectedPortraitIds: string[] = [];
    const desiredOrder: string[] = [];
    const preparedMaterials: DirectorPreparedMaterial[] = [];

    manifest.materials.forEach((material, index) => {
      if (material.kind === "platform-portrait") {
        selectedPortraitIds.push(material.portraitId);
        desiredOrder.push(portraitMaterialKey(material.portraitId));
        preparedMaterials.push({
          index,
          kind: material.kind,
          sourcePath: null,
          referenceId: null,
          platformPortraitId: material.portraitId,
          role: null,
          containsPerson: null,
          authorizationState: "not-needed",
          authorizationJobId: null,
        });
        return;
      }
      const requiresAuthorization = requiresDirectorPortraitAuthorization(material, nativeImageAudit);
      // A director manifest is a new proposal, not a sparse workbench patch.
      // Match the plan editor's displayed default and never inherit an old
      // Character/first-frame role merely because this file copy was reused.
      // Actual positive person checks and explicit portrait requests still
      // force the authorization role above this default.
      const effectiveRole: ReferenceRole = requiresAuthorization ? "character" : material.role ?? "other";
      const reusable = reusableByPath.get(material.path);
      if (reusable) {
        selectedPortraitIds.push(reusable.id);
        desiredOrder.push(portraitMaterialKey(reusable.id));
        preparedMaterials.push({
          index,
          kind: material.kind,
          sourcePath: material.path,
          referenceId: null,
          platformPortraitId: reusable.id,
          role: effectiveRole,
          containsPerson: material.containsPerson ?? null,
          authorizationState: "approved",
          authorizationJobId: null,
        });
        return;
      }
      const shared = selectedFiles.find((entry) => entry.material === material)!.shared;
      const reference = referencesBySharedId.get(shared.id);
      if (!reference) throw new AppError("DIRECTOR_REFERENCE_IMPORT_FAILED", `未能把素材加入当前项目：${material.path}`);
      if (reference.role !== effectiveRole) this.updateReferenceRole(reference.id, effectiveRole);
      selectedReferenceIds.add(reference.id);
      desiredOrder.push(referenceMaterialKey(reference.id));
      const authorization = requiresAuthorization
        ? this.directorAuthorization(reference.id)
        : { state: "not-needed" as const, jobId: null };
      preparedMaterials.push({
        index,
        kind: material.kind,
        sourcePath: material.path,
        referenceId: reference.id,
        platformPortraitId: null,
        role: effectiveRole,
        containsPerson: material.containsPerson ?? null,
        authorizationState: authorization.state,
        authorizationJobId: authorization.jobId,
      });
    });

    if (manifest.replaceMaterials) {
      for (const reference of this.listReferences(project.id)) {
        if (!selectedReferenceIds.has(reference.id)) this.removeReference(reference.id, options?.preserveRemovedFiles);
      }
    }
    const currentAfterRemoval = this.getProject(project.id);
    const finalPortraitIds = manifest.replaceMaterials
      ? [...new Set(selectedPortraitIds)]
      : [...new Set([...currentAfterRemoval.portraitIds, ...selectedPortraitIds])];
    const remainingReferenceIds = this.listReferences(project.id).map((reference) => reference.id);
    const finalOrder = manifest.replaceMaterials
      ? desiredOrder
      : reconcileMaterialOrder([...currentAfterRemoval.materialOrder, ...desiredOrder], finalPortraitIds, remainingReferenceIds);
    const settings = manifest.settings ?? {};
    this.updateProject(project.id, {
      ...settings,
      prompt: manifest.prompt,
      historySource: null,
      portraitIds: finalPortraitIds,
      materialOrder: finalOrder,
    });
    // Only a manifest/plan may set this internal metadata. Ordinary project
    // inputs never grant it. An explicit legacy manifest clears prior policy.
    this.database.db.prepare("UPDATE projects SET generation_options_json = ? WHERE id = ?")
      .run(JSON.stringify({ ...generationOptions(this.getProject(project.id)), ...(manifest.execution ? { generationExecution: manifest.execution } : {}) }), project.id);
    const refreshedMaterials = preparedMaterials.map((material) => material.referenceId && material.authorizationState !== "not-needed"
      ? { ...material, ...(() => {
        const authorization = this.directorAuthorization(material.referenceId!);
        return { authorizationState: authorization.state, authorizationJobId: authorization.jobId };
      })() }
      : material);
    return {
      ...validation,
      project: this.getProject(project.id),
      materials: refreshedMaterials,
      authorizationReferenceIds: refreshedMaterials
        .filter((material) => material.referenceId && material.authorizationState !== "not-needed" && material.authorizationState !== "approved")
        .map((material) => material.referenceId!),
      preview: this.previewSubmission(project.id),
    };
  }

  private persistReferencePositions(projectId: string, materialOrder: readonly string[]): void {
    const referenceIds = materialOrder
      .map(parseMaterialKey)
      .filter((item): item is { kind: "reference"; id: string } => item?.kind === "reference")
      .map((item) => item.id);
    if (!referenceIds.length) return;
    const offset = referenceIds.length + 1000;
    this.database.db.prepare("UPDATE reference_assets SET position = position + ? WHERE project_id = ?").run(offset, projectId);
    const statement = this.database.db.prepare("UPDATE reference_assets SET position = ? WHERE id = ? AND project_id = ?");
    referenceIds.forEach((id, index) => statement.run(index, id, projectId));
  }

  removeProject(id: string): void {
    this.getProject(id);
    const active = this.database.rows.jobsByProject(id).map((row) => this.database.mapJob(row))
      .filter((job) => !TERMINAL_JOB_STATUSES.has(job.status));
    if (active.length) throw new AppError("PROJECT_HAS_ACTIVE_JOBS", "项目仍有关联的活动任务，请先在任务队列完成或取消这些任务");
    const assets = this.listReferences(id);
    this.database.db.prepare("DELETE FROM projects WHERE id = ?").run(id);
    for (const asset of assets) fs.rmSync(asset.filePath, { force: true });
  }

  listReferences(projectId: string): ReferenceAsset[] {
    this.getProject(projectId);
    return this.database.rows.references(projectId).map((row) => this.database.mapReference(row));
  }

  /** Internal local recovery only. The AI recovery service verifies immutable
   * app-owned bytes and obtains native approval before calling this method.
   * Restore historical draft values verbatim, not today's model defaults or
   * portrait catalog. Future submission must still pass normal validation.
   */
  restoreWorkbenchDraft(saved: Project, references: ReferenceAsset[]): Project {
    if (saved.generationExecution !== undefined && (!proLocalExecutionPolicy(saved.generationExecution) || saved.historySource)) throw new Error("备份执行策略无效，未恢复工作台");
    const current = this.getProject(saved.id);
    if (current.platformUrl !== saved.platformUrl || current.platformProjectId !== saved.platformProjectId || current.platformWorkspaceId !== saved.platformWorkspaceId) throw new Error("工作台会话已变化，未恢复旧目标");
    return this.database.transaction(() => {
      this.database.db.prepare("DELETE FROM reference_assets WHERE project_id = ?").run(saved.id);
      const insert = this.database.db.prepare(`INSERT INTO reference_assets
        (id, project_id, source_shared_media_id, name, file_path, mime_type, file_size, position, role, sha256, created_at)
        VALUES (@id, @projectId, @sourceSharedMediaId, @name, @filePath, @mimeType, @fileSize, @position, @role, @sha256, @createdAt)`);
      references.forEach(reference => {
        if (reference.projectId !== saved.id) throw new Error("恢复素材不属于此项目");
        insert.run(reference);
      });
      this.database.db.prepare(`UPDATE projects SET prompt = ?, model_name = ?, mode = ?, aspect_ratio = ?, duration = ?,
        resolution = ?, audio_enabled = ?, video_format = ?, network_enabled = ?, generation_options_json = ?,
        portrait_ids_json = ?, material_order_json = ?, history_source_json = ?, updated_at = ? WHERE id = ?`)
        .run(saved.prompt, saved.modelName, saved.mode, saved.aspectRatio, saved.duration, saved.resolution,
          saved.audioEnabled ? 1 : 0, saved.videoFormat, saved.networkEnabled ? 1 : 0, JSON.stringify({ ...generationOptions(saved), ...(saved.generationExecution ? { generationExecution: saved.generationExecution } : {}) }),
          JSON.stringify(saved.portraitIds), JSON.stringify(saved.materialOrder), JSON.stringify(saved.historySource ?? null),
          new Date(Math.max(Date.now(), Date.parse(current.updatedAt) + 1)).toISOString(), saved.id);
      return this.getProject(saved.id);
    });
  }

  listSharedMedia(): SharedMediaAsset[] {
    return this.database.rows.sharedMedia().map((row) => this.database.mapSharedMedia(row));
  }

  private ensureSharedMediaAsset(sourcePath: string, preferredName = path.basename(sourcePath)): SharedMediaAsset {
    ensureFile(sourcePath, REFERENCE_EXTENSIONS);
    const sha256 = hashFile(sourcePath);
    const existing = this.database.rows.sharedMediaByHash(sha256);
    if (existing) {
      if (!fs.existsSync(existing.file_path)) {
        fs.mkdirSync(path.dirname(existing.file_path), { recursive: true });
        fs.copyFileSync(sourcePath, existing.file_path);
      }
      return this.database.mapSharedMedia(existing);
    }

    const id = crypto.randomUUID();
    const extension = path.extname(sourcePath).toLowerCase();
    const targetPath = path.join(this.paths.sharedMediaDir, `${id}${extension}`);
    fs.mkdirSync(this.paths.sharedMediaDir, { recursive: true });
    fs.copyFileSync(sourcePath, targetPath);
    const stats = fs.statSync(targetPath);
    const timestamp = now();
    const asset: SharedMediaAsset = {
      id,
      name: path.basename(preferredName),
      filePath: targetPath,
      mimeType: mimeFromExtension(targetPath),
      mediaKind: mediaKindFromMime(mimeFromExtension(targetPath)),
      fileSize: stats.size,
      sha256,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    try {
      this.database.db.prepare(`INSERT INTO shared_media_assets
        (id, name, file_path, mime_type, file_size, sha256, created_at, updated_at)
        VALUES (@id, @name, @filePath, @mimeType, @fileSize, @sha256, @createdAt, @updatedAt)`).run(asset);
    } catch (error) {
      fs.rmSync(targetPath, { force: true });
      throw error;
    }
    return asset;
  }

  addSharedMedia(filePaths: string[]): SharedMediaAsset[] {
    filePaths.forEach((filePath) => ensureFile(filePath, REFERENCE_EXTENSIONS));
    filePaths.forEach((filePath) => this.ensureSharedMediaAsset(filePath));
    return this.listSharedMedia();
  }

  addSharedMediaToProject(projectId: string, id: string): ReferenceAsset[] {
    const row = this.database.rows.sharedMediaAsset(id);
    if (!row) throw new AppError("SHARED_MEDIA_NOT_FOUND", `共享素材不存在：${id}`);
    const asset = this.database.mapSharedMedia(row);
    return this.addReferences(projectId, [asset.filePath]);
  }

  removeSharedMediaFromProject(projectId: string, id: string): ReferenceAsset[] {
    const reference = this.listReferences(projectId).find((item) => item.sourceSharedMediaId === id);
    if (reference) this.removeReference(reference.id);
    return this.listReferences(projectId);
  }

  removeSharedMedia(id: string): void {
    const row = this.database.rows.sharedMediaAsset(id);
    if (!row) throw new AppError("SHARED_MEDIA_NOT_FOUND", `共享素材不存在：${id}`);
    const asset = this.database.mapSharedMedia(row);
    this.database.transaction(() => {
      this.database.db.prepare("UPDATE reference_assets SET source_shared_media_id = NULL WHERE source_shared_media_id = ?").run(id);
      this.database.db.prepare("DELETE FROM shared_media_assets WHERE id = ?").run(id);
    });
    fs.rmSync(asset.filePath, { force: true });
  }

  selectHistoryReferences(projectId: string, filePaths: string[]): ReferenceAsset[] {
    this.getProject(projectId);
    const selected = filePaths.map((filePath) => this.ensureSharedMediaAsset(filePath).id);
    const references = this.addReferences(projectId, filePaths);
    return [...new Set(selected)].map((id) => references.find((item) => item.sourceSharedMediaId === id)!);
  }

  addReferences(projectId: string, filePaths: string[]): ReferenceAsset[] {
    const project = this.getProject(projectId);
    if (!filePaths.length) return this.listReferences(projectId);
    filePaths.forEach((sourcePath) => ensureFile(sourcePath, REFERENCE_EXTENSIONS));
    const existing = this.listReferences(projectId);
    const selectedSharedMedia = filePaths.map((sourcePath) => this.ensureSharedMediaAsset(sourcePath));
    const existingSharedIds = new Set(existing.map((reference) => reference.sourceSharedMediaId).filter(Boolean));
    const uniqueSelections = selectedSharedMedia.filter((asset, index) =>
      !existingSharedIds.has(asset.id) && selectedSharedMedia.findIndex((candidate) => candidate.id === asset.id) === index);
    if (!uniqueSelections.length) return existing;
    const projectDir = path.join(this.paths.assetsDir, projectId);
    fs.mkdirSync(projectDir, { recursive: true });

    const addedIds: string[] = [];
    let hasFirstImage = existing.some((reference) => mediaKindFromMime(reference.mimeType) === "image");
    this.database.transaction(() => {
      uniqueSelections.forEach((sharedMedia, index) => {
        const sourcePath = sharedMedia.filePath;
        const id = crypto.randomUUID();
        addedIds.push(id);
        const extension = path.extname(sourcePath).toLowerCase();
        const targetPath = path.join(projectDir, `${id}${extension}`);
        fs.copyFileSync(sourcePath, targetPath);
        const stats = fs.statSync(targetPath);
        const mimeType = mimeFromExtension(targetPath);
        const mediaKind = mediaKindFromMime(mimeType);
        const role: ReferenceRole = mediaKind === "image" && !hasFirstImage ? "first-frame"
          : mediaKind === "video" ? "motion"
            : "other";
        if (mediaKind === "image") hasFirstImage = true;
        const asset: ReferenceAsset = {
          id,
          projectId,
          sourceSharedMediaId: sharedMedia.id,
          name: sharedMedia.name,
          filePath: targetPath,
          mimeType,
          fileSize: stats.size,
          position: existing.length + index,
          role,
          sha256: hashFile(targetPath),
          createdAt: now(),
        };
        this.database.db.prepare(`INSERT INTO reference_assets
          (id, project_id, source_shared_media_id, name, file_path, mime_type, file_size, position, role, sha256, created_at)
          VALUES (@id, @projectId, @sourceSharedMediaId, @name, @filePath, @mimeType, @fileSize, @position, @role, @sha256, @createdAt)`)
          .run(asset);
      });
      const materialOrder = reconcileMaterialOrder(
        project.materialOrder,
        project.portraitIds,
        [...existing.map((reference) => reference.id), ...addedIds],
      );
      this.database.db.prepare("UPDATE projects SET material_order_json = ?, updated_at = ? WHERE id = ?")
        .run(JSON.stringify(materialOrder), now(), projectId);
    });
    return this.listReferences(projectId);
  }

  reorderReferences(projectId: string, orderedIds: string[]): ReferenceAsset[] {
    const current = this.listReferences(projectId);
    const expected = new Set(current.map((item) => item.id));
    const received = new Set(orderedIds);
    if (orderedIds.length !== current.length || received.size !== current.length || orderedIds.some((id) => !expected.has(id))) {
      throw new AppError("INVALID_REFERENCE_ORDER", "排序列表必须完整包含项目中的全部参考素材");
    }

    this.database.transaction(() => {
      const offset = orderedIds.length + 1000;
      this.database.db.prepare("UPDATE reference_assets SET position = position + ? WHERE project_id = ?").run(offset, projectId);
      const statement = this.database.db.prepare("UPDATE reference_assets SET position = ? WHERE id = ? AND project_id = ?");
      orderedIds.forEach((id, index) => statement.run(index, id, projectId));
      const project = this.getProject(projectId);
      const currentOrder = reconcileMaterialOrder(project.materialOrder, project.portraitIds, current.map((item) => item.id));
      let referenceIndex = 0;
      const materialOrder = currentOrder.map((key) => parseMaterialKey(key)?.kind === "reference"
        ? referenceMaterialKey(orderedIds[referenceIndex++])
        : key);
      this.database.db.prepare("UPDATE projects SET material_order_json = ? WHERE id = ?")
        .run(JSON.stringify(materialOrder), projectId);
    });
    return this.listReferences(projectId);
  }

  updateReferenceRole(id: string, role: ReferenceRole): ReferenceAsset {
    const row = this.database.rows.reference(id);
    if (!row) throw new AppError("REFERENCE_NOT_FOUND", `参考素材不存在：${id}`);
    if (!REFERENCE_ROLES.has(role)) throw new AppError("INVALID_REFERENCE_ROLE", `不支持的素材用途：${role}`);
    this.database.db.prepare("UPDATE reference_assets SET role = ? WHERE id = ?").run(role, id);
    return this.database.mapReference({ ...row, role });
  }

  private commitReferenceReplacements(replacements: Array<{ asset: ReferenceAsset; sourcePath: string }>): void {
    const prepared: PreparedReferenceReplacement[] = [];
    const temporaryFiles: string[] = [];
    let filesApplied = false;
    try {
      for (const { asset, sourcePath } of replacements) {
        ensureFile(sourcePath, REFERENCE_EXTENSIONS);
        const sharedMedia = this.ensureSharedMediaAsset(sourcePath);
        const extension = path.extname(sourcePath).toLowerCase();
        const targetPath = path.join(path.dirname(asset.filePath), `${asset.id}${extension}`);
        const stagingPath = path.join(path.dirname(asset.filePath), `.replace-${asset.id}-${crypto.randomUUID()}${extension}`);
        temporaryFiles.push(stagingPath);
        fs.copyFileSync(sourcePath, stagingPath);
        const stats = fs.statSync(stagingPath);
        const hadOriginal = fs.existsSync(asset.filePath);
        let backupPath: string | null = null;
        if (hadOriginal) {
          backupPath = path.join(path.dirname(asset.filePath), `.backup-${asset.id}-${crypto.randomUUID()}${path.extname(asset.filePath)}`);
          temporaryFiles.push(backupPath);
          fs.copyFileSync(asset.filePath, backupPath);
        }
        prepared.push({
          asset,
          sourcePath,
          targetPath,
          stagingPath,
          backupPath,
          hadOriginal,
          name: sharedMedia.name,
          mimeType: mimeFromExtension(targetPath),
          fileSize: stats.size,
          sha256: hashFile(stagingPath),
          sourceSharedMediaId: sharedMedia.id,
        });
      }

      for (const item of prepared) fs.copyFileSync(item.stagingPath, item.targetPath);
      filesApplied = true;
      this.database.transaction(() => {
        const statement = this.database.db.prepare(`UPDATE reference_assets SET
          name = ?, file_path = ?, mime_type = ?, file_size = ?, sha256 = ?, source_shared_media_id = ? WHERE id = ?`);
        for (const item of prepared) {
          statement.run(item.name, item.targetPath, item.mimeType, item.fileSize, item.sha256, item.sourceSharedMediaId, item.asset.id);
        }
      });

      filesApplied = false;
      for (const item of prepared) {
        if (!samePath(item.targetPath, item.asset.filePath)) {
          try {
            fs.rmSync(item.asset.filePath, { force: true });
          } catch {
            // The database already points at the verified replacement. A stale
            // old-extension copy is harmless and can be cleaned on a later run.
          }
        }
      }
    } catch (error) {
      if (filesApplied) {
        for (const item of prepared) {
          if (item.backupPath && fs.existsSync(item.backupPath)) {
            fs.copyFileSync(item.backupPath, item.asset.filePath);
          } else if (!item.hadOriginal) {
            fs.rmSync(item.asset.filePath, { force: true });
          }
          if (!samePath(item.targetPath, item.asset.filePath)) fs.rmSync(item.targetPath, { force: true });
        }
      }
      throw error;
    } finally {
      for (const filePath of temporaryFiles) fs.rmSync(filePath, { force: true });
    }
  }

  replaceReference(id: string, sourcePath: string): ReferenceAsset {
    const row = this.database.rows.reference(id);
    if (!row) throw new AppError("REFERENCE_NOT_FOUND", `参考素材不存在：${id}`);
    const old = this.database.mapReference(row);
    this.commitReferenceReplacements([{ asset: old, sourcePath }]);
    return this.database.mapReference(this.database.rows.reference(id)!);
  }

  batchReplaceReferences(projectId: string, sourcePaths: string[]): ReferenceAsset[] {
    const current = this.listReferences(projectId);
    if (!current.length) throw new AppError("NO_REFERENCES", "当前项目没有可批量替换的参考素材");
    if (sourcePaths.length !== current.length) {
      throw new AppError(
        "BATCH_REPLACE_COUNT_MISMATCH",
        `请选择 ${current.length} 个文件；当前选择了 ${sourcePaths.length} 个`,
      );
    }
    sourcePaths.forEach((sourcePath) => ensureFile(sourcePath, REFERENCE_EXTENSIONS));
    this.commitReferenceReplacements(current.map((asset, index) => ({ asset, sourcePath: sourcePaths[index] })));
    return this.listReferences(projectId);
  }

  removeReference(id: string, preserveFile = false): void {
    const row = this.database.rows.reference(id);
    if (!row) throw new AppError("REFERENCE_NOT_FOUND", `参考素材不存在：${id}`);
    const asset = this.database.mapReference(row);
    this.database.transaction(() => {
      this.database.db.prepare("DELETE FROM reference_assets WHERE id = ?").run(id);
      const remaining = this.database.rows.references(asset.projectId);
      const offset = remaining.length + 1000;
      this.database.db.prepare("UPDATE reference_assets SET position = position + ? WHERE project_id = ?").run(offset, asset.projectId);
      const statement = this.database.db.prepare("UPDATE reference_assets SET position = ? WHERE id = ?");
      remaining.forEach((item, index) => statement.run(index, item.id));
      const project = this.getProject(asset.projectId);
      const materialOrder = reconcileMaterialOrder(
        project.materialOrder.filter((key) => key !== referenceMaterialKey(id)),
        project.portraitIds,
        remaining.map((item) => item.id),
      );
      this.database.db.prepare("UPDATE projects SET material_order_json = ?, updated_at = ? WHERE id = ?")
        .run(JSON.stringify(materialOrder), now(), asset.projectId);
    });
    if (!preserveFile) fs.rmSync(asset.filePath, { force: true });
  }

  listPlatformPortraits(workspaceId?: string): PlatformPortrait[] {
    return this.database.rows.platformPortraits(workspaceId).map((row) => this.database.mapPlatformPortrait(row));
  }

  countAvailablePlatformPortraits(): number {
    return this.database.rows.platformPortraitCount();
  }

  private validatePlatformPortraitSelection(ids: string[]): void {
    const available = new Map(this.listPlatformPortraits().map((portrait) => [portrait.id, portrait]));
    const missing = ids.filter((id) => !available.get(id)?.available);
    if (missing.length) throw new AppError("PLATFORM_PORTRAIT_NOT_AVAILABLE", `所选心影虚拟人像不可用：${missing.join(", ")}`);
  }

  syncPlatformPortraits(
    portraits: PlatformPortrait[],
    workspaceId = portraits[0]?.workspaceId ?? "",
    authoritative = true,
  ): PlatformPortrait[] {
    const existing = this.listPlatformPortraits();
    const reconciled = preservePortraitCacheIdentities(portraits, existing, workspaceId);
    const existingById = new Map(existing.map((portrait) => [portrait.id, portrait]));
    const approvedLocalByName = new Map(this.listPortraits()
      .filter((portrait) => portrait.platformStatus === "approved")
      .map((portrait) => [portrait.displayName, portrait]));
    const seen = new Set<string>();
    const normalized = reconciled.portraits.map((portrait, index) => {
      const id = portrait.id.trim();
      const displayName = portrait.displayName.trim();
      const platformAssetId = portrait.platformAssetId.trim();
      if (!id || !displayName || !platformAssetId) throw new AppError("INVALID_PLATFORM_PORTRAIT", "心影虚拟人像数据不完整");
      if (seen.has(id)) throw new AppError("DUPLICATE_PLATFORM_PORTRAIT", `心影虚拟人像重复：${displayName}`);
      seen.add(id);
      return {
        ...portrait,
        id,
        displayName,
        platformAssetId,
        officialPortraitId: portrait.officialPortraitId || existingById.get(id)?.officialPortraitId || "",
        workspaceId: portrait.workspaceId || workspaceId,
        ownerType: portrait.ownerType ?? existingById.get(id)?.ownerType ?? "unknown",
        mediaKind: portrait.mediaKind && portrait.mediaKind !== "unknown"
          ? portrait.mediaKind
          : existingById.get(id)?.mediaKind && existingById.get(id)?.mediaKind !== "unknown"
            ? existingById.get(id)!.mediaKind
            : approvedLocalByName.get(displayName)?.mimeType.startsWith("video/") ? "video" : "unknown",
        sortOrder: Number.isInteger(portrait.sortOrder) ? portrait.sortOrder : index,
        deleteSortOrder: Number.isInteger(portrait.deleteSortOrder) ? portrait.deleteSortOrder : null,
        canDelete: Boolean(portrait.canDelete),
        previewUrl: validateRemotePortraitUrl(portrait.previewUrl),
        available: true,
        lastSeenAt: portrait.lastSeenAt || now(),
      };
    });
    if (normalized.some((portrait) => portrait.workspaceId !== workspaceId)) {
      throw new AppError("MIXED_PLATFORM_PORTRAIT_WORKSPACES", "一次同步只能写入同一个心影空间的人像库");
    }
    this.database.transaction(() => {
      // Keep old projects/drafts and rows intact, but stop offering a collapsed
      // thumbnail-only identity now proven to represent multiple real roles.
      // An explicit existing official ID is preserved above, never reassigned.
      const retire = this.database.db.prepare("UPDATE platform_portraits SET available = 0, can_delete = 0 WHERE id = ? AND workspace_id = ?");
      for (const id of reconciled.retireLegacyIds) retire.run(id, workspaceId);
      if (workspaceId) this.database.db.prepare("UPDATE platform_portraits SET available = 0 WHERE workspace_id = ''").run();
      // 心影网页的“全部人像”是有读取上限的增量窗口，并非完整快照。
      // 只有调用方明确提供权威快照时，才把本轮未出现的人像标记为不可用。
      if (authoritative) this.database.db.prepare("UPDATE platform_portraits SET available = 0 WHERE workspace_id = ?").run(workspaceId);
      const upsert = this.database.db.prepare(`INSERT INTO platform_portraits
        (id, official_portrait_id, display_name, preview_url, platform_asset_id, workspace_id, owner_type, media_kind, sort_order, delete_sort_order, can_delete, available, last_seen_at)
        VALUES (@id, @officialPortraitId, @displayName, @previewUrl, @platformAssetId, @workspaceId, @ownerType, @mediaKind, @sortOrder, @deleteSortOrder, @canDelete, 1, @lastSeenAt)
        ON CONFLICT(id) DO UPDATE SET display_name = excluded.display_name, preview_url = excluded.preview_url,
          official_portrait_id = excluded.official_portrait_id,
          platform_asset_id = excluded.platform_asset_id, workspace_id = excluded.workspace_id, owner_type = excluded.owner_type, media_kind = excluded.media_kind,
          sort_order = excluded.sort_order, delete_sort_order = excluded.delete_sort_order, can_delete = excluded.can_delete,
          available = 1, last_seen_at = excluded.last_seen_at`);
      for (const portrait of normalized) upsert.run({ ...portrait, canDelete: portrait.canDelete ? 1 : 0 });

      const availableByName = new Map<string, PlatformPortrait[]>();
      for (const portrait of normalized) {
        const matches = availableByName.get(portrait.displayName) ?? [];
        matches.push(portrait);
        availableByName.set(portrait.displayName, matches);
      }
      const linkLocal = this.database.db.prepare(
        "UPDATE portrait_assets SET platform_asset_id = ?, updated_at = ? WHERE id = ?",
      );
      for (const local of this.listPortraits().filter((portrait) => portrait.platformStatus === "approved")) {
        const matches = availableByName.get(local.displayName) ?? [];
        if (matches.length === 1) linkLocal.run(matches[0].platformAssetId, now(), local.id);
      }
    });
    return this.listPlatformPortraits(workspaceId);
  }

  validatePlatformPortraitDeletion(ids: string[], workspaceId: string): PlatformPortrait[] {
    const normalized = ids.map((id) => id.trim()).filter(Boolean);
    if (!normalized.length) throw new AppError("PLATFORM_PORTRAIT_DELETE_EMPTY", "请至少选择一个要删除的心影虚拟人像");
    if (normalized.length > 120) throw new AppError("PLATFORM_PORTRAIT_DELETE_LIMIT", "一次最多删除 120 个心影虚拟人像");
    if (new Set(normalized).size !== normalized.length) {
      throw new AppError("DUPLICATE_PLATFORM_PORTRAIT", "待删除的虚拟人像不能重复");
    }
    const available = new Map(this.listPlatformPortraits().map((portrait) => [portrait.id, portrait]));
    return normalized.map((id) => {
      const portrait = available.get(id);
      if (!portrait?.available) throw new AppError("PLATFORM_PORTRAIT_NOT_AVAILABLE", `待删除的心影虚拟人像已不可用：${id}`);
      if (portrait.workspaceId !== workspaceId) {
        throw new AppError("PLATFORM_PORTRAIT_WORKSPACE_MISMATCH", `虚拟人像不属于当前心影空间：${portrait.displayName}`);
      }
      if (!portrait.canDelete) {
        throw new AppError("PLATFORM_PORTRAIT_DELETE_FORBIDDEN", `你没有删除该虚拟人像的权限：${portrait.displayName}`);
      }
      return portrait;
    });
  }

  markPlatformPortraitsDeleted(ids: string[], workspaceId: string): void {
    if (!ids.length) return;
    const deleted = new Set(ids);
    const timestamp = now();
    this.database.transaction(() => {
      const markDeleted = this.database.db.prepare(
        "UPDATE platform_portraits SET available = 0, can_delete = 0, last_seen_at = ? WHERE id = ? AND workspace_id = ?",
      );
      for (const id of deleted) markDeleted.run(timestamp, id, workspaceId);

      const updateProject = this.database.db.prepare(
        "UPDATE projects SET portrait_ids_json = ?, material_order_json = ?, updated_at = ? WHERE id = ?",
      );
      for (const project of this.listProjects().filter((item) => item.platformWorkspaceId === workspaceId)) {
        const portraitIds = project.portraitIds.filter((id) => !deleted.has(id));
        const referenceIds = this.database.rows.references(project.id).map((row) => this.database.mapReference(row).id);
        const materialOrder = reconcileMaterialOrder(project.materialOrder, portraitIds, referenceIds);
        updateProject.run(JSON.stringify(portraitIds), JSON.stringify(materialOrder), timestamp, project.id);
      }
    });
  }

  updatePlatformPortraitMediaKind(id: string, mediaKind: PlatformPortrait["mediaKind"]): PlatformPortrait {
    if (mediaKind === "unknown") throw new AppError("INVALID_MEDIA_KIND", "不能把已识别的虚拟人像恢复为未知媒体类型");
    const row = this.database.rows.platformPortraits().find((item) => item.id === id);
    if (!row) throw new AppError("PLATFORM_PORTRAIT_NOT_FOUND", `心影虚拟人像不存在：${id}`);
    this.database.db.prepare("UPDATE platform_portraits SET media_kind = ?, last_seen_at = ? WHERE id = ?")
      .run(mediaKind, now(), id);
    return this.database.mapPlatformPortrait(this.database.rows.platformPortraits().find((item) => item.id === id)!);
  }

  private upsertCompletedJobResults(): void {
    const upsert = this.database.db.prepare(`INSERT INTO platform_results
      (id, project_id, platform_project_id, platform_task_id, job_id, source, media_kind, name, prompt, output_url, preview_url, output_path, marked, available, created_at, last_seen_at)
      VALUES (@id, @projectId, @platformProjectId, @platformTaskId, @jobId, 'personal', @mediaKind, @name, @prompt, @outputUrl, @previewUrl, @outputPath, 0, 1, @createdAt, @lastSeenAt)
      ON CONFLICT(id) DO UPDATE SET project_id = excluded.project_id, platform_project_id = excluded.platform_project_id,
        platform_task_id = excluded.platform_task_id, job_id = excluded.job_id,
        output_url = COALESCE(excluded.output_url, platform_results.output_url),
        output_path = COALESCE(excluded.output_path, platform_results.output_path), source = 'personal', media_kind = excluded.media_kind,
        name = excluded.name, available = 1, last_seen_at = excluded.last_seen_at`);
    for (const job of this.listJobsByKind("generation").filter((item) => item.status === "completed" && item.projectId)) {
      const project = this.getProject(job.projectId!);
      const image = job.parameters.mode === "image-generation";
      const outputs = Array.isArray(job.parameters.officialOutputs) && job.parameters.officialOutputs.length
        ? job.parameters.officialOutputs as Array<{ url: string; mediaKind: string }>
        : [{ url: job.outputUrl, mediaKind: image ? "image" : "video" }];
      outputs.forEach((output, index) => {
        const extension = platformResultExtension({ mediaKind: image ? "image" : "video", name: "", outputUrl: output.url, previewUrl: null });
        upsert.run({
          id: `job:${job.id}${index ? `:artifact:${index + 1}` : ""}`,
          projectId: job.projectId,
          platformProjectId: project.platformProjectId,
          platformTaskId: job.platformTaskId ?? "",
          jobId: job.id,
          mediaKind: image ? "image" : "video",
          name: `${project.name}-${job.id.slice(0, 8)}${outputs.length > 1 ? `-${index + 1}` : ""}${extension}`,
          prompt: job.promptSnapshot,
          outputUrl: output.url,
          previewUrl: output.url,
          outputPath: index === 0 ? job.outputPath : null,
          createdAt: job.completedAt ?? job.createdAt,
          lastSeenAt: now(),
        });
      });
    }
  }

  listResults(projectId?: string): PlatformResult[] {
    this.upsertCompletedJobResults();
    const groups = this.annotationGroups();
    return this.database.rows.platformResults(projectId)
      .map((row) => this.database.mapPlatformResult(row))
      .filter((result) => result.available)
      .map((result) => this.enrichResultSnapshot({ ...result, ...mergedResultAnnotations(groups.get(result.id) ?? [result]) }));
  }

  private annotationGroups(): Map<string, PlatformResult[]> {
    return resultAnnotationGroups(this.database.rows.platformResults().map(row => this.database.mapPlatformResult(row)));
  }

  private reconcileResultAnnotations(): void {
    const groups = new Set(this.annotationGroups().values());
    const update = this.database.db.prepare("UPDATE platform_results SET marked = ?, clip_markers_json = ? WHERE id = ?");
    this.database.transaction(() => {
      for (const group of groups) {
        const annotations = mergedResultAnnotations(group);
        const markers = JSON.stringify(annotations.clipMarkersMs);
        for (const item of group) {
          if (item.marked !== annotations.marked || JSON.stringify(item.clipMarkersMs ?? []) !== markers) {
            update.run(annotations.marked ? 1 : 0, markers, item.id);
          }
        }
      }
    });
  }

  private enrichResultSnapshot(result: PlatformResult): PlatformResult {
    if (!result.jobId) return result;
    const row = this.database.rows.job(result.jobId);
    if (!row) return result;
    const job = this.database.mapJob(row);
    return { ...result, parameters: job.parameters, references: job.references };
  }

  getResult(id: string): PlatformResult {
    this.upsertCompletedJobResults();
    const row = this.database.rows.platformResult(id);
    if (!row) throw new AppError("RESULT_NOT_FOUND", `结果不存在：${id}`);
    const result = this.database.mapPlatformResult(row);
    const aliases = resultAnnotationGroups(this.database.rows.platformResultAnnotationScope(row)
      .map(item => this.database.mapPlatformResult(item))).get(id) ?? [result];
    return this.enrichResultSnapshot({ ...result, ...mergedResultAnnotations(aliases) });
  }

  private resultEditScope(resultId: string, requestId: string) {
    if (this.resultEditsClosing) throw new AppError("APP_CLOSING", "程序正在退出，未继续图片编辑");
    if (typeof requestId !== "string" || !RESULT_EDIT_REQUEST.test(requestId)) throw new AppError("RESULT_REUSE_REQUEST_REQUIRED", "图片编辑请求编号无效");
    const result = this.getResult(resultId), issue = imageResultReuseIssue(result);
    if (issue) throw new AppError("RESULT_NOT_REUSABLE", issue);
    return { resultId, requestId, sourceJobId: result.jobId!, projectId: result.projectId };
  }

  listResultEditReferences(resultId: string, requestId: string) {
    return new ResultReuseImports(this.database, this.paths.dataDir).list(this.resultEditScope(resultId, requestId));
  }

  resultReuseBatch(resultId: string, requestId: string): GenerationBatch | null {
    if (this.resultEditsClosing || typeof requestId !== "string" || !RESULT_EDIT_REQUEST.test(requestId)) throw new AppError("RESULT_REUSE_REQUEST_REQUIRED", "图片编辑请求不可用");
    const jobs = this.database.rows.generationJobsByDirectorRun(`image-result-reuse:${requestId}`).map(row => this.database.mapJob(row));
    if (!jobs.length) { this.resultEditScope(resultId, requestId); return null; }
    if (jobs.some(job => job.parameters.reuseResultId !== resultId || !job.parameters.batchId || job.parameters.batchId !== jobs[0].parameters.batchId)) {
      throw new AppError("RESULT_REUSE_REQUEST_CONFLICT", "此请求已关联其他生成记录，未重提");
    }
    return { batchId: String(jobs[0].parameters.batchId), count: jobs.length, jobs, deduplicated: true };
  }

  private imageReuseInputFingerprint(input: ResultReuseInput): string {
    const inspiration = input.inspiration && typeof input.inspiration === "object" && !Array.isArray(input.inspiration)
      ? Object.fromEntries(Object.entries(input.inspiration).sort(([left], [right]) => left.localeCompare(right))) : input.inspiration;
    // Fixed field order. Do not fingerprint incidental object property order or paths from the renderer.
    return crypto.createHash("sha256").update(JSON.stringify({ prompt: input.prompt, modelName: input.modelName, mode: input.mode,
      aspectRatio: input.aspectRatio, resolution: input.resolution, count: input.count, referenceIds: input.referenceIds,
      networkEnabled: input.networkEnabled, autoPortraitAudit: input.autoPortraitAudit, promptOptimizer: input.promptOptimizer,
      draftMode: input.draftMode, smartBalance: input.smartBalance, inspiration,
      ...(input.imageBackground !== undefined ? { imageBackground: input.imageBackground } : {}) })).digest("hex");
  }

  private existingImageResultReuse(resultId: string, input: ResultReuseInput, expectedFingerprint?: string) {
    if (!input.requestId || !RESULT_EDIT_REQUEST.test(input.requestId)) return null;
    const batch = this.resultReuseBatch(resultId, input.requestId);
    if (!batch || !batch.jobs[0].parameters.resultReuseInputFingerprint) return null;
    if (batch.count !== input.count || batch.jobs.some(job => job.parameters.resultReuseInputFingerprint !== this.imageReuseInputFingerprint(input)
      || (expectedFingerprint && job.parameters.resultReuseFingerprint !== expectedFingerprint))) throw new AppError("RESULT_REUSE_REQUEST_CONFLICT", "同一图片复用请求的方案已变化，未重复提交");
    return batch;
  }

  async importResultEditReferences(resultId: string, requestId: string, files: string[], stillAllowed: () => boolean = () => true) {
    const scope = this.resultEditScope(resultId, requestId);
    const operation = new ResultReuseImports(this.database, this.paths.dataDir).add(scope, files,
      () => !this.resultEditsClosing && stillAllowed(), () => { this.resultEditScope(resultId, requestId); });
    this.resultEditOperations.add(operation);
    try { return await operation; } finally { this.resultEditOperations.delete(operation); }
  }

  discardResultEditReferences(resultId: string, requestId: string) {
    new ResultReuseImports(this.database, this.paths.dataDir).discard(this.resultEditScope(resultId, requestId));
  }

  private imageResultReusePlan(resultId: string, input: ResultReuseInput) {
    const result = this.getResult(resultId);
    const issue = imageResultReuseIssue(result);
    if (issue) throw new AppError("RESULT_NOT_REUSABLE", issue);
    if (!input.requestId || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(input.requestId)) throw new AppError("RESULT_REUSE_REQUEST_REQUIRED", "图片重新编辑需要独立请求编号，未提交");
    const row = this.database.rows.job(result.jobId!);
    const source = row ? this.database.mapJob(row) : null;
    if (!source || source.kind !== "generation" || source.status !== "completed" || source.projectId !== result.projectId
      || source.platformTaskId !== result.platformTaskId) throw new AppError("RESULT_NOT_REUSABLE", "原图片任务快照已不可用，未采用其他任务替代");
    const p = source.parameters, project = this.getProject(result.projectId);
    const receipt = p.officialReceipt as Record<string, unknown>, attempt = p.officialAttempt as Record<string, unknown>;
    let target: URL;
    try { target = new URL(String(p.platformUrl)); } catch { throw new AppError("RESULT_TARGET_CHANGED", "原图片任务没有有效的心影会话"); }
    if (target.protocol !== "https:" || !["blueaivideo.com", "www.blueaivideo.com"].includes(target.hostname)
      || target.searchParams.get("projectId") !== receipt.projectId || target.searchParams.get("sessionId") !== officialReceiptContextSession(receipt)
      || project.platformUrl !== p.platformUrl || project.platformWorkspaceId !== p.platformWorkspaceId || project.platformProjectId !== p.platformProjectId) {
      throw new AppError("RESULT_TARGET_CHANGED", "请先选回原图片生成的项目与会话；未改投当前新会话");
    }
    if (input.mode !== "image-generation" || modelProfile(input.modelName)?.outputKind !== "image") throw new AppError("MODEL_MODE_MISMATCH", "图片重新编辑必须使用图片模型");
    if (typeof input.prompt !== "string" || !input.prompt.trim()) throw new AppError("PROMPT_REQUIRED", "重新编辑前请填写提示词");
    if (!Number.isInteger(input.count) || input.count < 1 || input.count > 20) throw new AppError("INVALID_GENERATION_COUNT", "单次批量生成数量必须是 1 到 20 的整数");
    if (typeof input.networkEnabled !== "boolean" || ["autoPortraitAudit", "promptOptimizer", "draftMode", "smartBalance"].some(key => {
      const value = input[key as keyof ResultReuseInput]; return value !== undefined && typeof value !== "boolean";
    })) throw new AppError("INVALID_GENERATION_OPTIONS", "图片审核和高级开关必须明确为开启或关闭");
    if (input.imageBackground !== undefined && !validImageBackground(input.imageBackground)) throw new AppError("INVALID_IMAGE_BACKGROUND", "图片背景设置无效，未采用原值或默认值替代");
    const imports = new ResultReuseImports(this.database, this.paths.dataDir);
    const imported = imports.list(this.resultEditScope(resultId, input.requestId));
    const available = new Map([...source.references, ...imported].map(reference => [reference.id, reference]));
    if (input.referenceIds !== undefined && (!Array.isArray(input.referenceIds) || input.referenceIds.length > 256
      || input.referenceIds.some(id => typeof id !== "string" || !available.has(id)) || new Set(input.referenceIds).size !== input.referenceIds.length)) {
      throw new AppError("RESULT_REFERENCE_SELECTION", "参考图选择含重复、已失效或其他草稿的素材，未提交");
    }
    const references = input.referenceIds === undefined ? source.references : input.referenceIds.map((id, position) => ({ ...available.get(id)!, position }));
    const materialOrder = input.referenceIds === undefined ? p.materialOrder : references.map(reference => `reference:${reference.id}`);
    const materialWarnings = materialLimitWarnings(input.modelName, references.map(() => "image"));
    if (materialWarnings.length) throw new AppError("RESULT_REFERENCE_LIMIT", materialWarnings.join("；"));
    const invalidLabels = [...input.prompt.matchAll(/@(图|视频|音频|Image|Video|Audio)(\d+)/gi)].filter(match => !["图", "image"].includes(match[1].toLowerCase())
      || Number(match[2]) < 1 || Number(match[2]) > references.length);
    if (invalidLabels.length) throw new AppError("RESULT_REFERENCE_LABEL", "重新编辑的提示词引用了当前选择中不存在的素材编号，请核对 @图N，未提交");
    const settings = { modelName: input.modelName, mode: input.mode, aspectRatio: input.aspectRatio, resolution: input.resolution,
      imageBackground: input.imageBackground ?? p.imageBackground as Project["imageBackground"],
      duration: Number(p.duration), videoFormat: p.videoFormat as "mp4" | "mov" };
    validateProjectSettings(settings);
    const options = generationOptions({ modelName: input.modelName,
      autoPortraitAudit: input.autoPortraitAudit ?? p.autoPortraitAudit as boolean,
      promptOptimizer: input.promptOptimizer ?? p.promptOptimizer as boolean,
      draftMode: input.draftMode ?? p.draftMode as boolean,
      smartBalance: input.smartBalance ?? p.smartBalance as boolean,
      ...(settings.imageBackground !== undefined ? { imageBackground: settings.imageBackground } : {}),
      inspiration: input.inspiration ?? p.inspiration as Record<string, string>,
    });
    // Allowlist creative settings only: no old receipts, AI approval/run IDs,
    // upload intents, result URLs or other execution state may enter a new job.
    const parameters = { ...settings, ...options, platformUrl: p.platformUrl, platformWorkspaceId: p.platformWorkspaceId, platformProjectId: p.platformProjectId,
      audioEnabled: Boolean(p.audioEnabled), networkEnabled: input.networkEnabled, portraitIds: [], platformPortraits: [], materialOrder,
      executionEngine: "official-mcp", reuseSourceOfficialActor: attempt.actor, reuseResultId: result.id, reuseSourcePrompt: source.promptSnapshot };
    const fingerprint = crypto.createHash("sha256").update(JSON.stringify({ resultId, sourceJobId: source.id, prompt: input.prompt, count: input.count, parameters,
      references })).digest("hex");
    return { result, source, project, references, importedDirectory: imports.directory(input.requestId), importedIds: new Set(imported.map(ref => ref.id)), parameters, fingerprint, runKey: `image-result-reuse:${input.requestId}` };
  }

  previewImageResultReuse(resultId: string, input: ResultReuseInput) {
    const existing = this.existingImageResultReuse(resultId, input);
    if (existing) return { fingerprint: String(existing.jobs[0].parameters.resultReuseFingerprint), detail: `此请求已加入 ${existing.count} 条图片任务；仅返回已有批次，不重新上传或创建生成。` };
    const plan = this.imageResultReusePlan(resultId, input);
    const { parameters: p } = plan;
    const names = new Map(plan.references.map(item => [`reference:${item.id}`, item.name]));
    return { fingerprint: plan.fingerprint, detail: [
      `图片生成 · ${plan.project.name}`, String(p.platformUrl), `${p.modelName} · ${p.aspectRatio} · ${p.resolution}`,
      `独立任务数：${input.count}；每条出图数量以官方模型契约为准。`,
      `图片背景：${imageBackgroundLabel(p.imageBackground)}；官方不支持所选模式时停止。`,
      `自动图片人像审核：${p.autoPortraitAudit ? "开启（接口不支持则停止）" : "关闭（参考图仍须有无人校验证据）"}`,
      `联网搜索：${p.networkEnabled ? "开启" : "关闭"}；提示词优化：${p.promptOptimizer ? "开启" : "关闭"}`,
      "参考素材（按当前选择顺序）：", ...(p.materialOrder as string[]).map((key, index) => `${index + 1}. ${names.get(key)}`),
      plan.references.length ? "将创建独立素材副本，不修改当前工作台。" : "无参考素材，不使用当前工作台中的图片。",
      "提示词：", input.prompt, "这会新建生成任务，可能扣费；不是下载或打开旧结果。",
    ].join("\n") };
  }

  private submitImageResultReuse(resultId: string, input: ResultReuseInput, expectedFingerprint?: string): GenerationBatch {
    const previous = this.existingImageResultReuse(resultId, input, expectedFingerprint);
    if (previous) return previous;
    const plan = this.imageResultReusePlan(resultId, input);
    if (expectedFingerprint && plan.fingerprint !== expectedFingerprint) throw new AppError("RESULT_REUSE_CHANGED", "确认期间图片方案或原快照已变化，请重新核对，未创建任务");
    const existing = this.database.rows.generationJobsByDirectorRun(plan.runKey).map(row => this.database.mapJob(row));
    if (existing.length) {
      if (existing.length !== input.count || existing.some(job => job.parameters.resultReuseFingerprint !== plan.fingerprint || job.projectId !== plan.project.id)
        || !existing[0].parameters.batchId || existing.some(job => job.parameters.batchId !== existing[0].parameters.batchId)) throw new AppError("RESULT_REUSE_REQUEST_CONFLICT", "同一图片复用请求的方案已变化，未重复提交");
      return { batchId: String(existing[0].parameters.batchId), count: existing.length, jobs: existing, deduplicated: true };
    }
    const batchId = crypto.randomUUID(), timestamp = now();
    const prepared: Array<{ id: string; directory: string; references: ReferenceAsset[] }> = [];
    try {
      const originalDirectory = path.join(this.paths.jobSnapshotsDir, plan.source.id);
      for (let take = 0; take < input.count; take++) {
        const id = crypto.randomUUID(), directory = path.join(this.paths.jobSnapshotsDir, id);
        const item = { id, directory, references: [] as ReferenceAsset[] }; prepared.push(item);
        if (plan.references.length) fs.mkdirSync(directory);
        item.references = plan.references.map((reference, index) => {
          const resolved = path.resolve(reference.filePath);
          const expectedDirectory = plan.importedIds.has(reference.id) ? plan.importedDirectory : originalDirectory;
          if (reference.projectId !== plan.project.id || path.dirname(resolved) !== expectedDirectory
            || fs.lstatSync(expectedDirectory).isSymbolicLink() || fs.lstatSync(resolved).isSymbolicLink()
            || !fs.statSync(resolved).isFile() || fs.statSync(resolved).size !== reference.fileSize || hashFile(resolved) !== reference.sha256) {
            throw new AppError("RESULT_REFERENCE_UNAVAILABLE", `原参考图快照已变化或不完整：${reference.name}；未提交`);
          }
          const destination = path.join(directory, `${index + 1}${path.extname(resolved).toLowerCase()}`);
          fs.copyFileSync(resolved, destination, fs.constants.COPYFILE_EXCL);
          if (hashFile(destination) !== reference.sha256) throw new AppError("REFERENCE_CHANGED", `复制期间原参考图发生变化：${reference.name}`);
          return { ...reference, filePath: destination };
        });
      }
      this.database.transaction(() => {
        const insert = this.database.db.prepare(`INSERT INTO jobs
          (id, kind, project_id, portrait_id, status, prompt_snapshot, parameters_json, references_json, created_at, updated_at)
          VALUES (?, 'generation', ?, NULL, 'queued', ?, ?, ?, ?, ?)`);
        prepared.forEach((item, index) => insert.run(item.id, plan.project.id, input.prompt,
          JSON.stringify({ ...plan.parameters, batchId, directorRunKey: plan.runKey, resultReuseFingerprint: plan.fingerprint, resultReuseInputFingerprint: this.imageReuseInputFingerprint(input), takeNumber: index + 1, takeCount: input.count }),
          JSON.stringify(item.references), timestamp, timestamp));
      });
    } catch (error) {
      for (const item of prepared) if (path.dirname(item.directory) === this.paths.jobSnapshotsDir) fs.rmSync(item.directory, { recursive: true, force: true });
      throw error;
    }
    prepared.forEach(item => this.addJobEvent(item.id, "info", "RESULT_REUSE_QUEUED", "图片重新编辑已加入队列；新任务不复用旧回执，也不修改工作台", { resultId, batchId }));
    this.notifyJobsChanged(prepared.map(item => item.id));
    return { batchId, count: input.count, jobs: prepared.map(item => this.getJob(item.id)), deduplicated: false };
  }

  submitResultReuse(resultId: string, input: ResultReuseInput, expectedFingerprint?: string): GenerationBatch {
    const result = this.getResult(resultId);
    if (result.mediaKind === "image") return this.submitImageResultReuse(resultId, input, expectedFingerprint);
    if (result.source !== "personal" || result.mediaKind !== "video" || !result.platformTaskId.startsWith("chat:")) {
      throw new AppError("RESULT_NOT_REUSABLE", "只有“我的生成”中的心影视频支持复用编辑");
    }
    const prompt = input.prompt.trim();
    if (!prompt) throw new AppError("PROMPT_REQUIRED", "复用生成前请填写提示词");
    if (!Number.isInteger(input.count) || input.count < 1 || input.count > 20) {
      throw new AppError("INVALID_GENERATION_COUNT", "单次批量生成数量必须是 1 到 20 的整数");
    }
    const project = this.getProject(result.projectId);
    const settings = {
      modelName: input.modelName.trim() || project.modelName,
      mode: input.mode,
      aspectRatio: input.aspectRatio,
      duration: input.duration,
      resolution: input.resolution,
      videoFormat: input.videoFormat,
    };
    const advancedOptions = generationOptions({ ...project, ...input, modelName: settings.modelName });
    if (advancedOptions.draftMode) { settings.resolution = "480p"; settings.videoFormat = "mp4"; }
    validateProjectSettings(settings);
    const sourceJobRow = result.jobId ? this.database.rows.job(result.jobId) : undefined;
    const sourceJob = sourceJobRow ? this.database.mapJob(sourceJobRow) : null;
    const sourceParameters = sourceJob?.parameters ?? result.parameters ?? {};
    const references = sourceJob?.references ?? result.references ?? [];
    const batchId = crypto.randomUUID();
    const timestamp = now();
    const jobIds: string[] = [];
    this.database.transaction(() => {
      const insert = this.database.db.prepare(`INSERT INTO jobs
        (id, kind, project_id, portrait_id, status, platform_task_id, prompt_snapshot,
         parameters_json, references_json, output_path, output_url, error_code, error_message,
         requires_human_reason, retry_count, created_at, submitted_at, completed_at, updated_at)
        VALUES (?, 'generation', ?, NULL, 'queued', NULL, ?, ?, ?, NULL, NULL, NULL, NULL, NULL, 0, ?, NULL, NULL, ?)`);
      for (let takeIndex = 0; takeIndex < input.count; takeIndex += 1) {
        const id = crypto.randomUUID();
        jobIds.push(id);
        insert.run(
          id,
          project.id,
          prompt,
          JSON.stringify({
            ...sourceParameters,
            mode: settings.mode,
            modelName: settings.modelName,
            platformUrl: project.platformUrl,
            platformWorkspaceId: project.platformWorkspaceId,
            platformProjectId: project.platformProjectId,
            aspectRatio: settings.aspectRatio,
            duration: settings.duration,
            resolution: settings.resolution,
            audioEnabled: Boolean(input.audioEnabled),
            videoFormat: settings.videoFormat,
            networkEnabled: Boolean(input.networkEnabled),
            ...advancedOptions,
            batchId,
            takeNumber: takeIndex + 1,
            takeCount: input.count,
            reuseFromPlatformTaskId: takeIndex === 0 ? result.platformTaskId : undefined,
            reuseSourcePrompt: sourceJob?.promptSnapshot || result.prompt,
            reuseUnknownMaterials: !sourceJob,
            reuseResultId: result.id,
          }),
          JSON.stringify(references),
          timestamp,
          timestamp,
        );
      }
    });
    jobIds.forEach((id, index) => this.addJobEvent(
      id,
      "info",
      "RESULT_REUSE_QUEUED",
      `已从结果库复用并加入队列（第 ${index + 1}/${input.count} 条）`,
      { resultId: result.id, sourcePlatformTaskId: result.platformTaskId, batchId },
    ));
    this.notifyJobsChanged(jobIds);
    return { batchId, count: input.count, jobs: jobIds.map((id) => this.getJob(id)), deduplicated: false };
  }

  syncPlatformResults(projectId: string, results: PlatformResult[], source: PlatformResultSource = "personal"): PlatformResult[] {
    const project = this.getProject(projectId);
    this.upsertCompletedJobResults();
    const localJobsByTask = new Map((source === "personal" ? this.listJobsByKind("generation") : [])
      .filter((job) => ["running", "completed"].includes(job.status) && job.projectId === projectId && job.platformTaskId)
      .map((job) => [job.platformTaskId!, job]));
    const seen = new Set<string>();
    const syncedAt = now();
    const normalized = results.map((result) => {
      if (result.projectId !== projectId || result.platformProjectId !== project.platformProjectId || result.source !== source) {
        throw new AppError("RESULT_PROJECT_MISMATCH", "心影结果不属于当前项目");
      }
      const localJob = localJobsByTask.get(result.platformTaskId);
      const id = localJob ? `job:${localJob.id}` : result.id;
      if (!id || seen.has(id)) throw new AppError("DUPLICATE_RESULT", "心影返回了重复结果");
      seen.add(id);
      const previewBackedPath = isPlatformPreviewOutputUrl(result.outputUrl) || isPlatformPreviewOutputUrl(localJob?.outputUrl);
      return {
        ...result,
        id,
        jobId: localJob?.id ?? result.jobId,
        outputUrl: canonicalPlatformOutputUrl(result.outputUrl),
        outputPath: previewBackedPath ? null : localJob?.outputPath ?? result.outputPath,
        available: true,
        lastSeenAt: result.lastSeenAt || syncedAt,
      };
    });
    for (const result of normalized) {
      const job = localJobsByTask.get(result.platformTaskId);
      if (!job) continue;
      if (job.status === "completed") continue;
      this.updateJob(job.id, {
        status: "completed",
        automationStage: "completed",
        recoveryState: "none",
        nextRetryAt: null,
        lastRecoveryCode: null,
        outputUrl: result.outputPath ? null : result.outputUrl,
        outputPath: result.outputPath,
        completedAt: result.createdAt || syncedAt,
        errorCode: null,
        errorMessage: null,
        requiresHumanReason: null,
      });
      this.addJobEvent(job.id, "info", "COMPLETED_ON_RESULT_SYNC", "同步结果库时检测到对应心影视频，本地任务已标记完成");
    }
    this.database.transaction(() => {
      this.database.db.prepare("UPDATE platform_results SET available = 0 WHERE project_id = ? AND source = ? AND job_id IS NULL").run(projectId, source);
      const upsert = this.database.db.prepare(`INSERT INTO platform_results
        (id, project_id, platform_project_id, platform_task_id, job_id, source, media_kind, name, prompt, output_url, preview_url, output_path, marked, available, created_at, last_seen_at)
        VALUES (@id, @projectId, @platformProjectId, @platformTaskId, @jobId, @source, @mediaKind, @name, @prompt, @outputUrl, @previewUrl, @outputPath, @marked, 1, @createdAt, @lastSeenAt)
        ON CONFLICT(id) DO UPDATE SET project_id = excluded.project_id, platform_project_id = excluded.platform_project_id,
          platform_task_id = excluded.platform_task_id, job_id = excluded.job_id, source = excluded.source,
          media_kind = excluded.media_kind, name = excluded.name, prompt = excluded.prompt,
          output_url = COALESCE(excluded.output_url, platform_results.output_url), preview_url = COALESCE(excluded.preview_url, platform_results.preview_url),
          output_path = CASE
            WHEN COALESCE(platform_results.output_url, '') <> COALESCE(excluded.output_url, '') THEN excluded.output_path
            ELSE COALESCE(platform_results.output_path, excluded.output_path)
          END,
          available = 1, last_seen_at = excluded.last_seen_at`);
      for (const result of normalized) upsert.run({ ...result, marked: result.marked ? 1 : 0 });
      // Apply only confirmed website snapshots. Missing/failed reads must never
      // clear remote favorites, local favorites, or PR markers. Write all aliases
      // atomically so an old hidden row cannot resurrect an unfavorited asset.
      const groups = this.annotationGroups();
      const updateFavorite = this.database.db.prepare("UPDATE platform_results SET platform_marked = ? WHERE id = ?");
      for (const result of normalized) {
        if (typeof result.platformMarked !== "boolean") continue;
        for (const alias of groups.get(result.id) ?? []) updateFavorite.run(result.platformMarked ? 1 : 0, alias.id);
      }
    });
    this.reconcileResultAnnotations();
    return this.listResults(projectId);
  }

  setClipMarker(id: string, timeMs: number, enabled: boolean): number[] {
    if (!Number.isSafeInteger(timeMs) || timeMs < 0 || typeof enabled !== "boolean") {
      throw new AppError("INVALID_MARKER", "无效的剪辑标记时间");
    }
    const row = this.database.rows.platformResult(id);
    if (!row || row.media_kind !== "video") throw new AppError("RESULT_NOT_FOUND", "请选择视频素材");
    const result = this.database.mapPlatformResult(row);
    if (![".mp4", ".mov"].includes(resultMediaExtension(result))) {
      throw new AppError("MARKER_FORMAT_UNSUPPORTED", "PR 打点支持 MP4 和 MOV 视频");
    }
    // Include hidden history and other local bindings of the same remote asset.
    const aliases = resultAnnotationGroups(this.database.rows.platformResultAnnotationScope(row)
      .map(item => this.database.mapPlatformResult(item))).get(id)!;
    const times = new Set(aliases.flatMap(item => item.clipMarkersMs ?? []));
    if (enabled) times.add(timeMs); else times.delete(timeMs);
    const sorted = [...times].sort((a, b) => a - b);
    const update = this.database.db.prepare("UPDATE platform_results SET clip_markers_json = ?, marked = CASE WHEN ? THEN 1 ELSE marked END WHERE id = ?");
    this.database.transaction(() => {
      for (const alias of aliases) update.run(JSON.stringify(sorted), enabled ? 1 : 0, alias.id);
    });
    return sorted;
  }

  markResults(ids: string[], marked: boolean): PlatformResult[] {
    const normalized = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
    if (!normalized.length) throw new AppError("RESULT_SELECTION_EMPTY", "请至少选择一个结果");
    if (typeof marked !== "boolean") throw new AppError("INVALID_MARKER", "无效的收藏状态");
    const groups = this.annotationGroups();
    const update = this.database.db.prepare("UPDATE platform_results SET marked = ? WHERE id = ?");
    this.database.transaction(() => normalized.forEach((id) => {
      if (!this.database.rows.platformResult(id)) throw new AppError("RESULT_NOT_FOUND", `结果不存在：${id}`);
      for (const alias of groups.get(id) ?? []) update.run(marked ? 1 : 0, alias.id);
    }));
    return normalized.map((id) => this.getResult(id));
  }

  async exportResult(id: string, destination: string): Promise<PlatformResult> {
    let result = this.getResult(id);
    const exportPath = path.resolve(destination);
    fs.mkdirSync(path.dirname(exportPath), { recursive: true });
    const resultJob = result.jobId ? this.getJob(result.jobId) : null;
    // A single generation task may return several originals. Only the primary
    // artifact can use the job's single-output cache; siblings download their
    // own result URL instead of accidentally exporting the first artifact again.
    if (result.jobId && resultJob && (result.id === `job:${result.jobId}` || Boolean(result.outputUrl && canonicalPlatformOutputUrl(result.outputUrl) === canonicalPlatformOutputUrl(resultJob.outputUrl)))) {
      const job = await this.downloadJob(result.jobId, exportPath, result.clipMarkersMs);
      this.database.db.prepare("UPDATE platform_results SET output_path = ?, last_seen_at = ? WHERE id = ?")
        .run(job.outputPath, now(), id);
      return this.getResult(id);
    }
    const originalOutputUrl = canonicalPlatformOutputUrl(result.outputUrl);
    const cachedPreview = Boolean(result.outputPath && isPlatformPreviewOutputUrl(result.outputUrl));
    let sourcePath = !cachedPreview && result.outputPath && fs.existsSync(result.outputPath) ? result.outputPath : null;
    if (!sourcePath && originalOutputUrl) {
      const remote = new URL(originalOutputUrl);
      if (remote.protocol !== "https:") throw new AppError("DOWNLOAD_FAILED", "结果地址必须使用 HTTPS");
      const response = await fetch(remote);
      if (!response.ok) throw new AppError("DOWNLOAD_FAILED", `下载失败：HTTP ${response.status}`);
      sourcePath = path.join(this.paths.outputsDir, `${result.id.replace(/[^a-zA-Z0-9_-]/g, "-")}${platformResultExtension(result)}`);
      fs.writeFileSync(sourcePath, Buffer.from(await response.arrayBuffer()));
      this.database.db.prepare("UPDATE platform_results SET output_url = ?, output_path = ?, last_seen_at = ? WHERE id = ?")
        .run(originalOutputUrl, sourcePath, now(), id);
      result = this.getResult(id);
    }
    if (!sourcePath) throw new AppError("OUTPUT_NOT_FOUND", "该心影结果暂时没有可直接下载的地址，请先重新同步");
    if (result.clipMarkersMs?.length) await exportMarkedClip(sourcePath, exportPath, result.clipMarkersMs);
    else if (!samePath(sourcePath, exportPath)) fs.copyFileSync(sourcePath, exportPath);
    return result;
  }

  listPortraits(): PortraitAsset[] {
    return this.database.rows.portraits().map((row) => this.database.mapPortrait(row));
  }

  addPortraits(filePaths: string[], consentConfirmed: boolean): PortraitAsset[] {
    if (!filePaths.length) return this.listPortraits();
    filePaths.forEach((sourcePath) => ensureFile(sourcePath, PORTRAIT_EXTENSIONS));
    this.database.transaction(() => {
      for (const sourcePath of filePaths) {
        const id = crypto.randomUUID();
        const targetPath = path.join(this.paths.portraitsDir, `${id}${path.extname(sourcePath).toLowerCase()}`);
        fs.copyFileSync(sourcePath, targetPath);
        const timestamp = now();
        this.database.db.prepare(`INSERT INTO portrait_assets
          (id, name, display_name, file_path, mime_type, consent_confirmed, gender, age_group, ethnicity, application_scope,
           platform_status, review_note, platform_asset_id, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, '其他', '其他', '其他', 'domestic', 'local', '', NULL, ?, ?)`)
          .run(id, path.basename(sourcePath), path.parse(sourcePath).name, targetPath, mimeFromExtension(targetPath), consentConfirmed ? 1 : 0, timestamp, timestamp);
      }
    });
    return this.listPortraits();
  }

  authorizeReference(referenceId: string, projectId: string, consentConfirmed: boolean): Job {
    if (!consentConfirmed) throw new AppError("CONSENT_REQUIRED", "请先确认虚拟人像素材合规承诺");
    const project = this.getProject(projectId);
    if (!project.platformProjectId || !project.platformUrl) {
      throw new AppError("PLATFORM_PROJECT_REQUIRED", "请先选择心影空间和项目，再授权虚拟人像");
    }
    const row = this.database.rows.reference(referenceId);
    if (!row) throw new AppError("REFERENCE_NOT_FOUND", `参考素材不存在：${referenceId}`);
    const reference = this.database.mapReference(row);
    if (mediaKindFromMime(reference.mimeType) === "audio") {
      throw new AppError("AUDIO_PORTRAIT_UNSUPPORTED", "音频参考不能授权为虚拟人像；只有图片或视频可以授权");
    }
    if (reference.projectId !== projectId) throw new AppError("REFERENCE_PROJECT_MISMATCH", "参考素材不属于当前项目");
    const linkedPortraits = this.listPortraits().filter((portrait) => portrait.sourceReferenceId === referenceId);
    const linkedIds = new Set(linkedPortraits.map((portrait) => portrait.id));
    const linkedJobs = this.listJobsByKind("portrait-review").filter((job) => Boolean(job.portraitId && linkedIds.has(job.portraitId)));
    const activeJob = linkedJobs.find((job) => !TERMINAL_JOB_STATUSES.has(job.status));
    if (activeJob) return activeJob;
    const approvedPortrait = linkedPortraits.find((portrait) => portrait.platformStatus === "approved");
    const completedJob = approvedPortrait && linkedJobs.find((job) => job.portraitId === approvedPortrait.id && job.status === "completed");
    if (completedJob) return completedJob;
    const reusablePortrait = linkedPortraits[0];
    if (reusablePortrait) return this.submitPortraitReview(reusablePortrait.id, projectId);
    const before = new Set(this.listPortraits().map((portrait) => portrait.id));
    const imported = this.addPortraits([reference.filePath], true).find((portrait) => !before.has(portrait.id));
    if (!imported) throw new AppError("PORTRAIT_IMPORT_FAILED", "未能把参考图加入虚拟人像授权队列");
    this.database.db.prepare("UPDATE portrait_assets SET source_reference_id = ?, updated_at = ? WHERE id = ?")
      .run(referenceId, now(), imported.id);
    this.updatePortraitMetadata(imported.id, { displayName: automaticPortraitDisplayName(reference) });
    return this.submitPortraitReview(imported.id, projectId);
  }

  getPortrait(id: string): PortraitAsset {
    const row = this.database.rows.portrait(id);
    if (!row) throw new AppError("PORTRAIT_NOT_FOUND", `虚拟人像素材不存在：${id}`);
    return this.database.mapPortrait(row);
  }

  updatePortraitMetadata(id: string, input: PortraitMetadataInput): PortraitAsset {
    const current = this.getPortrait(id);
    const active = this.database.rows.jobsByPortrait(id).map((row) => this.database.mapJob(row))
      .find((job) => ["queued", "submitting", "running"].includes(job.status));
    if (active) throw new AppError("PORTRAIT_METADATA_LOCKED", "虚拟人像正在上传或审核，暂时不能修改资料");
    const next: PortraitAsset = {
      ...current,
      ...(input.displayName !== undefined ? { displayName: input.displayName.trim() } : {}),
      ...(input.gender !== undefined ? { gender: input.gender } : {}),
      ...(input.ageGroup !== undefined ? { ageGroup: input.ageGroup } : {}),
      ...(input.ethnicity !== undefined ? { ethnicity: input.ethnicity } : {}),
      ...(input.applicationScope !== undefined ? { applicationScope: input.applicationScope } : {}),
      updatedAt: now(),
    };
    validatePortraitMetadata(next);
    this.database.db.prepare(`UPDATE portrait_assets SET
      display_name = ?, gender = ?, age_group = ?, ethnicity = ?, application_scope = ?, updated_at = ? WHERE id = ?`)
      .run(next.displayName, next.gender, next.ageGroup, next.ethnicity, next.applicationScope, next.updatedAt, id);
    return this.getPortrait(id);
  }

  removePortrait(id: string): void {
    const portrait = this.getPortrait(id);
    const active = this.database.rows.jobsByPortrait(id).map((row) => this.database.mapJob(row))
      .filter((job) => !TERMINAL_JOB_STATUSES.has(job.status));
    if (active.length) throw new AppError("PORTRAIT_HAS_ACTIVE_JOB", "虚拟人像仍有关联的审核任务，请先完成或取消该任务");
    this.database.db.prepare("DELETE FROM portrait_assets WHERE id = ?").run(id);
    fs.rmSync(portrait.filePath, { force: true });
  }

  previewSubmission(projectId: string): SubmissionPreview {
    const storedProject = this.getProject(projectId);
    if (storedProject.historySource) {
      const source = storedProject.historySource;
      const materials = resolveHistoryMaterials(source, this.listReferences(projectId), this.listPlatformPortraits());
      const references = materials.flatMap((item) => item.reference ? [item.reference] : []);
      const selectedPortraits = materials.flatMap((item) => item.portrait ? [item.portrait] : []);
      const warnings: string[] = [];
      if (new Set(historyMaterialOrder(source)).size !== materials.length) warnings.push("历史编辑素材包含重复项，请重新选择");
      if (materials.some((item) => item.unavailable || item.kind === "unknown")) warnings.push("至少一项参考素材已失效或类型未知，请重新选择");
      if (selectedPortraits.some((item) => item.workspaceId && item.workspaceId !== storedProject.platformWorkspaceId)) warnings.push("虚拟人像不属于当前空间，请重新选择");
      for (const reference of references) {
        if (!fs.existsSync(reference.filePath)) warnings.push(`素材文件已丢失：${reference.name}`);
        if (reference.role === "character" && (mediaKindFromMime(reference.mimeType) === "video" || !nativeImageAuditEnabled(storedProject))) warnings.push(`人物图片/视频必须先通过虚拟人像授权并替换原素材：${reference.name}`);
      }
      if (!historySourceMatches(source, storedProject.platformUrl)) warnings.push("历史素材与所选对话不一致，请重新选择记录");
      if (!storedProject.prompt.trim()) warnings.push("提示词为空");
      const profile = modelProfile(storedProject.modelName);
      if (!profile || !profile.modes.includes(storedProject.mode)) warnings.push("当前模型或生成模式不支持历史素材复用");
      warnings.push(...materialLimitWarnings(storedProject.modelName, materials.map((item) => item.kind)));
      if (storedProject.mode === "text-to-video" && materials.length) warnings.push("文生视频模式不能包含历史参考素材");
      if (!["text-to-video", "image-generation"].includes(storedProject.mode) && !materials.length) warnings.push("当前模式需要参考素材");
      if (storedProject.mode === "image-generation" && materials.some(item => item.kind !== "image")) warnings.push("图片生成仅支持图片参考，不能带入视频或音频");
      if (storedProject.mode === "first-last-frame" && (materials.length !== 2 || materials.some((item) => item.kind !== "image" || item.portrait))) warnings.push("首尾帧模式必须正好包含两张图片，不能使用视频角色");
      const labels = new Set(materials.map((item) => item.label));
      const invalid = [...canonicalizePromptMaterialReferences(storedProject.prompt).matchAll(/@(图|视频|音频)\d+/g)].map((match) => match[0]).filter((label) => !labels.has(label));
      if (invalid.length) warnings.push(`提示词引用了不存在的编号：${[...new Set(invalid)].join("、")}`);
      return { project: storedProject, references, selectedPortraits, orderedLabels: materials.map((item) => `${item.label} · ${item.cloud ? "官网原素材" : item.portrait ? "心影虚拟人像" : "新上传素材"} · ${item.name}`), warnings, ready: warnings.length === 0 };
    }
    const references = this.listReferences(projectId);
    const platformPortraits = new Map(this.listPlatformPortraits().map((portrait) => [portrait.id, portrait]));
    const materialOrder = reconcileMaterialOrder(storedProject.materialOrder, storedProject.portraitIds, references.map((reference) => reference.id));
    const project = { ...storedProject, materialOrder };
    const selectedPortraits = materialOrder
      .map(parseMaterialKey)
      .filter((item): item is { kind: "portrait"; id: string } => item?.kind === "portrait")
      .map((item) => platformPortraits.get(item.id))
      .filter((portrait): portrait is PlatformPortrait => Boolean(portrait));
    const referencesById = new Map(references.map((reference) => [reference.id, reference]));
    const portraitsById = new Map(selectedPortraits.map((portrait) => [portrait.id, portrait]));
    const orderedKinds = materialOrder.map((key) => {
      const item = parseMaterialKey(key);
      if (item?.kind === "portrait") return portraitsById.get(item.id)?.mediaKind ?? "unknown";
      const reference = item?.kind === "reference" ? referencesById.get(item.id) : undefined;
      return reference ? mediaKindFromMime(reference.mimeType) : "unknown";
    });
    const mediaLabels = assignMediaLabels(orderedKinds);
    const warnings: string[] = [];
    if (!project.prompt.trim()) warnings.push("提示词为空");
    if (!project.platformWorkspaceId || !project.platformProjectId) warnings.push("请先从心影空间与项目列表选择一个项目");
    if (!project.platformUrl) warnings.push("当前心影项目尚未建立内容生成会话，请重新进入该项目");
    if (project.portraitIds.length !== selectedPortraits.length || selectedPortraits.some((portrait) => !portrait.available)) warnings.push("至少一个已选心影虚拟人像当前不可用，请重新同步并选择");
    if (!["text-to-video", "image-generation"].includes(project.mode) && references.length + selectedPortraits.length === 0) warnings.push("当前模式需要至少一项参考素材或心影虚拟人像");
    if (project.mode === "image-generation") {
      if (orderedKinds.some(kind => kind !== "image")) warnings.push("图片生成仅支持图片参考，不能带入视频或音频");
      if (project.draftMode || project.smartBalance) warnings.push("样片模式和智能均衡仅适用于视频，请关闭后提交图片任务");
    }
    if (project.mode === "text-to-video" && (references.length > 0 || selectedPortraits.length > 0)) warnings.push("文生视频模式不能包含参考图或虚拟人像，请移除素材或切换生成模式");
    if (project.mode === "first-last-frame" && (references.length !== 2 || references.some((reference) => mediaKindFromMime(reference.mimeType) !== "image"))) warnings.push("首尾帧模式必须正好包含两张图片");
    if (project.mode === "first-last-frame" && selectedPortraits.length > 0) warnings.push("首尾帧模式不能同时使用心影虚拟人像");
    if (project.mode === "first-last-frame" && !project.modelName.includes("首尾帧")) warnings.push("首尾帧模式必须选择名称包含“首尾帧”的心影模型");
    if (project.mode !== "first-last-frame" && project.modelName.includes("首尾帧")) warnings.push("当前生成模式与首尾帧模型不匹配");
    if (project.mode === "first-last-frame" && references.length === 2 && (references[0].role !== "first-frame" || references[1].role !== "last-frame")) {
      warnings.push("首尾帧模式请将 @图1 标为首帧、@图2 标为尾帧");
    }
    const unresolvedPersonReferences = references.filter((reference) =>
      reference.role === "character" && (mediaKindFromMime(reference.mimeType) === "video"
        || mediaKindFromMime(reference.mimeType) === "image" && !nativeImageAuditEnabled(project)));
    if (unresolvedPersonReferences.length) {
      warnings.push(`人物图片/视频必须先通过虚拟人像授权并替换原素材：${unresolvedPersonReferences.map((item) => item.name).join("、")}`);
    }
    warnings.push(...materialLimitWarnings(project.modelName, orderedKinds));
    references.forEach((item) => {
      if (!fs.existsSync(item.filePath)) warnings.push(`素材文件已丢失：${item.name}`);
    });
    if (!orderedKinds.includes("unknown")) {
      const availableLabels = new Set(mediaLabels);
      const promptLabels = [...project.prompt.matchAll(/@(图|视频|音频)\d+/g)].map((match) => match[0]);
      const invalid = [...new Set(promptLabels.filter((label) => !availableLabels.has(label)))];
      if (invalid.length) warnings.push(`提示词引用了不存在的编号：${invalid.join("、")}`);
    }
    return {
      project,
      references,
      selectedPortraits,
      orderedLabels: materialOrder.map((key, index) => {
        const item = parseMaterialKey(key);
        if (item?.kind === "portrait") {
          const portrait = portraitsById.get(item.id);
          const kind = portrait?.mediaKind ?? "unknown";
          return `${mediaLabels[index]} / @${mediaKindEnglishLabel(kind)}${mediaLabels[index].match(/\d+$/)?.[0] ?? "?"} · 心影虚拟人像 · ${portrait?.displayName ?? item.id}`;
        }
        const reference = item?.kind === "reference" ? referencesById.get(item.id) : undefined;
        const kind = reference ? mediaKindFromMime(reference.mimeType) : "unknown";
        return `${mediaLabels[index]} / @${mediaKindEnglishLabel(kind)}${mediaLabels[index].match(/\d+$/)?.[0] ?? "?"} · ${reference?.role ?? "other"} · ${reference?.name ?? item?.id ?? key}`;
      }),
      warnings,
      ready: warnings.length === 0,
    };
  }

  submitGeneration(projectId: string): Job {
    return this.submitGenerationBatch(projectId, 1).jobs[0];
  }

  submitGenerationBatch(projectId: string, count: number, directorRunKey?: string, execution?: GenerationExecutionPolicy): GenerationBatch {
    if (execution !== undefined && !proLocalExecutionPolicy(execution)) throw new AppError("INVALID_EXECUTION_POLICY", "生成执行会话策略无效，未创建任务");
    if (!Number.isInteger(count) || count < 1 || count > 20) {
      throw new AppError("INVALID_GENERATION_COUNT", "单次批量生成数量必须是 1 到 20 的整数");
    }
    const normalizedRunKey = directorRunKey?.trim() || "";
    // Manual submission inherits only persisted plan provenance. A keyed
    // director request always uses its own frozen manifest, including omission.
    execution ??= normalizedRunKey ? undefined : this.getProject(projectId).generationExecution;
    if (normalizedRunKey) {
      const existing = this.database.rows.generationJobsByDirectorRun(normalizedRunKey).map((row) => this.database.mapJob(row));
      if (existing.length) {
        if (existing.some((job) => job.projectId !== projectId || JSON.stringify(job.parameters.generationExecution) !== JSON.stringify(execution)) || existing.length !== count) {
          throw new AppError("DIRECTOR_RUN_KEY_CONFLICT", "自动生成请求标识与已有任务不一致，已停止以防止重复扣费");
        }
        const batchId = String(existing[0].parameters.batchId ?? "");
        if (!batchId || existing.some((job) => job.parameters.batchId !== batchId)) {
          throw new AppError("DIRECTOR_RUN_KEY_CONFLICT", "已有自动生成任务的批次记录不完整，已停止以防止重复扣费");
        }
        for (const job of existing) {
          this.addJobEvent(job.id, "info", "DIRECTOR_RUN_DEDUPLICATED", "检测到同一自动生成请求，已复用原任务而未重复提交", { directorRunKey: normalizedRunKey });
        }
        return { batchId, count, jobs: existing, deduplicated: true };
      }
    }
    const preview = this.previewSubmission(projectId);
    if (!preview.ready) {
      throw new AppError("PROJECT_NOT_READY", "项目尚未达到提交条件", preview.warnings);
    }
    const batchId = crypto.randomUUID();
    const prepared: Array<{ id: string; timestamp: string; snapshotDir: string; references: ReferenceAsset[] }> = [];
    const snapshotDirs: string[] = [];
    try {
      for (let takeIndex = 0; takeIndex < count; takeIndex += 1) {
        const id = crypto.randomUUID();
        const timestamp = now();
        const snapshotDir = path.join(this.paths.jobSnapshotsDir, id);
        snapshotDirs.push(snapshotDir);
        if (preview.references.length) fs.mkdirSync(snapshotDir, { recursive: true });
        const references = preview.references.map((reference, index) => {
          const extension = path.extname(reference.filePath).toLowerCase();
          const snapshotPath = path.join(snapshotDir, `${String(index + 1).padStart(3, "0")}-${reference.id}${extension}`);
          fs.copyFileSync(reference.filePath, snapshotPath);
          const snapshotHash = hashFile(snapshotPath);
          if (snapshotHash !== reference.sha256) {
            throw new AppError("REFERENCE_CHANGED", `素材在提交快照期间发生变化：${reference.name}`);
          }
          return { ...reference, filePath: snapshotPath, sha256: snapshotHash };
        });
        prepared.push({ id, timestamp, snapshotDir, references });
      }
      this.database.transaction(() => {
        const insert = this.database.db.prepare(`INSERT INTO jobs
          (id, kind, project_id, portrait_id, status, platform_task_id, prompt_snapshot,
           parameters_json, references_json, output_path, output_url, error_code, error_message,
           requires_human_reason, retry_count, created_at, submitted_at, completed_at, updated_at)
          VALUES (?, 'generation', ?, NULL, 'queued', NULL, ?, ?, ?, NULL, NULL, NULL, NULL, NULL, 0, ?, NULL, NULL, ?)`);
        prepared.forEach((item, takeIndex) => insert.run(
          item.id,
          projectId,
          preview.project.prompt,
          JSON.stringify({
            mode: preview.project.mode,
            modelName: preview.project.modelName,
            platformUrl: preview.project.platformUrl,
            ...(execution ? { generationExecution: execution } : {}),
            platformWorkspaceId: preview.project.platformWorkspaceId,
            platformProjectId: preview.project.platformProjectId,
            aspectRatio: preview.project.aspectRatio,
            duration: preview.project.duration,
            resolution: preview.project.resolution,
            audioEnabled: preview.project.audioEnabled,
            videoFormat: preview.project.videoFormat,
            networkEnabled: preview.project.networkEnabled,
            ...generationOptions(preview.project),
            conversationHistorySource: preview.project.historySource ?? undefined,
            reuseUnknownMaterials: preview.project.historySource ? true : undefined,
            portraitIds: preview.project.historySource ? preview.selectedPortraits.map((item) => item.id) : preview.project.portraitIds,
            materialOrder: preview.project.historySource ? historyMaterialOrder(preview.project.historySource) : preview.project.materialOrder,
            platformPortraits: preview.selectedPortraits,
            batchId,
            directorRunKey: normalizedRunKey || undefined,
            takeNumber: takeIndex + 1,
            takeCount: count,
          }),
          JSON.stringify(item.references),
          item.timestamp,
          item.timestamp,
        ));
      });
    } catch (error) {
      for (const snapshotDir of snapshotDirs) {
        if (snapshotDir.startsWith(`${this.paths.jobSnapshotsDir}${path.sep}`)) {
          fs.rmSync(snapshotDir, { recursive: true, force: true });
        }
      }
      throw error;
    }
    for (const [index, item] of prepared.entries()) {
      this.addJobEvent(item.id, "info", "JOB_QUEUED", count === 1
        ? "生成任务已加入本地队列"
        : `批次 ${batchId.slice(0, 8)} 的第 ${index + 1}/${count} 条生成任务已加入本地队列`, { batchId, takeNumber: index + 1, takeCount: count });
    }
    this.notifyJobsChanged(prepared.map(item => item.id));
    return { batchId, count, jobs: prepared.map((item) => this.getJob(item.id)), deduplicated: false };
  }

  submitPortraitReview(portraitId: string, projectId?: string): Job {
    const portrait = this.getPortrait(portraitId);
    if (!portrait.consentConfirmed) {
      throw new AppError("CONSENT_REQUIRED", "提交虚拟人像审核前必须确认已获得素材授权");
    }
    validatePortraitMetadata(portrait);
    const active = this.database.rows.jobsByPortrait(portraitId).map((row) => this.database.mapJob(row))
      .find((job) => !TERMINAL_JOB_STATUSES.has(job.status));
    if (active) throw new AppError("PORTRAIT_REVIEW_ACTIVE", `该素材已有活动审核任务：${active.id}`);
    const timestamp = now();
    const id = crypto.randomUUID();
    const project = projectId ? this.getProject(projectId) : undefined;
    if (projectId && (!project?.platformProjectId || !project.platformUrl)) {
      throw new AppError("PLATFORM_PROJECT_REQUIRED", "请先选择心影空间和项目，再上传授权虚拟人像");
    }
    const parameters = project ? {
      platformUrl: project.platformUrl,
      platformWorkspaceId: project.platformWorkspaceId,
      platformProjectId: project.platformProjectId,
      modelName: project.modelName,
    } : {};
    this.database.transaction(() => {
      this.database.db.prepare(`INSERT INTO jobs
        (id, kind, project_id, portrait_id, status, platform_task_id, prompt_snapshot,
         parameters_json, references_json, output_path, output_url, error_code, error_message,
         requires_human_reason, retry_count, created_at, submitted_at, completed_at, updated_at)
        VALUES (?, 'portrait-review', ?, ?, 'queued', NULL, '', ?, '[]', NULL, NULL, NULL, NULL, NULL, 0, ?, NULL, NULL, ?)`)
        .run(id, projectId ?? null, portraitId, JSON.stringify(parameters), timestamp, timestamp);
      this.database.db.prepare("UPDATE portrait_assets SET platform_status = 'queued', updated_at = ? WHERE id = ?")
        .run(timestamp, portraitId);
    });
    this.addJobEvent(id, "info", "PORTRAIT_REVIEW_QUEUED", "虚拟人像审核任务已加入本地队列");
    this.notifyJobsChanged([id]);
    return this.getJob(id);
  }

  listJobs(): Job[] {
    return this.database.rows.jobs().map((row) => this.database.mapJob(row));
  }

  listJobSummaries(): Job[] {
    return this.database.rows.jobSummaries().map((row) => this.database.mapJob(row));
  }

  listJobsByKind(kind: Job["kind"]): Job[] {
    return this.database.rows.jobsByKind(kind).map((row) => this.database.mapJob(row));
  }

  listJobsByKindAndStatus(kind: Job["kind"], status: Job["status"]): Job[] {
    return this.database.rows.jobsByKindAndStatus(kind, status).map((row) => this.database.mapJob(row));
  }

  findGenerationBatchTake(batchId: string, takeNumber: number): Job | null {
    const row = this.database.rows.generationJobByBatchTake(batchId, takeNumber);
    return row ? this.database.mapJob(row) : null;
  }

  listQueuedJobs(): Job[] {
    return this.database.rows.queuedJobs().map((row) => this.database.mapJob(row));
  }

  nextQueuedJob(): Job | null {
    const row = this.database.rows.nextQueuedJob();
    return row ? this.database.mapJob(row) : null;
  }

  recoverInterruptedJobs(): Job[] {
    const interrupted = this.database.rows.jobsByStatus("submitting").map((row) => this.database.mapJob(row));
    for (const job of interrupted) {
      if (job.kind === "generation" && job.platformTaskId?.startsWith("pending-chat:")) {
        this.updateJob(job.id, {
          status: "queued",
          automationStage: "recovering",
          recoveryState: "scheduled",
          nextRetryAt: now(),
          lastRecoveryCode: "APP_RESTART_DURING_SUBMIT",
          errorCode: "APP_RESTART_DURING_SUBMIT",
          errorMessage: "APP 在提交确认阶段退出；将先核对心影会话，再决定是否继续",
          requiresHumanReason: null,
        });
        this.addJobEvent(
          job.id,
          "warning",
          "APP_RESTART_AUTO_RECOVERY",
          "检测到提交前已保存心影会话位置；APP 将先查重，确认未提交后才会安全续跑",
        );
        continue;
      }
      this.updateJob(job.id, {
        status: "needs-human",
        automationStage: "attention",
        recoveryState: "manual",
        nextRetryAt: null,
        lastRecoveryCode: "APP_RESTART_DURING_SUBMIT",
        errorCode: "APP_RESTART_DURING_SUBMIT",
        errorMessage: "APP 在提交阶段退出，无法安全判断心影是否已经收到任务",
        requiresHumanReason: "请在原网页模式检查是否出现了对应的新对话；确认后再恢复任务，避免重复提交",
      });
      this.addJobEvent(
        job.id,
        "warning",
        "APP_RESTART_DURING_SUBMIT",
        "检测到上次运行在提交阶段中断，已暂停并等待人工确认，防止重复提交",
      );
    }
    return interrupted.map((job) => this.getJob(job.id));
  }

  getJob(id: string): Job {
    const row = this.database.rows.job(id);
    if (!row) throw new AppError("JOB_NOT_FOUND", `任务不存在：${id}`);
    return this.database.mapJob(row);
  }

  listJobEvents(id: string): JobEvent[] {
    this.getJob(id);
    return this.database.rows.events(id).map((row) => this.database.mapEvent(row));
  }

  addJobEvent(
    jobId: string,
    level: JobEvent["level"],
    code: string,
    message: string,
    metadata: Record<string, unknown> = {},
  ): void {
    this.database.db.prepare(`INSERT INTO job_events
      (job_id, level, code, message, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(jobId, level, code, message, JSON.stringify(metadata), now());
  }

  updateJob(id: string, patch: Partial<Job>): Job {
    const current = this.getJob(id);
    const next = { ...current, ...patch, updatedAt: now() };
    this.database.db.prepare(`UPDATE jobs SET
      status = @status, platform_task_id = @platformTaskId,
      platform_execution_id = @platformExecutionId, progress = @progress,
      progress_label = @progressLabel, last_checked_at = @lastCheckedAt,
      output_path = @outputPath,
      output_url = @outputUrl, error_code = @errorCode, error_message = @errorMessage,
      requires_human_reason = @requiresHumanReason, retry_count = @retryCount,
      automation_stage = @automationStage, recovery_state = @recoveryState,
      next_retry_at = @nextRetryAt, last_recovery_code = @lastRecoveryCode,
      submitted_at = @submittedAt, completed_at = @completedAt, updated_at = @updatedAt
      WHERE id = @id`).run(next);
    this.notifyJobsChanged([id]);
    return this.getJob(id);
  }

  /** One batch owns one native website execution session, never the global
   * MCP binding. No schema migration or rewriting of old plans is involved. */
  beginWebCompatibilitySession(jobId: string): Job {
    return this.database.transaction(() => {
      const job = this.getJob(jobId), source = generationRequestIdentity(job.parameters.platformUrl);
      if (!proLocalExecutionPolicy(job.parameters.generationExecution) || !source?.sessionId
        || job.kind !== "generation" || job.parameters.mode === "image-generation" || job.parameters.takeNumber !== 1
        || job.parameters.executionEngine !== "web" || job.parameters.conversationHistorySource || job.parameters.reuseFromPlatformTaskId
        || job.parameters.webCompatibilitySession !== undefined || job.platformTaskId || job.platformExecutionId
        || job.parameters.officialAttempt || job.parameters.officialReceipt || job.parameters.officialUploadPending) {
        throw new AppError("WEB_COMPATIBILITY_SESSION_UNKNOWN", "不允许为此任务自动新建网页兼容会话，原目标和任务保留");
      }
      const batchId = job.parameters.batchId;
      if (typeof batchId !== "string" || !/^[A-Za-z0-9_-]{1,512}$/.test(batchId)) throw new AppError("INVALID_EXECUTION_CHECKPOINT", "批次编号无效，未新建会话");
      const rows = this.database.rows.generationJobsByBatch(batchId);
      const jobs = rows.map(row => this.database.mapJob(row));
      if (!jobs.length || !jobs.some(item => item.id === job.id) || jobs.some(item => item.projectId !== job.projectId
        || item.parameters.platformUrl !== job.parameters.platformUrl || !proLocalExecutionPolicy(item.parameters.generationExecution)
        || item.parameters.webCompatibilitySession !== undefined || item.platformTaskId || item.platformExecutionId
        || item.parameters.officialAttempt || item.parameters.officialReceipt || item.parameters.officialUploadPending
        || item.parameters.executionEngine === "official-mcp" || item.parameters.conversationHistorySource || item.parameters.reuseFromPlatformTaskId)) {
        throw new AppError("INVALID_EXECUTION_CHECKPOINT", "批次状态不允许新建兼容会话，未修改原任务");
      }
      const session: WebCompatibilitySession = { version: 1, state: "creating", ownerJobId: job.id, batchId,
        sourcePlatformUrl: job.parameters.platformUrl as string, projectId: source.projectId, contextSessionId: source.sessionId };
      const update = this.database.db.prepare("UPDATE jobs SET parameters_json = ?, updated_at = ? WHERE id = ?");
      for (const item of jobs) update.run(JSON.stringify({ ...item.parameters, executionEngine: "web", webCompatibilitySession: session }), now(), item.id);
      this.addJobEvent(job.id, "info", "WEB_COMPATIBILITY_SESSION_INTENT", "按已批准的 Pro 本地记录策略创建独立网页兼容执行会话；不更改原官方绑定，创建结果不明时不重建");
      return this.getJob(job.id);
    });
  }

  completeWebCompatibilitySession(jobId: string, generationUrl: string): Job {
    return this.database.transaction(() => {
      const job = this.getJob(jobId), source = generationRequestIdentity(job.parameters.platformUrl);
      const saved = webCompatibilitySession(job.parameters, source), target = generationRequestIdentity(generationUrl);
      let native = false;
      try { const url = new URL(generationUrl); native = url.hostname === "blueaivideo.com" && ["/agentlab", "/avpAgent"].includes(url.pathname); } catch { /* Reject below. */ }
      if (!saved || saved.state !== "creating" || saved.ownerJobId !== job.id || !target?.sessionId || !native
        || target.projectId !== saved.projectId || target.sessionId === saved.contextSessionId) {
        throw new AppError("WEB_COMPATIBILITY_SESSION_UNKNOWN", "新建网页会话回执无法与原项目对应，已保留创建意图，不会自动重建");
      }
      const jobs = this.database.rows.generationJobsByBatch(saved.batchId).map(row => this.database.mapJob(row));
      if (!jobs.length || !jobs.some(item => item.id === job.id) || jobs.some(item => item.projectId !== job.projectId || JSON.stringify(webCompatibilitySession(item.parameters, generationRequestIdentity(item.parameters.platformUrl))) !== JSON.stringify(saved)
        || item.platformTaskId || item.platformExecutionId)) throw new AppError("INVALID_EXECUTION_CHECKPOINT", "创建期间批次状态已变化，未采用新会话");
      const ready: WebCompatibilitySession = { ...saved, state: "ready", sessionId: target.sessionId };
      const update = this.database.db.prepare("UPDATE jobs SET parameters_json = ?, updated_at = ? WHERE id = ?");
      for (const item of jobs) update.run(JSON.stringify({ ...item.parameters, webCompatibilitySession: ready }), now(), item.id);
      this.addJobEvent(job.id, "info", "WEB_COMPATIBILITY_SESSION_READY", "已保存本批网页兼容执行会话，原官方上下文不变；后续条目只复用此会话");
      return this.getJob(job.id);
    });
  }

  /** Execution checkpoints are mutable; the prompt, settings and reference snapshot are not. */
  recordJobExecutionState(id: string, patch: Record<string, unknown>, statusPatch: Partial<Job> = {}): Job {
    const allowed = new Set(["executionEngine", "executionRouteReason", "officialAttempt", "officialReceipt", "officialUploadPending", "officialOutputs", "webResultMonitor"]);
    if (Object.keys(patch).some(key => !allowed.has(key)) || "parameters" in statusPatch) throw new AppError("INVALID_EXECUTION_CHECKPOINT", "不能修改任务的生成参数快照");
    return this.database.transaction(() => {
      const current = this.getJob(id);
      if (patch.webResultMonitor !== undefined && (patch.webResultMonitor !== true || current.kind !== "generation"
        || current.status !== "running" || !current.platformTaskId?.startsWith("chat:") || !/^[1-9]\d*$/.test(current.platformExecutionId ?? ""))) {
        throw new AppError("INVALID_EXECUTION_CHECKPOINT", "仅已取得正式任务回执的网页生成可启用后台只读同步");
      }
      if (patch.officialOutputs !== undefined) {
        const outputs = patch.officialOutputs;
        const mediaKind = current.parameters.mode === "image-generation" ? "image" : "video";
        if (current.parameters.executionEngine !== "official-mcp" || !Array.isArray(outputs) || !outputs.length || outputs.length > 100 || outputs.some(item => {
          if (!item || item.mediaKind !== mediaKind || typeof item.url !== "string" || item.url.length > 8192) return true;
          try { const url = new URL(item.url); return url.protocol !== "https:" || Boolean(url.username || url.password); } catch { return true; }
        })) throw new AppError("INVALID_EXECUTION_CHECKPOINT", "官方原文件产物记录不可验证，未修改任务");
      }
      this.database.db.prepare("UPDATE jobs SET parameters_json = ?, updated_at = ? WHERE id = ?").run(JSON.stringify({ ...current.parameters, ...patch }), now(), id);
      return this.updateJob(id, statusPatch);
    });
  }

  removeJobs(ids: string[]): JobDeleteResult {
    const requestedIds = [...new Set(ids.filter(Boolean))];
    const existing = requestedIds.map((id) => this.database.rows.job(id)).filter(Boolean).map((row) => this.database.mapJob(row!));
    const removable = existing.filter((job) => TERMINAL_JOB_STATUSES.has(job.status));
    const skipped = existing
      .filter((job) => !TERMINAL_JOB_STATUSES.has(job.status))
      .map((job) => ({ id: job.id, status: job.status }));
    if (removable.length) {
      this.database.transaction(() => {
        const statement = this.database.db.prepare("DELETE FROM jobs WHERE id = ?");
        for (const job of removable) statement.run(job.id);
      });
      this.notifyJobsChanged(removable.map(job => job.id));
      for (const job of removable) {
        fs.rmSync(path.join(this.paths.jobSnapshotsDir, job.id), { recursive: true, force: true });
      }
    }
    return { requestedIds, removedIds: removable.map((job) => job.id), skipped };
  }

  removeJob(id: string): JobDeleteResult {
    this.getJob(id);
    return this.removeJobs([id]);
  }

  cancelJob(id: string): Job {
    const job = this.getJob(id);
    if (["completed", "failed"].includes(job.status)) return job;
    if (job.status === "cancelled") {
      return job.requiresHumanReason || job.errorCode || job.errorMessage
        ? this.updateJob(id, { requiresHumanReason: null, errorCode: null, errorMessage: null })
        : job;
    }
    if (!["draft", "queued", "needs-human", "needs-login"].includes(job.status)) {
      throw new AppError("CANCEL_NEEDS_PLATFORM", "运行中的任务必须在心影页面确认取消");
    }
    const updated = this.updateJob(id, {
      status: "cancelled",
      automationStage: "cancelled",
      recoveryState: "none",
      nextRetryAt: null,
      completedAt: now(),
      errorCode: null,
      errorMessage: null,
      requiresHumanReason: null,
    });
    if (job.kind === "portrait-review" && job.portraitId) {
      this.updatePortraitReviewState(job.portraitId, "local", "本地审核任务已取消；如心影表单仍打开，请人工关闭");
    }
    this.addJobEvent(id, "warning", "JOB_CANCELLED", "任务已在本地取消");
    return updated;
  }

  resumeJob(id: string): Job {
    const job = this.getJob(id);
    if (!["needs-human", "needs-login", "failed"].includes(job.status)) {
      throw new AppError("JOB_NOT_RESUMABLE", `任务当前状态不可恢复：${job.status}`);
    }
    const updated = this.updateJob(id, {
      status: "queued",
      automationStage: "queued",
      recoveryState: "none",
      nextRetryAt: null,
      errorCode: null,
      errorMessage: null,
      requiresHumanReason: null,
      retryCount: job.retryCount + 1,
    });
    this.addJobEvent(id, "info", "JOB_RESUMED", "人工处理完成，任务已重新加入队列");
    return updated;
  }

  updatePortraitReviewState(id: string, platformStatus: PortraitAsset["platformStatus"], reviewNote: string): PortraitAsset {
    this.getPortrait(id);
    this.database.db.prepare("UPDATE portrait_assets SET platform_status = ?, review_note = ?, updated_at = ? WHERE id = ?")
      .run(platformStatus, reviewNote, now(), id);
    return this.getPortrait(id);
  }

  approvePortraitFromPlatform(id: string, portrait: PlatformPortrait, reviewNote: string): PortraitAsset {
    this.getPortrait(id);
    this.syncPlatformPortraits([portrait], portrait.workspaceId, false);
    this.database.db.prepare(`UPDATE portrait_assets
      SET platform_status = 'approved', platform_asset_id = ?, review_note = ?, updated_at = ?
      WHERE id = ?`)
      .run(portrait.platformAssetId, reviewNote, now(), id);
    return this.getPortrait(id);
  }

  async downloadJob(id: string, destination: string, clipMarkersMs?: number[]): Promise<Job> {
    const job = this.getJob(id);
    if (job.status !== "completed") throw new AppError("JOB_NOT_COMPLETE", "任务尚未完成");
    const exportPath = path.resolve(destination);
    fs.mkdirSync(path.dirname(exportPath), { recursive: true });
    let current = job;
    const originalOutputUrl = canonicalPlatformOutputUrl(job.outputUrl);
    const cachedPreview = Boolean(job.outputPath && isPlatformPreviewOutputUrl(job.outputUrl));
    let sourcePath = !cachedPreview && job.outputPath && fs.existsSync(job.outputPath) ? job.outputPath : null;
    if (!sourcePath && originalOutputUrl) {
      let resultUrl: URL;
      try {
        resultUrl = new URL(originalOutputUrl);
      } catch {
        throw new AppError("DOWNLOAD_FAILED", "结果地址无效");
      }
      if (resultUrl.protocol !== "https:") throw new AppError("DOWNLOAD_FAILED", "结果地址必须使用 HTTPS");
      const response = await fetch(resultUrl);
      if (!response.ok) throw new AppError("DOWNLOAD_FAILED", `下载失败：HTTP ${response.status}`);
      const managedPath = path.join(this.paths.outputsDir, `${job.id}-${safeOutputName(exportPath)}`);
      const stagingPath = `${managedPath}.${crypto.randomUUID()}.part`;
      try {
        fs.writeFileSync(stagingPath, Buffer.from(await response.arrayBuffer()));
        fs.copyFileSync(stagingPath, managedPath);
      } finally {
        fs.rmSync(stagingPath, { force: true });
      }
      current = this.updateJob(id, { outputUrl: originalOutputUrl, outputPath: managedPath });
      sourcePath = managedPath;
    }
    if (!sourcePath) {
      throw new AppError("OUTPUT_NOT_FOUND", "任务没有可下载的输出");
    }
    const times = clipMarkersMs ?? this.listResults(job.projectId ?? undefined).find(result => result.jobId === id)?.clipMarkersMs;
    if (times?.length) await exportMarkedClip(sourcePath, exportPath, times);
    else if (!samePath(sourcePath, exportPath)) fs.copyFileSync(sourcePath, exportPath);
    this.addJobEvent(id, "info", "OUTPUT_DOWNLOADED", "结果已导出，结果库主文件保持不变", {
      destination: exportPath,
      libraryPath: current.outputPath,
    });
    return current;
  }

  filePathFromMediaUrl(url: string): string {
    return fileURLToPath(url);
  }
}
