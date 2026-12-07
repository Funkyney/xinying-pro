import { useEffect, useRef, useState } from "react";
import { Film, Image as ImageIcon, LocateFixed, Plus, RefreshCw, SquarePen } from "lucide-react";
import type { AiConversationMediaEntry, AiConversationMediaInput, AiConversationMediaPage } from "../shared/ai-contracts";
import { AI_CHAT_RESULT_MIME, type AiChatImageReference } from "../shared/ai-chat-references";
import type { AiChatResultSelection } from "./AiChatGeneration";
import { LibraryVideoPreview } from "./components/HistoryResultPreview";
import { userFacingError } from "./interaction";

const identity = (item: AiConversationMediaEntry) => `${item.submissionId}:${item.resultId}`;
export function AiConversationMedia({ conversationId, active, referenceDisabled, onPreview, onReedit, onReference, onLocate }: {
  conversationId: string; active: boolean; referenceDisabled: boolean;
  onPreview(selection: AiChatResultSelection): void; onReedit(selection: AiChatResultSelection): void;
  onReference(reference: AiChatImageReference): Promise<boolean>; onLocate(messageId: string): Promise<void>;
}) {
  const [kind, setKind] = useState<AiConversationMediaInput["kind"]>("all"), [query, setQuery] = useState(""), [search, setSearch] = useState("");
  const [page, setPage] = useState<AiConversationMediaPage | null>(null), [loading, setLoading] = useState(false), [error, setError] = useState("");
  const [revision, setRevision] = useState(0), [working, setWorking] = useState<string | null>(null), [note, setNote] = useState("");
  const epoch = useRef(0), request = useRef(0), lock = useRef(false), current = useRef(page), scope = useRef("");
  current.current = page;
  useEffect(() => { epoch.current++; return () => { epoch.current++; request.current++; }; }, [conversationId]);
  useEffect(() => { const timer = setTimeout(() => setSearch(query.trim()), 200); return () => clearTimeout(timer); }, [query]);
  useEffect(() => {
    if (!active) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = window.xinying.ai.onEvent(event => {
      if (event.type !== "message" || event.message.conversationId !== conversationId || !event.message.generationDelivery) return;
      clearTimeout(timer); timer = setTimeout(() => setRevision(value => value + 1), 80);
    });
    return () => { clearTimeout(timer); stop(); };
  }, [conversationId, active]);
  const read = async (append = false) => {
    const nextScope = JSON.stringify([conversationId, kind, search]);
    const sameScope = scope.current === nextScope, previous = sameScope ? current.current : null;
    if (append && (!previous?.nextCursor || loading)) return;
    const token = ++request.current;
    scope.current = nextScope; setLoading(true); setError("");
    if (!sameScope) { current.current = null; setPage(null); setNote(""); }
    try {
      const value = await window.xinying.ai.conversationMedia(conversationId, { kind, query: search, ...(append ? { cursor: previous!.nextCursor! } : {}) });
      if (request.current !== token) return;
      if (value.conversationId !== conversationId) throw Error("对话素材来源不一致，请重新打开当前对话");
      setPage(existing => {
        if (!sameScope || !existing) return value;
        const items = new Map((append ? [...existing.items, ...value.items] : [...value.items, ...existing.items]).map(item => [identity(item), item]));
        // Fresh first-page metadata wins, while explicitly loaded older pages
        // remain available and keep their pagination boundary.
        if (!append) for (const item of value.items) items.set(identity(item), item);
        return { ...value, items: [...items.values()], nextCursor: append || existing.items.length < 48 ? value.nextCursor : existing.nextCursor };
      });
    } catch (cause) { if (request.current === token) setError(userFacingError(cause)); }
    finally { if (request.current === token) setLoading(false); }
  };
  useEffect(() => { if (active) void read(); else request.current++; }, [conversationId, active, kind, search, revision]);
  const action = async (key: "reference" | "locate", operation: () => Promise<boolean | void>) => {
    if (lock.current) return;
    lock.current = true; const version = epoch.current; setWorking(key); setError(""); setNote("");
    try { const added = await operation(); if (version === epoch.current && added && key === "reference") setNote("已加入聊天附件，发送时可用 @ 引用"); } catch (cause) { if (version === epoch.current) setError(userFacingError(cause)); }
    finally { lock.current = false; if (version === epoch.current) setWorking(null); }
  };
  return <section className="ai-conversation-media" aria-label="对话素材">
    <header><div><h2>对话素材 <small>{page?.total ?? 0}</small></h2><p>本对话生成的素材 · 最新在前</p></div>
      <button type="button" className="ai-icon-button" aria-label="刷新对话素材" title="刷新本机记录，不重新生成" disabled={loading} onClick={() => setRevision(value => value + 1)}><RefreshCw size={15} /></button></header>
    <input type="search" aria-label="搜索对话素材" placeholder="搜索素材名称" value={query} maxLength={120} onChange={event => setQuery(event.target.value)} />
    <div className="ai-conversation-media-filters" role="group" aria-label="素材类型">{([["all", "全部"], ["image", "图片"], ["video", "视频"]] as const).map(([value, label]) => <button type="button" key={value} aria-pressed={kind === value} onClick={() => setKind(value)}>{label}</button>)}</div>
    {note && <p className="ai-caption" role="status">{note}</p>}
    {error && <div role="alert"><p className="ai-error">{error}</p><button type="button" disabled={loading} onClick={() => setRevision(value => value + 1)}>重试读取</button></div>}
    {loading && !page && <p className="ai-caption" role="status">正在读取对话素材…</p>}
    {!loading && page && !page.items.length && <div className="ai-conversation-media-empty"><ImageIcon size={28} /><p>{search || kind !== "all" ? "没有符合条件的素材" : "本对话还没有生成素材"}</p><small>生成完成后自动归集在这里。</small></div>}
    <div className="ai-conversation-media-grid">{active && page?.items.map(item => {
      const selection = { submissionId: item.submissionId, resultId: item.resultId, name: item.name }, key = identity(item);
      const reference = { conversationId, submissionId: item.submissionId, resultId: item.resultId };
      return <article className="ai-conversation-media-card" key={key} aria-label={`对话素材 ${item.name}`}>
        <MediaCover item={item} draggable={!referenceDisabled && !working && item.canDownload} onPreview={() => onPreview(selection)} reference={reference} />
        <div className="ai-conversation-media-meta"><span title={item.name}>{item.name}</span><time dateTime={item.createdAt} title={item.createdAt}>{mediaTime(item.createdAt)}</time></div>
        <div className="ai-conversation-media-actions">
          <button type="button" aria-label={`引用 ${item.name}`} title={referenceDisabled ? "等待当前操作结束；引用需要完全访问或工作区读写权限" : "添加原件到聊天，也可拖入输入框"} disabled={referenceDisabled || Boolean(working) || !item.canDownload}
            onClick={() => void action("reference", () => onReference(reference))}><Plus size={14} /><span>引用</span></button>
          {item.mediaKind === "image" && <button type="button" aria-label={`重新编辑 ${item.name}`} title="编辑原提示词、参考图和参数" disabled={!item.canReedit} onClick={() => onReedit(selection)}><SquarePen size={14} /></button>}
          <button type="button" aria-label={`定位消息 ${item.name}`} title="定位到当时的聊天消息" disabled={Boolean(working)} onClick={() => void action("locate", () => onLocate(item.messageId))}><LocateFixed size={14} /></button>
        </div>
        {item.issue && <small className="ai-conversation-media-issue">{item.issue}</small>}
      </article>;
    })}</div>
    {working && <p className="ai-caption" role="status">{working === "locate" ? "正在定位原消息…" : <>正在引用原件… <button type="button" onClick={() => void window.xinying.ai.cancelProjectMedia(conversationId).catch(cause => setError(userFacingError(cause)))}>停止引用</button></>}</p>}
    {page?.nextCursor && <button className="ai-conversation-media-more" type="button" disabled={loading} onClick={() => void read(true)}>{loading ? "正在读取…" : "加载更多素材"}</button>}
    <p className="ai-conversation-media-hint">点击预览 · 拖入聊天引用 · 准星定位原消息</p>
  </section>;
}

function MediaCover({ item, reference, draggable, onPreview }: { item: AiConversationMediaEntry; reference: AiChatImageReference; draggable: boolean; onPreview(): void }) {
  const [failed, setFailed] = useState(false), dragged = useRef(false);
  useEffect(() => setFailed(false), [item.previewUrl]);
  return <button type="button" className="ai-conversation-media-cover" aria-label={`查看 ${item.name}`} title="点击预览；拖入聊天引用原件" draggable={draggable}
    onDragStart={event => { if (!draggable) { event.preventDefault(); return; } dragged.current = true; event.dataTransfer.clearData(); event.dataTransfer.setData(AI_CHAT_RESULT_MIME, JSON.stringify(reference)); event.dataTransfer.effectAllowed = "copy"; }}
    onPointerDown={() => { dragged.current = false; }} onClick={() => { if (dragged.current) { dragged.current = false; return; } onPreview(); }}>
    {item.previewUrl && !failed ? item.mediaKind === "image" ? <img src={item.previewUrl} alt={item.name} loading="lazy" referrerPolicy="no-referrer" draggable={false} onError={() => setFailed(true)} />
      : <LibraryVideoPreview src={item.previewUrl} poster={item.posterUrl ?? undefined} active={false} /> : item.mediaKind === "image" ? <ImageIcon size={26} /> : <Film size={26} />}
    <span className="ai-conversation-media-kind">{item.mediaKind === "image" ? "图片" : "视频"}</span>
  </button>;
}
function mediaTime(value: string): string {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }) : "时间未知";
}
