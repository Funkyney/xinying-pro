import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import type { PlatformResultSource, Project } from "../../shared/contracts";
import { generationTargetIdentity } from "../../shared/generation-receipt-target";
import type { ResultLibraryProject } from "../../shared/result-library-scope";
import { ResultLibrarySync } from "./ResultLibrarySync";

export function ResultLibraryProjectPicker({ projects, value, onChange }: {
  projects: ResultLibraryProject[]; value: string; onChange(id: string): void;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const displayWorkspace = (project: ResultLibraryProject) => project.displayWorkspaceId ?? project.workspaceId;

  const groups = useMemo(() => {
    const workspaces = [...new Set(projects.map(displayWorkspace))];
    return workspaces.map(workspaceId => {
      const items = projects.filter(project => displayWorkspace(project) === workspaceId);
      const workspaceName = items[0]?.workspaceName ?? workspaceId;
      return {
        workspaceId,
        workspaceName,
        items: items.map(project => {
          const hasDup = items.some(other => other.id !== project.id && other.name === project.name);
          return {
            project,
            label: hasDup ? `${project.name} · ${project.remoteProjectId.slice(-8)}` : project.name,
          };
        }),
      };
    });
  }, [projects]);

  const activeItem = useMemo(() => {
    for (const group of groups) {
      const found = group.items.find(item => item.project.id === value);
      if (found) return found;
    }
    return groups[0]?.items[0] ?? null;
  }, [groups, value]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return <div ref={containerRef} className="result-project-picker" title="仅筛选结果，不切换工作台草稿或 MCP 生成目标">
    <button
      type="button"
      className="result-project-picker-trigger"
      aria-label="选择官网项目"
      aria-haspopup="listbox"
      aria-expanded={open}
      disabled={!projects.length}
      onClick={() => setOpen(current => !current)}
    >
      <span className="result-project-picker-value">{activeItem?.label ?? "暂无项目记录"}</span>
      <ChevronDown size={14} className={open ? "result-project-picker-chevron is-open" : "result-project-picker-chevron"} aria-hidden="true" />
    </button>
    <select
      aria-label="查看官网项目"
      className="sr-only"
      tabIndex={-1}
      value={value}
      disabled={!projects.length}
      onChange={event => onChange(event.target.value)}
    >
      {!projects.length && <option value="">暂无项目记录</option>}
      {groups.map(group => <optgroup key={group.workspaceId} label={group.workspaceName}>
        {group.items.map(item => <option key={item.project.id} value={item.project.id}>{item.label}</option>)}
      </optgroup>)}
    </select>
    {open && projects.length > 0 && (
      <div className="result-project-picker-popover" role="listbox" aria-label="官网项目列表">
        <div className="result-project-picker-list">
          {groups.map(group => (
            <div key={group.workspaceId} className="result-project-picker-group">
              <div className="result-project-picker-group-title">{group.workspaceName}</div>
              {group.items.map(item => {
                const isActive = item.project.id === value;
                return (
                  <button
                    key={item.project.id}
                    type="button"
                    role="option"
                    aria-selected={isActive}
                    className={isActive ? "result-project-picker-item is-active" : "result-project-picker-item"}
                    onClick={() => {
                      setOpen(false);
                      onChange(item.project.id);
                    }}
                  >
                    <span className="result-project-picker-item-label">{item.label}</span>
                    {isActive && <Check size={14} className="result-project-picker-check" aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    )}
  </div>;
}

/** Only use an already bound local target for explicit sync. Browsing cached
 * projects never adopts/switches a context or silently picks another session. */
export function ResultProjectLibrarySync({ scope, projects, source, run }: {
  scope?: ResultLibraryProject; projects: Project[]; source: PlatformResultSource;
  run(action: () => Promise<unknown>, success?: string): Promise<void>;
}) {
  const [state, setState] = useState({ identity: "", projectId: "", reason: "正在核对同步连接…" });
  const identity = JSON.stringify([scope?.id, scope?.workspaceId, scope?.remoteProjectId, scope?.localProjectIds,
    projects.map(project => [project.id, project.platformUrl])]);
  useEffect(() => {
    let live = true;
    if (!scope) return;
    void window.xinying.officialMcp.status().then(status => {
      if (!live) return;
      const local = status.connected && status.enabled && !status.connecting && !status.contextMismatch && status.remoteProjectId === scope.remoteProjectId
        ? projects.find(project => scope.localProjectIds.includes(project.id)
          && generationTargetIdentity(project.platformUrl)?.sessionId === status.sessionId) : undefined;
      setState({ identity, projectId: local?.id ?? "", reason: local ? ""
        : status.connected ? "仅显示缓存；在右上角连接此项目后可同步。" : "已有结果可浏览；连接官方 MCP 后可同步。" });
    }).catch(() => { if (live) setState({ identity, projectId: "", reason: "已有结果可浏览；同步连接暂不可用。" }); });
    return () => { live = false; };
  }, [identity]);
  const current = state.identity === identity;
  return <ResultLibrarySync projectId={current ? state.projectId : undefined} source={source} run={run}
    unavailableReason={scope ? current ? state.reason : "正在核对同步连接…" : undefined}
    successLabel={source === "personal" ? "已同步当前绑定对话，其他对话的已有结果一并保留" : undefined} />;
}
