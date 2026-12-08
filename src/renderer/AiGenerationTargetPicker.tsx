import { useEffect, useRef, useState } from "react";
import { ChevronDown, Plus, RefreshCw, Search } from "lucide-react";
import type { AiConversation, AiGenerationTarget, AiGenerationTargetState } from "../shared/ai-contracts";
import type { OfficialMcpProject, OfficialMcpProjectPage, PlatformConversation } from "../shared/contracts";
import { userFacingError } from "./interaction";
import { generationTargetDescription, generationTargetShortId } from "../shared/ai-generation-target-label";
import { AiGenerationBindingIdentity } from "./AiGenerationBindingIdentity";

/** Local binding is cheap to read. Opening this panel does not scan the web,
 * create a remote conversation, upload a file or submit a paid generation. */
export function AiGenerationTargetPicker({ conversation, busy, beforeChange, onChanged, currentProjectId, currentProjectBinding, planTargetRevision, rebind }: {
  conversation: AiConversation; busy: boolean; beforeChange(): Promise<void>; onChanged(conversation: AiConversation): void;
  currentProjectId?: string; currentProjectBinding?: string; planTargetRevision?: number;
  rebind?(target: AiGenerationTarget, revision: number): Promise<AiGenerationTargetState>;
}) {
  const [state, setState] = useState<AiGenerationTargetState | null>(null);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<PlatformConversation[]>([]);
  const [selectedSession, setSelectedSession] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [projectSource, setProjectSource] = useState<"local" | "official">("local");
  const [directory, setDirectory] = useState<OfficialMcpProjectPage | null>(null);
  const [query, setQuery] = useState(""); const [appliedQuery, setAppliedQuery] = useState("");
  const [selectedProject, setSelectedProject] = useState<OfficialMcpProject | null>(null);
  const request = useRef(0); const mounted = useRef(true); const pending = useRef(false);
  const panel = useRef<HTMLElement>(null); const trigger = useRef<HTMLButtonElement>(null);
  const readState = () => currentProjectId ? window.xinying.ai.generationTarget(conversation.id, currentProjectId) : window.xinying.ai.generationTarget(conversation.id);
  const accept = (value: AiGenerationTargetState) => { setState(value); setSelectedSession(value.target?.sessionId ?? value.workbenchTarget?.sessionId ?? ""); };
  useEffect(() => {
    mounted.current = true;
    const sequence = ++request.current;
    void readState().then(value => { if (mounted.current && sequence === request.current) accept(value); }).catch(cause => { if (mounted.current && sequence === request.current) setError(userFacingError(cause)); });
    return () => { mounted.current = false; request.current++; };
  }, [conversation.id, conversation.targetRevision, currentProjectId, currentProjectBinding]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (event.target instanceof Node && !panel.current?.contains(event.target)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { event.preventDefault(); setOpen(false); trigger.current?.focus(); } };
    document.addEventListener("pointerdown", outside); document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, [open]);
  const run = async (action: () => Promise<AiGenerationTargetState>, message: string) => {
    if (busy || pending.current) return;
    pending.current = true; setWorking(true); setError(""); setNotice(""); const sequence = ++request.current;
    try {
      await beforeChange();
      // Saving the outgoing composer can outlive this chat. Leaving does not
      // authorize starting a target change on its behalf after it disappears.
      if (!mounted.current || sequence !== request.current) return;
      const value = await action();
      if (mounted.current && sequence === request.current) { accept(value); setItems([]); setProjectSource("local"); setSelectedProject(null); setNotice(message); onChanged(value.conversation); }
    } catch (cause) {
      if (mounted.current && sequence === request.current) {
        setError(userFacingError(cause));
        try {
          const value = await readState();
          if (mounted.current && sequence === request.current) {
            // Cancelling a confirmation does not discard the human's pending
            // dropdown choice. A genuinely changed target must refresh it.
            if (value.revision === state?.revision && value.conversation.projectId === state?.conversation.projectId) setState(value);
            else accept(value);
          }
        } catch { /* Preserve original action error. */ }
      }
    } finally { pending.current = false; if (mounted.current) setWorking(false); }
  };
  const refresh = async () => {
    if (pending.current) return;
    pending.current = true; setWorking(true); setError(""); const sequence = ++request.current;
    try {
      const value = await readState();
      if (!mounted.current || sequence !== request.current) return;
      const rows = await window.xinying.ai.generationConversations(conversation.id);
      if (mounted.current && sequence === request.current) { accept(value); setItems(rows); }
    } catch (cause) { if (mounted.current && sequence === request.current) setError(userFacingError(cause)); }
    finally { pending.current = false; if (mounted.current) setWorking(false); }
  };
  const browse = async (search: string, page: number) => {
    if (busy || pending.current) return;
    pending.current = true; setWorking(true); setError(""); setNotice(""); setSelectedProject(null); const sequence = ++request.current;
    try {
      const value = await window.xinying.ai.generationProjects(conversation.id, search, page);
      if (mounted.current && sequence === request.current) { setDirectory(value); setAppliedQuery(search); }
    } catch (cause) { if (mounted.current && sequence === request.current) { setDirectory(null); setError(userFacingError(cause)); } }
    finally { pending.current = false; if (mounted.current) setWorking(false); }
  };
  const rows = new Map([...(state?.cachedConversations ?? []), ...items].map(item => [item.id, { id: item.id, title: item.title }]));
  for (const [target, label] of [[state?.target, "此 AI 对话的会话"], [state?.workbenchTarget, "工作台当前会话"]] as const) if (target?.sessionId && !rows.has(target.sessionId)) rows.set(target.sessionId, { id: target.sessionId, title: label });
  const disabled = busy || working || !state;
  const destination = currentProjectId ? state?.selectedTarget : state?.workbenchTarget;
  const bindingNeeded = Boolean(destination?.sessionId && (destination.localProjectId !== state?.target?.localProjectId || destination.platformUrl !== state?.target?.platformUrl
    || !state?.matchesWorkbench || planTargetRevision !== undefined && planTargetRevision !== state?.revision));
  return <section ref={panel} className="ai-target-picker" aria-label="AI 导演生成目标" aria-busy={working}>
    <button ref={trigger} type="button" className="ai-target-summary" aria-expanded={open} aria-controls="ai-generation-target-controls" title={state?.target ? generationTargetDescription(state.target) : undefined} onClick={() => setOpen(value => !value)}>
      <span><small>{state?.target && !state.matchesWorkbench ? "目标待确认" : "生成目标"}</small><strong>{state?.target ? `本地草稿：${state.target.name}` : "未绑定心影项目"}</strong>{state?.target && <span>心影项目 {generationTargetShortId(state.target.remoteProjectId)}</span>}<span>{state?.target?.sessionId ? `会话 ${generationTargetShortId(state.target.sessionId)}` : "可先创作，生成前选择会话"}</span></span><ChevronDown size={15} className={open ? "expanded" : ""} />
    </button>
    {rebind && bindingNeeded && destination && <div className="ai-target-rebind" role="status">
      <span>当前 MCP：{destination.name} · {generationTargetShortId(destination.sessionId)}</span>
      <button type="button" disabled={disabled} onClick={() => { if (state) void run(() => rebind(destination, state.revision), "已更新本对话的 MCP 绑定，聊天和方案已保留。"); }}>绑定到此对话</button>
    </div>}
    {open && <div id="ai-generation-target-controls" className="ai-target-controls">
      {state?.officialDirectoryAvailable && <div className="ai-target-sources" role="group" aria-label="AI 导演项目来源">
        <button type="button" aria-pressed={projectSource === "local"} disabled={working} onClick={() => setProjectSource("local")}>本地项目</button>
        <button type="button" aria-pressed={projectSource === "official"} disabled={disabled} onClick={() => { setProjectSource("official"); if (!directory) void browse("", 1); }}>官方项目</button>
      </div>}
      {projectSource === "official" ? <div className="ai-target-directory">
        <form className="ai-target-search" onSubmit={event => { event.preventDefault(); if (!disabled) void browse(query.trim(), 1); }}>
          <Search size={15} aria-hidden="true" /><input type="search" aria-label="搜索 AI 导演官方项目" placeholder="搜索项目、团队或 ID" maxLength={200} value={query} disabled={disabled} onChange={event => setQuery(event.target.value)} />
          <button type="submit" disabled={disabled}>{working ? "查询中…" : "搜索"}</button>
        </form>
        <div className="ai-target-directory-count" aria-live="polite"><span>{working ? "正在查询官方项目…" : directory ? `共 ${directory.total} 个项目 · 第 ${directory.page} 页` : "尚未读取官方目录"}</span><button type="button" aria-label="刷新 AI 导演官方项目" disabled={disabled} onClick={() => void browse(appliedQuery, directory?.page ?? 1)}><RefreshCw size={14} className={working ? "spinning" : ""} /></button></div>
        <div className="ai-target-directory-list" role="group" aria-label="AI 导演官方项目列表" aria-busy={working}>
          {!working && directory?.items.length === 0 && <p className="ai-caption">没有匹配项目，可换一个项目名或团队名。</p>}
          {directory?.items.map(item => <label key={item.contextRef} className={`ai-target-project-option${selectedProject?.contextRef === item.contextRef ? " selected" : ""}`}>
            <input type="radio" name="ai-official-project" checked={selectedProject?.contextRef === item.contextRef} disabled={disabled} onChange={() => setSelectedProject(item)} />
            <span><strong>{item.projectName}</strong><small>{[item.groupName, item.teamName || "个人空间"].filter(Boolean).join(" / ")} · {item.projectId.slice(0, 10)}</small></span>
          </label>)}
        </div>
        <div className="ai-target-directory-footer">
          {directory && <div className="ai-target-pagination"><button type="button" disabled={disabled || directory.page <= 1} onClick={() => void browse(appliedQuery, directory.page - 1)}>上一页</button><span>{directory.page} / {Math.max(1, Math.ceil(directory.total / directory.pageSize))}</span><button type="button" disabled={disabled || !directory.hasMore} onClick={() => void browse(appliedQuery, directory.page + 1)}>下一页</button></div>}
          <button type="button" title="查询和勾选不改变目标；使用时仅添加或选择本地引用，不新建远端项目、会话或任务" disabled={disabled || !selectedProject} onClick={() => { if (state && selectedProject) void run(() => window.xinying.ai.selectOfficialGenerationProject(conversation.id, selectedProject.contextRef, state.revision), "已选择官方项目并保留已有草稿；请选择已有心影会话，或明确新建。未创建远端会话、未生成。"); }}>使用此项目</button>
        </div>
        <p className="ai-caption">仅选择项目；心影会话另选，不提交生成。</p>
      </div> : <div className="ai-target-local"><div className="ai-target-local-fields">
      {state?.target && <details className="ai-target-binding"><summary>核对完整绑定 ID（本地记录）</summary><AiGenerationBindingIdentity target={state.target} /><p className="ai-caption">本地草稿名可以与官网项目名不同。以上 ID 是此 AI 对话保存的绑定，不代表已通过官方连接检查；不会按名称自动改绑。</p></details>}
      <label>本地草稿<select aria-label="AI 导演目标项目" value={state?.conversation.projectId ?? ""} disabled={disabled} onChange={event => {
        const projectId = event.target.value || null; if (state) void run(() => window.xinying.ai.selectGenerationProject(conversation.id, projectId, state.revision), "已保存此 AI 对话的项目；未上传、未生成。已有方案需重新保存确认。");
      }}><option value="">暂不绑定项目</option>{state?.projects.map(project => <option key={project.id} value={project.id}>{project.name}{project.bound ? "" : "（尚未绑定官网）"}</option>)}</select></label>
      <div className="ai-target-session"><label>心影会话<select aria-label="AI 导演目标心影会话" disabled={disabled || !state?.workbenchTarget} value={selectedSession} onChange={event => setSelectedSession(event.target.value)}><option value="">请选择会话</option>{[...rows.values()].map(item => <option key={item.id} value={item.id}>{item.title} · {item.id.slice(0, 10)}</option>)}</select></label><button type="button" aria-label="刷新 AI 导演心影会话" disabled={disabled || !state?.workbenchTarget} onClick={() => void refresh()}><RefreshCw size={15} className={working ? "spinning" : ""} /></button></div>
      <p className="ai-caption">Pro 保存创作对话和生成记录，官方 MCP 负责生成。这里只列出 Pro 已核实的官方会话，不代表官网完整会话列表；选择或新建不会提交生成，也不会操作网页。</p>
      {state?.target && !state.matchesWorkbench && <p className="ai-target-warning" role="status">工作台已切换至其他会话。此 AI 对话仍保留原目标；请明确选择会话，再重新保存方案。不会自动改绑。</p>}
      {state?.pendingCreation && <p className="ai-target-warning" role="status">{state.pendingCreation.message}</p>}
      </div><div className="ai-target-actions"><button type="button" disabled={disabled || !selectedSession || !state?.workbenchTarget} onClick={() => { if (state) void run(() => window.xinying.ai.selectGenerationConversation(conversation.id, { action: "select", sessionId: selectedSession, expectedRevision: state.revision }), "已明确选择心影会话。未生成；请重新保存生成方案。"); }}>使用所选会话</button><button type="button" disabled={disabled || !state?.workbenchTarget || Boolean(state?.pendingCreation)} onClick={() => { if (state) { const requestId = crypto.randomUUID(); void run(() => window.xinying.ai.selectGenerationConversation(conversation.id, { action: "new", requestId, expectedRevision: state.revision }), "已新建并绑定空白心影会话，未提交生成。"); } }}><Plus size={15} />新建心影会话</button></div></div>}
    </div>}
    {notice && <p className="ai-caption" role="status">{notice}</p>}
    {error && <p className="ai-error" role="alert">{error}</p>}
  </section>;
}
