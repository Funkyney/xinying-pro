import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { AiConversationSummary } from "../shared/ai-contracts";
import { userFacingError } from "./interaction";

export function AiConversationDeleteDialog({ items, onConfirm, onClose }: {
  items: AiConversationSummary[]; onConfirm(): Promise<void>; onClose(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null), cancel = useRef<HTMLButtonElement>(null);
  const pending = useRef(false), live = useRef(true);
  const [saving, setSaving] = useState(false), [error, setError] = useState("");
  useEffect(() => {
    live.current = true; const node = dialog.current!, trigger = document.activeElement;
    node.showModal(); cancel.current?.focus();
    return () => { live.current = false; node.close(); if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true }); };
  }, []);
  const confirm = async () => {
    if (pending.current) return;
    pending.current = true; setSaving(true); setError("");
    try { await onConfirm(); if (live.current) onClose(); }
    catch (cause) { if (live.current) setError(userFacingError(cause)); }
    finally { pending.current = false; if (live.current) setSaving(false); }
  };
  return createPortal(<dialog ref={dialog} className="ai-conversation-delete-dialog" aria-labelledby="ai-delete-title" aria-describedby="ai-delete-note" aria-busy={saving}
    onCancel={event => { event.preventDefault(); if (!pending.current) onClose(); }}>
    <h2 id="ai-delete-title">删除{items.length === 1 ? "这个对话" : `这 ${items.length} 个对话`}？</h2>
    <ul>{items.slice(0, 5).map(item => <li key={item.id}>{item.title}</li>)}{items.length > 5 && <li>另有 {items.length - 5} 个对话</li>}</ul>
    <p id="ai-delete-note">仅移到 Pro 本机的“最近删除”，可随时恢复。不会删除心影官网会话、项目、生成结果或电脑文件，也不会提交生成。</p>
    {error && <p className="ai-error" role="alert">{error}</p>}
    <footer><button type="button" ref={cancel} disabled={saving} onClick={onClose}>取消</button><button className="ai-destructive" type="button" disabled={saving} onClick={() => void confirm()}>{saving ? "正在删除…" : "删除对话"}</button></footer>
  </dialog>, document.body);
}
