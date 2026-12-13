import { useEffect, useRef, useState } from "react";
import { ChevronDown, History, RotateCcw } from "lucide-react";
import type { AiWorkbenchBackupPage, AiWorkbenchBackupPreview, AiWorkbenchRestoration } from "../shared/ai-contracts";
import { parseMaterialKey } from "../shared/material-order";
import { historyMaterialOrder } from "../shared/history-material-order";
import { userFacingError } from "./interaction";

const reasonLabels = { "before-plan": "填入方案前", "before-submission": "确认生成前", "before-restore": "恢复操作前" };

/** Quiet, on-demand local history. Opening this never visits the platform. */
export function AiWorkbenchHistory({ conversationId, revision, disabled, onWorking, onRestored }: {
  conversationId: string; revision: number; disabled: boolean;
  onWorking(value: boolean): void;
  onRestored?(result: AiWorkbenchRestoration): void | Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState<AiWorkbenchBackupPage | null>(null);
  const [preview, setPreview] = useState<AiWorkbenchBackupPreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [error, setError] = useState("");
  const sequence = useRef(0);
  useEffect(() => () => { sequence.current++; }, []);
  const load = async (cursor?: string) => {
    const request = ++sequence.current; setLoading(true); setError("");
    try {
      const next = await window.xinying.ai.workbenchBackups(conversationId, cursor);
      if (sequence.current === request) setPage(current => ({ ...next, items: cursor ? [...(current?.items ?? []), ...next.items] : next.items }));
    } catch (cause) { if (sequence.current === request) setError(userFacingError(cause)); }
    finally { if (sequence.current === request) setLoading(false); }
  };
  useEffect(() => {
    setPreview(null); setPage(null); setError("");
    if (open) void load();
    else { sequence.current++; setLoading(false); }
  }, [conversationId, revision, open]);
  const inspect = async (backupId: string) => {
    const request = ++sequence.current; setLoading(true); setError(""); setPreview(null);
    try {
      const next = await window.xinying.ai.previewWorkbenchBackup(conversationId, backupId);
      if (sequence.current === request) setPreview(next);
    } catch (cause) { if (sequence.current === request) setError(userFacingError(cause)); }
    finally { if (sequence.current === request) setLoading(false); }
  };
  const restore = async () => {
    if (!preview || disabled || restoring || loading || !onRestored || preview.issues.length) return;
    setRestoring(true); onWorking(true); setError("");
    try {
      const result = await window.xinying.ai.restoreWorkbenchBackup(conversationId, preview.backup.id, preview.token, true);
      try { await onRestored(result); }
      catch (cause) { throw new Error(`工作台已恢复，但页面缓存同步未完成：${userFacingError(cause)}。原方案和恢复前备份均已保留，请勿重复生成。`); }
    } catch (cause) { setError(userFacingError(cause)); }
    finally { setRestoring(false); onWorking(false); }
  };
  return <details className="ai-workbench-history" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary><History size={15} />工作台备份与恢复<span>仅本机</span><ChevronDown size={14} /></summary>
    {open && <div className="ai-workbench-history-content">
      <p className="ai-caption">恢复提示词、参数和素材顺序；先备份当前草稿。不改会话、不取消或重提任务、不收费。生成数量及未保存输入从此浏览器的对应归档恢复；旧版或其他设备可能没有该归档。</p>
      <div className="ai-workbench-history-toolbar"><button type="button" disabled={loading || restoring} onClick={() => void load()}>刷新备份</button>{page?.nextCursor && <button type="button" disabled={loading || restoring} onClick={() => void load(page.nextCursor!)}>更早的备份</button>}</div>
      {page && !page.items.length && <p className="ai-caption">暂无备份，填入方案或确认生成时会自动保留。</p>}
      {Boolean(page?.items.length) && <ul className="ai-workbench-backups">{page!.items.map(item => <li key={item.id}><button type="button" aria-pressed={preview?.backup.id === item.id} disabled={loading || restoring} onClick={() => void inspect(item.id)}><span><strong>{reasonLabels[item.reason]}</strong><time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString()}</time></span><span>{item.projectName} · {item.referenceCount} 项素材 · {item.portraitCount} 个人像</span><small>{item.promptPreview || "空提示词"}</small></button></li>)}</ul>}
      {loading && <p className="ai-caption" role="status">正在读取本地备份…</p>}
      {preview && <section className="ai-workbench-preview" aria-label="工作台备份预览">
        <h3>恢复内容预览</h3><p className="ai-caption">{preview.project.modelName} · {preview.project.aspectRatio} · {preview.project.resolution}{preview.project.mode === "image-generation" ? " · 图片" : ` · ${preview.project.duration === 0 ? "自适应时长" : `${preview.project.duration} 秒`} · ${preview.project.videoFormat.toUpperCase()}`}</p>
        <p className="ai-caption">{preview.project.mode === "image-generation" ? "图片模型参考图 · 官方内容审核" : `自动图片人像审核：${preview.project.autoPortraitAudit === false ? "关闭" : "开启"}`} · 联网：{preview.project.networkEnabled ? "开启" : "关闭"}</p>
        <pre aria-label="备份提示词">{preview.project.prompt || "（空提示词）"}</pre>
        <ol aria-label="备份素材顺序">{(preview.project.historySource ? historyMaterialOrder(preview.project.historySource) : preview.project.materialOrder).map(key => { const material = parseMaterialKey(key); const reference = preview.references.find(item => item.id === material?.id); const cloud = preview.project.historySource?.materials.find(item => key === `history:${item.key}`); return <li key={key}>{cloud ? `${cloud.name}（原会话素材）` : reference ? reference.name : `人像引用 · ${material?.id ?? key}`}</li>; })}</ol>
        {Boolean(preview.issues.length) && <p className="ai-error" role="status">暂不能恢复：{preview.issues.join("；")}</p>}
        {Boolean(preview.warnings?.length) && <p className="ai-caption" role="status">{preview.warnings!.join("；")}</p>}
        {disabled && <p className="ai-caption">请先保存方案中的修改，并等待当前操作结束后再恢复。</p>}
        <button type="button" disabled={disabled || loading || restoring || Boolean(preview.issues.length) || !onRestored} onClick={() => void restore()}><RotateCcw size={15} />{restoring ? "正在恢复…" : "恢复这份工作台"}</button>
      </section>}
      {error && <p className="ai-error" role="alert">{error}</p>}
    </div>}
  </details>;
}
