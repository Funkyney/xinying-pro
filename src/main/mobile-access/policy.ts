import { IPC } from "../../shared/ipc";

// Deliberately enumerated. Registering a new desktop handler must never expose
// it remotely by default. Security settings, native dialogs, clipboard, shell,
// scripts, extension installation, app lifecycle and raw file APIs are desktop-only.
const channels = new Set<string>([
  IPC.dashboard, IPC.projectsList, IPC.projectsUpdate, IPC.projectsStudioHandoffs,
  IPC.platformProjectsCatalog, IPC.platformProjectsConversations, IPC.platformProjectsHistory,
  IPC.platformProjectsLocalHistory, IPC.platformProjectsSelect,
  IPC.websiteHistoryStatus, IPC.websiteHistoryConversations, IPC.websiteHistoryPage,
  IPC.websiteHistoryReuse, IPC.websiteHistoryCopy,
  IPC.generationCapabilities, IPC.generationProgressStart, IPC.generationProgressStop,
  IPC.referencesList, IPC.referencesReorder, IPC.referencesRole, IPC.referencesRemove,
  IPC.sharedMediaList, IPC.portraitsList, IPC.portraitsPlatformList,
  IPC.jobsList, IPC.jobsStatus, IPC.jobsEvents, IPC.jobsSubmission,
  IPC.resultsList, IPC.resultsLibrary, IPC.resultsProjectLibrary, IPC.resultsSync,
  IPC.resultsMark, IPC.resultsReuse, IPC.resultsPrepareHistoryEdit, IPC.resultsCopyHistoryEdit,
  IPC.resultsReuseState, IPC.sessionStatus, IPC.officialMcpStatus,
  IPC.officialMcpBoundConversation, IPC.officialMcpCapabilities,
  IPC.aiStatus, IPC.aiSkills, IPC.aiConversations, IPC.aiConversationHistory,
  IPC.aiConversation, IPC.aiConversationMessages, IPC.aiConversationMedia,
  IPC.aiConversationCreate, IPC.aiConversationOrganize, IPC.aiConversationGroup,
  IPC.aiConversationUpdate, IPC.aiCreativeContext, IPC.aiCreativeContextChange,
  IPC.aiSelectModel, IPC.aiSetPlanMode, IPC.aiAnswerQuestion, IPC.aiEnqueueMessage,
  IPC.aiClearQueue, IPC.aiSend, IPC.aiReplyRetry, IPC.aiCompactContext, IPC.aiInterrupt,
  IPC.aiGenerationTarget, IPC.aiGenerationProjects, IPC.aiGenerationConversations,
  IPC.aiGenerationTargetFollow, IPC.aiGenerationProjectSelect, IPC.aiGenerationConversationSelect,
  IPC.aiGenerationPlan, IPC.aiGenerationPlanSave, IPC.aiGenerationPlanApply,
  IPC.aiVideoReferenceAuthorization,
  IPC.aiGenerationPlanSubmit, IPC.aiGenerationPlanRepeat, IPC.aiGenerationSubmission,
  IPC.aiChatGenerationResult, IPC.aiChatGenerationEditSource, IPC.aiChatGenerationReuse,
  IPC.aiChatGenerationReuseState, IPC.aiChatGenerationEditReference,
  IPC.aiChatImageQuickEdit, IPC.aiChatImageQuickEditState, IPC.aiChatImageReference,
  IPC.aiChatMediaReference, IPC.aiGenerationMaterialPreview, IPC.aiGenerationMaterialPreviewCancel,
  IPC.aiGenerationSubmissionContinue, IPC.aiQuickGenerate,
  IPC.aiProjectMedia, IPC.aiProjectMediaReference, IPC.aiProjectMediaCancel,
  IPC.aiAttachmentRemove, IPC.aiAttachmentsReorder,
]);

const events = new Set<string>([IPC.aiEvent, IPC.generationProgressChanged]);
export const mobileChannelAllowed = (channel: string): boolean => channels.has(channel);
export const mobileEventAllowed = (channel: string): boolean => events.has(channel);
