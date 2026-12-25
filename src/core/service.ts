import crypto from "node:crypto";
import fs from "node:fs";
import { hashMediaFile as hashFile, copyMediaFile, withPreparedMedia } from "./media-io";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { preservePortraitCacheIdentities } from "./portrait-sync-identity";
import { buildJobDiagnosticReport } from "./job-diagnostics";
import type {
  DirectorAuthorizationState,
  DirectorManifest,
  DirectorPreparedMaterial,
  DirectorRunPreparation,
  DirectorRunValidation,
  GenerationBatch,
  GenerationExecutionPolicy,
  ManualGenerationRequest,
  ManualSubmissionPreview,
  ManualSubmissionState,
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
import { canonicalPlatformOutputUrl, isPlatformPreviewOutputUrl, resultMediaExtension, isOfficialGeneration, usesOfficialOriginal, sortResultsNewestFirst } from "../shared/platform-results";
import { enrichOfficialResultGenerationMetadata } from "./result-generation-metadata";
import { officialProjectResultRows, resultLibraryProjects, resultLibraryRows } from "../shared/result-library-scope";
import { DEFAULT_XINYING_MODEL, modelProfile, dynamicModelTargetMatches } from "../shared/model-profiles";
import { inferJobOrigin } from "../shared/job-presentation";
import { generationOptions, nativeImageAuditEnabled, resolveGenerationOptionsForOutput, usesDirectImageReferences } from "../shared/generation-options";
import { modelReferencePolicyKey, modelSeedancePortraitScope, modelUsesNativeReferenceModeration } from "../shared/generation-reference-policy";
import { imageBackgroundLabel, validImageBackground } from "../shared/image-background";
import { imageOutputFormatLabel, validImageOutputFormat } from "../shared/image-output-format";
import { imageResultReferenceIssue } from "../shared/image-result-reference";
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
import { resultReferenceReviewKey, resultReuseIssue } from "../shared/result-reuse";
import { officialReceiptContextSession } from "../shared/official-receipt";
import { ResultReuseImports, RESULT_EDIT_REQUEST } from "./result-reuse-imports";
import { PORTRAIT_FILE_EXTENSIONS, REFERENCE_FILE_EXTENSIONS } from "../shared/reference-formats";
import { generationRequestIdentity } from "../shared/generation-receipt-target";
import { proLocalExecutionPolicy, webCompatibilitySession, type WebCompatibilitySession } from "../shared/web-compatibility-session";
import { OfficialHistoryBindings } from "./official-history-bindings";
import { GenerationBatchRequests, requireGenerationRequestId } from "./generation-batch-requests";
import { directorBatchApprovalSchema, directorBatchConflict, directorManifestDigest, type DirectorBatchApproval } from "./director-batch";
import { generationSnapshotParameters, manualSnapshotDigest } from "./generation-snapshot";
import { ManualGenerationRequests } from "./manual-generation-requests";
import { downloadManagedOriginal, downloadPlatformOriginal, platformOriginalUrl, exportOriginalCopy, validLocalOriginal } from "./result-original";
import { recoverableOfficialAcceptance } from "./official-accepted-recovery";
import { portraitReviewRecovery, portraitReviewRecoveryMessage } from "../shared/portrait-review-recovery";
import { VideoReferenceAuthorizations } from "./video-reference-authorization";
import { allowsPromptlessImageProcessing, imageProcessingPromptIssue } from "../shared/promptless-image-processing";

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

function generationOptionsForWrite(base: Parameters<typeof resolveGenerationOptionsForOutput>[0], explicit: Parameters<typeof resolveGenerationOptionsForOutput>[1] = {}) {
  const resolved = resolveGenerationOptionsForOutput(base, explicit);
  if (!resolved.supported) throw new AppError("IMAGE_VIDEO_OPTION_UNSUPPORTED", resolved.reason, { field: resolved.field });
  return resolved.options;
}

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

function requiresDirectorPortraitAuthorization(material: DirectorFileMaterial, nativeImageAudit = false, directVideoReferences = false): boolean {
  if (nativeImageAudit && mimeFromExtension(material.path).startsWith("image/")) return false;
  if (directVideoReferences && mimeFromExtension(material.path).startsWith("video/")) return false;
  return material.containsPerson === true || material.authorizeAsPortrait === true || material.role === "character"
    || material.characterType === "real-person";
}

const BATCH_DOWNLOAD_DIRECTORY_KEY = "batch_download_directory";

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

function samePath(left: string, right: string): boolean {
  return path.resolve(left).toLowerCase() === path.resolve(right).toLowerCase();
}

function platformResultExtension(result: Pick<PlatformResult, "mediaKind" | "name" | "outputUrl" | "previewUrl">): string {
  const candidates = [result.outputUrl, result.name, result.previewUrl];
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const pathname = /^https?:\/\//i.test(candidate) ? new URL(candidate).pathname : candidate;
      const extension = path.extname(pathname).toLowerCase();
      if ([".mp4", ".mov", ".webm", ".png", ".jpg", ".jpeg", ".webp", ".gif"].includes(extension)) return extension;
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

type ProjectSettingsValidation = Pick<Project, "modelName" | "mode" | "aspectRatio" | "duration" | "resolution"> & Partial<Pick<Project,
  "videoFormat" | "imageBackground" | "imageOutputFormat" | "platformUrl" | "audioEnabled" | "networkEnabled" | "draftMode" | "smartBalance" | "promptOptimizer" | "autoPortraitAudit" | "inspiration">>;
function validateProjectSettings(input: ProjectSettingsValidation, hasFirstFrame?: boolean, boundary: "execution" | "draft-write" = "execution", previous?: ProjectSettingsValidation): void {
  if (input.imageBackground !== undefined && !validImageBackground(input.imageBackground)) throw new AppError("INVALID_IMAGE_BACKGROUND", "图片背景设置无效，请重新选择；未改为模型默认");
  if (input.imageOutputFormat !== undefined && !validImageOutputFormat(input.imageOutputFormat)) throw new AppError("INVALID_IMAGE_OUTPUT_FORMAT", "图片输出格式无效，请重新选择；未改为模型默认");
  if (!PROJECT_MODES.has(input.mode)) throw new AppError("INVALID_MODE", `不支持的生成模式：${input.mode}`);
  if (typeof input.modelName !== "string" || !input.modelName.trim() || input.modelName.length > 256 || /[\u0000-\u001f\u007f]/.test(input.modelName)) throw new AppError("INVALID_MODEL", "模型名称为空、过长或含有无效字符；原模型保留");
  const profile = modelProfile(input.modelName);
  const matchesTarget = dynamicModelTargetMatches(input.modelName, input.platformUrl);
  const unavailableImageDraft = boundary === "draft-write" && !profile && input.mode === "image-generation";
  // An already stored draft can outlive its dynamic directory. Retaining its
  // exact controls during a rename/prompt/binding save is not a new unknown
  // model selection. A create or any control edit still uses legacy fallback
  // validation; no historical origin is guessed or persisted here.
  const retainedUnknownDraft = boundary === "draft-write" && !profile && previous !== undefined
    && (["modelName", "mode", "aspectRatio", "duration", "resolution", "videoFormat", "imageBackground", "imageOutputFormat",
      "audioEnabled", "networkEnabled", "draftMode", "smartBalance", "promptOptimizer", "autoPortraitAudit"] as const).every(key => input[key] === previous[key])
    && JSON.stringify(input.inspiration) === JSON.stringify(previous.inspiration);
  const deferUnknownFallback = unavailableImageDraft || retainedUnknownDraft;
  if (typeof input.aspectRatio !== "string" || !input.aspectRatio.trim() || input.aspectRatio.length > 64 || /[\u0000-\u001f\u007f]/.test(input.aspectRatio)
    || !profile && !deferUnknownFallback && !ASPECT_RATIOS.has(input.aspectRatio)) throw new AppError("INVALID_ASPECT_RATIO", `不支持的画面比例：${input.aspectRatio}`);
  if (boundary === "execution" && !matchesTarget) throw new AppError("MODEL_CATALOG_TARGET", "此动态模型尚未在当前项目与对话核对；原草稿保留，请同步目标模型目录");
  const adaptiveDuration = input.duration === 0 && profile?.adaptiveDuration === true;
  const specialDuration = profile?.specialDurations?.includes(input.duration) === true;
  if (!Number.isSafeInteger(input.duration) || input.duration < -1 || input.duration > 86_400
    || !profile && !deferUnknownFallback && !adaptiveDuration && (input.duration < 4 || input.duration > 30)) throw new AppError("INVALID_DURATION", "视频时长必须是模型明确支持的整数或自适应选项");
  if (typeof input.resolution !== "string" || !input.resolution.trim() || input.resolution.length > 64 || /[\u0000-\u001f\u007f]/.test(input.resolution)
    || !profile && !deferUnknownFallback && !RESOLUTIONS.has(input.resolution)) throw new AppError("INVALID_RESOLUTION", `不支持的分辨率：${input.resolution}`);
  if (input.videoFormat && !VIDEO_FORMATS.has(input.videoFormat)) throw new AppError("INVALID_VIDEO_FORMAT", `不支持的视频格式：${input.videoFormat}`);
  // A local save/binding is not an execution decision. In particular an active
  // directory may shadow a built-in model with the SAME name but belong to a
  // different project/session. Keep the draft verbatim; do not validate it with
  // that foreign profile or silently fall back to the built-in declaration.
  // Execution callers keep the default boundary and all strict checks below.
  if (boundary === "draft-write" && (!matchesTarget || deferUnknownFallback)) return;
  if (input.mode === "image-generation" && profile?.outputKind !== "image") throw new AppError("MODEL_MODE_MISMATCH", "图片生成必须选择已适配的图片模型，不能使用视频模型或未知模型提交");
  if (!profile) return;
  if (input.mode === "image-generation" && input.imageBackground !== undefined && input.imageBackground !== "default" && !profile.imageBackgrounds?.includes(input.imageBackground)) throw new AppError("MODEL_IMAGE_BACKGROUND_MISMATCH", "所选图片模型不支持此背景模式，请明确选择；未关闭透明背景或改用默认值");
  if (input.mode === "image-generation" && input.imageOutputFormat !== undefined && input.imageOutputFormat !== "default" && !profile.imageOutputFormats?.includes(input.imageOutputFormat)) throw new AppError("MODEL_IMAGE_OUTPUT_FORMAT_MISMATCH", "所选图片模型不支持此输出格式，请明确选择；未改为模型默认");
  if (input.mode === "image-generation" && input.imageBackground === "transparent" && input.imageOutputFormat === "gif") throw new AppError("IMAGE_BACKGROUND_FORMAT_MISMATCH", "透明背景仅支持 PNG，不能使用 GIF；请明确修改背景或图片格式");
  if (!profile.modes.includes(input.mode)) {
    throw new AppError("MODEL_MODE_MISMATCH", `${profile.shortName} 当前不支持该生成模式`);
  }
  // A draft can be staged before its first frame arrives. The exact contextual
  // list is rechecked during preview/director/reuse, without rewriting values.
  const aspectRatios = profile.imageAspectRatios && hasFirstFrame !== false
    ? hasFirstFrame === true ? profile.imageAspectRatios : [...profile.aspectRatios, ...profile.imageAspectRatios] : profile.aspectRatios;
  const normalizedAspect = input.aspectRatio === "自适应" ? "adaptive" : input.aspectRatio;
  if (profile.parameterSupport?.aspect !== false && !aspectRatios.some(value => value === input.aspectRatio || value === normalizedAspect)) {
    throw new AppError("MODEL_ASPECT_RATIO_MISMATCH", `${profile.shortName} 不支持画面比例：${input.aspectRatio}`);
  }
  if (profile.parameterSupport?.resolution !== false && input.resolution !== "auto" && !profile.resolutions.some(value => value.toLowerCase() === input.resolution.toLowerCase())) {
    throw new AppError("MODEL_RESOLUTION_MISMATCH", `${profile.shortName} 不支持分辨率：${input.resolution}`);
  }
  if (input.mode !== "image-generation" && profile.parameterSupport?.duration !== false && !adaptiveDuration && !specialDuration && (input.duration < profile.minDuration || input.duration > profile.maxDuration)) {
    throw new AppError("MODEL_DURATION_MISMATCH", `${profile.shortName} 当前时长范围为 ${profile.minDuration} 到 ${profile.maxDuration} 秒`);
  }
  if (input.mode !== "image-generation" && profile.parameterSupport?.duration !== false && !adaptiveDuration && !specialDuration && profile.durations && !profile.durations.includes(input.duration)) throw new AppError("MODEL_DURATION_MISMATCH", "所选时长不在官方模型明确支持的选项中");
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
  readonly videoAuthorizations = new VideoReferenceAuthorizations(this);
  /** Prepare bytes off the event loop; keep all existing commits synchronous. */
  prepareMedia<T>(files: string[], copies: number, commit: () => T, check?: () => void): Promise<T> {
    return withPreparedMedia(this.paths.dataDir, [...new Set(files)].map(path => ({ path, copies })), commit, check, digest => {
      const shared = this.database.rows.sharedMediaByHash(digest); return shared ? [shared.file_path] : [];
    });
  }
  private resultEditsClosing = false;
  private readonly resultEditDownloads = new Set<AbortController>();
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
    for (const controller of this.resultEditDownloads) controller.abort();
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

  rememberDirectorMediaAnalyses(manifest: DirectorManifest): void {
    const nativeImageAudit = this.directorUsesDirectImageReferences(manifest);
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

  /** Commit proven same-remote catalog aliases with the complete directory.
   * Only mutable draft metadata changes; receipts, jobs and plans are frozen. */
  reconcileOfficialCatalog(catalog: PlatformCatalogSnapshot): PlatformCatalogSnapshot {
    return this.database.transaction(() => {
      for (const project of this.listProjects()) {
        const remoteId = remoteProjectIdFromUrl(project.platformUrl);
        const matches = catalog.projects.filter(entry => entry.available && entry.remoteId === remoteId);
        if (matches.length !== 1) continue;
        const canonical = matches[0];
        if (canonical.workspaceId === project.platformWorkspaceId && canonical.id !== project.platformProjectId) {
          if (catalog.projects.some(entry => entry.id === project.platformProjectId)) throw new AppError("INVALID_PLATFORM_CATALOG", "项目别名已被其他目录占用，未修改绑定");
          this.database.db.prepare("UPDATE projects SET platform_project_id = ? WHERE id = ?").run(canonical.id, project.id);
          // Library grouping is a mutable index, not the immutable request
          // snapshot. Keep old cached team/personal results visible after repair.
          this.database.db.prepare("UPDATE platform_results SET platform_project_id = ? WHERE project_id = ? AND platform_project_id = ?")
            .run(canonical.id, project.id, project.platformProjectId);
        }
      }
      return this.syncPlatformCatalog(catalog);
    });
  }

  currentGenerationProject(): Project | null {
    const row = this.database.db.prepare("SELECT value_json FROM settings WHERE key = 'current_generation_project'").get() as { value_json: string } | undefined;
    if (!row) {
      // Upgrade the former catalog selection without guessing by name or
      // making a network/context change. The first explicit click persists it.
      const catalog = this.getPlatformCatalog(), selected = catalog.projects.find(item => item.id === catalog.currentProjectId);
      if (!selected) return null;
      return this.listProjects().find(item => item.platformProjectId === selected.id
        || Boolean(selected.remoteId && remoteProjectIdFromUrl(item.platformUrl) === selected.remoteId)) ?? null;
    }
    try { const id: unknown = JSON.parse(row.value_json); return typeof id === "string" ? this.getProject(id) : null; } catch { return null; }
  }

  /** Human selection, shared by workbench and Director. Never creates a session. */
  selectGenerationProject(id: string): Project {
    const project = this.getProject(id);
    this.database.db.prepare("INSERT INTO settings (key, value_json, updated_at) VALUES ('current_generation_project', ?, ?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at")
      .run(JSON.stringify(project.id), now());
    return project;
  }

  /** Last folder explicitly selected for a multi-file result export. */
  batchDownloadDirectory(): string | null {
    const row = this.database.db.prepare("SELECT value_json FROM settings WHERE key = ?").get(BATCH_DOWNLOAD_DIRECTORY_KEY) as { value_json: string } | undefined;
    if (!row) return null;
    try {
      const value: unknown = JSON.parse(row.value_json);
      return typeof value === "string" && value.trim() ? path.resolve(value) : null;
    } catch {
      return null;
    }
  }

  rememberBatchDownloadDirectory(directory: string): void {
    const normalized = path.resolve(directory);
    this.database.db.prepare("INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at")
      .run(BATCH_DOWNLOAD_DIRECTORY_KEY, JSON.stringify(normalized), now());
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
      ...generationOptionsForWrite({}, { ...input, modelName: input.modelName ?? DEFAULT_XINYING_MODEL }),
      portraitIds: normalizePortraitIds(input.portraitIds),
      materialOrder: [],
      status: "draft",
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    project.materialOrder = reconcileMaterialOrder(input.materialOrder, project.portraitIds, []);
    if (project.draftMode) { project.resolution = "480p"; project.videoFormat = "mp4"; }
    validateProjectSettings(project, undefined, "draft-write");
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
      ...generationOptionsForWrite(current, input),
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
    const stagedHistory = next.historySource?.needsTargetSelection === true && Boolean(next.historySource.bindingId)
      && remoteProjectIdFromUrl(next.platformUrl) === next.historySource.remoteProjectId;
    if (next.historySource && !stagedHistory && !historySourceMatches(next.historySource, next.platformUrl)) {
      // Switching conversations exits the old history draft; never carry it to another session.
      if (input.historySource === undefined && input.platformUrl !== undefined) next.historySource = null;
      else throw new AppError("HISTORY_SCOPE_MISMATCH", "历史记录不属于当前项目对话，请重新选择后编辑");
    }
    if (next.historySource?.bindingId) new OfficialHistoryBindings(this.database).assert(id, next.historySource);
    if (next.draftMode) { next.resolution = "480p"; next.videoFormat = "mp4"; }
    // Execution ownership belongs to the explicitly applied plan, not any
    // later website/history selection or stale renderer draft.
    if (next.platformUrl !== current.platformUrl || next.platformWorkspaceId !== current.platformWorkspaceId
      || next.platformProjectId !== current.platformProjectId || next.historySource) delete next.generationExecution;
    validateProjectSettings(next, undefined, "draft-write", current);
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
    this.videoAuthorizations.selectionChanged(current, next);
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

  directorUsesDirectImageReferences(manifest: DirectorManifest): boolean {
    return usesDirectImageReferences({ ...this.getProject(manifest.projectId), ...manifest.settings });
  }

  /** Routing hint only; the exact live model contract is checked before upload. */
  directorUsesDirectVideoReferences(manifest: DirectorManifest): boolean {
    return modelUsesNativeReferenceModeration(manifest.settings?.modelName ?? this.getProject(manifest.projectId).modelName);
  }

  validateDirectorRun(manifest: DirectorManifest): DirectorRunValidation {
    const project = this.getProject(manifest.projectId);
    if (manifest.version !== 1) throw new AppError("DIRECTOR_MANIFEST_VERSION_UNSUPPORTED", `不支持的导演任务清单版本：${manifest.version}`);
    if (!Number.isInteger(manifest.count) || manifest.count < 1 || manifest.count > 20) {
      throw new AppError("INVALID_GENERATION_COUNT", "单次导演任务生成数量必须是 1 到 20 的整数");
    }
    const settings = manifest.settings ?? {};
    const targetModelName = settings.modelName ?? project.modelName;
    const processingIssue = imageProcessingPromptIssue({ modelName: targetModelName, mode: settings.mode ?? project.mode }, manifest.prompt);
    if (processingIssue) throw new AppError("IMAGE_PROCESSING_PROMPT_UNSUPPORTED", processingIssue);
    if (typeof manifest.prompt !== "string" || modelProfile(targetModelName)?.promptRequired !== false && !manifest.prompt.trim()) throw new AppError("DIRECTOR_PROMPT_EMPTY", "导演任务提示词不能为空");
    const nativeImageAudit = this.directorUsesDirectImageReferences(manifest);

    const directVideoReferences = this.directorUsesDirectVideoReferences(manifest);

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
      if (material.characterType && mediaKind === "audio") {
        throw new AppError("AUDIO_CHARACTER_TYPE_UNSUPPORTED", "音频不填写人物类型");
      }
      if (material.characterType === "real-person" && material.containsPerson === false) {
        throw new AppError("DIRECTOR_CHARACTER_TYPE_CONFLICT", "真人素材不能标记为画面无人");
      }
      if ((mediaKind === "video" && !directVideoReferences || mediaKind === "image" && !nativeImageAudit) && material.containsPerson === undefined
        && !(mediaKind === "video" && material.authorizeAsPortrait === true)) {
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
      if (requiresDirectorPortraitAuthorization(material, nativeImageAudit, directVideoReferences) && mediaKind === "audio") {
        throw new AppError("AUDIO_PORTRAIT_UNSUPPORTED", `音频不能授权为虚拟人像：${material.path}`);
      }
    }

    const limitWarnings = materialLimitWarnings(targetModelName, materialKinds);
    if (limitWarnings.length) throw new AppError("DIRECTOR_MATERIAL_LIMIT", limitWarnings.join("；"));

    const targetMode = settings.mode ?? project.mode;
    const outputOptions = generationOptionsForWrite(project, settings);
    const localReferenceIssue = modelProfile(targetModelName)?.localReferenceIssue;
    if (localReferenceIssue && manifest.materials.some(material => material.kind === "file")) throw new AppError("MODEL_LOCAL_REFERENCE_UNCONFIRMED", localReferenceIssue);
    validateProjectSettings({
      modelName: targetModelName,
      platformUrl: project.platformUrl,
      mode: targetMode,
      aspectRatio: settings.aspectRatio ?? project.aspectRatio,
      duration: settings.duration ?? project.duration,
      resolution: outputOptions.draftMode ? "480p" : settings.resolution ?? project.resolution,
      videoFormat: outputOptions.draftMode ? "mp4" : settings.videoFormat ?? project.videoFormat,
      imageBackground: settings.imageBackground ?? project.imageBackground,
      imageOutputFormat: settings.imageOutputFormat ?? project.imageOutputFormat,
    }, ["image-to-video", "first-last-frame"].includes(targetMode) && materialKinds[0] === "image");
    return {
      manifest,
      project,
      materialCount: manifest.materials.length,
      authorizationCount: manifest.materials.filter((item): item is DirectorFileMaterial => item.kind === "file")
        .filter((material) => requiresDirectorPortraitAuthorization(material, nativeImageAudit, directVideoReferences)).length,
      estimatedGenerationTasks: manifest.count,
    };
  }

  private portraitApprovalHash(portrait: PortraitAsset): string | null {
    const row = this.database.db.prepare("SELECT value_json FROM settings WHERE key=?").get(`portrait_approved_content_v1:${portrait.id}`) as { value_json: string } | undefined;
    try {
      const proof = JSON.parse(row?.value_json ?? "null");
      return proof && /^[a-f0-9]{64}$/.test(proof.sha256) && proof.assetId === portrait.platformAssetId ? proof.sha256 : null;
    } catch { return null; }
  }

  private portraitApprovalScope(portrait: PortraitAsset, platform: PlatformPortrait, sha256: string): "seedance" | "seedance_overseas" | undefined {
    const metadata = portrait.applicationScope === "domestic" ? "seedance" : portrait.applicationScope === "overseas" ? "seedance_overseas" : undefined;
    const jobs = this.database.rows.jobsByPortrait(portrait.id).map(row => this.database.mapJob(row)).filter(job => job.references[0]?.sha256 === sha256);
    const receipts = jobs.filter(job => job.parameters.officialPortraitReceipt !== undefined);
    if (!receipts.length) {
      // A later metadata edit cannot promote an old domestic approval into an
      // overseas authorization. Prefer the frozen registration proposal when
      // a legacy job exists; a both-library proposal alone identifies no asset.
      if (jobs.length) {
        const frozen = jobs.map(job => (job.parameters.portraitReviewSnapshot as Record<string, unknown> | undefined)?.applicationScope);
        if (!metadata || frozen.some(scope => scope !== (metadata === "seedance" ? "domestic" : "overseas"))) return;
      }
      return metadata;
    }
    const scopes = new Set<"seedance" | "seedance_overseas">();
    for (const job of receipts) {
      const receipt = job.parameters.officialPortraitReceipt as Record<string, any> | null;
      if (!receipt || typeof receipt !== "object" || Array.isArray(receipt) || receipt.sha256 !== sha256 || !Array.isArray(receipt.items)
        || !platform.officialPortraitId) return;
      const matches = receipt.items.filter((item: Record<string, unknown>) => item && typeof item === "object" && item.portraitId === platform.officialPortraitId);
      if (matches.length === 0) continue;
      if (matches.length !== 1 || !["seedance", "seedance_overseas"].includes(matches[0].scope)) return;
      scopes.add(matches[0].scope);
    }
    if (scopes.size !== 1) return;
    const scope = [...scopes][0];
    return metadata && metadata !== scope ? undefined : scope;
  }

  approvedPortraitForFile(filePath: string, workspaceId: string, requiredScope?: "seedance" | "seedance_overseas"): PlatformPortrait | null {
    const sourceHash = hashFile(filePath);
    const localPortraits = this.listPortraits().filter((portrait) =>
      portrait.platformStatus === "approved" && this.portraitApprovalHash(portrait) === sourceHash
      && fs.existsSync(portrait.filePath) && hashFile(portrait.filePath) === sourceHash);
    const available = this.listPlatformPortraits(workspaceId).filter((portrait) => portrait.available);
    for (const local of localPortraits) {
      const match = local.platformAssetId
        ? available.find((portrait) => portrait.platformAssetId === local.platformAssetId)
        : undefined;
      if (match) {
        if (requiredScope && this.portraitApprovalScope(local, match, sourceHash) !== requiredScope) continue;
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
    const video = this.database.rows.reference(referenceId);
    if (video && video.mime_type.startsWith("video/")) {
      const state = this.videoAuthorizations.referenceState(this.database.mapReference(video));
      if (state.status !== "idle" && state.status !== "not-required") return {
        state: state.status === "authorized" ? "approved" : state.status === "authorizing" ? "reviewing"
          : state.status === "needs-human" ? "needs-human" : "rejected", jobId: state.jobId,
      };
    }
    const portraits = this.listPortraits().filter((portrait) => portrait.sourceReferenceId === referenceId);
    const portraitIds = new Set(portraits.map((portrait) => portrait.id));
    const jobs = this.listJobsByKind("portrait-review").filter((job) => Boolean(job.portraitId && portraitIds.has(job.portraitId)));
    const latestJob = [...jobs].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0];
    const portrait = latestJob?.portraitId
      ? portraits.find((item) => item.id === latestJob.portraitId)
      : portraits[0];
    if (!portrait) return { state: "required", jobId: null };
    const referenceRow = this.database.rows.reference(referenceId);
    if (portrait.platformStatus === "approved" && (!referenceRow || this.portraitApprovalHash(portrait) !== this.database.mapReference(referenceRow).sha256)) return { state: "required", jobId: latestJob?.id ?? null };
    const state: DirectorAuthorizationState = portrait.platformStatus === "local" ? "required"
      : portrait.platformStatus === "queued" ? "queued"
        : portrait.platformStatus === "reviewing" ? "reviewing"
          : portrait.platformStatus === "approved" ? "approved"
            : portrait.platformStatus === "needs-human" ? "needs-human"
              : "rejected";
    return { state, jobId: latestJob?.id ?? null };
  }

  /** Reserve the local SQLite writer BEFORE reading preparation/queue state.
   * Nested AI savepoints need this too: a deferred BEGIN alone does not stop a
   * second process from importing the same asset or queuing the same review.
   * No remote work or asynchronous wait runs while this transaction is held. */
  private localPreparationTransaction<T>(operation: () => T): T {
    try {
      return this.database.transaction(() => {
        // A zero-row write obtains SQLite's writer reservation without adding
        // lock rows, timestamps or changing any user's settings.
        this.database.db.prepare("UPDATE settings SET updated_at = updated_at WHERE 0").run();
        return operation();
      });
    } catch (error) {
      if (["SQLITE_BUSY", "SQLITE_BUSY_SNAPSHOT", "SQLITE_LOCKED"].includes(String((error as { code?: unknown } | null)?.code ?? ""))) {
        throw new AppError("LOCAL_PREPARATION_BUSY", "另一个本地操作正在准备素材或创建审核任务，本次准备未继续；请沿用原请求编号核对，不要另建生成批次");
      }
      throw error;
    }
  }

  prepareDirectorRun(manifest: DirectorManifest, options?: { preserveRemovedFiles?: boolean; beforePreparation?: () => void }): DirectorRunPreparation {
    return this.localPreparationTransaction(() => {
      options?.beforePreparation?.();
      return this.prepareDirectorRunLocked(manifest, options);
    });
  }

  private prepareDirectorRunLocked(manifest: DirectorManifest, options?: { preserveRemovedFiles?: boolean }): DirectorRunPreparation {
    if (manifest.execution !== undefined && !proLocalExecutionPolicy(manifest.execution)) throw new AppError("INVALID_EXECUTION_POLICY", "生成执行会话策略无效");
    const validation = this.validateDirectorRun(manifest);
    const nativeImageAudit = this.directorUsesDirectImageReferences(manifest);
    const directVideoReferences = this.directorUsesDirectVideoReferences(manifest);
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
      if (!requiresDirectorPortraitAuthorization(material, nativeImageAudit, directVideoReferences)) continue;
      const reusable = this.approvedPortraitForFile(material.path, project.platformWorkspaceId,
        modelSeedancePortraitScope(manifest.settings?.modelName ?? project.modelName));
      if (reusable) reusableByPath.set(material.path, reusable);
    }
    const missingPaths = selectedFiles
      .filter(({ material, shared }) => !reusableByPath.has(material.path) && !existingBySharedId.has(shared.id))
      .map(({ material }) => material.path);
    if (missingPaths.length) this.addReferences(project.id, missingPaths, { preauthorize: false });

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
      const requiresAuthorization = requiresDirectorPortraitAuthorization(material, nativeImageAudit, directVideoReferences);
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
      if (material.characterType && material.characterType !== reference.characterType) this.updateReferenceCharacterType(reference.id, material.characterType);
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
    return this.database.rows.references(projectId).map((row) => {
      const ref = this.database.mapReference(row);
      return this.videoAuthorizations.isEnabled && ref.mimeType.startsWith("video/") ? { ...ref, videoAuthorization: this.videoAuthorizations.referenceState(ref) } : ref;
    });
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
        copyMediaFile(sourcePath, existing.file_path);
      }
      return this.database.mapSharedMedia(existing);
    }

    const id = crypto.randomUUID();
    const extension = path.extname(sourcePath).toLowerCase();
    const targetPath = path.join(this.paths.sharedMediaDir, `${id}${extension}`);
    fs.mkdirSync(this.paths.sharedMediaDir, { recursive: true });
    copyMediaFile(sourcePath, targetPath);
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

  addReferences(projectId: string, filePaths: string[], options?: { preauthorize?: boolean }): ReferenceAsset[] {
    const project = this.getProject(projectId);
    if (!filePaths.length) return this.listReferences(projectId);
    filePaths.forEach((sourcePath) => ensureFile(sourcePath, REFERENCE_EXTENSIONS));
    const existing = this.listReferences(projectId);
    const selectedSharedMedia = filePaths.map((sourcePath) => this.ensureSharedMediaAsset(sourcePath));
    const existingSharedIds = new Set(existing.map((reference) => reference.sourceSharedMediaId).filter(Boolean));
    const uniqueSelections = selectedSharedMedia.filter((asset, index) =>
      !existingSharedIds.has(asset.id) && selectedSharedMedia.findIndex((candidate) => candidate.id === asset.id) === index);
    if (!uniqueSelections.length) {
      if (options?.preauthorize !== false) this.videoAuthorizations.added(projectId, existing.filter(ref => selectedSharedMedia.some(s => s.id === ref.sourceSharedMediaId)));
      return this.listReferences(projectId);
    }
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
        copyMediaFile(sourcePath, targetPath);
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
    if (options?.preauthorize !== false) this.videoAuthorizations.added(projectId,
      this.database.rows.references(projectId).filter(row => addedIds.includes(row.id)).map(row => this.database.mapReference(row)));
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

  updateReferenceCharacterType(id: string, value: NonNullable<ReferenceAsset["characterType"]>): void {
    this.database.db.prepare("UPDATE reference_assets SET character_type = ? WHERE id = ?").run(value, id);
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
        copyMediaFile(sourcePath, stagingPath);
        const stats = fs.statSync(stagingPath);
        const hadOriginal = fs.existsSync(asset.filePath);
        let backupPath: string | null = null;
        if (hadOriginal) {
          backupPath = path.join(path.dirname(asset.filePath), `.backup-${asset.id}-${crypto.randomUUID()}${path.extname(asset.filePath)}`);
          temporaryFiles.push(backupPath);
          copyMediaFile(asset.filePath, backupPath);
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

      for (const item of prepared) copyMediaFile(item.stagingPath, item.targetPath);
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
            copyMediaFile(item.backupPath, item.asset.filePath);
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
    this.videoAuthorizations.added(old.projectId, [this.database.mapReference(this.database.rows.reference(id)!)]);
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
    this.videoAuthorizations.added(projectId, this.database.rows.references(projectId).map(row => this.database.mapReference(row)));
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
      // A director/AI preparation may still roll back the outer transaction.
      // Keep the original managed copy until that commit, and do not unlink
      // it if a later operation in the same transaction restores this row.
      if (!preserveFile) this.database.afterCommit(() => {
        if (!this.database.rows.reference(id)) fs.rmSync(asset.filePath, { force: true });
      });
    });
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
    options: { linkLocalByName?: boolean } = {},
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
      for (const local of options.linkLocalByName === false ? [] : this.listPortraits().filter((portrait) => portrait.platformStatus === "approved")) {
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
    const completed = this.listJobsByKind("generation").filter((item) => item.status === "completed" && item.projectId);
    if (!completed.length) return;
    const projectsById = new Map<string, Project>();
    const upsert = this.database.db.prepare(`INSERT INTO platform_results
      (id, project_id, platform_project_id, platform_task_id, job_id, source, media_kind, name, prompt, output_url, preview_url, output_path, marked, available, created_at, last_seen_at)
      VALUES (@id, @projectId, @platformProjectId, @platformTaskId, @jobId, 'personal', @mediaKind, @name, @prompt, @outputUrl, @previewUrl, @outputPath, 0, 1, @createdAt, @lastSeenAt)
      ON CONFLICT(id) DO UPDATE SET project_id = excluded.project_id, platform_project_id = excluded.platform_project_id,
        platform_task_id = excluded.platform_task_id, job_id = excluded.job_id,
        output_url = COALESCE(excluded.output_url, platform_results.output_url),
        output_path = COALESCE(excluded.output_path, platform_results.output_path), source = 'personal', media_kind = excluded.media_kind,
        name = excluded.name, available = 1, last_seen_at = excluded.last_seen_at`);
    const seenAt = now();
    this.database.transaction(() => {
      for (const job of completed) {
        let project = projectsById.get(job.projectId!);
        if (!project) {
          project = this.getProject(job.projectId!);
          projectsById.set(job.projectId!, project);
        }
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
            lastSeenAt: seenAt,
          });
        });
      }
    });
  }

  listResults(projectId?: string): PlatformResult[] {
    this.upsertCompletedJobResults();
    const groups = this.annotationGroups();
    return sortResultsNewestFirst(enrichOfficialResultGenerationMetadata(this.database.rows.platformResults(projectId)
      .map((row) => this.database.mapPlatformResult(row))
      .filter((result) => result.available)
      .map((result) => this.enrichResultSnapshot({ ...result, ...mergedResultAnnotations(groups.get(result.id) ?? [result]) })),
    this.listProjects(), this.listJobsByKind("generation", true)));
  }

  listResultLibrary(projectId: string): PlatformResult[] {
    if (typeof projectId !== "string" || !projectId) throw new AppError("INVALID_PROJECT", "请选择结果库项目");
    return resultLibraryRows(this.listResults(), this.listProjects(), this.getProject(projectId));
  }

  listOfficialProjectResults(catalogProjectId: string): PlatformResult[] {
    if (typeof catalogProjectId !== "string" || !catalogProjectId) throw new AppError("INVALID_PROJECT", "请选择要查看的官网项目");
    const scope = resultLibraryProjects(this.listProjects(), this.getPlatformCatalog()).find(project => project.id === catalogProjectId);
    if (!scope) throw new AppError("INVALID_PROJECT", "此官网项目暂无可读取的本地记录，请先从右上角选择项目");
    return officialProjectResultRows(this.listResults(), scope);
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

  /** Lightweight primary-key read used by hot download-stream identity checks.
   * Avoids full-table job upserts and annotation/metadata scans on every chunk. */
  private getStoredResult(id: string): PlatformResult {
    const row = this.database.rows.platformResult(id);
    if (!row) throw new AppError("RESULT_NOT_FOUND", `结果不存在：${id}`);
    return this.database.mapPlatformResult(row);
  }

  getResult(id: string): PlatformResult {
    this.upsertCompletedJobResults();
    const row = this.database.rows.platformResult(id);
    if (!row) throw new AppError("RESULT_NOT_FOUND", `结果不存在：${id}`);
    const result = this.database.mapPlatformResult(row);
    const aliases = resultAnnotationGroups(this.database.rows.platformResultAnnotationScope(row)
      .map(item => this.database.mapPlatformResult(item))).get(id) ?? [result];
    return enrichOfficialResultGenerationMetadata([this.enrichResultSnapshot({ ...result, ...mergedResultAnnotations(aliases) })],
      this.listProjects(), this.listJobsByKind("generation", true))[0];
  }

  private resultEditScope(resultId: string, requestId: string) {
    if (this.resultEditsClosing) throw new AppError("APP_CLOSING", "程序正在退出，未继续图片编辑");
    if (typeof requestId !== "string" || !RESULT_EDIT_REQUEST.test(requestId)) throw new AppError("RESULT_REUSE_REQUEST_REQUIRED", "图片编辑请求编号无效");
    const result = this.getResult(resultId), issue = resultReuseIssue(result);
    if (issue) throw new AppError("RESULT_NOT_REUSABLE", issue);
    return { resultId, requestId, sourceJobId: result.jobId!, projectId: result.projectId, mixedMedia: result.mediaKind === "video" };
  }

  listResultEditReferences(resultId: string, requestId: string) {
    return new ResultReuseImports(this.database, this.paths.dataDir).list(this.resultEditScope(resultId, requestId));
  }

  resultReuseBatch(resultId: string, requestId: string): GenerationBatch | null {
    if (this.resultEditsClosing || typeof requestId !== "string" || !RESULT_EDIT_REQUEST.test(requestId)) throw new AppError("RESULT_REUSE_REQUEST_REQUIRED", "图片编辑请求不可用");
    const batches = ["image", "video"].map(kind => this.generationBatchForRequest(`${kind}-result-reuse:${requestId}`)).filter((batch): batch is GenerationBatch => batch !== null);
    if (!batches.length) { this.resultEditScope(resultId, requestId); return null; }
    if (batches.length !== 1) throw new AppError("RESULT_REUSE_REQUEST_CONFLICT", "此请求已关联多个生成批次，未重提");
    const { jobs } = batches[0];
    if (jobs.some(job => job.parameters.reuseResultId !== resultId || !job.parameters.batchId || job.parameters.batchId !== jobs[0].parameters.batchId)) {
      throw new AppError("RESULT_REUSE_REQUEST_CONFLICT", "此请求已关联其他生成记录，未重提");
    }
    return batches[0];
  }

  private imageReuseInputFingerprint(input: ResultReuseInput): string {
    const inspiration = input.inspiration && typeof input.inspiration === "object" && !Array.isArray(input.inspiration)
      ? Object.fromEntries(Object.entries(input.inspiration).sort(([left], [right]) => left.localeCompare(right))) : input.inspiration;
    // Fixed field order. Do not fingerprint incidental object property order or paths from the renderer.
    return crypto.createHash("sha256").update(JSON.stringify({ prompt: input.prompt, modelName: input.modelName, mode: input.mode,
      aspectRatio: input.aspectRatio, resolution: input.resolution, count: input.count, referenceIds: input.referenceIds,
      ...(input.targetProjectId !== undefined ? { targetProjectId: input.targetProjectId, targetPlatformUrl: input.targetPlatformUrl } : {}),
      networkEnabled: input.networkEnabled, autoPortraitAudit: input.autoPortraitAudit, promptOptimizer: input.promptOptimizer,
      draftMode: input.draftMode, smartBalance: input.smartBalance, inspiration,
      ...(input.mode !== "image-generation" ? { duration: input.duration, audioEnabled: input.audioEnabled, videoFormat: input.videoFormat } : {}),
      ...(input.imageBackground !== undefined ? { imageBackground: input.imageBackground } : {}),
      ...(input.imageOutputFormat !== undefined ? { imageOutputFormat: input.imageOutputFormat } : {}) })).digest("hex");
  }

  private existingImageResultReuse(resultId: string, input: ResultReuseInput, expectedFingerprint?: string) {
    if (!input.requestId || !RESULT_EDIT_REQUEST.test(input.requestId)) return null;
    const batch = this.resultReuseBatch(resultId, input.requestId);
    if (!batch) return null;
    if (!batch.jobs[0].parameters.resultReuseInputFingerprint) throw new AppError("RESULT_REUSE_REQUEST_CONFLICT", "原复用批次缺少方案凭据，未重复提交");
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

  /** Source is resolved by its local result identity, never by a renderer URL
   * or path. Downloads only an exact original into private staging; no export,
   * workbench/attachment writes, model analysis, upload or generation. */
  async importResultEditImage(resultId: string, requestId: string, sourceId: string, assertAllowed: () => void, onlyOriginal = false) {
    const scope = this.resultEditScope(resultId, requestId), source = this.getResult(sourceId);
    if (!source.available || source.mediaKind !== "image" || !source.outputUrl) throw new AppError("RESULT_EDIT_SOURCE_INVALID", "所选聊天图片原图尚未就绪");
    const referenceIssue = imageResultReferenceIssue(source);
    if (referenceIssue) throw new AppError("RESULT_EDIT_REFERENCE_FORMAT_UNSUPPORTED", referenceIssue);
    platformOriginalUrl(source.outputUrl);
    const original = { resultId: sourceId, identity: crypto.createHash("sha256").update(JSON.stringify([source.jobId, source.platformTaskId, source.outputUrl])).digest("hex") };
    if (onlyOriginal) {
      assertAllowed();
      const existing = this.listResultEditReferences(resultId, requestId);
      if (existing.length) {
        if (existing.length !== 1 || existing[0].resultEditOriginal?.resultId !== original.resultId || existing[0].resultEditOriginal.identity !== original.identity) throw new AppError("RESULT_EDIT_SCOPE_CONFLICT", "此改图请求已有其他参考图，未将它当作当前原图提交");
        return existing;
      }
    }
    const controller = new AbortController();
    const check = () => {
      if (this.resultEditsClosing || controller.signal.aborted) throw new AppError("RESULT_EDIT_CLOSED", "图片编辑已停止，未继续添加参考图");
      assertAllowed();
      const targetRow = this.getStoredResult(resultId);
      if (!targetRow.available || targetRow.projectId !== scope.projectId || targetRow.jobId !== scope.sourceJobId) {
        throw new AppError("RESULT_NOT_REUSABLE", "原素材状态已变化，请重新打开");
      }
      if (["image", "video"].some(kind => this.generationBatchForRequest(`${kind}-result-reuse:${requestId}`) !== null)) {
        throw new AppError("RESULT_EDIT_SUBMITTED", "本次编辑已提交，未再添加素材");
      }
      const current = this.getStoredResult(sourceId);
      if (!current.available || ["projectId", "jobId", "platformTaskId", "mediaKind", "outputUrl", "outputPath"].some(key => current[key as keyof PlatformResult] !== source[key as keyof PlatformResult])) {
        throw new AppError("RESULT_EDIT_SOURCE_CHANGED", "拖入的原图记录已变化，请重新拖入");
      }
    };
    check(); this.resultEditDownloads.add(controller);
    const operation = (async () => {
      let staging: string | undefined;
      try {
        const cached = source.outputPath && !fs.lstatSync(source.outputPath, { throwIfNoEntry: false })?.isSymbolicLink()
          && await validLocalOriginal(source.outputPath, "image") ? source.outputPath : null;
        check(); let file = cached, name = source.name;
        if (!file) {
          staging = fs.mkdtempSync(path.join(this.paths.outputsDir, ".chat-edit-"));
          const part = path.join(staging, "original.part"), handle = await fs.promises.open(part, "wx", 0o600);
          let downloaded: { bytes: number; extension: string };
          try { downloaded = await downloadPlatformOriginal(source.outputUrl!, "image", handle, controller.signal, check, { maxBytes: 500 * 1024 * 1024, timeoutMs: 120_000 }); }
          finally { await handle.close(); }
          check(); file = path.join(staging, `original${downloaded.extension}`); fs.renameSync(part, file);
          name = `${path.parse(source.name).name}${downloaded.extension}`;
        }
        return await new ResultReuseImports(this.database, this.paths.dataDir).add(scope, [file],
          () => !this.resultEditsClosing && !controller.signal.aborted, check, [name], original);
      } finally {
        // Only the exclusively-created staging directory belongs to this action.
        if (staging && path.dirname(staging) === this.paths.outputsDir && path.basename(staging).startsWith(".chat-edit-")) fs.rmSync(staging, { recursive: true, force: true });
        this.resultEditDownloads.delete(controller);
      }
    })();
    this.resultEditOperations.add(operation);
    try { return await operation; } finally { this.resultEditOperations.delete(operation); }
  }

  discardResultEditReferences(resultId: string, requestId: string) {
    new ResultReuseImports(this.database, this.paths.dataDir).discard(this.resultEditScope(resultId, requestId));
  }

  private imageResultReusePlan(resultId: string, input: ResultReuseInput) {
    const result = this.getResult(resultId);
    const issue = resultReuseIssue(result);
    if (issue) throw new AppError("RESULT_NOT_REUSABLE", issue);
    const image = result.mediaKind === "image", title = image ? "图片" : "视频";
    if (!input.requestId || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(input.requestId)) throw new AppError("RESULT_REUSE_REQUEST_REQUIRED", "图片重新编辑需要独立请求编号，未提交");
    const row = this.database.rows.job(result.jobId!);
    const source = row ? this.database.mapJob(row) : null;
    if (!source || source.kind !== "generation" || source.status !== "completed" || source.projectId !== result.projectId
      || source.platformTaskId !== result.platformTaskId) throw new AppError("RESULT_NOT_REUSABLE", `原${title}任务快照已不可用，未采用其他任务替代`);
    const p = source.parameters, sourceProject = this.getProject(result.projectId);
    const project = input.targetProjectId === undefined ? sourceProject : this.getProject(input.targetProjectId);
    const receipt = p.officialReceipt as Record<string, unknown>, attempt = p.officialAttempt as Record<string, unknown>;
    let target: URL;
    try { target = new URL(String(p.platformUrl)); } catch { throw new AppError("RESULT_TARGET_CHANGED", "原图片任务没有有效的心影会话"); }
    if (target.protocol !== "https:" || !["blueaivideo.com", "www.blueaivideo.com"].includes(target.hostname)
      || target.searchParams.get("projectId") !== receipt.projectId || target.searchParams.get("sessionId") !== officialReceiptContextSession(receipt)
      || input.targetProjectId === undefined && (project.platformUrl !== p.platformUrl || project.platformWorkspaceId !== p.platformWorkspaceId || project.platformProjectId !== p.platformProjectId)) {
      throw new AppError("RESULT_TARGET_CHANGED", `请先选回原${title}生成的项目与会话；未改投当前新会话`);
    }
    if (input.targetProjectId !== undefined) {
      let destination: URL;
      try { destination = new URL(project.platformUrl); } catch { throw new AppError("RESULT_TARGET_CHANGED", "所选生成目标尚未绑定 MCP 会话，请先完成绑定"); }
      if (input.targetPlatformUrl !== project.platformUrl || destination.protocol !== "https:"
        || !["blueaivideo.com", "www.blueaivideo.com"].includes(destination.hostname)
        || !destination.searchParams.get("projectId") || !destination.searchParams.get("sessionId")) {
        throw new AppError("RESULT_TARGET_CHANGED", "所选生成目标已变化，请重新选择并核对；未自动改投其他会话");
      }
    }
    if (image ? input.mode !== "image-generation" || modelProfile(input.modelName)?.outputKind !== "image"
      : input.mode === "image-generation" || !modelProfile(input.modelName) || modelProfile(input.modelName)?.outputKind === "image") throw new AppError("MODEL_MODE_MISMATCH", `${title}重新编辑必须使用对应类型的模型与模式`);
    if (typeof input.prompt !== "string" || modelProfile(input.modelName)?.promptRequired !== false && !input.prompt.trim()) throw new AppError("PROMPT_REQUIRED", "重新编辑前请填写提示词");
    if (!Number.isInteger(input.count) || input.count < 1 || input.count > 20) throw new AppError("INVALID_GENERATION_COUNT", "单次批量生成数量必须是 1 到 20 的整数");
    if (typeof input.networkEnabled !== "boolean" || ["autoPortraitAudit", "promptOptimizer", "draftMode", "smartBalance"].some(key => {
      const value = input[key as keyof ResultReuseInput]; return value !== undefined && typeof value !== "boolean";
    })) throw new AppError("INVALID_GENERATION_OPTIONS", "图片审核和高级开关必须明确为开启或关闭");
    if (input.imageBackground !== undefined && !validImageBackground(input.imageBackground)) throw new AppError("INVALID_IMAGE_BACKGROUND", "图片背景设置无效，未采用原值或默认值替代");
    if (input.imageOutputFormat !== undefined && !validImageOutputFormat(input.imageOutputFormat)) throw new AppError("INVALID_IMAGE_OUTPUT_FORMAT", "图片输出格式无效，未采用原值或默认值替代");
    const imports = new ResultReuseImports(this.database, this.paths.dataDir);
    const imported = imports.list(this.resultEditScope(resultId, input.requestId));
    const available = new Map([...source.references, ...imported].map(reference => [reference.id, reference]));
    if (input.referenceIds !== undefined && (!Array.isArray(input.referenceIds) || input.referenceIds.length > 256
      || input.referenceIds.some(id => typeof id !== "string" || !available.has(id)) || new Set(input.referenceIds).size !== input.referenceIds.length)) {
      throw new AppError("RESULT_REFERENCE_SELECTION", "参考图选择含重复、已失效或其他草稿的素材，未提交");
    }
    const references = input.referenceIds === undefined ? source.references : input.referenceIds.map((id, position) => ({ ...available.get(id)!, position }));
    const materialOrder = input.referenceIds === undefined ? p.materialOrder : references.map(reference => `reference:${reference.id}`);
    const kinds = references.map(reference => mediaKindFromMime(reference.mimeType));
    const processingSelection = { modelName: input.modelName, mode: input.mode };
    const processingIssue = imageProcessingPromptIssue(processingSelection, input.prompt);
    if (processingIssue) throw new AppError("IMAGE_PROCESSING_PROMPT_UNSUPPORTED", processingIssue);
    if (!input.prompt.trim() && !allowsPromptlessImageProcessing(processingSelection, kinds,
      input.targetProjectId === undefined ? p.platformUrl : project.platformUrl)) {
      throw new AppError("PROMPT_REQUIRED", "重新编辑前请填写提示词；空提示词仅适用于当前项目与对话已适配的图片高清和 1–14 张实际图片");
    }
    const materialWarnings = materialLimitWarnings(input.modelName, kinds);
    if (materialWarnings.length) throw new AppError("RESULT_REFERENCE_LIMIT", materialWarnings.join("；"));
    const totals = { image: kinds.filter(kind => kind === "image").length, video: kinds.filter(kind => kind === "video").length, audio: kinds.filter(kind => kind === "audio").length };
    const aliases: Record<string, keyof typeof totals> = { 图: "image", image: "image", 视频: "video", video: "video", 音频: "audio", audio: "audio" };
    const invalidLabels = [...canonicalizePromptMaterialReferences(input.prompt).matchAll(/@(图|视频|音频|Image|Video|Audio)(\d+)/gi)].filter(match => Number(match[2]) < 1 || Number(match[2]) > totals[aliases[match[1].toLowerCase()]]);
    if (invalidLabels.length) throw new AppError("RESULT_REFERENCE_LABEL", "重新编辑的提示词引用了当前选择中不存在的素材编号，请核对 @图N，未提交");
    const reviewKey = resultReferenceReviewKey(result, input);
    if (reviewKey && input.referenceReview !== reviewKey) throw new AppError("RESULT_REFERENCE_REVIEW", "参考素材已改序、替换或移除，请核对提示词编号并确认素材引用后再提交");
    if (!image && (typeof input.audioEnabled !== "boolean" || !Number.isFinite(input.duration))) throw new AppError("INVALID_GENERATION_OPTIONS", "视频声音开关与时长必须明确填写");
    if (!image && (input.mode === "text-to-video" && references.length
      || input.mode === "image-to-video" && (references.length !== 1 || kinds[0] !== "image")
      || input.mode === "first-last-frame" && (references.length !== 2 || kinds.some(kind => kind !== "image")))) throw new AppError("RESULT_REFERENCE_MODE", "当前素材数量或类型不符合所选视频模式，未静默丢弃素材或更换模式");
    const settings = { modelName: input.modelName, mode: input.mode, aspectRatio: input.aspectRatio, resolution: input.resolution,
      imageBackground: input.imageBackground ?? p.imageBackground as Project["imageBackground"],
      imageOutputFormat: input.imageOutputFormat ?? p.imageOutputFormat as Project["imageOutputFormat"],
      duration: image ? Number(p.duration) : input.duration, videoFormat: image ? p.videoFormat as "mp4" | "mov" : input.videoFormat };
    const localReferenceIssue = modelProfile(input.modelName)?.localReferenceIssue;
    if (localReferenceIssue && references.length) throw new AppError("MODEL_LOCAL_REFERENCE_UNCONFIRMED", localReferenceIssue);
    validateProjectSettings({ ...settings, platformUrl: input.targetProjectId === undefined ? String(p.platformUrl ?? "") : project.platformUrl }, ["image-to-video", "first-last-frame"].includes(input.mode) && kinds[0] === "image");
    const options = generationOptionsForWrite({ modelName: input.modelName, mode: input.mode,
      autoPortraitAudit: p.autoPortraitAudit as boolean,
      promptOptimizer: p.promptOptimizer as boolean,
      draftMode: p.draftMode as boolean,
      smartBalance: p.smartBalance as boolean,
      ...(settings.imageBackground !== undefined ? { imageBackground: settings.imageBackground } : {}),
      ...(settings.imageOutputFormat !== undefined ? { imageOutputFormat: settings.imageOutputFormat } : {}),
      inspiration: p.inspiration as Record<string, string>,
    }, input);
    // Allowlist creative settings only: no old receipts, AI approval/run IDs,
    // upload intents, result URLs or other execution state may enter a new job.
    const parameters = { ...settings, ...options, platformUrl: input.targetProjectId === undefined ? p.platformUrl : project.platformUrl,
      platformWorkspaceId: input.targetProjectId === undefined ? p.platformWorkspaceId : project.platformWorkspaceId,
      platformProjectId: input.targetProjectId === undefined ? p.platformProjectId : project.platformProjectId,
      audioEnabled: image ? Boolean(p.audioEnabled) : input.audioEnabled, networkEnabled: input.networkEnabled, portraitIds: [], platformPortraits: [], materialOrder,
      executionEngine: "official-mcp", reuseSourceOfficialActor: attempt.actor, reuseResultId: result.id, reuseSourcePrompt: source.promptSnapshot };
    const fingerprint = crypto.createHash("sha256").update(JSON.stringify({ resultId, sourceJobId: source.id, prompt: input.prompt, count: input.count, parameters,
      references })).digest("hex");
    return { result, source, project, references, image, importedDirectory: imports.directory(input.requestId), importedIds: new Set(imported.map(ref => ref.id)), parameters, fingerprint, runKey: `${image ? "image" : "video"}-result-reuse:${input.requestId}` };
  }

  previewImageResultReuse(resultId: string, input: ResultReuseInput) {
    if (this.getResult(resultId).mediaKind !== "image") throw new AppError("RESULT_NOT_REUSABLE", "此结果不是图片");
    return this.previewResultReuse(resultId, input);
  }

  /** Ephemeral, read-only candidate for the official planner. Never persisted
   * or dispatched; paid submission still revalidates the immutable fingerprint. */
  inspectResultReuseJob(resultId: string, input: ResultReuseInput): Job {
    const plan = this.imageResultReusePlan(resultId, input);
    return { ...plan.source, id: `preview:${input.requestId}`, status: "queued", promptSnapshot: input.prompt,
      parameters: plan.parameters, references: plan.references, platformTaskId: null, outputUrl: null, outputPath: null };
  }

  previewResultReuse(resultId: string, input: ResultReuseInput) {
    const existing = this.existingImageResultReuse(resultId, input);
    if (existing) return { fingerprint: String(existing.jobs[0].parameters.resultReuseFingerprint), detail: `此请求已加入 ${existing.count} 条图片任务；仅返回已有批次，不重新上传或创建生成。` };
    const plan = this.imageResultReusePlan(resultId, input);
    const { parameters: p } = plan;
    const names = new Map(plan.references.map(item => [`reference:${item.id}`, item.name]));
    return { fingerprint: plan.fingerprint, detail: [
      `${plan.image ? "图片" : "视频"}生成 · ${plan.project.name}`, String(p.platformUrl), `${p.modelName} · ${p.aspectRatio} · ${p.resolution}`,
      ...(plan.image ? [] : [`${p.duration === 0 ? "自适应时长" : `${p.duration} 秒`} · ${String(p.videoFormat).toUpperCase()} · ${p.audioEnabled ? "有声" : "无声"}`]),
      `独立任务数：${input.count}；每条出图数量以官方模型契约为准。`,
      ...(plan.image ? [`图片背景：${imageBackgroundLabel(p.imageBackground)}；官方不支持所选模式时停止。`] : []),
      ...(plan.image ? [`图片格式：${imageOutputFormatLabel(p.imageOutputFormat)}；不支持时停止，不自动改用其他格式。`] : []),
      plan.image ? "图片参考按所选图片模型的官方规则处理；Seedance 视频人像审核／角色库注册不适用。"
        : `自动图片人像审核：${p.autoPortraitAudit ? "开启（接口不支持则停止）" : "关闭（参考图仍须有无人校验证据）"}`,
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
    const batchId = crypto.randomUUID(), timestamp = now();
    const prepared: Array<{ id: string; directory: string; references: ReferenceAsset[] }> = [];
    let recovered: GenerationBatch | null = null;
    const cleanup = () => { for (const item of prepared) if (path.dirname(item.directory) === this.paths.jobSnapshotsDir) fs.rmSync(item.directory, { recursive: true, force: true }); };
    try {
      const originalDirectory = path.join(this.paths.jobSnapshotsDir, plan.source.id);
      for (let take = 0; take < input.count; take++) {
        const id = crypto.randomUUID(), directory = path.join(this.paths.jobSnapshotsDir, id);
        const item = { id, directory, references: [] as ReferenceAsset[] }; prepared.push(item);
        if (plan.references.length) fs.mkdirSync(directory);
        item.references = plan.references.map((reference, index) => {
          const resolved = path.resolve(reference.filePath);
          const expectedDirectory = plan.importedIds.has(reference.id) ? plan.importedDirectory : originalDirectory;
          if (reference.projectId !== plan.source.projectId || path.dirname(resolved) !== expectedDirectory
            || fs.lstatSync(expectedDirectory).isSymbolicLink() || fs.lstatSync(resolved).isSymbolicLink()
            || !fs.statSync(resolved).isFile() || fs.statSync(resolved).size !== reference.fileSize || hashFile(resolved) !== reference.sha256) {
            throw new AppError("RESULT_REFERENCE_UNAVAILABLE", `原参考图快照已变化或不完整：${reference.name}；未提交`);
          }
          const destination = path.join(directory, `${index + 1}${path.extname(resolved).toLowerCase()}`);
          copyMediaFile(resolved, destination, fs.constants.COPYFILE_EXCL);
          if (hashFile(destination) !== reference.sha256) throw new AppError("REFERENCE_CHANGED", `复制期间原参考图发生变化：${reference.name}`);
          return { ...reference, projectId: plan.project.id, filePath: destination };
        });
      }
      this.database.transaction(() => {
        recovered = this.existingImageResultReuse(resultId, input, expectedFingerprint);
        if (recovered) return;
        if (this.imageResultReusePlan(resultId, input).fingerprint !== plan.fingerprint) throw new AppError("RESULT_REUSE_CHANGED", "复制期间方案或原快照已变化，未创建任务");
        const insert = this.database.db.prepare(`INSERT INTO jobs
          (id, kind, project_id, portrait_id, status, prompt_snapshot, parameters_json, references_json, created_at, updated_at)
          VALUES (?, 'generation', ?, NULL, 'queued', ?, ?, ?, ?, ?)`);
        prepared.forEach((item, index) => insert.run(item.id, plan.project.id, input.prompt,
          JSON.stringify({ ...plan.parameters, taskOrigin: "reuse-edit", batchId, directorRunKey: plan.runKey, resultReuseFingerprint: plan.fingerprint, resultReuseInputFingerprint: this.imageReuseInputFingerprint(input), takeNumber: index + 1, takeCount: input.count }),
          JSON.stringify(item.references), timestamp, timestamp));
        new GenerationBatchRequests(this.database).commit(plan.runKey,
          { batchId, count: input.count, jobs: prepared.map(item => this.getJob(item.id)), deduplicated: false });
      });
    } catch (error) {
      cleanup();
      throw error;
    }
    if (recovered) { cleanup(); return recovered; }
    prepared.forEach(item => this.addJobEvent(item.id, "info", "RESULT_REUSE_QUEUED", `${plan.image ? "图片" : "视频"}重新编辑已加入队列；新任务不复用旧回执，也不修改工作台`, { resultId, batchId }));
    this.notifyJobsChanged(prepared.map(item => item.id));
    return { batchId, count: input.count, jobs: prepared.map(item => this.getJob(item.id)), deduplicated: false };
  }

  submitResultReuse(resultId: string, input: ResultReuseInput, expectedFingerprint?: string): GenerationBatch {
    return this.submitImageResultReuse(resultId, input, expectedFingerprint);
  }

  /** Production entry: expensive media work is completed off the main loop.
   * The synchronous transaction revalidates the exact approved plan. */
  async submitResultReuseAsync(resultId: string, input: ResultReuseInput, expectedFingerprint?: string, stillAllowed: () => boolean = () => true): Promise<GenerationBatch> {
    const approved = structuredClone(input);
    const previous = this.existingImageResultReuse(resultId, approved, expectedFingerprint);
    if (previous) return previous;
    const plan = this.imageResultReusePlan(resultId, approved);
    const check = () => {
      if (this.resultEditsClosing || !stillAllowed()) throw new AppError("RESULT_EDIT_CLOSED", "编辑窗口已失效，未继续提交");
      if (this.imageResultReusePlan(resultId, approved).fingerprint !== plan.fingerprint) throw new AppError("RESULT_REUSE_CHANGED", "准备期间方案或目标已变化，未创建任务");
    };
    const operation = this.prepareMedia(plan.references.map(ref => ref.filePath), approved.count,
      () => this.submitResultReuse(resultId, approved, expectedFingerprint ?? plan.fingerprint), check);
    this.resultEditOperations.add(operation);
    try { return await operation; } finally { this.resultEditOperations.delete(operation); }
  }

  /** App-owned post-processing snapshot, not a new creative prompt. A durable
   * per-source/resolution key survives double-clicks, timeouts and restarts. */
  enqueueDraftUpgrade(projectId: string, key: string, prompt: string, parameters: Record<string, unknown>): Job {
    let job!: Job;
    this.database.transaction(() => {
      const prior = this.generationBatchForRequest(key);
      if (prior) { job = prior.jobs[0]; return; }
      this.getProject(projectId);
      const id = crypto.randomUUID(), timestamp = now();
      this.database.db.prepare(`INSERT INTO jobs
        (id, kind, project_id, portrait_id, status, prompt_snapshot, parameters_json, references_json, created_at, updated_at)
        VALUES (?, 'generation', ?, NULL, 'queued', ?, ?, '[]', ?, ?)`)
        .run(id, projectId, prompt, JSON.stringify({ ...parameters, taskOrigin: "draft-upgrade", batchId: id, directorRunKey: key, takeNumber: 1, takeCount: 1 }), timestamp, timestamp);
      job = this.getJob(id);
      new GenerationBatchRequests(this.database).commit(key, { batchId: id, count: 1, jobs: [job], deduplicated: false });
      this.addJobEvent(id, "info", "DRAFT_UPGRADE_QUEUED", "原样片高清升级已入队；不重新上传素材，不创建普通生成任务");
    });
    this.notifyJobsChanged([job.id]);
    return job;
  }

  syncPlatformResults(projectId: string, results: PlatformResult[], source: PlatformResultSource = "personal",
    options: { authoritative?: boolean; exactOriginalUrls?: boolean } = {}): PlatformResult[] {
    const project = this.getProject(projectId);
    this.upsertCompletedJobResults();
    const localJobsByTask = new Map((source === "personal" ? this.listJobsByKind("generation", true) : [])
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
      const previewBackedPath = !options.exactOriginalUrls && (isPlatformPreviewOutputUrl(result.outputUrl) || isPlatformPreviewOutputUrl(localJob?.outputUrl));
      return {
        ...result,
        id,
        jobId: localJob?.id ?? result.jobId,
        outputUrl: options.exactOriginalUrls ? result.outputUrl : canonicalPlatformOutputUrl(result.outputUrl),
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
      if (options.authoritative !== false) this.database.db.prepare("UPDATE platform_results SET available = 0 WHERE project_id = ? AND source = ? AND job_id IS NULL").run(projectId, source);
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
          available = 1, created_at = excluded.created_at, last_seen_at = excluded.last_seen_at`);
      for (const result of normalized) upsert.run({ ...result, marked: result.marked ? 1 : 0 });
      const updateOfficialMaterial = this.database.db.prepare("UPDATE platform_results SET official_material_json = ? WHERE id = ?");
      for (const result of normalized) {
        if (result.officialMaterial) updateOfficialMaterial.run(JSON.stringify(result.officialMaterial), result.id);
      }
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
    const exact = usesOfficialOriginal(result);
    const storedBaseline = this.getStoredResult(id);
    const expectedOfficialMaterialJson = JSON.stringify(storedBaseline.officialMaterial);
    let expectedOutputUrl = result.outputUrl;
    const assertCurrent = () => {
      const current = this.getStoredResult(id);
      if (current.projectId !== result.projectId || current.platformTaskId !== result.platformTaskId || current.jobId !== result.jobId
        || current.mediaKind !== result.mediaKind || (exact ? current.outputUrl !== expectedOutputUrl
          : canonicalPlatformOutputUrl(current.outputUrl) !== canonicalPlatformOutputUrl(expectedOutputUrl))
        || JSON.stringify(current.officialMaterial) !== expectedOfficialMaterialJson) {
        throw new AppError("DOWNLOAD_SOURCE_CHANGED", "下载期间原素材身份或地址发生变化；未导出旧文件，请重新同步核对");
      }
    };
    if (result.jobId && resultJob && (result.id === `job:${result.jobId}` || Boolean(result.outputUrl && (exact
      ? result.outputUrl === resultJob.outputUrl : canonicalPlatformOutputUrl(result.outputUrl) === canonicalPlatformOutputUrl(resultJob.outputUrl))))) {
      const job = await this.downloadJob(result.jobId, exportPath, result.clipMarkersMs, assertCurrent);
      assertCurrent();
      this.database.db.prepare("UPDATE platform_results SET output_path = ?, last_seen_at = ? WHERE id = ?")
        .run(job.outputPath, now(), id);
      return this.getResult(id);
    }
    const originalOutputUrl = exact ? result.outputUrl : canonicalPlatformOutputUrl(result.outputUrl);
    const cachedPreview = !exact && Boolean(result.outputPath && isPlatformPreviewOutputUrl(result.outputUrl));
    let sourcePath = !cachedPreview && result.outputPath && await validLocalOriginal(result.outputPath, result.mediaKind) ? result.outputPath : null;
    assertCurrent();
    if (!sourcePath && originalOutputUrl) {
      sourcePath = await downloadManagedOriginal(originalOutputUrl, result.mediaKind, this.paths.outputsDir, assertCurrent, exact);
      try {
        assertCurrent();
        this.database.db.prepare("UPDATE platform_results SET output_url = ?, output_path = ?, last_seen_at = ? WHERE id = ?")
          .run(originalOutputUrl, sourcePath, now(), id);
      } catch (error) { fs.rmSync(sourcePath, { force: true }); throw error; }
      expectedOutputUrl = originalOutputUrl;
      result = this.getResult(id);
    }
    if (!sourcePath) throw new AppError("OUTPUT_NOT_FOUND", "该心影结果暂时没有可直接下载的地址，请先重新同步");
    assertCurrent();
    if (result.clipMarkersMs?.length) await exportMarkedClip(sourcePath, exportPath, result.clipMarkersMs, assertCurrent);
    else if (!samePath(sourcePath, exportPath)) await exportOriginalCopy(sourcePath, exportPath, assertCurrent);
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
        copyMediaFile(sourcePath, targetPath);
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

  authorizeReference(referenceId: string, projectId: string, consentConfirmed: boolean, assertPermission?: () => void): Job {
    return this.localPreparationTransaction(() => this.authorizeReferenceLocked(referenceId, projectId, consentConfirmed, assertPermission));
  }

  private authorizeReferenceLocked(referenceId: string, projectId: string, consentConfirmed: boolean, assertPermission?: () => void): Job {
    assertPermission?.();
    if (!consentConfirmed) throw new AppError("CONSENT_REQUIRED", "请先确认虚拟人像素材合规承诺");
    const project = this.getProject(projectId);
    if (modelUsesNativeReferenceModeration(project.modelName)) throw new AppError("MODEL_PORTRAIT_REGISTRATION_NOT_REQUIRED", "当前模型按官方规则直接提交参考素材，由平台审核；无需注册 Seedance 人像库");
    if (!modelSeedancePortraitScope(project.modelName)) throw new AppError("MODEL_PORTRAIT_SCOPE_UNVERIFIED", "当前模型的人像授权范围尚未确认，未注册其他模型的人像库");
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
    const requiredScope = modelSeedancePortraitScope(project.modelName)!;
    if (this.approvedPortraitForFile(reference.filePath, project.platformWorkspaceId)
      && !this.approvedPortraitForFile(reference.filePath, project.platformWorkspaceId, requiredScope)) {
      throw new AppError("PORTRAIT_SCOPE_REVIEW_REQUIRED", "原授权未确认适用于当前模型的人像库，请在当前模型对应的国内／海外库完成授权；原回执保留，未重复注册");
    }
    if (reference.mimeType.startsWith("video/")) {
      const early = this.videoAuthorizations.existingJob(projectId, reference.filePath);
      if (early) {
        // This explicit reference-use action may restore only a known,
        // unsent metadata preflight, with new authority for these exact bytes.
        // start() keeps cancelled/unknown writes and unrelated failures intact.
        this.videoAuthorizations.start(projectId, reference.filePath, () => {
          // A director-owned retry retains its live plan/upload grant. A local
          // selection alone must not outlive revoked AI execution permission.
          assertPermission?.();
          const currentProject = this.getProject(projectId), currentRow = this.database.rows.reference(referenceId);
          if (!currentRow || currentRow.project_id !== projectId || currentRow.file_path !== reference.filePath
            || this.database.mapReference(currentRow).sha256 !== reference.sha256
            || this.mediaAnalysisCache([currentRow.file_path])[0].sha256 !== reference.sha256
            || currentProject.platformWorkspaceId !== project.platformWorkspaceId || currentProject.platformProjectId !== project.platformProjectId
            || currentProject.platformUrl !== project.platformUrl || modelReferencePolicyKey(currentProject.modelName) !== modelReferencePolicyKey(project.modelName)) {
            throw new AppError("VIDEO_AUTHORIZATION_SELECTION_CHANGED", "视频已移除、替换或生成项目已变化，未恢复上传或注册");
          }
        }, project.modelName, true);
        return this.getJob(early.id);
      }
    }
    const linkedPortraits = this.listPortraits().filter((portrait) => portrait.sourceReferenceId === referenceId);
    const linkedIds = new Set(linkedPortraits.map((portrait) => portrait.id));
    const linkedJobs = this.listJobsByKind("portrait-review").filter((job) => Boolean(job.portraitId && linkedIds.has(job.portraitId)));
    const approvedPortrait = linkedPortraits.find((portrait) => portrait.platformStatus === "approved" && this.portraitApprovalHash(portrait) === reference.sha256);
    const completedJob = approvedPortrait && linkedJobs.find((job) => job.portraitId === approvedPortrait.id && job.status === "completed");
    if (completedJob) return completedJob;
    const activeJob = linkedJobs.find((job) => !TERMINAL_JOB_STATUSES.has(job.status));
    if (activeJob) return activeJob;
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
    const previous = this.database.rows.jobsByPortrait(id).map((row) => this.database.mapJob(row));
    const active = previous.filter((job) => !TERMINAL_JOB_STATUSES.has(job.status));
    if (active.length) throw new AppError("PORTRAIT_HAS_ACTIVE_JOB", "虚拟人像仍有关联的审核任务，请先完成或取消该任务");
    if (previous.some(job => this.portraitWriteUncertain(job))) throw new AppError("OFFICIAL_PORTRAIT_SUBMISSION_UNKNOWN", "原人像上传或注册回执待核实，保留本地素材和提交记录；未删除或重新注册");
    this.database.db.prepare("DELETE FROM portrait_assets WHERE id = ?").run(id);
    fs.rmSync(portrait.filePath, { force: true });
  }

  previewSubmission(projectId: string): SubmissionPreview {
    const originalProject = this.getProject(projectId);
    if (originalProject.historySource?.bindingId) new OfficialHistoryBindings(this.database).assert(projectId, originalProject.historySource);
    const projection = this.videoAuthorizations.resolve(originalProject, this.listReferences(projectId));
    const storedProject = projection.project;
    if (storedProject.historySource) {
      const source = storedProject.historySource;
      const materials = resolveHistoryMaterials(source, projection.references, this.listPlatformPortraits());
      const references = materials.flatMap((item) => item.reference ? [item.reference] : []);
      const selectedPortraits = materials.flatMap((item) => item.portrait ? [item.portrait] : []);
      const warnings: string[] = [...projection.warnings];
      if (new Set(historyMaterialOrder(source)).size !== materials.length) warnings.push("历史编辑素材包含重复项，请重新选择");
      if (materials.some((item) => item.unavailable || item.kind === "unknown")) warnings.push("至少一项参考素材已失效或类型未知，请重新选择");
      if (selectedPortraits.some((item) => item.workspaceId && item.workspaceId !== storedProject.platformWorkspaceId)) warnings.push("虚拟人像不属于当前空间，请重新选择");
      for (const reference of references) {
        if (!fs.existsSync(reference.filePath)) warnings.push(`素材文件已丢失：${reference.name}`);
      }
      if (source.needsTargetSelection) warnings.push("历史已回填，请先在左侧选择或新建本项目的 MCP 生成对话；不会提交到官网旧会话");
      else if (!historySourceMatches(source, storedProject.platformUrl)) warnings.push("历史素材与所选对话不一致，请重新选择记录");
      const profile = modelProfile(storedProject.modelName);
      if (profile?.promptRequired !== false && !storedProject.prompt.trim()) warnings.push("提示词为空");
      try { validateProjectSettings(storedProject, ["image-to-video", "first-last-frame"].includes(storedProject.mode) && materials[0]?.kind === "image"); }
      catch (error) { warnings.push(error instanceof Error ? error.message : "当前模型参数未通过校验"); }
      if (profile?.localReferenceIssue && references.length) warnings.push(profile.localReferenceIssue);
      if (!profile || !profile.modes.includes(storedProject.mode)) warnings.push("当前模型或生成模式不支持历史素材复用");
      warnings.push(...materialLimitWarnings(storedProject.modelName, materials.map((item) => item.kind)));
      if (storedProject.mode === "text-to-video" && materials.length) warnings.push("文生视频模式不能包含历史参考素材");
      if (!["text-to-video", "image-generation"].includes(storedProject.mode) && !materials.length) warnings.push("当前模式需要参考素材");
      if (storedProject.mode === "image-generation" && materials.some(item => item.kind !== "image")) warnings.push("图片生成仅支持图片参考，不能带入视频或音频");
      if (storedProject.mode === "image-to-video" && (materials.length !== 1 || materials[0]?.kind !== "image")) warnings.push("首帧模式必须正好包含一张图片");
      if (storedProject.mode === "first-last-frame" && (materials.length !== 2 || materials.some((item) => item.kind !== "image" || item.portrait))) warnings.push("首尾帧模式必须正好包含两张图片，不能使用视频角色");
      const labels = new Set(materials.map((item) => item.label));
      const invalid = [...canonicalizePromptMaterialReferences(storedProject.prompt).matchAll(/@(图|视频|音频)\d+/g)].map((match) => match[0]).filter((label) => !labels.has(label));
      if (invalid.length) warnings.push(`提示词引用了不存在的编号：${[...new Set(invalid)].join("、")}`);
      return { project: storedProject, references, selectedPortraits, orderedLabels: materials.map((item) => `${item.label} · ${item.cloud ? "官网原素材" : item.portrait ? "心影虚拟人像" : "新上传素材"} · ${item.name}`), warnings, ready: warnings.length === 0 };
    }
    const references = projection.references;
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
    const warnings: string[] = [...projection.warnings];
    const profile = modelProfile(project.modelName);
    if (profile?.promptRequired !== false && !project.prompt.trim()) warnings.push("提示词为空");
    if (!profile) warnings.push("当前模型尚未在模型目录确认，请检查模型与生成模式");
    try { validateProjectSettings(project, ["image-to-video", "first-last-frame"].includes(project.mode) && orderedKinds[0] === "image"); }
    catch (error) { warnings.push(error instanceof Error ? error.message : "当前模型参数未通过校验"); }
    if (profile?.localReferenceIssue && references.length) warnings.push(profile.localReferenceIssue);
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
    if (project.mode === "image-to-video" && (orderedKinds.length !== 1 || orderedKinds[0] !== "image")) warnings.push("首帧模式必须正好包含一张图片");
    if (project.mode === "first-last-frame" && references.length === 2 && (references[0].role !== "first-frame" || references[1].role !== "last-frame")) {
      warnings.push("首尾帧模式请将 @图1 标为首帧、@图2 标为尾帧");
    }
    const unresolvedPersonReferences = references.filter((reference) =>
      reference.role === "character" && (mediaKindFromMime(reference.mimeType) === "video" && !modelUsesNativeReferenceModeration(project.modelName)
        || mediaKindFromMime(reference.mimeType) === "image" && !usesDirectImageReferences(project)));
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

  previewManualSubmission(projectId: string): ManualSubmissionPreview {
    const preview = this.previewSubmission(projectId);
    return { ...preview, snapshotDigest: manualSnapshotDigest(preview) };
  }

  manualSubmissionState(projectId: string, count: number, request: ManualGenerationRequest): ManualSubmissionState {
    return new ManualGenerationRequests(this.database).state(projectId, count, request);
  }

  abandonManualSubmission(projectId: string, count: number, request: ManualGenerationRequest): ManualSubmissionState {
    return new ManualGenerationRequests(this.database).abandon(projectId, count, request);
  }

  submitManualGeneration(projectId: string, count: number, request: ManualGenerationRequest, origin: "workbench" | "automation" = "workbench"): GenerationBatch {
    const existing = this.manualSubmissionState(projectId, count, request);
    if (existing.state === "queued") return existing.batch;
    if (existing.state === "abandoned") throw new AppError("MANUAL_SUBMISSION_ABANDONED", "此次未入队请求已取消，未创建任务；请重新预览后确认新批次");
    return this.enqueueGenerationBatch(projectId, count, undefined, undefined, request, undefined, origin);
  }

  submitGeneration(projectId: string): Job {
    return this.submitGenerationBatch(projectId, 1).jobs[0];
  }

  submitGenerationBatch(projectId: string, count: number, directorRunKey?: string, execution?: GenerationExecutionPolicy, approval?: DirectorBatchApproval): GenerationBatch {
    return this.enqueueGenerationBatch(projectId, count, directorRunKey, execution, undefined, approval);
  }

  generationBatchForRequest(requestId: string): GenerationBatch | null {
    return new GenerationBatchRequests(this.database).read(requestId);
  }

  bindDirectorGenerationRequest(requestId: string, manifest: DirectorManifest, count: number): void {
    new GenerationBatchRequests(this.database).bindDirectorIntent(requestId, { projectId: manifest.projectId, count, inputDigest: directorManifestDigest(manifest, count) });
  }

  private enqueueGenerationBatch(projectId: string, count: number, directorRunKey?: string, execution?: GenerationExecutionPolicy, manualRequest?: ManualGenerationRequest, approval?: DirectorBatchApproval, manualOrigin: "workbench" | "automation" = "workbench"): GenerationBatch {
    if (execution !== undefined && !proLocalExecutionPolicy(execution)) throw new AppError("INVALID_EXECUTION_POLICY", "生成执行会话策略无效，未创建任务");
    if (!Number.isInteger(count) || count < 1 || count > 20) {
      throw new AppError("INVALID_GENERATION_COUNT", "单次批量生成数量必须是 1 到 20 的整数");
    }
    const normalizedRunKey = directorRunKey === undefined ? "" : requireGenerationRequestId(directorRunKey);
    if (approval && (!normalizedRunKey || !directorBatchApprovalSchema.safeParse(approval).success)) throw directorBatchConflict();
    // Manual submission inherits only persisted plan provenance. A keyed
    // director request always uses its own frozen manifest, including omission.
    const existingBatch = () => {
      if (!normalizedRunKey) return null;
      const batch = this.generationBatchForRequest(normalizedRunKey);
      if (batch) {
        if (batch.jobs.some((job) => job.projectId !== projectId || JSON.stringify(job.parameters.generationExecution) !== JSON.stringify(execution)) || batch.count !== count) {
          throw new AppError("DIRECTOR_RUN_KEY_CONFLICT", "自动生成请求标识与已有任务不一致，已停止以防止重复扣费");
        }
        if (approval && batch.jobs.some(job => {
          const saved = directorBatchApprovalSchema.safeParse(job.parameters.directorRequest);
          return !saved.success || saved.data.inputDigest !== approval.inputDigest;
        })) throw directorBatchConflict();
      }
      return batch;
    };
    const previousBatch = existingBatch();
    if (previousBatch) {
      for (const job of previousBatch.jobs) this.addJobEvent(job.id, "info", "DIRECTOR_RUN_DEDUPLICATED", "检测到同一自动生成请求，已复用原任务而未重复提交", { batchId: previousBatch.batchId });
      return previousBatch;
    }
    if (approval) new GenerationBatchRequests(this.database).bindDirectorIntent(normalizedRunKey, { projectId, count, inputDigest: approval.inputDigest });
    const preview = this.previewSubmission(projectId);
    // One project snapshot owns approval AND the queued execution policy.
    // A separate earlier read can race a different local process's draft edit.
    if (!normalizedRunKey) execution ??= preview.project.generationExecution;
    const assertManualSnapshot = (current: SubmissionPreview) => {
      if (manualRequest && manualSnapshotDigest(current) !== manualRequest.snapshotDigest) {
        throw new AppError("MANUAL_SUBMISSION_SNAPSHOT_CHANGED", "方案自预览后已变化，未创建任务；请先取消此次未入队请求，再按最新素材顺序和参数重新预览");
      }
      if (approval && manualSnapshotDigest(current) !== approval.snapshotDigest) throw new AppError("DIRECTOR_SNAPSHOT_CHANGED", "生成方案在准备后发生变化，未创建任务；原请求编号保留，请核对素材顺序、目标和参数");
    };
    assertManualSnapshot(preview);
    if (!preview.ready) {
      throw new AppError("PROJECT_NOT_READY", "项目尚未达到提交条件", preview.warnings);
    }
    const batchId = crypto.randomUUID();
    const prepared: Array<{ id: string; timestamp: string; snapshotDir: string; references: ReferenceAsset[] }> = [];
    const snapshotDirs: string[] = [];
    const cleanupSnapshots = () => {
      for (const snapshotDir of snapshotDirs) {
        if (path.dirname(path.resolve(snapshotDir)) === path.resolve(this.paths.jobSnapshotsDir)
          && /^[a-f0-9-]{36}$/.test(path.basename(snapshotDir))) fs.rmSync(snapshotDir, { recursive: true, force: true });
      }
    };
    let recoveredBatch: GenerationBatch | undefined;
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
          copyMediaFile(reference.filePath, snapshotPath);
          const snapshotHash = hashFile(snapshotPath);
          if (snapshotHash !== reference.sha256) {
            throw new AppError("REFERENCE_CHANGED", `素材在提交快照期间发生变化：${reference.name}`);
          }
          return { ...reference, filePath: snapshotPath, sha256: snapshotHash };
        });
        prepared.push({ id, timestamp, snapshotDir, references });
      }
      this.database.transaction(() => {
        // Two local processes may race while copying references. The durable
        // receipt is checked again under the same transaction as queue insert.
        const original = existingBatch();
        if (original) { recoveredBatch = original; return; }
        if (manualRequest) {
          // Recheck inside the SAME transaction as the queue and durable
          // receipt. Another process may have committed while files copied.
          const state = this.manualSubmissionState(projectId, count, manualRequest);
          if (state.state === "queued") { recoveredBatch = state.batch; return; }
          if (state.state === "abandoned") throw new AppError("MANUAL_SUBMISSION_ABANDONED", "此次未入队请求已取消，未创建任务");
          assertManualSnapshot(this.previewSubmission(projectId));
        }
        if (approval) assertManualSnapshot(this.previewSubmission(projectId));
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
            ...generationSnapshotParameters(preview, execution),
            taskOrigin: normalizedRunKey ? inferJobOrigin("generation", { directorRunKey: normalizedRunKey })
              : preview.project.historySource ? "reuse-edit" : manualOrigin,
            ...(manualRequest ? { manualSubmissionRequestId: manualRequest.requestId, manualSnapshotDigest: manualRequest.snapshotDigest } : {}),
            ...(approval ? { directorRequest: approval } : {}),
            batchId,
            directorRunKey: normalizedRunKey || undefined,
            takeNumber: takeIndex + 1,
            takeCount: count,
          }),
          JSON.stringify(item.references),
          item.timestamp,
          item.timestamp,
        ));
        if (manualRequest) new ManualGenerationRequests(this.database).commit(projectId, count, manualRequest,
          { batchId, count, jobs: prepared.map(item => this.getJob(item.id)), deduplicated: false });
        if (normalizedRunKey) new GenerationBatchRequests(this.database).commit(normalizedRunKey,
          { batchId, count, jobs: prepared.map(item => this.getJob(item.id)), deduplicated: false });
      });
    } catch (error) {
      cleanupSnapshots();
      throw error;
    }
    if (recoveredBatch) { cleanupSnapshots(); return recoveredBatch; }
    for (const [index, item] of prepared.entries()) {
      this.addJobEvent(item.id, "info", "JOB_QUEUED", count === 1
        ? "生成任务已加入本地队列"
        : `批次 ${batchId.slice(0, 8)} 的第 ${index + 1}/${count} 条生成任务已加入本地队列`, { batchId, takeNumber: index + 1, takeCount: count });
    }
    this.notifyJobsChanged(prepared.map(item => item.id));
    return { batchId, count, jobs: prepared.map((item) => this.getJob(item.id)), deduplicated: false };
  }

  /** A separately approved NEW application, never a resume of an unknown
   * write. Its durable request key and original upload identity prevent a
   * double click/restart from registering or uploading a second time. */
  reapplyPortraitReview(parentJobId: string, requestId: string, confirm: boolean): Job {
    if (confirm !== true) throw new AppError("CONSENT_REQUIRED", "重新申请可能产生重复官方人像，必须明确同意；原申请保留");
    if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(requestId)) throw new AppError("PORTRAIT_REAPPLICATION_INVALID", "重新申请必须提供固定 UUID；中断后沿用原编号");
    return this.localPreparationTransaction(() => {
      const key = `portrait_review_reapplication_v1:${requestId.toLowerCase()}`;
      const saved = this.database.db.prepare("SELECT value_json FROM settings WHERE key=?").get(key) as { value_json: string } | undefined;
      if (saved) {
        let receipt: { parentJobId: string; jobId: string };
        try { receipt = JSON.parse(saved.value_json); } catch { throw new AppError("PORTRAIT_REAPPLICATION_INVALID", "原重新申请记录损坏，未创建第二条"); }
        if (!receipt || typeof receipt !== "object" || Object.keys(receipt).length !== 2 || typeof receipt.jobId !== "string" || receipt.parentJobId !== parentJobId) throw new AppError("PORTRAIT_REAPPLICATION_INVALID", "原请求编号属于另一条申请或记录损坏，未创建第二条");
        const existing = this.getJob(receipt.jobId);
        const intent = existing.parameters.officialPortraitReapplication as Record<string, unknown> | undefined;
        if (existing.kind !== "portrait-review" || intent?.parentJobId !== parentJobId || intent.requestId !== requestId.toLowerCase()) throw new AppError("PORTRAIT_REAPPLICATION_INVALID", "原重新申请任务无法核对，未创建第二条");
        return existing;
      }
      const parent = this.getJob(parentJobId), source = this.portraitReapplicationSource(parent);
      const project = this.getProject(parent.projectId!);
      if (project.platformUrl !== parent.parameters.platformUrl || !project.platformWorkspaceId || !project.platformProjectId) throw new AppError("PORTRAIT_REAPPLICATION_INVALID", "原项目或会话已变化，未切换目标或重新申请");
      const portrait = this.getPortrait(parent.portraitId!);
      if (!portrait.consentConfirmed || portrait.platformStatus === "approved") throw new AppError("PORTRAIT_REAPPLICATION_INVALID", "原合规承诺不可用或已有授权，请先核对；未新增申请");
      if (this.database.rows.jobsByPortrait(portrait.id).map(row => this.database.mapJob(row)).some(job =>
        job.id !== parent.id && (["queued", "submitting", "running"].includes(job.status)
          || (job.parameters.officialPortraitReapplication as Record<string, unknown> | undefined)?.parentJobId === parent.id))) {
        throw new AppError("PORTRAIT_REAPPLICATION_ACTIVE", "此素材已有另一条申请，请核对原新任务；未创建第二条");
      }
      const id = crypto.randomUUID(), timestamp = now(), snapshotDir = path.join(this.paths.jobSnapshotsDir, id);
      fs.mkdirSync(snapshotDir);
      try {
        if (hashFile(parent.references[0].filePath) !== source.sha256 || hashFile(portrait.filePath) !== source.sha256) throw new AppError("REFERENCE_CHANGED", "原视频内容已变化，未重新申请");
        const snapshotPath = path.join(snapshotDir, `portrait${path.extname(parent.references[0].filePath).toLowerCase()}`);
        copyMediaFile(parent.references[0].filePath, snapshotPath, fs.constants.COPYFILE_EXCL);
        if (hashFile(snapshotPath) !== source.sha256) throw new AppError("REFERENCE_CHANGED", "原视频快照核对失败，未重新申请");
        const parameters = { platformUrl: parent.parameters.platformUrl, platformWorkspaceId: parent.parameters.platformWorkspaceId,
          platformProjectId: parent.parameters.platformProjectId, modelName: parent.parameters.modelName, executionEngine: "official-mcp",
          portraitReviewSnapshot: parent.parameters.portraitReviewSnapshot,
          officialPortraitReapplication: { version: 1, parentJobId, requestId: requestId.toLowerCase(), ...source } };
        this.database.db.prepare(`INSERT INTO jobs
          (id,kind,project_id,portrait_id,status,parameters_json,references_json,created_at,updated_at)
          VALUES (?,'portrait-review',?,?,'queued',?,?,?,?)`).run(id, parent.projectId, parent.portraitId, JSON.stringify(parameters),
          JSON.stringify([{ ...parent.references[0], filePath: snapshotPath, createdAt: timestamp }]), timestamp, timestamp);
        this.database.db.prepare("INSERT INTO settings(key,value_json,updated_at) VALUES(?,?,?)")
          .run(key, JSON.stringify({ parentJobId, jobId: id }), timestamp);
        this.database.db.prepare("UPDATE portrait_assets SET platform_status='queued',updated_at=? WHERE id=?").run(timestamp, portrait.id);
        this.addJobEvent(id, "warning", "PORTRAIT_REAPPLICATION_QUEUED", "用户明确同意保留旧申请并独立重新申请；仅复用已确认的原视频上传编号，不重复上传", { parentJobId });
        this.notifyJobsChanged([id]);
        return this.getJob(id);
      } catch (error) { fs.rmSync(snapshotDir, { recursive: true, force: true }); throw error; }
    });
  }

  private portraitReapplicationSource(parent: Job) {
    const invalid = () => new AppError("PORTRAIT_REAPPLICATION_INVALID", "原视频申请、素材编号或快照无法核对，未重新上传或注册");
    const attempt = parent.parameters.officialPortraitAttempt as Record<string, any> | undefined;
    const snapshot = parent.parameters.portraitReviewSnapshot as Record<string, unknown> | undefined;
    if (parent.kind !== "portrait-review" || !parent.projectId || !parent.portraitId || parent.references.length !== 1
      || !["needs-human", "needs-login", "failed", "cancelled"].includes(parent.status)
      || portraitReviewRecovery(parent) !== "registration-unconfirmed" || parent.parameters.executionEngine !== "official-mcp"
      || !attempt || !/^[a-f0-9]{64}$/.test(attempt.actor) || !Number.isSafeInteger(attempt.materialId) || attempt.materialId < 1
      || attempt.sha256 !== parent.references[0].sha256 || !/^[a-f0-9]{64}$/.test(attempt.sha256)
      || attempt.kind !== "video" || !parent.references[0].mimeType.startsWith("video/") || snapshot?.id !== parent.portraitId || snapshot.consentConfirmed !== true
      || attempt.context?.mode !== "capability" || attempt.body?.project_id !== attempt.context?.project_id
      || attempt.body?.agreement_confirmed !== true || attempt.body?.items?.length !== 1 || attempt.body.items[0].material_id !== attempt.materialId) throw invalid();
    let target: URL;
    try { target = new URL(String(parent.parameters.platformUrl)); } catch { throw invalid(); }
    if (target.searchParams.get("projectId") !== attempt.context.project_id || target.searchParams.get("sessionId") !== attempt.context.avp_session_id) throw invalid();
    const row = this.database.db.prepare("SELECT value_json FROM settings WHERE key=?")
      .get(`official_upload:${attempt.actor}:${attempt.context.project_id}:${attempt.sha256}`) as { value_json: string } | undefined;
    if (!row || row.value_json !== JSON.stringify(attempt.materialId)) throw invalid();
    return { actor: attempt.actor as string, materialId: attempt.materialId as number, sha256: attempt.sha256 as string,
      parentFingerprint: crypto.createHash("sha256").update(JSON.stringify([parent.id, parent.projectId, parent.portraitId,
        parent.parameters.platformUrl, snapshot, attempt])).digest("hex") };
  }

  /** Dispatch-time recheck; a missing/mismatched cache is NEVER permission
   * for a replacement upload. This also pins consent to the exact old intent. */
  assertPortraitReapplication(job: Job, actor: string, projectId: string, sessionId: string): number | undefined {
    const intent = job.parameters.officialPortraitReapplication as Record<string, unknown> | undefined;
    if (intent === undefined) return undefined;
    const invalid = () => new AppError("PORTRAIT_REAPPLICATION_INVALID", "本次重新申请的原视频、身份或原项目已变化，未重新上传或注册");
    if (!intent || intent.version !== 1 || typeof intent.parentJobId !== "string" || typeof intent.requestId !== "string") throw invalid();
    const parent = this.getJob(intent.parentJobId), expected = this.portraitReapplicationSource(parent);
    const attempt = parent.parameters.officialPortraitAttempt as Record<string, any>;
    if (intent.actor !== actor || Object.entries(expected).some(([key, value]) => intent[key] !== value)
      || attempt.context.project_id !== projectId || attempt.context.avp_session_id !== sessionId
      || job.kind !== "portrait-review" || job.projectId !== parent.projectId || job.portraitId !== parent.portraitId || job.references.length !== 1
      || job.parameters.platformUrl !== parent.parameters.platformUrl || job.references[0].sha256 !== expected.sha256
      || job.references[0].mimeType !== parent.references[0].mimeType
      || JSON.stringify(job.parameters.portraitReviewSnapshot) !== JSON.stringify(parent.parameters.portraitReviewSnapshot)) throw invalid();
    const receipt = this.database.db.prepare("SELECT value_json FROM settings WHERE key=?").get(`portrait_review_reapplication_v1:${intent.requestId}`) as { value_json: string } | undefined;
    if (!receipt || receipt.value_json !== JSON.stringify({ parentJobId: parent.id, jobId: job.id })) throw invalid();
    return expected.materialId;
  }

  submitPortraitReview(portraitId: string, projectId?: string): Job {
    return this.localPreparationTransaction(() => this.submitPortraitReviewLocked(portraitId, projectId));
  }

  private submitPortraitReviewLocked(portraitId: string, projectId?: string): Job {
    const portrait = this.getPortrait(portraitId);
    if (!portrait.consentConfirmed) {
      throw new AppError("CONSENT_REQUIRED", "提交虚拟人像审核前必须确认已获得素材授权");
    }
    validatePortraitMetadata(portrait);
    const previousJobs = this.database.rows.jobsByPortrait(portraitId).map((row) => this.database.mapJob(row));
    const active = previousJobs.find((job) => !TERMINAL_JOB_STATUSES.has(job.status));
    if (active) throw new AppError("PORTRAIT_REVIEW_ACTIVE", `该素材已有活动审核任务：${active.id}`);
    // Cancelling/deleting a local queue entry is not proof that an earlier
    // upload/registration did not reach the platform. Never create a second
    // write for this portrait just because that first job is now terminal.
    if (previousJobs.some(job => this.portraitWriteUncertain(job))) {
      throw new AppError("OFFICIAL_PORTRAIT_SUBMISSION_UNKNOWN", "原人像上传或注册回执仍待核实；取消本地任务不能撤销官方请求，未重复上传或注册");
    }
    const timestamp = now();
    const id = crypto.randomUUID();
    const project = projectId ? this.getProject(projectId) : undefined;
    if (projectId && (!project?.platformProjectId || !project.platformUrl)) {
      throw new AppError("PLATFORM_PROJECT_REQUIRED", "请先选择心影空间和项目，再上传授权虚拟人像");
    }
    const snapshotDir = path.join(this.paths.jobSnapshotsDir, id);
    fs.mkdirSync(snapshotDir);
    const snapshotPath = path.join(snapshotDir, `portrait${path.extname(portrait.filePath).toLowerCase()}`);
    let reference: ReferenceAsset;
    try {
      const originalHash = hashFile(portrait.filePath);
      copyMediaFile(portrait.filePath, snapshotPath, fs.constants.COPYFILE_EXCL);
      if (hashFile(snapshotPath) !== originalHash) throw new AppError("REFERENCE_CHANGED", "虚拟人像素材在保存快照期间变化，未提交审核");
      reference = { id: portrait.id, projectId: projectId ?? "", sourceSharedMediaId: null, name: portrait.name, filePath: snapshotPath,
        mimeType: portrait.mimeType, fileSize: fs.statSync(snapshotPath).size, sha256: originalHash, position: 0, role: "character", createdAt: timestamp };
    } catch (error) {
      fs.rmSync(snapshotDir, { recursive: true, force: true });
      throw error;
    }
    const parameters = { ...(project ? {
      platformUrl: project.platformUrl,
      platformWorkspaceId: project.platformWorkspaceId,
      platformProjectId: project.platformProjectId,
      modelName: project.modelName,
    } : {}), portraitReviewSnapshot: { id: portrait.id, displayName: portrait.displayName, consentConfirmed: true,
      gender: portrait.gender, ageGroup: portrait.ageGroup, ethnicity: portrait.ethnicity, applicationScope: portrait.applicationScope } };
    try { this.database.transaction(() => {
      this.database.db.prepare(`INSERT INTO jobs
        (id, kind, project_id, portrait_id, status, platform_task_id, prompt_snapshot,
         parameters_json, references_json, output_path, output_url, error_code, error_message,
         requires_human_reason, retry_count, created_at, submitted_at, completed_at, updated_at)
        VALUES (?, 'portrait-review', ?, ?, 'queued', NULL, '', ?, ?, NULL, NULL, NULL, NULL, NULL, 0, ?, NULL, NULL, ?)`)
        .run(id, projectId ?? null, portraitId, JSON.stringify(parameters), JSON.stringify([reference]), timestamp, timestamp);
      this.database.db.prepare("UPDATE portrait_assets SET platform_status = 'queued', updated_at = ? WHERE id = ?")
        .run(timestamp, portraitId);
    }); } catch (error) { fs.rmSync(snapshotDir, { recursive: true, force: true }); throw error; }
    this.addJobEvent(id, "info", "PORTRAIT_REVIEW_QUEUED", "虚拟人像审核任务已加入本地队列");
    this.notifyJobsChanged([id]);
    return this.getJob(id);
  }

  listJobs(includeArchived = false): Job[] {
    return this.database.rows.jobs(includeArchived).map((row) => this.database.mapJob(row));
  }

  listJobSummaries(): Job[] {
    return this.database.rows.jobSummaries().map((row) => this.database.mapJob(row));
  }

  listJobsByKind(kind: Job["kind"], includeArchived = false): Job[] {
    return this.database.rows.jobsByKind(kind, includeArchived).map((row) => this.database.mapJob(row));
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
    // Older clients could persist acceptance just before their worker persisted
    // running. Repair only that exact restart-generated attention state, never
    // a cancellation, unrelated manual checkpoint or generation failure.
    const previouslyPaused = this.database.rows.restartPausedOfficialAcceptances().map(row => this.database.mapJob(row))
      .filter(job => recoverableOfficialAcceptance(job));
    interrupted.push(...previouslyPaused);
    for (const job of interrupted) {
      const accepted = recoverableOfficialAcceptance(job);
      if (accepted && !this.database.db.prepare("SELECT id FROM jobs WHERE id <> ? AND (platform_task_id = ? OR (json_extract(parameters_json, '$.officialReceipt.taskId') = ? AND json_extract(parameters_json, '$.officialReceipt.projectId') = ?)) LIMIT 1")
        .get(job.id, `official:${accepted.taskId}`, accepted.taskId, accepted.projectId)) {
        this.database.transaction(() => {
          this.updateJob(job.id, { status: "running", platformTaskId: `official:${accepted.taskId}`, platformExecutionId: String(accepted.taskId),
            automationStage: "submitted", recoveryState: "none", nextRetryAt: null, lastRecoveryCode: null,
            errorCode: null, errorMessage: null, requiresHumanReason: null, completedAt: null,
            progressLabel: "已恢复原官方生成回执；未重新上传或提交" });
          this.addJobEvent(job.id, "info", "OFFICIAL_ACCEPTED_RECEIPT_RECOVERED", "重启后恢复本地已验证的正式生成回执；保留原方案和任务编号，未查询网页、重新上传或重复扣费");
        });
        continue;
      }
      if (job.status !== "submitting") continue;
      if (job.kind === "portrait-review" && job.parameters.executionEngine === "official-mcp" && job.parameters.officialPortraitReceipt) {
        this.updateJob(job.id, { status: "running", automationStage: "monitoring", recoveryState: "none", nextRetryAt: null,
          progressLabel: "已恢复原官方审核编号，将只读核验状态；不会重复注册", requiresHumanReason: null });
        this.addJobEvent(job.id, "info", "OFFICIAL_PORTRAIT_READ_RECOVERED", "重启后仅恢复已保存的官方审核查询，不重复上传或注册");
        continue;
      }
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
        requiresHumanReason: job.parameters.executionEngine === "official-mcp" || job.parameters.officialPortraitAttempt
          ? "官方提交回执尚未完整确认，原请求保留；需先核对原编号，不会自动重提"
          : "请核对原任务状态再恢复，避免重复提交；不会自动操作网页",
      });
      this.addJobEvent(
        job.id,
        "warning",
        "APP_RESTART_DURING_SUBMIT",
        "检测到上次运行在提交阶段中断，已暂停并等待人工确认，防止重复提交",
      );
    }
    // Repair old clients' stale queued/reviewing cards without changing a
    // remote task, clearing its intent or resubmitting registration.
    for (const status of ["needs-human", "needs-login"] as const) {
      for (const row of this.database.rows.jobsByStatus(status)) {
        const job = this.database.mapJob(row);
        if (job.kind !== "portrait-review" || !job.portraitId
          || this.database.rows.jobsByPortrait(job.portraitId)[0]?.id !== job.id) continue;
        const portraitRow = this.database.rows.portrait(job.portraitId);
        if (!portraitRow) continue; // A legacy orphan job must not prevent startup.
        const portrait = this.database.mapPortrait(portraitRow);
        if (["queued", "reviewing"].includes(portrait.platformStatus)) {
          this.updatePortraitReviewState(portrait.id, "needs-human", job.errorMessage || "原审核提交待核实；未重新上传或注册");
        }
      }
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

  jobDiagnostics(id: string) {
    if (typeof id !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) throw new AppError("JOB_DIAGNOSTICS_INVALID", "本地任务编号无效");
    return buildJobDiagnosticReport(this.getJob(id), this.listJobEvents(id));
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
    const allowed = new Set(["executionEngine", "executionRouteReason", "officialAttempt", "officialReceipt", "officialReceiptInspection", "officialUploadPending", "officialImageUploadCopies", "officialOutputs", "webResultMonitor", "officialPortraitAttempt", "officialPortraitReceipt"]);
    if (Object.keys(patch).some(key => !allowed.has(key)) || "parameters" in statusPatch) throw new AppError("INVALID_EXECUTION_CHECKPOINT", "不能修改任务的生成参数快照");
    return this.database.transaction(() => {
      const current = this.getJob(id);
      if ("officialImageUploadCopies" in patch) {
        const copies = patch.officialImageUploadCopies;
        const keys = ["referenceId", "recipe", "sourceSha256", "uploadSha256", "sourceWidth", "sourceHeight", "width", "height"].sort();
        const previous = current.parameters.officialImageUploadCopies;
        if (current.status !== "submitting" || current.parameters.officialAttempt || current.parameters.officialPortraitAttempt || current.parameters.officialUploadPending
          || !Array.isArray(copies) || !copies.length || copies.length > current.references.length
          || new Set(copies.map(copy => copy?.referenceId)).size !== copies.length
          || copies.some(copy => {
            const reference = current.references.find(ref => ref.id === copy?.referenceId);
            return !copy || typeof copy !== "object" || Array.isArray(copy) || JSON.stringify(Object.keys(copy).sort()) !== JSON.stringify(keys)
              || !reference?.mimeType.startsWith("image/") || copy.sourceSha256 !== reference.sha256 || copy.recipe !== "portrait-image-v1"
              || typeof copy.uploadSha256 !== "string" || !/^[a-f0-9]{64}$/.test(copy.uploadSha256) || copy.uploadSha256 === copy.sourceSha256
              || ![copy.sourceWidth, copy.sourceHeight, copy.width, copy.height].every(value => Number.isSafeInteger(value) && value > 0)
              || Math.max(copy.sourceWidth, copy.sourceHeight) <= 6000 || Math.min(copy.width, copy.height) < 300 || Math.max(copy.width, copy.height) > 6000;
          }) || previous !== undefined && (!Array.isArray(previous) || previous.some(copy => !copies.some(next => JSON.stringify(next) === JSON.stringify(copy))))) {
          throw new AppError("INVALID_EXECUTION_CHECKPOINT", "人像上传副本记录与原素材快照不一致，未修改任务");
        }
      }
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
    const removable = existing.filter((job) => TERMINAL_JOB_STATUSES.has(job.status) && !this.portraitWriteUncertain(job));
    const skipped = existing
      .filter((job) => !TERMINAL_JOB_STATUSES.has(job.status) || this.portraitWriteUncertain(job))
      .map((job) => ({ id: job.id, status: job.status }));
    if (removable.length) {
      this.upsertCompletedJobResults();
      const preserved = new Set(removable.filter(job => job.kind === "generation" && job.status === "completed"
        && job.parameters.executionEngine === "official-mcp" && job.parameters.officialReceipt
        && (job.parameters.officialAttempt as { state?: string } | undefined)?.state === "accepted").map(job => job.id));
      this.database.transaction(() => {
        const statement = this.database.db.prepare("DELETE FROM jobs WHERE id = ?");
        const archive = this.database.db.prepare("UPDATE jobs SET archived_at = ? WHERE id = ?");
        for (const job of removable) {
          if (preserved.has(job.id)) archive.run(now(), job.id);
          else statement.run(job.id);
        }
      });
      this.notifyJobsChanged(removable.map(job => job.id));
      for (const job of removable) {
        if (preserved.has(job.id)) continue;
        fs.rmSync(path.join(this.paths.jobSnapshotsDir, job.id), { recursive: true, force: true });
      }
    }
    return { requestedIds, removedIds: removable.map((job) => job.id), skipped };
  }

  removeJob(id: string): JobDeleteResult {
    this.getJob(id);
    return this.removeJobs([id]);
  }

  private portraitWriteUncertain(job: Job): boolean {
    return job.kind === "portrait-review" && Boolean(job.parameters.officialUploadPending || !job.parameters.officialPortraitReceipt &&
      (job.parameters.officialPortraitAttempt || job.platformTaskId?.startsWith("official-portrait-pending:")));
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
      const uncertain = this.portraitWriteUncertain(job);
      this.updatePortraitReviewState(job.portraitId, uncertain ? "needs-human" : "local", uncertain
        ? "本地审核已停止，但原官方上传或注册回执待核实；保留原素材与提交记录，不会重新注册"
        : "本地审核任务已取消；不会发送新的上传或注册请求");
    }
    this.addJobEvent(id, "warning", "JOB_CANCELLED", "任务已在本地取消");
    return updated;
  }

  resumeJob(id: string): Job {
    return this.localPreparationTransaction(() => this.resumeJobLocked(id));
  }

  private resumeJobLocked(id: string): Job {
    const job = this.getJob(id);
    if (!["needs-human", "needs-login", "failed"].includes(job.status)) {
      throw new AppError("JOB_NOT_RESUMABLE", `任务当前状态不可恢复：${job.status}`);
    }
    const recovery = portraitReviewRecovery(job);
    if (recovery === "upload-unconfirmed" || recovery === "registration-unconfirmed") {
      throw new AppError(recovery === "upload-unconfirmed" ? "OFFICIAL_UPLOAD_UNKNOWN" : "OFFICIAL_PORTRAIT_SUBMISSION_UNKNOWN", portraitReviewRecoveryMessage(job));
    }
    const queryOnly = recovery === "query-only";
    const updated = this.updateJob(id, {
      status: queryOnly ? "running" : "queued",
      automationStage: queryOnly ? "monitoring" : "queued",
      recoveryState: "none",
      nextRetryAt: null,
      errorCode: null,
      errorMessage: null,
      requiresHumanReason: null,
      retryCount: job.retryCount + 1,
      ...(queryOnly ? { progressLabel: "正在只读核对原人像审核编号；未重新上传或注册", completedAt: null } : {}),
    });
    this.addJobEvent(id, "info", "JOB_RESUMED", queryOnly ? "恢复原人像审核查询；未进入上传或注册队列" : "人工处理完成，任务已重新加入队列");
    return updated;
  }

  updatePortraitReviewState(id: string, platformStatus: PortraitAsset["platformStatus"], reviewNote: string): PortraitAsset {
    this.getPortrait(id);
    this.database.db.prepare("UPDATE portrait_assets SET platform_status = ?, review_note = ?, updated_at = ? WHERE id = ?")
      .run(platformStatus, reviewNote, now(), id);
    return this.getPortrait(id);
  }

  approvePortraitFromPlatform(id: string, portrait: PlatformPortrait, reviewNote: string, approvedSha256?: string): PortraitAsset {
    const local = this.getPortrait(id);
    const sha256 = approvedSha256 ?? hashFile(local.filePath);
    if (!/^[a-f0-9]{64}$/.test(sha256)) throw new AppError("OFFICIAL_PORTRAIT_CONTENT_INVALID", "审核通过的原素材指纹缺失，未关联授权");
    this.syncPlatformPortraits([portrait], portrait.workspaceId, false, { linkLocalByName: false });
    this.database.db.prepare(`UPDATE portrait_assets
      SET platform_status = 'approved', platform_asset_id = ?, review_note = ?, updated_at = ?
      WHERE id = ?`)
      .run(portrait.platformAssetId, reviewNote, now(), id);
    this.database.db.prepare(`INSERT INTO settings(key,value_json,updated_at) VALUES(?,?,?)
      ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at`)
      .run(`portrait_approved_content_v1:${id}`, JSON.stringify({ sha256, assetId: portrait.platformAssetId, portraitId: portrait.officialPortraitId ?? null }), now());
    return this.getPortrait(id);
  }

  async downloadJob(id: string, destination: string, clipMarkersMs?: number[], assertResultCurrent?: () => void): Promise<Job> {
    const job = this.getJob(id);
    if (job.status !== "completed") throw new AppError("JOB_NOT_COMPLETE", "任务尚未完成");
    const exportPath = path.resolve(destination);
    fs.mkdirSync(path.dirname(exportPath), { recursive: true });
    let current = job;
    const exact = isOfficialGeneration(job.parameters);
    const originalOutputUrl = exact ? job.outputUrl : canonicalPlatformOutputUrl(job.outputUrl);
    const cachedPreview = !exact && Boolean(job.outputPath && isPlatformPreviewOutputUrl(job.outputUrl));
    const mediaKind = job.parameters.mode === "image-generation" ? "image" : "video";
    let expectedOutputUrl = job.outputUrl;
    const assertCurrent = () => {
      assertResultCurrent?.();
      const current = this.getJob(id);
      if (current.status !== "completed" || current.projectId !== job.projectId || current.platformTaskId !== job.platformTaskId
        || current.outputUrl !== expectedOutputUrl || JSON.stringify(current.parameters) !== JSON.stringify(job.parameters)) {
        throw new AppError("DOWNLOAD_SOURCE_CHANGED", "下载期间原任务或原片地址发生变化；未导出旧文件，请重新同步核对");
      }
    };
    let sourcePath = !cachedPreview && job.outputPath && await validLocalOriginal(job.outputPath, mediaKind) ? job.outputPath : null;
    assertCurrent();
    if (!sourcePath && originalOutputUrl) {
      const managedPath = await downloadManagedOriginal(originalOutputUrl, mediaKind, this.paths.outputsDir, assertCurrent, exact);
      try { assertCurrent(); current = this.updateJob(id, { outputUrl: originalOutputUrl, outputPath: managedPath }); }
      catch (error) { fs.rmSync(managedPath, { force: true }); throw error; }
      expectedOutputUrl = originalOutputUrl;
      sourcePath = managedPath;
    }
    if (!sourcePath) {
      throw new AppError("OUTPUT_NOT_FOUND", "任务没有可下载的输出");
    }
    const times = clipMarkersMs ?? this.listResults(job.projectId ?? undefined).find(result => result.jobId === id)?.clipMarkersMs;
    assertCurrent();
    if (times?.length) await exportMarkedClip(sourcePath, exportPath, times, assertCurrent);
    else if (!samePath(sourcePath, exportPath)) await exportOriginalCopy(sourcePath, exportPath, assertCurrent);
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
