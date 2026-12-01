import { useEffect, useRef, useState } from "react";
import { AI_API_DIAGNOSTIC_LABELS, type AiApiDiagnosticReport } from "../shared/ai-api-diagnostics";
import { userFacingError } from "./interaction";

const active = (value: AiApiDiagnosticReport | null) => value?.status === "running" || value?.status === "awaiting-confirmation";
const labels = { pending: "未执行", running: "验证中", passed: "通过", failed: "未通过", skipped: "未验证", cancelled: "已停止" } as const;
export function AiApiDiagnosticsSettings({ configured, disabled = false, onBusy }: { configured: boolean; disabled?: boolean; onBusy?: (value: boolean) => void }) {
  const [report, setReport] = useState<AiApiDiagnosticReport | null>(null), [working, setWorking] = useState(false), [error, setError] = useState("");
  const alive = useRef(false), lock = useRef(false), current = useRef<AiApiDiagnosticReport | null>(null), sequence = useRef(0);
  const accept = (next: AiApiDiagnosticReport | null) => {
    if (!alive.current) return;
    const previous = current.current;
    if (next && previous && (next.id === previous.id ? next.revision < previous.revision : next.startedAt < previous.startedAt)) return;
    current.current = next; setReport(next);
  };
  useEffect(() => {
    alive.current = true;
    const unsubscribe = window.xinying.ai.onEvent(event => { if (event.type === "api-diagnostics") { sequence.current++; accept(event.report); } });
    return () => {
      alive.current = false; unsubscribe();
      if (active(current.current)) void window.xinying.ai.stopApiDiagnostics(current.current!.id).catch(() => undefined);
    };
  }, []);
  useEffect(() => { onBusy?.(working || active(report)); }, [working, report, onBusy]);
  const load = async () => {
    const version = sequence.current;
    try {
      const next = await window.xinying.ai.apiDiagnostics();
      // A delayed initial empty read must not erase a newly completed run.
      // Credential changes clear results through their explicit null event.
      if (version === sequence.current && (next || !current.current)) accept(next);
    }
    catch (cause) { if (alive.current) setError(userFacingError(cause)); }
  };
  const run = async () => {
    if (lock.current || disabled || active(current.current)) return;
    lock.current = true; sequence.current++; setWorking(true); setError("");
    try { accept(await window.xinying.ai.runApiDiagnostics(true)); }
    catch (cause) { if (alive.current) setError(userFacingError(cause)); }
    finally { lock.current = false; if (alive.current) setWorking(false); }
  };
  const stop = async () => {
    const value = current.current; if (!value || !active(value)) return;
    try { accept(await window.xinying.ai.stopApiDiagnostics(value.id)); }
    catch (cause) { if (alive.current) setError(userFacingError(cause)); }
  };
  return <details className="ai-api-diagnostics" onToggle={event => { if (event.target === event.currentTarget && event.currentTarget.open) void load(); }}>
    <summary>API 能力逐项验证{active(report) ? " · 进行中" : report ? " · 查看本次结果" : ""}</summary>
    <div className="ai-api-diagnostics-content" aria-busy={working || active(report)}>
      <p className="ai-caption">需要时手动运行，先由系统确认费用。最多5次模型请求和一张合成图片，不读取素材、Skill、历史或心影账号，不提交生成。离开设置会停止后续请求。</p>
      <div className="ai-actions"><button type="button" disabled={disabled || working || active(report) || !configured} onClick={() => void run()}>逐项验证 API（可能收费）</button>{active(report) && <button type="button" onClick={() => void stop()}>停止验证</button>}</div>
      {report && <section aria-label="本次 API 验证结果">
        <p className="ai-caption ai-api-diagnostics-target">{report.baseUrl} · {report.model} · 仅本次启动保存</p>
        <ol className="ai-api-diagnostics-steps">{report.steps.map(step => <li key={step.name} data-status={step.status}><div><strong>{AI_API_DIAGNOSTIC_LABELS[step.name]}</strong><span>{labels[step.status]}</span></div><p>{step.note}</p></li>)}</ol>
        <p role="status" className="ai-caption">{report.note}</p>
        <p className="ai-caption">已发送 {report.requests}/5 次。输入 {report.inputTokens === null ? "未返回" : report.inputTokens.toLocaleString()} / 输出 {report.outputTokens === null ? "未返回" : report.outputTokens.toLocaleString()} Token（{report.usageRequests}/{report.requests} 次请求返回完整用量）；未返回不代表零费用。</p>
        <p className="ai-caption">仅证明对应合成测试；Skill、真实生成、音频和视频需分别验收。通过也无法鉴定兼容服务实际使用的模型权重。</p>
      </section>}
      {error && <p className="ai-error" role="alert">{error}</p>}
    </div>
  </details>;
}
