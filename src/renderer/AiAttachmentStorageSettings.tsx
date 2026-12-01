import { useEffect, useRef, useState } from "react";
import { RefreshCw, Trash2 } from "lucide-react";
import type { AiAttachmentStorageEntry, AiAttachmentStorageInspection, AiAttachmentStoragePage } from "../shared/ai-contracts";
import { userFacingError } from "./interaction";

const size = (bytes: number) => bytes < 1024 ** 2 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 ** 2).toFixed(1)} MB`;
const states = { available: "已登记，尚未检查磁盘", recycled: "已移入系统回收站", unknown: "回收结果待核对，不会自动重试" };

export function AiAttachmentStorageSettings() {
  const [page, setPage] = useState<AiAttachmentStoragePage | null>(null);
  const [before, setBefore] = useState<number | undefined>();
  const [inspection, setInspection] = useState<AiAttachmentStorageInspection | null>(null);
  const [working, setWorking] = useState(""); const [error, setError] = useState(""); const [message, setMessage] = useState("");
  const busy = useRef(false), live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const perform = async (action: "list" | "inspect" | "recycle" | "recover", entry?: AiAttachmentStorageEntry, cursor = before) => {
    if (busy.current || action !== "list" && !entry) return;
    if (action === "recycle" && (!inspection || inspection.messageId !== entry!.messageId || inspection.state !== "available")) return;
    busy.current = true; setWorking(action); setError(""); setMessage("");
    const selected = inspection; setInspection(null);
    try {
      if (action === "list") {
        const next = await window.xinying.ai.attachmentStorage(cursor);
        if (live.current) { setPage(next); setBefore(cursor === Number.MAX_SAFE_INTEGER ? undefined : cursor); }
      } else if (action === "inspect" || action === "recover") {
        const next = action === "inspect" ? await window.xinying.ai.inspectAttachmentStorage(entry!.conversationId, entry!.messageId)
          : await window.xinying.ai.recoverAttachmentStorage(entry!.conversationId, entry!.messageId);
        if (live.current) { setInspection(next); if (action === "recover") setMessage("本地副本全部校验通过，已恢复附件读取；没有重新上传或提交任务。"); }
        if (action === "recover") { const nextPage = await window.xinying.ai.attachmentStorage(before); if (live.current) setPage(nextPage); }
      } else {
        await window.xinying.ai.recycleAttachmentStorage(entry!.conversationId, entry!.messageId, selected!.token, true);
        if (live.current) setMessage("此消息的附件副本已移入系统回收站。原素材、聊天文字和生成结果未删除；空间需由系统实际释放。");
        const nextPage = await window.xinying.ai.attachmentStorage(before); if (live.current) setPage(nextPage);
      }
    } catch (cause) {
      if (live.current) { setError(userFacingError(cause)); setInspection(null); }
      if (action === "recycle") {
        try { const next = await window.xinying.ai.attachmentStorage(before); if (live.current) setPage(next); } catch { /* Preserve the original error; explicit refresh remains available. */ }
      }
    } finally { busy.current = false; if (live.current) setWorking(""); }
  };
  return <details className="ai-python-cache-settings ai-skills-section ai-attachment-storage" onToggle={event => { if (event.currentTarget.open && !page) void perform("list"); }}>
    <summary>对话附件副本与占用</summary>
    <div className="ai-python-cache-content" aria-label="对话附件存储管理" aria-busy={Boolean(working)}>
      <p className="ai-caption">发送消息时保留的本地副本，不是可自动重建的缓存。可能是原素材删除后仅存的一份；回收前请先在消息中另存需要的附件。</p>
      <p className="ai-caption">列表显示登记大小，不是实时磁盘占用。只在点击检查时校验这一条消息；不扫描原素材、不上传、不调用模型。</p>
      <div className="ai-actions"><button type="button" disabled={Boolean(working)} onClick={() => void perform("list")}><RefreshCw size={14} />{working === "list" ? "正在读取登记…" : "刷新列表"}</button>{before !== undefined && <button type="button" disabled={Boolean(working)} onClick={() => void perform("list", undefined, Number.MAX_SAFE_INTEGER)}>回到最新</button>}</div>
      {page?.entries.length === 0 && <p className="ai-caption">本页没有已登记的附件副本。目录附件只保留引用，不复制整个文件夹。</p>}
      <div className="ai-attachment-storage-list">{page?.entries.map(entry => <article key={entry.messageId} data-message-id={entry.messageId}>
        <div><strong>{entry.title}</strong><span className="ai-caption">{new Date(entry.createdAt).toLocaleString()} · {entry.files} 个文件 · 登记 {size(entry.bytes)}</span><span className="ai-caption">{entry.names.slice(0, 3).join("、")}{entry.names.length > 3 ? ` 等 ${entry.names.length} 项` : ""} · 消息 {entry.messageId}</span><span className="ai-caption">{entry.state === "available" && inspection?.messageId === entry.messageId ? "本次本地内容校验通过" : states[entry.state]}</span></div>
        <div className="ai-actions">{entry.state === "available" ? <button type="button" disabled={Boolean(working)} onClick={() => void perform("inspect", entry)}>检查本地副本</button> : <button type="button" disabled={Boolean(working)} onClick={() => void perform("recover", entry)}>核对恢复</button>}</div>
        {inspection?.messageId === entry.messageId && <div className="ai-attachment-storage-inspection">
          <p className="ai-caption">已校验 {inspection.files} 个文件，实际文件大小 {size(inspection.bytes)}。不是可自动重建的缓存。</p><p className="ai-skill-path">{inspection.path}</p>
          {inspection.state === "available" && <div className="ai-actions"><button type="button" disabled={Boolean(working)} onClick={() => void perform("recycle", entry)}><Trash2 size={14} />回收此消息的附件副本…</button></div>}
        </div>}
        {entry.state !== "available" && <p className="ai-caption">如需恢复，请先在系统回收站恢复原消息的完整目录，再点击核对恢复；不会查找或替换成原位置的同名素材。</p>}
      </article>)}</div>
      {Boolean(page?.unavailable) && <p className="ai-caption">本页另有 {page!.unavailable} 条登记不一致，未读取或清理，请保留现场排查。</p>}
      {page?.nextBefore && <div className="ai-actions"><button type="button" disabled={Boolean(working)} onClick={() => void perform("list", undefined, page.nextBefore!)}>下一页（较早消息）</button></div>}
      {working && working !== "list" && <p role="status" className="ai-caption">{working === "recycle" ? "正在确认并回收这一条消息的副本…" : "正在校验本地副本，大附件可能需要一些时间…"}</p>}
      {message && <p role="status" className="ai-notice">{message}</p>}{error && <p role="alert" className="ai-error">{error}</p>}
    </div>
  </details>;
}
