import { useEffect, useRef, useState } from "react";
import { Film, Info, Maximize2, MoreHorizontal, PencilLine, RefreshCw } from "lucide-react";
import type { ConversationHistoryEntry, ConversationHistoryPage, ConversationHistorySource } from "../../shared/contracts";
import { historyMaterialPreviewUrls, historySourceKey, historySourceLabel, mergeConversationHistoryEntries } from "../../shared/conversation-history";
import { userFacingError } from "../interaction";
import { HistoryPreview } from "./HistoryPreview";
import { HistoryResultCover, HistoryResultViewer } from "./HistoryResultPreview";
import { StudioDisclosure, useStudioDisclosure } from "./StudioDisclosure";
import { DraftUpgradeButton } from "./DraftUpgradeButton";
import { historyDraftSource } from "../../shared/draft-upgrade";
export { HistoryPreview } from "./HistoryPreview";

export function ConversationHistory({ projectId, sessionId, selectedEventId, disabled, readOnly, onEdit, onOpenLibrary, channel = "official", catalogProjectId, presentation = "list" }: {
  projectId: string; sessionId: string; selectedEventId?: string; disabled?: boolean;
  channel?: "official" | "website" | "auto";
  catalogProjectId?: string;
  presentation?: "list" | "stage" | "strip";
  onOpenLibrary?(): void;
  readOnly?: boolean;
  onEdit: (entry: ConversationHistoryEntry, channel?: "official" | "website", acceptDefaults?: true) => void;
}) {
  const [storedExpanded, setStoredExpanded] = useStudioDisclosure("history");
  const [websiteExpanded, setWebsiteExpanded] = useState(true);
  const expanded = presentation === "strip" || (channel === "website" ? websiteExpanded : storedExpanded);
  const setExpanded = channel === "website" ? setWebsiteExpanded : setStoredExpanded;
  const [history, setHistory] = useState<ConversationHistoryPage | null>(null);
  const [localHistory, setLocalHistory] = useState<ConversationHistoryPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [localLoading, setLocalLoading] = useState(false);
  const [localError, setLocalError] = useState("");
  const [readErrors, setReadErrors] = useState<{ website?: string; official?: string }>({});
  const [resolvedChannel, setResolvedChannel] = useState<"official" | "website">(channel === "website" ? "website" : "official");
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [defaultsReview, setDefaultsReview] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ projectId: string; sessionId: string; entry: ConversationHistoryEntry; readChannel: "official" | "website" } | null>(null);
  const [stageKey, setStageKey] = useState<string | null>(null);
  const stageHost = useRef<HTMLDivElement>(null);
  const stageTools = useRef<HTMLDetailsElement>(null);
  const sequence = useRef(0);
  const inFlight = useRef(false);
  const load = async (beforeEventId?: string) => {
    if (!sessionId || inFlight.current) return;
    inFlight.current = true;
    const request = ++sequence.current;
    setLoading(true);
    if (!beforeEventId) setReadErrors({});
    const current = () => request === sequence.current;
    const checkPage = (page: ConversationHistoryPage) => {
      if (page.sessionId !== sessionId) throw Error("心影返回了其他对话的记录，请重试");
      return page;
    };
    const readLocal = async () => {
      if (channel === "website" || beforeEventId) return;
      setLocalLoading(true); setLocalError("");
      try {
        const page = checkPage(await window.xinying.platformProjects.localHistory(projectId, sessionId));
        if (current()) setLocalHistory(page);
      } catch (reason) {
        if (current()) setLocalError(userFacingError(reason));
      } finally { if (current()) setLocalLoading(false); }
    };
    const readRemote = async () => {
      let activeChannel: "official" | "website" = channel === "website" ? "website" : "official";
      try {
      let page: ConversationHistoryPage;
      if (channel === "auto") {
        if (beforeEventId) {
          activeChannel = resolvedChannel;
          page = activeChannel === "website" ? await window.xinying.websiteHistory.page(catalogProjectId!, sessionId, beforeEventId)
            : await window.xinying.platformProjects.history(projectId, sessionId, beforeEventId);
        } else {
          try {
            if (!catalogProjectId) throw Error("没有官网目录项目");
            page = checkPage(await window.xinying.websiteHistory.page(catalogProjectId, sessionId));
            activeChannel = "website";
          } catch (reason) {
            if (!current()) return;
            setReadErrors(previous => ({ ...previous, website: userFacingError(reason) }));
            page = await window.xinying.platformProjects.history(projectId, sessionId);
          }
        }
      } else page = channel === "website" ? await window.xinying.websiteHistory.page(projectId, sessionId, beforeEventId)
        : await window.xinying.platformProjects.history(projectId, sessionId, beforeEventId);
      if (!current()) return;
      checkPage(page);
      setResolvedChannel(activeChannel);
      setReadErrors(previous => ({ ...previous, [activeChannel]: undefined }));
      setHistory((previous) => {
        if (!beforeEventId || !previous) return page;
        return { ...page, entries: mergeConversationHistoryEntries(previous.entries, page.entries) };
      });
      } catch (reason) {
        if (current()) setReadErrors(previous => ({ ...previous, [activeChannel]: userFacingError(reason) }));
      }
    };
    try {
      // Local receipts do not queue behind the network, uploads, or website
      // directory. Each source can render or fail without erasing the others.
      await Promise.all([readLocal(), readRemote()]);
    } finally {
      if (current()) { setLoading(false); inFlight.current = false; }
    }
  };
  useEffect(() => {
    setHistory(null); setLocalHistory(null); setHoveredId(null); setPreview(null); setDefaultsReview(null); setReadErrors({}); setLocalError(""); setLoading(false); setLocalLoading(false); setStageKey(null); inFlight.current = false;
    if (expanded) void load();
    return () => { sequence.current += 1; };
  }, [projectId, sessionId, channel, catalogProjectId]);
  useEffect(() => {
    if (expanded && !history && !inFlight.current) void load();
  }, [expanded]);
  useEffect(() => {
    const pause = () => setHoveredId(null);
    window.addEventListener("blur", pause); document.addEventListener("visibilitychange", pause);
    return () => { window.removeEventListener("blur", pause); document.removeEventListener("visibilitychange", pause); };
  }, []);
  const entries = mergeConversationHistoryEntries(localHistory?.entries ?? [], history?.entries ?? []);
  const currentStageKey = [stageKey, selectedEventId].find(key => key && entries.some(entry => historySourceKey(entry.source) === key)) ?? (entries[0] ? historySourceKey(entries[0].source) : null);
  const currentStage = entries.find(entry => historySourceKey(entry.source) === currentStageKey);
  useEffect(() => {
    if (presentation !== "stage" || !stageKey) return;
    stageHost.current?.querySelector<HTMLButtonElement>('[data-stage-active="true"] .conversation-history-cover')?.focus({ preventScroll: true });
  }, [presentation, stageKey]);
  const hasError = Boolean(localError || readErrors.website || readErrors.official);
  const entryChannel = (entry: ConversationHistoryEntry) => entry.source.localJobId ? "official" : resolvedChannel;
  const editEntry = (entry: ConversationHistoryEntry, readChannel = entryChannel(entry), acceptDefaults?: true) => {
    if (disabled || readOnly || entry.editUnavailableReason) return;
    if (entry.editWarnings?.length && !acceptDefaults) { setDefaultsReview(historySourceKey(entry.source)); return; }
    setDefaultsReview(null);
    if (acceptDefaults) onEdit(entry, channel === "auto" ? readChannel : undefined, acceptDefaults);
    else if (channel === "auto") onEdit(entry, readChannel);
    else onEdit(entry);
  };
  const renderEntry = (entry: ConversationHistoryEntry) => <article key={historySourceKey(entry.source)} data-stage-active={presentation === "stage" && currentStageKey === historySourceKey(entry.source) || undefined} className={`conversation-history-entry${selectedEventId === historySourceKey(entry.source) ? " selected" : ""}`} onMouseEnter={() => setHoveredId(historySourceKey(entry.source))} onMouseLeave={() => setHoveredId((current) => current === historySourceKey(entry.source) ? null : current)}>
      <HistoryResultCover entry={entry} active={hoveredId === historySourceKey(entry.source) && !preview} onView={() => {
        if (presentation === "stage" && currentStageKey !== historySourceKey(entry.source)) { setHoveredId(null); setStageKey(historySourceKey(entry.source)); }
        else setPreview({ projectId, sessionId, entry, readChannel: entryChannel(entry) });
      }} onFocus={() => setHoveredId(historySourceKey(entry.source))} onBlur={() => setHoveredId((current) => current === historySourceKey(entry.source) ? null : current)} />
      {presentation !== "list" && <div className="floating-history-media-caption"><span className="floating-history-quality">{entry.settings.resolution && entry.settings.resolution !== "auto" ? `预览 · ${entry.settings.resolution.toUpperCase()}` : "生成预览"}</span><h3 title={entry.prompt}>{entry.prompt || "生成记录"}</h3><p>{[entry.settings.duration ? `${entry.settings.duration} 秒` : "", entry.settings.aspectRatio, entry.settings.modelName].filter(Boolean).join(" · ")}</p></div>}
      {presentation === "strip" && <div className="manual-history-card-actions"><small>{entry.createdAt ? new Date(entry.createdAt).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }) : historySourceLabel(entry.source)}</small><button type="button" className="button ghost" disabled={disabled || readOnly || Boolean(entry.editUnavailableReason)} title={entry.editUnavailableReason || "回填草稿，不会生成"} onClick={() => { setHoveredId(null); editEntry(entry); }}><PencilLine size={14} />重新编辑</button></div>}
      <details className="floating-history-record-details" open={presentation === "list" || defaultsReview === historySourceKey(entry.source) || undefined}><summary hidden={presentation === "list"} aria-label="查看记录详情与操作"><MoreHorizontal size={18} /><span>记录详情与操作</span></summary>
      <div className="conversation-history-entry-content"><small>{entry.createdAt ? new Date(entry.createdAt).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }) : historySourceLabel(entry.source)}</small><p>{entry.prompt || "无提示词"}</p>
      {entry.source.localJobId && <small>{historySourceLabel(entry.source)}{entry.officialTaskId ? ` · 官方任务 ${entry.officialTaskId}` : ""}</small>}
      <span>{[entry.settings.modelName, entry.settings.aspectRatio, entry.settings.duration === 0 ? "自适应时长" : entry.settings.duration ? `${entry.settings.duration}秒` : "", entry.settings.resolution?.toUpperCase()].filter(Boolean).join(" · ")}</span>
      <div className="conversation-history-entry-actions"><small>{entry.source.materials.length} 项参考素材</small><button type="button" className="button ghost" disabled={disabled || readOnly || Boolean(entry.editUnavailableReason)} title={entry.editUnavailableReason || "回填草稿，不会生成"} onClick={() => { setHoveredId(null); editEntry(entry); }}><PencilLine size={14} />重新编辑</button></div>
      {presentation === "stage" && <button type="button" className="floating-history-promote" aria-pressed={currentStageKey === historySourceKey(entry.source)} aria-label={`在主画面中查看${historySourceLabel(entry.source)}`} onClick={() => { setHoveredId(null); setStageKey(historySourceKey(entry.source)); }}><Maximize2 size={13}/>{currentStageKey === historySourceKey(entry.source) ? "当前画面" : "设为主画面"}</button>}
      {entry.editUnavailableReason && <small className="conversation-history-hint">{entry.editUnavailableReason}</small>}
      <DraftUpgradeButton source={disabled || readOnly ? null : historyDraftSource(projectId, entry)} />
      {!!entry.editWarnings?.length && <small className="conversation-history-hint">旧记录缺少部分新版开关，可重新编辑并确认本次草稿设置。</small>}
      {defaultsReview === historySourceKey(entry.source) && <section className="project-conversation-notice" role="alert" aria-label="确认历史草稿设置"><p>以下是本次新草稿的设置，不代表原记录的取值；确认后仍可修改，不会提交生成。</p><ul>{entry.editWarnings?.map(warning => <li key={warning}>{warning}</li>)}</ul><button type="button" className="button ghost" disabled={disabled || readOnly} onClick={() => setDefaultsReview(null)}>取消</button><button type="button" className="button secondary" disabled={disabled || readOnly} onClick={() => editEntry(entry, entryChannel(entry), true)}>确认并重新编辑</button></section>}
      <details><summary>完整提示词</summary><div className="history-full-prompt">{entry.prompt}</div></details></div></details>
    </article>;
  const changeExpanded = (next: boolean) => { setExpanded(next); if (!next) { setHoveredId(null); setPreview(null); } };
  const openStage = () => {
    changeExpanded(true);
    // This summary survives the closed-stage action disappearing. Keep the
    // handoff in its click handler so later history reads never steal focus.
    stageTools.current?.querySelector("summary")?.focus({ preventScroll: true });
  };
  const refreshAction = <button type="button" className="button ghost" disabled={loading || disabled || !sessionId} onClick={() => void load()}><RefreshCw size={14} className={loading ? "spinning" : ""} />刷新记录</button>;
  const historyHint = <p className="conversation-history-hint">悬停视频静音播放，点击封面放大查看。选择“重新编辑”回填提示词、官网原素材和参数，不提交生成。</p>;
  const historyNotices = <>
    {presentation === "list" && historyHint}
    {hasError && !loading && <section className="history-read-notice" aria-label="生成记录刷新提示">
      <div className="history-read-notice-heading"><div role="status"><Info size={15} aria-hidden="true" />
        <span>{entries.length ? `部分历史暂未刷新，当前显示 ${entries.length} 条已读取记录。` : "生成记录暂时无法完整读取。"}</span>
      </div><button type="button" className="button ghost" disabled={disabled} onClick={() => void load()}>重新刷新</button></div>
      <p>仅影响历史记录的显示，不代表生成失败；已读取的记录和当前草稿不受影响。</p>
      <details><summary>查看原因</summary>
        {localError && <p>本地记录：{localError}</p>}
        {readErrors.website && <p>官网历史：{readErrors.website}</p>}
        {readErrors.official && <p>MCP 历史：{readErrors.official}</p>}
      </details>
    </section>}
    {loading && <p role="status" className="conversation-history-hint">{localLoading ? "正在读取所选对话…" : "正在补充远端历史，本地记录可先查看…"}</p>}
    {!loading && hasError && !entries.length && <p className="conversation-history-hint">历史尚未完整读取，暂不能确认此对话是否有更早记录。</p>}
  </>;
  const historyBody = <>
    <div className="floating-history-notices">{presentation !== "list" ? (loading || hasError) && <details className="floating-history-notice-disclosure"><summary><Info size={14} aria-hidden="true" /><span>{loading ? "正在读取记录…" : entries.length ? "部分历史暂未刷新" : "历史暂未完整读取"}</span><span className="floating-history-notice-action">查看</span></summary><div>{historyNotices}</div></details> : historyNotices}</div>
    {presentation === "stage" && !entries.length && (loading || hasError) && <section className="floating-history-loading-stage" aria-live="polite"><Film size={34} aria-hidden="true" /><h3>{loading ? "正在读取生成画面…" : "画面暂未读取"}</h3><p>{loading ? "已保存的记录会在读取后显示。" : "可以在上方查看原因并重新刷新，当前创作草稿保留。"}</p></section>}
    {!loading && !hasError && (!sessionId || history && !entries.length) && <p className="conversation-history-empty">{sessionId ? "这个对话还没有生成记录。可以在下方开始创作。" : "选择左侧对话后，这里会显示它的生成记录。"}</p>}
    {!!entries.length && <div className="conversation-history-entries">{presentation === "stage" ? <><div className="floating-history-main">{currentStage && renderEntry(currentStage)}</div>{entries.length > 1 && <><div className="floating-history-versions-heading"><h3>版本记录</h3><span>{entries.length} 条已读取记录</span></div><div className="floating-history-filmstrip" aria-label="其他生成记录">{entries.filter(entry => historySourceKey(entry.source) !== currentStageKey).map(renderEntry)}</div></>}</> : entries.map(renderEntry)}</div>}
    {history?.hasMore && <button type="button" className="button ghost history-load-more" disabled={loading || disabled} onClick={() => void load(history.beforeEventId ?? undefined)}>{loading ? "正在读取…" : "加载更早记录"}</button>}
    {preview?.projectId === projectId && preview.sessionId === sessionId && <HistoryResultViewer key={historySourceKey(preview.entry.source)} projectId={disabled || readOnly ? undefined : projectId} entry={preview.entry} disabled={disabled || readOnly} onClose={() => setPreview(null)} onEdit={() => { setPreview(null); setHoveredId(null); editEntry(preview.entry, preview.readChannel); }} />}
  </>;
  const historyContent = <StudioDisclosure className="conversation-history" title={channel === "website" ? "官网旧对话的生成记录" : "当前对话的生成记录"} summary={history || localHistory ? `${entries.length}${history?.hasMore ? "+" : ""} 条记录` : "按需查看 · 重新编辑"} expanded={expanded} onExpandedChange={changeExpanded} actions={refreshAction}>{historyBody}</StudioDisclosure>;
  if (presentation === "strip") return <section className="manual-history-strip conversation-history" aria-label="当前会话横向结果库"><header className="manual-history-strip-heading"><div><h2>生成结果</h2><span>{entries.length} 条记录 · 最新在前</span></div><div>{onOpenLibrary && <button type="button" className="button ghost" onClick={onOpenLibrary}>打开结果库</button>}{refreshAction}</div></header>{historyBody}</section>;
  return presentation === "stage" ? <div ref={stageHost} className="floating-history-stage"><section className="conversation-history floating-stage-history" data-expanded={expanded} aria-label="当前会话生成记录"><details ref={stageTools} className="floating-history-tools"><summary aria-label="生成记录显示与刷新"><MoreHorizontal size={18}/><span>历史记录操作</span></summary><div><button type="button" className="button ghost" aria-expanded={expanded} onClick={() => changeExpanded(!expanded)}>{expanded ? "收起生成记录" : "展开生成记录"}</button>{refreshAction}{historyHint}</div></details><div className="floating-history-stage-content" hidden={!expanded}>{expanded ? historyBody : null}</div></section>{!expanded && <section className="floating-history-closed"><Film size={34} aria-hidden="true"/><h3>让下一幕，进入画面。</h3><p>展开当前会话的生成记录，查看、播放或重新编辑已有作品。</p><button type="button" className="button secondary" disabled={!sessionId || disabled} onClick={openStage}>查看当前会话结果</button></section>}</div> : historyContent;
}

export function HistoryMaterialTray({ source, onExit }: { source: ConversationHistorySource; onExit: () => void }) {
  return <section className="history-material-tray" aria-label="历史记录参考素材"><div className="conversation-history-heading"><div><h2>已回填历史记录</h2><span>{historySourceLabel(source)}</span></div><button type="button" className="button ghost" onClick={onExit}>退出历史编辑</button></div>
    <p className="conversation-history-hint">提示词和参数可在下方修改；素材按原记录的编号与顺序从心影直接复用，不重新上传。本地素材未删除，不会混入本次生成。</p>
    <div className="history-material-items">{source.materials.map((material) => {
      const urls = historyMaterialPreviewUrls(material);
      return <figure key={material.key}><div><HistoryPreview key={JSON.stringify(urls)} urls={urls} alt={material.name} /></div><figcaption><strong>{material.label}</strong><span title={material.name}>{material.name}</span></figcaption></figure>;
    })}{!source.materials.length && <p className="conversation-history-hint">原记录没有参考素材</p>}</div>
  </section>;
}
