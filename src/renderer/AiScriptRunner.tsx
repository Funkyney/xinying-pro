import { useEffect, useRef, useState } from "react";
import type { AiScriptRun } from "../shared/ai-contracts";
import { userFacingError } from "./interaction";

const labels: Record<AiScriptRun["status"], string> = { "preparing-runtime": "准备运行环境", "awaiting-confirmation": "等待原生确认", running: "运行中", completed: "已正常退出", failed: "执行失败，需核对", cancelled: "未运行，已取消", stopped: "已停止，需核对", "timed-out": "已超时，需核对", unknown: "结果未知，勿重跑" };
const active = (record: AiScriptRun) => ["preparing-runtime", "running", "awaiting-confirmation"].includes(record.status);

export function AiScriptRunner({ conversationId, selectedPath, fullAccess, working }: {
  conversationId: string; selectedPath?: string; fullAccess: boolean; working: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [script, setScript] = useState(selectedPath ?? "");
  const [argsText, setArgsText] = useState("[]");
  const [cwd, setCwd] = useState("");
  const [seconds, setSeconds] = useState("60");
  const [records, setRecords] = useState<AiScriptRun[]>([]);
  const [checking, setChecking] = useState(false);
  const [ready, setReady] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [stopping, setStopping] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [unconfirmed, setUnconfirmed] = useState<string | null>(null);
  const live = useRef(true); const lock = useRef(false); const refreshing = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => { setScript(selectedPath ?? ""); }, [selectedPath]);
  const refresh = async (requestId?: string) => {
    if (refreshing.current || !fullAccess) return;
    refreshing.current = true; setChecking(true);
    try {
      const next = await window.xinying.ai.scriptRuns(conversationId);
      if (!live.current) return;
      setRecords(current => {
        const combined = new Map(current.map(record => [record.requestId, record]));
        for (const record of next) {
          const previous = combined.get(record.requestId);
          // A read begun before the run's completion must not replace its final
          // receipt with an older running state, or hide a just-returned receipt.
          if (!previous || (active(previous) && (!active(record) || record.updatedAt >= previous.updatedAt))) combined.set(record.requestId, record);
        }
        return [...combined.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 12);
      }); setReady(true);
      if (requestId) {
        const original = await window.xinying.ai.scriptRuns(conversationId, requestId);
        if (!live.current) return;
        if (!original.length || !original.some(active)) setUnconfirmed(null);
      }
    } catch (cause) { if (live.current) { setReady(false); setError(userFacingError(cause)); } }
    finally { refreshing.current = false; if (live.current) setChecking(false); }
  };
  useEffect(() => {
    setReady(false);
    if (!fullAccess) setRecords([]);
    if (open && fullAccess) void refresh();
  }, [open, fullAccess]);
  const hasActive = records.some(active);
  useEffect(() => {
    if (!open || !fullAccess || (!pending && !hasActive)) return;
    // App-owned, local read-only progress while a specific script is live. No
    // model turn, external polling, or execution/retry is triggered by this timer.
    const timer = setInterval(() => void refresh(), 1200);
    return () => clearInterval(timer);
  }, [open, fullAccess, pending, hasActive]);
  const run = async () => {
    if (lock.current || !ready || !fullAccess || unconfirmed || hasActive) return;
    lock.current = true; setError("");
    let requestId: string | undefined;
    try {
      const args: unknown = JSON.parse(argsText);
      if (!Array.isArray(args) || args.some(arg => typeof arg !== "string")) throw new Error('参数必须为字符串JSON数组，例如 ["--input", "素材目录"]；不会解析Shell语法');
      const timeoutMs = Number(seconds) * 1000;
      if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 600_000) throw new Error("超时须为1至600秒");
      if (!/\.(?:[cm]?js|py)$/i.test(script.trim())) throw new Error("请选择js、mjs、cjs或py脚本");
      const source = await window.xinying.ai.readFile(conversationId, script.trim());
      if (!source.version || source.format || source.truncated) throw new Error("必须是完整UTF-8脚本，不能运行提取文档或截断内容");
      if (!live.current) return;
      requestId = crypto.randomUUID(); setPending(requestId);
      const result = await window.xinying.ai.runScript(conversationId, { requestId, path: source.path, expectedVersion: source.version,
        args, ...(cwd.trim() ? { cwd: cwd.trim() } : {}), timeoutMs });
      if (!live.current) return;
      setRecords(current => [result, ...current.filter(record => record.requestId !== result.requestId)].slice(0, 12));
      await refresh();
    } catch (cause) {
      if (live.current) { setError(userFacingError(cause)); if (requestId) setUnconfirmed(requestId); }
    } finally { lock.current = false; if (live.current) setPending(null); }
  };
  const stop = async (requestId: string) => {
    if (stopping) return;
    setStopping(requestId); setError("");
    try {
      const result = await window.xinying.ai.stopScript(conversationId, requestId);
      if (live.current) { setRecords(current => [result, ...current.filter(record => record.requestId !== requestId)].slice(0, 12)); setUnconfirmed(null); }
    } catch (cause) { if (live.current) { setError(userFacingError(cause)); setUnconfirmed(requestId); } }
    finally { if (live.current) setStopping(null); }
  };
  return <details className="ai-script-runner" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>本地脚本 · 完全访问</summary>
    <p className="ai-caption">仅运行可信 Node／Python 代码。非沙箱执行，可读写系统账户有权限的文件并联网；每次还需原生风险确认。不会传入 Pro 凭据或自动安装依赖。</p>
    {!fullAccess && <p className="ai-caption" role="status">请先明确开启“完全访问”；项目读写不能限制任意脚本的访问范围。手动运行不需要云端分析或心影上传许可。</p>}
    <label>脚本路径<input aria-label="本地脚本路径" disabled={!!pending || working} value={script} placeholder="选择预览脚本，或粘贴文件路径" onChange={event => setScript(event.target.value)} /></label>
    <label>参数（JSON 数组）<textarea aria-label="脚本参数JSON数组" disabled={!!pending || working} rows={2} value={argsText} onChange={event => setArgsText(event.target.value)} /></label>
    <label>工作目录<input aria-label="脚本工作目录" disabled={!!pending || working} value={cwd} placeholder="留空使用已授权工作区" onChange={event => setCwd(event.target.value)} /></label>
    <label>超时（秒）<input aria-label="脚本超时秒数" type="number" min="1" max="600" disabled={!!pending || working} value={seconds} onChange={event => setSeconds(event.target.value)} /></label>
    <div className="ai-script-actions"><button type="button" disabled={!fullAccess || !ready || working || !!pending || !!unconfirmed || hasActive || !script.trim()} onClick={() => void run()}>检查并确认运行</button>
      <button type="button" disabled={!fullAccess || checking} onClick={() => void refresh(unconfirmed ?? undefined)}>{checking ? "核对中…" : "刷新运行记录"}</button>
      {pending && !records.some(record => record.requestId === pending && active(record)) && <button type="button" disabled={!!stopping} onClick={() => void stop(pending)}>停止本次脚本</button>}
    </div>
    {pending && <p className="ai-caption" role="status">正在准备运行环境、等待本机确认或脚本结束；可以独立停止，不需要等待其他文件操作。</p>}
    {unconfirmed && <p className="ai-error" role="alert">执行回复未确认。请刷新核对原请求 {unconfirmed}；不会自动新建请求或重跑。</p>}
    {error && <p className="ai-error" role="alert">{error}</p>}
    {records.map(record => <section className="ai-script-record" key={record.requestId} aria-label={`脚本记录 ${record.requestId}`}>
      <div><strong role="status">{labels[record.status]}</strong>{active(record) && <button type="button" disabled={!!stopping} onClick={() => void stop(record.requestId)}>{stopping === record.requestId ? "正在停止…" : "停止此脚本"}</button>}</div>
      <small>{record.path}</small><time>{new Date(record.updatedAt).toLocaleString()}{record.exitCode !== null ? ` · 退出码 ${record.exitCode}` : ""}</time>
      <p>{record.message}</p>
      <details><summary>执行参数与源码指纹</summary><small>{record.interpreter}<br />工作目录：{record.cwd}<br />参数：{JSON.stringify(record.args)}<br />SHA-256：{record.sha256}<br />请求：{record.requestId}</small></details>
      {(record.stdout || record.stderr) && <details open={active(record)}><summary>标准输出与错误输出{record.outputTruncated ? "（已达48KB上限，不是全部）" : ""}</summary>
        {record.stdout && <pre aria-label="脚本标准输出">{record.stdout}</pre>}{record.stderr && <pre aria-label="脚本错误输出">{record.stderr}</pre>}
      </details>}
    </section>)}
    {ready && !records.length && <p className="ai-caption">暂无运行记录。退出或超时后不会自动重跑；已产生的副作用不能自动撤回。</p>}
  </details>;
}
