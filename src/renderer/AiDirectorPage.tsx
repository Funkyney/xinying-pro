import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Bot, Clapperboard, FolderOpen, History, NotebookPen, Paperclip, RotateCcw, Send, Settings2, Square } from "lucide-react";
import type { AiAttachment, AiConversation, AiConversationDetail, AiEvent, AiGenerationPlan, AiGenerationPlanApplication, AiGenerationSubmission, AiSkill, AiStatus, AiWorkbenchRestoration } from "../shared/ai-contracts";
import { userFacingError } from "./interaction";
import { AiWorkspacePanel } from "./AiWorkspacePanel";
import { AiGenerationPlanPanel } from "./AiGenerationPlanPanel";
import { AiGenerationTargetPicker } from "./AiGenerationTargetPicker";
import { AiChatAttachments, AiChatAttachmentPreview } from "./AiChatAttachments";
import { AiExecutionDetails, mergeExecutions } from "./AiExecutionDetails";
import { AiCreativeContextPanel } from "./AiCreativeContextPanel";
import { AiConversationRename } from "./AiConversationRename";
import { AiConversationHistory, useAiConversationHistory } from "./AiConversationHistory";
import { AiProjectMediaPicker } from "./AiProjectMediaPicker";
import { registerQuitDraft } from "./quit-drafts";
import { AiPendingConversationEvents, aiEventConversation, applyAiConversationEvent, mergeAiConversationRead, mergeAiMessages } from "./ai-conversation-events";
import "./ai-director.css";

export function AiDirectorPage({ projectId, projectName, onSettings, onPlanApplied, onWorkbenchRestored, onGenerationStarted }: { projectId?: string; projectName?: string; onSettings(): void; onPlanApplied?(result: AiGenerationPlanApplication): void | Promise<void>; onWorkbenchRestored?(result: AiWorkbenchRestoration): void | Promise<void>; onGenerationStarted?(result: AiGenerationSubmission): void | Promise<void> }) {
  const history = useAiConversationHistory();
  const historySearch = useRef<HTMLInputElement>(null);
  const [historyFocus, setHistoryFocus] = useState(0);
  const [detail, setDetail] = useState<AiConversationDetail | null>(null);
  const [text, setText] = useState("");
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [error, setError] = useState("");
  const [stage, setStage] = useState("");
  const [sending, setSending] = useState(false);
  const [attaching, setAttaching] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [previewAttachment, setPreviewAttachment] = useState<AiAttachment | null>(null);
  const closePreview = useCallback(() => setPreviewAttachment(null), []);
  const [effort, setEffort] = useState("");
  const [skills, setSkills] = useState<AiSkill[]>([]);
  const [filesOpen, setFilesOpen] = useState(false);
  const [mediaOpen, setMediaOpen] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const renameTrigger = useRef<HTMLButtonElement>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [newMessages, setNewMessages] = useState(false);
  const currentId = useRef<string | null>(null);
  // Keep each chat's last local edit even after it is saved: a read already in
  // flight may still contain the previous draft. Dirty entries are independent.
  const drafts = useRef(new Map<string, { text: string }>());
  const dirtyDrafts = useRef(new Set<string>());
  const draftTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const draftWrite = useRef<Promise<void>>(Promise.resolve());
  const composerOperation = useRef<"send" | "attachment" | null>(null);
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
  const busy = sending || Boolean(detail?.messages.some(message => message.status === "streaming"));
  useEffect(() => { if (filesOpen || notesOpen || planOpen) setMediaOpen(false); }, [filesOpen, notesOpen, planOpen]);
  const refreshList = history.refresh;
  useLayoutEffect(() => { if (historyFocus) historySearch.current?.focus(); }, [historyFocus]);
  useEffect(() => {
    const outside = (event: PointerEvent) => { const menu = attachmentPicker.current; if (menu?.open && event.target instanceof Node && !menu.contains(event.target)) menu.open = false; };
    const escape = (event: KeyboardEvent) => { const menu = attachmentPicker.current; if (event.key === "Escape" && menu?.open) { event.preventDefault(); menu.open = false; menu.querySelector("summary")?.focus(); } };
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
        currentId.current = id; pendingRead.current = null;
        setDetail(current => events.reduce(applyAiConversationEvent, mergeAiConversationRead(current, next, baseline)));
        setText(view.conversation.draft); setPreviewAttachment(null); setError(view.activity?.error ?? ""); setStage(view.activity?.stage ?? ""); setNotesOpen(false); setMediaOpen(false); setRenameOpen(false); setPlanOpen(Boolean(view.generationPlan)); if (view.generationPlan) setFilesOpen(false);
        localStorage.setItem("xinying:ai-conversation", id); return;
      }
    } catch (cause) { if (request === selection.current) setError(userFacingError(cause)); }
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
    const initialSelection = selection.current;
    const remembered = localStorage.getItem("xinying:ai-conversation");
    // Restore directly even when the remembered chat is older than this page.
    if (remembered) void load(remembered);
    void refreshList().then(values => {
      if (!live || !values || remembered || initialSelection !== selection.current) return;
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
        if (event.message.role === "assistant" && event.message.status === "streaming") setStage("正在回复");
        if (event.message.role === "assistant" && event.message.status !== "streaming") { setStage(event.message.status === "completed" ? "回复完成" : event.message.status === "interrupted" ? "已停止" : "回复失败"); void refreshList(); }
      } else if (event.type === "generation-plan") {
        setPlanOpen(true); setFilesOpen(false); setNotesOpen(false);
      } else if (event.type === "stage") setStage(event.label);
      else if (event.type === "error") setError(event.message);
    });
    return () => { live = false; selection.current++; pendingRead.current = null; unsubscribe(); void flushDraft().catch(() => undefined); };
  }, []);
  useLayoutEffect(() => {
    const element = transcript.current; const id = detail?.conversation.id ?? null;
    if (!element) return;
    if (scrollConversation.current !== id) {
      scrollConversation.current = id; pinned.current = true; restoreScroll.current = null; setNewMessages(false);
      element.scrollTop = element.scrollHeight; return;
    }
    const restore = restoreScroll.current;
    if (restore?.id === id) {
      restoreScroll.current = null; pinned.current = false;
      element.scrollTop = restore.top + element.scrollHeight - restore.height; return;
    }
    if (pinned.current) element.scrollTop = element.scrollHeight;
    else setNewMessages(true);
  }, [detail?.conversation.id, detail?.messages.length, detail?.messages.at(-1)?.text]);
  const create = async () => {
    if (sending || composerOperation.current) return;
    try { await flushDraft(); const next = await window.xinying.ai.createConversation(projectId); await refreshList(); await load(next.conversation.id); }
    catch (cause) { setError(userFacingError(cause)); }
  };
  const send = async (retryMessageId?: string) => {
    if (!detail || (!retryMessageId && !text.trim() && !detail.conversation.draftAttachments?.length) || busy || attaching || composerOperation.current) return;
    const id = detail.conversation.id, submitted = text, submittedEdit = drafts.current.get(id);
    const attachmentIds = retryMessageId ? [] : (detail.conversation.draftAttachments ?? []).map(item => item.id);
    const navigation = selection.current;
    composerOperation.current = "send"; let accepted = false;
    setSending(true); setError(""); setStage(retryMessageId ? "正在重试回复，不重复执行工具" : "正在准备回复");
    try {
      await flushDraft();
      if (retryMessageId) {
        if (selection.current !== navigation || currentId.current !== id) return;
        await window.xinying.ai.retryReply(id, retryMessageId);
      } else await window.xinying.ai.send({ conversationId: id, text: submitted, attachmentIds, ...(effort ? { effort } : {}) });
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
        setDetail(current => mergeAfterSend(current, updated, attachmentIds));
      }
      await refreshList();
    } catch (cause) {
      if (currentId.current === id) {
        setError(accepted ? `回复请求已接受，但本机记录刷新失败：${userFacingError(cause)}。请核对当前对话，不要重复发送。` : userFacingError(cause));
        setStage(accepted ? "回复请求已接受；本机记录未刷新" : "");
      }
    } finally { composerOperation.current = null; setSending(false); }
  };
  const compactContext = async () => {
    const id = currentId.current, navigation = selection.current;
    if (!id || !detail?.conversation.engineThreadId || busy || attaching || composerOperation.current) return;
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
    const id = currentId.current;
    if (!id || busy || attaching || composerOperation.current) return false;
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
        setPreviewAttachment(current => current && conversation.draftAttachments?.some(item => item.id === current.id) ? current : null);
      }
      await refreshList();
    } catch (cause) { if (currentId.current === id) setError(`${changed ? "附件已保存，但对话列表刷新失败，请勿重复添加：" : ""}${userFacingError(cause)}`); }
    finally { composerOperation.current = null; setAttaching(false); }
    return changed;
  };
  const rename = async (id: string, title: string) => {
    const updated = await window.xinying.ai.updateConversation(id, { title });
    // A late title receipt must not replace drafts, attachments or another chat.
    setDetail(current => current?.conversation.id === id ? { ...current, conversation: { ...current.conversation, title: updated.title, updatedAt: updated.updatedAt } } : current);
    history.renamed(updated);
  };
  const selectSkill = async (name: string) => {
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
  return <div className="ai-director-page">
    <div className="page-heading"><div><span className="eyebrow">AI DIRECTOR</span><h1>AI 导演</h1><p>在心影Pro内构思、讨论和编写提示词。</p></div><div className="ai-director-heading-actions"><button type="button" disabled={!detail?.conversation.engineThreadId || busy || attaching || !status?.configured} title="显式整理模型历史；保留本机完整记录和草稿，可能产生 API 费用" onClick={() => void compactContext()}><RotateCcw size={16} />整理上下文</button><button type="button" aria-controls="ai-conversation-history" onClick={() => { setPlanOpen(false); setFilesOpen(false); setNotesOpen(false); setMediaOpen(false); setHistoryFocus(value => value + 1); }}><History size={16} />对话历史</button><button type="button" onClick={onSettings}><Settings2 size={16} />API 设置</button></div></div>
    <div className={`ai-workspace${(filesOpen || notesOpen || mediaOpen) && detail ? " ai-workspace-with-files" : ""}${planOpen && detail?.generationPlan ? " ai-workspace-with-plan" : ""}`}>
      <AiConversationHistory history={history} current={detail?.conversation} disabled={sending || attaching} projectName={projectName} searchRef={historySearch} onCreate={() => void create()} onSelect={id => void load(id)} />
      <section className="ai-chat" aria-label="导演对话">
        <header className="ai-chat-heading"><div><Bot size={20} /><button ref={renameTrigger} className="ai-conversation-title-trigger" type="button" title="重命名导演对话" aria-expanded={renameOpen} aria-controls="ai-conversation-rename" onClick={() => setRenameOpen(value => !value)} disabled={!detail}><span title={detail?.conversation.title}>{detail?.conversation.title ?? "开始一次创作"}</span></button></div><div><span className="ai-caption">GPT‑6.1 Sol</span>{detail?.generationPlan && <button type="button" aria-label="切换生成方案" aria-expanded={planOpen} aria-controls="ai-plan-sidebar" onClick={() => { setPlanOpen(value => !value); setFilesOpen(false); setNotesOpen(false); }}><Clapperboard size={17} />方案</button>}<button type="button" aria-label="切换创作备忘" aria-expanded={notesOpen} aria-controls="ai-creative-sidebar" disabled={!detail} onClick={() => { setNotesOpen(value => !value); setFilesOpen(false); setPlanOpen(false); }}><NotebookPen size={17} />备忘</button><button type="button" aria-label="切换本地文件工作区" aria-expanded={filesOpen} aria-controls="ai-file-sidebar" disabled={!detail} onClick={() => { setFilesOpen(value => !value); setPlanOpen(false); setNotesOpen(false); }}><FolderOpen size={17} />文件</button></div></header>
        {detail && renameOpen && <AiConversationRename key={`rename:${detail.conversation.id}`} title={detail.conversation.title} onSave={title => rename(detail.conversation.id, title)} onClose={() => { setRenameOpen(false); renameTrigger.current?.focus(); }} />}
        {detail && <AiGenerationTargetPicker key={detail.conversation.id} conversation={detail.conversation} busy={busy || attaching || detail.generationSubmission?.status === "running"} beforeChange={flushDraft} onChanged={conversation => {
          // Choosing a target does not own the composer, title, Skill or file
          // grant. Its receipt may have been captured before those changed.
          setDetail(current => current?.conversation.id === conversation.id && (conversation.targetRevision ?? 0) >= (current.conversation.targetRevision ?? 0) ? {
            ...current, conversation: { ...current.conversation, projectId: conversation.projectId, generationTarget: conversation.generationTarget,
              targetRevision: conversation.targetRevision, updatedAt: laterTimestamp(current.conversation.updatedAt, conversation.updatedAt) },
          } : current); void refreshList();
        }} />}
        <div className="ai-transcript-area"><div className="ai-transcript" ref={transcript} role="log" aria-label="对话内容" aria-live="polite" onScroll={event => {
          const element = event.currentTarget; pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
          if (pinned.current) setNewMessages(false);
        }}>
          {detail?.olderCursor && <button type="button" disabled={historyLoading} onClick={() => void earlier()}>{historyLoading ? "正在加载…" : "加载更早的消息"}</button>}
          {!detail?.messages.length && !detail?.executions?.length && <div className="ai-chat-empty"><Bot size={38} /><h2>从你的想法开始</h2><p>选择 Skill，或从右上角打开本地工作区。文件仅在你允许云端分析后才会交给模型；AI 可整理可编辑的生成方案，经你确认填入工作台，不会自动提交心影任务。</p>{!detail && <button type="button" className="primary" onClick={() => void create()}>新建对话</button>}</div>}
          {detail?.messages.map(message => {
            const maintenance = message.operation === "context-compaction";
            return <article className={`ai-message ai-message-${message.role}`} key={message.id}>
              <span className="ai-message-role">{maintenance ? "上下文整理" : message.role === "user" ? "你" : "AI 导演"}{message.status === "streaming" ? maintenance ? " · 整理中" : " · 正在回复" : message.status === "failed" ? " · 未完成" : message.status === "interrupted" ? " · 已停止" : ""}</span>
              {Boolean(message.attachments?.length) && <AiChatAttachments attachments={message.attachments!} onPreview={setPreviewAttachment} />}
              <div>{message.text || (message.attachments?.length ? "" : message.status === "streaming" ? "正在思考…" : "未收到回复")}</div>
              {detail.executions?.filter(record => record.id === message.id).map(record => <AiExecutionDetails key={record.id} record={record} />)}
              {!maintenance && message === detail.messages.at(-1) && message.role === "assistant" && ["failed", "interrupted"].includes(message.status) && <div className="ai-reply-retry"><button type="button" disabled={busy || attaching || !status?.configured} onClick={() => void send(message.id)}><RotateCcw size={14} />重试回复</button><small>仅按已有对话重新回答，不执行工具或重复生成；可能产生模型 API 费用。下一条草稿保留。</small></div>}
            </article>;
          })}
          {detail?.executions?.filter(record => !detail.messages.some(message => message.id === record.id)).map(record => <AiExecutionDetails key={record.id} record={record} />)}
        </div>
        {newMessages && <button type="button" className="ai-jump-latest" onClick={() => { pinned.current = true; setNewMessages(false); if (transcript.current) transcript.current.scrollTop = transcript.current.scrollHeight; }}>回到最新消息 ↓</button>}
        {detail && previewAttachment && <AiChatAttachmentPreview key={`${detail.conversation.id}:${previewAttachment.id}`} conversationId={detail.conversation.id} attachment={previewAttachment} canExport={Boolean(detail.conversation.workspace && detail.conversation.workspace.mode !== "read-only")} onClose={closePreview} />}</div>
        <form className={`ai-composer${dragging ? " ai-composer-dragging" : ""}`} onSubmit={event => { event.preventDefault(); void send(); }} onDragOver={event => {
          if (event.dataTransfer.types.includes("Files")) { event.preventDefault(); event.dataTransfer.dropEffect = busy || attaching ? "none" : "copy"; setDragging(true); }
        }} onDragLeave={event => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false); }} onDrop={event => {
          event.preventDefault(); setDragging(false);
          if (!detail || busy || attaching) return;
          try {
            const paths = Array.from(event.dataTransfer.files).map(file => window.xinying.ai.droppedFilePath(file));
            if (!paths.length || paths.some(file => !file)) throw new Error("请拖入电脑上已保存的文件，或使用“附件”选择文件");
            void changeAttachments(id => window.xinying.ai.addAttachments(id, paths));
          } catch (cause) { setError(userFacingError(cause)); }
        }}>
          {Boolean(detail?.conversation.draftAttachments?.length) && <><AiChatAttachments key={detail!.conversation.id} attachments={detail!.conversation.draftAttachments!} onPreview={setPreviewAttachment} disabled={busy || attaching} onRemove={id => void changeAttachments(conversationId => window.xinying.ai.removeAttachment(conversationId, id))} onReorder={(expectedIds, attachmentIds) => changeAttachments(id => window.xinying.ai.reorderAttachments(id, { expectedIds, attachmentIds }))} /><p className="ai-caption ai-attachment-permission">{detail?.conversation.workspace?.cloudAnalysis ? "发送前在本机归档文件原件（单条最多1GB）；目录仅引用。模型按授权分析，不上传心影；音视频先提供规格。" : "当前只保存附件引用；请先从“文件”允许云端模型分析，再发送。发送前会在本机归档文件原件。"}</p></>}
          <label className="sr-only" htmlFor="ai-director-prompt">给 AI 导演的消息</label><textarea id="ai-director-prompt" value={text} placeholder={status?.configured ? "描述你的想法…（Ctrl / ⌘ + Enter 发送）" : "请先在 API 设置中配置自己的密钥"} disabled={!detail} rows={3} onKeyDown={event => { if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void send(); } }} onChange={event => {
            editText(event.target.value);
          }} />
          <div className="ai-composer-toolbar"><div className="ai-composer-options">
            <details ref={attachmentPicker} className="ai-attachment-picker"><summary aria-label="添加对话附件" aria-disabled={!detail || busy || attaching} title="添加文件或目录，也可拖入已授权文件" onClick={event => { if (!detail || busy || attaching) event.preventDefault(); }}><Paperclip size={17} /></summary><div>
              <button type="button" disabled={!detail || busy || attaching} onClick={event => { event.currentTarget.closest("details")!.open = false; void changeAttachments(id => window.xinying.ai.pickAttachments(id, "files")); }}>添加文件／图片</button>
              <button type="button" disabled={!detail || busy || attaching} onClick={event => { event.currentTarget.closest("details")!.open = false; void changeAttachments(id => window.xinying.ai.pickAttachments(id, "directory")); }}>引用目录</button>
              <button type="button" disabled={!detail?.conversation.projectId || busy || attaching} title="从此对话关联项目中选择本机原件" onClick={event => { event.currentTarget.closest("details")!.open = false; setMediaOpen(true); setFilesOpen(false); setNotesOpen(false); setPlanOpen(false); }}>工作台素材／已有结果</button>
              <p className="ai-caption">只添加本机引用，不上传心影</p>
            </div></details>
            <select aria-label="本次对话 Skill" disabled={!detail || busy || attaching} value={detail?.conversation.skillName === null ? "__none" : detail?.conversation.skillName ?? ""} onChange={event => void selectSkill(event.target.value)}><option value="">自动使用 Seedance20{skills.some(skill => skill.name === "seedance-20" && skill.enabled) ? "" : "（未启用）"}</option><option value="__none">不使用 Skill</option>{detail?.conversation.skillName && !skills.some(skill => skill.name === detail.conversation.skillName) && <option value={detail.conversation.skillName} disabled>{detail.conversation.skillName}（已移除）</option>}{skills.map(skill => <option key={skill.name} value={skill.name} disabled={!skill.enabled || Boolean(skill.loadError) || Boolean(skill.missingReferences.length)}>{skill.name}{skill.loadError ? "（文件不可用，请在设置修复）" : !skill.enabled ? "（已停用）" : skill.missingReferences.length ? "（依赖缺失）" : ""}</option>)}</select>
            {detail?.conversation.skillName && !skills.some(skill => skill.name === detail.conversation.skillName) && <span className="ai-error">所选 Skill 已移除，请重新选择。</span>}
            {Boolean(status?.supportedEfforts.length) && <select aria-label="推理强度" value={effort} onChange={event => setEffort(event.target.value)}><option value="">默认推理强度</option>{status!.supportedEfforts.map(value => <option key={value} value={value}>{value}</option>)}</select>}
          </div><div>{busy ? <button type="button" onClick={() => { if (detail) void window.xinying.ai.interrupt(detail.conversation.id).catch(cause => setError(userFacingError(cause))); }}><Square size={15} />停止</button> : <button className="primary" type="submit" disabled={!detail || (!text.trim() && !detail.conversation.draftAttachments?.length) || attaching || !status?.configured || Boolean(detail.conversation.draftAttachments?.length && !detail.conversation.workspace?.cloudAnalysis)}><Send size={16} />发送</button>}</div></div>
          <p className="ai-caption ai-composer-status" role="status" aria-label="AI 执行状态">{stage || "草稿自动保存在本机"}</p>
          {error && <p className="ai-error" role="alert">{error}</p>}
        </form>
      </section>
      {notesOpen && detail && <aside id="ai-creative-sidebar" className="ai-file-sidebar"><AiCreativeContextPanel key={detail.conversation.id} conversationId={detail.conversation.id} busy={busy} onClose={() => { setNotesOpen(false); document.querySelector<HTMLButtonElement>('[aria-controls="ai-creative-sidebar"]')?.focus(); }} /></aside>}
      {mediaOpen && detail && <aside className="ai-file-sidebar"><AiProjectMediaPicker key={`${detail.conversation.id}:${detail.conversation.projectId ?? "unbound"}`} conversation={detail.conversation} busy={busy || attaching} onReference={items => changeAttachments(id => window.xinying.ai.referenceProjectMedia(id, items))} onDownload={item => changeAttachments(id => window.xinying.ai.downloadProjectResult(id, item))} onClose={() => { setMediaOpen(false); attachmentPicker.current?.querySelector("summary")?.focus(); }} /></aside>}
      {filesOpen && detail && <div id="ai-file-sidebar" className="ai-file-sidebar"><AiWorkspacePanel key={detail.conversation.id} conversation={detail.conversation} onChanged={workspace => { setPreviewAttachment(null); setDetail(current => current?.conversation.id === detail.conversation.id ? { ...current, conversation: { ...current.conversation, workspace } } : current); }} onReference={path => void changeAttachments(id => window.xinying.ai.addAttachments(id, [path]))} /></div>}
      {planOpen && detail?.generationPlan && <aside id="ai-plan-sidebar" className="ai-plan-sidebar"><button type="button" className="ai-plan-close" onClick={() => setPlanOpen(false)}>收起方案，返回对话</button><AiGenerationPlanPanel key={detail.conversation.id} plan={detail.generationPlan} targetRevision={detail.conversation.targetRevision ?? 0} busy={busy} onChanged={plan => setDetail(current => mergeGenerationPlan(current, plan))} onApplied={onPlanApplied} onRestored={onWorkbenchRestored} submission={detail.generationSubmission} onSubmissionChanged={submission => {
        setDetail(current => current?.conversation.id === submission.conversationId ? { ...current, generationSubmission: submission } : current);
      }} onSubmitted={async submission => {
        setDetail(current => current?.conversation.id === submission.conversationId ? { ...current, generationSubmission: submission } : current);
        await onGenerationStarted?.(submission);
      }} /></aside>}
    </div>
  </div>;
}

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
    generationSubmission,
  };
}

function laterTimestamp(current: string, received: string): string { return current > received ? current : received; }

function mergeGenerationPlan(detail: AiConversationDetail | null, plan: AiGenerationPlan): AiConversationDetail | null {
  if (!detail || detail.conversation.id !== plan.conversationId || detail.generationPlan && detail.generationPlan.revision >= plan.revision) return detail;
  return { ...detail, generationPlan: plan };
}
