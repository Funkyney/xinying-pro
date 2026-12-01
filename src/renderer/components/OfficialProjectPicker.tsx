import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw, Search } from "lucide-react";
import type { OfficialMcpProject, OfficialMcpProjectPage, Project } from "../../shared/contracts";
import { userFacingError } from "../interaction";

export function OfficialProjectPicker({ projects, selectedProjectId, connected, disabled, onCreateLocal, onCreateOfficial }: {
  projects: Project[];
  selectedProjectId: string;
  connected: boolean;
  disabled: boolean;
  onCreateLocal: (id: string) => Promise<void>;
  onCreateOfficial: (contextRef: string) => Promise<void>;
}) {
  const [source, setSource] = useState<"official" | "local">("official");
  const [localId, setLocalId] = useState(selectedProjectId);
  const [query, setQuery] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [directory, setDirectory] = useState<OfficialMcpProjectPage | null>(null);
  const [selection, setSelection] = useState<OfficialMcpProject | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const requestId = useRef(0);
  useEffect(() => { setLocalId(selectedProjectId); }, [selectedProjectId]);
  const load = useCallback(async (search: string, page: number) => {
    const id = ++requestId.current;
    setLoading(true); setError(""); setSelection(null);
    try {
      const next = await window.xinying.officialMcp.projects(search, page);
      if (id !== requestId.current) return;
      setDirectory(next); setAppliedQuery(search);
    } catch (cause) {
      if (id !== requestId.current) return;
      setDirectory(null); setError(userFacingError(cause));
    } finally { if (id === requestId.current) setLoading(false); }
  }, []);
  useEffect(() => {
    if (connected) void load("", 1);
    else { requestId.current++; setDirectory(null); setSelection(null); setLoading(false); setError(""); }
    return () => { requestId.current++; };
  }, [connected, load]);
  const localProjects = projects.filter(project => project.platformUrl && project.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const official = source === "official";
  return <div className="official-mcp-options official-project-picker">
    <label htmlFor="official-project-search">选择项目，绑定新的官方对话（可选）</label>
    <div className="official-project-sources" role="group" aria-label="项目来源">
      <button type="button" aria-pressed={official} disabled={disabled} onClick={() => setSource("official")}>官方项目</button>
      <button type="button" aria-pressed={!official} disabled={disabled} onClick={() => setSource("local")}>本地已绑定 · {projects.length}</button>
    </div>
    <form className="official-project-search" onSubmit={event => { event.preventDefault(); if (official && connected && !disabled && !loading) void load(query.trim(), 1); }}>
      <Search size={16} aria-hidden="true" />
      <input id="official-project-search" type="search" aria-label={official ? "搜索官方项目或团队" : "搜索本地项目"} maxLength={200} value={query} disabled={disabled} placeholder={official ? "搜索项目、团队名称或 ID" : "搜索本地项目名称"} onChange={event => setQuery(event.target.value)} />
      {official && <button type="submit" className="button ghost" disabled={disabled || !connected || loading}>{loading ? <RefreshCw size={15} className="spinning" /> : "搜索"}</button>}
    </form>
    {official ? <>
      {!connected ? <p className="muted">连接官方心影后，可直接查询当前账号有权限的项目，不受本地项目数量限制。</p> : <>
        <div className="official-project-count" aria-live="polite"><span>{loading ? "正在读取官方项目…" : directory ? `共 ${directory.total} 个可访问项目 · 本页 ${directory.items.length} 个` : "官方项目目录"}</span><button type="button" className="button ghost" disabled={disabled || loading} onClick={() => void load(appliedQuery, directory?.page ?? 1)} aria-label="刷新官方项目"><RefreshCw size={14} /></button></div>
        {error && <p className="official-project-error" role="alert">{error}</p>}
        <div className="official-project-list" role="group" aria-label="官方项目列表" aria-busy={loading}>
          {!loading && directory?.items.length === 0 && <p className="muted">没有匹配的项目，试试其他项目名或团队名。</p>}
          {directory?.items.map(item => <label className={`official-project-option ${selection?.contextRef === item.contextRef ? "selected" : ""}`} key={item.contextRef}>
            <input type="radio" name="official-project-choice" disabled={disabled || loading} checked={selection?.contextRef === item.contextRef} onChange={() => setSelection(item)} />
            <span><strong>{item.projectName}</strong><small>{[item.groupName, item.teamName || "个人空间"].filter(Boolean).join(" / ")} · {item.projectId.slice(0, 8)}</small></span>
          </label>)}
        </div>
        {directory && <div className="official-project-pagination"><button type="button" className="button ghost" disabled={disabled || loading || directory.page <= 1} onClick={() => void load(appliedQuery, directory.page - 1)}>上一页</button><span>第 {directory.page} 页 / {Math.max(1, Math.ceil(directory.total / directory.pageSize))} 页</span><button type="button" className="button ghost" disabled={disabled || loading || !directory.hasMore} onClick={() => void load(appliedQuery, directory.page + 1)}>下一页</button></div>}
      </>}
    </> : <select id="official-project" aria-label="本地已绑定的心影项目" value={localId} disabled={disabled} onChange={event => setLocalId(event.target.value)}><option value="">选择本地已绑定的心影项目</option>{localProjects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}</select>}
    {selection && official && <p className="official-project-selection">已选：{selection.teamName || "个人空间"} / {selection.projectName}</p>}
    <button type="button" className="button secondary" disabled={disabled || !connected || (official ? loading || !selection : !localProjects.some(project => project.id === localId))} onClick={() => { if (official && selection) void onCreateOfficial(selection.contextRef); else if (!official && localId) void onCreateLocal(localId); }}>新建并绑定官方对话…</button>
    <p>查询和选择不会切换项目。确认新建后才绑定；未在本地的项目会加入 Pro。旧对话保留，不想新建可跳过。</p>
  </div>;
}
