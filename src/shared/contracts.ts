export type ProjectMode = "text-to-video" | "image-to-video" | "reference-to-video" | "first-last-frame" | "image-generation";
export type VideoFormat = "mp4" | "mov";
export type ImageBackground = "default" | "auto" | "opaque" | "transparent";
export type ImageOutputFormat = "default" | "png" | "gif";
export interface GenerationOptions {
  /** Image-only. Omitted/default preserves the model's original default. */
  imageBackground?: ImageBackground;
  /** Image-only; never stored in or sent as the video-format control. */
  imageOutputFormat?: ImageOutputFormat;
  autoPortraitAudit?: boolean;
  promptOptimizer?: boolean;
  draftMode?: boolean;
  smartBalance?: boolean;
  /** 官网灵感分类 → 选项显示名称；每个分类最多一个选项。 */
  inspiration?: Record<string, string>;
}

export interface GenerationCapabilities {
  source?: "official-mcp";
  checkedAt?: string;
  mode?: ProjectMode;
  models: Array<{
    name: string;
    modelVariant?: string;
    unavailableReason?: string;
    /** Local image upload limitation; existing cloud references may still work. */
    localReferenceIssue?: string;
    /** Exact image-model limits read from the official catalog, not upload approval. */
    imageConstraints?: ImageGenerationConstraints;
    autoPortraitAudit: boolean;
    promptOptimizer: boolean;
    draftMode: boolean;
    smartBalance: boolean;
    inspiration: boolean;
    /** Field-level transport evidence, not approval of a complete generation.
     * Never applies a default or replaces a saved user setting. */
    optionTransmission?: Record<"networkEnabled" | "smartBalance", {
      on: "request-field" | "verified-field" | "declared-default" | "fixed-off" | "unconfirmed";
      off: "request-field" | "verified-field" | "declared-default" | "fixed-off" | "unconfirmed";
    }>;
  }>;
  inspirations: Record<string, string[]>;
}
export interface ImageGenerationConstraints {
  maxReferences: number;
  maxFileSizeMB: number | null;
  formats: string[];
  shortSide?: [number | null, number | null];
  longSide?: [number | null, number | null];
  minAspectRatio?: number;
  maxAspectRatio?: number;
  aspectRatios: string[];
  resolutions: string[];
  backgrounds: string[];
}
export interface WebComposerInspection {
  projectId: string;
  sessionId: string;
  presentation: "unchanged" | "revealed";
  checkedAt: string;
}
export type ReferenceRole = "first-frame" | "last-frame" | "character" | "scene" | "product" | "style" | "motion" | "other";
export type ProjectStatus = "draft" | "ready" | "archived";
export type JobKind = "generation" | "portrait-review";
export type JobAutomationStage =
  | "queued"
  | "preparing"
  | "authorizing"
  | "submitting"
  | "submitted"
  | "monitoring"
  | "recovering"
  | "attention"
  | "completed"
  | "failed"
  | "cancelled";
export type JobRecoveryState = "none" | "scheduled" | "recovering" | "manual" | "exhausted";
export type JobStatus =
  | "draft"
  | "queued"
  | "submitting"
  | "running"
  | "completed"
  | "failed"
  | "needs-login"
  | "needs-human"
  | "cancelled";
export type PortraitStatus = "local" | "queued" | "reviewing" | "approved" | "rejected" | "needs-human";
export type PortraitGender = "" | "男" | "女" | "其他";
export type PortraitAgeGroup = "" | "儿童（0-12）" | "少年（13-18）" | "青年（19-35）" | "中年（36-55）" | "老年（55+）" | "其他";
export type PortraitEthnicity = "" | "东亚裔" | "东南亚裔" | "南亚裔" | "中亚裔" | "中东/北非" | "白人/西欧" | "白人/东欧" | "黑人/非洲" | "西语/拉丁裔" | "太平洋岛民" | "其他";
export type PortraitApplicationScope = "domestic" | "overseas" | "both";
export type SessionStatus = "unknown" | "logged-out" | "logged-in" | "needs-human";
export type PlatformWorkspaceKind = "personal" | "team";
export type ReferenceMediaKind = "image" | "video" | "audio";
export type PlatformPortraitMediaKind = "image" | "video" | "unknown";
export type PlatformPortraitOwnerType = "public" | "team" | "personal" | "unknown";

export interface MediaAnalysisCacheEntry {
  path: string;
  sha256: string;
  mimeType: string;
  mediaKind: ReferenceMediaKind;
  hit: boolean;
  containsPerson: boolean | null;
  checkedAt: string | null;
}

export interface PlatformWorkspace {
  id: string;
  name: string;
  kind: PlatformWorkspaceKind;
  description: string;
  available: boolean;
  isCurrent: boolean;
  sortOrder: number;
  lastSeenAt: string;
  /** Verified official owner, never inferred from a display name or local ID.
   * Private spaces also require the connection authorization's opaque SHA-256 scope. */
  officialIdentity?: { teamId: string; groupId: string; accountScope?: string };
}

export interface PlatformProject {
  id: string;
  workspaceId: string;
  name: string;
  shortId: string;
  remoteId: string;
  /** Exact team identity from the official directory, not a local workspace alias. */
  remoteTeamId?: string;
  /** Exact organization identity when provided by the official directory. */
  remoteGroupId?: string;
  homeUrl: string;
  available: boolean;
  isCurrent: boolean;
  sortOrder: number;
  lastSeenAt: string;
}

export interface PlatformConversation {
  id: string;
  projectId: string;
  title: string;
  updatedAt: string;
  isCurrent: boolean;
  isPinned?: boolean;
  pinnedAt?: string;
  source?: "official-mcp";
}

export interface ConversationHistoryMaterial {
  key: string;
  kind: ReferenceMediaKind;
  name: string;
  previewUrl: string | null;
  /** Original image only, for preview fallback; never a replacement upload. */
  originalUrl?: string | null;
  label: string;
  /** Exact official identities, never extracted from a URL or filename. */
  officialMaterialId?: number;
  officialPortraitId?: string;
}

/** Immutable history source. Website events and Pro-local accepted tasks have
 * distinct identities; a local task ID is never a fabricated official event. */
export interface ConversationHistorySource {
  remoteProjectId: string;
  sessionId: string;
  eventId: string;
  /** Main-process immutable registry identity for pure-MCP re-editing. */
  bindingId?: string;
  /** MCP tasks need not have a website event. This is a local identity only. */
  localJobId?: string;
  /** Original generated asset read from material_detail. It need not expose
   * an event/session; only a main-process binding can authorize this source. */
  resultMaterialId?: number;
  prompt: string;
  materials: ConversationHistoryMaterial[];
  /** Explicit edited draft order. Omitted means reuse all original cloud materials. */
  materialOrder?: string[];
  /** Explicit same-project copy. Original website event identity stays intact;
   * only the main-process registry can authorize a different MCP destination. */
  reuseTarget?: { remoteProjectId: string; sessionId: string };
  /** Read-side draft only; selecting a verified MCP target clears this seal. */
  needsTargetSelection?: true;
}

export interface WebsiteConversationDirectory {
  items: PlatformConversation[];
  checkedAt: string;
  complete: boolean;
  warning: string;
}

/** Public read-side login result only; never exposes website account IDs or credentials. */
export interface WebsiteHistoryStatus {
  state: "authenticated" | "login-required" | "unknown";
  checkedAt: string;
}

export interface ConversationHistoryEntry {
  mediaKind?: "video" | "image";
  officialTaskId?: number;
  eventId: string;
  prompt: string;
  status: "completed" | "running" | "failed" | "unknown";
  createdAt: string;
  previewUrl: string | null;
  outputUrl: string | null;
  settings: Partial<ProjectInput>;
  source: ConversationHistorySource;
  editUnavailableReason: string;
  /** Missing legacy switches require explicit review, not a disabled editor. */
  editWarnings?: string[];
}

export interface ConversationHistoryPage {
  sessionId: string;
  entries: ConversationHistoryEntry[];
  beforeEventId: string | null;
  hasMore: boolean;
}

export interface PlatformCatalogSnapshot {
  workspaces: PlatformWorkspace[];
  projects: PlatformProject[];
  currentWorkspaceId: string;
  currentProjectId: string;
  customerOptions: string[];
  creationTypeOptions: string[];
  syncedAt: string;
  /** Official directory sync is distinct from a website chat-list sync. */
  officialDirectory?: { checkedAt: string; complete: boolean };
}

export interface PlatformProjectCreateInput {
  workspaceId: string;
  name: string;
  customer: string;
  creationType: string;
  /** Stable retry identity for one explicit creation intent. */
  requestId?: string;
}

export interface PlatformProjectBinding {
  workspace: PlatformWorkspace;
  project: PlatformProject;
  generationUrl: string;
}

/** Durable local workbench/cache transition, never a platform receipt. */
export interface StudioHandoff {
  id: string;
  sequence: number;
  kind: "plan" | "submission" | "restore";
  backupId: string;
  restoredBackupId?: string;
  count?: number;
}
export interface StudioHandoffPage { items: StudioHandoff[]; head: number }
export interface ProjectUpdateGuard { studioHandoffId: string | null }

export interface Project extends GenerationOptions {
  /** Internal plan provenance. Ordinary draft patches cannot opt in. */
  generationExecution?: GenerationExecutionPolicy;
  studioHandoff?: StudioHandoff | null;
  historySource?: ConversationHistorySource | null;
  id: string;
  name: string;
  description: string;
  prompt: string;
  modelName: string;
  platformUrl: string;
  platformWorkspaceId: string;
  platformProjectId: string;
  mode: ProjectMode;
  aspectRatio: string;
  duration: number;
  resolution: string;
  audioEnabled: boolean;
  videoFormat: VideoFormat;
  networkEnabled: boolean;
  portraitIds: string[];
  materialOrder: string[];
  status: ProjectStatus;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectInput extends GenerationOptions {
  historySource?: ConversationHistorySource | null;
  name: string;
  description?: string;
  prompt?: string;
  modelName?: string;
  platformUrl?: string;
  platformWorkspaceId?: string;
  platformProjectId?: string;
  mode?: ProjectMode;
  aspectRatio?: string;
  duration?: number;
  resolution?: string;
  audioEnabled?: boolean;
  videoFormat?: VideoFormat;
  networkEnabled?: boolean;
  portraitIds?: string[];
  materialOrder?: string[];
}

export interface DirectorFileMaterialInput {
  kind: "file";
  path: string;
  role?: ReferenceRole;
  containsPerson?: boolean;
  authorizeAsPortrait?: boolean;
  /** Confirmed subject type; original animation keeps its own identity and never enters the real-person library. */
  characterType?: "original-animation" | "real-person" | "unknown";
  personCheck?: {
    verdict: "person" | "no-person" | "uncertain";
    confidence?: number;
    summary: string;
    inspectedFrames?: number;
    inspectionComplete?: boolean;
  };
}

export interface DirectorPlatformPortraitMaterialInput {
  kind: "platform-portrait";
  portraitId: string;
}

export type DirectorMaterialInput = DirectorFileMaterialInput | DirectorPlatformPortraitMaterialInput;

/** Explicitly approved execution ownership; never inferred for legacy jobs. */
export interface GenerationExecutionPolicy {
  conversationScope: "pro-local";
  webCompatibility: "new-owned-session";
}

export interface DirectorManifest {
  version: 1;
  projectId: string;
  prompt: string;
  count: number;
  replaceMaterials: boolean;
  execution?: GenerationExecutionPolicy;
  settings?: GenerationOptions & {
    name?: string;
    description?: string;
    modelName?: string;
    mode?: ProjectMode;
    aspectRatio?: string;
    duration?: number;
    resolution?: string;
    audioEnabled?: boolean;
    videoFormat?: VideoFormat;
    networkEnabled?: boolean;
  };
  materials: DirectorMaterialInput[];
}

export type DirectorAuthorizationState = "not-needed" | "required" | "queued" | "reviewing" | "approved" | "needs-human" | "rejected";

export interface DirectorPreparedMaterial {
  index: number;
  kind: DirectorMaterialInput["kind"];
  sourcePath: string | null;
  referenceId: string | null;
  platformPortraitId: string | null;
  role: ReferenceRole | null;
  containsPerson: boolean | null;
  authorizationState: DirectorAuthorizationState;
  authorizationJobId: string | null;
}

export interface DirectorRunValidation {
  manifest: DirectorManifest;
  project: Project;
  materialCount: number;
  authorizationCount: number;
  estimatedGenerationTasks: number;
}

export interface DirectorRunPreparation extends DirectorRunValidation {
  materials: DirectorPreparedMaterial[];
  authorizationReferenceIds: string[];
  preview: SubmissionPreview;
}

export interface DirectorRunRequest {
  manifestPath: string;
  count?: number;
  timeoutMs?: number;
  requestId: string;
  confirm: boolean;
}

export interface GenerationBatch {
  batchId: string;
  count: number;
  jobs: Job[];
  deduplicated: boolean;
}

export interface ResultReuseInput extends GenerationOptions {
  /** One explicit result reuse action; retrying it must not create another batch. */
  requestId?: string;
  /** Result editor: exact selected order; [] explicitly means no references. */
  referenceIds?: string[];
  /** Exact material/prompt association explicitly reviewed by the editor user. */
  referenceReview?: string;
  /** Explicit generation destination; omission preserves the original target. */
  targetProjectId?: string;
  targetPlatformUrl?: string;
  prompt: string;
  modelName: string;
  mode: ProjectMode;
  aspectRatio: string;
  duration: number;
  resolution: string;
  audioEnabled: boolean;
  videoFormat: VideoFormat;
  networkEnabled: boolean;
  count: number;
}

/** Confirmed subject type for director materials; original animation never enters the real-person library. */
export type ReferenceCharacterType = "original-animation" | "real-person" | "unknown";

export interface ReferenceAsset {
  videoAuthorization?: import("./video-reference-authorization").VideoReferenceAuthorization;
  /** Host-proven original-result copy. Never inferred from a filename. */
  resultEditOriginal?: { resultId: string; identity: string };
  id: string;
  projectId: string;
  sourceSharedMediaId: string | null;
  name: string;
  filePath: string;
  mimeType: string;
  fileSize: number;
  position: number;
  role: ReferenceRole;
  sha256: string;
  characterType?: ReferenceCharacterType;
  createdAt: string;
}

export interface SharedMediaAsset {
  id: string;
  name: string;
  filePath: string;
  mimeType: string;
  mediaKind: ReferenceMediaKind;
  fileSize: number;
  sha256: string;
  createdAt: string;
  updatedAt: string;
}

export interface PortraitAsset {
  id: string;
  name: string;
  displayName: string;
  filePath: string;
  mimeType: string;
  consentConfirmed: boolean;
  gender: PortraitGender;
  ageGroup: PortraitAgeGroup;
  ethnicity: PortraitEthnicity;
  applicationScope: PortraitApplicationScope;
  platformStatus: PortraitStatus;
  reviewNote: string;
  platformAssetId: string | null;
  sourceReferenceId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PlatformPortrait {
  id: string;
  /** Only a real portrait_id read from the platform response; never a filename-derived identity. */
  officialPortraitId?: string;
  displayName: string;
  previewUrl: string;
  platformAssetId: string;
  workspaceId: string;
  ownerType: PlatformPortraitOwnerType;
  mediaKind: PlatformPortraitMediaKind;
  sortOrder: number;
  deleteSortOrder: number | null;
  canDelete: boolean;
  available: boolean;
  lastSeenAt: string;
}

export interface PublicPortraitPageInput { afterPortraitId?: string; keyword?: string }
export interface PublicPortraitPage {
  portraits: PlatformPortrait[];
  total: number;
  hasMore: boolean;
  nextCursor: string | null;
}

export type PlatformResultSource = "personal" | "project";
export type PlatformResultMediaKind = "video" | "image";

export interface PlatformResult {
  id: string;
  projectId: string;
  platformProjectId: string;
  platformTaskId: string;
  jobId: string | null;
  /** Confirmed official material identity, never inferred from its CDN filename. */
  officialMaterial?: { materialId: number; remoteProjectId: string; sessionId?: string; timestampSource?: "server" | "first-seen" | "local-job";
    /** Small display-only projection of the official creation snapshot, not reusable generation settings. */
    videoQuality?: { draft?: boolean; resolution?: string } };
  source: PlatformResultSource;
  mediaKind: PlatformResultMediaKind;
  name: string;
  prompt: string;
  outputUrl: string | null;
  previewUrl: string | null;
  outputPath: string | null;
  marked: boolean;
  /** Last confirmed website favorite; undefined means not read, never "unfavorite". Local marked stays independent. */
  platformMarked?: boolean;
  /** Source playback timestamps in milliseconds, exported as Adobe XMP clip markers. */
  clipMarkersMs?: number[];
  available: boolean;
  createdAt: string;
  lastSeenAt: string;
  parameters?: Record<string, unknown>;
  references?: ReferenceAsset[];
}

export interface ResultHistoryEditPreview {
  selectionId: string;
  entry: ConversationHistoryEntry;
}

export interface PlatformPortraitDeleteResult {
  requestedIds: string[];
  /** Local ids confirmed absent from Heart after this operation. */
  deletedIds: string[];
  /** Subset already gone remotely that only needed stale local cache cleanup. */
  alreadyAbsentIds: string[];
  failed?: {
    id: string;
    displayName: string;
    message: string;
  };
}

export type PlatformAutomationPhase = "idle" | "queued" | "running";

export interface PlatformAutomationState {
  phase: PlatformAutomationPhase;
  label: string;
  detail: string;
  pendingCount: number;
  current: number | null;
  total: number | null;
  startedAt: string | null;
}

export interface PlatformPortraitDeleteProgress {
  status: "queued" | "deleting" | "deleted" | "failed" | "completed";
  requestedIds: string[];
  deletedIds: string[];
  currentId: string | null;
  currentName: string | null;
  current: number;
  total: number;
  message: string;
}

/** One task from the signed-in Heart account's own task list. The panel reads
 * the same list for every surface, so results started outside Pro appear too. */
export type AccountGenerationTaskState = "running" | "succeeded" | "failed" | "ended";

export interface AccountGenerationTask {
  id: string;
  name: string;
  typeName: string;
  projectId: string;
  projectName: string;
  createdAt: string;
  /** Official percentage when the task list reports one. */
  progress: number | null;
  canceled: boolean;
  state: AccountGenerationTaskState;
}

export type AccountGenerationProgressPhase = "idle" | "loading" | "ready" | "login-required" | "unavailable";

/** Per-project wave state inside the signed-in account's task list. Each
 * project wave opens when that project has a running task and closes as soon
 * as all running tasks for that project leave the running list. */
export interface AccountGenerationProjectWave {
  runningCount: number;
  waveStartedAt: string | null;
  waveCompletedAt: string | null;
}

/** Account-wide generation progress. Each wave starts when the list first has
 * a running task and completes when every running task leaves the list. */
export interface AccountGenerationProgress {
  phase: AccountGenerationProgressPhase;
  message: string;
  updatedAt: string | null;
  tasks: AccountGenerationTask[];
  runningCount: number;
  succeededCount: number;
  failedCount: number;
  waveStartedAt: string | null;
  waveCompletedAt: string | null;
  projectWaves: Record<string, AccountGenerationProjectWave>;
}

export interface PortraitMetadataInput {
  displayName?: string;
  gender?: PortraitGender;
  ageGroup?: PortraitAgeGroup;
  ethnicity?: PortraitEthnicity;
  applicationScope?: PortraitApplicationScope;
}

export type JobOrigin = "ai-director" | "workbench" | "reuse-edit" | "automation" | "portrait-review" | "draft-upgrade" | "unknown";
export type JobGenerationMethod = ProjectMode | "text-to-image" | "image-to-image" | "portrait-review" | "draft-upgrade" | "unknown";
/** Display-only projection of this job's frozen snapshot, never execution authority. */
export interface JobPresentation {
  category: "image" | "video" | "portrait-review" | "draft-upgrade" | "unknown";
  method: JobGenerationMethod;
  origin: JobOrigin;
  modelName: string | null;
  /** Display-only link to the original draft. No actor, engine or request body. */
  draftUpgrade?: { sourceTaskId: number; resolution: "1080p" | "4k"; remoteProjectId: string };
}

export interface Job {
  id: string;
  kind: JobKind;
  projectId: string | null;
  portraitId: string | null;
  status: JobStatus;
  platformTaskId: string | null;
  platformExecutionId: string | null;
  progress: number | null;
  progressLabel: string;
  lastCheckedAt: string | null;
  promptSnapshot: string;
  parameters: Record<string, unknown>;
  /** Also present in lightweight dashboard rows; excludes prompts and private execution objects. */
  presentation?: JobPresentation;
  references: ReferenceAsset[];
  outputPath: string | null;
  outputUrl: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  requiresHumanReason: string | null;
  retryCount: number;
  automationStage: JobAutomationStage;
  recoveryState: JobRecoveryState;
  nextRetryAt: string | null;
  lastRecoveryCode: string | null;
  createdAt: string;
  submittedAt: string | null;
  completedAt: string | null;
  updatedAt: string;
}

export interface JobDeleteResult {
  requestedIds: string[];
  removedIds: string[];
  skipped: Array<{ id: string; status: JobStatus }>;
}

export interface JobEvent {
  id: number;
  jobId: string;
  level: "info" | "warning" | "error";
  code: string;
  message: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface SessionState {
  status: SessionStatus;
  /** MCP authorization is independent of the optional, manual website view. */
  source?: "official-mcp";
  url: string;
  accountLabel?: string;
  reason?: string;
  checkedAt: string;
}

export interface DashboardSnapshot {
  generationProjectId?: string;
  projects: Project[];
  jobs: Job[];
  portraits: PortraitAsset[];
  platformPortraits: PlatformPortrait[];
  platformPortraitCount?: number;
  sharedMedia: SharedMediaAsset[];
  results: PlatformResult[];
  platformCatalog: PlatformCatalogSnapshot;
  platformAutomation: PlatformAutomationState;
  session: SessionState;
}

export interface SubmissionPreview {
  project: Project;
  references: ReferenceAsset[];
  orderedLabels: string[];
  selectedPortraits: PlatformPortrait[];
  warnings: string[];
  ready: boolean;
}

export interface ManualSubmissionPreview extends SubmissionPreview {
  /** Main-process digest of generation-effective fields, not a draft timestamp. */
  snapshotDigest: string;
}
export interface ManualGenerationRequest {
  /** One explicit human submission intent; retained across IPC loss/restart. */
  requestId: string;
  snapshotDigest: string;
}
export type ManualSubmissionState = { state: "not-found" | "abandoned" } | { state: "queued"; batch: GenerationBatch };

export interface PlatformViewBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface HumanCheckpoint {
  reason: "login" | "captcha" | "identity" | "payment" | "approval" | "page-changed" | "unknown";
  message: string;
}

export interface CliEnvelope<T = unknown> {
  ok: boolean;
  command: string;
  data?: T;
  error?: {
    code: string;
    message: string;
    details?: unknown;
  };
  timestamp: string;
}

export type AppUpdateStatus = "idle" | "checking" | "available" | "not-available" | "downloading" | "downloaded" | "installing" | "error" | "unsupported";

export interface AppUpdateState {
  status: AppUpdateStatus;
  currentVersion: string;
  installMode?: "automatic" | "manual";
  releaseUrl?: string;
  availableVersion?: string;
  progress?: number;
  message?: string;
}

export type CodexExtensionInstallState = "not-installed" | "installed" | "update-available" | "conflict" | "source-missing" | "disabled";

export interface DshExtensionStatus {
  state: CodexExtensionInstallState;
  available: boolean;
  currentVersion: string;
  installedVersion: string | null;
  dshHome: string;
  skillPath: string;
  configPath: string;
  launcherPath: string | null;
  mcpConfigured: boolean;
  mcpServerName: string;
  message: string;
}

export interface CodexExtensionStatus {
  state: CodexExtensionInstallState;
  available: boolean;
  installed: boolean;
  needsUpdate: boolean;
  conflict: boolean;
  currentVersion: string;
  installedVersion: string | null;
  codexHome: string;
  skillPath: string;
  launcherPath: string | null;
  mcpConfigured: boolean;
  mcpServerName: string;
  message: string;
}

export interface CodexExtensionInstallResult extends CodexExtensionStatus {
  backupPath: string | null;
}

export interface TypeSafeSettingsStatus {
  configured: boolean;
  source: "app" | "environment" | "none";
  maskedKey: string | null;
  secureStorageAvailable: boolean;
  model: "jev-latest";
}

export interface TypeSafeConnectionResult extends TypeSafeSettingsStatus {
  connected: boolean;
  latencyMs: number;
  jevAvailable: boolean;
  availableModelCount: number;
}

/** Diagnostic constants only. No schema paths, user-defined keys, values or
 * upstream/compiler error messages may cross the main/renderer boundary. */
export interface OfficialRequestProjectionIssue {
  reason: "invalid-schema" | "unsupported-dialect" | "unsupported-keyword" | "unsupported-format"
    | "unsupported-reference" | "reference-cycle" | "resource-limit" | "opaque-property"
    | "conflicting-declaration" | "unsatisfiable-root";
  keyword?: "pattern" | "patternProperties" | "$anchor" | "$dynamicAnchor" | "$dynamicRef"
    | "$recursiveAnchor" | "$recursiveRef" | "$vocabulary" | "$async";
  /** Fixed public request fields only; never an arbitrary upstream key/path. */
  field?: "model_variant" | "prompt" | "aspect" | "duration" | "resolution" | "generateAudio" | "is_draft"
    | "image" | "video" | "audio" | "firstFrame" | "tailFrame" | "auto_portrait_audit" | "web_search"
    | "output_format" | "background_color" | "image_generation_numbers" | "prompt_optimizer" | "enhance_video_hd";
  construct?: "conditional" | "allOf-scope" | "tuple-scope" | "anyOf-cardinality" | "oneOf-cardinality"
    | "anyOf-branches" | "oneOf-branches";
}

export interface OfficialMcpContractInspection {
  checkedAt: string;
  projectId: string;
  sessionId: string;
  /** Top-level field declarations only; NOT model/value support or permission. */
  declaredFields: Array<"auto_portrait_audit" | "web_search" | "output_format" | "prompt_optimizer" | "enhance_video_hd" | "is_draft">;
  /** Same bounded unconditional field projection used by planning; never a
   * support/preflight verdict. Absent only for legacy observations. */
  requestProjection?: { status: "resolved"; declaredFields: OfficialMcpContractInspection["declaredFields"] }
    | { status: "unresolved"; issue?: OfficialRequestProjectionIssue };
  /** Read-only occurrences of fixed public names in reachable schema positions.
   * Locations are categories, NEVER paths, values, support or mapping verdicts. */
  declarationSurvey?: { status: "inspected"; fields: Array<{
    field: OfficialMcpContractInspection["declaredFields"][number] | "tools";
    locations: Array<"root" | "nested" | "branch" | "negated">;
  }> } | { status: "unresolved"; issue: OfficialRequestProjectionIssue };
  /** Optional read-only model observation, NOT a submission approval or preflight. */
  model?: {
    localProjectId: string;
    modelName: string;
    mode: Project["mode"];
    modelVariant: string | null;
    unavailableReason?: string;
    features: Array<{
      field: OfficialMcpContractInspection["declaredFields"][number];
      supported: boolean | null;
      defaultValue?: boolean | string;
      options?: string[];
    }>;
  };
}

/** Read-only identity projection. Never contains an opaque context reference,
 * OAuth data, upstream metadata or an actionable replacement binding. */
export interface OfficialMcpContextMismatch {
  checkedAt: string;
  stage: "check" | "restore" | "adopt";
  expected: { projectId: string; sessionId: string; mode: string | null };
  actual: { projectId: string; sessionId: string; mode: string | null } | null;
  differences: Array<"project" | "session" | "mode" | "missing">;
}

export interface OfficialRuntimeSetup {
  phase: "checking" | "downloading" | "verifying" | "ready" | "failed";
  downloadedBytes?: number;
  totalBytes?: number;
  message?: string;
}

export interface OfficialMcpStatus {
  connected: boolean;
  connecting: boolean;
  enabled: boolean;
  secureStorageAvailable: boolean;
  runtimeAvailable: boolean;
  runtimeSetup?: OfficialRuntimeSetup;
  busy: boolean;
  accountLabel: string;
  projectName: string;
  remoteProjectId: string;
  sessionId: string;
  lastRoute: string;
  contractInspection?: OfficialMcpContractInspection;
  contextMismatch?: OfficialMcpContextMismatch;
  /** Last read result for this exact local project/source, never a claim that
   * another project's cache is complete or a remote history read succeeded. */
  resultLibrarySync?: { projectId: string; source: PlatformResultSource; state: "complete" | "partial" | "local-only"; message: string };
}

/** Explicit, ephemeral metadata discovery. Not a platform-wide registry,
 * supported-route declaration, permission grant or executable API handle. */
export interface OfficialMcpCapabilityCatalog {
  checkedAt: string;
  expiresAt: string;
  projectId: string;
  sessionId: string;
  items: Array<{ selectionId: string; apiCode: string }>;
}
/** MCP protocol tools/list, distinct from blue_list_apis. This is a bounded
 * metadata report, never an execution grant or a callable tool handle. */
export interface OfficialMcpToolCatalog {
  checkedAt: string;
  projectId: string;
  sessionId: string;
  items: Array<{ name: string; inputProjection: OfficialMcpCapabilityContract["requestProjection"];
    navigationDeclarations: { request: OfficialMcpNavigationDeclarationSurvey; response: OfficialMcpNavigationDeclarationSurvey } }>;
}
export interface OfficialMcpCapabilityContract {
  checkedAt: string;
  projectId: string;
  sessionId: string;
  apiCode: string;
  operation: "create" | "query" | "other";
  requestProjection: { status: "resolved"; fields: string[]; omittedFieldCount: number }
    | { status: "unresolved"; issue?: OfficialRequestProjectionIssue };
  mediaDeclarations?: { request: OfficialMcpMediaDeclarationSurvey; response: OfficialMcpMediaDeclarationSurvey };
  navigationDeclarations?: { request: OfficialMcpNavigationDeclarationSurvey; response: OfficialMcpNavigationDeclarationSurvey };
}

/** Discovery only: literal sightings from a fixed directory/history/favorite
 * vocabulary, never validated paths, a support verdict or executable mappings.
 * Constraints, values, defaults, descriptions and examples are not evaluated. */
export type OfficialMcpNavigationDeclarationSurvey = { status: "inspected";
  fields: Extract<OfficialMcpMediaDeclarationSurvey, { status: "inspected" }>["fields"];
  omittedFieldCount: number;
  incompleteReasons: Array<"unresolved-reference" | "reference-cycle" | "reference-scope-not-interpreted"
    | "dynamic-properties-not-inspected" | "invalid-schema-shape">;
} | { status: "not-declared" } | { status: "unresolved" };

/** Fixed public schema paths only, not values, defaults or a support verdict.
 * `types` lists explicit observations, not their effective intersection. */
export type OfficialMcpMediaDeclarationSurvey = { status: "inspected"; fields: Array<{
  path: string; locations: Array<"root" | "nested" | "branch" | "negated">;
  types: Array<"null" | "boolean" | "object" | "array" | "number" | "integer" | "string">;
  booleanSchemas: boolean[];
}> } | { status: "not-declared" } | { status: "unresolved"; issue?: OfficialRequestProjectionIssue };

export interface OfficialMcpContextRecoveryResult extends OfficialMcpStatus {
  contextRestored: boolean;
}

export interface OfficialMcpContextAdoptionResult extends OfficialMcpStatus {
  contextAdopted: boolean;
}

export interface OfficialMcpProject {
  contextRef: string;
  projectId: string;
  projectName: string;
  groupId: string;
  groupName: string;
  teamId: string;
  teamName: string;
  spaceType: string;
}

export interface OfficialMcpProjectPage {
  items: OfficialMcpProject[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
}

export interface XinyingApi {
  websiteHistory: {
    status(): Promise<WebsiteHistoryStatus>;
    conversations(catalogProjectId: string, force?: boolean): Promise<WebsiteConversationDirectory>;
    page(catalogProjectId: string, sessionId: string, beforeEventId?: string): Promise<ConversationHistoryPage>;
    reuse(localProjectId: string, sessionId: string, eventId: string, requireOriginalSession?: true): Promise<Project>;
    copy(projectId: string, sessionId: string, eventId: string, localProjectId?: string, acceptDefaults?: true): Promise<Project>;
  };
  backup: import("./managed-backup").ManagedBackupApi;
  lifecycle: import("./app-lifecycle").AppLifecycleApi;
  ai: import("./ai-contracts").AiApi;
  officialMcp: {
    status(): Promise<OfficialMcpStatus>;
    connect(): Promise<OfficialMcpStatus>;
    disconnect(): Promise<OfficialMcpStatus>;
    test(projectId?: string): Promise<OfficialMcpStatus>;
    capabilities(): Promise<OfficialMcpCapabilityCatalog>;
    inspectCapability(selectionId: string): Promise<OfficialMcpCapabilityContract>;
    toolCatalog(): Promise<OfficialMcpToolCatalog>;
    restoreContext(confirm: true): Promise<OfficialMcpContextRecoveryResult>;
    adoptContext(projectId: string, sessionId: string, confirm: true): Promise<OfficialMcpContextAdoptionResult>;
    configure(enabled: boolean): Promise<OfficialMcpStatus>;
    installRuntime(): Promise<OfficialMcpStatus>;
    createConversation(projectId: string): Promise<OfficialMcpStatus>;
    projects(query?: string, page?: number): Promise<OfficialMcpProjectPage>;
    createDirectoryConversation(contextRef: string): Promise<OfficialMcpStatus>;
    boundConversation(projectId: string, localProjectId?: string): Promise<PlatformConversation | null>;
  };
  generationCapabilities(mode?: ProjectMode): Promise<GenerationCapabilities>;
  generationModels: import("./generation-model-catalog").GenerationModelCatalogApi;
  homeCover: import("./home-cover").HomeCoverApi;
  inspectWebComposer(projectId: string, expectedPlatformUrl: string): Promise<WebComposerInspection>;
  dashboard(options?: { includeLibraries?: boolean }): Promise<DashboardSnapshot>;
  projects: {
    list(): Promise<Project[]>;
    create(input: ProjectInput): Promise<Project>;
    update(id: string, input: Partial<ProjectInput>, guard?: ProjectUpdateGuard): Promise<Project>;
    studioHandoffs(id: string, afterSequence: number): Promise<StudioHandoffPage>;
    remove(id: string): Promise<void>;
  };
  platformProjects: {
    select(projectId: string, localProjectId?: string): Promise<Project>;
    catalog(): Promise<PlatformCatalogSnapshot>;
    sync(): Promise<PlatformCatalogSnapshot>;
    conversations(projectId: string): Promise<PlatformConversation[]>;
    history(projectId: string, sessionId: string, beforeEventId?: string): Promise<ConversationHistoryPage>;
    localHistory(projectId: string, sessionId: string): Promise<ConversationHistoryPage>;
    open(projectId: string, conversationId?: string, localProjectId?: string): Promise<Project>;
    create(input: PlatformProjectCreateInput): Promise<Project>;
  };
  references: {
    list(projectId: string): Promise<ReferenceAsset[]>;
    pickAndAdd(projectId: string, single?: boolean): Promise<ReferenceAsset[]>;
    pickForHistory(projectId: string, single?: boolean): Promise<ReferenceAsset[] | null>;
    batchReplace(projectId: string): Promise<ReferenceAsset[]>;
    reorder(projectId: string, orderedIds: string[]): Promise<ReferenceAsset[]>;
    updateRole(id: string, role: ReferenceRole): Promise<ReferenceAsset>;
    replace(id: string): Promise<ReferenceAsset>;
    remove(id: string): Promise<void>;
    mediaUrl(filePath: string): string;
  };
  sharedMedia: {
    list(): Promise<SharedMediaAsset[]>;
    pickAndAdd(): Promise<SharedMediaAsset[]>;
    addToProject(projectId: string, id: string): Promise<ReferenceAsset[]>;
    removeFromProject(projectId: string, id: string): Promise<ReferenceAsset[]>;
    remove(id: string): Promise<void>;
  };
  portraits: {
    list(): Promise<PortraitAsset[]>;
    pickAndAdd(consentConfirmed: boolean): Promise<PortraitAsset[]>;
    update(id: string, input: PortraitMetadataInput): Promise<PortraitAsset>;
    submitReview(id: string, projectId?: string): Promise<Job>;
    authorizeReference(referenceId: string, projectId: string, consentConfirmed: boolean): Promise<Job>;
    remove(id: string): Promise<void>;
    platformList(projectId?: string): Promise<PlatformPortrait[]>;
    sync(projectId?: string): Promise<PlatformPortrait[]>;
    publicPage(projectId: string, input?: PublicPortraitPageInput): Promise<PublicPortraitPage>;
    deletePlatform(projectId: string, ids: string[]): Promise<PlatformPortraitDeleteResult>;
    onDeleteProgress(listener: (progress: PlatformPortraitDeleteProgress) => void): () => void;
  };
  jobs: {
    list(): Promise<Job[]>;
    preview(projectId: string): Promise<ManualSubmissionPreview>;
    submit(projectId: string, count: number, request: ManualGenerationRequest): Promise<Job | GenerationBatch>;
    submission(projectId: string, count: number, request: ManualGenerationRequest): Promise<ManualSubmissionState>;
    abandonSubmission(projectId: string, count: number, request: ManualGenerationRequest): Promise<ManualSubmissionState>;
    status(id: string): Promise<Job>;
    events(id: string): Promise<JobEvent[]>;
    diagnostics(id: string): Promise<import("./job-diagnostics").JobDiagnosticReport>;
    exportDiagnostics(id: string): Promise<{ saved: boolean }>;
    resume(id: string): Promise<Job>;
    cancel(id: string): Promise<Job>;
    refresh(ids?: string[]): Promise<Job[]>;
    refreshReceipts(ids: string[]): Promise<Job[]>;
    remove(id: string): Promise<JobDeleteResult>;
    removeMany(ids: string[]): Promise<JobDeleteResult>;
    download(id: string): Promise<Job | import("./download-feedback").DownloadCanceled>;
  };
  results: {
    upgradeDraft(input: import("./draft-upgrade").DraftUpgradeInput): Promise<Job | null>;
    list(projectId?: string): Promise<PlatformResult[]>;
    /** View only: personal results across local drafts of the same official conversation. */
    library(projectId: string): Promise<PlatformResult[]>;
    /** Read-only official-project view across all cached conversations/drafts. */
    projectLibrary(catalogProjectId: string): Promise<PlatformResult[]>;
    sync(projectId: string, source?: PlatformResultSource): Promise<PlatformResult[]>;
    mark(ids: string[], marked: boolean): Promise<PlatformResult[]>;
    setClipMarker(id: string, timeMs: number, enabled: boolean): Promise<number[]>;
    onVideoShortcut(listener: (key: "1" | "2") => void): () => void;
    download(id: string): Promise<PlatformResult | import("./download-feedback").DownloadCanceled>;
    batchDownload(ids: string[]): Promise<PlatformResult[] | import("./download-feedback").DownloadCanceled | import("./download-feedback").DownloadPartial>;
    reuse(id: string, input: ResultReuseInput): Promise<GenerationBatch>;
    prepareHistoryEdit(id: string): Promise<ResultHistoryEditPreview>;
    copyHistoryEdit(selectionId: string, acceptDefaults?: true): Promise<Project>;
    editReferences(id: string, requestId: string): Promise<ReferenceAsset[]>;
    importEditReferences(id: string, requestId: string, replace?: boolean): Promise<ReferenceAsset[]>;
    discardEditReferences(id: string, requestId: string): Promise<void>;
    reuseState(id: string, requestId: string): Promise<{ batch: GenerationBatch | null; pending: boolean }>;
  };
  generationProgress: {
    start(): Promise<AccountGenerationProgress>;
    stop(): Promise<void>;
    onChange(listener: (progress: AccountGenerationProgress) => void): () => void;
  };
  session: {
    status(): Promise<SessionState>;
    openLogin(): Promise<void>;
    onLoginCompleted(listener: () => void): () => void;
    openUrl(url: string): Promise<void>;
    showPlatform(): Promise<void>;
    reloadPlatform(): Promise<void>;
  };
  platformView: {
    setVisible(visible: boolean): Promise<void>;
    isVisible(): Promise<boolean>;
    setBounds(bounds: PlatformViewBounds): Promise<void>;
    onAutomationStateChange(listener: (state: PlatformAutomationState) => void): () => void;
  };
  updates: {
    state(): Promise<AppUpdateState>;
    check(): Promise<AppUpdateState>;
    download(): Promise<AppUpdateState>;
    install(): Promise<AppUpdateState>;
    onStateChange(listener: (state: AppUpdateState) => void): () => void;
  };
  dshExtension: {
    status(): Promise<DshExtensionStatus>;
    install(): Promise<DshExtensionStatus>;
    installMobile(): Promise<void>;
  };
  mobileAccess: {
    status: () => Promise<{ ready: boolean; origin: string; error: string | null }>;
    request: (apiPath: string, method?: string, bodyText?: string) => Promise<{ status: number; ok: boolean; body: string }>;
    clientBundle: () => Promise<string>;
  };
  codexExtension: {
    status(): Promise<CodexExtensionStatus>;
    install(replaceExisting?: boolean): Promise<CodexExtensionInstallResult>;
    openFolder(): Promise<string>;
  };
  typeSafe: {
    status(): Promise<TypeSafeSettingsStatus>;
    save(apiKey: string): Promise<TypeSafeConnectionResult>;
    clear(): Promise<TypeSafeSettingsStatus>;
    test(): Promise<TypeSafeConnectionResult>;
  };
  automation: {
    directorRun(input: DirectorRunRequest): Promise<unknown>;
  };
}

declare global {
  interface Window {
    xinying: XinyingApi;
  }
}
