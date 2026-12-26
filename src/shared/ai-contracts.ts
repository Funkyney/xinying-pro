export const AI_MODEL = "gpt-6.1-sol" as const;
export const AI_RUNTIME_VERSION = "0.172.0" as const;

export interface AiSettingsInput { baseUrl: string; apiKey?: string; api?: import("./ai-harness-contracts").AiApiProtocol; engineMode?: import("./ai-harness-contracts").AiEngineMode }
export interface AiPythonCacheStatus {
  supported: boolean; path: string | null; exists: boolean; token: string | null;
  bytes: number; files: number; directories: number; environments: number; staging: number;
}
export interface AiAttachmentStorageEntry {
  conversationId: string; messageId: string; title: string; createdAt: string;
  files: number; bytes: number; names: string[]; state: "available" | "recycled" | "unknown";
}
export interface AiAttachmentStoragePage { entries: AiAttachmentStorageEntry[]; nextBefore: number | null; unavailable: number }
export interface AiAttachmentStorageInspection extends AiAttachmentStorageEntry { path: string; token: string }
export interface AiStatus {
  configured: boolean;
  secureStorageAvailable: boolean;
  baseUrl: string;
  maskedKey: string;
  model: string;
  availableModels?: string[];
  /** Multi-model / multi-provider Harness extensions */
  apiProtocol?: import("./ai-harness-contracts").AiApiProtocol;
  activeProtocol?: Exclude<import("./ai-harness-contracts").AiApiProtocol, "auto">;
  engineMode?: import("./ai-harness-contracts").AiEngineMode;
  activeProviderId?: string | null;
  savedModels?: import("./ai-harness-contracts").AiSavedModelEntry[];
  discoveredModels?: import("./ai-harness-contracts").AiDiscoveredModel[];
  providers?: import("./ai-harness-contracts").AiProviderProfile[];
  runtimeVersion: string;
  runtimeAvailable: boolean;
  /** Engine process presence, not whether an AI operation is active. */
  running: boolean;
  /** Point-in-time local AI activity. Requery before a lifecycle action; this
   * is not a generation receipt, a quit permission or a replacement for drain. */
  operationInProgress: boolean;
  supportedEfforts: string[];
  modelVerified: boolean;
  verificationNote: string;
}
export type AiPermissionMode = "read-only" | "workspace-write" | "full-access";
export interface AiWorkspaceGrant {
  root: string;
  mode: AiPermissionMode;
  cloudAnalysis: boolean;
  platformUpload: boolean;
  /** Explicit unified consent from the composer, including auxiliary audio
   * analysis. Legacy full-access grants do not imply this additional consent. */
  automaticAnalysis?: boolean;
}
export interface AiConversation {
  id: string;
  title: string;
  projectId: string | null;
  /** Pinned per AI conversation. Never follows another page's session switch. */
  generationTarget?: AiGenerationTarget | null;
  targetRevision?: number;
  /** Only trusted human UI may change these; never loaded from chat/Skill text. */
  generationModels?: import("./ai-generation-models").AiGenerationModels;
  generationModelsRevision?: number;
  engineThreadId: string | null;
  workspace: AiWorkspaceGrant | null;
  /** undefined = automatic Seedance20; null = explicitly no Skill. */
  skillName?: string | null;
  draft: string;
  /** Server-owned identity of the last draft write, including identical text. Legacy rows may omit it. */
  draftVersion?: string;
  /** Local source references only; never raw file bytes or image data. */
  draftAttachments?: AiAttachment[];
  createdAt: string;
  updatedAt: string;
}
/** Sidebar metadata only: never loads drafts, paths, grants or private engine IDs. */
export interface AiConversationOrganization { groupId?: string | null; pinned?: boolean; status?: "none" | "working" | "done"; color?: "none" | "blue" | "green" | "amber" | "purple" | "red" }
export interface AiConversationGroup { id: string; name: string; pinned: boolean; count: number }
export type AiConversationGroupChange = { action: "create"; name: string } | { action: "update"; id: string; name?: string; pinned?: boolean } | { action: "remove"; id: string; confirm: true };
export type AiConversationSummary = Pick<AiConversation, "id" | "title" | "projectId" | "createdAt" | "updatedAt"> & AiConversationOrganization;
export interface AiConversationHistoryCursor { updatedAt: string; id: string; query: string; deleted?: true; pinned?: boolean; groupId?: string | null }
export interface AiConversationHistoryInput { query?: string; cursor?: AiConversationHistoryCursor; deleted?: boolean; groupId?: string | null }
export interface AiConversationHistoryPage { items: AiConversationSummary[]; nextCursor: AiConversationHistoryCursor | null; groups?: AiConversationGroup[] }
export interface AiConversationRemovalInput { ids: string[]; confirm: true }
export interface AiMessage {
  id: string;
  conversationId: string;
  role: "user" | "assistant";
  text: string;
  /** Exact local plan saved by this reply, not a paid submission receipt. */
  planDelivery?: { planId: string; revision: number; prompt: string };
  /** Explicit answer-only retry; never an authorization to replay agent actions. */
  replyRetryOf?: string;
  /** Host-only maintenance entry, never an instruction to replay user work. */
  operation?: "context-compaction" | "generation-delivery" | "quick-generation";
  /** App-owned quick mode journal, not model approval or a retry instruction. */
  quickGeneration?: import("./ai-quick-generation").AiQuickGenerationRecord;
  /** Host-projected original tasks/results, never parsed from model text. */
  generationDelivery?: AiChatGenerationDelivery;
  /** Exact original-image quick edit. Written only by the trusted host. */
  imageEdit?: import("./ai-image-edit").AiImageEditJournal;
  attachments?: AiAttachment[];
  /** Harness reasoning & tool call trace for transparent execution playback. */
  harness?: import("./ai-harness-contracts").AiHarnessMessageTrace;
  status: "streaming" | "completed" | "failed" | "interrupted";
  createdAt: string;
}
export interface AiAttachment {
  id: string;
  path: string;
  name: string;
  kind: "image" | "video" | "audio" | "document" | "text" | "directory";
  size: number;
  sourceVersion: string;
  /** Host-verified generated original. Used only to deduplicate draft imports. */
  generatedResult?: { submissionId: string; resultId: string };
  /** Owned by a saved message; never a renderer-supplied filesystem path. */
  archive?: { messageId: string; sha256: string; createdAt: string };
}
export interface AiChatGenerationDelivery {
  submissionId: string; revision: number; mediaKind: "image" | "video";
  status: "submitting" | "generating" | "completed" | "attention";
  jobs: Array<{ id: string; status: string; label: string; error?: string; errorCode?: string; officialTaskId?: number; canRefresh?: boolean;
    inspection?: import("./official-receipt-inspection").OfficialReceiptInspection;
    reverification?: import("./official-resolution-reverification").OfficialResolutionReverificationSummary }>;
  results: Array<{ id: string; name: string; mediaKind: "image" | "video"; createdAt?: string }>;
}
export interface AiChatGenerationResult {
  id: string; name: string; mediaKind: "image" | "video";
  previewUrl: string | null; canDownload: boolean;
  posterUrl?: string | null;
  /** Host-validated exact image original, loaded only on explicit detail view. */
  originalImageUrl?: string | null;
  canReedit?: boolean;
  reeditIssue?: string;
}
export interface AiChatGenerationEditSource {
  result: import("./contracts").PlatformResult;
  initial: import("./contracts").ResultReuseInput;
}
/** Host-owned generated media from this AI conversation, across all history pages. */
export interface AiConversationMediaCursor { messageId: string; resultId: string }
export interface AiConversationMediaInput { kind?: "all" | "image" | "video"; query?: string; cursor?: AiConversationMediaCursor }
export interface AiConversationMediaEntry {
  messageId: string; submissionId: string; resultId: string; name: string; mediaKind: "image" | "video"; createdAt: string;
  previewUrl: string | null; posterUrl?: string | null; canDownload: boolean; canReedit: boolean; issue?: string;
}
export interface AiConversationMediaPage {
  conversationId: string; items: AiConversationMediaEntry[]; nextCursor: AiConversationMediaCursor | null; total: number;
}
export interface AiConversationMessagesInput { messageId: string; direction: "around" | "before" | "after" }
export interface AiConversationMessagesPage {
  conversationId: string; messages: AiMessage[]; executions?: AiExecutionRecord[]; olderCursor: string | null; newerCursor: string | null;
}
/** Exact draft snapshot and permutation; never accepts paths or new metadata. */
export interface AiAttachmentOrder { expectedIds: string[]; attachmentIds: string[] }
/** Local catalog only. Paths/URLs and generation privileges are not exposed. */
export type AiProjectMediaKind = "workbench" | "result";
export interface AiProjectMediaSelection { kind: AiProjectMediaKind; id: string; token: string }
export interface AiProjectResultDownload { id: string; token: string }
export interface AiProjectMediaEntry {
  kind: AiProjectMediaKind; id: string; name: string; mediaKind: "image" | "video" | "audio";
  size: number | null; token: string | null; issue: string | null; createdAt: string;
  /** Explicit download only; not a URL, file identity, or cloud-analysis grant. */
  downloadToken?: string | null;
}
export interface AiProjectMediaPage {
  projectId: string; projectName: string; items: AiProjectMediaEntry[]; total: number; nextPage: number | null;
}
export interface AiAttachmentArchivePreview {
  source: "archive"; sha256: string; createdAt: string;
  image?: AiImagePreview; file?: AiFileText; media?: AiMediaInfo;
}
export interface AiSendInput { conversationId: string; text: string; attachmentIds?: string[]; effort?: string; skillName?: string | null; expectedGenerationModelsRevision?: number; planMode?: boolean; model?: string; providerId?: string }
export interface AiConversationDetail {
  conversation: AiConversation; messages: AiMessage[]; executions?: AiExecutionRecord[]; olderCursor?: string | null;
  generationPlan?: AiGenerationPlan | null; generationSubmission?: AiGenerationSubmission | null;
  /** Process-local IPC watermark, not a durable task or database revision. */
  eventSequence?: number;
  activity?: { stage: string; error: string };
  harnessState?: import("./ai-harness-contracts").AiHarnessState;
}
export type AiExecutionStageName = "prepare" | "engine" | "thread" | "archive" | "agent";
export interface AiTokenCounter { tokens: number | null; reportedRequests: number }
/** UTF-8 JSON bytes/counts, not token estimates. Never request text or identifiers. */
export interface AiRequestPayloadShape {
  bytes: number; instructionBytes: number; messageBytes: number; toolSchemaBytes: number;
  toolResultBytes: number; otherInputBytes: number; inputItems: number; imageParts: number;
  toolDefinitions: number; repeatedExactToolDefinitions: number;
}
export interface AiRequestPayloadTotals extends AiRequestPayloadShape { reportedRequests: number; maxRequestBytes: number }
/** Bounded local diagnostics; never contains prompts, paths, tool arguments or credentials. */
export interface AiExecutionRecord {
  /** Also the assistant message ID, when preparation reached message persistence. */
  id: string; conversationId: string; model: string; revision: number;
  status: "running" | "completed" | "failed" | "interrupted";
  startedAt: string; updatedAt: string; elapsedMs: number; recovered?: boolean; persistenceUnavailable?: boolean;
  stages: Array<{ name: AiExecutionStageName; elapsedMs: number }>;
  modelRequests: {
    attempted: number; completed: number; failed: number; interrupted: number; unknown: number; pending: number; elapsedMs: number;
    input: AiTokenCounter; output: AiTokenCounter; cached: AiTokenCounter;
    /** Absent on older records or when structural observation was unavailable. */
    payload?: AiRequestPayloadTotals;
  };
  /** Calls observed from the local engine, not tool discovery or model-proposed text. */
  tools: Array<{ name: string; calls: number; completed: number; failed: number; pending: number; timedCalls: number; elapsedMs: number | null }>;
  toolsTruncated?: boolean;
}
export type AiGenerationPlanInput = Pick<DirectorManifest, "prompt" | "count" | "materials" | "settings">;
export interface AiGenerationTarget {
  localProjectId: string; name: string; workspaceId: string; catalogProjectId: string;
  remoteProjectId: string; sessionId: string; platformUrl: string;
}
export interface AiGenerationTargetState {
  conversation: AiConversation;
  target: AiGenerationTarget | null;
  workbenchTarget: AiGenerationTarget | null;
  /** Current app-header selection, resolved locally by the host. Not adopted implicitly. */
  selectedTarget?: AiGenerationTarget | null;
  /** Present in a shared-target follow or compatibility rebind receipt. */
  generationPlan?: AiGenerationPlan | null;
  /** Target followed, but the old editable plan requires source/settings repair. */
  planSyncError?: string;
  matchesWorkbench: boolean;
  revision: number;
  projects: Array<{ id: string; name: string; bound: boolean }>;
  pendingCreation: { requestId: string; message: string } | null;
  cachedConversations?: import("./contracts").PlatformConversation[];
  officialDirectoryAvailable?: boolean;
}
export interface AiGenerationTargetRebindInput {
  target: AiGenerationTarget;
  expectedRevision: number;
  expectedPlanRevision: number;
  /** Include unsaved human plan edits when the panel is open. */
  plan?: AiGenerationPlanInput;
}
export type AiGenerationConversationInput = { expectedRevision: number } & (
  | { action: "select"; sessionId: string }
  | { action: "new"; requestId: string }
);
export interface AiGenerationPlan {
  id: string; conversationId: string; revision: number;
  target: AiGenerationTarget; manifest: DirectorManifest; project: Project;
  workbenchVersion: string;
  targetRevision?: number;
  generationModelsRevision?: number;
  sources: Array<{ path: string; stamp: string }>;
  materialLabels: string[]; authorizationCount: number;
  /** Original associations retained across saves until remapped or explicitly reviewed. */
  referenceReview?: { prompt: string; materials: DirectorManifest["materials"]; materialLabels: string[] };
  /** Local explicit model-switch result, not a generation receipt. */
  modelAdaptation?: { fromModel: string; toModel: string; changes: import("./generation-model-switch").GenerationModelSettingChange[] };
  createdAt: string; updatedAt: string; appliedAt: string | null;
  /** A local undo invalidates prior workbench approval, not the proposal text. */
  workbenchRestoredAt?: string;
}
export interface AiGenerationContext {
  target: AiGenerationTarget; project: Project; plan: AiGenerationPlan | null;
  planRevision: number; notes: string[];
  generationModels?: import("./ai-generation-models").AiGenerationModels;
  generationModelsRevision?: number;
}
/** Local inspection of a saved plan entry or an explicitly selected editor draft. Never an upload/audit receipt. */
export interface AiGenerationMaterialPreviewInput {
  requestId: string; revision: number; materialIndex: number;
  /** Human editor only: local draft inspection, still constrained by the workspace grant. */
  draft?: { path: string; label: string };
  thumbnail?: true;
}
export interface AiGenerationMaterialPreview {
  planId: string; revision: number; materialIndex: number; label: string; path: string;
  sourceVersion?: string;
  draft?: true;
  kind: "image" | "video" | "audio";
  image?: AiImagePreview;
  media?: AiMediaInfo;
}
export interface AiGenerationPlanApplication {
  plan: AiGenerationPlan; project: Project; count: number; backupId: string;
  /** Applying a plan is local-only. It never authorizes platform submission. */
  submitted: false;
}
export interface AiGenerationPlanBackup {
  project: Project; references: ReferenceAsset[];
  reason?: "before-plan" | "before-submission" | "before-restore";
  /** Immutable app-owned copies; absent on legacy backups. Never model paths. */
  mediaCopies?: Array<{ referenceId: string; fileName: string }>;
}
export interface AiWorkbenchBackupSummary {
  id: string; createdAt: string; projectId: string; projectName: string;
  promptPreview: string; referenceCount: number; portraitCount: number;
  reason: NonNullable<AiGenerationPlanBackup["reason"]>;
}
export interface AiWorkbenchBackupPage { items: AiWorkbenchBackupSummary[]; nextCursor: string | null }
export interface AiWorkbenchBackupPreview {
  backup: AiWorkbenchBackupSummary; project: Project;
  references: Array<Pick<ReferenceAsset, "id" | "name" | "mimeType" | "role" | "position">>;
  token: string; issues: string[]; warnings?: string[];
}
export interface AiWorkbenchRestoration {
  project: Project; plan: AiGenerationPlan; backupId: string; restoredBackupId: string;
  submitted: false;
}
export interface AiGenerationSubmission {
  /** Human-only new batch intent. Replaying this predecessor returns this batch. */
  repeatedFromSubmissionId?: string;
  /** Legacy audit record only; no longer a prerequisite for a new batch. */
  priorSubmissionConsent?: { scope: "new-batch"; fingerprint: string; taskIds: number[] };
  id: string; conversationId: string; planId: string; planRevision: number; requestId: string;
  /** App-owned native approval for this immutable plan and workspace only.
   * Does not enable general platform uploads or survive permission changes. */
  uploadConsent?: { scope: "confirmed-plan"; fingerprint: string };
  target: AiGenerationTarget; count: number;
  status: "running" | "submitted" | "attention" | "failed";
  stage: "preparing" | "authorizing" | "submitting" | "finished";
  authorizationJobIds: string[]; generationJobIds: string[];
  jobs: Array<{ id: string; status: string; platformTaskId: string | null; engine: string; routeReason: string | null; error: string | null; receiptConfirmed?: boolean; canQueryOfficial?: boolean; canRecoverOfficial?: boolean; canInspectOfficial?: boolean;
    /** Current deterministic executor step, absent in legacy saved submissions. */
    progressLabel?: string;
    receiptTarget?: import("./generation-receipt-target").GenerationReceiptTargetCheck }>;
  continuationCount?: number;
  backupId: string; authorizedAt: string; updatedAt: string;
  successBoundary: "heart-generating" | null; error: string | null;
}
export interface AiSkillRuntimeDependency {
  runtime: "node" | "python"; files: number; state: "bundled" | "managed" | "development" | "missing";
  version: string | null; detail: string;
}
export interface AiSkillPackageVersionRequirement {
  /** Safe static range only; undefined for older records, null for unsupported or address declarations. */
  requirement?: string | null;
  /** Extras/markers are not evaluated; never treat their version result as unconditional. */
  conditional?: boolean;
}
/** Parsed declarations and version comparisons, not package installation or execution evidence. */
export interface AiSkillDependencyInspection {
  checkedManifests: number; uncheckedManifests: number; packageCount: number; runtimeCount: number;
  packages: Array<{ document: string; ecosystem: "npm" | "python"; name: string; group: string } & AiSkillPackageVersionRequirement>;
  runtimes: Array<{ document: string; runtime: "node" | "python"; requirement: string | null; version: string | null;
    state: "compatible" | "incompatible" | "missing" | "unknown" }>;
  warnings: string[]; truncated: boolean;
}
/** Static package inventory only; never proof that code, remote tools or external links work. */
export interface AiSkillResourceInspection {
  checkedDocuments: number; skippedDocuments: number; checkedLinks: number; issueCount: number;
  issues: Array<{ document: string; target: string; kind: "missing" | "outside" | "invalid" }>;
  toolCount: number;
  tools: Array<{ document: string; type: string; name: string; transport: string | null }>;
  warnings: string[]; truncated: boolean;
}
/** Static absolute imports and top-level candidates; never execute a module to inspect it. */
export interface AiSkillPythonImportInspection {
  status: "parsed" | "syntax-error" | "too-large" | "too-complex" | "unavailable";
  moduleCount: number; relativeImportCount: number; dynamicImportCount: number; truncated: boolean;
  modules: Array<{ name: string; lines: number[]; context: "top-level" | "conditional-or-deferred" | "mixed";
    state: "located" | "missing" | "unknown"; location: "runtime" | "adjacent" | "namespace" | "none" }>;
}
/** Syntactic JS references and resolver candidates, not binding analysis or module execution. */
export interface AiSkillNodeImportInspection {
  status: "parsed" | "syntax-error" | "too-large" | "too-complex" | "unavailable";
  moduleCount: number; relativeImportCount: number; dynamicImportCount: number; unsupportedImportCount: number; truncated: boolean;
  modules: Array<{ name: string; lines: number[]; context: "top-level" | "conditional-or-deferred" | "mixed";
    commonjs: "located" | "missing" | "unknown" | null; esm: "located" | "missing" | "unknown" | null }>;
}
/** Real runtime lookup and conservative version comparison: no import, execution or readiness attestation. */
export interface AiSkillDependencyResolution {
  name: string; script: string; token: string; checkedAt: string;
  runtime: "node" | "python"; runtimeVersion: string | null;
  runtimeSource: "bundled" | "managed-cache" | "development" | "unavailable";
  status: "completed" | "unavailable" | "failed";
  packageCount: number; truncated: boolean; warnings: string[];
  pythonImports?: AiSkillPythonImportInspection;
  nodeImports?: AiSkillNodeImportInspection;
  packages: Array<{ document: string; name: string; group: string; state: "located" | "missing" | "unknown";
    version: string | null; evidence: "node-resolution" | "python-distribution" | "none";
    versionState?: "compatible" | "incompatible" | "unknown";
    commonjs?: "located" | "missing" | "unknown"; esm?: "located" | "missing" | "unknown" } & AiSkillPackageVersionRequirement>;
}
export interface AiSkill {
  name: string;
  description: string;
  version: string;
  enabled: boolean;
  path: string;
  source: string;
  license: string;
  fileCount: number;
  totalBytes: number;
  missingReferences: string[];
  previousVersions: string[];
  hasScripts: boolean;
  runtimeDependencies?: AiSkillRuntimeDependency[];
  dependencyFiles?: string[];
  unsupportedScripts?: string[];
  resourceInspection?: AiSkillResourceInspection;
  dependencyInspection?: AiSkillDependencyInspection;
  /** At most 100 relative choices, excluding vendored package environments. Not execution permission. */
  scriptFiles?: string[];
  scriptFileCount?: number;
  /** Unavailable catalog entry only; strict get/enable still rejects the payload. */
  loadError?: string;
}
/** Backup discovery is separate from the active-only AI Skill catalog. */
export interface AiSkillUpdatePreview {
  name: string; token: string; source: string; currentVersion: string; candidate: AiSkill; expiresAt: string;
  changes: { added: number; modified: number; removed: number; unchanged: number; truncated: boolean;
    items: Array<{ path: string; kind: "added" | "modified" | "removed" }> };
}
export interface AiSkillBackupEntry {
  name: string;
  versionId: string | null;
  installed: boolean;
  loadError?: string;
}
export interface AiSkillBackupPage { items: AiSkillBackupEntry[]; nextCursor: string | null }
export interface AiSkillBackupInspection {
  name: string;
  versionId: string;
  skill: AiSkill | null;
  current: { installed: boolean; version: string | null; enabled: boolean | null };
  /** Bound to both complete trees; a changed candidate/current install needs fresh inspection. */
  token: string | null;
  error?: string;
}
export interface AiFileEntry { name: string; path: string; directory: boolean; size: number }
export interface AiDirectoryPage { path: string; entries: AiFileEntry[]; nextCursor: string | null }
export interface AiFileSearchInput { query: string; path?: string; cursor?: string }
export interface AiFileSearchPage {
  path: string; query: string; files: AiFileEntry[];
  scannedEntries: number; totalScannedEntries: number; skippedDirectories: number;
  nextCursor: string | null; truncated: boolean;
}
export interface AiFileInfo extends AiFileEntry { version: string; modifiedAt: string }
export interface AiFolderInfo extends AiFileInfo { directory: true; versionScope: "tree"; fileCount: number; directoryCount: number }
export type AiFileOperationInput =
  | { requestId: string; action: "copy" | "move" | "rename"; path: string; destination: string; expectedVersion: string; directory?: true }
  | { requestId: string; action: "trash"; path: string; expectedVersion: string; directory?: true }
  | { requestId: string; action: "mkdir"; path: string };
export interface AiFileOperationConfirmation { action: AiFileOperationInput["action"]; path: string; destination?: string; size: number; directory?: true; fileCount?: number; directoryCount?: number }
export interface AiFileOperation {
  requestId: string; action: AiFileOperationInput["action"]; path: string; destination?: string;
  directory?: true;
  status: "awaiting-confirmation" | "running" | "completed" | "partial" | "cancelled" | "failed" | "unknown";
  message: string; createdAt: string; updatedAt: string;
}
export interface AiScriptInput {
  requestId: string; path: string; expectedVersion: string;
  args: string[]; cwd?: string; timeoutMs: number;
}
export interface AiScriptConfirmation {
  path: string; sha256: string; runtime: "node" | "python"; interpreter: string;
  args: string[]; cwd: string; timeoutMs: number; sourcePreview: string;
}
/** A bounded stderr interpretation, not trusted package identity or retry authority. */
export interface AiScriptFailureHint {
  kind: "missing-module" | "native-load" | "module-interface";
  basis: "stderr-hint";
  summary: string;
  nextAction: string;
}
export interface AiScriptRun extends AiScriptConfirmation {
  requestId: string;
  status: "preparing-runtime" | "awaiting-confirmation" | "running" | "completed" | "failed" | "cancelled" | "stopped" | "timed-out" | "unknown";
  stdout: string; stderr: string; outputTruncated: boolean; exitCode: number | null;
  failureHint?: AiScriptFailureHint;
  message: string; createdAt: string; updatedAt: string; startedAt: string | null; finishedAt: string | null;
}
export interface AiDocumentText {
  format: "pdf" | "docx" | "xlsx" | "pptx" | "zip";
  text: string;
  truncated: boolean;
  warnings: string[];
  totalPages?: number;
  sheets?: string[];
}
export type AiDocumentSelection =
  | { kind: "pdf"; startPage: number; pageCount: number }
  | { kind: "xlsx"; startSheet: number; sheetCount: number }
  | { kind: "pptx"; startSlide: number; slideCount: number }
  | { kind: "zip"; startEntry: number; entryCount: number }
  | { kind: "docx" };
export interface AiDocumentWindowOptions {
  selection: AiDocumentSelection; offset: number; maxCharacters: number;
}
export interface AiDocumentReadOptions {
  selection?: AiDocumentSelection; offset?: number; maxCharacters?: number; sourceVersion?: string;
}
/** Offsets address extracted text within selection, never bytes or editable text. */
export interface AiDocumentWindow extends AiDocumentText {
  selection: AiDocumentSelection; offset: number; nextOffset: number | null;
  /** Move to this range only after nextOffset becomes null. */
  nextSelection: AiDocumentSelection | null;
  totalSheets?: number;
}
export interface AiDocumentRead extends AiDocumentWindow {
  path: string;
  /** Read-only document identity; cannot authorize editing or script execution. */
  sourceVersion: string;
}
export interface AiFileText {
  path: string;
  text: string;
  /** Only complete UTF-8 text has an editable, content-bound version. */
  version?: string;
  format?: AiDocumentText["format"];
  truncated?: boolean;
  warnings?: string[];
  totalPages?: number;
  sheets?: string[];
}
export interface AiContentMatch { path: string; line: number; preview: string }
export interface AiContentSearch { matches: AiContentMatch[]; scannedFiles: number; skippedFiles: number; truncated: boolean }
export type AiContentSearchInput = AiFileSearchInput;
export interface AiContentSearchPage extends AiContentSearch {
  path: string; query: string; scannedEntries: number; totalScannedEntries: number;
  totalScannedFiles: number; totalSkippedFiles: number; skippedDirectories: number;
  scannedBytes: number; totalScannedBytes: number; scannedLines: number; totalScannedLines: number;
  nextCursor: string | null;
}
export interface AiTextBackup { id: string; path: string; size: number; createdAt: string }
export interface AiTextChangeResult { path: string; version: string; backupId: string | null; changed: boolean }
export interface AiTextChangeConfirmation {
  kind: "edit" | "restore"; path: string;
  beforeCharacters: number; afterCharacters: number;
  beforePreview: string; afterPreview: string;
}
export interface AiImagePreview {
  path: string;
  mimeType: "image/jpeg";
  data: string;
  width: number;
  height: number;
  originalWidth: number;
  originalHeight: number;
  warnings: string[];
}
export type AiMediaPlaybackInput = { source: "workspace"; path: string; sourceVersion: string } | { source: "archive"; messageId: string; attachmentId: string };
export interface AiMediaPlayback { token: string; url: string; type: string }
export interface AiMediaInfo {
  path: string;
  kind: "image" | "video" | "audio";
  size: number;
  format: string;
  width?: number;
  height?: number;
  durationSeconds?: number;
  frameRate?: number;
  hasAudio?: boolean;
  audioChannels?: number;
  sampleRate?: number;
  warnings: string[];
}
export interface AiVideoEndpoint extends AiImagePreview {
  endpoint: "first" | "last";
  extraction: "first-decoded-frame" | "decode-to-eof";
}
export interface AiVideoStoryboardOptions { count?: number; startSeconds?: number; endSeconds?: number }
/** Historical video analysis selects an operation, never a private file path. */
export type AiArchivedVideoReadOptions = { kind: "frame"; seconds: number }
  | { kind: "endpoint"; endpoint: AiVideoEndpoint["endpoint"] }
  | ({ kind: "storyboard" } & AiVideoStoryboardOptions);
export interface AiVideoStoryboard {
  path: string;
  size: number;
  durationSeconds: number;
  startSeconds: number;
  endSeconds: number;
  sampling: "uniform-midpoints";
  frames: Array<Omit<AiImagePreview, "path"> & { seconds: number }>;
  warnings: string[];
}
export interface AiFileAccess { path: string; operation: string; timestamp: string; allowed: boolean }
export type AiEvent = { sequence?: number } & (
  | { type: "status"; status: AiStatus }
  | { type: "creative-context"; conversationId: string; context: import("./ai-creative-context").AiCreativeContext }
  | { type: "api-diagnostics"; report: import("./ai-api-diagnostics").AiApiDiagnosticReport | null }
  | { type: "seedance-evaluation"; report: import("./seedance-evaluation").SeedanceEvaluationReport | null }
  | { type: "generation-submission"; conversationId: string; submission: AiGenerationSubmission }
  | { type: "generation-plan"; conversationId: string; plan: AiGenerationPlan }
  | { type: "message"; message: AiMessage }
  | { type: "delta"; conversationId: string; messageId: string; text: string; offset?: number }
  | { type: "thinking-delta"; conversationId: string; messageId: string; text: string; offset?: number }
  | { type: "tool-trace"; conversationId: string; messageId: string; trace: import("./ai-harness-contracts").AiHarnessToolTrace }
  | { type: "harness-state"; conversationId: string; state: import("./ai-harness-contracts").AiHarnessState }
  | { type: "stage"; conversationId: string; label: string }
  | { type: "execution"; conversationId: string; execution: AiExecutionRecord }
  | { type: "error"; conversationId: string; message: string });
export interface AiApi {
  status(): Promise<AiStatus>;
  transcriptionStatus(): Promise<import("./audio-transcription").AiTranscriptionStatus>;
  configureTranscription(enabled: boolean): Promise<import("./audio-transcription").AiTranscriptionStatus>;
  transcribeAudio(conversationId: string, input: import("./audio-transcription").AiTranscriptionInput): Promise<import("./audio-transcription").AiTranscriptionView>;
  audioTranscriptions(conversationId: string): Promise<import("./audio-transcription").AiTranscriptionSummary[]>;
  audioTranscription(conversationId: string, requestId: string, offset?: number): Promise<import("./audio-transcription").AiTranscriptionView>;
  stopAudioTranscription(conversationId: string, requestId: string): Promise<import("./audio-transcription").AiTranscriptionView>;
  audioTranscriptionStorage(before?: number): Promise<import("./audio-transcription").AiTranscriptionStoragePage>;
  inspectAudioTranscriptionStorage(requestId: string): Promise<import("./audio-transcription").AiTranscriptionStorageInspection>;
  clearAudioTranscriptionText(requestId: string, token: string, confirm: true): Promise<import("./audio-transcription").AiTranscriptionStorageClearResult>;
  pythonCacheStatus(): Promise<AiPythonCacheStatus>;
  recyclePythonCache(token: string, confirm: true): Promise<AiPythonCacheStatus>;
  attachmentStorage(before?: number): Promise<AiAttachmentStoragePage>;
  inspectAttachmentStorage(conversationId: string, messageId: string): Promise<AiAttachmentStorageInspection>;
  recycleAttachmentStorage(conversationId: string, messageId: string, token: string, confirm: true): Promise<void>;
  recoverAttachmentStorage(conversationId: string, messageId: string): Promise<AiAttachmentStorageInspection>;
  configure(input: AiSettingsInput): Promise<AiStatus>;
  pullModels(providerId?: string): Promise<AiStatus>;
  selectModel(model: string, providerId?: string): Promise<AiStatus>;
  saveModels(models: import("./ai-harness-contracts").AiSavedModelEntry[], providerId?: string): Promise<AiStatus>;
  saveProvider(input: import("./ai-harness-contracts").AiProviderProfileInput): Promise<AiStatus>;
  removeProvider(providerId: string): Promise<AiStatus>;
  setEngineMode(mode: import("./ai-harness-contracts").AiEngineMode): Promise<AiStatus>;
  setPlanMode(conversationId: string, enabled: boolean): Promise<import("./ai-harness-contracts").AiHarnessState>;
  answerQuestion(conversationId: string, requestId: string, answers: import("./ai-harness-contracts").AiHarnessQuestionAnswer[]): Promise<void>;
  enqueueMessage(conversationId: string, text: string): Promise<import("./ai-harness-contracts").AiHarnessState>;
  clearQueue(conversationId: string): Promise<import("./ai-harness-contracts").AiHarnessState>;
  clearKey(): Promise<AiStatus>;
  test(model?: string, providerId?: string): Promise<AiStatus>;
  apiDiagnostics(): Promise<import("./ai-api-diagnostics").AiApiDiagnosticReport | null>;
  runApiDiagnostics(confirm: true): Promise<import("./ai-api-diagnostics").AiApiDiagnosticReport>;
  stopApiDiagnostics(id: string): Promise<import("./ai-api-diagnostics").AiApiDiagnosticReport | null>;
  previewSeedanceEvaluation(): Promise<import("./seedance-evaluation").SeedanceEvaluationPreview>;
  seedanceEvaluationStatus(): Promise<import("./seedance-evaluation").SeedanceEvaluationReport | null>;
  runSeedanceEvaluation(input: import("./seedance-evaluation").SeedanceEvaluationInput, confirm: true): Promise<import("./seedance-evaluation").SeedanceEvaluationReport>;
  stopSeedanceEvaluation(requestId: string): Promise<import("./seedance-evaluation").SeedanceEvaluationReport | null>;
  conversations(): Promise<AiConversation[]>;
  conversationHistory(input?: AiConversationHistoryInput): Promise<AiConversationHistoryPage>;
  createConversation(projectId?: string): Promise<AiConversationDetail>;
  removeConversations(input: AiConversationRemovalInput): Promise<string[]>;
  restoreConversations(input: AiConversationRemovalInput): Promise<string[]>;
  changeConversationGroup(input: AiConversationGroupChange): Promise<void>;
  organizeConversation(id: string, input: AiConversationOrganization): Promise<AiConversationSummary>;
  conversation(id: string, beforeMessageId?: string): Promise<AiConversationDetail>;
  conversationMedia(id: string, input?: AiConversationMediaInput): Promise<AiConversationMediaPage>;
  conversationMessages(id: string, input: AiConversationMessagesInput): Promise<AiConversationMessagesPage>;
  referenceChatMedia(conversationId: string, submissionId: string, resultId: string, expectedIds: string[]): Promise<AiConversation | null>;
  updateConversation(id: string, input: { title?: string; draft?: string; skillName?: string | null; generationModels?: import("./ai-generation-models").AiGenerationModels; expectedGenerationModelsRevision?: number }): Promise<AiConversation>;
  creativeContext(conversationId: string): Promise<import("./ai-creative-context").AiCreativeContext>;
  changeCreativeContext(conversationId: string, input: import("./ai-creative-context").AiCreativeContextChange): Promise<import("./ai-creative-context").AiCreativeContext>;
  generationTarget(conversationId: string, selectedProjectId?: string): Promise<AiGenerationTargetState>;
  rebindGenerationTarget(conversationId: string, input: AiGenerationTargetRebindInput): Promise<AiGenerationTargetState>;
  followGenerationTarget(conversationId: string, input: Omit<AiGenerationTargetRebindInput, "target">): Promise<AiGenerationTargetState>;
  selectGenerationProject(conversationId: string, projectId: string | null, expectedRevision: number): Promise<AiGenerationTargetState>;
  generationProjects(conversationId: string, query?: string, page?: number): Promise<import("./contracts").OfficialMcpProjectPage>;
  selectOfficialGenerationProject(conversationId: string, contextRef: string, expectedRevision: number): Promise<AiGenerationTargetState>;
  generationConversations(conversationId: string): Promise<import("./contracts").PlatformConversation[]>;
  selectGenerationConversation(conversationId: string, input: AiGenerationConversationInput): Promise<AiGenerationTargetState>;
  addAttachments(conversationId: string, paths: string[]): Promise<AiConversation>;
  pasteAttachments(conversationId: string): Promise<AiConversation | null>;
  removeAttachment(conversationId: string, attachmentId: string): Promise<AiConversation>;
  reorderAttachments(conversationId: string, input: AiAttachmentOrder): Promise<AiConversation>;
  pickAttachments(conversationId: string, kind: "files" | "directory"): Promise<AiConversation | null>;
  projectMedia(conversationId: string, kind: AiProjectMediaKind, query?: string, page?: number): Promise<AiProjectMediaPage>;
  referenceProjectMedia(conversationId: string, selection: AiProjectMediaSelection[]): Promise<AiConversation | null>;
  downloadProjectResult(conversationId: string, selection: AiProjectResultDownload): Promise<AiConversation | null>;
  cancelProjectMedia(conversationId: string): Promise<void>;
  previewAttachmentArchive(conversationId: string, messageId: string, attachmentId: string): Promise<AiAttachmentArchivePreview>;
  exportAttachmentArchive(conversationId: string, messageId: string, attachmentId: string): Promise<{ path: string } | null>;
  droppedFilePath(file: File): string;
  send(input: AiSendInput): Promise<void>;
  quickGenerate(input: import("./ai-quick-generation").AiQuickGenerationInput): Promise<import("./ai-quick-generation").AiQuickGenerationResult>;
  retryReply(conversationId: string, messageId: string): Promise<void>;
  compactContext(conversationId: string, confirm: true): Promise<void>;
  interrupt(conversationId: string): Promise<void>;
  skills(): Promise<AiSkill[]>;
  resolveSkillDependencies(name: string, script: string, requestId: string): Promise<AiSkillDependencyResolution>;
  stopSkillDependencyResolution(requestId: string): Promise<void>;
  skillBackups(cursor?: string): Promise<AiSkillBackupPage>;
  inspectSkillBackup(name: string, versionId: string): Promise<AiSkillBackupInspection>;
  restoreSkillBackup(name: string, versionId: string, token: string): Promise<AiSkill[] | null>;
  importSkill(kind: "folder" | "zip"): Promise<AiSkill | null>;
  previewSkillUpdate(name: string, kind: "folder" | "zip"): Promise<AiSkillUpdatePreview | null>;
  applySkillUpdate(token: string): Promise<AiSkill | null>;
  discardSkillUpdate(token: string): Promise<void>;
  setSkillEnabled(name: string, enabled: boolean): Promise<AiSkill[]>;
  rollbackSkill(name: string, versionId: string): Promise<AiSkill[]>;
  removeSkill(name: string): Promise<AiSkill[]>;
  pickWorkspace(conversationId: string): Promise<AiWorkspaceGrant | null>;
  configureWorkspace(conversationId: string, grant: AiWorkspaceGrant): Promise<AiWorkspaceGrant>;
  setFullAccess(conversationId: string, enabled: boolean): Promise<AiWorkspaceGrant | null>;
  revokeWorkspace(conversationId: string): Promise<void>;
  listFiles(conversationId: string, path?: string, cursor?: string): Promise<AiDirectoryPage>;
  searchFiles(conversationId: string, query: string): Promise<{ files: AiFileEntry[]; truncated: boolean }>;
  searchFilesPage(conversationId: string, input: AiFileSearchInput): Promise<AiFileSearchPage>;
  searchContent(conversationId: string, query: string): Promise<AiContentSearch>;
  searchContentPage(conversationId: string, input: AiContentSearchInput): Promise<AiContentSearchPage>;
  fileInfo(conversationId: string, path: string): Promise<AiFileInfo>;
  folderInfo(conversationId: string, path: string): Promise<AiFolderInfo>;
  stopWorkspaceOperations(conversationId: string): Promise<void>;
  organizeFile(conversationId: string, input: AiFileOperationInput): Promise<AiFileOperation>;
  fileOperations(conversationId: string, requestId?: string): Promise<AiFileOperation[]>;
  runScript(conversationId: string, input: AiScriptInput): Promise<AiScriptRun>;
  scriptRuns(conversationId: string, requestId?: string): Promise<AiScriptRun[]>;
  stopScript(conversationId: string, requestId: string): Promise<AiScriptRun>;
  readFile(conversationId: string, path: string): Promise<AiFileText>;
  editText(conversationId: string, input: { path: string; text: string; expectedVersion: string }): Promise<AiTextChangeResult>;
  textBackups(conversationId: string, path: string): Promise<AiTextBackup[]>;
  restoreTextBackup(conversationId: string, backupId: string, expectedVersion: string): Promise<AiTextChangeResult>;
  viewImage(conversationId: string, path: string): Promise<AiImagePreview>;
  inspectMedia(conversationId: string, path: string): Promise<AiMediaInfo>;
  openMediaPlayback(conversationId: string, source: AiMediaPlaybackInput): Promise<AiMediaPlayback>;
  closeMediaPlayback(conversationId: string, token: string): Promise<void>;
  videoFrame(conversationId: string, path: string, seconds: number): Promise<AiImagePreview>;
  videoStoryboard(conversationId: string, path: string, options: AiVideoStoryboardOptions): Promise<AiVideoStoryboard>;
  fileAudit(conversationId: string): Promise<AiFileAccess[]>;
  generationPlan(conversationId: string): Promise<AiGenerationPlan | null>;
  previewGenerationMaterial(conversationId: string, input: AiGenerationMaterialPreviewInput): Promise<AiGenerationMaterialPreview>;
  cancelGenerationMaterialPreview(conversationId: string, requestId: string): Promise<void>;
  saveGenerationPlan(conversationId: string, input: AiGenerationPlanInput, expectedRevision: number): Promise<AiGenerationPlan>;
  confirmGenerationPlanReferences(conversationId: string, expectedRevision: number): Promise<AiGenerationPlan>;
  applyGenerationPlan(conversationId: string, revision: number, confirm: true): Promise<AiGenerationPlanApplication>;
  workbenchBackups(conversationId: string, cursor?: string): Promise<AiWorkbenchBackupPage>;
  previewWorkbenchBackup(conversationId: string, backupId: string): Promise<AiWorkbenchBackupPreview>;
  restoreWorkbenchBackup(conversationId: string, backupId: string, token: string, confirm: true): Promise<AiWorkbenchRestoration>;
  submitGenerationPlan(conversationId: string, revision: number, confirm: true): Promise<AiGenerationSubmission>;
  repeatGenerationPlan(conversationId: string, revision: number, previousSubmissionId: string, confirm: true): Promise<{ plan: AiGenerationPlan; submission: AiGenerationSubmission }>;
  generationSubmission(conversationId: string): Promise<AiGenerationSubmission | null>;
  chatGenerationResult(conversationId: string, submissionId: string, resultId: string): Promise<AiChatGenerationResult>;
  editChatGenerationResult(conversationId: string, submissionId: string, resultId: string): Promise<AiChatGenerationEditSource>;
  reuseChatGenerationResult(conversationId: string, submissionId: string, resultId: string, input: import("./contracts").ResultReuseInput): Promise<import("./contracts").GenerationBatch>;
  reuseChatGenerationState(conversationId: string, submissionId: string, resultId: string, requestId: string): Promise<{ batch: import("./contracts").GenerationBatch | null; pending: boolean }>;
  referenceChatImageForEdit(conversationId: string, submissionId: string, resultId: string, requestId: string, reference: import("./ai-chat-references").AiChatImageReference): Promise<ReferenceAsset[]>;
  quickEditChatImage(conversationId: string, submissionId: string, resultId: string, input: import("./ai-image-edit").AiImageEditInput): Promise<import("./ai-image-edit").AiImageEditState>;
  quickEditChatImageState(conversationId: string, submissionId: string, resultId: string, requestId: string): Promise<import("./ai-image-edit").AiImageEditState>;
  referenceChatImage(conversationId: string, submissionId: string, resultId: string, expectedAttachmentIds: string[]): Promise<AiConversation | null>;
  downloadChatGenerationResult(conversationId: string, submissionId: string, resultId: string): Promise<{ path: string } | null>;
  generationReceiptCandidates(conversationId: string, submissionId: string, jobId: string, cursor?: number): Promise<import("./generation-reconciliation").OfficialSubmissionCandidatePage>;
  reconcileGenerationReceipt(conversationId: string, submissionId: string, jobId: string, selectionId: string): Promise<AiGenerationSubmission>;
  continueGenerationSubmission(conversationId: string, submissionId: string, confirm: true): Promise<AiGenerationSubmission>;
  pickGenerationMaterials(conversationId: string, single?: boolean): Promise<string[]>;
  videoReferenceAuthorization(conversationId: string, paths: string[], start?: boolean): Promise<Record<string, import("./video-reference-authorization").VideoReferenceAuthorization>>;
  onEvent(listener: (event: AiEvent) => void): () => void;
}
import type { DirectorManifest, Project, ReferenceAsset } from "./contracts";
