import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Building2, Search, X } from "lucide-react";
import type { PlatformCatalogSnapshot, Project } from "../../shared/contracts";
import { ProjectConversations, conversationIdFromUrl } from "./ProjectConversations";

/** Browsing projects is inert. Only the explicit conversation click delegates
 * exact-target verification/binding to the main process; it never guesses one. */
export function ProjectTargetPicker({ catalog, projects, selectedProject, beforeBind, onOpened, onClose }: {
  catalog: PlatformCatalogSnapshot; projects: Project[]; selectedProject: Project | null;
  beforeBind(): Promise<unknown>; onOpened(project: Project): Promise<void>; onClose(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null), busyRef = useRef(false);
  const [busy, setBusy] = useState(false), [query, setQuery] = useState("");
  const [workspaceId, setWorkspaceId] = useState(selectedProject?.platformWorkspaceId || catalog.currentWorkspaceId || catalog.workspaces.find(w => w.available)?.id || "");
  const [projectId, setProjectId] = useState(selectedProject?.platformProjectId || "");
  const [explicitLocalId, setExplicitLocalId] = useState(selectedProject?.id || "");
  const available = catalog.projects.filter(p => p.available && p.workspaceId === workspaceId);
  const project = available.find(p => p.id === projectId);
  const locals = project ? projects.filter(p => p.platformProjectId === project.id) : [];
  const local = locals.find(p => p.id === explicitLocalId) ?? (locals.length === 1 ? locals[0] : undefined);
  const normalized = query.trim().toLocaleLowerCase("zh-CN");
  const rows = available.filter(p => !normalized || `${p.name} ${p.shortId} ${p.remoteId}`.toLocaleLowerCase("zh-CN").includes(normalized));
  useEffect(() => {
    const node = dialog.current!, trigger = document.activeElement;
    node.showModal();
    return () => { node.close(); if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true }); };
  }, []);
  const onBusyChange = (value: boolean) => { busyRef.current = value; setBusy(value); };
  return createPortal(<dialog ref={dialog} className="project-target-picker" aria-label="选择生成项目与对话" onCancel={event => { event.preventDefault(); if (!busyRef.current) onClose(); }}>
    <header><div><h2>选择项目与对话</h2><p>选择可用 MCP 生成目标，或在项目内新建；官网旧对话可单独查看历史并复制重新编辑。</p></div><button type="button" className="icon-button" aria-label="关闭项目与对话选择" disabled={busy} onClick={() => { if (!busyRef.current) onClose(); }}><X size={20} /></button></header>
    <div className="project-target-layout"><section className="project-target-projects" aria-label="项目目录">
      <label>心影空间<select aria-label="选择心影空间" disabled={busy} value={workspaceId} onChange={event => { setWorkspaceId(event.target.value); setProjectId(""); setExplicitLocalId(""); setQuery(""); }}>
        {catalog.workspaces.filter(w => w.available).map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
      </select></label>
      <label className="project-conversation-search"><Search size={15} /><input aria-label="搜索心影项目" placeholder="搜索项目" value={query} disabled={busy} onChange={event => setQuery(event.target.value)} /></label>
      <div className="project-target-rows">{rows.map(row => <button type="button" className={`project-conversation-item${row.id === project?.id ? " selected" : ""}`} key={row.id} aria-current={row.id === project?.id ? "true" : undefined} disabled={busy} onClick={() => { setProjectId(row.id); setExplicitLocalId(""); }}><Building2 size={16} /><span><strong>{row.name}</strong><small>{row.id === selectedProject?.platformProjectId ? "工作台当前项目" : "点击查看对话，尚不切换生成目标"}</small></span></button>)}</div>
      {!rows.length && <p className="project-conversation-state">{normalized ? "没有匹配的项目" : "尚无可用项目，请到空间与项目同步目录。"}</p>}
    </section><section className="project-target-conversations" aria-label="选择项目中的对话">
      {project ? <>
        {locals.length > 1 && <label className="project-target-draft">本地草稿<select aria-label="选择本地草稿" value={local?.id ?? ""} disabled={busy} onChange={event => setExplicitLocalId(event.target.value)}><option value="">请选择要使用的本地草稿</option>{locals.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
        {locals.length <= 1 || local ? <ProjectConversations key={`${project.id}:${local?.id ?? ""}`} projectId={project.id} projectName={project.name} localProjectId={local?.id} selectedId={conversationIdFromUrl(local?.platformUrl)} selectOnClick beforeOpen={beforeBind} onBusyChange={onBusyChange} onOpened={onOpened} /> : <p className="project-conversation-state">该项目有多个本地草稿，请明确选择后再绑定，避免覆盖其他草稿。</p>}
      </> : <p className="project-conversation-state">先选择项目，再选择已有对话；不会自动新建。</p>}
    </section></div>
    <footer role="status">{busy ? "正在保存草稿并向官方 MCP 核实所选目标，未提交生成…" : "历史来源与生成目标独立。复制记录不改变目标；切换或新建 MCP 对话保留当前项目的编辑内容。"}</footer>
  </dialog>, document.body);
}
