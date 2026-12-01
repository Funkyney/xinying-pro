import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Archive, Search, X } from "lucide-react";
import { MANAGED_BACKUP_COVERAGE, type ManagedBackupInspectionState, type ManagedBackupState } from "../shared/managed-backup";
import { userFacingError } from "./interaction";

const size = (bytes: number) => bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(2)} GB` : `${(bytes / 1024 ** 2).toFixed(1)} MB`;

export function ManagedBackupSettings() {
  const [working, setWorking] = useState(false), [error, setError] = useState("");
  const [inspection, setInspection] = useState<ManagedBackupInspectionState>({ phase: "idle", message: "" });
  const [selectingInspection, setSelectingInspection] = useState(false);
  const busy = useRef(false), alive = useRef(true);
  const inspectionActive = useRef(false);
  const inspecting = selectingInspection || ["selecting", "checking", "stopping"].includes(inspection.phase);
  useEffect(() => {
    alive.current = true; const api = window.xinying.backup; let revision = 0;
    const accept = (next: ManagedBackupInspectionState) => { inspectionActive.current = ["selecting", "checking", "stopping"].includes(next.phase); setInspection(next); };
    const off = api.onInspectionState(next => { revision++; if (alive.current) accept(next); });
    void api.inspectionState().then(next => { if (alive.current && revision === 0) accept(next); }).catch(() => undefined);
    return () => { alive.current = false; off(); if (inspectionActive.current) void api.cancelInspection().catch(() => undefined); };
  }, []);
  const create = async () => {
    if (busy.current || inspectionActive.current) return; busy.current = true; setWorking(true); setError("");
    try { await window.xinying.backup.createAndQuit(); }
    catch (cause) { if (alive.current) setError(userFacingError(cause)); }
    finally { busy.current = false; if (alive.current) setWorking(false); }
  };
  const inspect = async () => {
    if (busy.current || inspectionActive.current) return;
    busy.current = true; inspectionActive.current = true; setSelectingInspection(true); setError("");
    try { await window.xinying.backup.inspect(); }
    catch (cause) { if (alive.current) setError(userFacingError(cause)); }
    finally { busy.current = false; inspectionActive.current = false; if (alive.current) setSelectingInspection(false); }
  };
  const cancelInspection = () => { void window.xinying.backup.cancelInspection().catch(cause => { if (alive.current) setError(userFacingError(cause)); }); };
  const report = inspection.phase === "passed" ? inspection.report : undefined;
  return <details className="ai-python-cache-settings ai-skills-section" onToggle={event => { if (!event.currentTarget.open && inspectionActive.current) cancelInspection(); }}>
    <summary>托管资料备份</summary>
    <div className="ai-python-cache-content" aria-label="托管资料备份设置" aria-busy={working || inspecting}>
      <p className="ai-caption">先保存草稿、停止后台，再复制和核对资料，完成后退出。包含数据库、托管素材、对话附件副本、Skill、部分引擎历史及选定的界面恢复草稿；不上传、不调用模型。</p>
      <p className="ai-caption">备份未额外加密，可能含私人内容，请勿公开。不含外部素材目录、浏览器登录资料、记住的授权承诺及未识别的界面缓存；不是完整 App 备份，暂不能直接恢复启用。</p>
      <p className="ai-caption">取消或失败后后台可能已暂停，需要退出重开；不会自动重提生成，也不删除未完成备份。</p>
      <div className="ai-actions">
        <button type="button" disabled={working || inspecting} onClick={() => void create()}><Archive size={15} />{working ? "正在选择或准备备份…" : "选择位置，备份并退出…"}</button>
        <button type="button" disabled={working || inspecting} onClick={() => void inspect()}><Search size={15} />选择已有备份并核对…</button>
        {inspecting && <button type="button" disabled={inspection.phase === "stopping"} onClick={cancelInspection}><X size={15} />{inspection.phase === "stopping" ? "正在停止核对…" : "停止核对"}</button>}
      </div>
      <p className="ai-caption">核对旧备份不会暂停创作、不上传、不恢复。关闭此区或离开设置会停止核对；核对结果只代表本次检查，不证明来源可信或完整可恢复。</p>
      {inspection.phase !== "idle" && <section className="ai-backup-review" aria-label="已有备份核对" aria-busy={inspecting}>
        <p className={inspection.phase === "failed" ? "ai-error" : "ai-caption"} role={inspection.phase === "failed" ? "alert" : "status"}>{inspection.message}</p>
        {inspection.entriesChecked !== undefined && <p className="ai-caption">已检查 {inspection.entriesChecked} 项 · {size(inspection.bytes ?? 0)}（不是整体百分比）</p>}
        {inspection.directory && <p className="ai-skill-path">{inspection.directory}</p>}
        {report && <>
          <p className="ai-caption">创建于 {new Date(report.createdAt).toLocaleString()} · 格式 v{report.formatVersion}<br />本次核对 {new Date(report.checkedAt).toLocaleString()} · {report.files} 个文件 · {size(report.bytes)}</p>
          <ul className="ai-backup-coverage" aria-label="备份覆盖范围">{report.coverage.map(item => <li key={item.kind}><span>{MANAGED_BACKUP_COVERAGE[item.kind]}</span><span>{item.present ? `${item.files} 文件 · ${item.directories} 目录 · ${size(item.bytes)}` : "未包含"}</span></li>)}</ul>
          <p className="ai-caption">另有 {report.unrecognizedCount} 项源目录条目未纳入备份。{report.formatVersion === 1 && "此旧格式不含选定界面恢复草稿。"}不含外部素材、浏览器登录和已记住的授权；部分引擎历史不等于可直接续接。</p>
          <p className="ai-caption">备份未额外加密。此次仅核对，不启用旧数据、不恢复权限、不重新提交任务。</p>
        </>}
      </section>}
      {error && <p className="ai-error" role="alert">{error}</p>}
    </div>
  </details>;
}

/** Portal stays operable outside the inert application root. A failed/cancelled
 * backup never traps the user behind a paused renderer: explicit exit remains. */
export function ManagedBackupProgress() {
  const [state, setState] = useState<ManagedBackupState>({ phase: "idle", message: "" });
  const [working, setWorking] = useState(false), [error, setError] = useState("");
  const button = useRef<HTMLButtonElement>(null), previousFocus = useRef<HTMLElement | null>(null), busy = useRef(false), alive = useRef(true);
  useEffect(() => {
    alive.current = true; const api = window.xinying.backup; if (!api) return;
    let revision = 0;
    const off = api.onState(next => { revision++; if (alive.current) { setState(next); setError(""); } });
    void api.state().then(next => { if (alive.current && revision === 0) setState(next); }).catch(() => undefined);
    return () => { alive.current = false; off(); };
  }, []);
  const open = state.phase !== "idle";
  useLayoutEffect(() => {
    if (!open) return;
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; button.current?.focus();
    return () => { if (previousFocus.current?.isConnected) previousFocus.current.focus(); };
  }, [open]);
  useLayoutEffect(() => { if (state.phase === "failed") button.current?.focus(); }, [state.phase]);
  const perform = async () => {
    if (busy.current) return; busy.current = true; setWorking(true); setError("");
    try { await (state.phase === "failed" ? state.paused ? window.xinying.backup.exit() : window.xinying.backup.dismiss() : window.xinying.backup.cancel()); }
    catch (cause) { if (alive.current) setError(userFacingError(cause)); }
    finally { busy.current = false; if (alive.current) setWorking(false); }
  };
  if (!open) return null;
  return createPortal(<div className="modal-backdrop managed-backup-backdrop"><section className="confirm-modal managed-backup-dialog" role="dialog" aria-modal="true" aria-labelledby="managed-backup-title" onKeyDown={event => {
    if (event.key === "Tab") { event.preventDefault(); button.current?.focus(); }
    if (event.key === "Escape" && !["failed", "completed", "stopping"].includes(state.phase)) { event.preventDefault(); void perform(); }
  }}>
    <div className="modal-icon"><Archive size={22} /></div><h2 id="managed-backup-title">{state.phase === "failed" ? "备份未完成" : state.phase === "completed" ? "备份核对完成" : "正在备份托管资料"}</h2>
    <p role="status">{state.message}</p>
    {state.files !== undefined && <p className="ai-caption">已处理 {state.files} 个文件 · {size(state.bytes ?? 0)}（当前阶段计数，不是整体百分比）</p>}
    {state.directory && <p className="ai-skill-path">{state.directory}</p>}
    <p className="ai-caption">资料不会上传。后台停止后不自动恢复队列；未完成目录保留，不可当作有效备份或直接启动。</p>
    {error && <p className="ai-error" role="alert">{error}</p>}
    {state.phase !== "completed" && <div className="modal-actions"><button type="button" className="button ghost" ref={button} disabled={working || state.phase === "stopping"} onClick={() => void perform()}>{state.phase === "failed" ? state.paused ? "退出心影Pro" : "返回设置处理草稿" : <><X size={15} />{state.phase === "stopping" ? "正在停止…" : "取消备份…"}</>}</button></div>}
  </section></div>, document.body);
}
