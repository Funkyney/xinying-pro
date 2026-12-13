import { useEffect, useRef, useState } from "react";
import type { AiGenerationSubmission } from "../shared/ai-contracts";
import { userFacingError } from "./interaction";
import { AiGenerationReceiptRecovery } from "./AiGenerationReceiptRecovery";
import { AiGenerationBindingIdentity } from "./AiGenerationBindingIdentity";
import { inspectGenerationReceiptTarget } from "../shared/generation-receipt-target";

const stages = { preparing: "准备素材与参数", authorizing: "人物视频独立授权", submitting: "等待心影确认提交", finished: "已确认提交" };
const jobStatuses: Record<string, string> = { queued: "本地排队", submitting: "提交中", running: "排队／生成中", completed: "已完成", failed: "失败", cancelled: "已取消", "needs-human": "需要处理", "needs-login": "需要登录" };

function SubmissionWaitTime({ authorizedAt }: { authorizedAt: string }) {
  const [now, setNow] = useState(Date.now);
  const start = Date.parse(authorizedAt);
  useEffect(() => {
    if (!Number.isFinite(start) || start > Date.now()) return;
    setNow(Date.now());
    // Local presentation only: never write a per-second timestamp to storage
    // or make an extra model, IPC or platform request for a clock tick.
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [start]);
  if (!Number.isFinite(start) || start > now) return null;
  const seconds = Math.max(0, Math.floor((now - start) / 1000));
  const duration = seconds < 60 ? `${seconds}秒`
    : seconds < 3600 ? `${Math.floor(seconds / 60)}分${seconds % 60}秒`
      : `${Math.floor(seconds / 3600)}小时${Math.floor(seconds % 3600 / 60)}分${seconds % 60}秒`;
  return <small className="ai-caption" role="timer" aria-label="本批提交等待时间" aria-live="off">自确认起已等待 {duration}（非成片进度）</small>;
}

export function AiGenerationSubmissionStatus({ submission, onChanged }: { submission: AiGenerationSubmission; onChanged(value: AiGenerationSubmission): void }) {
  const [error, setError] = useState(""); const [refreshing, setRefreshing] = useState(false);
  const resultSync = useRef(false); const resultRequest = useRef(0);
  useEffect(() => { return () => { resultRequest.current += 1; }; }, [submission.id, submission.conversationId]);
  const refresh = async () => {
    setRefreshing(true); setError("");
    try {
      const known = submission.jobs.filter(job => job.canRecoverOfficial || job.canInspectOfficial).map(job => job.id);
      if (known.length) await window.xinying.jobs.refreshReceipts(known);
      const next = await window.xinying.ai.generationSubmission(submission.conversationId); if (next) onChanged(next);
    }
    catch (cause) { setError(userFacingError(cause)); }
    finally { setRefreshing(false); }
  };
  const continueBatch = async () => {
    setRefreshing(true); setError("");
    try { onChanged(await window.xinying.ai.continueGenerationSubmission(submission.conversationId, submission.id, true)); }
    catch (cause) { setError(userFacingError(cause)); }
    finally { setRefreshing(false); }
  };
  const syncResults = async () => {
    if (refreshing || resultSync.current) return;
    resultSync.current = true; const request = ++resultRequest.current;
    setRefreshing(true); setError("");
    try {
      const ids = submission.jobs.filter(job => job.status === "running" && job.receiptConfirmed !== false && job.platformTaskId
        && !/^(?:official-pending:|pending-chat:)/.test(job.platformTaskId)).map(job => job.id);
      if (!ids.length) return;
      let problem: unknown;
      try { await window.xinying.jobs.refreshReceipts(ids); } catch (cause) { problem = cause; }
      if (request !== resultRequest.current) return;
      const next = await window.xinying.ai.generationSubmission(submission.conversationId);
      if (request !== resultRequest.current) return;
      if (next) onChanged(next);
      if (problem) throw problem;
    } catch (cause) { if (request === resultRequest.current) setError(userFacingError(cause)); }
    finally { resultSync.current = false; if (request === resultRequest.current) setRefreshing(false); }
  };
  useEffect(() => {
    if (submission.status !== "running") return;
    let live = true;
    // Local persisted receipts only. No model call, platform polling, retry,
    // upload or paid mutation is triggered by this UI refresh.
    const timer = setInterval(() => {
      void window.xinying.ai.generationSubmission(submission.conversationId)
        .then(value => { if (live && value) onChanged(value); })
        .catch(cause => { if (live) setError(userFacingError(cause)); });
    }, 1500);
    return () => { live = false; clearInterval(timer); };
  }, [submission.id, submission.status, submission.conversationId]);
  const checkedJobs = submission.jobs.map(job => ({ ...job, receiptTarget: job.receiptTarget ?? inspectGenerationReceiptTarget(job, submission.target.platformUrl) }));
  const wrongTarget = checkedJobs.some(job => job.receiptTarget.status === "mismatched");
  const confirmed = checkedJobs.filter(job => (wrongTarget ? job.receiptTarget.status === "matched" : job.receiptTarget.status !== "mismatched") && (job.receiptConfirmed ?? (["running", "completed"].includes(job.status) && job.platformTaskId && !/^(?:official-pending:|pending-chat:)/.test(job.platformTaskId)))).length;
  const expandDetails = wrongTarget || submission.status !== "submitted";
  return <section className="ai-submission-status" aria-label="心影提交状态" data-status={submission.status}>
    <div role="status"><strong>{wrongTarget ? "回执目标不一致" : submission.status === "submitted" ? "已提交心影" : submission.status === "attention" ? submission.stage === "authorizing" ? "素材授权待核实" : "需要核对原任务" : submission.status === "failed" ? "本次执行已停止" : stages[submission.stage]}</strong><span className="ai-submission-badge">{confirmed} / {submission.count} 条{wrongTarget ? "目标一致" : "已确认"}</span></div>
    {submission.status === "running" && <SubmissionWaitTime authorizedAt={submission.authorizedAt} />}
    {wrongTarget && <p className="ai-error" role="alert">上方是批准目标，下方是平台实际回执目标，两者不一致。原任务与回执保留，本批不再继续或自动修改绑定；需要新结果可在方案下方重新生成。</p>}
    {submission.error && <p className="ai-error">{submission.error}</p>}
    <details className="ai-submission-details" open={expandDetails}>
      <summary><span>任务回执与绑定详情</span><small>{checkedJobs.length} 条记录</small></summary>
      <div className="ai-submission-details-body">
        <AiGenerationBindingIdentity target={submission.target} />
        {checkedJobs.some(job => job.receiptTarget.association === "pro-local") && <p className="ai-caption">创作对话与生成记录保存在 Pro，官方 MCP 负责生成；不要求任务出现在官网同一对话。</p>}
        {!wrongTarget && <p className="ai-caption">{submission.status === "submitted" ? "本批已确认提交，后续在结果库查看。需要更多结果时，可在方案下方点击“再生成一批”。" : submission.status === "running" ? "正在处理本次提交；这不是成片进度。" : "原任务与回执保留。可核对原任务，也可在方案下方重新生成。"}</p>}
        {checkedJobs.length > 0 && <ul>{checkedJobs.map((job, index) => <li key={job.id}><strong>第 {index + 1} 条</strong><span>{job.engine === "official-mcp" ? "官方直连" : job.engine === "web" ? "网页兼容" : "通道待确认"} · {jobStatuses[job.status] ?? job.status}</span>{job.progressLabel && <small aria-label={`第 ${index + 1} 条执行步骤`} aria-live="polite" aria-atomic="true">{job.progressLabel}</small>}<small>{job.platformTaskId || "尚无平台回执"}</small>{job.receiptTarget.actual && <dl className="ai-binding-identity" aria-label={`第 ${index + 1} 条实际回执目标`}><div><dt>实际心影项目 ID</dt><dd>{job.receiptTarget.actual.projectId}</dd></div><div><dt>{job.receiptTarget.association === "pro-local" ? "官方执行上下文（非官网对话归属）" : "实际心影会话"}</dt><dd>{job.receiptTarget.actual.sessionId}</dd></div></dl>}{job.routeReason && <small>{job.routeReason}</small>}{job.error && <small>{job.error}</small>}
          {job.canQueryOfficial && submission.status !== "running" && <AiGenerationReceiptRecovery key={`${submission.id}:${job.id}`} submission={submission} jobId={job.id} onChanged={onChanged} />}
        </li>)}</ul>}
      </div>
    </details>
    {submission.status !== "submitted" && <button type="button" disabled={refreshing} onClick={() => void refresh()}>{refreshing ? "正在核对…" : "核对本地回执（不重提）"}</button>}
    {submission.status !== "running" && submission.jobs.some(job => job.status === "running" && job.platformTaskId && job.receiptConfirmed !== false) && <button type="button" disabled={refreshing} onClick={() => void syncResults()}>{refreshing ? "正在核对…" : "同步本批结果（只读）"}</button>}
    {!wrongTarget && submission.status === "attention" && Boolean(submission.continuationCount) && <div className="ai-submission-continuation"><p className="ai-caption">已发送的条目均已确认，剩余 {submission.continuationCount} 条从未发送。可以确认后继续原批次，不重跑已提交条目。</p><button type="button" disabled={refreshing} onClick={() => void continueBatch()}>继续剩余 {submission.continuationCount} 条（可能扣费）</button></div>}
    {error && <p className="ai-error" role="alert">{error}</p>}
  </section>;
}
