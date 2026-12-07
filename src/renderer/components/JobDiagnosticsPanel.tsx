import { useEffect, useRef, useState } from "react";
import { diagnosticPhaseLabels, diagnosticSubmissionLabels, type JobDiagnosticReport } from "../../shared/job-diagnostics";

export function JobDiagnosticsPanel({ jobId, updatedAt }: { jobId: string; updatedAt: string }) {
  const [report, setReport] = useState<JobDiagnosticReport | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [message, setMessage] = useState("");
  const [exporting, setExporting] = useState(false);
  const exportLock = useRef(false);
  const exportEpoch = useRef(0);
  useEffect(() => {
    ++exportEpoch.current; setMessage("");
    return () => { ++exportEpoch.current; };
  }, [jobId]);
  useEffect(() => {
    if (!expanded) return;
    let active = true; setReport(null); setMessage("");
    void window.xinying.jobs.diagnostics(jobId).then(value => { if (active) setReport(value); })
      .catch(() => { if (active) setMessage("脱敏诊断暂不可用；原任务未修改"); });
    return () => { active = false; };
  }, [jobId, updatedAt, expanded]);
  const visible = report?.task.id === jobId ? report : null;
  return <details className="job-diagnostics-panel" onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary className="detail-section-title">客户端诊断与分段耗时</summary>
    {visible ? <>
      <dl className="job-facts">
        <div><dt>提交边界</dt><dd>{diagnosticSubmissionLabels[visible.submission.state]}</dd></div>
        <div><dt>已记录任务编号</dt><dd>{visible.submission.officialTaskIds.join("、") || "尚未确认"}</dd></div>
        <div><dt>素材快照核对</dt><dd>{visible.snapshot.snapshotRequestMatch === null ? "暂无可核对的已发送快照" : visible.snapshot.snapshotRequestMatch ? "本地素材映射与已发送请求一致" : "原快照存在冲突，未自动重投"}</dd></div>
        {visible.clientTimings.map((timing, index) => <div key={index}><dt>{diagnosticPhaseLabels[timing.phase]}</dt><dd>{(timing.elapsedMs / 1000).toFixed(2)} 秒{timing.outcome === "interrupted" ? " · 已中断" : ""}</dd></div>)}
      </dl>
      <p className="muted-text">只统计客户端预检、素材准备与提交回执，不包含官方排队、异步审核或渲染。诊断不是重新提交许可。</p>
    </> : <p className="muted-text">{message || "正在读取本地诊断…"}</p>}
    <p className="muted-text">导出包含任务及素材数字编号；不包含提示词、文件名或路径、媒体地址、原始错误和授权凭据。</p>
    <div className="table-actions"><button type="button" className="button ghost" disabled={exporting} onClick={() => {
      if (exportLock.current) return; exportLock.current = true; setExporting(true); setMessage("");
      const epoch = exportEpoch.current;
      void window.xinying.jobs.exportDiagnostics(jobId).then(result => { if (epoch === exportEpoch.current) setMessage(result.saved ? "脱敏诊断已导出" : "已取消导出"); })
        .catch(() => { if (epoch === exportEpoch.current) setMessage("未能导出，请选择可写的新文件名；原任务未修改"); }).finally(() => { exportLock.current = false; setExporting(false); });
    }}>{exporting ? "正在导出…" : "导出脱敏诊断"}</button><span role="status">{message}</span></div>
  </details>;
}
