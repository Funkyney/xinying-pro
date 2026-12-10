import { useEffect, useState } from "react";
import type { PlatformResultSource, Project } from "../../shared/contracts";
import { generationTargetIdentity } from "../../shared/generation-receipt-target";
import type { ResultLibraryProject } from "../../shared/result-library-scope";
import { ResultLibrarySync } from "./ResultLibrarySync";

export function ResultLibraryProjectPicker({ projects, value, onChange }: {
  projects: ResultLibraryProject[]; value: string; onChange(id: string): void;
}) {
  const displayWorkspace = (project: ResultLibraryProject) => project.displayWorkspaceId ?? project.workspaceId;
  const workspaces = [...new Set(projects.map(displayWorkspace))];
  return <label className="result-project-picker" title="仅筛选结果，不切换工作台草稿或 MCP 生成目标">
    <span>查看官网项目</span>
    <select aria-label="查看官网项目" value={value} disabled={!projects.length} onChange={event => onChange(event.target.value)}>
      {!projects.length && <option value="">暂无项目记录</option>}
      {workspaces.map(workspaceId => <optgroup key={workspaceId} label={projects.find(project => displayWorkspace(project) === workspaceId)!.workspaceName}>
        {projects.filter(project => displayWorkspace(project) === workspaceId).map(project => <option key={project.id} value={project.id}>
          {project.name}{projects.some(other => other.id !== project.id && displayWorkspace(other) === workspaceId && other.name === project.name) ? ` · ${project.remoteProjectId.slice(-8)}` : ""}
        </option>)}
      </optgroup>)}
    </select>
  </label>;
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
