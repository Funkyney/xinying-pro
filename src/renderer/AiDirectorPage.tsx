import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { createPortal } from "react-dom";
import { LiquidGlassLayer } from "./liquid-presentation";
import { Bot, ChevronDown, Clapperboard, FolderOpen, Images, Maximize2, Minimize2, MoreHorizontal, NotebookPen, PanelLeft, Paperclip, RotateCcw, Send, Settings2, Square, SquarePen } from "lucide-react";
import type { AiAttachment, AiConversation, AiConversationDetail, AiConversationMessagesPage, AiEvent, AiGenerationPlan, AiGenerationPlanApplication, AiGenerationSubmission, AiSkill, AiStatus, AiWorkbenchRestoration } from "../shared/ai-contracts";
import { userFacingError } from "./interaction";
import { AiWorkspacePanel } from "./AiWorkspacePanel";
import { AiFullAccessSwitch } from "./AiFullAccessSwitch";
import { AiDirectorDock } from "./AiDirectorDock";
import { directorDockTabAfterClose } from "./ai-director-dock-tabs";
import { AiGenerationMaterialPreview, type AiPlanPreviewSelection } from "./AiGenerationMaterialPreview";
import { AiGenerationPlanPanel, type AiPlanTargetDraft } from "./AiGenerationPlanPanel";
import { AiGenerationTargetPicker } from "./AiGenerationTargetPicker";
import { generationTargetShortId } from "../shared/ai-generation-target-label";
import { homeQuickProjectBinding, homeQuickTargetReady } from "./home-quick-target";
import { AiChatAttachments, AiChatAttachmentPreview } from "./AiChatAttachments";
import { AiChatPromptInput } from "./AiChatPromptInput";
import { AiAssistantMessages, AiAssistantThread, AiAssistantViewport, renderAiAssistantInput } from "./AiAssistantThread";
import { pasteComposerFiles } from "./ai-composer-paste";
import { AiExecutionDetails, mergeExecutions } from "./AiExecutionDetails";
import { AiCreativeContextPanel } from "./AiCreativeContextPanel";
import { AiConversationRename } from "./AiConversationRename";
import { AiConversationHistory, useAiConversationHistory } from "./AiConversationHistory";
import { AiMessageContent } from "./AiMessageContent";
import { AiChatGeneration, AiChatGeneratedResult, type AiChatResultSelection } from "./AiChatGeneration";
import { AiChatResultEditor } from "./AiChatResultEditor";
import { AI_CHAT_RESULT_MIME, parseChatImageReference, type AiChatImageReference } from "../shared/ai-chat-references";
import { AiConversationMedia } from "./AiConversationMedia";
import { AiGenerationModelPicker } from "./AiGenerationModelPicker";
import { DirectorResizeHandle, savedDirectorWidths } from "./DirectorResizeHandle";
import { DirectorResizableWorkspace } from "./DirectorResizableWorkspace";
import { MessageSquarePlus } from "lucide-react";
import { AiModelPickerMenu } from "./AiModelPickerMenu";
import { AiHarnessMessageTraceView, AiHarnessQuestionCard, AiHarnessStatusBar } from "./AiHarnessPanel";
import { AI_SLASH_COMMANDS, type AiHarnessQuestionAnswer } from "../shared/ai-harness-contracts";
import { DEFAULT_AI_GENERATION_MODELS, type AiGenerationModels } from "../shared/ai-generation-models";
import { registerQuitDraft } from "./quit-drafts";
import { AiPendingConversationEvents, aiEventConversation, applyAiConversationEvent, mergeAiConversationRead, mergeAiGenerationSubmission, mergeAiMessages } from "./ai-conversation-events";
import "./ai-director.css";
import "./harness-glass-theme.css";

export function AiDirectorPage({ projectId, projectName, projectBinding, sharedTargetActive, historyHost, composerHost, homeQuick = false, onOpenDirector, composeRequest, onComposeConsumed, onSelectTarget = () => undefined, onSettings, onPlanApplied, onWorkbenchRestored, onGenerationStarted }: { projectId?: string; projectName?: string; projectBinding?: string; sharedTargetActive?: boolean; historyHost?: HTMLElement | null; composerHost?: HTMLElement | null; homeQuick?: boolean; onOpenDirector?(): void; composeRequest?: { token: string; text: string }; onComposeConsumed?(token: string): void; onSelectTarget?(): void; onSettings(): void; onPlanApplied?(result: AiGenerationPlanApplication): void | Promise<void>; onWorkbenchRestored?(result: AiWorkbenchRestoration): void | Promise<void>; onGenerationStarted?(result: AiGenerationSubmission): void | Promise<void> }) {
  const history = useAiConversationHistory();
  const historySearch = useRef<HTMLInputElement>(null);
  const historyToggle = useRef<HTMLButtonElement>(null);
  const historyFallback = useRef<HTMLDivElement>(null);
  // A portal's target never changes: relocating this carrier keeps History's
  // in-progress rename/group/search state mounted across responsive layouts.
  const [historyCarrier] = useState(() => document.createElement("div"));
  const [composerCarrier] = useState(() => document.createElement("div"));
  const composerFallback = useRef<HTMLDivElement>(null);
  const workspaceElement = useRef<HTMLDivElement>(null);
  const [columnWidths] = useState(savedDirectorWidths);
  const planDraft = useRef<{ id: string; flush(): Promise<void>; forTarget?: () => AiPlanTargetDraft } | null>(null);
  const registerPlanDraft = useCallback((id: string, flush: () => Promise<void>, forTarget?: () => AiPlanTargetDraft) => {
    const entry = { id, flush, forTarget }; planDraft.current = entry;
    return () => { if (planDraft.current === entry) planDraft.current = null; };
  }, []);
  const [historyFocus, setHistoryFocus] = useState(0);
  const [detail, setDetail] = useState<AiConversationDetail | null>(null);
  const [text, setText] = useState("");
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [error, setError] = useState("");
  const [stage, setStage] = useState("");
  const [sending, setSending] = useState(false);
  const [attaching, setAttaching] = useState(false);
  const [accessPending, setAccessPending] = useState(false);
  const accessChanging = useRef(false);
  const [managingConversations, setManagingConversations] = useState(false);
  const conversationManagement = useRef(false);
  const [dragging, setDragging] = useState(false);
  const [dockTab, setDockTab] = useState<string | null>(null);
  const dockTabSnapshot = useRef(dockTab);
  const [planUpdated, setPlanUpdated] = useState(false);
  useLayoutEffect(() => { dockTabSnapshot.current = dockTab; if (dockTab === "plan") setPlanUpdated(false); }, [dockTab]);
  const [previews, setPreviews] = useState<AiAttachment[]>([]);
  const [planPreviews, setPlanPreviews] = useState<AiPlanPreviewSelection[]>([]);
  const [resultPreviews, setResultPreviews] = useState<AiChatResultSelection[]>([]);
  const [resultEdits, setResultEdits] = useState<AiChatResultSelection[]>([]);
  const dockTabOrder = ["plan", "files", "media", "notes", ...previews.map(item => `preview:${item.id}`),
    ...resultPreviews.map(item => `result:${item.resultId}`), ...resultEdits.map(item => `result-edit:${item.resultId}`), ...planPreviews.map(planPreviewKey)];
  const closeDockTab = (key: string, returnTo?: string) => {
    setPreviews(current => current.filter(item => `preview:${item.id}` !== key));
    setResultPreviews(current => current.filter(item => `result:${item.resultId}` !== key));
    setResultEdits(current => current.filter(item => `result-edit:${item.resultId}` !== key));
    setPlanPreviews(current => current.filter(item => planPreviewKey(item) !== key));
    setDockTab(current => current === key && returnTo && dockTabOrder.includes(returnTo)
      ? returnTo : directorDockTabAfterClose(dockTabOrder, current, key));
  };
  const editChatResult = (selection: AiChatResultSelection) => {
    setResultPreviews(current => [...current.filter(item => item.resultId !== selection.resultId), selection]);
    setResultEdits(current => [...current.filter(item => item.resultId !== selection.resultId), selection]);
    setDockTab(`result-edit:${selection.resultId}`);
  };
  const previewChatResult = (selection: AiChatResultSelection) => {
    setResultPreviews(current => [...current.filter(item => item.resultId !== selection.resultId), selection]);
    setDockTab(`result:${selection.resultId}`);
  };
  const setPreviewAttachment = useCallback((attachment: AiAttachment | null) => {
    if (!attachment) { setPreviews([]); setPlanPreviews([]); setResultPreviews([]); setResultEdits([]); setDockTab(current => current?.includes("preview:") || current?.startsWith("result:") || current?.startsWith("result-edit:") ? null : current); return; }
    setPreviews(current => [...current.filter(item => item.id !== attachment.id), attachment]); setDockTab(`preview:${attachment.id}`);
    if (homeQuick) onOpenDirector?.();
  }, [homeQuick, onOpenDirector]);
  const closePreview = (id: string) => {
    closeDockTab(`preview:${id}`);
  };
  const [effort, setEffort] = useState("");
  const [modelChanging, setModelChanging] = useState(false);
  const directorModelChanging = useRef(false);
  const [directorModelPending, setDirectorModelPending] = useState(false);
  const generationModels = detail?.conversation.generationModels ?? DEFAULT_AI_GENERATION_MODELS;
  const [skills, setSkills] = useState<AiSkill[]>([]);
  const [filesOpen, setFilesOpen] = useDockPane("files", dockTab, setDockTab);
  const [historyCollapsed, setHistoryCollapsed] = useState(() => { const saved = localStorage.getItem("xinying:ai-history-collapsed"); return window.innerWidth < 1190 || saved === "true"; });
  const [desktopHistory, setDesktopHistory] = useState(() => window.innerWidth > 900);
  const historyPortaled = Boolean(historyHost && desktopHistory);
  useLayoutEffect(() => {
    const destination = historyPortaled ? historyHost : historyFallback.current;
    historyCarrier.className = historyPortaled ? "suite-director-history ai-director-page" : "suite-director-local-history";
    historyCarrier.dataset.collapsed = String(historyCollapsed);
    historyCarrier.style.display = historyPortaled ? "" : "contents";
    if (!destination || historyCarrier.parentElement === destination) return;
    const active = document.activeElement instanceof HTMLElement && historyCarrier.contains(document.activeElement) ? document.activeElement : null;
    destination.append(historyCarrier);
    if (active && !active.closest("[hidden], [inert]")) active.focus({ preventScroll: true });
  }, [historyCarrier, historyHost, historyPortaled, historyCollapsed]);
  useLayoutEffect(() => () => historyCarrier.remove(), [historyCarrier]);
  const [composerExpanded, setComposerExpanded] = useState(false);
  const promptInput = useRef<HTMLTextAreaElement>(null);
  // One real composer/provider/controller. Moving its fixed portal carrier
  // preserves attachments, models, permissions, drafts and in-flight sends.
  useLayoutEffect(() => {
    const destination = homeQuick && composerHost ? composerHost : composerFallback.current;
    composerCarrier.className = "ai-composer-carrier ai-director-page";
    composerCarrier.style.display = "contents";
    if (!destination || composerCarrier.parentElement === destination) return;
    const active = document.activeElement instanceof HTMLElement && composerCarrier.contains(document.activeElement) ? document.activeElement : null;
    const selection = active instanceof HTMLTextAreaElement ? [active.selectionStart, active.selectionEnd] as const : null;
    destination.append(composerCarrier);
    if (active?.isConnected && !active.closest("[hidden], [inert]")) {
      active.focus({ preventScroll: true });
      if (selection && active instanceof HTMLTextAreaElement) active.setSelectionRange(...selection);
    }
  }, [composerCarrier, composerHost, homeQuick, detail?.conversation.id]);
  useLayoutEffect(() => () => composerCarrier.remove(), [composerCarrier]);
  const directorMenu = useRef<HTMLDetailsElement>(null);
  const [mediaOpen, setMediaOpen] = useDockPane("media", dockTab, setDockTab);
  const [planOpen, setPlanOpen] = useDockPane("plan", dockTab, setDockTab);
  const [notesOpen, setNotesOpen] = useDockPane("notes", dockTab, setDockTab);
  useEffect(() => {
    if (dockTab?.startsWith("preview:") && !previews.some(item => dockTab === `preview:${item.id}`)) setDockTab("plan");
  }, [dockTab, previews]);
  const [renameOpen, setRenameOpen] = useState(false);
  const renameTrigger = useRef<HTMLButtonElement>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  // Browsing a located historical window never replaces the live conversation
  // snapshot (draft, streaming state, plan, permissions or generation receipt).
  const [messageWindow, setMessageWindow] = useState<AiConversationMessagesPage | null>(null);
  const [highlightedMessage, setHighlightedMessage] = useState<string | null>(null);
  const [locationRevision, setLocationRevision] = useState(0);
  const locationRequest = useRef(0), pendingLocation = useRef<string | null>(null);
  const visibleWindow = messageWindow?.conversationId === detail?.conversation.id ? messageWindow : null;
  const visibleMessages = useMemo(() => visibleWindow ? mergeAiMessages(visibleWindow.messages,
    (detail?.messages ?? []).filter(message => visibleWindow.messages.some(item => item.id === message.id))) : detail?.messages ?? [], [visibleWindow, detail?.messages]);
  const visibleExecutions = visibleWindow ? mergeExecutions(visibleWindow.executions,
    detail?.executions?.filter(record => visibleMessages.some(message => message.id === record.id))) : detail?.executions;
  const [newMessages, setNewMessages] = useState(false);
  const currentId = useRef<string | null>(null);
  // Keep each chat's last local edit even after it is saved: a read already in
  // flight may still contain the previous draft. Dirty entries are independent.
  const drafts = useRef(new Map<string, { text: string }>());
  const dirtyDrafts = useRef(new Set<string>());
  const draftTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const draftWrite = useRef<Promise<void>>(Promise.resolve());
  const composerOperation = useRef<"send" | "attachment" | "models" | null>(null);
  const skillRequests = useRef(new Map<string, object>());
  const selection = useRef(0);
  const detailSnapshot = useRef<AiConversationDetail | null>(null);
  const selectedSequence = useRef(-1);
  const pendingRead = useRef<{ id: string; request: number; events: AiPendingConversationEvents } | null>(null);
  useLayoutEffect(() => { detailSnapshot.current = detail; }, [detail]);
  const transcript = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const scrollConversation = useRef<string | null>(null);
  const restoreScroll = useRef<{ id: string; height: number; top: number } | null>(null);
  const attachmentPicker = useRef<HTMLDetailsElement>(null);
  const composerSettings = useRef<HTMLDetailsElement>(null);
  const [targetSyncing, setTargetSyncing] = useState(false);
  const [targetSyncRetry, setTargetSyncRetry] = useState(0);
  const replyBusy = sending || Boolean(detail?.messages.some(message => message.status === "streaming"));
  const target = detail?.conversation.generationTarget;
  const targetOutOfSync = Boolean(sharedTargetActive && detail && projectId && (target?.localProjectId !== projectId
    || JSON.stringify([target?.platformUrl, target?.workspaceId, target?.catalogProjectId]) !== projectBinding));
  const homeBinding = homeQuickProjectBinding(projectId, projectBinding, sharedTargetActive);
  const homeTargetReady = homeQuickTargetReady({ projectId, projectBinding, sharedTargetActive, target, syncing: targetSyncing, outOfSync: targetOutOfSync });
  const homeQuickBlocked = homeQuick && !homeTargetReady;
  useEffect(() => {
    // A menu opened on one surface must not reappear at stale coordinates after
    // the shared composer moves or a different project makes Home unavailable.
    for (const menu of [attachmentPicker.current, composerSettings.current]) if (menu) menu.open = false;
  }, [homeQuick, homeQuickBlocked]);
  const busy = replyBusy || targetSyncing || targetOutOfSync;
  useEffect(() => {
    if (!targetOutOfSync || replyBusy || attaching || !detail || detail.generationSubmission?.status === "running") { setTargetSyncing(false); return; }
    let live = true;
    setTargetSyncing(true);
    const owner = detail;
    let draft: AiPlanTargetDraft | undefined;
    void Promise.resolve().then(() => {
      if (!live) return null;
      draft = planDraft.current?.id === owner.conversation.id ? planDraft.current.forTarget?.() : undefined;
      return window.xinying.ai.followGenerationTarget(owner.conversation.id, {
        expectedRevision: owner.conversation.targetRevision ?? 0,
        expectedPlanRevision: draft?.revision ?? owner.generationPlan?.revision ?? 0, ...(draft ? { plan: draft.input } : {}),
      });
    }).then(value => {
      if (!live || !value) return;
      if (value.planSyncError) setError(`项目已同步，原方案保留但暂不能提交：${value.planSyncError}。可继续对话，调整素材后重新保存方案。`);
      if (value.generationPlan) draft?.accept(value.generationPlan);
      setDetail(current => {
        if (current?.conversation.id !== owner.conversation.id || (current.conversation.targetRevision ?? 0) > value.revision) return current;
        const next = { ...current, conversation: { ...current.conversation, projectId: value.conversation.projectId,
          generationTarget: value.conversation.generationTarget, targetRevision: value.conversation.targetRevision } };
        return value.generationPlan ? mergeGenerationPlan(next, value.generationPlan) : next;
      });
      void refreshList();
    }).catch(cause => { if (live) setError(`生成目标同步未完成：${userFacingError(cause)}。聊天和方案保留。`); })
      .finally(() => { if (live) setTargetSyncing(false); });
    return () => { live = false; };
  }, [detail?.conversation.id, projectId, projectBinding, sharedTargetActive, replyBusy, attaching, detail?.generationSubmission?.status, targetSyncRetry]);
  const returnHistoryFocus = () => {
    if (!historyCarrier.contains(document.activeElement)) return;
    const toggle = historyToggle.current;
    if (toggle && !toggle.disabled && !toggle.closest("[inert]")) toggle.focus({ preventScroll: true });
    else document.querySelector<HTMLElement>(window.innerWidth > 900 ? '.suite-navigation [aria-current="page"]' : '.global-tabbar [aria-current="page"]')?.focus({ preventScroll: true });
  };
  const setHistoryVisibility = (collapsed: boolean) => { if (collapsed) returnHistoryFocus(); setHistoryCollapsed(collapsed); localStorage.setItem("xinying:ai-history-collapsed", String(collapsed)); };
  useEffect(() => {
    let wide = window.innerWidth >= 1190;
    const resize = () => { setDesktopHistory(window.innerWidth > 900); const next = window.innerWidth >= 1190; if (next !== wide) { wide = next; const collapsed = !next || localStorage.getItem("xinying:ai-history-collapsed") === "true"; if (collapsed) returnHistoryFocus(); setHistoryCollapsed(collapsed); } };
    window.addEventListener("resize", resize); return () => window.removeEventListener("resize", resize);
  }, []);
  useLayoutEffect(() => {
    const input = promptInput.current; if (!input) return;
    const resize = () => { input.style.height = "auto"; input.style.height = `${composerExpanded ? Math.max(120, Math.min(300, window.innerHeight * .34)) : Math.max(document.documentElement.dataset.design === "floating" ? 34 : 52, Math.min(input.scrollHeight, window.innerHeight * .22, 180))}px`; };
    resize(); window.addEventListener("resize", resize); return () => window.removeEventListener("resize", resize);
  }, [text, composerExpanded, historyCollapsed, filesOpen, notesOpen, planOpen, mediaOpen, detail?.conversation.id, homeQuick, composerHost]);
  const refreshList = history.refresh;
  useLayoutEffect(() => { if (historyFocus) historySearch.current?.focus(); }, [historyFocus]);
  useEffect(() => {
    const outside = (event: PointerEvent) => { for (const menu of [attachmentPicker.current, directorMenu.current, composerSettings.current]) if (menu?.open && event.target instanceof Node && !menu.contains(event.target)) menu.open = false; };
    const escape = (event: KeyboardEvent) => {
      // A native dialog owns Escape/cancel while it is in the top layer. Do
      // not cancel its browser default or pull focus into a background menu.
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector("dialog[open]")) return;
      const menus = [attachmentPicker.current, directorMenu.current, composerSettings.current];
      const menu = menus.find(node => node?.open && event.target instanceof Node && node.contains(event.target)) ?? menus.find(node => node?.open);
      if (!menu) return;
      event.preventDefault(); menu.open = false; menu.querySelector("summary")?.focus();
    };
    document.addEventListener("pointerdown", outside); document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, []);
  const flushDraft = async () => {
    clearTimeout(draftTimer.current);
    const write = draftWrite.current.catch(() => undefined).then(async () => {
      while (dirtyDrafts.current.size) {
        for (const id of [...dirtyDrafts.current]) {
          const pending = drafts.current.get(id)!;
          await window.xinying.ai.updateConversation(id, { draft: pending.text });
          if (drafts.current.get(id) === pending) dirtyDrafts.current.delete(id);
        }
      }
    });
    draftWrite.current = write; await write;
  };
  useEffect(() => registerQuitDraft(flushDraft), []);
  const editText = (value: string) => {
    setText(value);
    if (!detail) return;
    drafts.current.set(detail.conversation.id, { text: value }); dirtyDrafts.current.add(detail.conversation.id);
    clearTimeout(draftTimer.current); draftTimer.current = setTimeout(() => { void flushDraft().catch(cause => setError(userFacingError(cause))); }, 300);
  };
  const consumedComposeRequests = useRef(new Set<string>());
  useEffect(() => {
    // Home's input island hands off text only. Adopt it through the same draft
    // edit path as typing, never create a conversation or submit a turn here.
    if (!composeRequest || !detail || currentId.current !== detail.conversation.id || pendingRead.current
      || busy || attaching || accessPending || modelChanging || managingConversations || composerOperation.current) return;
    if (consumedComposeRequests.current.has(composeRequest.token)) return;
    consumedComposeRequests.current.add(composeRequest.token);
    if (composeRequest.text.trim()) {
      const previous = drafts.current.get(detail.conversation.id)?.text ?? text;
      editText(previous.trim() ? `${previous}\n\n${composeRequest.text}` : composeRequest.text);
      promptInput.current?.focus({ preventScroll: true });
    }
    onComposeConsumed?.(composeRequest.token);
  }, [composeRequest, detail?.conversation.id, busy, attaching, accessPending, modelChanging, managingConversations, text, onComposeConsumed]);
  const load = async (id: string) => {
    const request = ++selection.current;
    let pending = { id, request, events: new AiPendingConversationEvents() }; pendingRead.current = pending;
    try {
      await flushDraft();
      if (request !== selection.current) return;
      for (let attempt = 0; attempt < 2; attempt++) {
        if (attempt) { pending = { id, request, events: new AiPendingConversationEvents() }; pendingRead.current = pending; }
        const beforeRead = drafts.current.get(id), baseline = detailSnapshot.current;
        const value = await window.xinying.ai.conversation(id);
        if (request !== selection.current) return;
        // Keep the outgoing composer editable, then persist the last keystroke
        // before adopting the destination. Events remain buffered throughout.
        await flushDraft();
        if (request !== selection.current) return;
        if (pending.events.overflow) {
          if (!attempt) continue; // One read-only recovery, never resend a turn.
          throw Error("本机对话更新过快，未覆盖当前内容。请重新打开目标对话；不会重新发送模型或生成请求。");
        }
        const latest = drafts.current.get(id);
        const next = latest && latest !== beforeRead ? { ...value, conversation: { ...value.conversation, draft: latest.text } } : value;
        const events = pending.events.after(value.eventSequence);
        const view = events.reduce(applyAiConversationEvent, next);
        selectedSequence.current = Math.max(currentId.current === id ? selectedSequence.current : -1, view.eventSequence ?? -1);
        if (currentId.current !== id) setPlanUpdated(false);
        currentId.current = id; pendingRead.current = null;
        locationRequest.current++; pendingLocation.current = null; setHistoryLoading(false); setMessageWindow(null); setHighlightedMessage(null);
        setDetail(current => events.reduce(applyAiConversationEvent, mergeAiConversationRead(current, next, baseline)));
        setText(view.conversation.draft); setPreviewAttachment(null); setError(view.activity?.error ?? ""); setStage(view.activity?.stage ?? ""); setNotesOpen(false); setMediaOpen(false); setRenameOpen(false); setPlanOpen(Boolean(view.generationPlan)); if (view.generationPlan) setFilesOpen(false);
        localStorage.setItem("xinying:ai-conversation", id); return true;
      }
    } catch (cause) {
      if (request === selection.current) setError(userFacingError(cause));
      if (cause instanceof Error && cause.message.includes("AI_CONVERSATION_REMOVED")) return "removed" as const;
    }
    finally { if (pendingRead.current?.request === request) pendingRead.current = null; }
  };
  useEffect(() => {
    let live = true;
    let statusReceived = false, statusSequence = -1;
    const acceptStatus = (value: AiStatus) => {
      setStatus(value);
      setEffort(current => current && !value.supportedEfforts.includes(current) ? "" : current);
    };
    // A lifecycle event is newer than the initial IPC snapshot. Its arrival
    // must also invalidate a late failure from that older read.
    void window.xinying.ai.status().then(value => { if (live && !statusReceived) acceptStatus(value); }).catch(cause => { if (live && !statusReceived) setError(userFacingError(cause)); });
    void window.xinying.ai.skills().then(value => { if (live) setSkills(value); }).catch(cause => { if (live) setError(userFacingError(cause)); });
    const remembered = localStorage.getItem("xinying:ai-conversation");
    // Restore directly even when the remembered chat is older than this page.
    const restoring = remembered ? load(remembered) : Promise.resolve(false);
    const initialSelection = selection.current;
    void refreshList().then(async values => {
      const restored = await restoring;
      if (!live || !values || remembered && restored !== "removed" || initialSelection !== selection.current) return;
      if (remembered) { localStorage.removeItem("xinying:ai-conversation"); setError(""); }
      const active = values.items[0]?.id;
      if (active) void load(active);
    }).catch(cause => { if (live) setError(userFacingError(cause)); });
    const unsubscribe = window.xinying.ai.onEvent((event: AiEvent) => {
      if (!live) return;
      if (event.type === "status") {
        if (event.sequence !== undefined && event.sequence <= statusSequence) return;
        statusReceived = true;
        if (event.sequence !== undefined) statusSequence = event.sequence;
        acceptStatus(event.status); return;
      }
      if (event.type === "api-diagnostics" || event.type === "seedance-evaluation") return;
      const id = aiEventConversation(event);
      if (id === pendingRead.current?.id) pendingRead.current.events.add(event);
      if (id !== currentId.current) return;
      if (event.sequence !== undefined && event.sequence <= selectedSequence.current) return;
      if (event.sequence !== undefined) selectedSequence.current = event.sequence;
      setDetail(current => current ? applyAiConversationEvent(current, event) : current);
      if (event.type === "message") {
        if (!event.message.generationDelivery && event.message.role === "assistant" && event.message.status === "streaming") setStage("正在回复");
        if (!event.message.generationDelivery && event.message.role === "assistant" && event.message.status !== "streaming") { setStage(event.message.status === "completed" ? "回复完成" : event.message.status === "interrupted" ? "已停止" : "回复失败"); void refreshList(); }
      } else if (event.type === "generation-plan") {
        const first = !detailSnapshot.current?.generationPlan;
        setPlanUpdated(dockTabSnapshot.current !== "plan");
        // Refresh the plan in place. Only the first plan with no active pane
        // opens automatically; a file/image comparison is never interrupted.
        if (first && window.innerWidth > 780) setDockTab(current => current ?? "plan");
      } else if (event.type === "stage") setStage(event.label);
      else if (event.type === "error") setError(event.message);
    });
    return () => { live = false; selection.current++; pendingRead.current = null; unsubscribe(); void flushDraft().catch(() => undefined); };
  }, []);
  const synchronizeTranscript = useCallback(() => {
    const element = transcript.current; const id = detail?.conversation.id ?? null;
    if (!element) return;
    const rows = element.querySelectorAll<HTMLElement>("[data-message-id]");
    if (rows.length !== visibleMessages.length || visibleMessages.some((message, index) => rows[index]?.dataset.messageId !== message.id)) return;
    if (scrollConversation.current !== id) {
      scrollConversation.current = id; pinned.current = true; restoreScroll.current = null; setNewMessages(false);
      element.scrollTop = element.scrollHeight; return;
    }
    if (pendingLocation.current) {
      const target = Array.from(element.querySelectorAll<HTMLElement>("[data-message-id]")).find(node => node.dataset.messageId === pendingLocation.current);
      if (target) {
        pendingLocation.current = null; pinned.current = false; restoreScroll.current = null;
        target.focus({ preventScroll: true });
        element.scrollTop += target.getBoundingClientRect().top - element.getBoundingClientRect().top - Math.max(0, (element.clientHeight - target.offsetHeight) / 2);
        return;
      }
    }
    const restore = restoreScroll.current;
    if (restore?.id === id) {
      restoreScroll.current = null; pinned.current = false;
      element.scrollTop = restore.top + element.scrollHeight - restore.height; return;
    }
    if (pinned.current) element.scrollTop = element.scrollHeight;
    else setNewMessages(true);
  }, [detail?.conversation.id, visibleMessages, locationRevision]);
  useLayoutEffect(synchronizeTranscript, [synchronizeTranscript]);
  useEffect(() => { if (!highlightedMessage) return; const timer = setTimeout(() => setHighlightedMessage(null), 2400); return () => clearTimeout(timer); }, [highlightedMessage, locationRevision]);
  const latestMessages = () => {
    locationRequest.current++; pendingLocation.current = null; setHistoryLoading(false); setMessageWindow(null); setHighlightedMessage(null);
    pinned.current = true; setNewMessages(false); setLocationRevision(value => value + 1);
    if (transcript.current) transcript.current.scrollTop = transcript.current.scrollHeight;
  };
  const locateMessage = async (messageId: string) => {
    const id = currentId.current;
    if (!id) return;
    const request = ++locationRequest.current;
    if (!visibleMessages.some(message => message.id === messageId)) {
      setHistoryLoading(true);
      try {
        const page = await window.xinying.ai.conversationMessages(id, { messageId, direction: "around" });
        if (currentId.current !== id || locationRequest.current !== request) return;
        if (page.conversationId !== id || !page.messages.some(message => message.id === messageId)) throw Error("没有找到该素材对应的原消息");
        setMessageWindow(page);
      } finally { if (locationRequest.current === request) setHistoryLoading(false); }
    }
    if (currentId.current !== id || locationRequest.current !== request) return;
    pinned.current = false; pendingLocation.current = messageId; setHighlightedMessage(messageId); setLocationRevision(value => value + 1);
  };
  const selectDirectorModel = async (model: string, providerId?: string) => {
    if (homeQuickBlocked) return;
    const canSwitchWhileBusy = (status?.engineMode ?? "harness") === "harness";
    if ((!canSwitchWhileBusy && (busy || status?.operationInProgress)) || directorModelChanging.current) return;
    directorModelChanging.current = true; setDirectorModelPending(true); setError("");
    try { const next = await window.xinying.ai.selectModel(model, providerId); setStatus(next); setEffort(""); }
    catch (cause) { setError(userFacingError(cause)); }
    finally { directorModelChanging.current = false; setDirectorModelPending(false); }
  };
  const togglePlanMode = async (enabled: boolean) => {
    if (!detail) return;
    try {
      const nextState = await window.xinying.ai.setPlanMode(detail.conversation.id, enabled);
      setDetail(current => current?.conversation.id === detail.conversation.id ? { ...current, harnessState: nextState } : current);
    } catch (cause) { setError(userFacingError(cause)); }
  };
  const answerHarnessQuestion = async (requestId: string, answers: AiHarnessQuestionAnswer[]) => {
    if (!detail) return;
    try {
      await window.xinying.ai.answerQuestion(detail.conversation.id, requestId, answers);
      setDetail(current => current?.conversation.id === detail.conversation.id && current.harnessState
        ? { ...current, harnessState: { ...current.harnessState, pendingQuestion: null } } : current);
    } catch (cause) { setError(userFacingError(cause)); }
  };
  const enqueueFollowUp = async () => {
    if (homeQuickBlocked || !detail || !text.trim()) return;
    const queuedText = text.trim();
    try {
      const nextState = await window.xinying.ai.enqueueMessage(detail.conversation.id, queuedText);
      setDetail(current => current?.conversation.id === detail.conversation.id ? { ...current, harnessState: nextState } : current);
      editText("");
      if (homeQuick) onOpenDirector?.();
    } catch (cause) { setError(userFacingError(cause)); }
  };
  const clearHarnessQueue = async () => {
    if (!detail) return;
    try {
      const nextState = await window.xinying.ai.clearQueue(detail.conversation.id);
      setDetail(current => current?.conversation.id === detail.conversation.id ? { ...current, harnessState: nextState } : current);
    } catch (cause) { setError(userFacingError(cause)); }
  };
  const create = async () => {
    if (sending || composerOperation.current || conversationManagement.current) return;
    conversationManagement.current = true; setManagingConversations(true);
    try { await flushDraft(); const next = await window.xinying.ai.createConversation(projectId); await history.showDeleted(false); await load(next.conversation.id); }
    catch (cause) { setError(userFacingError(cause)); }
    finally { conversationManagement.current = false; setManagingConversations(false); }
  };
  const manageConversations = async (ids: string[], deleted: boolean) => {
    if (conversationManagement.current || composerOperation.current || busy || attaching) throw Error("请等待当前操作完成，再管理对话");
    conversationManagement.current = true; setManagingConversations(true);
    const navigation = ++selection.current; pendingRead.current = null;
    try {
      await flushDraft();
      const changed = await (deleted ? window.xinying.ai.removeConversations({ ids, confirm: true }) : window.xinying.ai.restoreConversations({ ids, confirm: true }));
      if (deleted) {
        for (const id of changed) { drafts.current.delete(id); dirtyDrafts.current.delete(id); }
        if (changed.includes(localStorage.getItem("xinying:ai-conversation") ?? "")) localStorage.removeItem("xinying:ai-conversation");
      }
      if (navigation !== selection.current) return;
      const removedCurrent = deleted && currentId.current !== null && changed.includes(currentId.current);
      if (removedCurrent) {
        currentId.current = null; selectedSequence.current = -1; detailSnapshot.current = null;
        setDetail(null); setText(""); setPreviewAttachment(null); setRenameOpen(false); setFilesOpen(false); setNotesOpen(false); setPlanOpen(false); setMediaOpen(false); setError(""); setStage("");
      }
      history.removed(changed);
      const next = await refreshList();
      if (navigation === selection.current && removedCurrent && next?.items[0] && !history.deleted) await load(next.items[0].id);
    } finally { conversationManagement.current = false; setManagingConversations(false); }
  };
  const send = async (retryMessageId?: string) => {
    if (homeQuickBlocked || homeQuick && (!status?.configured || accessPending || modelChanging || directorModelPending
      || Boolean(detail?.conversation.draftAttachments?.length && !detail.conversation.workspace?.cloudAnalysis))) return;
    if (!detail || (!retryMessageId && !text.trim() && !detail.conversation.draftAttachments?.length) || busy || attaching || accessChanging.current || composerOperation.current || conversationManagement.current) return;
    const id = detail.conversation.id, submitted = text, submittedEdit = drafts.current.get(id);
    const attachmentIds = retryMessageId ? [] : (detail.conversation.draftAttachments ?? []).map(item => item.id);
    const navigation = selection.current;
    const consumedIds = attachmentIds;
    composerOperation.current = "send"; let accepted = false;
    latestMessages();
    setSending(true); setError(""); setStage(retryMessageId ? "正在重试回复，不重复执行工具" : "正在准备回复");
    // Explicit click/keyboard submission only. Never auto-send from a route or
    // mount effect, and never transfer the draft to a different conversation.
    if (homeQuick && !retryMessageId) onOpenDirector?.();
    try {
      await flushDraft();
      if (retryMessageId) {
        if (selection.current !== navigation || currentId.current !== id) return;
        await window.xinying.ai.retryReply(id, retryMessageId);
      } else {
        // User replacements/order/parameters must be visible to this turn's
        // versioned get_generation_context, even without a manual Save click.
        if (planDraft.current?.id === id) await planDraft.current.flush();
        if (selection.current !== navigation || currentId.current !== id) return;
        await window.xinying.ai.send({ conversationId: id, text: submitted, attachmentIds,
          expectedGenerationModelsRevision: detail.conversation.generationModelsRevision, ...(effort ? { effort } : {}),
          ...(detail.harnessState?.planMode ? { planMode: true } : {}) });
      }
      accepted = true;
      // Ordinary sends consume the submitted draft. A newer edit may be
      // textually identical, so preserve its edit identity. Reply-only retry
      // consumes nothing: do not re-save an already-persisted next edit/version.
      if (!retryMessageId && drafts.current.get(id) && drafts.current.get(id) !== submittedEdit) dirtyDrafts.current.add(id);
      await flushDraft();
      const updated = await window.xinying.ai.conversation(id);
      if (currentId.current === id) {
        if (updated.eventSequence !== undefined && updated.eventSequence >= selectedSequence.current && updated.activity) {
          setStage(updated.activity.stage);
          // An empty service error must not clear a separate local UI failure.
          if (updated.activity.error) setError(updated.activity.error);
        }
        selectedSequence.current = Math.max(selectedSequence.current, updated.eventSequence ?? -1);
        if (drafts.current.get(id) === submittedEdit) {
          drafts.current.set(id, { text: updated.conversation.draft });
          setText(updated.conversation.draft);
        }
        setDetail(current => mergeAfterSend(current, updated, consumedIds));
      }
      await refreshList();
    } catch (cause) {
      if (currentId.current === id) {
        setError(accepted ? `回复请求已接受，但本机记录刷新失败：${userFacingError(cause)}。请核对当前对话，不要重复发送。` : userFacingError(cause));
        setStage(accepted ? "回复请求已接受；本机记录未刷新" : "");
      }
    } finally { composerOperation.current = null; setSending(false); }
  };
  const selectGenerationModels = async (models: AiGenerationModels) => {
    if (homeQuickBlocked) return;
    if (!detail || busy || attaching || accessChanging.current || conversationManagement.current || composerOperation.current) return;
    const id = detail.conversation.id, navigation = selection.current;
    composerOperation.current = "models"; setModelChanging(true); setError("");
    let committed = false;
    try {
      // Commit human edits under the old choice first; the new choice must not
      // strand an unsaved material order or prompt behind a stale-model guard.
      if (planDraft.current?.id === id) await planDraft.current.flush();
      if (selection.current !== navigation || currentId.current !== id) return;
      const updated = await window.xinying.ai.updateConversation(id, { generationModels: models, expectedGenerationModelsRevision: detail.conversation.generationModelsRevision ?? 0 });
      committed = true;
      if (selection.current !== navigation || currentId.current !== id) return;
      setDetail(current => current?.conversation.id === id ? { ...current, conversation: { ...current.conversation, generationModels: updated.generationModels, generationModelsRevision: updated.generationModelsRevision } } : current);
      // The host atomically adapts an existing same-output proposal. Read its
      // new revision as well as the preference; never leave the right pane on
      // a stale model lock, or overwrite edits/messages from a newer event.
      const baseline = detailSnapshot.current;
      const refreshed = await window.xinying.ai.conversation(id);
      if (selection.current === navigation && currentId.current === id) setDetail(current => mergeAiConversationRead(current, refreshed, baseline));
    } catch (cause) { if (currentId.current === id) setError(committed ? `模型已切换，但方案刷新未完成：${userFacingError(cause)}。请重新打开当前对话核对；未提交生成。` : userFacingError(cause)); }
    finally { composerOperation.current = null; setModelChanging(false); }
  };
  const compactContext = async () => {
    const id = currentId.current, navigation = selection.current;
    const canCompact = Boolean(detail?.conversation.engineThreadId || ((status?.engineMode === "harness") && detail && detail.messages.length > 0));
    if (!id || !canCompact || busy || attaching || accessChanging.current || composerOperation.current || conversationManagement.current) return;
    composerOperation.current = "send"; setSending(true); setError("");
    try {
      await flushDraft();
      if (selection.current !== navigation || currentId.current !== id) return;
      await window.xinying.ai.compactContext(id, true);
      const baseline = detailSnapshot.current;
      const updated = await window.xinying.ai.conversation(id);
      if (currentId.current === id) setDetail(current => mergeAiConversationRead(current, updated, baseline));
      await refreshList();
    } catch (cause) { if (currentId.current === id) setError(userFacingError(cause)); }
    finally { composerOperation.current = null; setSending(false); }
  };
  const changeAttachments = async (operation: (id: string) => Promise<AiConversation | null>) => {
    if (homeQuickBlocked) return false;
    const id = currentId.current;
    if (!id || busy || attaching || accessChanging.current || composerOperation.current || conversationManagement.current) return false;
    const navigation = selection.current;
    composerOperation.current = "attachment";
    setAttaching(true); setError("");
    let changed = false;
    try {
      await flushDraft();
      if (currentId.current !== id || selection.current !== navigation) return false;
      const conversation = await operation(id);
      changed = Boolean(conversation);
      if (conversation && currentId.current === id) {
        setDetail(current => current?.conversation.id === id ? { ...current, conversation: { ...current.conversation, draftAttachments: conversation.draftAttachments, updatedAt: laterTimestamp(current.conversation.updatedAt, conversation.updatedAt) } } : current);
        setPreviews(current => current.filter(item => item.archive || conversation.draftAttachments?.some(next => next.id === item.id)));
      }
      await refreshList();
    } catch (cause) { if (currentId.current === id) setError(`${changed ? "附件已保存，但对话列表刷新失败，请勿重复添加：" : ""}${userFacingError(cause)}`); }
    finally { composerOperation.current = null; setAttaching(false); }
    return changed;
  };
  const referenceImage = (reference: AiChatImageReference) => changeAttachments(id => {
    if (reference.conversationId !== id) throw Error("请在素材所属的聊天中引用；跨聊天可先下载原件再添加附件");
    return window.xinying.ai.referenceChatMedia(id, reference.submissionId, reference.resultId,
      (detailSnapshot.current?.conversation.draftAttachments ?? []).map(item => item.id));
  });
  const rename = async (id: string, title: string) => {
    const updated = await window.xinying.ai.updateConversation(id, { title });
    // A late title receipt must not replace drafts, attachments or another chat.
    setDetail(current => current?.conversation.id === id ? { ...current, conversation: { ...current.conversation, title: updated.title, updatedAt: updated.updatedAt } } : current);
    history.renamed(updated);
  };
  const selectSkill = async (name: string) => {
    if (homeQuickBlocked) return;
    if (!detail || busy) return;
    const id = detail.conversation.id, request = {}; skillRequests.current.set(id, request);
    const accept = (updated: AiConversation) => {
      if (skillRequests.current.get(id) !== request) return;
      setDetail(current => current?.conversation.id === id ? { ...current, conversation: { ...current.conversation, skillName: updated.skillName, updatedAt: laterTimestamp(current.conversation.updatedAt, updated.updatedAt) } } : current);
    };
    try {
      const updated = await window.xinying.ai.updateConversation(id, { skillName: name === "__none" ? null : name });
      accept(updated);
    } catch (cause) {
      if (currentId.current !== id || skillRequests.current.get(id) !== request) return;
      setError(userFacingError(cause));
      // A failed latest request may follow a committed earlier choice whose
      // receipt is still delayed. Re-read only; never repeat the failed write.
      try { accept((await window.xinying.ai.conversation(id)).conversation); } catch { /* Keep the original save error if the local read also fails. */ }
    }
  };
  const earlier = async () => {
    if (visibleWindow) { await windowMessages("before"); return; }
    if (!detail?.olderCursor || historyLoading) return;
    const id = detail.conversation.id; setHistoryLoading(true);
    try {
      const page = await window.xinying.ai.conversation(id, detail.olderCursor);
      if (currentId.current === id) {
        const element = transcript.current;
        if (element) restoreScroll.current = { id, height: element.scrollHeight, top: element.scrollTop };
        setDetail(current => current ? { ...current, messages: [...page.messages, ...current.messages.filter(message => !page.messages.some(item => item.id === message.id))], executions: mergeExecutions(current.executions, page.executions), olderCursor: page.olderCursor } : current);
      }
    } catch (cause) { if (currentId.current === id) setError(userFacingError(cause)); }
    finally { setHistoryLoading(false); }
  };
  const windowMessages = async (direction: "before" | "after") => {
    const historyPage = visibleWindow, cursor = direction === "before" ? historyPage?.olderCursor : historyPage?.newerCursor;
    if (!historyPage || !cursor || historyLoading) return;
    const id = historyPage.conversationId, request = ++locationRequest.current; setHistoryLoading(true);
    try {
      const page = await window.xinying.ai.conversationMessages(id, { messageId: cursor, direction });
      if (currentId.current !== id || locationRequest.current !== request || page.conversationId !== id) return;
      const element = transcript.current;
      if (direction === "before" && element) restoreScroll.current = { id, height: element.scrollHeight, top: element.scrollTop };
      setMessageWindow(current => current?.conversationId === id ? { ...current,
        messages: direction === "before" ? mergeAiMessages(page.messages, current.messages) : mergeAiMessages(current.messages, page.messages),
        executions: mergeExecutions(current.executions, page.executions),
        ...(direction === "before" ? { olderCursor: page.olderCursor } : { newerCursor: page.newerCursor }),
      } : current);
    } catch (cause) { if (currentId.current === id && locationRequest.current === request) setError(userFacingError(cause)); }
    finally { if (locationRequest.current === request) setHistoryLoading(false); }
  };
  const conversationHistory = <AiConversationHistory key="director-history" history={history} current={detail?.conversation} hidden={historyCollapsed} disabled={sending || attaching || managingConversations} managementDisabled={busy || attaching || managingConversations || Boolean(status?.operationInProgress) || detail?.generationSubmission?.status === "running"} projectName={projectName} searchRef={historySearch} onCreate={() => { void create(); if (window.innerWidth <= 1190) setHistoryVisibility(true); }} onSelect={id => { void load(id); if (window.innerWidth <= 1190) setHistoryVisibility(true); }} onManage={manageConversations} onRename={rename} onClose={() => setHistoryVisibility(true)} />;
  const floatingDirector = document.documentElement.dataset.design === "floating";
  const quickCreate = <button type="button" className="ai-icon-button" title="新建对话" aria-label="快速新建导演对话" disabled={sending || attaching || managingConversations || accessPending} onClick={() => void create()}><SquarePen size={18} />{floatingDirector && <span>新建对话</span>}</button>;
  const paneShortcuts = <><button type="button" title="创作备忘" aria-label="切换创作备忘" aria-expanded={notesOpen} aria-controls="ai-creative-sidebar" disabled={!detail} onClick={() => { setNotesOpen(value => !value); setFilesOpen(false); setPlanOpen(false); }}><NotebookPen size={17} /><span className="ai-header-action-label">备忘</span></button><button type="button" title="本地文件" aria-label="切换本地文件工作区" aria-expanded={filesOpen} aria-controls="ai-file-sidebar" disabled={!detail} onClick={() => { setFilesOpen(value => !value); setPlanOpen(false); setNotesOpen(false); }}><FolderOpen size={17} /><span className="ai-header-action-label">本地文件</span></button><button type="button" title="对话素材" aria-label="切换对话素材" aria-expanded={mediaOpen} disabled={!detail} onClick={() => setMediaOpen(value => !value)}><Images size={17} /><span className="ai-header-action-label">素材</span></button></>;
  const directorModelLabel = <span className="ai-caption ai-chat-model">{status?.model || "未配置模型"}</span>;
  const generationTargetControl = detail && <AiGenerationTargetPicker conversation={detail.conversation} busy={replyBusy || targetSyncing || attaching || detail.generationSubmission?.status === "running"} onSelect={() => {
    if (directorMenu.current?.open) {
      directorMenu.current.open = false;
      directorMenu.current.querySelector("summary")?.focus({ preventScroll: true });
    }
    onSelectTarget();
  }} />;
  const skillPicker = <label className="ai-composer-skill" title="选择本次对话使用的 Skill"><span>Skill</span><select aria-label="本次对话 Skill" disabled={!detail || busy || attaching || modelChanging} value={detail?.conversation.skillName === null ? "__none" : detail?.conversation.skillName ?? ""} onChange={event => void selectSkill(event.target.value)}><option value="">自动 · Seedance20{skills.some(skill => skill.name === "seedance-20" && skill.enabled) ? "" : "（未启用）"}</option><option value="__none">不使用 Skill</option>{detail?.conversation.skillName && !skills.some(skill => skill.name === detail.conversation.skillName) && <option value={detail.conversation.skillName} disabled>{detail.conversation.skillName}（已移除）</option>}{skills.map(skill => <option key={skill.name} value={skill.name} disabled={!skill.enabled || Boolean(skill.loadError) || Boolean(skill.missingReferences.length)}>{skill.name}{skill.loadError ? "（文件不可用，请在设置修复）" : !skill.enabled ? "（已停用）" : skill.missingReferences.length ? "（依赖缺失）" : ""}</option>)}</select></label>;
  return <div className="ai-director-page">
    <h1 className="sr-only">AI 导演</h1>
    {createPortal(<>
      {historyPortaled && historyCollapsed && <button key="expand" type="button" className="suite-history-expand" aria-controls="ai-conversation-history" aria-expanded={false} onClick={() => { setHistoryVisibility(false); setHistoryFocus(value => value + 1); }}><PanelLeft size={15} />展开导演对话</button>}
      {conversationHistory}
    </>, historyCarrier)}
    <div ref={workspaceElement} style={columnWidths} data-history-collapsed={historyPortaled || historyCollapsed} data-history-portaled={historyPortaled || undefined} data-dock-open={Boolean(dockTab && detail)} className="ai-workspace ai-workspace-docked">
      {!historyPortaled && !historyCollapsed && <DirectorResizeHandle side="history" container={workspaceElement} />}
      {!historyPortaled && !historyCollapsed && <div className="ai-drawer-backdrop" aria-hidden="true" onClick={() => setHistoryVisibility(true)} />}
      <div ref={historyFallback} className="suite-director-history-fallback" style={{ display: "contents" }} />
      <DirectorResizableWorkspace container={workspaceElement} dockOpen={Boolean(dockTab && detail)}>
      <AiAssistantThread key={`thread:${detail?.conversation.id ?? "empty"}`} messages={visibleMessages} isRunning={replyBusy} disabled={!detail}>
      <section className="ai-chat" aria-label="导演对话" inert={managingConversations} aria-busy={managingConversations}>
        <header className="ai-chat-heading"><div>
          <button ref={historyToggle} type="button" className="ai-icon-button" title={historyCollapsed ? "展开对话历史" : "收起对话历史"} aria-label="对话历史" aria-controls="ai-conversation-history" aria-expanded={!historyCollapsed} disabled={managingConversations} onClick={() => { setHistoryVisibility(!historyCollapsed); if (historyCollapsed) setHistoryFocus(value => value + 1); }}><PanelLeft size={18} /><span className="sr-only">对话历史</span></button>
          {!floatingDirector && quickCreate}
          <button ref={renameTrigger} className="ai-conversation-title-trigger" type="button" title="重命名导演对话" aria-expanded={renameOpen} aria-controls="ai-conversation-rename" onClick={() => setRenameOpen(value => !value)} disabled={!detail}><span title={detail?.conversation.title}>{detail?.conversation.title ?? "AI 导演"}</span></button>
        </div><div>{!floatingDirector && directorModelLabel}{detail?.generationPlan && <button className="ai-header-plan" type="button" aria-label="切换生成方案" aria-expanded={planOpen} aria-controls="ai-plan-sidebar" onClick={() => { setPlanOpen(value => !value); setFilesOpen(false); setNotesOpen(false); }}><Clapperboard size={17} /><span className="ai-header-action-label">方案</span></button>}{!floatingDirector && paneShortcuts}
          <details ref={directorMenu} className="ai-director-more"><summary aria-label="导演更多选项" title="更多选项"><MoreHorizontal size={19} /></summary><div className="ai-director-more-menu">
            {floatingDirector && <div className="floating-director-shortcuts">{quickCreate}{paneShortcuts}</div>}
            {floatingDirector && generationTargetControl}
            <button type="button" disabled={!detail || !(detail.conversation.engineThreadId || (status?.engineMode === "harness" && detail.messages.length > 0)) || busy || attaching || managingConversations || !status?.configured} title="显式整理模型历史；保留本机完整记录和草稿，可能产生 API 费用" onClick={() => { if (directorMenu.current) directorMenu.current.open = false; void compactContext(); }}><RotateCcw size={16} />整理上下文</button>
            <button type="button" disabled={managingConversations} onClick={() => { if (directorMenu.current) directorMenu.current.open = false; onSettings(); }}><Settings2 size={16} />API 设置</button>
            {floatingDirector && directorModelLabel}
          </div></details>
        </div></header>
        {detail && renameOpen && <AiConversationRename key={`rename:${detail.conversation.id}`} title={detail.conversation.title} onSave={title => rename(detail.conversation.id, title)} onClose={() => { setRenameOpen(false); renameTrigger.current?.focus(); }} />}
        {!floatingDirector && generationTargetControl}
        {targetOutOfSync && <p className="ai-caption" role="status">{targetSyncing ? "正在同步当前项目，聊天和方案保留…" : "当前项目尚未同步到导演"}{!targetSyncing && <button type="button" onClick={() => setTargetSyncRetry(value => value + 1)}>重新同步</button>}</p>}
        {detail && <AiHarnessStatusBar state={detail.harnessState} disabled={attaching || managingConversations} onTogglePlanMode={enabled => void togglePlanMode(enabled)} onClearQueue={() => void clearHarnessQueue()} />}
        <div className="ai-transcript-area"><AiAssistantViewport className="ai-transcript" ref={transcript} role="log" aria-label="对话内容" aria-live="polite" onScroll={event => {
          const element = event.currentTarget; pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
          if (pinned.current) setNewMessages(false);
        }}>
          {visibleWindow && <div className="ai-history-window-notice" role="status"><span>正在查看素材所在的历史消息</span><button type="button" onClick={latestMessages}>返回最新对话</button></div>}
          {(visibleWindow ? visibleWindow.olderCursor : detail?.olderCursor) && <button type="button" disabled={historyLoading} onClick={() => void earlier()}>{historyLoading ? "正在加载…" : "加载更早的消息"}</button>}
          {!visibleMessages.length && !visibleExecutions?.length && <div className="ai-chat-empty"><Bot size={38} /><h2>从你的想法开始</h2><p>选择 Skill，开启输入框下方的“完全访问”，然后直接告诉导演素材文件夹路径。导演可读取资料、查看图片和分析音轨，整理可编辑的生成方案；提交心影生成仍需确认。</p>{!detail && <button type="button" className="primary" onClick={() => void create()}>新建对话</button>}</div>}
          {detail && <AiAssistantMessages onRendered={synchronizeTranscript}>{message => {
            const maintenance = message.operation === "context-compaction";
            return <article className={`ai-message ai-message-${message.role}${highlightedMessage === message.id ? " ai-message-located" : ""}`} key={message.id} data-message-id={message.id} tabIndex={-1}>
              <span className="ai-message-role">{maintenance ? "上下文整理" : message.role === "user" ? "你" : "AI 导演"}{message.status === "streaming" ? maintenance ? " · 整理中" : " · 正在回复" : message.status === "failed" ? " · 未完成" : message.status === "interrupted" ? " · 已停止" : ""}</span>
              {message.quickGeneration && <p className="ai-caption">{message.quickGeneration.options.modelName} · {message.quickGeneration.options.aspectRatio} · {message.quickGeneration.options.resolution} · {message.quickGeneration.options.count} 个任务 · {message.quickGeneration.message}</p>}
              {Boolean(message.attachments?.length) && <AiChatAttachments attachments={message.attachments!} onPreview={setPreviewAttachment} />}
              {message.harness && <AiHarnessMessageTraceView trace={message.harness} streaming={message.status === "streaming"} />}
              {message.generationDelivery ? <AiChatGeneration conversationId={detail.conversation.id} delivery={message.generationDelivery} imageEdit={message.imageEdit?.input} onReference={referenceImage} referenceDisabled={busy || attaching || accessPending} onReedit={editChatResult} onPreview={previewChatResult} /> : message.text || message.planDelivery ? <AiMessageContent message={message} /> : <div>{message.attachments?.length ? "" : message.status === "streaming" ? "正在思考…" : "未收到回复"}</div>}
              {visibleExecutions?.filter(record => record.id === message.id).map(record => <AiExecutionDetails key={record.id} record={record} />)}
              {!visibleWindow && !maintenance && message === detail.messages.filter(item => item.operation !== "generation-delivery").at(-1) && message.role === "assistant" && ["failed", "interrupted"].includes(message.status) && <div className="ai-reply-retry"><button type="button" disabled={busy || attaching || !status?.configured} onClick={() => void send(message.id)}><RotateCcw size={14} />重试回复</button><small>仅按已有对话重新回答，不执行工具或重复生成；可能产生模型 API 费用。下一条草稿保留。</small></div>}
            </article>;
          }}</AiAssistantMessages>}
          {visibleExecutions?.filter(record => !visibleMessages.some(message => message.id === record.id)).map(record => <AiExecutionDetails key={record.id} record={record} />)}
          {!visibleWindow && detail?.harnessState?.pendingQuestion && (
            <AiHarnessQuestionCard
              request={detail.harnessState.pendingQuestion}
              disabled={attaching || managingConversations}
              onSubmit={answers => answerHarnessQuestion(detail.harnessState!.pendingQuestion!.requestId, answers)}
            />
          )}
          {visibleWindow?.newerCursor && <button type="button" disabled={historyLoading} onClick={() => void windowMessages("after")}>加载更晚的消息</button>}
        </AiAssistantViewport>
        {(newMessages || visibleWindow) && <button type="button" className="ai-jump-latest" onClick={latestMessages}>回到最新消息 ↓</button>}
        </div>
        <div ref={composerFallback} className="ai-composer-fallback" style={{ display: "contents" }} />
        {createPortal(<form data-glass-host="" inert={managingConversations} className={`ai-composer${homeQuick ? " ai-composer-home-quick" : ""}${dragging ? " ai-composer-dragging" : ""}`} onSubmit={event => { event.preventDefault(); void send(); }}
        onPaste={event => {
          if (!(event.target instanceof HTMLTextAreaElement) && event.target !== event.currentTarget) return;
          pasteComposerFiles(event, { disabled: homeQuickBlocked || !detail || busy || attaching || accessPending || modelChanging,
            filePath: file => window.xinying.ai.droppedFilePath(file), add: paths => { void changeAttachments(id => window.xinying.ai.addAttachments(id, paths)); },
            native: () => { void changeAttachments(id => window.xinying.ai.pasteAttachments(id)); }, error: cause => setError(userFacingError(cause)) });
        }} onDragOver={event => {
          if (event.dataTransfer.types.includes("Files") || event.dataTransfer.types.includes(AI_CHAT_RESULT_MIME)) { event.preventDefault(); event.stopPropagation(); const blocked = homeQuickBlocked || !detail || busy || attaching || accessPending; event.dataTransfer.dropEffect = blocked ? "none" : "copy"; setDragging(!blocked); }
        }} onDragLeave={event => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false); }} onDrop={event => {
          const internal = event.dataTransfer.types?.includes(AI_CHAT_RESULT_MIME);
          if (!internal && !event.dataTransfer.types?.includes("Files") && !event.dataTransfer.files.length) return;
          event.preventDefault(); event.stopPropagation(); setDragging(false);
          if (homeQuickBlocked || !detail || busy || attaching || accessPending) return;
          try {
            if (internal) { void referenceImage(parseChatImageReference(event.dataTransfer.getData(AI_CHAT_RESULT_MIME))); return; }
            const paths = Array.from(event.dataTransfer.files).map(file => window.xinying.ai.droppedFilePath(file));
            if (!paths.length || paths.some(file => !file)) throw new Error("请拖入电脑上已保存的文件，或使用“附件”选择文件");
            void changeAttachments(id => window.xinying.ai.addAttachments(id, paths));
          } catch (cause) { setError(userFacingError(cause)); }
        }}>
          <LiquidGlassLayer />
          {homeQuick && <div className="home-quick-target" data-ready={homeTargetReady}>
            <button type="button" className="home-quick-target-select" aria-label="选择快捷创作项目与MCP对话" aria-haspopup="dialog" disabled={replyBusy || targetSyncing || attaching || managingConversations}
              title={homeTargetReady ? `${target!.name} · MCP ${target!.sessionId}` : "先绑定项目与 MCP 对话，再开始快捷创作"} onClick={onSelectTarget}>
              <FolderOpen size={15} /><span><strong>{homeTargetReady ? target!.name : projectName || "选择项目与 MCP 对话"}</strong><small>{homeTargetReady ? `MCP ${generationTargetShortId(target!.sessionId)}` : targetSyncing ? "正在同步目标…" : targetOutOfSync ? "待同步" : "待绑定"}</small></span><ChevronDown size={13} />
            </button>
            {detail ? <><button type="button" className="home-quick-conversation" title={`打开导演对话：${detail.conversation.title}`} onClick={onOpenDirector}>{detail.conversation.title}</button><button type="button" className="home-quick-new-conversation" disabled={!homeTargetReady || busy || attaching || accessPending || modelChanging || managingConversations} title="在当前项目与 MCP 对话下新建 AI 导演对话，不新建 MCP 会话" onClick={() => void create()}><SquarePen size={14} /><span>新建导演对话</span></button></>
              : <button type="button" className="home-quick-create" disabled={!homeBinding || managingConversations} onClick={() => void create()}>{managingConversations ? "正在准备…" : "新建导演对话"}</button>}
          </div>}
          {homeQuickBlocked && <p className="home-quick-binding-note" role="status">{!homeBinding ? "先选择项目与 MCP 对话，再开始快捷创作。" : !detail ? "项目已绑定，新建导演对话即可开始。" : targetSyncing ? "正在同步当前项目与 MCP 对话，草稿保留。" : "生成目标尚未就绪，请核对项目与 MCP 对话。"}{detail && targetOutOfSync && !targetSyncing && <button type="button" onClick={() => setTargetSyncRetry(value => value + 1)}>重新同步</button>}</p>}
          {dragging && <p className="ai-drop-feedback" role="status">松开以添加附件 · 发送后分析，不会直接上传心影或生成</p>}
          {attaching && <p className="ai-caption" role="status">正在准备附件原件，请稍候…</p>}
          {Boolean(detail?.conversation.draftAttachments?.length) && <AiChatAttachments compact conversationId={detail!.conversation.id} previewScope={JSON.stringify(detail!.conversation.workspace)} key={detail!.conversation.id} attachments={detail!.conversation.draftAttachments!} onPreview={setPreviewAttachment} disabled={homeQuickBlocked || busy || attaching || accessPending || modelChanging} onRemove={id => void changeAttachments(conversationId => window.xinying.ai.removeAttachment(conversationId, id))} onReorder={(expectedIds, attachmentIds) => changeAttachments(id => window.xinying.ai.reorderAttachments(id, { expectedIds, attachmentIds }))} />}
          {text.startsWith("/") && !text.includes("\n") && (() => {
            const matched = AI_SLASH_COMMANDS.filter(item => item.name.startsWith(text.trim().split(/\s+/)[0].toLowerCase()));
            if (!matched.length) return null;
            return (
              <div className="ai-slash-menu" role="listbox" aria-label="快捷命令">
                {matched.map(item => (
                  <button
                    key={item.name}
                    type="button"
                    role="option"
                    className="ai-slash-item"
                    onClick={() => {
                      editText(item.usage.includes("<") || item.usage.includes("[") ? `${item.name} ` : item.name);
                      promptInput.current?.focus();
                    }}
                  >
                    <code className="ai-slash-cmd">{item.usage}</code>
                    <span className="ai-slash-desc">{item.description}</span>
                  </button>
                ))}
              </div>
            );
          })()}
          <AiChatPromptInput key={`prompt:${detail?.conversation.id}`} inputRef={promptInput} value={text} attachments={detail?.conversation.draftAttachments ?? []} disabled={!detail || homeQuickBlocked} renderInput={renderAiAssistantInput}
            placeholder={status?.configured ? "描述想法，输入 @ 引用素材，或输入 / 使用 Harness 命令…（Ctrl / ⌘ + Enter 发送）" : "请先在 API 设置中配置自己的密钥"}
            onChange={editText} onSend={() => { if (busy && (status?.engineMode ?? "harness") === "harness" && text.trim()) void enqueueFollowUp(); else void send(); }} />
          <div className="ai-composer-toolbar"><div className="ai-composer-options">
            <details ref={attachmentPicker} className="ai-attachment-picker"><summary aria-label="添加对话附件" aria-disabled={homeQuickBlocked || !detail || busy || attaching} title="添加文件或目录，也可拖入已授权文件" onClick={event => { if (homeQuickBlocked || !detail || busy || attaching) event.preventDefault(); }}><Paperclip size={17} /></summary><div>
              <button type="button" disabled={homeQuickBlocked || !detail || busy || attaching} onClick={event => { event.currentTarget.closest("details")!.open = false; void changeAttachments(id => window.xinying.ai.pickAttachments(id, "files")); }}>添加文件／图片</button>
              <button type="button" disabled={homeQuickBlocked || !detail || busy || attaching || accessPending || modelChanging} onClick={event => { event.currentTarget.closest("details")!.open = false; void changeAttachments(id => window.xinying.ai.pasteAttachments(id)); }}>粘贴本机文件（Ctrl / ⌘ + V）</button>
              <button type="button" disabled={homeQuickBlocked || !detail || busy || attaching} onClick={event => { event.currentTarget.closest("details")!.open = false; void changeAttachments(id => window.xinying.ai.pickAttachments(id, "directory")); }}>引用目录</button>
              <button type="button" disabled={!detail} title="查看本对话生成的全部素材" onClick={event => { event.currentTarget.closest("details")!.open = false; setMediaOpen(true); if (homeQuick) onOpenDirector?.(); }}>对话素材</button>
              <p className="ai-caption">只添加本机引用，不上传心影</p>
            </div></details>
            {status?.configured && (
              <AiModelPickerMenu
                status={status}
                disabled={homeQuickBlocked || attaching || directorModelPending || ((status.engineMode ?? "harness") === "codex" && (busy || status.operationInProgress))}
                onSelect={(model, providerId) => selectDirectorModel(model, providerId)}
                onOpenSettings={onSettings}
              />
            )}
            <AiGenerationModelPicker value={generationModels} disabled={homeQuickBlocked || !detail || busy || attaching || accessPending || managingConversations || modelChanging} onChange={models => void selectGenerationModels(models)} />
            {!floatingDirector && skillPicker}
            {(floatingDirector || Boolean(status?.supportedEfforts.length)) && (
              <details ref={composerSettings} className="ai-composer-reasoning"><summary aria-label="更多导演参数" title="推理强度" aria-disabled={homeQuickBlocked} onClick={event => { if (homeQuickBlocked) event.preventDefault(); }}><Settings2 size={15} /></summary><div className="ai-quick-menu">
                {floatingDirector && skillPicker}
                {Boolean(status?.supportedEfforts.length) && <label>推理强度<select aria-label="推理强度" disabled={!detail || busy || attaching || modelChanging} value={effort} onChange={event => setEffort(event.target.value)}><option value="">默认推理强度</option>{status!.supportedEfforts.map(value => <option key={value} value={value}>{value}</option>)}</select></label>}
                <p>模型选择按对话保存；Agent 不自动更换模型。生成参数可直接在聊天中说明，生成仍需确认。</p>
              </div></details>
            )}
            {detail && <AiFullAccessSwitch compact key={detail.conversation.id} conversation={detail.conversation} busy={busy} disabled={homeQuickBlocked || attaching || managingConversations || accessPending || modelChanging}
              onPending={pending => { accessChanging.current = pending; setAccessPending(pending); }}
              onChanged={workspace => { const id = detail.conversation.id; if (currentId.current !== id) return; setPreviewAttachment(null); setFilesOpen(false); setDetail(current => current?.conversation.id === id ? { ...current, conversation: { ...current.conversation, workspace } } : current); }} />}
          </div><div className="ai-composer-actions"><button type="button" className="ai-icon-button" aria-label={composerExpanded ? "收起输入框" : "展开输入框"} title={composerExpanded ? "收起输入框" : "展开输入框，编辑长提示词"} aria-expanded={composerExpanded} aria-controls="ai-director-prompt" onClick={() => { setComposerExpanded(value => !value); promptInput.current?.focus(); }}>{composerExpanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}</button>{(homeQuick ? replyBusy : busy) ? <>
            {(status?.engineMode ?? "harness") === "harness" && text.trim() && (
              <button type="button" className="ai-composer-queue" disabled={homeQuickBlocked} title="插入下一轮执行队列" onClick={() => void enqueueFollowUp()}>
                <MessageSquarePlus size={15} /><span>排队</span>
              </button>
            )}
            <button type="button" className="ai-composer-submit" title="停止" onClick={() => { if (detail) void window.xinying.ai.interrupt(detail.conversation.id).catch(cause => setError(userFacingError(cause))); }}><Square size={15} /><span className="sr-only">停止</span></button>
          </> : <button className="primary ai-composer-submit" type="submit" title={homeQuickBlocked ? "请先绑定项目与 MCP 对话" : detail?.conversation.draftAttachments?.length && !detail.conversation.workspace?.cloudAnalysis ? "开启下方“完全访问”后可发送附件分析" : "发送（Ctrl / ⌘ + Enter）"} disabled={homeQuickBlocked || !detail || (!text.trim() && !detail.conversation.draftAttachments?.length) || attaching || accessPending || modelChanging || directorModelPending || !status?.configured || Boolean(detail.conversation.draftAttachments?.length && !detail.conversation.workspace?.cloudAnalysis)}><Send size={16} /><span className="sr-only">{homeQuick ? "发送并进入 AI 导演" : "发送"}</span></button>}</div></div>
          {detail?.conversation.skillName && !skills.some(skill => skill.name === detail.conversation.skillName) && <p className="ai-error">所选 Skill 已移除，请重新选择。</p>}
          <p className={stage ? "ai-caption ai-composer-status" : "sr-only"} role="status" aria-label="AI 执行状态">{stage || "草稿自动保存在本机"}</p>
          {error && <p className="ai-error" role="alert">{error}</p>}
        </form>, composerCarrier, "director-composer")}
      </section>
      </AiAssistantThread>
      {detail && <AiDirectorDock key={`dock:${detail.conversation.id}`} active={dockTab} onSelect={setDockTab} onCollapse={() => { setDockTab(null); promptInput.current?.focus(); }} tabs={[
        { id: "plan", label: planUpdated && !planOpen ? "生成方案 · 已更新" : "生成方案", content: <aside id="ai-plan-sidebar" className="ai-plan-sidebar">{detail.generationPlan ? <AiGenerationPlanPanel modelSelectionLocked={Boolean(detail.conversation.generationModels)} generationModels={detail.conversation.generationModels} generationModelsRevision={detail.conversation.generationModelsRevision} key={detail.conversation.id} registerForChat={registerPlanDraft} onMaterialPreview={input => { const key = planPreviewKey(input); setPlanPreviews(current => [...current.filter(item => planPreviewKey(item) !== key), input]); setDockTab(key); }} plan={detail.generationPlan} targetRevision={detail.conversation.targetRevision ?? 0} busy={busy || modelChanging} onChanged={plan => setDetail(current => mergeGenerationPlan(current, plan))} onApplied={onPlanApplied} onRestored={onWorkbenchRestored} submission={detail.generationSubmission} onSubmissionChanged={submission => {
        setDetail(current => current?.conversation.id === submission.conversationId ? { ...current, generationSubmission: mergeAiGenerationSubmission(current.generationSubmission, submission) } : current);
      }} onSubmitted={async submission => {
        setDetail(current => current?.conversation.id === submission.conversationId ? { ...current, generationSubmission: mergeAiGenerationSubmission(current.generationSubmission, submission) } : current);
        await onGenerationStarted?.(submission);
      }} /> : <div className="ai-dock-empty"><Clapperboard size={26} /><h2>生成方案</h2><p>和导演讨论创意后，方案会显示在这里，可以编辑、调整素材顺序并提交生成。</p></div>}</aside> },
        { id: "files", label: "本地文件", content: <div id="ai-file-sidebar" className="ai-file-sidebar"><AiWorkspacePanel key={detail.conversation.id} active={filesOpen} conversation={detail.conversation} onChanged={workspace => { setPreviewAttachment(null); setDetail(current => current?.conversation.id === detail.conversation.id ? { ...current, conversation: { ...current.conversation, workspace } } : current); }} onReference={path => void changeAttachments(id => window.xinying.ai.addAttachments(id, [path]))} /></div> },
        { id: "media", label: "对话素材", content: <div className="ai-file-sidebar"><AiConversationMedia key={detail.conversation.id} conversationId={detail.conversation.id} active={mediaOpen} referenceDisabled={busy || attaching || accessPending || modelChanging} onPreview={previewChatResult} onReedit={editChatResult} onReference={referenceImage} onLocate={locateMessage} /></div> },
        { id: "notes", label: "备忘", content: <div id="ai-creative-sidebar" className="ai-file-sidebar"><AiCreativeContextPanel key={detail.conversation.id} conversationId={detail.conversation.id} busy={busy} onClose={() => { setNotesOpen(false); document.querySelector<HTMLButtonElement>('[aria-controls="ai-creative-sidebar"]')?.focus(); }} /></div> },
        ...previews.map(item => ({ id: `preview:${item.id}`, label: item.name, onClose: () => closePreview(item.id), content: dockTab === `preview:${item.id}` ? <AiChatAttachmentPreview key={`${detail.conversation.id}:${item.id}`} conversationId={detail.conversation.id} attachment={item} docked canExport={Boolean(detail.conversation.workspace && detail.conversation.workspace.mode !== "read-only")} onClose={() => closePreview(item.id)} /> : null })),
        ...resultPreviews.map(item => { const key = `result:${item.resultId}`, close = () => closeDockTab(key); return { id: key, label: item.name, onClose: close, content: dockTab === key ? <AiChatGeneratedResult key={`${detail.conversation.id}:${key}`} conversationId={detail.conversation.id} selection={item} expanded onReference={referenceImage} referenceDisabled={busy || attaching || accessPending} onReedit={() => editChatResult(item)} /> : null }; }),
        ...resultEdits.map(item => { const key = `result-edit:${item.resultId}`; return { id: key, label: `编辑 · ${item.name}`, onClose: () => closeDockTab(key), content: <AiChatResultEditor key={`${detail.conversation.id}:${key}`} conversationId={detail.conversation.id} selection={item} onClose={() => closeDockTab(key, `result:${item.resultId}`)} /> }; }),
        ...planPreviews.map(item => { const key = planPreviewKey(item), close = () => closeDockTab(key); return { id: key, label: `${item.label} ${item.path.split(/[\\/]/).at(-1)}`, onClose: close, content: dockTab === key ? <AiGenerationMaterialPreview {...item} conversationId={detail.conversation.id} docked onClose={close} /> : null }; }),
      ]} />}
      </DirectorResizableWorkspace>
    </div>
  </div>;
}

function useDockPane(id: string, active: string | null, select: Dispatch<SetStateAction<string | null>>): [boolean, Dispatch<SetStateAction<boolean>>] {
  const set = useCallback<Dispatch<SetStateAction<boolean>>>(value => select(current => {
    const next = typeof value === "function" ? value(current === id) : value;
    return next ? id : current === id ? null : current;
  }), [id, select]);
  return [active === id, set];
}
function planPreviewKey(item: AiPlanPreviewSelection): string { return `plan-preview:${item.planId}:${item.revision}:${item.materialIndex}${item.draft ? `:draft:${encodeURIComponent(item.path)}` : ""}`; }

/** A local read may predate already delivered streaming/final events. Messages
 * only append while streaming and become immutable once terminal; never rewind
 * those events or discard history the user has already loaded. */
function mergeAfterSend(current: AiConversationDetail | null, received: AiConversationDetail, attachmentIds: string[]): AiConversationDetail | null {
  if (!current || current.conversation.id !== received.conversation.id) return current;
  const incomingSubmission = received.generationSubmission, existingSubmission = current.generationSubmission;
  const generationSubmission = incomingSubmission && (!existingSubmission || incomingSubmission.updatedAt > existingSubmission.updatedAt) ? incomingSubmission : existingSubmission;
  return { ...current,
    conversation: { ...current.conversation,
      title: current.conversation.title === "新的导演对话" ? received.conversation.title : current.conversation.title,
      engineThreadId: received.conversation.engineThreadId ?? current.conversation.engineThreadId,
      draft: received.conversation.draft,
      draftAttachments: (current.conversation.draftAttachments ?? []).filter(item => !attachmentIds.includes(item.id)),
      updatedAt: laterTimestamp(current.conversation.updatedAt, received.conversation.updatedAt),
    },
    messages: mergeAiMessages(current.messages, received.messages), executions: mergeExecutions(current.executions, received.executions),
    eventSequence: Math.max(current.eventSequence ?? -1, received.eventSequence ?? -1),
    activity: (received.eventSequence ?? -1) >= (current.eventSequence ?? -1) ? received.activity ?? current.activity : current.activity,
    generationPlan: current.generationPlan && (!received.generationPlan || current.generationPlan.revision >= received.generationPlan.revision) ? current.generationPlan : received.generationPlan,
    harnessState: received.harnessState ?? current.harnessState,
    generationSubmission,
  };
}

function laterTimestamp(current: string, received: string): string { return current > received ? current : received; }

function mergeGenerationPlan(detail: AiConversationDetail | null, plan: AiGenerationPlan): AiConversationDetail | null {
  if (!detail || detail.conversation.id !== plan.conversationId || detail.generationPlan && detail.generationPlan.revision >= plan.revision) return detail;
  return { ...detail, generationPlan: plan };
}
