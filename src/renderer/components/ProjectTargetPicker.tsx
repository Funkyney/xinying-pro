import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Building2, RefreshCw, Search, X } from "lucide-react";
import type { PlatformCatalogSnapshot, Project } from "../../shared/contracts";
import { ProjectConversations, conversationIdFromUrl } from "./ProjectConversations";
import { userFacingError } from "../interaction";
import { availableWorkspaceId, platformWorkspaceSelection, projectGroupLocalDrafts } from "../workspace-selection";
import { platformProjectGroups } from "../../shared/platform-project-groups";

/** A project click selects the shared target. New sessions stay explicit. */
export function ProjectTargetPicker({ catalog, projects, selectedProject, beforeBind, onOpened, onClose, onSyncCatalog }: {
  catalog: PlatformCatalogSnapshot; projects: Project[]; selectedProject: Project | null;
  beforeBind(): Promise<unknown>; onOpened(project: Project): Promise<void>; onClose(): void;
  onSyncCatalog?: () => Promise<unknown>;
}) {
  const dialog = useRef<HTMLDialogElement>(null), busyRef = useRef(false);
  const mounted = useRef(true), receipt = useRef<Project | null>(null);
  const [busy, setBusy] = useState(false), [syncing, setSyncing] = useState(false), [syncError, setSyncError] = useState(""), [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [requestedWorkspaceId, setWorkspaceId] = useState(selectedProject?.platformWorkspaceId || catalog.currentWorkspaceId || "");
  const [projectId, setProjectId] = useState(selectedProject?.platformProjectId || "");
  const [explicitLocalId, setExplicitLocalId] = useState(selectedProject?.id || "");
  const { workspaces, workspace, workspaceId } = platformWorkspaceSelection(catalog, requestedWorkspaceId);
  const available = platformProjectGroups(catalog).filter(p => p.available && p.entries.some(entry => (workspace?.workspaceIds ?? [workspaceId]).includes(entry.workspaceId)));
  const project = available.find(p => p.projectIds.includes(projectId));
  const locals = project ? projectGroupLocalDrafts(project, projects) : [];
  const local = locals.find(p => p.id === explicitLocalId) ?? (locals.length === 1 ? locals[0] : undefined);
  const normalized = query.trim().toLocaleLowerCase("zh-CN");
  const rows = available.filter(p => !normalized || `${p.name} ${p.shortId} ${p.remoteId}`.toLocaleLowerCase("zh-CN").includes(normalized));
  useEffect(() => {
    if (requestedWorkspaceId !== workspaceId) setWorkspaceId(workspaceId);
  }, [requestedWorkspaceId, workspaceId]);
  useEffect(() => {
    mounted.current = true;
    const node = dialog.current!, trigger = document.activeElement;
    node.showModal();
    return () => {
      mounted.current = false; node.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) {
        const visibleTrigger = trigger.closest("details:not([open])")?.querySelector<HTMLElement>(":scope > summary") ?? trigger;
        visibleTrigger.focus({ preventScroll: true });
      }
    };
  }, []);
  const locked = busy || syncing;
  const onBusyChange = (value: boolean) => { busyRef.current = value; setBusy(value); };
  const handleSyncCatalog = async () => {
    if (!onSyncCatalog || busyRef.current || syncing) return;
    setSyncing(true);
    setSyncError("");
    try {
      await onSyncCatalog();
    } catch (error) {
      setSyncError(error instanceof Error ? error.message : String(error));
    } finally {
      setSyncing(false);
    }
  };
  const select = async (id: string, localId?: string) => {
    if (busyRef.current) return;
    onBusyChange(true); setError("");
    try {
      const group = available.find(item => item.projectIds.includes(id));
      let opened = receipt.current && group && projectGroupLocalDrafts(group, [receipt.current]).length && (!localId || localId === receipt.current.id) ? receipt.current : null;
      if (!opened) {
        await beforeBind();
        if (!mounted.current) return;
        opened = await window.xinying.platformProjects.select(id, localId);
        if (!mounted.current) return;
        receipt.current = opened;
      }
      await onOpened(opened);
      receipt.current = null;
    } catch (cause) { if (mounted.current) setError(userFacingError(cause)); }
    finally { if (mounted.current) onBusyChange(false); }
  };
  return createPortal(<dialog ref={dialog} className="project-target-picker" aria-label="选择生成项目与对话" onCancel={event => { event.preventDefault(); if (!busyRef.current) onClose(); }}>
    <header><div><h2>项目与对话</h2><p>点击项目即切换，工作台与 AI 导演同步。已有 MCP 会话优先续用，不自动新建。</p></div><div style={{ display: "flex", alignItems: "center", gap: "8px" }}>{onSyncCatalog && <button type="button" className="button secondary" aria-label="同步心影项目目录" disabled={locked} onClick={() => void handleSyncCatalog()}><RefreshCw size={15} />{syncing ? "正在同步…" : "同步目录"}</button>}<button type="button" className="icon-button" aria-label="关闭项目与对话选择" disabled={busy} onClick={() => { if (!busyRef.current) onClose(); }}><X size={20} /></button></div></header>
    {syncError && <div role="alert" style={{ padding: "8px 24px", background: "var(--danger-soft, #fee2e2)", color: "var(--danger, #b91c1c)", fontSize: "12px" }}>{syncError}</div>}
    <div className="project-target-layout"><section className="project-target-projects" aria-label="项目目录">
      <label>心影空间<select aria-label="选择心影空间" disabled={busy} value={workspace?.id ?? ""} onChange={event => { setWorkspaceId(availableWorkspaceId(catalog, workspaces.find(item => item.id === event.target.value), requestedWorkspaceId)); setProjectId(""); setExplicitLocalId(""); setQuery(""); }}>
        {workspaces.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
      </select></label>
      <label className="project-conversation-search"><Search size={15} /><input aria-label="搜索心影项目" placeholder="搜索项目" value={query} disabled={busy} onChange={event => setQuery(event.target.value)} /></label>
      <div className="project-target-rows">{rows.map(row => { const current = Boolean(selectedProject && projectGroupLocalDrafts(row, [selectedProject]).length); return <button type="button" className={`project-conversation-item${row.id === project?.id ? " selected" : ""}`} key={row.id} aria-current={current ? "true" : undefined} disabled={busy} onClick={() => { setProjectId(row.id); setExplicitLocalId(""); void select(row.id, current ? selectedProject!.id : undefined); }}><Building2 size={16} /><span><strong>{row.name}</strong><small>{current ? "当前项目 · 点击重新核实" : "点击切换项目"}</small></span></button>; })}</div>
      {!rows.length && <p className="project-conversation-state">{normalized ? "没有匹配的项目" : "尚无可用项目，请到空间与项目同步目录。"}</p>}
    </section><section className="project-target-conversations" aria-label="选择项目中的对话">
      {project ? <>
        {locals.length > 1 && <label className="project-target-draft">本地草稿<select aria-label="选择本地草稿" value={local?.id ?? ""} disabled={busy} onChange={event => setExplicitLocalId(event.target.value)}><option value="">请选择要使用的本地草稿</option>{locals.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
        {locals.length <= 1 || local ? <ProjectConversations key={`${local?.platformProjectId ?? project.id}:${local?.id ?? ""}`} projectId={local?.platformProjectId ?? project.id} projectName={project.name} localProjectId={local?.id} selectedId={conversationIdFromUrl(local?.platformUrl)} selectOnClick beforeOpen={beforeBind} onBusyChange={onBusyChange} onOpened={onOpened} /> : <p className="project-conversation-state">该项目有多个本地草稿，请明确选择后再绑定，避免覆盖其他草稿。</p>}
      </> : <p className="project-conversation-state">先选择项目，再选择已有对话；不会自动新建。</p>}
    </section></div>
    {error && <p role="alert" className="error-banner">{error}</p>}
    <footer role="status">{busy ? "正在保存草稿并核实项目，未提交生成…" : "切换保留聊天和草稿。官网历史可查看、重新编辑；新建 MCP 会话使用右侧按钮。"}</footer>
  </dialog>, document.body);
}
