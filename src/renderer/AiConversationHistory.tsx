import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { MessageSquare, Plus, Search } from "lucide-react";
import type { AiConversationHistoryPage, AiConversationSummary } from "../shared/ai-contracts";
import { userFacingError } from "./interaction";

export function useAiConversationHistory() {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState<AiConversationHistoryPage>({ items: [], nextCursor: null });
  const [loading, setLoading] = useState(false), [error, setError] = useState("");
  const request = useRef(0), live = useRef(true), pending = useRef(false), activeQuery = useRef("");
  const snapshot = useRef(page); snapshot.current = page;
  useEffect(() => { live.current = true; return () => { live.current = false; request.current++; }; }, []);
  const refresh = useCallback(async (value = activeQuery.current) => {
    const nextQuery = value.trim(), ticket = ++request.current;
    if (nextQuery !== activeQuery.current) setPage({ items: [], nextCursor: null });
    activeQuery.current = nextQuery; pending.current = true; setLoading(true); setError("");
    try {
      const result = await window.xinying.ai.conversationHistory({ query: nextQuery });
      if (!live.current || ticket !== request.current) return null;
      setPage(result); return result;
    } catch (cause) { if (live.current && ticket === request.current) setError(userFacingError(cause)); return null; }
    finally { if (live.current && ticket === request.current) { pending.current = false; setLoading(false); } }
  }, []);
  const search = (value: string) => { setQuery(value); void refresh(value); };
  const more = async () => {
    const cursor = snapshot.current.nextCursor;
    if (!cursor || pending.current) return;
    const ticket = ++request.current; pending.current = true; setLoading(true); setError("");
    try {
      const result = await window.xinying.ai.conversationHistory({ query: activeQuery.current, cursor });
      if (!live.current || ticket !== request.current) return;
      setPage(current => {
        const ids = new Set(current.items.map(item => item.id));
        return { items: [...current.items, ...result.items.filter(item => !ids.has(item.id))], nextCursor: result.nextCursor };
      });
    } catch (cause) { if (live.current && ticket === request.current) setError(userFacingError(cause)); }
    finally { if (live.current && ticket === request.current) { pending.current = false; setLoading(false); } }
  };
  const renamed = ({ id, title, projectId, createdAt, updatedAt }: AiConversationSummary) => {
    // Invalidate reads captured before the confirmed title write, without
    // replacing anyone's composer or requiring another IPC round trip.
    const wasReading = pending.current;
    request.current++; pending.current = false; setLoading(false); setError("");
    setPage(current => {
      const items = [{ id, title, projectId, createdAt, updatedAt }, ...current.items.filter(item => item.id !== id)]
        .filter(item => !activeQuery.current || item.title.toLowerCase().includes(activeQuery.current.toLowerCase()))
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || right.id.localeCompare(left.id));
      return { ...current, items };
    });
    // If a page was captured before the write, fetch the current query again;
    // otherwise an interrupted search could incorrectly look complete/empty.
    if (wasReading) void refresh();
  };
  return { ...page, query, loading, error, search, refresh, more, renamed };
}

export function AiConversationHistory({ history, current, disabled, projectName, searchRef, onCreate, onSelect }: {
  history: ReturnType<typeof useAiConversationHistory>; current?: AiConversationSummary; disabled: boolean; projectName?: string;
  searchRef: RefObject<HTMLInputElement | null>; onCreate(): void; onSelect(id: string): void;
}) {
  const item = (value: AiConversationSummary) => <button type="button" key={value.id} title={value.title}
    aria-current={current?.id === value.id ? "true" : undefined} disabled={disabled} onClick={() => onSelect(value.id)}>
    <MessageSquare size={15} aria-hidden="true" /><span>{current?.id === value.id ? current.title : value.title}</span>
  </button>;
  return <aside className="ai-conversations" aria-label="AI 对话历史" id="ai-conversation-history">
    <button type="button" onClick={onCreate} disabled={disabled}><Plus size={17} />新建导演对话</button>
    <p className="ai-caption">{projectName ? `新对话关联：${projectName}` : "可先选择项目，也可直接创作"}</p>
    <div className="ai-history-search"><Search size={15} aria-hidden="true" /><input ref={searchRef} type="search" maxLength={200}
      aria-label="按标题搜索 AI 对话" placeholder="搜索对话标题" value={history.query} onChange={event => history.search(event.target.value)} /></div>
    {history.query && <button className="ai-history-clear" type="button" onClick={() => history.search("")}>清除搜索</button>}
    {current && !history.items.some(value => value.id === current.id) && <div className="ai-conversation-current"><small>当前对话</small>{item(current)}</div>}
    <div className="ai-conversation-items" aria-label="对话搜索结果" aria-busy={history.loading}>
      {history.items.map(item)}
      {!history.items.length && !history.loading && !history.error && <p className="ai-caption">{history.query.trim() ? "没有匹配的对话标题" : "还没有导演对话"}</p>}
      {history.nextCursor && <button className="ai-history-more" type="button" disabled={history.loading} onClick={() => void history.more()}>加载更早的对话</button>}
    </div>
    <p className="ai-caption ai-history-status" role="status" aria-label="对话列表状态">{history.loading ? "正在读取本机对话…" : `已显示 ${history.items.length} 个${history.query.trim() ? "匹配" : ""}对话`}</p>
    {history.error && <div className="ai-history-error"><p className="ai-error" role="alert">{history.error}</p><button type="button" disabled={history.loading} onClick={() => void history.refresh()}>重试加载对话</button></div>}
  </aside>;
}
