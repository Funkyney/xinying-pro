import { useEffect, useRef, useState } from "react";
import { Download, Image as ImageIcon, Maximize2, Plus, SquarePen } from "lucide-react";
import { AI_CHAT_RESULT_MIME, type AiChatImageReference } from "../shared/ai-chat-references";
import type { AiChatGenerationDelivery, AiChatGenerationResult } from "../shared/ai-contracts";
import { userFacingError } from "./interaction";
import { ImageDetailViewer } from "./components/ImageDetailViewer";
import { AiImageQuickEdit } from "./AiImageQuickEdit";
import { ProductMediaPlayer } from "./components/ProductMediaPlayer";

export interface AiChatResultSelection { submissionId: string; resultId: string; name: string }
export function AiChatGeneratedResult({ conversationId, selection, expanded = false, onPreview, onReference, referenceDisabled = false, onReedit }: {
  conversationId: string; selection: AiChatResultSelection; expanded?: boolean; onPreview?(): void;
  onReference?(reference: AiChatImageReference): Promise<boolean>; referenceDisabled?: boolean;
  onReedit?(): void;
}) {
  const [result, setResult] = useState<AiChatGenerationResult | null>(null), [error, setError] = useState("");
  const [note, setNote] = useState(""), [downloading, setDownloading] = useState(false), [failed, setFailed] = useState(false);
  const pending = useRef<symbol | null>(null), epoch = useRef(0);
  const [referencing, setReferencing] = useState(false), adding = useRef<symbol | null>(null);
  const [enlarged, setEnlarged] = useState(false), dragged = useRef(false);
  useEffect(() => {
    let current = true; epoch.current++; pending.current = null; adding.current = null; setReferencing(false); setDownloading(false); setResult(null); setError(""); setFailed(false); setNote(""); setEnlarged(false); dragged.current = false;
    void window.xinying.ai.chatGenerationResult(conversationId, selection.submissionId, selection.resultId).then(value => {
      if (current) setResult(value);
    }).catch(cause => { if (current) setError(userFacingError(cause)); });
    return () => { current = false; epoch.current++; };
  }, [conversationId, selection.submissionId, selection.resultId]);
  const download = async () => {
    if (pending.current) return;
    const token = Symbol(), identity = epoch.current;
    pending.current = token; setDownloading(true); setError(""); setNote("");
    try {
      const value = await window.xinying.ai.downloadChatGenerationResult(conversationId, selection.submissionId, selection.resultId);
      if (epoch.current === identity && value) setNote("原件已保存");
    } catch (cause) { if (epoch.current === identity) setError(userFacingError(cause)); }
    finally { if (pending.current === token) pending.current = null; if (epoch.current === identity) setDownloading(false); }
  };
  const reference: AiChatImageReference = { conversationId, submissionId: selection.submissionId, resultId: selection.resultId };
  const canReference = result?.mediaKind === "image" && result.canDownload && !referenceDisabled;
  const addReference = async () => {
    if (!onReference || !canReference || adding.current) return;
    const identity = epoch.current, token = Symbol(); adding.current = token; setReferencing(true); setNote("");
    try { if (await onReference(reference) && identity === epoch.current) setNote("已添加为参考图，可在输入框上方调整顺序"); }
    catch (cause) { if (identity === epoch.current) setError(userFacingError(cause)); }
    finally { if (adding.current === token) adding.current = null; if (identity === epoch.current) setReferencing(false); }
  };
  const media = result?.previewUrl && !failed ? result.mediaKind === "image"
    ? <img src={result.previewUrl} alt={result.name} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} draggable={canReference && !referencing}
      title={canReference ? "拖到聊天输入框或重新编辑的参考素材区，添加原图" : undefined} onDragStart={event => {
        if (!canReference || referencing) { event.preventDefault(); return; }
        dragged.current = true;
        event.dataTransfer.clearData(); event.dataTransfer.setData(AI_CHAT_RESULT_MIME, JSON.stringify(reference)); event.dataTransfer.effectAllowed = "copy";
      }} />
    : expanded ? <ProductMediaPlayer kind="video" src={result.previewUrl} poster={result.posterUrl ?? undefined} aria-label={result.name} controls preload="metadata" playsInline onError={() => setFailed(true)} />
      : <video src={result.previewUrl} poster={result.posterUrl ?? undefined} aria-label={result.name} controls={false} preload="metadata" playsInline onError={() => setFailed(true)} />
    : <span className="ai-chat-result-placeholder"><ImageIcon size={22} />{failed ? "预览暂不可用，仍可尝试下载原件" : result ? "预览尚未就绪" : "正在读取结果…"}</span>;
  const detailSrc = result?.mediaKind === "image" ? result.originalImageUrl ?? result.previewUrl : null;
  const open = onPreview ?? (expanded && detailSrc ? () => setEnlarged(true) : undefined);
  return <section className={`ai-chat-result${expanded ? " ai-chat-result-expanded" : ""}`} aria-label={`生成结果 ${selection.name}`}>
    {open ? <button type="button" className="ai-chat-result-open" aria-label={`${onPreview ? "查看" : "放大查看"} ${selection.name}`} title={onPreview ? "在右侧查看" : "点击放大 · 滚轮缩放 · 拖动查看细节"}
      onPointerDown={() => { dragged.current = false; }} onClick={() => { if (dragged.current) { dragged.current = false; return; } open(); }}>{media}<Maximize2 size={16} className="ai-chat-result-enlarge" /></button> : <div className="ai-chat-result-media">{media}</div>}
    <footer><span title={selection.name}>{selection.name}</span><button type="button" disabled={!result?.canDownload || downloading} onClick={() => void download()}><Download size={14} />{downloading ? "下载中…" : "下载原件"}</button>
      {onReedit && result?.mediaKind === "image" && <button type="button" disabled={!result.canReedit} title={result.reeditIssue ?? "编辑原提示词、参考素材和参数；不会直接生成"} onClick={onReedit}><SquarePen size={14} />重新编辑</button>}
      {onReference && result?.mediaKind === "image" && <button type="button" disabled={!canReference || referencing} onClick={() => void addReference()}><Plus size={14} />{referencing ? "添加中…" : "添加为参考图"}</button>}</footer>
    {note && <small role="status">{note}</small>}{error && <p className="ai-error" role="alert">{error}</p>}
    {expanded && result?.mediaKind === "image" && result.canReedit && <AiImageQuickEdit key={`${conversationId}:${selection.submissionId}:${selection.resultId}`} conversationId={conversationId} submissionId={selection.submissionId} resultId={selection.resultId} />}
    {enlarged && detailSrc && <ImageDetailViewer key={`${conversationId}:${selection.submissionId}:${selection.resultId}:${detailSrc}`} src={detailSrc} name={result?.name ?? selection.name}
      caption={result?.originalImageUrl ? "原图" : "结果预览 · 原图地址尚未就绪"} onClose={() => setEnlarged(false)}
      feedback={<>{note && <span role="status">{note}</span>}{error && <span role="alert">{error}</span>}</>}
      actions={<><button type="button" disabled={!result?.canDownload || downloading} aria-label="下载此图片原件" onClick={() => void download()}><Download size={16} /></button>
        {onReedit && <button type="button" disabled={!result?.canReedit} title={result?.reeditIssue ?? "重新编辑提示词、素材和参数"} aria-label="重新编辑此图片任务" onClick={() => { setEnlarged(false); onReedit(); }}><SquarePen size={16} /></button>}</>} />}
  </section>;
}
export function AiChatGeneration({ conversationId, delivery, onPreview, onReference, referenceDisabled, onReedit, imageEdit }: {
  conversationId: string; delivery: AiChatGenerationDelivery; onPreview(selection: AiChatResultSelection): void;
  onReference?(reference: AiChatImageReference): Promise<boolean>; referenceDisabled?: boolean;
  onReedit?(selection: AiChatResultSelection): void;
  imageEdit?: { modelName: string; prompt: string };
}) {
  const [checking, setChecking] = useState(false), [error, setError] = useState(""), [note, setNote] = useState("");
  const checkingRequest = useRef<symbol | null>(null), epoch = useRef(0);
  useEffect(() => {
    epoch.current++; checkingRequest.current = null; setChecking(false); setError(""); setNote("");
    return () => { epoch.current++; };
  }, [conversationId, delivery.submissionId]);
  const refreshable = delivery.jobs.filter(job => job.canRefresh).map(job => job.id);
  const refresh = async () => {
    if (checkingRequest.current || !refreshable.length) return;
    const token = Symbol(), identity = epoch.current;
    checkingRequest.current = token; setChecking(true); setError(""); setNote("");
    try {
      // Exact original jobs only. Main owns read-only recovery/inspection;
      // this action cannot upload, requeue, generate, or switch the binding.
      await window.xinying.jobs.refreshReceipts(refreshable.slice(0, 20));
      if (identity === epoch.current) setNote("已查询原任务，未重新提交。");
    } catch (cause) { if (identity === epoch.current) setError(userFacingError(cause)); }
    finally { if (checkingRequest.current === token) checkingRequest.current = null; if (identity === epoch.current) setChecking(false); }
  };
  const label = { submitting: "正在提交", generating: "正在生成", completed: "生成完成", attention: "需要核对原任务" }[delivery.status];
  return <div className="ai-chat-generation" aria-label="聊天生成任务">
    {imageEdit && <details className="ai-chat-edit-description"><summary>改图 · {imageEdit.modelName}</summary><p>{imageEdit.prompt}</p></details>}
    <p className="ai-caption" role="status">{delivery.mediaKind === "image" ? "图片" : "视频"} · {label}{delivery.results.length ? ` · ${delivery.results.length} 个结果已进入结果库` : ""}</p>
    {!delivery.results.length && <p className="ai-caption">{delivery.status === "attention" ? "本次流程已停止，请查看下方原因。原任务和回执保留，未自动重新提交。" : "后台跟踪原任务，完成后会显示在这里，可以继续聊天。"}</p>}
    {delivery.jobs.map((job, index) => <div key={job.id} className="ai-chat-generation-job" aria-label={`生成任务 ${index + 1}`}>
      {job.officialTaskId && <small>官方任务号：{job.officialTaskId}</small>}
      {job.error && <p className="ai-error" role="alert">{job.errorCode ? `${job.errorCode} · ` : ""}{job.error}</p>}
      {!job.error && job.label && !delivery.results.length && <p>{job.label}</p>}
      {job.reverification && <p role="status">已完整独立核实原任务。历史校验记录保留，未重新生成。</p>}
      {job.inspection && !job.reverification && <div role="status"><p>原任务查询状态：{job.inspection.status}。原回执校验未通过，此查询不会将它改为成功。</p>
        {job.inspection.mismatches.map(item => <p key={item.field}>{item.label}（{item.field}）：提交 {item.expected}，返回 {item.returned}</p>)}
        {job.inspection.optionMismatch && <p>高级选项回显仍不一致。</p>}{job.inspection.materialMismatch && <p>素材编号或顺序回显仍不一致。</p>}
        {!job.inspection.mismatches.length && <p>当前详情未显示同名参数差异；创建时的矛盾证据仍保留，不能据此自动认领结果。</p>}
      </div>}
    </div>)}
    {refreshable.length > 0 && <button type="button" disabled={checking} onClick={() => void refresh()}>{checking ? "查询中…" : "查询原任务（不重提）"}</button>}
    {note && <small role="status">{note}</small>}{error && <p className="ai-error" role="alert">{error}</p>}
    <div className="ai-chat-result-grid">{delivery.results.map(result => {
      const selection = { submissionId: delivery.submissionId, resultId: result.id, name: result.name };
      return <AiChatGeneratedResult key={result.id} conversationId={conversationId} selection={selection} onPreview={() => onPreview(selection)} onReference={onReference} referenceDisabled={referenceDisabled} onReedit={onReedit ? () => onReedit(selection) : undefined} />;
    })}</div>
  </div>;
}
