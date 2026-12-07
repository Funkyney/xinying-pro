import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, ChevronDown, FileText, Folder, FolderOpen, RefreshCw, Search, Settings2, X } from "lucide-react";
import type { AiContentSearchPage, AiConversation, AiDirectoryPage, AiFileAccess, AiFileEntry, AiFileSearchPage, AiFileText, AiImagePreview, AiMediaInfo, AiTextBackup, AiWorkspaceGrant } from "../shared/ai-contracts";
import { userFacingError } from "./interaction";
import { AiFileOrganizer } from "./AiFileOrganizer";
import { AiTextDraftList, AiTextFileEditor } from "./AiTextFileEditor";
import { AiScriptRunner } from "./AiScriptRunner";
import type { AiVideoStoryboard } from "../shared/ai-contracts";
import { AiAudioTranscript } from "./AiAudioTranscription";
import { AiWorkspaceDropTarget } from "./AiWorkspaceDropTarget";
import { AiLocalMediaPlayer } from "./AiLocalMediaPlayer";
import { ImageDetailPreview } from "./components/ImageDetailViewer";

export function AiWorkspacePanel({ conversation, onChanged, onReference, active = true }: { conversation: AiConversation; onChanged(grant: AiWorkspaceGrant | null): void; onReference(path: string): void; active?: boolean }) {
  const grant = conversation.workspace;
  const [root, setRoot] = useState(grant?.root ?? "");
  const [mode, setMode] = useState<AiWorkspaceGrant["mode"]>(grant?.mode ?? "read-only");
  const [cloud, setCloud] = useState(grant?.cloudAnalysis ?? false);
  const [upload, setUpload] = useState(grant?.platformUpload ?? false);
  const [directory, setDirectory] = useState<AiDirectoryPage | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [searchKind, setSearchKind] = useState("name");
  const [searchScope, setSearchScope] = useState("workspace");
  const [results, setResults] = useState<AiFileSearchPage | null>(null);
  const [contentResults, setContentResults] = useState<AiContentSearchPage | null>(null);
  const [preview, setPreview] = useState<AiFileText | AiImagePreview | AiMediaInfo | null>(null);
  const [selectedPath, setSelectedPath] = useState<string>();
  const [mediaVersion, setMediaVersion] = useState("");
  const [frame, setFrame] = useState<AiImagePreview | null>(null);
  const [frameSeconds, setFrameSeconds] = useState("0");
  const [storyboard, setStoryboard] = useState<AiVideoStoryboard | null>(null);
  const [storyboardCount, setStoryboardCount] = useState("4");
  const [storyboardStart, setStoryboardStart] = useState("0");
  const [storyboardEnd, setStoryboardEnd] = useState("");
  const [audit, setAudit] = useState<AiFileAccess[] | null>(null);
  const [backups, setBackups] = useState<AiTextBackup[] | null>(null);
  const [notice, setNotice] = useState("");
  // Each failure is a new event, even when two files produce the same message.
  const [failure, setFailure] = useState<{ message: string } | null>(null);
  const setError = (message: string) => setFailure(message ? { message } : null);
  const [working, setWorking] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [textDirty, setTextDirty] = useState(false);
  const lock = useRef(false); const revision = useRef(0);
  // Cancellation invalidates view replies, not durable operation receipts.
  // A late error from an old read must not overwrite the stop/revoke feedback.
  const cancellationRevision = useRef(0);
  const searchRevision = useRef(0);
  const previewElement = useRef<HTMLElement>(null);
  const errorElement = useRef<HTMLParagraphElement>(null);
  const frameElement = useRef<HTMLImageElement>(null);
  const priorScroll = useRef<number | null>(null);
  const id = conversation.id;
  const revealPreview = () => {
    const element = previewElement.current;
    const sidebar = element?.closest<HTMLElement>(".ai-file-sidebar");
    if (!element || !sidebar) return;
    priorScroll.current ??= sidebar.scrollTop;
    sidebar.scrollTop += element.getBoundingClientRect().top - sidebar.getBoundingClientRect().top;
  };
  useLayoutEffect(revealPreview, [preview?.path]);
  useLayoutEffect(() => {
    if (!failure) return;
    const element = errorElement.current;
    const sidebar = element?.closest<HTMLElement>(".ai-file-sidebar");
    if (!element || !sidebar) return;
    const target = element.getBoundingClientRect(), visible = sidebar.getBoundingClientRect();
    // Reveal only the local pane. Keep keyboard focus, chat position and drafts.
    if (target.top < visible.top || target.bottom > visible.bottom) sidebar.scrollTop += target.top - visible.top;
  }, [failure]);
  const revealFrame = () => {
    const element = frameElement.current;
    const sidebar = element?.closest<HTMLElement>(".ai-file-sidebar");
    if (!element || !sidebar) return;
    const target = element.getBoundingClientRect(); const visible = sidebar.getBoundingClientRect();
    if (target.bottom > visible.bottom || target.top < visible.top) sidebar.scrollTop += target.top - visible.top;
  };
  useLayoutEffect(revealFrame, [frame]);
  const closePreview = () => {
    const sidebar = previewElement.current?.closest<HTMLElement>(".ai-file-sidebar");
    if (sidebar && priorScroll.current !== null) sidebar.scrollTop = priorScroll.current;
    priorScroll.current = null; setPreview(null); setFrame(null); setStoryboard(null); setBackups(null);
  };
  const run = async (operation: () => Promise<unknown>) => {
    if (lock.current) return;
    const cancellation = cancellationRevision.current;
    lock.current = true; setWorking(true); setError(""); setNotice("");
    try { await operation(); } catch (cause) { if (cancellation === cancellationRevision.current) setError(userFacingError(cause)); }
    finally { lock.current = false; setWorking(false); }
  };
  const list = async (path?: string, append = false) => {
    searchRevision.current++;
    const request = ++revision.current;
    const page = await window.xinying.ai.listFiles(id, path, append ? directory?.nextCursor ?? undefined : undefined);
    if (request !== revision.current) return false;
    setDirectory(current => append && current?.path === page.path ? { ...page, entries: [...current.entries, ...page.entries] } : page); setStoryboard(null);
    setResults(null); setContentResults(null); setPreview(null); setSelectedPath(undefined); setFrame(null); setBackups(null); priorScroll.current = null;
    return true;
  };
  const invalidateSearch = () => { searchRevision.current++; setResults(null); setContentResults(null); };
  const search = async (append = false) => {
    const request = ++searchRevision.current, fileRevision = revision.current;
    const current = () => request === searchRevision.current && fileRevision === revision.current;
    setPreview(null); setBackups(null);
    try {
      if (searchKind === "content") {
        const next = await window.xinying.ai.searchContentPage(id, { query, path: searchScope === "directory" ? directory?.path ?? grant?.root : grant?.root,
          ...(append && contentResults?.nextCursor ? { cursor: contentResults.nextCursor } : {}) });
        if (current()) {
          setResults(null);
          setContentResults(previous => append && previous?.path === next.path && previous.query === next.query
            ? { ...next, matches: [...new Map([...previous.matches, ...next.matches].map(match => [`${match.path}\0${match.line}`, match])).values()] } : next);
        }
      } else {
        const next = await window.xinying.ai.searchFilesPage(id, { query, path: searchScope === "directory" ? directory?.path ?? grant?.root : grant?.root,
          ...(append && results?.nextCursor ? { cursor: results.nextCursor } : {}) });
        if (current()) {
          setContentResults(null);
          setResults(previous => append && previous?.path === next.path && previous.query === next.query
            ? { ...next, files: [...new Map([...previous.files, ...next.files].map(entry => [entry.path, entry])).values()] } : next);
        }
      }
    } catch (cause) {
      if (current()) {
        if (append) {
          setResults(previous => previous ? { ...previous, nextCursor: null, truncated: true } : null);
          setContentResults(previous => previous ? { ...previous, nextCursor: null, truncated: true } : null);
        }
        throw cause;
      }
    }
  };
  const openFile = async (path: string) => {
    setMediaVersion("");
    setSelectedPath(path); setFrame(null); setFrameSeconds("0"); setStoryboard(null); setStoryboardCount("4"); setStoryboardStart("0"); setStoryboardEnd(""); setBackups(null);
    const request = revision.current;
    const info = await window.xinying.ai.fileInfo(id, path);
    const next = /\.(png|jpe?g|webp|gif|avif)$/i.test(path) ? await window.xinying.ai.viewImage(id, path)
      : /\.(mp4|mov|m4v|webm|mkv|mp3|wav|m4a|aac|flac|ogg)$/i.test(path) ? await window.xinying.ai.inspectMedia(id, path)
      : await window.xinying.ai.readFile(id, path);
    if (request === revision.current) {
      setPreview(next);
      setMediaVersion(info.version);
      if ("text" in next && next.version) {
        const size = new TextEncoder().encode(next.text).byteLength;
        const updateSize = (entry: AiFileEntry) => entry.path === next.path ? { ...entry, size } : entry;
        setDirectory(current => current ? { ...current, entries: current.entries.map(updateSize) } : current);
        setResults(current => current ? { ...current, files: current.files.map(updateSize) } : current);
      }
    }
  };
  useEffect(() => {
    setRoot(grant?.root ?? ""); setMode(grant?.mode ?? "read-only"); setCloud(grant?.cloudAnalysis ?? false); setUpload(grant?.platformUpload ?? false);
    setHistory([]); setAudit(null); setPreview(null); setSelectedPath(undefined); setFrame(null); setStoryboard(null); setResults(null); setContentResults(null); setBackups(null); setNotice(""); setError(""); priorScroll.current = null;
    let live = true;
    const cancellation = cancellationRevision.current;
    if (grant) { setWorking(true); void list(grant.root).catch(cause => { if (live && cancellation === cancellationRevision.current) setError(userFacingError(cause)); }).finally(() => { if (live) setWorking(false); }); }
    else { revision.current++; setDirectory(null); }
    return () => { live = false; revision.current++; cancellationRevision.current++; };
  }, [id, grant?.root]);
  useEffect(() => { invalidateSearch(); }, [id, grant?.root, grant?.mode, grant?.cloudAnalysis, grant?.platformUpload]);
  const apply = () => run(async () => {
    const changedRoot = root.trim() !== grant?.root;
    const next = await window.xinying.ai.configureWorkspace(id, { root: root.trim(), mode: changedRoot ? "read-only" : mode, cloudAnalysis: changedRoot ? false : cloud, platformUpload: changedRoot ? false : upload });
    setRoot(next.root); setMode(next.mode); setCloud(next.cloudAnalysis); setUpload(next.platformUpload); onChanged(next);
    if (next.root === grant?.root) await list(next.root);
  });
  const pickWorkspace = () => run(async () => {
    const next = await window.xinying.ai.pickWorkspace(id);
    if (next) {
      onChanged(next); setRoot(next.root); setMode(next.mode); setCloud(false); setUpload(false);
      if (next.root === grant?.root) await list(next.root);
    }
  });
  const revoke = async () => {
    if (revoking) return;
    setRevoking(true); setError(""); cancellationRevision.current++; revision.current++; invalidateSearch();
    try { await window.xinying.ai.revokeWorkspace(id); onChanged(null); setDirectory(null); setPreview(null); setFrame(null); setStoryboard(null); setRoot(""); setCloud(false); setUpload(false); }
    catch (cause) { setError(userFacingError(cause)); }
    finally { setRevoking(false); }
  };
  const entries = contentResults ? [] : results?.files ?? directory?.entries ?? [];
  const scopePath = searchScope === "directory" ? directory?.path ?? grant?.root : grant?.root;
  const previewRevision = revision.current;
  return <aside className="ai-file-panel" aria-label="本地文件工作区">
    <div className="ai-file-title"><FolderOpen size={18} /><h2>本地文件</h2><button type="button" className="ai-file-pick" disabled={working || revoking || textDirty} onClick={() => void pickWorkspace()}>选择文件夹</button><button type="button" aria-label="刷新文件目录" disabled={working || !grant} onClick={() => void run(() => list(directory?.path))}><RefreshCw size={15} /></button></div>
    <details className="ai-file-advanced">
      <summary><Settings2 size={15} />高级设置<ChevronDown size={14} /></summary>
      <div className="ai-file-advanced-content">
      <AiWorkspaceDropTarget blocked={working || revoking || textDirty} contextKey={`${id}:${grant?.root ?? ""}`} onPath={path => {
      if (lock.current || working || revoking || textDirty) return;
      setRoot(path);
      if (path !== grant?.root) { setMode("read-only"); setCloud(false); setUpload(false); }
      setError(""); setNotice("路径已填入，工作区尚未更换。点击“应用目录与权限”校验文件夹并授权；不会自动上传。");
    }} onError={message => { setError(message); }}>
      <label className="ai-workspace-picker">浏览目录<input aria-label="工作区文件夹路径" value={root} onChange={event => setRoot(event.target.value)} placeholder="粘贴文件夹路径" /></label>
    </AiWorkspaceDropTarget>
    <div className="ai-file-permissions">
      <p className="ai-caption ai-file-grant-status">{grant ? `当前：${grant.mode === "full-access" ? "完全访问" : grant.mode === "workspace-write" ? "项目读写" : "只读"} · 云端分析${grant.cloudAnalysis ? "已允许" : "未允许"}` : "尚未选择本地浏览目录"}</p>
      <label>文件权限<select aria-label="文件权限" value={mode} onChange={event => setMode(event.target.value as AiWorkspaceGrant["mode"])}><option value="read-only">只读</option><option value="workspace-write">项目读写</option><option value="full-access">完全访问</option></select></label>
      <label className="ai-check"><input type="checkbox" checked={cloud} onChange={event => setCloud(event.target.checked)} />允许发送给已配置的云端模型分析</label>
      <label className="ai-check"><input type="checkbox" checked={upload} onChange={event => setUpload(event.target.checked)} />允许按明确生成指令上传心影</label>
      <p className="ai-caption">文件工具仍排除凭据，不绕过系统权限。脚本是另行确认的非沙箱进程，不能靠目录规则限制。更换目录重置为只读。</p>
    </div>
    <div className="ai-actions ai-file-apply"><button type="button" disabled={working || revoking || !root.trim()} onClick={() => void apply()}>应用目录与权限</button>{grant && <button type="button" disabled={revoking} onClick={() => void revoke()}>撤销授权</button>}</div>
      </div>
    </details>
    {!grant && <p className="ai-caption ai-file-empty">选择文件夹即可浏览、预览和引用文件。这里只是手动找文件的入口，不是 AI 分析的必经步骤。</p>}
    {grant && <>
      <form className="ai-file-search" onSubmit={event => { event.preventDefault(); void run(() => search()); }}><Search size={15} /><select aria-label="文件搜索方式" value={searchKind} disabled={working} onChange={event => { setSearchKind(event.target.value); invalidateSearch(); }}><option value="name">文件名</option><option value="content">内容</option></select><input aria-label="搜索工作区文件" placeholder={searchKind === "content" ? "搜索文本内容" : "搜索文件名"} value={query} onChange={event => { setQuery(event.target.value); invalidateSearch(); }} /><button type="submit" disabled={working || !query.trim()}>搜索</button></form>
      <label className="ai-file-search-scope">搜索范围<select aria-label={searchKind === "name" ? "文件名搜索范围" : "正文搜索范围"} value={searchScope} onChange={event => { setSearchScope(event.target.value); invalidateSearch(); }}><option value="workspace">整个工作区</option><option value="directory">当前文件夹及子目录</option></select></label>
      <p className="sr-only ai-file-search-path" title={scopePath}>搜索范围：{scopePath}</p>
      <div className="ai-directory-heading"><button type="button" disabled={working || !history.length} aria-label="返回上级文件夹" onClick={() => void run(async () => { const previous = history.at(-1)!; if (await list(previous)) setHistory(current => current.slice(0, -1)); })}><ArrowLeft size={15} /></button><span title={directory?.path}>{contentResults ? "文件内容搜索结果" : results ? "文件名搜索结果" : directory?.path ?? "正在读取…"}</span></div>
      {results && <section className="ai-file-search-progress" aria-label="文件名搜索进度"><p className="ai-caption" role="status">已检查 {results.totalScannedEntries.toLocaleString()} 项 · 找到 {results.files.length.toLocaleString()} 项{results.nextCursor ? " · 尚未搜完，可继续" : results.truncated ? " · 搜索未完整结束" : " · 搜索完成"}</p>
        {results.skippedDirectories > 0 && <p className="ai-caption">跳过 {results.skippedDirectories} 个不可读目录，结果不是全部。</p>}
        {results.nextCursor ? <button type="button" disabled={working} onClick={() => void run(() => search(true))}>继续搜索</button>
          : results.truncated && <button type="button" disabled={working || !query.trim()} onClick={() => void run(() => search())}>重新搜索</button>}
      </section>}
      {contentResults && <section className="ai-file-search-progress" aria-label="正文搜索进度"><p className="ai-caption" role="status">已检查 {contentResults.totalScannedEntries.toLocaleString()} 项 · 已搜索 {contentResults.totalScannedFiles.toLocaleString()} 个文本 · 找到 {contentResults.matches.length.toLocaleString()} 行{contentResults.nextCursor ? " · 尚未搜完，可继续" : contentResults.truncated ? " · 搜索未完整结束" : " · 搜索完成"}</p>
        <p className="ai-caption">跳过 {contentResults.totalSkippedFiles.toLocaleString()} 个非文本／过大／不可读文件{contentResults.skippedDirectories ? `，另有 ${contentResults.skippedDirectories} 个目录不可读` : ""}。仅搜索 UTF-8 文本，不含 Office、PDF 或媒体。</p>
        {contentResults.nextCursor ? <button type="button" disabled={working} onClick={() => void run(() => search(true))}>继续搜索</button>
          : contentResults.truncated && <button type="button" disabled={working || !query.trim()} onClick={() => void run(() => search())}>重新搜索</button>}
      </section>}
      {!contentResults && <div className="ai-file-list" aria-label="文件列表" aria-busy={working}>
        {entries.map(entry => <button type="button" key={entry.path} disabled={working} title={entry.path} onClick={() => void run(async () => {
          if (entry.directory) { const from = directory?.path ?? grant.root; if (await list(entry.path)) { setSelectedPath(entry.path); setHistory(current => [...current, from]); } }
          else await openFile(entry.path);
        })}>{entry.directory ? <Folder size={16} /> : <FileText size={16} />}<span>{entry.name}</span><small>{entry.directory ? "文件夹" : formatBytes(entry.size)}</small></button>)}
        {!working && !entries.length && !contentResults && <p className="ai-caption">{results ? results.truncated ? "已检查范围内未找到匹配文件" : "未找到匹配文件" : "暂无可显示文件"}</p>}
      </div>}
      {contentResults && <section className="ai-content-matches" aria-label="文本内容搜索结果" aria-busy={working}>
        {contentResults.matches.map((match, index) => <button type="button" key={`${match.path}-${match.line}-${index}`} disabled={working} title={match.path} onClick={() => void run(() => openFile(match.path))}><strong>{match.path.split(/[\\/]/).at(-1)} · 第 {match.line} 行</strong><span>{match.preview}</span></button>)}
        {!contentResults.matches.length && <p className="ai-caption">已检查范围内未找到匹配文本。</p>}
        {contentResults.truncated && <p className="ai-caption">结果不是全部；{contentResults.nextCursor ? "可继续搜索后面的文件或行。" : "请重新搜索，或缩小范围。"}</p>}
      </section>}
      {!results && !contentResults && directory?.nextCursor && <button type="button" disabled={working} onClick={() => void run(() => list(directory.path, true))}>加载更多文件</button>}
      <AiTextDraftList conversationId={id} root={grant.root} working={working} onOpen={path => void run(() => openFile(path))} />
      {preview && <section ref={previewElement} className="ai-file-preview" aria-label="本地文件预览">
        <div><strong>{preview.path.split(/[\\/]/).at(-1)}</strong><button type="button" aria-label="重新读取当前文件" title="读取文件最新内容，保留未保存编辑" disabled={working} onClick={() => void run(() => openFile(preview.path))}><RefreshCw size={14} /></button><button type="button" aria-label="关闭文件预览" title="返回文件列表；编辑草稿保留" disabled={working} onClick={closePreview}><X size={14} /></button></div>
        {"text" in preview && <>
          {preview.format && <p className="ai-caption">{preview.format.toUpperCase()} 文字提取{preview.totalPages ? ` · 共 ${preview.totalPages} 页` : ""}{preview.sheets?.length ? ` · ${preview.sheets.length} 个工作表` : ""}</p>}
          {preview.truncated && <p className="ai-error" role="status">内容达到单次解析上限，当前仅显示部分，不是全文。</p>}
          {preview.version && !preview.format && !preview.truncated ? <AiTextFileEditor key={`${id}:${grant.root}:${preview.path}`} conversationId={id} root={grant.root} snapshot={preview} writable={grant.mode !== "read-only"} working={working} run={run} onDirty={setTextDirty} onSnapshot={next => {
            if (previewRevision !== revision.current) return;
            setPreview(next);
            const size = new TextEncoder().encode(next.text).byteLength;
            const update = (entry: AiFileEntry) => entry.path === next.path ? { ...entry, size } : entry;
            setDirectory(current => current ? { ...current, entries: current.entries.map(update) } : current);
            setResults(current => current ? { ...current, files: current.files.map(update) } : current);
            void window.xinying.ai.textBackups(id, next.path).then(nextBackups => { if (previewRevision === revision.current) setBackups(nextBackups); }).catch(() => undefined);
          }} /> : <pre>{preview.text}</pre>}
          {preview.version && <details className="ai-text-backups" key={preview.path} onToggle={event => {
            if (event.currentTarget.open) void run(async () => { const request = revision.current; const next = await window.xinying.ai.textBackups(id, preview.path); if (request === revision.current) setBackups(next); });
          }}><summary>修改前历史副本</summary><p className="ai-caption">AI 修改文本需原生确认。恢复前也会保存当前版本；仅修改本地，不上传。</p>
            {textDirty && <p className="ai-caption">请先保存或放弃编辑草稿，再恢复历史副本。</p>}
            {backups?.map(backup => <div key={backup.id}><span>{new Date(backup.createdAt).toLocaleString()} · {formatBytes(backup.size)}</span><button type="button" disabled={working || textDirty || grant.mode === "read-only"} title={grant.mode === "read-only" ? "恢复需要项目读写权限" : "恢复前将弹出原生确认"} onClick={() => void run(async () => {
              const request = revision.current;
              const changed = await window.xinying.ai.restoreTextBackup(id, backup.id, preview.version!);
              if (request !== revision.current) return;
              setContentResults(null); setResults(null);
              await openFile(preview.path);
              const history = await window.xinying.ai.textBackups(id, preview.path);
              if (request !== revision.current) return;
              setBackups(history);
              setNotice(changed.changed ? "已恢复历史副本，恢复前的版本也已保留。" : "当前内容与该副本一致，无需修改。");
            })}>恢复此版本</button></div>)}
            {backups?.length === 0 && <p className="ai-caption">此对话尚未修改过该文件。</p>}
          </details>}
        </>}
        {"data" in preview && <><ImageDetailPreview src={`data:${preview.mimeType};base64,${preview.data}`} name="本地图片分析预览" onLoad={revealPreview} caption={`分析预览 · 原文件 ${preview.originalWidth} × ${preview.originalHeight}`} /><p className="ai-caption">原图 {preview.originalWidth} × {preview.originalHeight} · 预览 {preview.width} × {preview.height}</p></>}
        {"kind" in preview && <>
          {active && mediaVersion && (preview.kind === "video" || preview.kind === "audio") && <AiLocalMediaPlayer key={`${id}:${preview.path}:${mediaVersion}`} conversationId={id} kind={preview.kind} name={preview.path.split(/[\\/]/).at(-1) ?? preview.path} source={{ source: "workspace", path: preview.path, sourceVersion: mediaVersion }} />}
          {preview.hasAudio && <AiAudioTranscript key={`${id}:${preview.path}`} conversationId={id} path={preview.path} cloudAllowed={grant.cloudAnalysis} working={working} />}
          <p className="ai-caption">{preview.kind === "video" ? "视频" : preview.kind === "audio" ? "音频" : "图片"} · {preview.format} · {formatBytes(preview.size)}{preview.durationSeconds !== undefined ? ` · ${preview.durationSeconds.toFixed(2)} 秒` : ""}{preview.width && preview.height ? ` · ${preview.width} × ${preview.height}` : ""}{preview.hasAudio ? " · 含音轨" : ""}</p>
          {preview.kind === "video" && <div className="ai-video-frame-picker"><label>抽帧时间（秒）<input aria-label="抽帧时间（秒）" type="number" min="0" max={preview.durationSeconds} step="0.1" value={frameSeconds} onChange={event => setFrameSeconds(event.target.value)} /></label><button type="button" disabled={working || !frameSeconds.trim()} onClick={() => void run(async () => { const request = revision.current; const next = await window.xinying.ai.videoFrame(id, preview.path, Number(frameSeconds)); if (request === revision.current) setFrame(next); })}>查看此刻画面</button></div>}
          {preview.kind === "video" && <details className="ai-video-storyboard-controls">
            <summary>多帧时间线预览</summary>
            <p className="ai-caption">只在本机抽样，不会自动发送给 AI 或上传心影。最多8张，不代表全片审核。</p>
            <div className="ai-video-storyboard-fields">
              <label>张数<select aria-label="多帧抽样张数" value={storyboardCount} disabled={working} onChange={event => setStoryboardCount(event.target.value)}>{[2, 4, 6, 8].map(count => <option key={count} value={count}>{count}张</option>)}</select></label>
              <label>开始（秒）<input aria-label="多帧开始秒数" type="number" min="0" max={preview.durationSeconds} step="0.01" value={storyboardStart} disabled={working} onChange={event => setStoryboardStart(event.target.value)} /></label>
              <label>结束（秒）<input aria-label="多帧结束秒数" type="number" min="0.01" max={preview.durationSeconds} step="0.01" placeholder="视频结尾" value={storyboardEnd} disabled={working} onChange={event => setStoryboardEnd(event.target.value)} /></label>
            </div>
            <button type="button" disabled={working || !storyboardStart.trim()} onClick={() => void run(async () => {
              const request = revision.current; setStoryboard(null);
              const next = await window.xinying.ai.videoStoryboard(id, preview.path, { count: Number(storyboardCount), startSeconds: Number(storyboardStart), ...(storyboardEnd.trim() ? { endSeconds: Number(storyboardEnd) } : {}) });
              if (request === revision.current) setStoryboard(next);
            })}>提取多帧预览</button>
            {storyboard && <section className="ai-video-storyboard" aria-label="视频多帧预览">
              <p className="ai-caption">抽样区间 {storyboard.startSeconds.toFixed(2)}–{storyboard.endSeconds.toFixed(2)} 秒 · {storyboard.frames.length} 张</p>
              <div className="ai-video-storyboard-grid">{storyboard.frames.map((item, index) => <button type="button" key={`${index}:${item.seconds}`} disabled={working} aria-label={`查看抽样画面 ${item.seconds.toFixed(2)} 秒`} onClick={() => { setFrame({ path: storyboard.path, ...item }); setFrameSeconds(String(item.seconds)); }}><img src={`data:${item.mimeType};base64,${item.data}`} alt={`第${index + 1}张，约${item.seconds.toFixed(2)}秒`} /><span>{item.seconds.toFixed(2)} 秒</span></button>)}</div>
              {storyboard.warnings.map(warning => <p className="ai-caption" key={warning}>{warning}</p>)}
            </section>}
          </details>}
          {frame && <><img ref={frameElement} src={`data:${frame.mimeType};base64,${frame.data}`} alt="指定时间的视频抽帧" onLoad={revealFrame} />{frame.warnings.map(warning => <p className="ai-caption" key={warning}>{warning}</p>)}</>}
        </>}
        {preview.warnings?.map(warning => <p className="ai-caption" key={warning}>{warning}</p>)}
        <button type="button" disabled={textDirty} title={textDirty ? "请先保存或放弃编辑；附件引用的是磁盘文件，不是编辑草稿" : "添加本机附件引用；发送前仍需允许云端模型分析，不上传心影"} onClick={() => onReference(preview.path)}>引用到消息</button>
        <p className="ai-caption">仅在本机预览；引用后仍需发送消息才会交给模型处理。</p>
      </section>}
      <AiFileOrganizer key={`${id}:${grant.root}`} conversationId={id} selectedPath={selectedPath} writable={grant.mode !== "read-only"} working={working || textDirty} run={run} onChanged={async result => {
        await list(result.directory ? grant.root : directory?.path ?? grant.root); if (result.directory) setHistory([]); setNotice(result.message);
      }} />
      <AiScriptRunner key={`scripts:${id}:${grant.root}`} conversationId={id} selectedPath={selectedPath} fullAccess={grant.mode === "full-access"} working={working || textDirty} />
      <details className="ai-file-audit" onToggle={event => { if (event.currentTarget.open) void run(async () => { const request = revision.current; const next = await window.xinying.ai.fileAudit(id); if (request === revision.current) setAudit(next); }); }}><summary>最近文件访问记录</summary>{audit?.map((item, index) => <p key={`${item.timestamp}-${index}`}><span>{item.allowed ? "允许" : "拒绝"} · {item.operation}</span><time>{new Date(item.timestamp).toLocaleTimeString()}</time><small>{item.path}</small></p>)}</details>
    </>}
    {working && <div className="ai-actions"><p className="ai-caption" role="status">正在处理本地文件…</p><button type="button" onClick={() => {
      const cancellation = ++cancellationRevision.current; revision.current++; searchRevision.current++;
      void window.xinying.ai.stopWorkspaceOperations(id).then(() => { if (cancellation === cancellationRevision.current) setNotice("已请求停止本地处理；已发出的系统回收需等待实际结果。"); }, cause => { if (cancellation === cancellationRevision.current) setError(userFacingError(cause)); });
    }}>停止本地处理</button></div>}
    {notice && <p className="ai-caption" role="status">{notice}</p>}
    {failure && <p ref={errorElement} className="ai-error" role="alert">{failure.message}</p>}
    <p className="ai-caption ai-file-help">本地查看不发送给 AI。自动分析可开启输入框下方“完全访问”，直接提供路径。</p>
  </aside>;
}

function formatBytes(bytes: number): string { return bytes < 1024 ? `${bytes} B` : bytes < 1024 ** 2 ? `${(bytes / 1024).toFixed(0)} KB` : `${(bytes / 1024 ** 2).toFixed(1)} MB`; }
