import { useEffect, useRef, useState } from "react";
import { ChevronDown, Send, ShieldAlert } from "lucide-react";
import type { ManualSubmissionPreview, ManualSubmissionState } from "../../shared/contracts";
import { validGenerationCount, validManualRequest } from "../../shared/manual-generation";
import { forgetManualIntent, persistManualIntent, readManualIntent, type ManualSubmissionIntent } from "../manual-submission-intent";
import { useDismissableDetails } from "../hooks/use-dismissable-details";

export function ManualGenerationSubmission({ projectId, preview, count, onCount, onClose, beforeSubmit, run, onDetails, blockingIssues = [], autoSubmit = true, onBusyChange }: {
  projectId: string; preview: ManualSubmissionPreview | null; count: number; onCount: (count: number) => void;
  onClose: () => void; beforeSubmit: () => Promise<void>; onDetails: () => void;
  run: (action: () => Promise<unknown>, success?: string) => Promise<void>;
  blockingIssues?: string[];
  /** A fresh preview comes only from the human Submit button. Mount/recovery
   * never authorizes a replay, even if a parent supplies a restored preview. */
  autoSubmit?: boolean;
  onBusyChange?: (busy: boolean) => void;
}) {
  const countDisclosure = useRef<HTMLDetailsElement>(null);
  const floating = document.documentElement.dataset.design === "floating";
  useDismissableDetails(countDisclosure, floating);
  const [initial] = useState(() => {
    try { return { intent: readManualIntent(projectId), error: "" }; }
    catch (error) { return { intent: null, error: (error as Error).message }; }
  });
  const [intent, setIntent] = useState(initial.intent);
  const intentRef = useRef(initial.intent);
  const [state, setState] = useState<ManualSubmissionState | null>(null);
  const [error, setError] = useState(initial.error);
  const gate = useRef(false);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  const consumedPreview = useRef(preview);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    if (!initial.intent) return;
    let active = true;
    const saved = initial.intent;
    // Read-only recovery. Never resubmit automatically after mount/restart.
    void window.xinying.jobs.submission(projectId, saved.count, saved.request).then(value => {
      if (active && intentRef.current?.request.requestId === saved.request.requestId) setState(value);
    }).catch(reason => { if (active) setError(reason instanceof Error ? reason.message : String(reason)); });
    return () => { active = false; };
  }, [projectId, initial]);
  const operation = async (action: () => Promise<void>, success?: string) => {
    if (gate.current) return;
    gate.current = true; setBusy(true); onBusyChange?.(true);
    try {
      await run(async () => {
        try { await action(); }
        catch (reason) { if (alive.current) setError(reason instanceof Error ? reason.message : String(reason)); throw reason; }
      }, success);
    } finally { gate.current = false; if (alive.current) { setBusy(false); onBusyChange?.(false); } }
  };
  const acknowledge = () => {
    const saved = intentRef.current;
    if (!saved) throw Error("提交恢复记录不存在，未创建新任务");
    forgetManualIntent(saved);
    intentRef.current = null;
    if (alive.current) { setIntent(null); setState(null); setError(""); onClose(); }
  };
  const submit = () => operation(async () => {
    if (!preview || initial.error) throw Error(initial.error || "请重新预览提交方案");
    if (blockingIssues.length) throw Error(blockingIssues.join("；"));
    if (!preview.ready) throw Error(preview.warnings.join("；") || "当前生成方案尚未通过校验");
    await beforeSubmit();
    let saved = readManualIntent(projectId);
    if (saved && saved.request.snapshotDigest !== preview.snapshotDigest) throw Error("当前方案与待核对批次不同，未用新方案替换原请求");
    if (intentRef.current && (!saved || JSON.stringify(saved) !== JSON.stringify(intentRef.current))) throw Error("提交恢复记录已变化，未创建新任务；请重新打开工作台核对");
    if (!saved) {
      const request = { requestId: crypto.randomUUID(), snapshotDigest: preview.snapshotDigest };
      if (!validManualRequest(request) || !validGenerationCount(count)) throw Error("方案校验或条数无效，请重新预览");
      saved = { version: 1, projectId, count, request };
      persistManualIntent(saved); // Write-ahead, before the first potentially paid IPC.
    }
    intentRef.current = saved; if (alive.current) setIntent(saved);
    await window.xinying.jobs.submit(projectId, saved.count, saved.request);
    const observed = await window.xinying.jobs.submission(projectId, saved.count, saved.request);
    if (observed.state !== "queued") throw Error("原批次回执仍需核对，未新增其他批次");
    if (alive.current) setState(observed);
    acknowledge();
  }, "任务已加入队列；同一请求重试只会复用原批次");
  const abandon = () => operation(async () => {
    const saved = intentRef.current;
    if (!saved) return;
    const observed = await window.xinying.jobs.abandonSubmission(projectId, saved.count, saved.request);
    if (alive.current) setState(observed);
    if (observed.state === "abandoned") acknowledge();
    // If the original IPC won the race, show its receipt; never cancel it or
    // clear it under the pretext of abandoning an unqueued request.
  });
  const known = state?.state === "queued" || state?.state === "abandoned";
  const changed = Boolean(intent && preview && intent.request.snapshotDigest !== preview.snapshotDigest);
  const effectiveCount = intent?.count ?? count;
  useEffect(() => {
    if (!autoSubmit) return;
    if (!preview) { consumedPreview.current = null; return; }
    if (consumedPreview.current === preview) return;
    consumedPreview.current = preview;
    void submit();
  }, [preview, autoSubmit]);
  return <>
    <details ref={countDisclosure} className="floating-generation-count-disclosure" open={!floating || undefined}><summary hidden={!floating} aria-label={`生成条数：${effectiveCount} 条`}>{effectiveCount} 条<ChevronDown size={12} aria-hidden="true" /></summary><label className="generation-count-control"><span><strong>生成条数</strong><small>按所选条数直接提交，可能计费</small></span><input aria-label="生成条数" type="number" min={1} max={20} value={effectiveCount} disabled={busy || Boolean(intent)} onChange={event => onCount(Math.min(20, Math.max(1, Number(event.target.value) || 1)))} /></label></details>
    {(intent || error) && <div className="manual-submission-recovery" role="status">
      <small>{state?.state === "queued" ? "上一批已入队，未重复提交。" : state?.state === "abandoned" ? "上次未入队请求已取消。" : "有一批提交尚待核对；预览后将复用原标识，不会另开一批。"}{error && ` ${error}`}</small>
      <button type="button" className="button ghost" onClick={onDetails}>查看任务队列</button>
      {intent && !known && <button type="button" className="button ghost" disabled={busy} onClick={() => void abandon()}>取消此次未入队请求</button>}
      {known && <button type="button" className="button ghost" disabled={busy} onClick={() => void operation(async () => acknowledge())}>确认并清除恢复提示</button>}
    </div>}
    {preview && <section className="manual-submission-status" aria-label="提交生成方案" aria-live="polite">
      <p>{busy ? "正在核对并提交…" : error || !preview.ready || blockingIssues.length ? "提交未完成，请修正下方提示后重试。" : "方案已核对，只通过官方 MCP 提交。"}</p>
      <div className="preview-list">{preview.orderedLabels.map(label => <span key={label}>{label}</span>)}{!preview.orderedLabels.length && <span>无参考素材</span>}</div>
      {preview.warnings.length > 0 && <div className="warning-box">{preview.warnings.map(warning => <span key={warning}><ShieldAlert size={14} />{warning}</span>)}</div>}
      {!!blockingIssues.length && <div role="status">{blockingIssues.map(issue => <p key={issue}>{issue}</p>)}</div>}
      {changed && <p role="alert">当前方案与待核对批次不同。请先核对或取消原未入队请求，再重新预览；不会用新方案替换旧请求。</p>}
      {error && <p role="alert">{error}</p>}
      <div className="modal-actions"><button type="button" className="button ghost" disabled={busy} onClick={onClose}>返回检查</button>
        {known ? <button type="button" className="button primary" disabled={busy} onClick={() => void operation(async () => acknowledge())}>{state?.state === "queued" ? "确认原批次已入队" : "清除已取消请求"}</button>
          : (!autoSubmit || intent) && <button type="button" className="button primary" disabled={busy || !preview.ready || changed || Boolean(initial.error) || blockingIssues.length > 0} onClick={() => void submit()}><Send size={16} />{busy ? "正在核对提交…" : intent ? "继续原批次提交" : `确认提交 ${effectiveCount > 1 ? `${effectiveCount} 条` : ""}`}</button>}
      </div>
    </section>}
  </>;
}
