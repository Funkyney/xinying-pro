import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Check, ChevronDown, History, MessageSquare, Pin, Plus, RefreshCw, Search } from "lucide-react";
import type { PlatformConversation, Project, WebsiteConversationDirectory } from "../../shared/contracts";
import { userFacingError } from "../interaction";
import { mergeOfficialConversation, mergeProjectConversations } from "../../shared/conversation-list";
import { WebsiteHistoryBrowser } from "./WebsiteHistoryBrowser";
import { readWebsiteHistoryDirectory, websiteHistoryStatusLabel, type WebsiteHistoryAccessState } from "../website-history-access";
import { WebsiteHistoryReadNotice } from "./WebsiteHistoryReadNotice";
import { isMobileViewport, useIsMobileViewport } from "../hooks/use-mobile-viewport";

export function conversationIdFromUrl(url?: string): string {
  try { return url ? new URL(url).searchParams.get("sessionId") ?? "" : ""; } catch { return ""; }
}

/** The same project-scoped conversation browser in the studio and project picker. */
export function ProjectConversations({ projectId, localProjectId, projectName, selectedId, beforeOpen, onOpened, onBusyChange, onHistoryReused, selectOnClick = false, activeWorkbench = false }: {
  projectId: string;
  localProjectId?: string;
  projectName: string;
  selectedId: string;
  beforeOpen?: () => Promise<unknown>;
  onOpened: (project: Project) => void | Promise<void>;
  onBusyChange?: (busy: boolean) => void;
  onHistoryReused?: (project: Project) => void | Promise<void>;
  /** Selection is explicit consent to verify this exact target; browsing is not. */
  selectOnClick?: boolean;
  /** Only the workbench may treat its already active binding as a no-op.
   * A project picker must still deliver onOpened to its parent. */
  activeWorkbench?: boolean;
}) {
  const [items, setItems] = useState<PlatformConversation[]>([]);
  const [officialConversation, setOfficialConversation] = useState<PlatformConversation | null>(null);
  const [query, setQuery] = useState("");
  const isMobile = useIsMobileViewport();
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => activeWorkbench && isMobileViewport());
  const [websiteCollapsed, setWebsiteCollapsed] = useState(() => activeWorkbench && isMobileViewport());
  const websitePanelId = useId();
  const [loading, setLoading] = useState(true);
  const [opening, setOpening] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [selectionIssue, setSelectionIssue] = useState<{ id?: string; detail: string; boundId?: string; confirmed?: Project } | null>(null);
  const [unverifiedIds, setUnverifiedIds] = useState<string[]>([]);
  const [websiteHistoryOpen, setWebsiteHistoryOpen] = useState(false);
  const [websiteHistoryId, setWebsiteHistoryId] = useState("");
  const [websiteDirectory, setWebsiteDirectory] = useState<WebsiteConversationDirectory | null>(null);
  const [websiteError, setWebsiteError] = useState("");
  const [websiteLoading, setWebsiteLoading] = useState(true);
  const [websiteAccess, setWebsiteAccess] = useState<WebsiteHistoryAccessState>("checking");
  const websiteSequence = useRef(0);
  const sequence = useRef(0);
  const openScope = useRef<object | null>(null);
  const openingRef = useRef<{ scope: object; release: () => void } | null>(null);
  const mounted = useRef(false);

  // A new committed scope gets a fresh identity even for A -> B -> A. A save
  // completing in an old scope must not send IPC; an already-sent open cannot
  // be cancelled here, but its result must not overwrite the new selection.
  useLayoutEffect(() => {
    const scope = {};
    openScope.current = scope;
    setOpening(null);
    setError("");
    setNotice("");
    setSelectionIssue(null);
    return () => {
      if (openScope.current === scope) openScope.current = null;
      const attempt = openingRef.current;
      if (attempt?.scope === scope) {
        openingRef.current = null;
        attempt.release();
      }
    };
  }, [projectId, localProjectId, selectedId]);

  const loadWebsite = async (force = false) => {
    const request = ++websiteSequence.current;
    setWebsiteError("");
    setWebsiteLoading(true);
    setWebsiteAccess("checking");
    const next = await readWebsiteHistoryDirectory(projectId, force);
    if (!mounted.current || request !== websiteSequence.current) return;
    setWebsiteDirectory(next.directory); setWebsiteAccess(next.state); setWebsiteError(next.error); setWebsiteLoading(false);
  };

  const load = async (force = false) => {
    const request = ++sequence.current;
    setLoading(true);
    setError("");
    const websiteRead = loadWebsite(force);
    // Resolve the confirmed local binding immediately, independently of a slow
    // or incomplete directory read. This does not call MCP or create a session.
    const officialRead = window.xinying.officialMcp.boundConversation(projectId, localProjectId).then(next => {
      if (mounted.current && request === sequence.current) setOfficialConversation(next);
    }).catch(() => { if (mounted.current && request === sequence.current) setOfficialConversation(null); });
    try {
      const next = await window.xinying.platformProjects.conversations(projectId);
      if (mounted.current && request === sequence.current) setItems(next);
    } catch (cause) {
      if (mounted.current && request === sequence.current) setError(userFacingError(cause));
    } finally {
      if (mounted.current && request === sequence.current) setLoading(false);
      await officialRead;
      await websiteRead;
    }
  };

  useEffect(() => {
    mounted.current = true;
    setItems([]);
    setOfficialConversation(null);
    setQuery("");
    setNotice("");
    setUnverifiedIds([]);
    setWebsiteDirectory(null); setWebsiteError(""); setWebsiteHistoryOpen(false); setWebsiteHistoryId("");
    const unsubscribe = window.xinying.session.onLoginCompleted(() => { void loadWebsite(true); });
    void load();
    return () => { unsubscribe(); mounted.current = false; sequence.current += 1; websiteSequence.current += 1; };
  }, [projectId, localProjectId]);

  const open = async (id?: string, confirmed?: Project): Promise<boolean> => {
    const scope = openScope.current;
    if (!scope || openingRef.current) return false;
    if (!confirmed && !selectionIssue && id && id === selectedId && beforeOpen && (!selectOnClick || activeWorkbench && officialConversation?.id === id)) {
      setSelectionIssue(null); setNotice("正在使用这条对话，无需重复切换或新建"); return true;
    }
    let released = false;
    const attempt = { scope, release: () => {
      if (released) return;
      released = true;
      onBusyChange?.(false);
    } };
    openingRef.current = attempt;
    const isCurrent = () => openScope.current === scope && openingRef.current === attempt;
    setOpening(id ?? "new");
    setError("");
    setNotice("");
    setSelectionIssue(null);
    onBusyChange?.(true);
    let stage: "save" | "open" | "apply" = confirmed ? "apply" : "save";
    let opened = confirmed;
    try {
      // A confirmed binding whose UI callback failed is retried locally only.
      // Do not resend a successful create/select or save the old target over it.
      if (!opened) {
        await beforeOpen?.();
        if (!isCurrent()) return false;
        stage = "open";
        opened = await window.xinying.platformProjects.open(projectId, id, localProjectId);
      }
      if (!isCurrent()) return false;
      const confirmedId = conversationIdFromUrl(opened.platformUrl);
      if (!confirmedId || (id && id !== confirmedId) || (!id && selectedId === confirmedId)) throw new Error("心影未确认所选对话编号，请刷新列表确认后再试");
      // Keep a confirmed empty conversation visible even if Heart's list takes
      // a moment to index it. Never invent a remote session ID client-side.
      if (!id) {
        const createdId = conversationIdFromUrl(opened.platformUrl);
        setItems((current) => [{ id: createdId, projectId, title: "新会话", updatedAt: new Date().toISOString(), isCurrent: false, source: "official-mcp" }, ...current.filter((item) => item.id !== createdId)]);
        setQuery("");
        setCollapsed(false);
      }
      stage = "apply";
      await onOpened(opened);
      if (isCurrent()) {
        setUnverifiedIds(current => current.filter(value => value !== confirmedId));
        setNotice(id ? "已切换，后续生成追加到这条对话" : "已新建空白会话，未提交生成");
      }
      return isCurrent();
    } catch (cause) {
      if (!isCurrent()) return false;
      if (stage === "save") setError(userFacingError(cause));
      else {
        // IPC can lose a response after commit. Read the local binding back;
        // never infer "old target preserved" from a rejected promise alone.
        let boundId: string | undefined;
        try {
          const binding = await window.xinying.officialMcp.boundConversation(projectId, localProjectId);
          if (!isCurrent()) return false;
          boundId = binding?.projectId === projectId ? binding.id : undefined;
          setOfficialConversation(binding);
        } catch { if (isCurrent()) setOfficialConversation(null); /* Unknown is not unchanged or expired. */ }
        if (!isCurrent()) return false;
        if (id && stage === "open") setUnverifiedIds(current => [...new Set([...current, id])]);
        setSelectionIssue({ id, detail: userFacingError(cause), boundId, ...(stage === "apply" && opened ? { confirmed: opened } : {}) });
      }
      return false;
    } finally {
      if (isCurrent()) { openingRef.current = null; setOpening(null); }
      attempt.release();
    }
  };

  const knownRows = mergeOfficialConversation(items, officialConversation, projectId);
  const rows = mergeProjectConversations(websiteDirectory?.items ?? [], knownRows, projectId);
  const normalized = query.trim().toLocaleLowerCase("zh-CN");
  const filtered = rows.filter((item) => !normalized || `${item.title} ${item.id} ${item.source === "official-mcp" ? "官方 MCP" : ""}`.toLocaleLowerCase("zh-CN").includes(normalized));
  const targets = filtered.filter(item => item.canContinue), historyRows = filtered.filter(item => item.hasWebsiteHistory);
  const selected = rows.find((item) => item.id === selectedId);
  // After an explicit switch, the local old binding is not proof of the remote
  // result. A failed promise may follow dispatch; remove the confirmed check
  // until an exact official readback succeeds, even when local data stayed put.
  const selectionUncertain = Boolean(selectionIssue && (!selectionIssue.confirmed
    || conversationIdFromUrl(selectionIssue.confirmed.platformUrl) !== selectedId));
  const showMobileSummary = Boolean(activeWorkbench && isMobile);
  return <aside className={`project-conversations${showMobileSummary ? " project-conversations-collapsible" : ""}${showMobileSummary && !mobileDrawerOpen ? " is-collapsed-mobile" : ""}`} aria-label={`${projectName}的对话`} aria-busy={loading || opening !== null}>
    <div className="project-conversations-context">
      <div className="project-conversations-context-text"><small>当前项目</small><strong title={projectName}>{projectName}</strong>{selected && <em className="project-conversations-active-pill">{selected.title} · {selected.id.slice(0, 8)}</em>}</div>
      {showMobileSummary && <button type="button" className="button ghost project-conversations-mobile-toggle" aria-expanded={mobileDrawerOpen} onClick={() => setMobileDrawerOpen(open => !open)}>{mobileDrawerOpen ? "收起对话" : "切换对话"}</button>}
    </div>
    <div className="project-conversations-drawer-body" hidden={showMobileSummary && !mobileDrawerOpen}>
    <label className="project-conversation-search"><Search size={15} /><input aria-label="搜索聊天" placeholder="搜索聊天" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
    <div className="project-conversations-heading">
      <button type="button" className="conversation-category-toggle" aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}><ChevronDown size={14} className={collapsed ? "collapsed" : ""} />MCP 生成目标</button>
      <div><button type="button" className="conversation-tool" aria-label="刷新对话" title="刷新官网历史及已保存 MCP 目标" disabled={loading || websiteLoading || opening !== null} onClick={() => void load(true)}><RefreshCw size={14} className={loading || websiteLoading ? "spinning" : ""} /></button><button type="button" className="conversation-tool" aria-label="新建会话" title="在当前项目新建 MCP 对话；保留编辑内容，不生成" disabled={opening !== null} onClick={() => void open()}><Plus size={17} /></button></div>
    </div>
    <div className="project-conversation-rows">
      <div className="project-mcp-conversations" hidden={collapsed}>
      {(loading || websiteLoading) && !rows.length && <div className="project-conversation-state" role="status">正在读取项目对话…</div>}
      <div role="group" aria-label="MCP 生成目标">{targets.map((item) => <div className="project-conversation-row" key={item.id}><button type="button" className={`project-conversation-item ${item.id === selectedId && !selectionUncertain ? "selected" : ""}`} aria-current={item.id === selectedId && !selectionUncertain ? "true" : undefined} title={`${item.title}\n${item.id}`} disabled={opening !== null} onClick={() => void open(item.id)}>
        <MessageSquare size={16} /><span><strong>{item.title}</strong><small>{opening === item.id ? "正在核实 MCP 会话可用性…" : item.id === selectedId ? `${selectionUncertain ? "工作台会话 · 待确认" : "当前生成目标"} · ${item.id.slice(0, 8)}` : unverifiedIds.includes(item.id) ? `暂未核实 · ${item.id.slice(0, 8)} · 可重新核实` : `已保存 · ${item.id.slice(0, 8)} · 点击核实使用`}</small></span>{opening === item.id ? <RefreshCw size={14} className="spinning" /> : item.id === selectedId && !selectionUncertain ? <Check size={15} /> : null}
      </button></div>)}</div>
      {!loading && !targets.length && <p className="project-conversation-state">{query ? "没有匹配的 MCP 目标" : "尚无已保存的 MCP 目标，可点击 ＋ 新建。官网历史在下方单独浏览。"}</p>}
      </div>
      <section className="project-website-history" aria-label="官网历史">
      <div className="project-conversations-heading">
        <button type="button" className="conversation-category-toggle" aria-label="官网历史" aria-expanded={!websiteCollapsed} aria-controls={websitePanelId} onClick={() => setWebsiteCollapsed(current => !current)}><ChevronDown size={14} className={websiteCollapsed ? "collapsed" : ""} />官网历史</button><History size={15} />
      </div>
      <div className="project-website-history-body" id={websitePanelId} hidden={websiteCollapsed}>
      <div className="website-history-access">
        <span role="status" data-state={websiteAccess}>{websiteHistoryStatusLabel(websiteAccess)}</span>
        <button type="button" className="button ghost" disabled={opening !== null} onClick={() => { setWebsiteHistoryId(""); setWebsiteHistoryOpen(true); }}>{websiteAccess === "login-required" ? "登录／查看官网历史" : "查看官网历史"}</button>
      </div>
      <div role="group" aria-label="官网历史来源">{historyRows.map(item => <button type="button" key={item.id} className="project-conversation-item" aria-label={`查看历史：${item.title}`} title={`只读历史 · ${item.id}`} disabled={opening !== null} onClick={() => { setWebsiteHistoryId(item.id); setWebsiteHistoryOpen(true); }}><History size={16} /><span><strong>{item.title}</strong><small>查看记录 · 可复制重新编辑</small></span>{item.isPinned ? <Pin size={13} /> : null}</button>)}</div>
      {!loading && !websiteLoading && !error && !filtered.length && <div className="project-conversation-state">{query ? "没有匹配的聊天" : !websiteDirectory?.complete ? "官网目录未完整读取，暂不能确认是否有旧对话" : "暂无对话，点击右上角 ＋ 新建会话"}</div>}
      {websiteLoading && rows.length > 0 && <div className="project-conversation-state" role="status">正在补全官网历史对话…</div>}
      {websiteError && <WebsiteHistoryReadNotice state={websiteAccess} detail={websiteError} />}
      {websiteDirectory?.warning && <div className="project-conversation-notice" role="status">{websiteDirectory.warning}</div>}
      </div>
      </section>
      {selectedId && !selected && !loading && <div className="project-conversation-state">已绑定对话 {selectedId.slice(0, 8)}…<br />列表中暂未找到，不会自动改绑。</div>}
    </div>
    {opening === "new" && <div className="project-conversation-state" role="status">正在新建会话…</div>}
    {error && <div className="project-conversation-error" role="alert"><span>{error}</span><button type="button" disabled={loading || opening !== null} onClick={() => void load()}>重新读取</button></div>}
    {selectionIssue && <section className="project-conversation-selection-issue" aria-label="MCP 会话切换提示">
      <div role="status"><strong>{selectionIssue.confirmed ? "目标已确认，界面同步未完成" : "暂未确认会话切换结果"}</strong>
        <p>{selectionIssue.confirmed ? `官方已确认会话 ${conversationIdFromUrl(selectionIssue.confirmed.platformUrl).slice(0, 8)}，请同步界面后再提交。` : selectionIssue.boundId ? `本地绑定为 ${selectionIssue.boundId.slice(0, 8)}，远端切换结果尚未确认；请核实生成目标后再提交。` : "请确认当前生成目标后再提交；不会自动改投其他会话。"}</p>
        {!selectionIssue.id && !selectionIssue.confirmed && <p>新建请求可能已到达官方，请先刷新列表确认，不要重复新建。</p>}
      </div>
      <div className="project-conversation-selection-actions">{selectionIssue.confirmed ? <button type="button" disabled={opening !== null} onClick={() => void open(selectionIssue.id, selectionIssue.confirmed)}>同步已确认目标</button> : selectionIssue.id ? <button type="button" disabled={opening !== null} onClick={() => void open(selectionIssue.id)}>重新核实所选会话</button> : <button type="button" disabled={loading || opening !== null} onClick={() => void load()}>刷新会话列表</button>}
        {selectionIssue.id && rows.some(row => row.id === selectionIssue.id && row.hasWebsiteHistory) && <button type="button" disabled={opening !== null} onClick={() => { setWebsiteHistoryId(selectionIssue.id!); setWebsiteHistoryOpen(true); }}>查看这条历史</button>}
      </div>
      <details><summary>查看技术详情</summary><p>{selectionIssue.detail}</p></details>
    </section>}
    {notice && <div className="project-conversation-notice" role="status">{notice}</div>}
    </div>
    <p className="project-conversations-footnote">MCP 用于生成；官网历史可查看、复用。</p>
    {websiteHistoryOpen && <WebsiteHistoryBrowser key={`${projectId}:${localProjectId ?? ""}`} projectId={projectId} localProjectId={localProjectId} projectName={projectName} beforeReuse={beforeOpen} onBusyChange={onBusyChange} onReused={onHistoryReused ?? onOpened} onClose={() => setWebsiteHistoryOpen(false)} initialSessionId={websiteHistoryId} generationSessionId={selectedId} />}
  </aside>;
}
