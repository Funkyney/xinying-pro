import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { Activity, LogIn, RefreshCw, X } from "lucide-react";
import type { AccountGenerationProgress, AccountGenerationTask, Project } from "../../shared/contracts";
import { generationTargetIdentity } from "../../shared/generation-receipt-target";
import type { ResultLibraryProject } from "../../shared/result-library-scope";
import { userFacingError } from "../interaction";
import { useGenerationProgress } from "../generation-progress-store";
import "./studio-generation-progress.css";

const POSITION_KEY = "xinying:generation-progress-position:v1";

interface Point { x: number; y: number; }

export function clampGenerationProgressPoint(point: Point, measured?: { width: number; height: number }): Point {
  if (typeof window === "undefined") return point;
  const width = measured?.width || Math.min(380, window.innerWidth - 24);
  const expectedHeight = Math.min(window.innerHeight * (window.innerWidth <= 768 ? .56 : .68), 560);
  const height = Math.min(measured?.height || expectedHeight, window.innerHeight - 16);
  const maxX = Math.max(8, window.innerWidth - width - 8);
  const maxY = Math.max(8, window.innerHeight - height - 8);
  return { x: Math.min(Math.max(8, point.x), maxX), y: Math.min(Math.max(8, point.y), maxY) };
}

function defaultPoint(): Point {
  if (typeof window === "undefined") return { x: 24, y: 120 };
  const width = Math.min(380, window.innerWidth - 24);
  const mobile = window.innerWidth <= 768;
  return clampGenerationProgressPoint({
    x: window.innerWidth - width - 24,
    y: mobile ? 96 : Math.max(96, window.innerHeight - 540),
  });
}

function loadPoint(): Point {
  try {
    const stored = JSON.parse(window.localStorage.getItem(POSITION_KEY) ?? "null") as Partial<Point> | null;
    if (stored && Number.isFinite(stored.x) && Number.isFinite(stored.y)) return clampGenerationProgressPoint({ x: Number(stored.x), y: Number(stored.y) });
  } catch {
    // Invalid saved geometry falls back to the default corner.
  }
  return defaultPoint();
}

function stateLabel(task: AccountGenerationTask): string {
  if (task.state === "running") return task.progress === null ? "生成中" : `生成中 ${task.progress}%`;
  if (task.state === "succeeded") return "已完成";
  if (task.state === "failed") return task.canceled ? "已取消" : "失败";
  return "已结束";
}

function progressText(progress: AccountGenerationProgress | null): string {
  if (!progress) return "正在连接账号任务列表…";
  return progress.message;
}

function taskTime(value: string): string {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return "";
  return new Date(time).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
}

/** Account-wide generation progress, including tasks submitted outside Pro.
 * The panel is a draggable fixed layer so the scrolling result grid never
 * clips it. It stops its monitor when closed. */
export function GenerationProgressPanel({ scope, projects, onSynced }: {
  scope?: ResultLibraryProject;
  projects: Project[];
  onSynced: (message: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [monitoring, setMonitoring] = useState(false);
  const { progress, error: progressError, connecting } = useGenerationProgress(monitoring);
  const [syncNote, setSyncNote] = useState("");
  const [syncedRevision, setSyncedRevision] = useState(0);
  const [point, setPoint] = useState<Point>(() => loadPoint());
  const drag = useRef<{ offsetX: number; offsetY: number } | null>(null);
  const syncing = useRef(false);
  const syncedWaves = useRef(new Set<string>());
  const settledClosedWaves = useRef(new Set<string>());
  const panelRef = useRef<HTMLElement | null>(null);
  const currentProjectId = scope?.remoteProjectId ?? "";
  const currentProjectWave = currentProjectId ? progress?.projectWaves?.[currentProjectId] : undefined;
  const completedProjectWaveAt = currentProjectWave?.waveCompletedAt ?? "";
  const completedWaveKey = currentProjectId && completedProjectWaveAt ? `${currentProjectId}:${completedProjectWaveAt}` : "";
  const currentProjectRunningCount = currentProjectWave?.runningCount ?? 0;

  useEffect(() => {
    setSyncNote("");
  }, [currentProjectId]);

  useEffect(() => {
    if (!open || monitoring) return;
    setMonitoring(true);
  }, [open, monitoring]);

  useEffect(() => { if (progressError) setSyncNote(`读取失败：${progressError}`); }, [progressError]);

  useEffect(() => {
    if (open || !monitoring || connecting) return;
    if (!progress) { if (progressError) setMonitoring(false); return; }
    if (progress.phase === "loading") return;
    if (currentProjectRunningCount > 0) return;
    if (completedWaveKey && !syncedWaves.current.has(completedWaveKey) && !settledClosedWaves.current.has(completedWaveKey)) return;
    setMonitoring(false);
  }, [open, monitoring, connecting, progressError, progress, currentProjectRunningCount, completedWaveKey, syncedRevision]);

  useLayoutEffect(() => {
    if (!open) return;
    const onResize = () => setPoint(current => {
      const rect = panelRef.current?.getBoundingClientRect();
      const next = clampGenerationProgressPoint(current, rect);
      return next.x === current.x && next.y === current.y ? current : next;
    });
    onResize();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(onResize);
    if (panelRef.current) observer?.observe(panelRef.current);
    window.addEventListener("resize", onResize);
    return () => { window.removeEventListener("resize", onResize); observer?.disconnect(); };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    try { window.localStorage.setItem(POSITION_KEY, JSON.stringify(point)); } catch { /* storage is optional */ }
  }, [open, point]);

  const attemptSync = useCallback(async (waveKey: string, manual: boolean) => {
    if (!waveKey || syncing.current) return;
    if (!manual && syncedWaves.current.has(waveKey)) return;
    if (!scope) {
      setSyncNote("在结果库选择官网项目后可同步全员素材库。");
      return;
    }
    syncing.current = true;
    setSyncNote("正在同步项目素材库（全员）…");
    try {
      const status = await window.xinying.officialMcp.status();
      const local = status.connected && status.enabled && !status.connecting && !status.contextMismatch
        && status.remoteProjectId === scope.remoteProjectId
        ? projects.find((project) => scope.localProjectIds.includes(project.id)
          && generationTargetIdentity(project.platformUrl)?.sessionId === status.sessionId)
        : undefined;
      if (!local) {
        settledClosedWaves.current.add(waveKey);
        setSyncedRevision((value) => value + 1);
        setSyncNote(status.connected ? "此项目未绑定官方 MCP 对话，绑定后可自动同步。" : "连接官方 MCP 后可自动同步全员素材库。");
        return;
      }
      await window.xinying.results.sync(local.id, "project");
      syncedWaves.current.add(waveKey);
      settledClosedWaves.current.add(waveKey);
      setSyncedRevision((value) => value + 1);
      setSyncNote("已同步项目素材库（全员）");
      onSynced("当前项目生成任务已全部结束，已同步项目素材库（全员）");
    } catch (cause) {
      setSyncNote(manual ? `同步失败：${userFacingError(cause)}` : "同步暂未完成，稍后自动重试。");
    } finally {
      syncing.current = false;
    }
  }, [scope, projects, onSynced]);

  useEffect(() => {
    if (!monitoring || !completedWaveKey) return;
    void attemptSync(completedWaveKey, false);
  }, [monitoring, completedWaveKey, progress?.updatedAt, attemptSync]);

  const onHeaderPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    if ((event.target as HTMLElement).closest("button")) return;
    const rect = panelRef.current?.getBoundingClientRect();
    if (!rect) return;
    drag.current = { offsetX: event.clientX - rect.left, offsetY: event.clientY - rect.top };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onHeaderPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    if (!drag.current) return;
    setPoint(clampGenerationProgressPoint({ x: event.clientX - drag.current.offsetX, y: event.clientY - drag.current.offsetY }, panelRef.current?.getBoundingClientRect()));
  };
  const onHeaderPointerUp = (event: ReactPointerEvent<HTMLElement>) => {
    if (!drag.current) return;
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };

  const running = progress?.runningCount ?? 0;
  const tasks = progress?.tasks ?? [];
  const loginRequired = progress?.phase === "login-required";
  const showPanel = open;

  return <>
    <button type="button" className="button ghost generation-progress-trigger" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
      <Activity size={16} />生成进度{running > 0 && <b className="generation-progress-badge">{running}</b>}
    </button>
    {showPanel && createPortal(
      <section ref={panelRef} className="generation-progress-panel" data-progress-overlay="" role="dialog" aria-label="账号生成进度" style={{ left: point.x, top: point.y }}>
        <header onPointerDown={onHeaderPointerDown} onPointerMove={onHeaderPointerMove} onPointerUp={onHeaderPointerUp} onPointerCancel={onHeaderPointerUp}>
          <div><Activity size={15} /><strong>生成进度</strong>{running > 0 && <span className="generation-progress-badge">{running}</span>}</div>
          <button type="button" className="icon-button" aria-label="关闭生成进度" onClick={() => setOpen(false)}><X size={15} /></button>
        </header>
        <div className="generation-progress-status">
          <span>{progressText(progress)}</span>
          {progress?.updatedAt && <small>{new Date(progress.updatedAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", second: "2-digit" })} 更新</small>}
        </div>
        {loginRequired && <button type="button" className="button secondary generation-progress-login" onClick={() => void window.xinying.session.openLogin()}><LogIn size={14} />登录心影后继续检测</button>}
        {!loginRequired && <ul className="generation-progress-list">
          {!tasks.length && <li className="generation-progress-empty">{progress?.phase === "unavailable" ? "暂时读不到任务列表，正在自动重试。" : progress ? "当前账号没有进行中的生成，也没有本轮新完成的任务。" : "正在读取账号任务列表…"}</li>}
          {tasks.map((task) => <li key={task.id} data-state={task.state}>
            <div className="generation-progress-task-head">
              <strong title={task.name}>{task.name}</strong>
              <span className={`generation-progress-state ${task.state}`}>{stateLabel(task)}</span>
            </div>
            <div className="generation-progress-task-meta">
              <span>{task.typeName}</span>
              {task.projectName && <span title={task.projectName}>{task.projectName}</span>}
              {taskTime(task.createdAt) && <span>{taskTime(task.createdAt)}</span>}
            </div>
            {task.state === "running" && <div className={`job-progress ${task.progress === null ? "indeterminate" : ""}`}><div><i style={task.progress === null ? undefined : { width: `${task.progress}%` }} /></div><span>{task.progress === null ? "…" : `${task.progress}%`}</span></div>}
          </li>)}
        </ul>}
        <footer>
          <div className="generation-progress-counts">
            <span>生成中 <b>{progress?.runningCount ?? 0}</b></span>
            <span>成功 <b>{progress?.succeededCount ?? 0}</b></span>
            <span>失败 <b>{progress?.failedCount ?? 0}</b></span>
          </div>
          {syncNote && <small className="generation-progress-sync-note">{syncNote}</small>}
          {completedWaveKey && <button type="button" className="button ghost" disabled={!scope} onClick={() => void attemptSync(completedWaveKey, true)}><RefreshCw size={13} />重新同步全员素材库</button>}
        </footer>
      </section>,
      document.body,
    )}
  </>;
}

