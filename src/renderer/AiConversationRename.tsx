import { useEffect, useRef, useState } from "react";
import { userFacingError } from "./interaction";

/** A local title edit, not a browser prompt or a new model turn. */
export function AiConversationRename({ title, onSave, onClose, idPrefix = "ai-conversation", label = "重命名导演对话" }: { title: string; onSave(title: string): Promise<void>; onClose(): void; idPrefix?: string; label?: string }) {
  const [value, setValue] = useState(title);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const live = useRef(true);
  const pending = useRef(false);
  useEffect(() => {
    live.current = true; input.current?.focus(); input.current?.select();
    return () => { live.current = false; };
  }, []);
  useEffect(() => { if (error && !saving) input.current?.focus(); }, [error, saving]);
  const save = async () => {
    if (pending.current) return;
    const next = value.trim();
    if (!next || next.length > 120) { setError("请输入1至120个字符的对话名称。"); input.current?.focus(); return; }
    if (next === title) { onClose(); return; }
    pending.current = true; setSaving(true); setError("");
    try {
      await onSave(next);
      if (live.current) onClose();
    } catch (cause) {
      if (live.current) setError(userFacingError(cause));
    } finally {
      pending.current = false;
      if (live.current) setSaving(false);
    }
  };
  return <form id={`${idPrefix}-rename`} className="ai-conversation-rename" aria-label={label} aria-busy={saving} onSubmit={event => { event.preventDefault(); void save(); }} onKeyDown={event => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); if (!pending.current) onClose(); }
  }}>
    <label htmlFor={`${idPrefix}-name`}>对话名称</label>
    <div><input id={`${idPrefix}-name`} ref={input} value={value} maxLength={120} disabled={saving} aria-invalid={Boolean(error)} aria-describedby={error ? `${idPrefix}-name-error` : `${idPrefix}-name-note`} onChange={event => { setValue(event.target.value); setError(""); }} />
      <button type="submit" disabled={saving || !value.trim()}>{saving ? "正在保存…" : "保存名称"}</button><button type="button" disabled={saving} onClick={onClose}>取消</button></div>
    {error ? <p id={`${idPrefix}-name-error`} className="ai-error" role="alert">{error}</p> : <p id={`${idPrefix}-name-note`} className="ai-caption" role={saving ? "status" : undefined}>{saving ? "正在保存本机名称…" : "仅修改本机 AI 对话名称，不更改心影会话或发送消息。"}</p>}
  </form>;
}
