import { useEffect, useRef, useState } from "react";
import { AI_CREATIVE_FIELDS, AI_CREATIVE_FIELD_LIMIT, emptyAiCreativeContent, type AiCreativeContent, type AiCreativeContext, type AiCreativeContextChange } from "../shared/ai-creative-context";
import { userFacingError } from "./interaction";
import { registerQuitDraft } from "./quit-drafts";

interface Draft { baseRevision: number; content: AiCreativeContent }
const same = (a: AiCreativeContent, b: AiCreativeContent) => AI_CREATIVE_FIELDS.every(([key]) => a[key] === b[key]);

export function AiCreativeContextPanel({ conversationId, busy, onClose }: { conversationId: string; busy: boolean; onClose(): void }) {
  const [context, setContext] = useState<AiCreativeContext | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [pending, setPending] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const current = useRef<AiCreativeContext | null>(null), editing = useRef<Draft | null>(null);
  const live = useRef(false), lock = useRef(false), touched = useRef(false);
  const storageKey = `xinying:creative-context-draft:${conversationId}`;
  useEffect(() => registerQuitDraft(() => {
    if (lock.current) throw Error("创作备忘仍在保存，请稍后退出");
    if (touched.current && editing.current) localStorage.setItem(storageKey, JSON.stringify(editing.current));
  }), [storageKey]);
  const setEditor = (value: Draft, dirty: boolean) => {
    editing.current = value; touched.current = dirty; setDraft(value);
    try { if (dirty) localStorage.setItem(storageKey, JSON.stringify(value)); else localStorage.removeItem(storageKey); }
    catch { setError("本机草稿缓存不可用，请先复制备忘，关闭侧栏前保存。"); }
  };
  const adopt = (next: AiCreativeContext) => {
    if (!live.current || next.conversationId !== conversationId || (current.current && next.revision <= current.current.revision)) return;
    current.current = next; setContext(next);
    if (!touched.current) setEditor({ baseRevision: next.revision, content: next.confirmed?.content ?? emptyAiCreativeContent() }, false);
  };
  useEffect(() => {
    live.current = true;
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw && raw.length <= 100_000) {
        const saved = JSON.parse(raw) as Draft;
        if (Number.isSafeInteger(saved.baseRevision) && saved.baseRevision >= 0 && saved.content && AI_CREATIVE_FIELDS.every(([key]) => typeof saved.content[key] === "string" && saved.content[key].length <= AI_CREATIVE_FIELD_LIMIT)) {
          editing.current = saved; touched.current = true; setDraft(saved);
        }
      }
    } catch { setError("未能恢复本机备忘草稿，已保存的备忘不受影响。"); }
    const unsubscribe = window.xinying.ai.onEvent(event => { if (event.type === "creative-context") adopt(event.context); });
    void window.xinying.ai.creativeContext(conversationId).then(adopt).catch(cause => { if (live.current) setError(userFacingError(cause)); });
    return () => { live.current = false; unsubscribe(); };
  }, [conversationId]);
  const change = async (input: AiCreativeContextChange) => {
    if (lock.current || busy) return;
    lock.current = true; setPending(true); setError(""); setNotice("");
    try {
      const result = await window.xinying.ai.changeCreativeContext(conversationId, input);
      if (!live.current) return;
      // An IPC event may precede its response. Do not let an older response
      // erase a later model proposal or the user's locally edited text.
      if (!current.current || result.revision >= current.current.revision) {
        current.current = result; setContext(result);
        if (input.action === "confirm") setEditor({ baseRevision: result.revision, content: result.confirmed?.content ?? emptyAiCreativeContent() }, false);
        else if (editing.current) setEditor({ ...editing.current, baseRevision: result.revision }, touched.current);
      }
      setNotice(input.action === "confirm" ? result.enabled ? "已保存；后续对话按此备忘继续。未上传文件或提交生成。" : "已保存到本机；创作备忘仍停用，不会附加到后续对话。" : input.action === "dismiss" ? "已忽略AI建议，已确认备忘不变。" : result.enabled ? "已开启；后续对话可使用备忘。" : "已停用；不再附加或通过备忘工具读取正文。");
    } catch (cause) {
      if (!live.current) return;
      setError(userFacingError(cause));
      // Preserve the local draft while exposing the newer authoritative state.
      void window.xinying.ai.creativeContext(conversationId).then(adopt).catch(() => undefined);
    } finally { lock.current = false; if (live.current) setPending(false); }
  };
  const conflict = Boolean(context && draft && draft.baseRevision !== context.revision);
  const disabled = busy || pending;
  const dirty = Boolean(context && draft && !same(draft.content, context.confirmed?.content ?? emptyAiCreativeContent()));
  return <section className="ai-creative-panel" aria-label="创作备忘">
    <header className="ai-file-title"><h2>创作备忘</h2><button type="button" onClick={onClose}>收起</button></header>
    <p className="ai-caption">角色、镜头和素材编号独立保存在此对话中，重启或压缩历史后可重读。AI 整理的建议须由你核对。</p>
    {!context || !draft ? <p role="status">{error || "正在读取本机备忘…"}</p> : <>
      <label className="ai-creative-enabled"><input type="checkbox" checked={context.enabled} disabled={disabled || conflict} onChange={event => void change({ action: "configure", expectedRevision: context.revision, enabled: event.target.checked })} />随本对话使用</label>
      <p className="ai-caption">开启后，已确认文字随后续消息发送给已配置模型；保存本身不调用 API。停用或清空不能删除此前已发送的聊天。</p>
      <p className="ai-creative-state">版本 {context.revision} · {context.confirmed ? "有用户确认内容" : "尚无确认内容"}{context.proposal ? " · AI 建议待核对" : ""}</p>
      {context.proposal && <details className="ai-creative-proposal"><summary>查看 AI 待确认建议</summary>{AI_CREATIVE_FIELDS.map(([key, label]) => <div key={key}><strong>{label}</strong><p>{context.proposal!.content[key] || "未填写"}</p></div>)}<div className="ai-actions"><button type="button" disabled={disabled || touched.current} onClick={() => { setEditor({ baseRevision: context.revision, content: context.proposal!.content }, true); setNotice("已载入编辑区，尚未确认。核对后点击保存。"); }}>载入建议后编辑</button><button type="button" disabled={disabled || conflict} onClick={() => void change({ action: "dismiss", expectedRevision: context.revision })}>忽略建议</button></div>{touched.current && <p className="ai-caption">本机有未保存修改，先保存或载入已确认版，再使用建议。</p>}</details>}
      {conflict && <div className="ai-creative-conflict" role="status"><p>备忘已有新版本，本机修改已保留。请核对后再保存。</p><details><summary>查看最新已确认内容</summary>{AI_CREATIVE_FIELDS.map(([key, label]) => <p key={key}><strong>{label}：</strong>{context.confirmed?.content[key] || "未填写"}</p>)}</details><button type="button" disabled={disabled} onClick={() => setEditor({ ...draft, baseRevision: context.revision }, true)}>已核对，保留我的修改</button></div>}
      <div className="ai-creative-fields">{AI_CREATIVE_FIELDS.map(([key, label]) => <label key={key}>{label}<textarea aria-label={label} rows={key === "materials" ? 4 : 3} maxLength={AI_CREATIVE_FIELD_LIMIT} value={draft.content[key]} disabled={pending} onChange={event => {
        setEditor({ ...draft, content: { ...draft.content, [key]: event.target.value } }, true); setNotice("");
      }} /><span>{draft.content[key].length} / {AI_CREATIVE_FIELD_LIMIT}</span></label>)}</div>
      <div className="ai-actions"><button type="button" className="primary" disabled={disabled || conflict || (!dirty && !context.proposal && Boolean(context.confirmed))} onClick={() => void change({ action: "confirm", expectedRevision: draft.baseRevision, enabled: context.enabled, content: draft.content })}>保存为已确认备忘</button><button type="button" disabled={pending} onClick={() => { setEditor({ baseRevision: context.revision, content: context.confirmed?.content ?? emptyAiCreativeContent() }, false); setNotice("已载入已确认版，本机未保存修改已丢弃。"); }}>载入已确认版</button></div>
      <p className="ai-caption">素材编号仅作创作说明，不更改真实参考顺序。备忘不能授权文件访问、上传或付费；不要填写密钥。</p>
    </>}
    {pending && <p className="ai-notice" role="status">正在保存本机备忘…</p>}{notice && <p className="ai-notice" role="status">{notice}</p>}{error && context && <p className="ai-error" role="alert">{error}</p>}
  </section>;
}
