import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { CheckSquare2, ChevronDown, ChevronRight, Folder, FolderOpen, FolderPlus, MessageSquare, MoreHorizontal, Pin, Plus, RotateCcw, Search, Trash2, X } from "lucide-react";
import type { AiConversationGroupChange, AiConversationHistoryPage, AiConversationOrganization, AiConversationSummary } from "../shared/ai-contracts";
import { userFacingError } from "./interaction";
import { AiConversationDeleteDialog } from "./AiConversationDeleteDialog";
import { AiConversationRename } from "./AiConversationRename";
import { conversationBranchKey, useAiConversationBranches } from "./hooks/use-ai-conversation-branches";

export function useAiConversationHistory() {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState<AiConversationHistoryPage>({ items: [], nextCursor: null });
  const [loading, setLoading] = useState(false), [error, setError] = useState("");
  const [deleted, setDeleted] = useState(false);
  const [revision, setRevision] = useState(0);
  const deletedView = useRef(false);
  const [groupId, setGroupId] = useState<string | null | undefined>(undefined);
  const groupView = useRef<string | null | undefined>(undefined);
  const request = useRef(0), live = useRef(true), pending = useRef(false), activeQuery = useRef("");
  const snapshot = useRef(page); snapshot.current = page;
  useEffect(() => { live.current = true; return () => { live.current = false; request.current++; }; }, []);
  const refresh = useCallback(async (value = activeQuery.current, trash = deletedView.current) => {
    const nextQuery = value.trim(), ticket = ++request.current;
    if (nextQuery !== activeQuery.current) setPage({ items: [], nextCursor: null });
    activeQuery.current = nextQuery; pending.current = true; setLoading(true); setError("");
    try {
      const result = await window.xinying.ai.conversationHistory({ query: nextQuery, ...(trash ? { deleted: true } : {}), ...(groupView.current !== undefined ? { groupId: groupView.current } : {}) });
      if (!live.current || ticket !== request.current) return null;
      setPage(result); setRevision(value => value + 1); return result;
    } catch (cause) { if (live.current && ticket === request.current) setError(userFacingError(cause)); return null; }
    finally { if (live.current && ticket === request.current) { pending.current = false; setLoading(false); } }
  }, []);
  const search = (value: string) => { setQuery(value); void refresh(value); };
  const filterGroup = (id: string | null | undefined) => {
    groupView.current = id; setGroupId(id); setPage(current => ({ ...current, items: [], nextCursor: null })); return refresh();
  };
  const showDeleted = (trash: boolean) => {
    deletedView.current = trash; setDeleted(trash); groupView.current = undefined; setGroupId(undefined); setQuery(""); setPage(current => ({ ...current, items: [], nextCursor: null }));
    return refresh("", trash);
  };
  const more = async () => {
    const cursor = snapshot.current.nextCursor;
    if (!cursor || pending.current) return;
    const ticket = ++request.current; pending.current = true; setLoading(true); setError("");
    try {
      const result = await window.xinying.ai.conversationHistory({ query: activeQuery.current, cursor, ...(deletedView.current ? { deleted: true } : {}), ...(groupView.current !== undefined ? { groupId: groupView.current } : {}) });
      if (!live.current || ticket !== request.current) return;
      setPage(current => {
        const ids = new Set(current.items.map(item => item.id));
        return { ...result, items: [...current.items, ...result.items.filter(item => !ids.has(item.id))] };
      });
    } catch (cause) { if (live.current && ticket === request.current) setError(userFacingError(cause)); }
    finally { if (live.current && ticket === request.current) { pending.current = false; setLoading(false); } }
  };
  const renamed = (value: AiConversationSummary) => {
    if (deletedView.current) return;
    const { id, title, projectId, createdAt, updatedAt } = value;
    // Invalidate reads captured before the confirmed title write, without
    // replacing anyone's composer or requiring another IPC round trip.
    const wasReading = pending.current;
    request.current++; pending.current = false; setLoading(false); setError("");
    setRevision(value => value + 1);
    setPage(current => {
      const items = [{ ...current.items.find(item => item.id === id), id, title, projectId, createdAt, updatedAt }, ...current.items.filter(item => item.id !== id)]
        .filter(item => !activeQuery.current || item.title.toLowerCase().includes(activeQuery.current.toLowerCase()))
        .sort((left, right) => Number(Boolean(right.pinned)) - Number(Boolean(left.pinned)) || right.updatedAt.localeCompare(left.updatedAt) || right.id.localeCompare(left.id));
      return { ...current, items };
    });
    // If a page was captured before the write, fetch the current query again;
    // otherwise an interrupted search could incorrectly look complete/empty.
    if (wasReading) void refresh();
  };
  const removed = (ids: string[]) => {
    request.current++; pending.current = false; setLoading(false);
    setRevision(value => value + 1);
    setPage(current => ({ ...current, items: current.items.filter(item => !ids.includes(item.id)) }));
  };
  return { ...page, revision, groupId, filterGroup, query, deleted, loading, error, search, refresh, more, renamed, removed, showDeleted };
}

export function AiConversationHistory({ history, current, disabled, managementDisabled = disabled, projectName, searchRef, onCreate, onSelect, onManage, onRename, hidden = false, onClose }: {
  history: ReturnType<typeof useAiConversationHistory>; current?: AiConversationSummary; disabled: boolean; projectName?: string;
  managementDisabled?: boolean; searchRef: RefObject<HTMLInputElement | null>; onCreate(): void; onSelect(id: string): void;
  onManage(ids: string[], deleted: boolean): Promise<void>;
  onRename?(id: string, title: string): Promise<void>;
  hidden?: boolean;
  onClose?(): void;
}) {
  const floating = document.documentElement.dataset.design === "floating";
  const [selecting, setSelecting] = useState(false), [selected, setSelected] = useState<string[]>([]);
  const [deleting, setDeleting] = useState<AiConversationSummary[] | null>(null);
  const [working, setWorking] = useState(false), [notice, setNotice] = useState(""), [error, setError] = useState("");
  const pending = useRef(false), live = useRef(true);
  const [groupEditor, setGroupEditor] = useState<{ id?: string; name: string } | null>(null);
  const [dropGroup, setDropGroup] = useState<string | null>(null);
  const [dragged, setDragged] = useState<string | null>(null);
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<AiConversationSummary | null>(null);
  const renameOrigin = useRef<HTMLElement | null>(null);
  const [searchScope, setSearchScope] = useState<"conversations" | "groups">("conversations");
  const [groupQuery, setGroupQuery] = useState("");
  const [expanded, setExpanded] = useState<string[]>(["ungrouped"]);
  const { branches: loadedBranches, load: loadBranch } = useAiConversationBranches(history.revision);
  const groups = history.groups ?? [];
  // With no named groups the existing global page IS the ungrouped page.
  // Reuse it, including its cursor, rather than issuing a redundant IPC read.
  const branches = groups.length ? loadedBranches : { ungrouped: { items: history.items, nextCursor: history.nextCursor, loading: history.loading, error: history.error } };
  const load = (id: string | null, more = false, retry = false) => groups.length ? loadBranch(id, more, retry) : more ? history.more() : retry ? history.refresh() : Promise.resolve();
  const searchingChats = Boolean(history.query.trim()) && searchScope === "conversations";
  const tree = !history.deleted && !searchingChats;
  const searchText = searchScope === "groups" && !history.deleted ? groupQuery : history.query;
  const visibleGroups = groups.filter(group => searchScope !== "groups" || !groupQuery.trim() || group.name.toLocaleLowerCase().includes(groupQuery.trim().toLocaleLowerCase()));
  const showUngrouped = searchScope !== "groups" || !groupQuery.trim() || "未分组".includes(groupQuery.trim());
  const visibleKeys = [...visibleGroups.map(group => group.id), ...(showUngrouped ? ["ungrouped"] : [])].filter(key => expanded.includes(key));
  const visibleKeySignature = JSON.stringify(visibleKeys);
  useEffect(() => { if (tree && groups.length) for (const key of visibleKeys) void loadBranch(key === "ungrouped" ? null : key); }, [tree, visibleKeySignature, history.revision, groups.length, loadBranch]);
  const revealed = useRef<string | null>(null);
  useEffect(() => {
    if (history.deleted || !current || revealed.current === current.id) return;
    const value = history.items.find(item => item.id === current.id);
    if (!value) return;
    const key = conversationBranchKey(value.groupId ?? null);
    setExpanded(keys => keys.includes(key) ? keys : [...keys, key]); revealed.current = current.id;
  }, [current?.id, history.items, history.deleted]);
  useEffect(() => {
    if (searchingChats) setExpanded(keys => [...new Set([...keys, ...history.items.map(item => conversationBranchKey(item.groupId ?? null))])]);
  }, [searchingChats, history.items]);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => { setSelected([]); setNotice(""); setError(""); }, [history.query, history.deleted, groupQuery, searchScope]);
  useEffect(() => { setOpenMenu(null); }, [hidden, history.query, history.deleted, groupQuery, searchScope]);
  useEffect(() => {
    if (!openMenu) return;
    const outside = (event: PointerEvent) => {
      const menu = document.querySelector("#ai-conversation-history .ai-conversation-menu[open]");
      if (event.target instanceof Node && menu && !menu.contains(event.target)) setOpenMenu(null);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [openMenu]);
  const displayed = tree ? visibleKeys.flatMap(key => branches[key]?.items ?? []) : history.items;
  const knownCurrent = current && (history.items.find(value => value.id === current.id)
    ?? Object.values(branches).flatMap(branch => branch.items).find(value => value.id === current.id));
  const currentFolderVisible = knownCurrent && (knownCurrent.groupId ? visibleGroups.some(group => group.id === knownCurrent.groupId) : showUngrouped);
  const currentFolderCollapsed = Boolean(tree && knownCurrent && currentFolderVisible && !expanded.includes(conversationBranchKey(knownCurrent.groupId ?? null)));
  // Collapsing a folder must actually hide its children, not promote the active
  // child into a second floating "current conversation" row above the tree.
  const pinned = !history.deleted && current && !currentFolderCollapsed && !displayed.some(value => value.id === current.id) ? current : null;
  const values = pinned ? [pinned, ...displayed] : displayed;
  const selection = values.filter(value => selected.includes(value.id));
  const locked = disabled || working, manageLocked = managementDisabled || locked;
  const rename = async (value: AiConversationSummary, title: string) => {
    if (pending.current) throw Error("请等待当前操作完成，再重命名对话");
    pending.current = true; setWorking(true); setNotice(""); setError("");
    try {
      if (onRename) await onRename(value.id, title);
      else history.renamed(await window.xinying.ai.updateConversation(value.id, { title }));
      // Re-read local organization metadata as well, including older chats
      // loaded through a group cursor rather than the global recent page.
      if (live.current) await history.refresh();
    } finally { pending.current = false; if (live.current) setWorking(false); }
  };
  const manage = async (items: AiConversationSummary[], remove: boolean) => {
    if (pending.current || managementDisabled) throw Error("请等待当前操作完成，再管理对话");
    pending.current = true; setWorking(true); setError(""); setNotice("");
    try {
      await onManage(items.map(item => item.id), remove);
      if (live.current) { setSelected([]); setNotice(remove ? `已将 ${items.length} 个对话移到最近删除` : `已恢复 ${items.length} 个对话`); }
    } finally { pending.current = false; if (live.current) setWorking(false); }
  };
  const restore = (items: AiConversationSummary[]) => { void manage(items, false).catch(cause => { if (live.current) setError(userFacingError(cause)); }); };
  const organize = async (id: string, value: AiConversationOrganization) => {
    if (pending.current) return;
    pending.current = true; setWorking(true); setError(""); setNotice("");
    try {
      await window.xinying.ai.organizeConversation(id, value);
      if (value.groupId) setExpanded(keys => keys.includes(value.groupId!) ? keys : [...keys, value.groupId!]);
      if (live.current) { await history.refresh(); setNotice("已更新本机会话标记"); }
    } catch (cause) { if (live.current) setError(userFacingError(cause)); }
    finally { pending.current = false; if (live.current) setWorking(false); }
  };
  const changeGroup = async (value: AiConversationGroupChange) => {
    if (pending.current) return;
    pending.current = true; setWorking(true); setError("");
    try {
      await window.xinying.ai.changeConversationGroup(value);
      if (live.current) {
        setGroupEditor(null);
        if (value.action === "remove" && history.groupId === value.id) await history.filterGroup(undefined); else await history.refresh();
        setNotice(value.action === "remove" ? "已移除分组，对话已保留在未分组" : "分组已保存");
      }
    } catch (cause) { if (live.current) setError(userFacingError(cause)); }
    finally { pending.current = false; if (live.current) setWorking(false); }
  };
  const dropHandlers = (target: string | null) => ({
    onDragOver: (event: React.DragEvent) => { if (dragged && !locked && !history.deleted) { event.preventDefault(); event.dataTransfer.dropEffect = "move"; setDropGroup(target ?? "ungrouped"); } },
    onDragLeave: (event: React.DragEvent) => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDropGroup(null); },
    onDrop: (event: React.DragEvent) => {
      event.preventDefault(); setDropGroup(null); setDragged(null);
      const id = event.dataTransfer.getData("application/x-xinying-ai-conversation");
      if (dragged && id === dragged && values.some(item => item.id === id) && !locked && !history.deleted) void organize(id, { groupId: target });
    },
  });
  const toggle = (id: string) => setSelected(previous => previous.includes(id) ? previous.filter(value => value !== id) : previous.length < 200 ? [...previous, id] : previous);
  const item = (value: AiConversationSummary) => <div className="ai-conversation-row" key={value.id} data-selecting={selecting || undefined} data-color={value.color ?? "none"} data-current={!history.deleted && current?.id === value.id ? "true" : undefined}>
    {selecting && <input type="checkbox" aria-label={`选择对话：${value.title}`} checked={selected.includes(value.id)} disabled={manageLocked || selected.length >= 200 && !selected.includes(value.id)} onChange={() => toggle(value.id)} />}
    <button className="ai-conversation-open" type="button" title={value.title}
      draggable={!locked && !selecting && !history.deleted}
      onDragStart={event => { event.dataTransfer.setData("application/x-xinying-ai-conversation", value.id); event.dataTransfer.effectAllowed = "move"; setDragged(value.id); }}
      onDragEnd={() => { setDragged(null); setDropGroup(null); }}
      aria-current={!history.deleted && current?.id === value.id ? "true" : undefined} disabled={locked || history.deleted || selecting} onClick={() => onSelect(value.id)}>
      {value.pinned ? <Pin size={13} aria-label="已置顶" /> : <MessageSquare size={15} aria-hidden="true" />}<span>{current?.id === value.id ? current.title : value.title}</span>
      {value.status && value.status !== "none" && <i className={`ai-conversation-status ai-status-${value.status}`} title={`用户标记：${value.status === "working" ? "正在执行" : "已完成"}`} aria-label={`用户标记：${value.status === "working" ? "正在执行" : "已完成"}`} />}
    </button>
    {!selecting && !history.deleted && <details className="ai-conversation-menu" open={openMenu === value.id} onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setOpenMenu(null); event.currentTarget.querySelector("summary")?.focus(); } }}>
      <summary aria-label={`管理对话：${value.title}`} title={floating ? "重命名、置顶、分组、标记与删除" : "重命名、置顶、分组与标记"} onClick={event => { event.preventDefault(); setOpenMenu(openMenu === value.id ? null : value.id); }}><MoreHorizontal size={15} /></summary>
      {openMenu === value.id && <div><button type="button" disabled={locked} onClick={event => { renameOrigin.current = event.currentTarget.closest("details")?.querySelector("summary") ?? null; setOpenMenu(null); setRenaming(value); }}>重命名</button>
        <button type="button" disabled={locked} onClick={() => { setOpenMenu(null); void organize(value.id, { pinned: !value.pinned }); }}>{value.pinned ? "取消置顶" : "置顶对话"}</button>
        <label>移动到分组<select aria-label={`移动对话到分组：${value.title}`} value={value.groupId ?? ""} disabled={locked} onChange={event => { setOpenMenu(null); void organize(value.id, { groupId: event.target.value || null }); }}><option value="">未分组</option>{groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}</select></label>
        <label>用户状态<select aria-label={`状态标记：${value.title}`} value={value.status ?? "none"} disabled={locked} onChange={event => void organize(value.id, { status: event.target.value as AiConversationOrganization["status"] })}><option value="none">无标记</option><option value="working">正在执行</option><option value="done">已完成</option></select></label>
        <label>颜色<select aria-label={`颜色标记：${value.title}`} value={value.color ?? "none"} disabled={locked} onChange={event => void organize(value.id, { color: event.target.value as AiConversationOrganization["color"] })}>{[["none", "无颜色"], ["blue", "蓝色"], ["green", "绿色"], ["amber", "橙色"], ["purple", "紫色"], ["red", "红色"]].map(([key, text]) => <option key={key} value={key}>{text}</option>)}</select></label>
        {floating && <button className="ai-destructive" type="button" aria-label={`删除对话：${value.title}`} disabled={manageLocked} onClick={() => { setOpenMenu(null); setDeleting([value]); }}>删除对话</button>}
      </div>}
    </details>}
    {!selecting && (!floating || history.deleted) && <button className="ai-conversation-action" type="button" aria-label={`${history.deleted ? "恢复" : "删除"}对话：${value.title}`} title={history.deleted ? "恢复对话" : "删除对话"} disabled={manageLocked} onClick={() => history.deleted ? restore([value]) : setDeleting([value])}>
      {history.deleted ? <RotateCcw size={14} aria-hidden="true" /> : <Trash2 size={14} aria-hidden="true" />}
    </button>}
  </div>;
  const folder = (id: string | null, name: string, count?: number, group?: typeof groups[number]) => {
    const key = conversationBranchKey(id), open = expanded.includes(key), branch = branches[key];
    const children = tree ? branch?.items ?? [] : history.items.filter(value => (value.groupId ?? null) === id);
    if (!tree && !children.length) return null;
    return <section key={key} className="ai-conversation-folder" data-expanded={open} aria-label={`分组：${name}`}>
      <div className="ai-conversation-group" data-drop={dropGroup === key} {...dropHandlers(id)}>
        <button type="button" title="展开或收起对话；可拖入对话" disabled={locked} aria-label={`${open ? "收起" : "展开"}分组：${name}`} aria-expanded={open} aria-controls={`ai-folder-${key}`}
          onClick={() => { if (open) setOpenMenu(null); setExpanded(keys => keys.includes(key) ? keys.filter(value => value !== key) : [...keys, key]); }}>
          {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}{group?.pinned ? <Pin size={13} aria-label="已置顶分组" /> : open ? <FolderOpen size={14} /> : <Folder size={14} />}<span>{name}</span>{(count !== undefined || !tree) && <small>{tree ? count : children.length}</small>}
        </button>
        {group && <details className="ai-conversation-menu" open={openMenu === `group:${group.id}`} onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setOpenMenu(null); event.currentTarget.querySelector("summary")?.focus(); } }}><summary aria-label={`管理分组：${group.name}`} onClick={event => { event.preventDefault(); setOpenMenu(openMenu === `group:${group.id}` ? null : `group:${group.id}`); }}><MoreHorizontal size={14} /></summary>{openMenu === `group:${group.id}` && <div>
          <button type="button" disabled={locked} onClick={() => { setOpenMenu(null); setGroupEditor({ id: group.id, name: group.name }); }}>重命名分组</button>
          <button type="button" disabled={locked} onClick={() => { setOpenMenu(null); void changeGroup({ action: "update", id: group.id, pinned: !group.pinned }); }}>{group.pinned ? "取消分组置顶" : "置顶分组"}</button>
          <button type="button" disabled={locked} onClick={() => { setOpenMenu(null); void changeGroup({ action: "remove", id: group.id, confirm: true }); }}>移除分组（保留对话）</button>
        </div>}</details>}
      </div>
      {open && <div className="ai-group-children" id={`ai-folder-${key}`} role="group" aria-label={`${name}中的对话`} aria-busy={tree && Boolean(branch?.loading)}>
        {children.map(item)}
        {tree && branch?.loading && <p className="ai-caption" role="status">正在读取对话…</p>}
        {tree && branch && !branch.loading && !branch.error && !children.length && <p className="ai-caption">{!groups.length ? "还没有导演对话" : "暂无对话，可拖入此分组"}</p>}
        {tree && groups.length > 0 && branch?.error && <div className="ai-history-error"><p className="ai-caption" role="status">{branch.error}</p><button type="button" disabled={locked || branch.loading} onClick={() => void load(id, false, true)}>重试读取分组</button></div>}
        {tree && branch?.nextCursor && <button className="ai-history-more" type="button" disabled={locked || branch.loading} onClick={() => void load(id, true)}>加载更早的对话</button>}
      </div>}
    </section>;
  };
  return <aside className="ai-conversations" data-deleted={history.deleted || undefined} aria-label="AI 对话历史" id="ai-conversation-history" hidden={hidden} inert={hidden}>
    <div className="ai-conversations-top-row">{document.documentElement.dataset.design === "floating" && <h2 className="floating-history-title">导演对话</h2>}<div className="ai-history-toolbar"><span>{history.deleted ? "最近删除" : "导演对话"}</span><button type="button" aria-pressed={selecting} title={selecting ? "完成会话管理" : "管理导演对话"} disabled={manageLocked} onClick={() => { setRenaming(null); setSelecting(value => !value); setSelected([]); }}><CheckSquare2 size={14} aria-hidden="true" />{selecting ? "完成" : "管理"}</button></div><button type="button" className="floating-history-create" aria-label="新建导演对话" title="新建导演对话" onClick={onCreate} disabled={disabled}><Plus size={17} /><span className="floating-history-create-label">新建导演对话</span></button>{onClose && <button type="button" className="ai-icon-button ai-conversations-close" aria-label="关闭对话历史" title="收起对话历史" onClick={onClose}><X size={17} /></button>}</div>
    <div className="ai-history-search"><Search size={14} aria-hidden="true" /><input ref={searchRef} type="search" maxLength={200}
      aria-label={searchScope === "groups" && !history.deleted ? "按名称搜索 AI 分组" : "按标题搜索 AI 对话"} placeholder={searchScope === "groups" && !history.deleted ? "搜索分组" : "搜索对话"} disabled={locked} value={searchText} onChange={event => searchScope === "groups" && !history.deleted ? setGroupQuery(event.target.value) : history.search(event.target.value)} />
      {!history.deleted && <select aria-label="搜索范围" value={searchScope} disabled={locked} onChange={event => { const scope = event.target.value as typeof searchScope; setSearchScope(scope); setGroupQuery(searchText); history.search(scope === "conversations" ? searchText : ""); }}><option value="conversations">对话</option><option value="groups">分组</option></select>}
    </div>
    {searchText && <button className="ai-history-clear" type="button" onClick={() => searchScope === "groups" && !history.deleted ? setGroupQuery("") : history.search("")}>清除搜索</button>}
    {renaming && !history.deleted && !selecting && <AiConversationRename key={renaming.id} idPrefix="ai-history-conversation" label={`重命名对话：${renaming.title}`} title={renaming.title}
      onSave={title => rename(renaming, title)} onClose={() => { setRenaming(null); (renameOrigin.current?.isConnected ? renameOrigin.current : searchRef.current)?.focus(); }} />}
    {!history.deleted && <><div className="ai-history-group-tools"><button type="button" className="ai-new-group" disabled={locked} onClick={() => setGroupEditor({ name: "" })}><FolderPlus size={14} />新建分组</button></div>
      {groupEditor && <form className="ai-group-editor" onSubmit={event => { event.preventDefault(); void changeGroup(groupEditor.id ? { action: "update", id: groupEditor.id, name: groupEditor.name } : { action: "create", name: groupEditor.name }); }}><input autoFocus maxLength={60} aria-label="分组名称" value={groupEditor.name} disabled={working} onChange={event => setGroupEditor({ ...groupEditor, name: event.target.value })} onKeyDown={event => { if (event.key === "Escape") setGroupEditor(null); }} placeholder="输入分组名称" /><div><button type="button" disabled={working} onClick={() => setGroupEditor(null)}>取消</button><button disabled={working || !groupEditor.name.trim()}>保存分组</button></div></form>}
      </>}
    {selecting && <div className="ai-history-selection"><span>已选 {selection.length} 个</span><button type="button" disabled={manageLocked || !values.length} onClick={() => setSelected(selection.length === Math.min(values.length, 200) ? [] : values.slice(0, 200).map(value => value.id))}>{selection.length === Math.min(values.length, 200) && values.length ? "清空选择" : values.length > 200 ? "选择前200个" : "全选已显示"}</button><button className={history.deleted ? "" : "ai-destructive"} type="button" disabled={manageLocked || !selection.length} onClick={() => history.deleted ? restore(selection) : setDeleting(selection)}>{history.deleted ? "恢复所选" : "删除所选"}</button></div>}
    {pinned && <div className="ai-conversation-current"><small>当前对话</small>{item(pinned)}</div>}
    <div className="ai-conversation-items" aria-label="对话搜索结果" aria-busy={history.loading}>
      {history.deleted ? history.items.map(item) : <nav className="ai-conversation-groups" aria-label="对话分组">{visibleGroups.map(group => folder(group.id, group.name, group.count, group))}{showUngrouped && folder(null, "未分组")}</nav>}
      {(!tree && !history.items.length || tree && !visibleGroups.length && !showUngrouped) && !history.loading && !history.error && <p className="ai-caption">{searchScope === "groups" && !history.deleted ? "没有匹配的分组" : history.query.trim() ? "没有匹配的对话标题" : history.deleted ? "最近删除为空" : "还没有导演对话"}</p>}
      {!tree && history.nextCursor && <button className="ai-history-more" type="button" disabled={history.loading || locked} onClick={() => void history.more()}>加载更早的对话</button>}
    </div>
    <p className="ai-caption ai-history-project-caption">{projectName ? `新对话关联：${projectName}` : "可先选择项目，也可直接创作"}</p>
    <p className="ai-caption ai-history-status" role="status" aria-label="对话列表状态">{history.loading ? "正在读取本机对话…" : `已显示 ${displayed.length} 个${searchingChats ? "匹配" : ""}对话`}</p>
    {history.error && <div className="ai-history-error"><p className="ai-error" role="alert">{history.error}</p><button type="button" disabled={history.loading} onClick={() => void history.refresh()}>重试加载对话</button></div>}
    {notice && <p className="ai-caption" role="status">{notice}</p>}{error && <p className="ai-error" role="alert">{error}</p>}
    <button className="ai-history-trash-toggle" type="button" disabled={locked} onClick={() => { setRenaming(null); setSelecting(false); setSearchScope("conversations"); setGroupQuery(""); setOpenMenu(null); void history.showDeleted(!history.deleted); }}><Trash2 size={14} aria-hidden="true" />{history.deleted ? "返回对话" : "最近删除"}</button>
    {history.deleted && <p className="ai-caption">仅保存在本机，可恢复；不清理官网会话或素材文件。</p>}
    {deleting && <AiConversationDeleteDialog items={deleting} onConfirm={() => manage(deleting, true)} onClose={() => { setDeleting(null); searchRef.current?.focus(); }} />}
  </aside>;
}
