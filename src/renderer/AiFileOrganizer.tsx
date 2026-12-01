import { useEffect, useState } from "react";
import type { AiFileOperation, AiFileOperationInput } from "../shared/ai-contracts";

const labels: Record<AiFileOperation["status"], string> = { "awaiting-confirmation": "等待确认", running: "处理中", completed: "已完成", partial: "部分完成，需核对", cancelled: "已取消", failed: "未完成", unknown: "结果待核对" };

export function AiFileOrganizer({ conversationId, selectedPath, writable, working, run, onChanged }: {
  conversationId: string; selectedPath?: string; writable: boolean; working: boolean;
  run(operation: () => Promise<void>): Promise<void>; onChanged(result: AiFileOperation): Promise<void>;
}) {
  const [action, setAction] = useState<AiFileOperationInput["action"]>("copy");
  const [source, setSource] = useState(selectedPath ?? "");
  const [destination, setDestination] = useState("");
  const [records, setRecords] = useState<AiFileOperation[]>([]);
  const [last, setLast] = useState<AiFileOperation | null>(null);
  useEffect(() => { setSource(selectedPath ?? ""); }, [selectedPath, conversationId]);
  useEffect(() => { setRecords([]); setLast(null); }, [conversationId]);
  const refresh = async () => {
    const next = await window.xinying.ai.fileOperations(conversationId); setRecords(next);
    setLast(current => (current && next.find(record => record.requestId === current.requestId)) ?? current ?? next.find(record => ["running", "awaiting-confirmation", "unknown", "partial"].includes(record.status)) ?? null);
  };
  const submit = () => run(async () => {
    // The native dialog is the human authorization. A renderer-supplied
    // approved/confirm flag is deliberately not part of this API.
    const requestId = crypto.randomUUID();
    let input: AiFileOperationInput;
    if (action === "mkdir") input = { requestId, action, path: destination.trim() };
    else {
      const metadata = await window.xinying.ai.fileInfo(conversationId, source.trim());
      const info = metadata.directory ? await window.xinying.ai.folderInfo(conversationId, metadata.path) : metadata;
      const directory = info.directory ? { directory: true as const } : {};
      input = action === "trash" ? { requestId, action, path: info.path, expectedVersion: info.version, ...directory }
        : { requestId, action, path: info.path, destination: destination.trim(), expectedVersion: info.version, ...directory };
    }
    let result: AiFileOperation;
    try { result = await window.xinying.ai.organizeFile(conversationId, input); }
    catch (error) {
      // A lost IPC response is not evidence that the native operation did not
      // run. Reconcile the original UUID; never silently offer a new request.
      const now = new Date().toISOString();
      let recovered: AiFileOperation | undefined;
      try { recovered = (await window.xinying.ai.fileOperations(conversationId, requestId))[0]; } catch { /* Retain unknown locally. */ }
      setLast(recovered ?? { requestId, action: input.action, path: input.path, status: "unknown", message: "操作回执未确认；请核对原编号、源目标和系统回收站，不要重复操作。", createdAt: now, updatedAt: now });
      throw error;
    }
    setLast(result); await refresh();
    if (result.status === "completed" || result.status === "partial") await onChanged(result);
  });
  return <details className="ai-file-organizer" onToggle={event => { if (event.currentTarget.open) void run(refresh); }}>
    <summary>本地文件整理</summary>
    <p className="ai-caption">支持文件和整份素材子文件夹。只在本机处理，点击后需原生确认；不覆盖、不合并、不上传。含敏感文件或链接的目录会停止，不跳过。</p>
    <label>操作<select aria-label="本地文件操作" disabled={working} value={action} onChange={event => { setAction(event.target.value as typeof action); setLast(null); }}>
      <option value="copy">复制文件／文件夹</option><option value="move">移动文件／文件夹</option><option value="rename">重命名文件／文件夹</option><option value="trash">移入回收站</option><option value="mkdir">新建文件夹</option>
    </select></label>
    {action !== "mkdir" && <label>源文件或文件夹<input aria-label="整理源文件路径" disabled={working} value={source} placeholder="选择文件、进入素材子文件夹，或粘贴路径" onChange={event => { setSource(event.target.value); setLast(null); }} /></label>}
    {action !== "trash" && <label>{action === "mkdir" ? "文件夹路径" : "目标完整路径"}<input aria-label="整理目标路径" disabled={working} value={destination} placeholder="完整路径或相对工作区的路径（含文件名）" onChange={event => { setDestination(event.target.value); setLast(null); }} /></label>}
    <button type="button" disabled={working || !writable || (action !== "mkdir" && !source.trim()) || (action !== "trash" && !destination.trim()) || last?.status === "unknown" || last?.status === "partial" || last?.status === "running" || last?.status === "awaiting-confirmation"}
      onClick={() => void submit()}>检查并确认操作</button>
    {!writable && <p className="ai-caption">文件整理需要项目读写权限；不需要云端分析或心影上传许可。</p>}
    {last && <p className={last.status === "completed" || last.status === "cancelled" ? "ai-caption" : "ai-error"} role="status">{labels[last.status]}：{last.message}</p>}
    <div className="ai-file-operation-heading"><span>最近文件整理记录</span><button type="button" disabled={working} onClick={() => void run(refresh)}>刷新记录</button></div>
    {records.map(record => <div className="ai-file-operation-record" key={record.requestId}><strong>{labels[record.status]}</strong><time>{new Date(record.updatedAt).toLocaleString()}</time><small>{record.path}{record.destination ? ` → ${record.destination}` : ""}</small><p>{record.message}</p></div>)}
    {!records.length && <p className="ai-caption">暂无记录。异常或中断后先刷新核对，不要反复移动或删除。</p>}
    <p className="ai-caption">回收成功后请从系统回收站恢复；回收开始后不能中途撤回。结果待核对时不会自动重试。</p>
    <p className="ai-caption">文件夹移动／重命名为校验复制后回收原目录，需要额外空间；不保留 ACL、扩展属性和硬链接关系。上限 10000 条目／64 层／64GB；可撤销工作区授权停止尚未回收的处理，部分目标保留供核对。</p>
  </details>;
}
