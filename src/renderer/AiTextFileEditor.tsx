import { useEffect, useRef, useState } from "react";
import type { AiFileText } from "../shared/ai-contracts";
import { userFacingError } from "./interaction";
import { AI_TEXT_DRAFT_EVENT, applyTextareaEdit, clearAiTextDraft, listAiTextDrafts, readAiTextDraft, saveAiTextDraft, textareaText, type AiTextDraftScope, type AiTextEditDraft } from "./ai-text-edit-draft";

export function AiTextFileEditor({ conversationId, root, snapshot, writable, working, run, onSnapshot, onDirty }: {
  conversationId: string; root: string; snapshot: AiFileText; writable: boolean; working: boolean;
  run(operation: () => Promise<void>): Promise<void>; onSnapshot(snapshot: AiFileText): void; onDirty(dirty: boolean): void;
}) {
  const scope: AiTextDraftScope = { conversationId, root, path: snapshot.path };
  const [record, setRecord] = useState(() => readAiTextDraft(localStorage, scope));
  const [editing, setEditing] = useState(Boolean(record.draft));
  const [error, setError] = useState(""); const [notice, setNotice] = useState("");
  const [discarding, setDiscarding] = useState(false); const [saving, setSaving] = useState(false);
  const active = useRef(true); const textarea = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const draft = record.draft, text = draft?.text ?? snapshot.text;
  const dirty = Boolean(draft && text !== snapshot.text), conflict = Boolean(dirty && draft?.baseVersion !== snapshot.version);
  const tooLarge = new TextEncoder().encode(text).byteLength > 1024 * 1024;
  const editable = Boolean(snapshot.version && !snapshot.format && !snapshot.truncated);
  useEffect(() => { onDirty(dirty); return () => onDirty(false); }, [dirty, onDirty]);
  const persist = (next: AiTextEditDraft) => {
    try { const saved = saveAiTextDraft(localStorage, next, record.raw); setRecord(saved); setError(""); return true; }
    catch (cause) { setError(userFacingError(cause)); return false; }
  };
  const change = (value: string) => {
    const next = { ...(draft ?? { ...scope, version: 1 as const, baseVersion: snapshot.version!, baseText: snapshot.text }),
      text: applyTextareaEdit(text, value), token: crypto.randomUUID(), updatedAt: new Date().toISOString() };
    // A quota failure is retained by the draft store across panel navigation.
    // A concurrent-draft conflict rejects this input instead of overwriting it.
    persist(next); setNotice(""); setDiscarding(false);
  };
  const save = () => {
    if (!draft || !dirty || !writable || working || saving || conflict || tooLarge || record.error || !editable) return;
    const submitted = draft, raw = record.raw;
    void run(async () => {
      setSaving(true); setError(""); setNotice("");
      try {
        const result = await window.xinying.ai.editText(conversationId, { path: submitted.path, text: submitted.text, expectedVersion: submitted.baseVersion });
        if (result.path !== submitted.path) throw Error("保存返回了不同文件，未将其套用到当前编辑器");
        // Clear only this exact draft, even if a late reply arrives after remount.
        let cleanup = "";
        try { clearAiTextDraft(localStorage, scope, raw); } catch (cause) { cleanup = userFacingError(cause); }
        if (!active.current) return;
        onSnapshot({ path: result.path, text: submitted.text, version: result.version });
        setRecord(cleanup ? readAiTextDraft(localStorage, scope) : { draft: null, raw: null, durable: true, error: "" });
        setNotice(result.changed ? "已保存到原文件，修改前的历史副本已保留。" : "文件内容一致，无需修改。"); setError(cleanup);
      } catch (cause) {
        if (!active.current) return;
        setError(userFacingError(cause));
        // Cancellation/conflict/lost IPC reply never causes a second write.
        // Read the current file once, retaining the user's exact draft.
        try {
          const current = await window.xinying.ai.readFile(conversationId, submitted.path);
          if (active.current && current.version && !current.format && !current.truncated) {
            onSnapshot(current);
            if (current.text === submitted.text) setNotice("当前文件已与编辑内容一致，未重复保存；可清理本地草稿。");
          }
        } catch { /* The draft stays intact if permission/readback is unavailable. */ }
      } finally { if (active.current) setSaving(false); }
    });
  };
  return <section className="ai-text-editor" aria-label="本地文本编辑器" onKeyDown={event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") { event.preventDefault(); event.stopPropagation(); save(); }
  }}>
    {editing && !record.error ? <>
      <label className="ai-text-editor-label">编辑本地文本<textarea ref={textarea} aria-label="编辑本地文本" value={textareaText(text)} readOnly={!writable || working || saving} spellCheck={false} onChange={event => change(event.target.value)} /></label>
      <p className="ai-caption" role="status">{dirty ? conflict ? "原文件已更新，编辑草稿未覆盖。请对照最新内容合并。" : record.durable ? "有未保存到原文件的修改 · 草稿已保存在本机" : "草稿仅在本次运行内保留；关闭 APP 可能丢失，请重试缓存或保存原文件。" : "与当前文件内容一致"}</p>
      {conflict && <div className="ai-text-merge"><details open><summary>当前文件最新内容（只读）</summary><pre>{snapshot.text}</pre></details><button type="button" disabled={working || saving || !writable} onClick={() => { if (draft && persist({ ...draft, baseVersion: snapshot.version!, baseText: snapshot.text, token: crypto.randomUUID(), updatedAt: new Date().toISOString() })) setNotice("已采用显示的新版本作为校验基准，合并稿尚未保存。保存仍需原生确认。"); }}>已合并，采用此版本</button></div>}
      {tooLarge && <p className="ai-error" role="alert">编辑内容超过 1 MB，不能保存原文件；请缩小内容，不会自动截断。</p>}
      {!writable && <p className="ai-caption">当前为只读权限；草稿保留，恢复项目读写后可继续。</p>}
      <div className="ai-text-editor-actions"><button type="button" className="primary" disabled={!dirty || !writable || working || saving || conflict || tooLarge} onClick={save}>{saving ? "等待确认或保存…" : "保存原文件"}</button><button type="button" disabled={working || saving} onClick={() => setEditing(false)}>收起编辑</button>{draft && <button type="button" disabled={working || saving} onClick={() => setDiscarding(true)}>放弃编辑草稿</button>}</div>
      {!record.durable && draft && <button type="button" disabled={working || saving} onClick={() => persist(draft)}>重试保存本机草稿</button>}
      <p className="ai-caption">⌘ / Ctrl + S 保存 · 仅修改本地，不发送给 AI、不上传心影、不执行脚本。</p>
    </> : <><pre>{snapshot.text}</pre><div className="ai-text-editor-actions"><button type="button" disabled={!editable || working || Boolean(record.error) || (!writable && !draft)} onClick={() => { setEditing(true); setTimeout(() => textarea.current?.focus(), 0); }}>{draft ? "继续编辑草稿" : "编辑文本"}</button>{draft && <span className="ai-caption">本机有未清理的编辑草稿</span>}</div></>}
    {record.error && <><p className="ai-error" role="alert">{record.error}。未覆盖原文件或草稿。</p>{record.raw !== null && <button type="button" disabled={working} onClick={() => setDiscarding(true)}>放弃损坏草稿</button>}</>}
    {discarding && <div className="ai-text-discard" role="group" aria-label="确认放弃文本草稿"><p>只删除此文件在本对话的编辑草稿，原文件和历史副本不变。</p><button type="button" disabled={working || saving} onClick={() => {
      try { clearAiTextDraft(localStorage, scope, record.raw); setRecord({ draft: null, raw: null, durable: true, error: "" }); setEditing(false); setDiscarding(false); setError(""); setNotice("已放弃本机编辑草稿，原文件未改变。"); } catch (cause) { setError(userFacingError(cause)); }
    }}>确认放弃编辑草稿</button><button type="button" onClick={() => setDiscarding(false)}>保留草稿</button></div>}
    {notice && <p className="ai-caption" role="status">{notice}</p>}{error && <p className="ai-error" role="alert">{error}</p>}
  </section>;
}

export function AiTextDraftList({ conversationId, root, working, onOpen }: { conversationId: string; root: string; working: boolean; onOpen(path: string): void }) {
  const [drafts, setDrafts] = useState<AiTextEditDraft[]>([]);
  useEffect(() => {
    const refresh = () => { try { setDrafts(listAiTextDrafts(localStorage, { conversationId, root })); } catch { /* Current editor reports storage errors. */ } };
    refresh(); window.addEventListener(AI_TEXT_DRAFT_EVENT, refresh); window.addEventListener("storage", refresh);
    return () => { window.removeEventListener(AI_TEXT_DRAFT_EVENT, refresh); window.removeEventListener("storage", refresh); };
  }, [conversationId, root]);
  if (!drafts.length) return null;
  return <details className="ai-text-draft-list"><summary>本机文本草稿（{drafts.length}）</summary><p className="ai-caption">未自动写入原文件。点击重新读取文件并恢复编辑。</p>{drafts.map(draft => <button type="button" key={draft.path} title={draft.path} disabled={working} onClick={() => onOpen(draft.path)}>{draft.path.split(/[\\/]/).at(-1)}<small>{new Date(draft.updatedAt).toLocaleString()}</small></button>)}</details>;
}
