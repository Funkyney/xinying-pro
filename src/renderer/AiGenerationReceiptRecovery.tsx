import { useEffect, useRef, useState } from "react";
import type { AiGenerationSubmission } from "../shared/ai-contracts";
import type { OfficialSubmissionCandidatePage } from "../shared/generation-reconciliation";
import { userFacingError } from "./interaction";

/** Human-driven, bounded history lookup. Rendering/opening a plan never polls
 * the platform, and a matching candidate is never automatically claimed. */
export function AiGenerationReceiptRecovery({ submission, jobId, onChanged }: {
  submission: AiGenerationSubmission; jobId: string; onChanged(value: AiGenerationSubmission): void;
}) {
  const [page, setPage] = useState<OfficialSubmissionCandidatePage | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const query = async (cursor?: number) => {
    setBusy(true); setError("");
    try {
      const next = await window.xinying.ai.generationReceiptCandidates(submission.conversationId, submission.id, jobId, cursor);
      if (live.current) setPage(next);
    } catch (cause) { if (live.current) setError(userFacingError(cause)); }
    finally { if (live.current) setBusy(false); }
  };
  const bind = async (selectionId: string) => {
    setBusy(true); setError("");
    try {
      const next = await window.xinying.ai.reconcileGenerationReceipt(submission.conversationId, submission.id, jobId, selectionId);
      if (live.current) { setPage(null); onChanged(next); }
    } catch (cause) { if (live.current) setError(userFacingError(cause)); }
    finally { if (live.current) setBusy(false); }
  };
  return <div className="ai-receipt-recovery" aria-label="核对官方原提交">
    <button type="button" disabled={busy} onClick={() => void query()}>{busy ? "正在核对官方记录…" : "查询官网原会话（不重提）"}</button>
    {page && <>
      <p className="ai-caption">{page.message}</p>
      {!page.candidates.length && <p role="status">本页没有可确认的任务回执。仍保留未知状态，不会重新生成。</p>}
      <ol className="ai-receipt-candidates">{page.candidates.map(candidate => <li key={candidate.selectionId}>
        <strong>任务 {candidate.taskId} · 事件 {candidate.eventId}</strong>
        <span>{candidate.status}{candidate.createdAt ? ` · ${candidate.createdAt}` : ""}</span>
        <small>{candidate.modelVariant}</small>
        <p className="ai-caption">{candidate.reason}</p>
        <details><summary>查看原记录提示词</summary><pre>{candidate.prompt || "官方未提供提示词"}</pre></details>
        <button type="button" disabled={busy || !candidate.matchesIntent} onClick={() => void bind(candidate.selectionId)}>关联此回执</button>
      </li>)}</ol>
      {page.nextCursor !== null && <button type="button" disabled={busy} onClick={() => void query(page.nextCursor!)}>查看较早记录</button>}
    </>}
    {error && <p className="ai-error" role="alert">{error}</p>}
  </div>;
}
