import type {
  AccountGenerationProgress,
  DirectorManifest,
  DirectorRunRequest,
  PlatformAutomationState,
  PlatformPortraitDeleteProgress,
  PlatformProjectCreateInput,
  PlatformResultSource,
  PlatformViewBounds,
  PortraitMetadataInput,
  ProjectInput,
  ReferenceRole,
  ResultReuseInput,
  XinyingApi,
} from "../shared/contracts";
import type { AiEvent } from "../shared/ai-contracts";
import { IPC } from "../shared/ipc";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type EventListener = (_event: unknown, ...args: any[]) => void;

function rewriteMediaUrls(value: unknown): unknown {
  if (typeof value === "string") {
    if (value.startsWith("xinying-media://ai-preview/")) {
      return "/api/xinying/ai-preview/" + value.slice("xinying-media://ai-preview/".length);
    }
    if (value.startsWith("xinying-media://asset?path=")) {
      return "/api/xinying/media?path=" + value.slice("xinying-media://asset?path=".length);
    }
    return value;
  }
  if (Array.isArray(value)) return value.map(rewriteMediaUrls);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = rewriteMediaUrls(v);
    return out;
  }
  return value;
}

export function ensureMobileXinyingBridge(): boolean {
  if (typeof window === "undefined") return false;
  if (window.xinying) return false;

  const listeners = new Map<string, Set<EventListener>>();

  function connectEvents(): void {
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${proto}//${window.location.host}/api/events.mux`);
    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as { type?: string; channel?: string; args?: unknown[] };
        if (msg.type !== "ipc-event" || typeof msg.channel !== "string") return;
        const set = listeners.get(msg.channel);
        if (!set || set.size === 0) return;
        const rewritten = Array.isArray(msg.args) ? msg.args.map(rewriteMediaUrls) : [];
        for (const fn of [...set]) {
          try { fn(null, ...rewritten); } catch { /* ignore */ }
        }
      } catch { /* ignore */ }
    };
    ws.onclose = () => {
      window.setTimeout(connectEvents, 2000);
    };
    ws.onerror = () => {
      try { ws.close(); } catch { /* ignore */ }
    };
  }
  connectEvents();

  const RPC_UNDEFINED_SENTINEL = { __xinyingUndefined: true } as const;

  function encodeRpcArgs(args: unknown[]): unknown[] {
    return args.map((arg) => (arg === undefined ? RPC_UNDEFINED_SENTINEL : arg));
  }

  function triggerBrowserDownload(url: string): void {
    const link = document.createElement("a");
    link.href = url;
    link.rel = "noopener";
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    window.setTimeout(() => link.remove(), 1000);
  }

  async function invoke<T = unknown>(channel: string, ...args: unknown[]): Promise<T> {
    if (
      channel === IPC.platformVisible
      || channel === IPC.platformBounds
      || channel === IPC.sessionShowPlatform
      || channel === IPC.sessionOpenUrl
      || channel === IPC.sessionReload
    ) {
      return undefined as T;
    }
    if (channel === IPC.platformVisibleState) {
      return false as T;
    }
    if (channel === IPC.resultsDownload && typeof args[0] === "string" && args[0]) {
      triggerBrowserDownload(`/api/xinying/download/result?id=${encodeURIComponent(args[0])}`);
      return { downloadStatus: "saved" } as T;
    }
    if (channel === IPC.jobsDownload && typeof args[0] === "string" && args[0]) {
      triggerBrowserDownload(`/api/xinying/download/job?id=${encodeURIComponent(args[0])}`);
      return { downloadStatus: "saved" } as T;
    }
    if (channel === IPC.resultsBatchDownload && Array.isArray(args[0])) {
      const ids = [...new Set(args[0].filter((id): id is string => typeof id === "string" && id.trim().length > 0))];
      if (!ids.length) throw new Error("请至少选择一个要下载的素材");
      for (let i = 0; i < ids.length; i += 1) {
        window.setTimeout(() => {
          triggerBrowserDownload(`/api/xinying/download/result?id=${encodeURIComponent(ids[i])}`);
        }, i * 350);
      }
      return { downloadStatus: "saved", savedCount: ids.length, totalCount: ids.length } as T;
    }
    const response = await fetch("/api/xinying/rpc", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ channel, args: encodeRpcArgs(args) }),
    });
    if (!response.ok) {
      throw new Error(`移动端请求失败（${response.status}）`);
    }
    const payload = (await response.json()) as { ok: boolean; result?: unknown; error?: string };
    if (!payload.ok) {
      throw new Error(payload.error || "移动端请求失败");
    }
    return rewriteMediaUrls(payload.result) as T;
  }

  function subscribe(channel: string, listener: EventListener): void {
    let set = listeners.get(channel);
    if (!set) { set = new Set(); listeners.set(channel, set); }
    set.add(listener);
  }

  function unsubscribe(channel: string, listener: EventListener): void {
    listeners.get(channel)?.delete(listener);
  }

  function sendNoop(_channel: string, ..._args: unknown[]): void {
    // Lifecycle quit replies are desktop-only
  }

  const api: XinyingApi = {
  websiteHistory: {
    status: () => invoke(IPC.websiteHistoryStatus),
    conversations: (projectId, force) => invoke(IPC.websiteHistoryConversations, projectId, force),
    page: (projectId, sessionId, beforeEventId) => invoke(IPC.websiteHistoryPage, projectId, sessionId, beforeEventId),
    reuse: (projectId, sessionId, eventId, requireOriginalSession) => invoke(IPC.websiteHistoryReuse, projectId, sessionId, eventId, requireOriginalSession),
    copy: (projectId, sessionId, eventId, localProjectId, acceptDefaults) => invoke(IPC.websiteHistoryCopy, projectId, sessionId, eventId, localProjectId, acceptDefaults),
  },
  backup: {
    state: () => invoke(IPC.managedBackupState),
    createAndQuit: () => invoke(IPC.managedBackupCreate),
    cancel: () => invoke(IPC.managedBackupCancel),
    exit: () => invoke(IPC.managedBackupExit),
    dismiss: () => invoke(IPC.managedBackupDismiss),
    inspectionState: () => invoke(IPC.managedBackupInspectionState),
    inspect: () => invoke(IPC.managedBackupInspect),
    cancelInspection: () => invoke(IPC.managedBackupInspectionCancel),
    onInspectionState: listener => {
      const handler = (_event: unknown, state: import("../shared/managed-backup").ManagedBackupInspectionState) => listener(state);
      subscribe(IPC.managedBackupInspectionChanged, handler); return () => unsubscribe(IPC.managedBackupInspectionChanged, handler);
    },
    onState: listener => {
      const handler = (_event: unknown, state: import("../shared/managed-backup").ManagedBackupState) => listener(state);
      subscribe(IPC.managedBackupChanged, handler); return () => unsubscribe(IPC.managedBackupChanged, handler);
    },
  },
  lifecycle: {
    requestQuit: () => sendNoop(IPC.appQuitInitiate),
    onQuitRequest: listener => {
      const handler = (_event: unknown, request: Parameters<typeof listener>[0]) => listener(request);
      subscribe(IPC.appQuitRequest, handler); return () => unsubscribe(IPC.appQuitRequest, handler);
    },
    replyToQuit: reply => sendNoop(IPC.appQuitReply, reply),
  },
  ai: {
    generationTarget: (id) => invoke(IPC.aiGenerationTarget, id),
    rebindGenerationTarget: (id, input) => invoke(IPC.aiGenerationTargetRebind, id, input),
    followGenerationTarget: (id, input) => invoke(IPC.aiGenerationTargetFollow, id, input),
    selectGenerationProject: (id, projectId, revision) => invoke(IPC.aiGenerationProjectSelect, id, projectId, revision),
    generationProjects: (id, query, page) => invoke(IPC.aiGenerationProjects, id, query, page),
    selectOfficialGenerationProject: (id, contextRef, revision) => invoke(IPC.aiGenerationOfficialProjectSelect, id, contextRef, revision),
    generationConversations: (id) => invoke(IPC.aiGenerationConversations, id),
    selectGenerationConversation: (id, input) => invoke(IPC.aiGenerationConversationSelect, id, input),
    status: () => invoke(IPC.aiStatus),
    pythonCacheStatus: () => invoke(IPC.aiPythonCacheStatus),
    transcriptionStatus: () => invoke(IPC.aiTranscriptionStatus),
    configureTranscription: enabled => invoke(IPC.aiTranscriptionConfigure, enabled),
    transcribeAudio: (id, input) => invoke(IPC.aiAudioTranscribe, id, input),
    audioTranscriptions: id => invoke(IPC.aiAudioTranscriptions, id),
    audioTranscription: (id, requestId, offset) => invoke(IPC.aiAudioTranscription, id, requestId, offset),
    stopAudioTranscription: (id, requestId) => invoke(IPC.aiAudioTranscriptionStop, id, requestId),
    audioTranscriptionStorage: before => invoke(IPC.aiAudioTranscriptionStorage, before),
    inspectAudioTranscriptionStorage: requestId => invoke(IPC.aiAudioTranscriptionStorageInspect, requestId),
    clearAudioTranscriptionText: (requestId, token, confirm) => invoke(IPC.aiAudioTranscriptionStorageClear, requestId, token, confirm),
    recyclePythonCache: (token, confirm) => invoke(IPC.aiPythonCacheRecycle, token, confirm),
    configure: (input) => invoke(IPC.aiConfigure, input),
    pullModels: (providerId) => invoke(IPC.aiPullModels, providerId),
    selectModel: (model, providerId) => invoke(IPC.aiSelectModel, model, providerId),
    saveModels: (models, providerId) => invoke(IPC.aiSaveModels, models, providerId),
    saveProvider: (input) => invoke(IPC.aiSaveProvider, input),
    removeProvider: (providerId) => invoke(IPC.aiRemoveProvider, providerId),
    setEngineMode: (mode) => invoke(IPC.aiSetEngineMode, mode),
    setPlanMode: (conversationId, enabled) => invoke(IPC.aiSetPlanMode, conversationId, enabled),
    answerQuestion: (conversationId, requestId, answers) => invoke(IPC.aiAnswerQuestion, conversationId, requestId, answers),
    enqueueMessage: (conversationId, text) => invoke(IPC.aiEnqueueMessage, conversationId, text),
    clearQueue: (conversationId) => invoke(IPC.aiClearQueue, conversationId),
    clearKey: () => invoke(IPC.aiClearKey),
    test: (model, providerId) => invoke(IPC.aiTest, model, providerId),
    apiDiagnostics: () => invoke(IPC.aiApiDiagnostics),
    runApiDiagnostics: confirm => invoke(IPC.aiApiDiagnosticsRun, confirm),
    stopApiDiagnostics: id => invoke(IPC.aiApiDiagnosticsStop, id),
    previewSeedanceEvaluation: () => invoke(IPC.aiSeedanceEvaluationPreview),
    seedanceEvaluationStatus: () => invoke(IPC.aiSeedanceEvaluationStatus),
    runSeedanceEvaluation: (input, confirm) => invoke(IPC.aiSeedanceEvaluationRun, input, confirm),
    stopSeedanceEvaluation: id => invoke(IPC.aiSeedanceEvaluationStop, id),
    conversations: () => invoke(IPC.aiConversations),
    conversationHistory: input => invoke(IPC.aiConversationHistory, input),
    organizeConversation: (id, input) => invoke(IPC.aiConversationOrganize, id, input),
    changeConversationGroup: input => invoke(IPC.aiConversationGroup, input),
    createConversation: (projectId) => invoke(IPC.aiConversationCreate, projectId),
    removeConversations: input => invoke(IPC.aiConversationsRemove, input),
    restoreConversations: input => invoke(IPC.aiConversationsRestore, input),
    conversation: (id, before) => invoke(IPC.aiConversation, id, before),
    conversationMedia: (id, input) => invoke(IPC.aiConversationMedia, id, input),
    conversationMessages: (id, input) => invoke(IPC.aiConversationMessages, id, input),
    referenceChatMedia: (id, submissionId, resultId, expectedIds) => invoke(IPC.aiChatMediaReference, id, submissionId, resultId, expectedIds),
    updateConversation: (id, input) => invoke(IPC.aiConversationUpdate, id, input),
    creativeContext: id => invoke(IPC.aiCreativeContext, id),
    changeCreativeContext: (id, input) => invoke(IPC.aiCreativeContextChange, id, input),
    send: (input) => invoke(IPC.aiSend, input),
    quickGenerate: (input) => invoke(IPC.aiQuickGenerate, input),
    retryReply: (id, messageId) => invoke(IPC.aiReplyRetry, id, messageId),
    compactContext: (id, confirm) => invoke(IPC.aiCompactContext, id, confirm),
    addAttachments: (id, paths) => invoke(IPC.aiAttachmentsAdd, id, paths),
    pasteAttachments: id => invoke(IPC.aiAttachmentsPaste, id),
    removeAttachment: (id, attachmentId) => invoke(IPC.aiAttachmentRemove, id, attachmentId),
    reorderAttachments: (id, input) => invoke(IPC.aiAttachmentsReorder, id, input),
    pickAttachments: (id, kind) => invoke(IPC.aiAttachmentsPick, id, kind),
    projectMedia: (id, kind, query, page) => invoke(IPC.aiProjectMedia, id, kind, query, page),
    referenceProjectMedia: (id, selection) => invoke(IPC.aiProjectMediaReference, id, selection),
    downloadProjectResult: (id, selection) => invoke(IPC.aiProjectResultDownload, id, selection),
    cancelProjectMedia: id => invoke(IPC.aiProjectMediaCancel, id),
    previewAttachmentArchive: (id, messageId, attachmentId) => invoke(IPC.aiAttachmentArchivePreview, id, messageId, attachmentId),
    exportAttachmentArchive: (id, messageId, attachmentId) => invoke(IPC.aiAttachmentArchiveExport, id, messageId, attachmentId),
    attachmentStorage: before => invoke(IPC.aiAttachmentStorage, before),
    inspectAttachmentStorage: (id, messageId) => invoke(IPC.aiAttachmentStorageInspect, id, messageId),
    recycleAttachmentStorage: (id, messageId, token, confirm) => invoke(IPC.aiAttachmentStorageRecycle, id, messageId, token, confirm),
    recoverAttachmentStorage: (id, messageId) => invoke(IPC.aiAttachmentStorageRecover, id, messageId),
    droppedFilePath: (file) => "",
    interrupt: (id) => invoke(IPC.aiInterrupt, id),
    skills: () => invoke(IPC.aiSkills),
    resolveSkillDependencies: (name, script, requestId) => invoke(IPC.aiSkillDependencyResolve, name, script, requestId),
    stopSkillDependencyResolution: requestId => invoke(IPC.aiSkillDependencyStop, requestId),
    skillBackups: (cursor) => invoke(IPC.aiSkillBackups, cursor),
    inspectSkillBackup: (name, versionId) => invoke(IPC.aiSkillBackupInspect, name, versionId),
    restoreSkillBackup: (name, versionId, token) => invoke(IPC.aiSkillBackupRestore, name, versionId, token),
    importSkill: (kind) => invoke(IPC.aiSkillImport, kind),
    previewSkillUpdate: (name, kind) => invoke(IPC.aiSkillUpdatePreview, name, kind),
    applySkillUpdate: (token) => invoke(IPC.aiSkillUpdateApply, token),
    discardSkillUpdate: (token) => invoke(IPC.aiSkillUpdateDiscard, token),
    setSkillEnabled: (name, enabled) => invoke(IPC.aiSkillEnable, name, enabled),
    rollbackSkill: (name, versionId) => invoke(IPC.aiSkillRollback, name, versionId),
    removeSkill: (name) => invoke(IPC.aiSkillRemove, name),
    pickWorkspace: (id) => invoke(IPC.aiWorkspacePick, id),
    configureWorkspace: (id, grant) => invoke(IPC.aiWorkspaceConfigure, id, grant),
    setFullAccess: (id, enabled) => invoke(IPC.aiFullAccess, id, enabled),
    revokeWorkspace: (id) => invoke(IPC.aiWorkspaceRevoke, id),
    listFiles: (id, path, cursor) => invoke(IPC.aiFiles, id, path, cursor),
    searchFiles: (id, query) => invoke(IPC.aiFileSearch, id, query),
    searchFilesPage: (id, input) => invoke(IPC.aiFileSearchPage, id, input),
    searchContent: (id, query) => invoke(IPC.aiContentSearch, id, query),
    searchContentPage: (id, input) => invoke(IPC.aiContentSearchPage, id, input),
    editText: (id, input) => invoke(IPC.aiTextEdit, id, input),
    textBackups: (id, path) => invoke(IPC.aiTextBackups, id, path),
    restoreTextBackup: (id, backupId, version) => invoke(IPC.aiTextRestore, id, backupId, version),
    readFile: (id, path) => invoke(IPC.aiFileRead, id, path),
    viewImage: (id, path) => invoke(IPC.aiImageView, id, path),
    inspectMedia: (id, path) => invoke(IPC.aiMediaInfo, id, path),
    openMediaPlayback: (id, source) => invoke(IPC.aiMediaPlaybackOpen, id, source),
    closeMediaPlayback: (id, token) => invoke(IPC.aiMediaPlaybackClose, id, token),
    videoFrame: (id, path, seconds) => invoke(IPC.aiVideoFrame, id, path, seconds),
    videoStoryboard: (id, path, options) => invoke(IPC.aiVideoStoryboard, id, path, options),
    fileAudit: (id) => invoke(IPC.aiFileAudit, id),
    fileInfo: (id, path) => invoke(IPC.aiFileInfo, id, path),
    folderInfo: (id, path) => invoke(IPC.aiFolderInfo, id, path),
    stopWorkspaceOperations: id => invoke(IPC.aiWorkspaceStop, id),
    organizeFile: (id, input) => invoke(IPC.aiFileOrganize, id, input),
    fileOperations: (id, requestId) => invoke(IPC.aiFileOperations, id, requestId),
    runScript: (id, input) => invoke(IPC.aiScriptRun, id, input),
    scriptRuns: (id, requestId) => invoke(IPC.aiScriptRuns, id, requestId),
    stopScript: (id, requestId) => invoke(IPC.aiScriptStop, id, requestId),
    generationPlan: (id) => invoke(IPC.aiGenerationPlan, id),
    previewGenerationMaterial: (id, input) => invoke(IPC.aiGenerationMaterialPreview, id, input),
    cancelGenerationMaterialPreview: (id, requestId) => invoke(IPC.aiGenerationMaterialPreviewCancel, id, requestId),
    saveGenerationPlan: (id, input, revision) => invoke(IPC.aiGenerationPlanSave, id, input, revision),
    confirmGenerationPlanReferences: (id, revision) => invoke(IPC.aiGenerationPlanConfirmReferences, id, revision),
    applyGenerationPlan: (id, revision, confirm) => invoke(IPC.aiGenerationPlanApply, id, revision, confirm),
    workbenchBackups: (id, cursor) => invoke(IPC.aiWorkbenchBackups, id, cursor),
    previewWorkbenchBackup: (id, backupId) => invoke(IPC.aiWorkbenchBackupPreview, id, backupId),
    restoreWorkbenchBackup: (id, backupId, token, confirm) => invoke(IPC.aiWorkbenchBackupRestore, id, backupId, token, confirm),
    submitGenerationPlan: (id, revision, confirm) => invoke(IPC.aiGenerationPlanSubmit, id, revision, confirm),
    repeatGenerationPlan: (id, revision, previous, confirm) => invoke(IPC.aiGenerationPlanRepeat, id, revision, previous, confirm),
    generationSubmission: (id) => invoke(IPC.aiGenerationSubmission, id),
    chatGenerationResult: (id, submissionId, resultId) => invoke(IPC.aiChatGenerationResult, id, submissionId, resultId),
    editChatGenerationResult: (id, submissionId, resultId) => invoke(IPC.aiChatGenerationEditSource, id, submissionId, resultId),
    reuseChatGenerationResult: (id, submissionId, resultId, input) => invoke(IPC.aiChatGenerationReuse, id, submissionId, resultId, input),
    reuseChatGenerationState: (id, submissionId, resultId, requestId) => invoke(IPC.aiChatGenerationReuseState, id, submissionId, resultId, requestId),
    referenceChatImageForEdit: (id, submissionId, resultId, requestId, reference) => invoke(IPC.aiChatGenerationEditReference, id, submissionId, resultId, requestId, reference),
    quickEditChatImage: (id, submissionId, resultId, input) => invoke(IPC.aiChatImageQuickEdit, id, submissionId, resultId, input),
    quickEditChatImageState: (id, submissionId, resultId, requestId) => invoke(IPC.aiChatImageQuickEditState, id, submissionId, resultId, requestId),
    referenceChatImage: (id, submissionId, resultId, expectedIds) => invoke(IPC.aiChatImageReference, id, submissionId, resultId, expectedIds),
    downloadChatGenerationResult: (id, submissionId, resultId) => invoke(IPC.aiChatGenerationDownload, id, submissionId, resultId),
    generationReceiptCandidates: (id, submissionId, jobId, cursor) => invoke(IPC.aiGenerationReceiptCandidates, id, submissionId, jobId, cursor),
    reconcileGenerationReceipt: (id, submissionId, jobId, selectionId) => invoke(IPC.aiGenerationReceiptReconcile, id, submissionId, jobId, selectionId),
    continueGenerationSubmission: (id, submissionId, confirm) => invoke(IPC.aiGenerationSubmissionContinue, id, submissionId, confirm),
    pickGenerationMaterials: (id, single) => invoke(IPC.aiGenerationMaterialsPick, id, single),
    videoReferenceAuthorization: (id, paths, start) => invoke(IPC.aiVideoReferenceAuthorization, id, paths, start),
    onEvent: (listener) => {
      const handler = (_event: unknown, event: AiEvent) => listener(event);
      subscribe(IPC.aiEvent, handler);
      return () => unsubscribe(IPC.aiEvent, handler);
    },
  },
  officialMcp: {
    status: () => invoke(IPC.officialMcpStatus),
    connect: () => invoke(IPC.officialMcpConnect),
    disconnect: () => invoke(IPC.officialMcpDisconnect),
    test: (projectId) => invoke(IPC.officialMcpTest, projectId),
    capabilities: () => invoke(IPC.officialMcpCapabilities),
    toolCatalog: () => invoke(IPC.officialMcpToolCatalog),
    inspectCapability: (selectionId) => invoke(IPC.officialMcpInspectCapability, selectionId),
    restoreContext: (confirm) => invoke(IPC.officialMcpRestoreContext, confirm),
    adoptContext: (projectId, sessionId, confirm) => invoke(IPC.officialMcpAdoptContext, projectId, sessionId, confirm),
    configure: (enabled) => invoke(IPC.officialMcpConfigure, enabled),
    installRuntime: () => invoke(IPC.officialMcpInstallRuntime),
    createConversation: (projectId) => invoke(IPC.officialMcpCreateConversation, projectId),
    projects: (query, page) => invoke(IPC.officialMcpProjects, query, page),
    createDirectoryConversation: (contextRef) => invoke(IPC.officialMcpCreateDirectoryConversation, contextRef),
    boundConversation: (projectId, localProjectId) => invoke(IPC.officialMcpBoundConversation, projectId, localProjectId),
  },
  generationCapabilities: (mode) => invoke(IPC.generationCapabilities, mode),
  generationModels: {
    status: () => invoke(IPC.generationModelsStatus),
    refresh: (input) => invoke(IPC.generationModelsRefresh, input),
    configure: (input) => invoke(IPC.generationModelsConfigure, input),
  },
  homeCover: {
    get: () => Promise.reject(new Error("请在桌面版设置本机首页封面")),
    import: () => Promise.reject(new Error("请在桌面版导入本机首页封面")),
    update: () => Promise.reject(new Error("请在桌面版设置本机首页封面")),
    reset: () => Promise.reject(new Error("请在桌面版恢复本机首页封面")),
  },
  inspectWebComposer: (projectId, expectedPlatformUrl) => invoke(IPC.inspectWebComposer, projectId, expectedPlatformUrl),
  dashboard: (options) => invoke(IPC.dashboard, options),
  projects: {
    list: () => invoke(IPC.projectsList),
    create: (input: ProjectInput) => invoke(IPC.projectsCreate, input),
    update: (id, input, guard) => invoke(IPC.projectsUpdate, id, input, guard),
    studioHandoffs: (id, afterSequence) => invoke(IPC.projectsStudioHandoffs, id, afterSequence),
    remove: (id: string) => invoke(IPC.projectsRemove, id),
  },
  platformProjects: {
    catalog: () => invoke(IPC.platformProjectsCatalog),
    sync: () => invoke(IPC.platformProjectsSync),
    conversations: (projectId: string) => invoke(IPC.platformProjectsConversations, projectId),
    history: (projectId: string, sessionId: string, beforeEventId?: string) => invoke(IPC.platformProjectsHistory, projectId, sessionId, beforeEventId),
    localHistory: (projectId: string, sessionId: string) => invoke(IPC.platformProjectsLocalHistory, projectId, sessionId),
    open: (projectId: string, conversationId?: string, localProjectId?: string) => invoke(IPC.platformProjectsOpen, projectId, conversationId, localProjectId),
    select: (projectId: string, localProjectId?: string) => invoke(IPC.platformProjectsSelect, projectId, localProjectId),
    create: (input: PlatformProjectCreateInput) => invoke(IPC.platformProjectsCreate, input),
  },
  references: {
    list: (projectId: string) => invoke(IPC.referencesList, projectId),
    pickAndAdd: (projectId: string, single?: boolean) => invoke(IPC.referencesPickAdd, projectId, single),
    pickForHistory: (projectId: string, single?: boolean) => invoke(IPC.referencesPickHistory, projectId, single),
    batchReplace: (projectId: string) => invoke(IPC.referencesBatchReplace, projectId),
    reorder: (projectId: string, orderedIds: string[]) => invoke(IPC.referencesReorder, projectId, orderedIds),
    updateRole: (id: string, role: ReferenceRole) => invoke(IPC.referencesRole, id, role),
    replace: (id: string) => invoke(IPC.referencesReplace, id),
    remove: (id: string) => invoke(IPC.referencesRemove, id),
    mediaUrl: (filePath: string) => `/api/xinying/media?path=${encodeURIComponent(filePath)}`,
  },
  sharedMedia: {
    list: () => invoke(IPC.sharedMediaList),
    pickAndAdd: () => invoke(IPC.sharedMediaPickAdd),
    addToProject: (projectId: string, id: string) => invoke(IPC.sharedMediaAddToProject, projectId, id),
    removeFromProject: (projectId: string, id: string) => invoke(IPC.sharedMediaRemoveFromProject, projectId, id),
    remove: (id: string) => invoke(IPC.sharedMediaRemove, id),
  },
  portraits: {
    list: () => invoke(IPC.portraitsList),
    pickAndAdd: (consentConfirmed: boolean) => invoke(IPC.portraitsPickAdd, consentConfirmed),
    update: (id: string, input: PortraitMetadataInput) => invoke(IPC.portraitsUpdate, id, input),
    submitReview: (id: string, projectId?: string) => invoke(IPC.portraitsSubmit, id, projectId),
    authorizeReference: (referenceId: string, projectId: string, consentConfirmed: boolean) => invoke(IPC.portraitsAuthorizeReference, referenceId, projectId, consentConfirmed),
    remove: (id: string) => invoke(IPC.portraitsRemove, id),
    platformList: (projectId?: string) => invoke(IPC.portraitsPlatformList, projectId),
    sync: (projectId?: string) => invoke(IPC.portraitsSync, projectId),
    publicPage: (projectId, input) => invoke(IPC.portraitsPublicPage, projectId, input),
    deletePlatform: (projectId: string, ids: string[]) => invoke(IPC.portraitsPlatformDelete, projectId, ids),
    onDeleteProgress: (listener) => {
      const handler = (_event: unknown, progress: PlatformPortraitDeleteProgress) => listener(progress);
      subscribe(IPC.portraitsPlatformDeleteProgress, handler);
      return () => unsubscribe(IPC.portraitsPlatformDeleteProgress, handler);
    },
  },
  jobs: {
    list: () => invoke(IPC.jobsList),
    preview: (projectId: string) => invoke(IPC.jobsPreview, projectId),
    submit: (projectId: string, count: number, request: import("../shared/contracts").ManualGenerationRequest) => invoke(IPC.jobsSubmit, projectId, count, request),
    submission: (projectId: string, count: number, request: import("../shared/contracts").ManualGenerationRequest) => invoke(IPC.jobsSubmission, projectId, count, request),
    abandonSubmission: (projectId: string, count: number, request: import("../shared/contracts").ManualGenerationRequest) => invoke(IPC.jobsAbandonSubmission, projectId, count, request),
    status: (id: string) => invoke(IPC.jobsStatus, id),
    events: (id: string) => invoke(IPC.jobsEvents, id),
    diagnostics: (id: string) => invoke(IPC.jobsDiagnostics, id),
    exportDiagnostics: (id: string) => invoke(IPC.jobsExportDiagnostics, id),
    resume: (id: string) => invoke(IPC.jobsResume, id),
    cancel: (id: string) => invoke(IPC.jobsCancel, id),
    refresh: (ids?: string[]) => invoke(IPC.jobsRefresh, ids),
    refreshReceipts: (ids: string[]) => invoke(IPC.jobsRefreshReceipts, ids),
    remove: (id: string) => invoke(IPC.jobsRemove, id),
    removeMany: (ids: string[]) => invoke(IPC.jobsRemoveMany, ids),
    download: (id: string) => invoke(IPC.jobsDownload, id),
  },
  results: {
    upgradeDraft: (input) => invoke(IPC.resultsUpgradeDraft, input),
    list: (projectId?: string) => invoke(IPC.resultsList, projectId),
    library: (projectId: string) => invoke(IPC.resultsLibrary, projectId),
    projectLibrary: (catalogProjectId: string) => invoke(IPC.resultsProjectLibrary, catalogProjectId),
    sync: (projectId: string, source: PlatformResultSource = "personal") => invoke(IPC.resultsSync, projectId, source),
    mark: (ids: string[], marked: boolean) => invoke(IPC.resultsMark, ids, marked),
    setClipMarker: (id: string, timeMs: number, enabled: boolean) => invoke(IPC.resultsSetClipMarker, id, timeMs, enabled),
    onVideoShortcut: (listener) => {
      const handler = (_event: unknown, key: "1" | "2") => listener(key);
      subscribe(IPC.resultsVideoShortcut, handler);
      return () => unsubscribe(IPC.resultsVideoShortcut, handler);
    },
    download: (id: string) => invoke(IPC.resultsDownload, id),
    batchDownload: (ids: string[]) => invoke(IPC.resultsBatchDownload, ids),
    reuse: (id: string, input: ResultReuseInput) => invoke(IPC.resultsReuse, id, input),
    prepareHistoryEdit: id => invoke(IPC.resultsPrepareHistoryEdit, id),
    copyHistoryEdit: (selectionId, acceptDefaults) => invoke(IPC.resultsCopyHistoryEdit, selectionId, acceptDefaults),
    editReferences: (id, requestId) => invoke(IPC.resultsEditReferences, id, requestId),
    importEditReferences: (id, requestId, replace) => invoke(IPC.resultsImportEditReferences, id, requestId, replace),
    discardEditReferences: (id, requestId) => invoke(IPC.resultsDiscardEditReferences, id, requestId),
    reuseState: (id, requestId) => invoke(IPC.resultsReuseState, id, requestId),
  },
  generationProgress: {
    start: () => invoke(IPC.generationProgressStart),
    stop: () => invoke(IPC.generationProgressStop),
    onChange: (listener) => {
      const handler = (_event: unknown, progress: AccountGenerationProgress) => listener(progress);
      subscribe(IPC.generationProgressChanged, handler);
      return () => unsubscribe(IPC.generationProgressChanged, handler);
    },
  },
  session: {
    status: () => invoke(IPC.sessionStatus),
    openLogin: () => invoke(IPC.sessionOpenLogin),
    onLoginCompleted: (listener) => {
      const handler = () => listener();
      subscribe(IPC.sessionLoginCompleted, handler);
      return () => unsubscribe(IPC.sessionLoginCompleted, handler);
    },
    openUrl: (url: string) => invoke(IPC.sessionOpenUrl, url),
    showPlatform: () => invoke(IPC.sessionShowPlatform),
    reloadPlatform: () => invoke(IPC.sessionReload),
  },
  platformView: {
    setVisible: (visible: boolean) => invoke(IPC.platformVisible, visible),
    isVisible: () => invoke(IPC.platformVisibleState),
    setBounds: (bounds: PlatformViewBounds) => invoke(IPC.platformBounds, bounds),
    onAutomationStateChange: (listener) => {
      const handler = (_event: unknown, state: PlatformAutomationState) => listener(state);
      subscribe(IPC.platformAutomationChanged, handler);
      return () => unsubscribe(IPC.platformAutomationChanged, handler);
    },
  },
  updates: {
    state: () => invoke(IPC.updateState),
    check: () => invoke(IPC.updateCheck),
    download: () => invoke(IPC.updateDownload),
    install: () => invoke(IPC.updateInstall),
    onStateChange: (listener) => {
      const handler = (_event: unknown, state: Parameters<typeof listener>[0]) => listener(state);
      subscribe(IPC.updateStateChanged, handler);
      return () => unsubscribe(IPC.updateStateChanged, handler);
    },
  },
  dshExtension: {
    status: () => invoke(IPC.dshExtensionStatus),
    install: () => invoke(IPC.dshExtensionInstall),
    installMobile: () => invoke(IPC.dshExtensionMobileInstall),
  },
  mobileAccess: {
    status: () => invoke(IPC.mobileAccessStatus),
    request: (apiPath: string, method = "GET", bodyText?: string) => invoke(IPC.mobileAccessRequest, apiPath, method, bodyText),
    clientBundle: () => invoke(IPC.mobileAccessClientBundle),
  },
  codexExtension: {
    status: () => invoke(IPC.codexExtensionStatus),
    install: (replaceExisting = false) => invoke(IPC.codexExtensionInstall, replaceExisting),
    openFolder: () => invoke(IPC.codexExtensionOpenFolder),
  },
  typeSafe: {
    status: () => invoke(IPC.typeSafeStatus),
    save: (apiKey: string) => invoke(IPC.typeSafeSave, apiKey),
    clear: () => invoke(IPC.typeSafeClear),
    test: () => invoke(IPC.typeSafeTest),
  },
  automation: {
    directorRun: (input: DirectorRunRequest) => invoke(IPC.automationDirectorRun, input),
  },
};

  (window as unknown as { xinying: XinyingApi }).xinying = api;
  document.documentElement.dataset.xinyingMobile = "1";
  return true;
}

