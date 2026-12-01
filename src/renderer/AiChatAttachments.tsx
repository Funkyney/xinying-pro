import { useEffect, useRef, useState, type ReactNode } from "react";
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, horizontalListSortingStrategy, sortableKeyboardCoordinates, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ArrowLeft, ArrowRight, Download, FileText, FolderOpen, GripVertical, Image, Music, Video, X } from "lucide-react";
import type { AiAttachment, AiDirectoryPage, AiFileText, AiImagePreview, AiMediaInfo } from "../shared/ai-contracts";
import { userFacingError } from "./interaction";

const icons = { text: FileText, document: FileText, directory: FolderOpen, image: Image, video: Video, audio: Music };
interface AttachmentProps { attachments: AiAttachment[]; onPreview(item: AiAttachment): void; onRemove?(id: string): void; disabled?: boolean; onReorder?(expectedIds: string[], attachmentIds: string[]): Promise<boolean> }
function AttachmentContents({ item, onPreview, onRemove, disabled, actions }: Omit<AttachmentProps, "attachments" | "onReorder"> & { item: AiAttachment; actions?: ReactNode }) {
  const Icon = icons[item.kind];
  return <><button type="button" className="ai-attachment-open" title={`${item.path}${item.archive ? "\n已保存本机归档原件" : ""}`} aria-label={`预览附件 ${item.name}`} onClick={() => onPreview(item)}><Icon size={16} /><span>{item.name}</span><small>{item.archive ? "已归档 · " : ""}{item.kind === "directory" ? "目录引用" : item.size >= 1024 * 1024 ? `${(item.size / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(item.size / 1024)} KB`}</small></button>{actions}{onRemove && <button type="button" className="ai-attachment-remove" disabled={disabled} aria-label={`移除附件 ${item.name}`} title="仅移除引用，不删除原文件" onClick={() => onRemove(item.id)}><X size={13} /></button>}</>;
}
function SortableAttachment({ item, index, total, move, ...props }: Omit<AttachmentProps, "attachments" | "onReorder"> & { item: AiAttachment; index: number; total: number; move(offset: number): void }) {
  const sortable = useSortable({ id: item.id, disabled: props.disabled });
  return <div ref={sortable.setNodeRef} className={`ai-attachment-chip${sortable.isDragging ? " is-dragging" : ""}`} data-attachment-id={item.id} style={{ transform: CSS.Transform.toString(sortable.transform), transition: sortable.transition }}>
    <button ref={sortable.setActivatorNodeRef} type="button" className="ai-attachment-handle" disabled={props.disabled} {...sortable.attributes} {...sortable.listeners} aria-label={`拖动附件 ${item.name}`} title="拖动排序；也可按空格拿起、左右方向键移动、空格放下或 Escape 取消"><GripVertical size={13} /><span aria-hidden="true">{index + 1}</span></button>
    <AttachmentContents {...props} item={item} actions={<>
      <button type="button" className="ai-attachment-move" disabled={props.disabled || index === 0} aria-label={`前移附件 ${item.name}`} title="前移" onClick={() => move(-1)}><ArrowLeft size={13} /></button>
      <button type="button" className="ai-attachment-move" disabled={props.disabled || index === total - 1} aria-label={`后移附件 ${item.name}`} title="后移" onClick={() => move(1)}><ArrowRight size={13} /></button>
    </>} />
  </div>;
}
function SortableAttachments({ attachments, onReorder, ...props }: AttachmentProps & { onReorder: NonNullable<AttachmentProps["onReorder"]> }) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const keys = attachments.map(item => item.id), draggedIds = useRef<string[] | null>(null), saving = useRef(false), live = useRef(true);
  const [note, setNote] = useState("");
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const save = async (expectedIds: string[], attachmentIds: string[]) => {
    if (props.disabled || saving.current || JSON.stringify(expectedIds) === JSON.stringify(attachmentIds)) return;
    saving.current = true; setNote("正在保存附件顺序…");
    try { const changed = await onReorder(expectedIds, attachmentIds); if (live.current) setNote(changed ? "附件顺序已保存。" : "附件顺序未保存，请查看错误提示。"); }
    catch { if (live.current) setNote("附件顺序未保存，请重试。"); }
    finally { saving.current = false; }
  };
  const drop = ({ active, over }: DragEndEvent) => {
    const before = draggedIds.current; draggedIds.current = null;
    if (!before || !over || active.id === over.id) return;
    const from = before.indexOf(String(active.id)), to = before.indexOf(String(over.id));
    if (from >= 0 && to >= 0) void save(before, arrayMove(before, from, to));
  };
  return <><DndContext sensors={sensors} collisionDetection={closestCenter} onDragStart={() => { draggedIds.current = [...keys]; }} onDragEnd={drop} onDragCancel={() => { draggedIds.current = null; }} accessibility={{ screenReaderInstructions: { draggable: "按空格拿起附件，使用左右方向键移动，空格放下，Escape取消。" } }}>
    <SortableContext items={keys} strategy={horizontalListSortingStrategy}><div className="ai-chat-attachments" aria-label="待发送附件" aria-busy={props.disabled}>{attachments.map((item, index) => <SortableAttachment key={item.id} {...props} item={item} index={index} total={attachments.length} move={offset => void save(keys, arrayMove(keys, index, index + offset))} />)}</div></SortableContext>
  </DndContext><p className="ai-caption ai-attachment-sort-note">拖动或用左右箭头排序；仅调整本条消息的分析顺序。</p><span className="sr-only" role="status">{note}</span></>;
}
export function AiChatAttachments(props: AttachmentProps) {
  if (props.onReorder && props.attachments.length > 1) return <SortableAttachments {...props} onReorder={props.onReorder} />;
  return <div className="ai-chat-attachments" aria-label={props.onRemove ? "待发送附件" : "消息附件"}>{props.attachments.map(item => <div className="ai-attachment-chip" key={item.id} data-attachment-id={item.id}><AttachmentContents {...props} item={item} /></div>)}</div>;
}

export function AiChatAttachmentPreview({ conversationId, attachment, onClose, canExport = false }: { conversationId: string; attachment: AiAttachment; onClose(): void; canExport?: boolean }) {
  const [content, setContent] = useState<{ image?: AiImagePreview; file?: AiFileText; media?: AiMediaInfo; directory?: AiDirectoryPage } | null>(null);
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  const [exportNote, setExportNote] = useState("");
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    const previousFocus = document.activeElement;
    panel.current?.focus();
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { event.preventDefault(); onClose(); } };
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("keydown", escape); if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus(); };
  }, [onClose]);
  useEffect(() => {
    let live = true; setContent(null); setError(""); setExportNote("");
    const load = async () => {
      const api = window.xinying.ai;
      if (attachment.archive) {
        const value = await api.previewAttachmentArchive(conversationId, attachment.archive.messageId, attachment.id);
        if (live) setContent(value);
        return;
      }
      const check = async () => { const info = await api.fileInfo(conversationId, attachment.path); if (info.path !== attachment.path || info.version !== attachment.sourceVersion) throw new Error("原附件已变化，不能把新文件当作发送时的内容；请重新添加附件"); };
      await check();
      const value = attachment.kind === "image" ? { image: await api.viewImage(conversationId, attachment.path) }
        : attachment.kind === "directory" ? { directory: await api.listFiles(conversationId, attachment.path) }
        : attachment.kind === "video" || attachment.kind === "audio" ? { media: await api.inspectMedia(conversationId, attachment.path) }
        : { file: await api.readFile(conversationId, attachment.path) };
      await check();
      if (live) setContent(value);
    };
    void load().catch(cause => { if (live) setError(userFacingError(cause)); });
    return () => { live = false; };
  }, [conversationId, attachment]);
  const exportOriginal = async () => {
    if (!attachment.archive || exporting || !canExport) return;
    setExporting(true); setExportNote("");
    try {
      const result = await window.xinying.ai.exportAttachmentArchive(conversationId, attachment.archive.messageId, attachment.id);
      setExportNote(result ? "已另存归档原件；没有修改原文件。" : "已取消另存，归档保留。");
    } catch (cause) { setExportNote(userFacingError(cause)); }
    finally { setExporting(false); }
  };
  return <section ref={panel} tabIndex={-1} className="ai-attachment-preview" role="dialog" aria-label="本机附件预览">
    <header><div><strong>{attachment.name}</strong><p className="ai-caption">仅在本机预览 · 不发送给模型，不上传心影</p></div><button type="button" aria-label="关闭附件预览" onClick={onClose}><X size={18} /></button></header>
    {attachment.archive && <div className="ai-attachment-archive-bar"><p className="ai-caption">发送时的本机归档副本 · 原文件移动或删除不影响此副本</p><button type="button" disabled={exporting || !canExport || !content || Boolean(error)} title={canExport ? "通过系统保存窗口另存原件，不覆盖已有文件" : "另存需要项目读写或完全访问权限"} onClick={() => void exportOriginal()}><Download size={15} />{exporting ? "正在另存…" : "另存原件"}</button>{exportNote && <p className="ai-caption" role="status">{exportNote}</p>}</div>}
    <div className="ai-attachment-preview-content">{error ? <p className="ai-error" role="alert">{error}</p> : !content ? <p role="status">正在本机读取…</p> : <>
      {content.image && <><img src={`data:${content.image.mimeType};base64,${content.image.data}`} alt={attachment.name} /><p className="ai-caption">{content.image.originalWidth} × {content.image.originalHeight} · 分析预览，原文件不变</p></>}
      {content.file && <><pre>{content.file.text.slice(0, 40_000)}</pre>{(content.file.truncated || content.file.text.length > 40_000) && <p className="ai-caption">当前预览已截断，不是全文。</p>}{content.file.warnings?.map((warning, index) => <p className="ai-caption" key={index}>{warning}</p>)}</>}
      {content.directory && <><ul>{content.directory.entries.map(entry => <li key={entry.path}>{entry.directory ? "目录 · " : "文件 · "}{entry.name}</li>)}</ul><p className="ai-caption">只列出当前层，未读取子文件。{content.directory.nextCursor ? "列表未显示全部条目，请在文件工作区继续查看。" : ""}</p></>}
      {content.media && <><p>{content.media.kind === "video" ? "视频" : "音频"} · {content.media.format}{content.media.durationSeconds !== undefined ? ` · ${content.media.durationSeconds.toFixed(1)} 秒` : ""}{content.media.width ? ` · ${content.media.width} × ${content.media.height}` : ""}</p><p className="ai-caption">这里只读取规格，未分析全片或转写声音。需要时由 AI 使用受控抽帧工具继续分析。</p>{content.media.warnings.map((warning, index) => <p key={index} className="ai-caption">{warning}</p>)}</>}
    </>}</div>
  </section>;
}
