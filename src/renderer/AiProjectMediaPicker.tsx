import { useEffect, useRef, useState } from "react";
import { Film, Image, Music2 } from "lucide-react";
import type { AiConversation, AiProjectMediaEntry, AiProjectMediaKind, AiProjectMediaPage, AiProjectMediaSelection, AiProjectResultDownload } from "../shared/ai-contracts";
import { userFacingError } from "./interaction";

const key = (item: { kind: AiProjectMediaKind; id: string }) => `${item.kind}:${item.id}`;

/** A local catalog, not a platform sync or automatic remote-media loader. */
export function AiProjectMediaPicker({ conversation, busy, onReference, onDownload, onClose }: {
  conversation: AiConversation; busy: boolean; onReference(selection: AiProjectMediaSelection[]): Promise<boolean>;
  onDownload?(selection: AiProjectResultDownload): Promise<boolean>; onClose(): void;
}) {
  const [kind, setKind] = useState<AiProjectMediaKind>("workbench");
  const [query, setQuery] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [pageNumber, setPageNumber] = useState(1);
  const [page, setPage] = useState<AiProjectMediaPage | null>(null);
  const [selected, setSelected] = useState(new Map<string, AiProjectMediaEntry>());
  const [loading, setLoading] = useState(false);
  const [working, setWorking] = useState(false);
  const [downloading, setDownloading] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const request = useRef(0), live = useRef(true), copying = useRef(false);
  const search = useRef<HTMLInputElement>(null);
  const allowed = Boolean(conversation.workspace && conversation.workspace.mode !== "read-only");
  useEffect(() => { live.current = true; search.current?.focus(); return () => { live.current = false; request.current++; }; }, []);
  useEffect(() => {
    const current = ++request.current; setLoading(true); setPage(null); setError("");
    void window.xinying.ai.projectMedia(conversation.id, kind, appliedQuery, pageNumber).then(value => {
      if (live.current && current === request.current) setPage(value);
    }).catch(cause => { if (live.current && current === request.current) setError(userFacingError(cause)); })
      .finally(() => { if (live.current && current === request.current) setLoading(false); });
  }, [conversation.id, conversation.projectId, conversation.workspace, kind, appliedQuery, pageNumber, revision]);
  const choose = (item: AiProjectMediaEntry, checked: boolean) => {
    setMessage(""); setSelected(current => { const next = new Map(current); if (checked) next.set(key(item), item); else next.delete(key(item)); return next; });
  };
  const copy = async () => {
    if (copying.current || busy || !allowed || !selected.size) return;
    copying.current = true; setWorking(true); setMessage(""); setError("");
    try {
      const changed = await onReference([...selected.values()].map(item => ({ kind: item.kind, id: item.id, token: item.token! })));
      if (live.current && changed) { setSelected(new Map()); setMessage("已复制原件并加入对话附件；尚未发送给模型，未上传心影或生成。"); }
    } catch (cause) { if (live.current) setError(userFacingError(cause)); }
    finally { copying.current = false; if (live.current) setWorking(false); }
  };
  const download = async (item: AiProjectMediaEntry) => {
    if (copying.current || busy || !allowed || !onDownload || !item.downloadToken) return;
    copying.current = true; setWorking(true); setDownloading(item.name); setStopping(false); setMessage(""); setError("");
    try {
      const changed = await onDownload({ id: item.id, token: item.downloadToken });
      if (live.current && changed) setMessage("已下载原件并加入对话附件；结果库原记录未修改，尚未发送给模型，未上传心影或生成。");
    } catch (cause) { if (live.current) setError(userFacingError(cause)); }
    finally { copying.current = false; if (live.current) { setWorking(false); setDownloading(null); setStopping(false); } }
  };
  const stop = async () => {
    if (stopping) return; setStopping(true);
    try { await window.xinying.ai.cancelProjectMedia(conversation.id); }
    catch (cause) { if (live.current) { setStopping(false); setError(userFacingError(cause)); } }
  };
  return <section className="ai-project-media" aria-label="引用项目素材" onKeyDown={event => { if (event.key === "Escape" && !working) { event.preventDefault(); onClose(); } }}>
    <header><div><h2>引用项目素材</h2><p className="ai-caption">{page?.projectName ?? "此对话关联的项目"} · 仅本机列表</p></div><button type="button" disabled={working} onClick={onClose}>收起</button></header>
    <p className="ai-caption">将原件复制到已授权工作区再加入对话。不切换项目，不修改原件，不自动下载；未下载的结果可单独点击“下载并引用”。不发送给模型，不上传心影或生成。</p>
    <div className="ai-actions" aria-label="素材来源">{([ ["workbench", "工作台素材"], ["result", "已有结果"] ] as const).map(([value, label]) => <button type="button" key={value} aria-pressed={kind === value} disabled={working} onClick={() => { setKind(value); setPageNumber(1); }}>{label}</button>)}</div>
    <form className="ai-project-media-search" onSubmit={event => { event.preventDefault(); setAppliedQuery(query.trim()); setPageNumber(1); setRevision(value => value + 1); }}>
      <label className="sr-only" htmlFor="ai-project-media-search">搜索本机项目素材</label><input ref={search} id="ai-project-media-search" value={query} maxLength={120} placeholder="搜索素材名称" disabled={working} onChange={event => setQuery(event.target.value)} /><button type="submit" disabled={working}>查找</button>
    </form>
    <div className="ai-project-media-list" aria-busy={loading}>
      {loading && <p role="status">正在读取本机列表…</p>}
      {page && !page.items.length && <p className="ai-caption">{appliedQuery ? "没有匹配的本机素材。" : kind === "result" ? "本机尚无此项目的结果记录。可先在结果库同步并下载所需原件。" : "工作台暂未添加本地参考素材。"}</p>}
      {page?.items.map(item => { const Icon = item.mediaKind === "video" ? Film : item.mediaKind === "audio" ? Music2 : Image; const chosen = selected.has(key(item)); return <div key={item.id} className="ai-project-media-row"><label className="ai-project-media-item">
        <input type="checkbox" aria-label={`选择${item.name}`} checked={chosen} disabled={working || busy || !item.token || !chosen && selected.size >= 50} onChange={event => choose(item, event.target.checked)} />
        <Icon size={22} aria-hidden="true" /><span><strong>{item.name}</strong><small>{item.issue ?? `${item.mediaKind === "image" ? "图片" : item.mediaKind === "video" ? "视频" : "音频"} · ${((item.size ?? 0) / 1024 / 1024).toFixed(1)} MB 本机原件`}</small></span>
      </label>{item.downloadToken && onDownload && <button type="button" disabled={working || busy || !allowed} aria-label={`下载并引用${item.name}`} onClick={() => void download(item)}>下载并引用</button>}</div>; })}
    </div>
    {page && <div className="ai-project-media-pagination"><span className="ai-caption">共 {page.total} 项 · 第 {pageNumber} 页</span><button type="button" disabled={loading || working || pageNumber === 1} onClick={() => setPageNumber(value => value - 1)}>上一页</button><button type="button" disabled={loading || working || !page.nextPage} onClick={() => setPageNumber(page.nextPage!)}>下一页</button></div>}
    {selected.size > 0 && <div className="ai-project-media-selection"><p className="ai-caption">按选择顺序加入对话；最终生成顺序仍以生成方案为准。</p><ol>{[...selected.values()].map(item => <li key={key(item)}><span>{item.name}</span><button type="button" aria-label={`取消选择${item.name}`} disabled={working} onClick={() => choose(item, false)}>移除</button></li>)}</ol></div>}
    {!allowed && <p className="ai-caption">复制需要在“文件”中开启项目读写权限。云端分析和心影上传仍需分别允许。</p>}
    {downloading && <div className="ai-project-media-download" role="status"><span>{stopping ? "正在停止下载…" : `正在选择位置或下载原件：${downloading}`}</span><button type="button" disabled={stopping} onClick={() => void stop()}>停止下载</button><small>仅下载原件，不生成。图片最多32MB，音视频最多512MB；最多等待2分钟。取消系统目录选择也可结束操作。</small></div>}
    <div className="ai-actions"><button type="button" className="primary" disabled={busy || working || !allowed || !selected.size} onClick={() => void copy()}>{working && !downloading ? "正在复制并引用…" : `复制并引用${selected.size ? ` ${selected.size} 项` : ""}`}</button><button type="button" disabled={loading || working} onClick={() => { setSelected(new Map()); setMessage(""); setRevision(value => value + 1); }}>刷新本机列表</button></div>
    {message && <p className="ai-caption" role="status">{message}</p>}{error && <p className="ai-error" role="alert">{error}</p>}
  </section>;
}
