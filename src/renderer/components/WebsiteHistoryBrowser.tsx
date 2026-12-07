import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { LogIn, RefreshCw, Search, X } from "lucide-react";
import type { ConversationHistoryEntry, Project, WebsiteConversationDirectory } from "../../shared/contracts";
import { userFacingError } from "../interaction";
import { ConversationHistory } from "./ConversationHistory";
import { readWebsiteHistoryDirectory, websiteHistoryStatusLabel, type WebsiteHistoryAccessState } from "../website-history-access";
import { WebsiteHistoryReadNotice } from "./WebsiteHistoryReadNotice";

/** Browsing never changes MCP's target. Reuse is a separate explicit draft
 * operation; the backend re-reads the event and verifies both account identities. */
export function WebsiteHistoryBrowser({ projectId, localProjectId, projectName, beforeReuse, onReused, onClose, onBusyChange, initialSessionId = "", generationSessionId = "" }: {
  projectId: string; localProjectId?: string; projectName: string;
  beforeReuse?: () => Promise<unknown>; onReused(project: Project): void | Promise<void>; onClose(): void;
  onBusyChange?: (busy: boolean) => void;
  initialSessionId?: string;
  generationSessionId?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null), epoch = useRef(0), pendingReuse = useRef(false);
  const releaseBusy = useRef<(() => void) | null>(null);
  const reuseScope = useRef<object | null>(null);
  useLayoutEffect(() => {
    const scope = {}; reuseScope.current = scope;
    return () => { if (reuseScope.current === scope) reuseScope.current = null; };
  }, [projectId, localProjectId, generationSessionId]);
  const [directory, setDirectory] = useState<WebsiteConversationDirectory | null>(null);
  const [sessionId, setSessionId] = useState("");
  const [query, setQuery] = useState(""), [error, setError] = useState("");
  const [access, setAccess] = useState<WebsiteHistoryAccessState>("checking");
  const [readError, setReadError] = useState("");
  const [loading, setLoading] = useState(false), [reusing, setReusing] = useState(false);
  const load = async (force = false) => {
    const request = ++epoch.current; setLoading(true); setError(""); setReadError(""); setAccess("checking");
    const result = await readWebsiteHistoryDirectory(projectId, force);
    if (request !== epoch.current) return;
    setDirectory(result.directory); setAccess(result.state); setReadError(result.error);
    if (result.directory) {
      const value = result.directory;
      setSessionId(current => value.items.some(item => item.id === current) ? current
        : initialSessionId ? value.items.some(item => item.id === initialSessionId) ? initialSessionId : "" : value.items[0]?.id ?? "");
    } else setSessionId("");
    setLoading(false);
  };
  useEffect(() => {
    const node = dialog.current!, trigger = document.activeElement;
    if (!node.open) node.showModal();
    setDirectory(null); setSessionId(""); setQuery("");
    const unsubscribe = window.xinying.session.onLoginCompleted(() => { if (!pendingReuse.current) void load(true); });
    void load();
    return () => {
      unsubscribe();
      epoch.current++; releaseBusy.current?.(); node.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, [projectId]);
  const takeBusy = () => {
    pendingReuse.current = true; setReusing(true); onBusyChange?.(true);
    let released = false;
    const release = () => { if (!released) { released = true; onBusyChange?.(false); } };
    releaseBusy.current = release;
    return release;
  };
  const reuse = async (entry: ConversationHistoryEntry, acceptDefaults?: true) => {
    if (pendingReuse.current) return;
    const request = epoch.current, originalSession = sessionId;
    const scope = reuseScope.current;
    const current = () => Boolean(scope && reuseScope.current === scope && epoch.current === request);
    const release = takeBusy(); setError("");
    try {
      await beforeReuse?.();
      if (!current()) return;
      const value = await window.xinying.websiteHistory.copy(projectId, originalSession, entry.eventId, localProjectId || undefined, acceptDefaults);
      if (!current()) return;
      await onReused(value);
      onClose();
    } catch (cause) { if (epoch.current === request) setError(userFacingError(cause)); }
    finally { pendingReuse.current = false; release(); if (epoch.current === request) setReusing(false); }
  };
  const login = async () => {
    if (pendingReuse.current) return;
    const request = epoch.current, release = takeBusy(); setError("");
    try {
      await beforeReuse?.();
      if (request !== epoch.current) return;
      await window.xinying.session.openLogin();
      if (request === epoch.current) onClose();
    } catch (cause) { if (request === epoch.current) setError(userFacingError(cause)); }
    finally { pendingReuse.current = false; release(); if (request === epoch.current) setReusing(false); }
  };
  const normalized = query.trim().toLocaleLowerCase("zh-CN");
  const rows = directory?.items.filter(row => !normalized || `${row.title} ${row.id}`.toLocaleLowerCase("zh-CN").includes(normalized)) ?? [];
  return createPortal(<dialog ref={dialog} className="website-history-browser" aria-label="官网历史浏览" onCancel={event => { event.preventDefault(); if (!pendingReuse.current) onClose(); }}>
    <header><div><h2>{projectName} · 官网历史</h2><p>只读浏览，不切换 MCP 生成目标。重新编辑复制到工作台，不在旧会话提交。</p></div><button type="button" className="icon-button" aria-label="关闭官网历史" disabled={reusing} onClick={onClose}><X size={20} /></button></header>
    <div className="website-history-toolbar"><button type="button" className="button ghost" disabled={loading || reusing} onClick={() => void load(true)}><RefreshCw size={14} className={loading ? "spinning" : ""} />刷新官网对话</button><span role="status" data-state={access}>{websiteHistoryStatusLabel(access)}</span>{access !== "authenticated" && <button type="button" className="button ghost" disabled={loading || reusing} onClick={() => void login()}><LogIn size={14} />登录官网历史</button>}<span>{directory ? `${directory.items.length} 个对话${directory.complete ? "" : "（部分）"}` : loading ? "读取中…" : "尚未读取"}</span></div>
    {readError && <WebsiteHistoryReadNotice state={access} detail={readError} />}
    {error && <p className="project-conversation-error" role="alert">{error}</p>}
    {directory?.warning && <p className="project-conversation-notice" role="status">{directory.warning}</p>}
    {initialSessionId && directory && !directory.items.some(row => row.id === initialSessionId) && <p className="project-conversation-error" role="alert">所选官网对话不在本次目录中，未自动打开其他对话。请刷新确认。</p>}
    <div className="website-history-continuation"><span>历史来源：{directory?.items.find(row => row.id === sessionId)?.title ?? "未选择"}{sessionId ? ` · ${sessionId}` : ""}<br />生成目标：{generationSessionId ? `MCP 对话 ${generationSessionId}（回填时核实）` : "待选择；可先重新编辑，再在工作台选择或新建 MCP 对话"}。回填后可在左侧更换或新建 MCP 对话，不会使用官网旧会话代替生成目标。</span></div>
    {!localProjectId && <p className="project-conversation-notice">可直接重新编辑，本地草稿按需创建；不会切换 MCP 项目、新建官方对话或提交生成。</p>}
    <div className="website-history-layout"><aside><label className="project-conversation-search"><Search size={14} /><input aria-label="搜索官网历史对话" placeholder="搜索旧对话" value={query} disabled={reusing} onChange={event => setQuery(event.target.value)} /></label>
      <div className="website-history-session-list" aria-label="官网对话列表" aria-busy={loading}>{rows.map(row => <button type="button" key={row.id} className={`project-conversation-item${row.id === sessionId ? " selected" : ""}`} aria-current={row.id === sessionId ? "true" : undefined} disabled={reusing} onClick={() => setSessionId(row.id)}><span><strong>{row.title}</strong><small>{row.updatedAt ? new Date(row.updatedAt).toLocaleString("zh-CN") : row.id.slice(0, 10)}{row.isPinned ? " · 置顶" : ""}</small></span></button>)}{!loading && directory && !rows.length && <p>{!directory.complete && !directory.items.length ? "目录未完整读取，暂不能确认是否有历史对话" : "没有匹配的官网对话"}</p>}</div></aside>
      <main>{sessionId ? <ConversationHistory key={`${projectId}:${sessionId}`} projectId={projectId} sessionId={sessionId} channel="website" disabled={reusing} onEdit={(entry, _channel, acceptDefaults) => void reuse(entry, acceptDefaults)} /> : <p>选择官网对话，查看生成历史。</p>}</main>
    </div><footer>{reusing ? "正在核对原记录与 MCP 目标，未提交生成…" : "复用会复制提示词、原素材及顺序和参数；原记录保留，生成目标由你选择。不会自动新建对话或提交。"}</footer>
  </dialog>, document.body);
}
