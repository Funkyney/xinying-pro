import { useEffect, useRef, useState } from "react";
import type { AiTranscriptionStatus, AiTranscriptionSummary, AiTranscriptionView, AiTranscriptionStoragePage, AiTranscriptionStorageEntry, AiTranscriptionStorageInspection } from "../shared/audio-transcription";
import { userFacingError } from "./interaction";

export function AiAudioTranscriptionSettings() {
  const [status, setStatus] = useState<AiTranscriptionStatus | null>(null), [working, setWorking] = useState(false), [error, setError] = useState("");
  const lock = useRef(false);
  const load = async () => {
    if (lock.current) return; lock.current = true; setWorking(true); setError("");
    try { setStatus(await window.xinying.ai.transcriptionStatus()); } catch (cause) { setError(userFacingError(cause)); }
    finally { lock.current = false; setWorking(false); }
  };
  return <details className="ai-audio-settings" onToggle={event => { if (event.target === event.currentTarget && event.currentTarget.open) void load(); }}>
    <summary>辅助音频转写 · 单独启用</summary>
    <div className="ai-audio-content" aria-busy={working}>
      <p className="ai-caption">创作模型仍为 GPT‑6.1 Sol。声音使用独立的 gpt-transcribe，复用上方已保存的服务地址与密钥；兼容服务需另外支持音频转写接口。</p>
      {status && <><p className="ai-caption">转写服务：{status.baseUrl} · {status.configured ? "API 已配置，转写权限尚需实际验证" : "请先配置 API"}</p>
        <label className="ai-check"><input aria-label="启用辅助音频转写" type="checkbox" checked={status.enabled} disabled={working || status.busy} onChange={event => {
          const enabled = event.target.checked; if (lock.current) return; lock.current = true; setWorking(true); setError("");
          const previous = status; setStatus({ ...status, enabled });
          void window.xinying.ai.configureTranscription(enabled).then(setStatus, cause => { setStatus(previous); setError(userFacingError(cause)); }).finally(() => { lock.current = false; setWorking(false); });
        }} />启用辅助音频转写</label></>}
      <p className="ai-caption">默认关闭。启用不会上传或收费，每次上传前仍需原生确认。仅发送所选第一音轨，不发送视频画面或上传心影。源文件最多512MB，一次区间最多60分钟；自动分为每段最多5分钟。</p>
      <p className="ai-caption">转写服务单独收费，金额以服务商账单为准。回执未知不自动重发；停止不能撤销已发送请求。转写可能有听错，没有词级时间戳。</p>
      <AiAudioTranscriptionStorage />
      {error && <p className="ai-error" role="alert">{error}</p>}
    </div>
  </details>;
}

export const audioStatusLabel = (status: AiTranscriptionView["status"]) => ({ preparing: "本地准备音轨", "awaiting-confirmation": "等待上传确认", transcribing: "正在转写", completed: "转写完成", cancelled: "已取消", failed: "转写失败", partial: "部分完成", unknown: "回执未知，请勿重发" })[status];

export function AiAudioTranscriptionStorage() {
  const [page, setPage] = useState<AiTranscriptionStoragePage | null>(null), [inspection, setInspection] = useState<AiTranscriptionStorageInspection | null>(null);
  const [view, setView] = useState<AiTranscriptionView | null>(null), [working, setWorking] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [feedbackId, setFeedbackId] = useState<string | null>(null);
  const live = useRef(true), locked = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const operate = async (action: () => Promise<void>) => {
    if (locked.current) return;
    locked.current = true; setWorking(true); setError(""); setNotice("");
    try { await action(); } catch (cause) { if (live.current) setError(userFacingError(cause)); }
    finally { locked.current = false; if (live.current) setWorking(false); }
  };
  const load = (before?: number) => operate(async () => {
    setFeedbackId(null);
    const next = await window.xinying.ai.audioTranscriptionStorage(before);
    if (live.current) {
      setPage(previous => ({ ...next, items: before && previous ? [...previous.items, ...next.items.filter(item => !previous.items.some(old => old.requestId === item.requestId))] : next.items }));
      setInspection(null);
      if (!before) setView(null);
    }
  });
  const read = (entry: Pick<AiTranscriptionStorageEntry, "conversationId" | "requestId">, offset = 0) => operate(async () => {
    setFeedbackId(entry.requestId);
    const next = await window.xinying.ai.audioTranscription(entry.conversationId, entry.requestId, offset);
    if (live.current) setView(previous => offset && previous?.requestId === entry.requestId ? { ...next, offset: 0, text: previous.text + next.text } : next);
  });
  const clear = () => operate(async () => {
    if (!inspection) return;
    const selected = inspection;
    try {
      const result = await window.xinying.ai.clearAudioTranscriptionText(selected.entry.requestId, selected.token, true);
      if (live.current) {
        setPage(previous => previous && ({ ...previous, items: previous.items.map(item => item.requestId === result.entry.requestId ? result.entry : item) }));
        if (result.cleared) {
          setView(previous => previous?.requestId === result.entry.requestId ? null : previous);
          setNotice("此条本机文字已清理，回执及防重复上传依据保留。未删除原媒体或服务商数据。");
        } else setNotice("已取消，转写文字未修改。");
      }
    } finally { if (live.current) setInspection(null); }
  });
  const characters = page?.items.reduce((sum, entry) => sum + entry.textCharacters, 0) ?? 0, bytes = page?.items.reduce((sum, entry) => sum + entry.textBytes, 0) ?? 0;
  return <details className="ai-audio-storage" onToggle={event => { if (event.target === event.currentTarget && event.currentTarget.open && !page) void load(); }}>
    <summary>本机转写文字与回执</summary>
    <div aria-busy={working}>
      <p className="ai-caption">仅管理此电脑保存的转写。目录不含文字；查看文字仍需原路径工作区权限。清理不会删除原媒体、聊天中已引用的内容或服务商数据。</p>
      <div className="ai-actions"><button type="button" disabled={working} onClick={() => void load()}>刷新本机转写历史</button></div>
      {working && <p role="status" className="ai-caption">正在处理本机转写记录…</p>}
      {page && <><p className="ai-caption">已加载 {page.items.length} 条 · {characters.toLocaleString()} 字符 · 文字 UTF-8 {bytes.toLocaleString()} 字节{page.nextBefore !== null ? "（还有更早记录）" : ""}。不是数据库文件大小，清理不保证磁盘立即缩小，也不是安全擦除。</p>
        {!page.items.length && <p className="ai-caption">暂无本机转写记录。</p>}
        <ul className="ai-audio-storage-list">{page.items.map(entry => <li key={entry.requestId}>
          <div><strong>{entry.path.split(/[\\/]/).pop()}</strong><span>{entry.title}</span>
            {entry.archive && <small>历史消息附件 · {entry.archive.messageId} · {entry.archive.attachmentId}</small>}
            <span>{audioStatusLabel(entry.status)} · {entry.completedSegments}/{entry.segments} 段 · {entry.textCharacters.toLocaleString()} 字符 · {entry.textBytes.toLocaleString()} 字节</span>
            <small>{entry.textClearedAt ? "本机文字已清理，回执仍保留" : new Date(entry.updatedAt).toLocaleString()}</small>
            <code>{entry.requestId}</code>
          </div>
          <div className="ai-actions"><button type="button" disabled={working} onClick={() => void read(entry)}>查看文字</button><button type="button" disabled={working || !entry.canClear} onClick={() => void operate(async () => {
            setFeedbackId(entry.requestId); setInspection(null); const next = await window.xinying.ai.inspectAudioTranscriptionStorage(entry.requestId); if (live.current) setInspection(next);
          })}>检查清理</button></div>
          {inspection?.entry.requestId === entry.requestId && <section className="ai-audio-storage-inspection" aria-label="转写文字清理检查">
            <h4>仅清理这条记录的文字</h4><p>{inspection.entry.path}</p>
            <p>{audioStatusLabel(inspection.entry.status)} · {inspection.entry.textCharacters.toLocaleString()} 字符 · {inspection.entry.textBytes.toLocaleString()} 字节。</p>
            <p>回执、音轨哈希和分段状态保留，未知请求仍不能自动重发。本入口无法恢复清理的文字，请先另行保存需要的内容。</p>
            <div className="ai-actions"><button type="button" disabled={working || !inspection.entry.canClear} onClick={() => void clear()}>清理文字（原生确认）</button><button type="button" disabled={working} onClick={() => setInspection(null)}>保留文字</button></div>
          </section>}
          {view?.requestId === entry.requestId && <section className="ai-audio-result" aria-label="历史转写文字"><p>{audioStatusLabel(view.status)} · {view.totalCharacters.toLocaleString()} 字符</p><small>{view.requestId}</small>
            {view.text && <pre>{view.text}</pre>}{view.warnings.map(warning => <p className="ai-caption" key={warning}>{warning}</p>)}
            <div className="ai-actions">{view.nextOffset !== null && <button type="button" disabled={working} onClick={() => void read(view, view.nextOffset!)}>继续读取历史文字</button>}<button type="button" disabled={working} onClick={() => setView(null)}>收起文字</button></div>
          </section>}
          {feedbackId === entry.requestId && notice && <p className="ai-caption ai-audio-storage-feedback" role="status">{notice}</p>}
          {feedbackId === entry.requestId && error && <p className="ai-error ai-audio-storage-feedback" role="alert">{error}</p>}
        </li>)}</ul>
        {page.nextBefore !== null && <div className="ai-actions"><button type="button" disabled={working} onClick={() => void load(page.nextBefore!)}>加载更早转写记录</button></div>}
      </>}
      {!feedbackId && notice && <p className="ai-caption" role="status">{notice}</p>}{!feedbackId && error && <p className="ai-error" role="alert">{error}</p>}
    </div>
  </details>;
}

export function AiAudioTranscript({ conversationId, path, cloudAllowed, working }: { conversationId: string; path: string; cloudAllowed: boolean; working: boolean }) {
  const [status, setStatus] = useState<AiTranscriptionStatus | null>(null), [records, setRecords] = useState<AiTranscriptionSummary[]>([]);
  const [view, setView] = useState<AiTranscriptionView | null>(null), [requestId, setRequestId] = useState("");
  const [start, setStart] = useState(""), [end, setEnd] = useState("");
  const [running, setRunning] = useState(false), [reading, setReading] = useState(false), [stopping, setStopping] = useState(false), [error, setError] = useState("");
  const live = useRef(true), locked = useRef(false);
  const liveRequest = running || Boolean(view && ["preparing", "awaiting-confirmation", "transcribing"].includes(view.status));
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const load = async () => {
    if (locked.current) return; setError("");
    try {
      const [nextStatus, nextRecords] = await Promise.all([window.xinying.ai.transcriptionStatus(), window.xinying.ai.audioTranscriptions(conversationId)]);
      if (live.current) { setStatus(nextStatus); setRecords(nextRecords.filter(record => record.path === path)); }
    } catch (cause) { if (live.current) setError(userFacingError(cause)); }
  };
  useEffect(() => {
    if (!liveRequest || !requestId) return;
    let active = true, pending = false;
    const timer = setInterval(() => {
      if (pending) return; pending = true;
      void window.xinying.ai.audioTranscription(conversationId, requestId).then(value => { if (active && live.current) setView(value); }, () => undefined).finally(() => { pending = false; });
    }, 1000);
    return () => { active = false; clearInterval(timer); };
  }, [liveRequest, requestId, conversationId]);
  const launch = async () => {
    if (locked.current || !cloudAllowed || !status?.enabled || !status.configured) return;
    locked.current = true; setRunning(true); setView(null); setError("");
    const nextId = crypto.randomUUID(); setRequestId(nextId);
    try {
      const next = await window.xinying.ai.transcribeAudio(conversationId, { requestId: nextId, path,
        ...(start.trim() ? { startSeconds: Number(start) } : {}), ...(end.trim() ? { endSeconds: Number(end) } : {}) });
      if (live.current) setView(next);
    } catch (cause) { if (live.current) setError(userFacingError(cause)); }
    finally {
      locked.current = false;
      if (live.current) { setRunning(false); setStopping(false); void load(); }
    }
  };
  const read = async (id: string, offset = 0) => {
    if (running || reading) return; setReading(true); setError("");
    try {
      const next = await window.xinying.ai.audioTranscription(conversationId, id, offset);
      if (live.current) { setRequestId(id); setView(previous => offset && previous?.requestId === id ? { ...next, offset: 0, text: previous.text + next.text } : next); }
    } catch (cause) { if (live.current) setError(userFacingError(cause)); }
    finally { if (live.current) setReading(false); }
  };
  return <details className="ai-audio-transcript" onToggle={event => { if (event.currentTarget.open) void load(); }}>
    <summary>音轨转写与历史</summary>
    <p className="ai-caption">仅在你确认后发送音轨给辅助 API，单独收费；不会上传心影。留空处理完整第一音轨，超过60分钟请明确选择区间，不会静默截断。</p>
    {!cloudAllowed && <p className="ai-caption">开始转写需先允许此工作区的云端分析；本地历史仍按当前目录权限显示。</p>}
    {status && !status.enabled && <p className="ai-caption">请在 AI 设置中开启“辅助音频转写”。创作模型不会改变。</p>}
    <div className="ai-audio-range"><label>开始（秒）<input aria-label="音频转写开始秒数" type="number" min="0" max="86400" value={start} disabled={running} onChange={event => setStart(event.target.value)} placeholder="0" /></label><label>结束（秒）<input aria-label="音频转写结束秒数" type="number" min="0.001" max="86400" value={end} disabled={running} onChange={event => setEnd(event.target.value)} placeholder="音轨结束" /></label></div>
    <div className="ai-actions"><button type="button" disabled={working || running || reading || !cloudAllowed || !status?.enabled || !status.configured || status.busy} onClick={() => void launch()}>准备转写（上传前确认）</button><button type="button" disabled={running || reading} onClick={() => void load()}>刷新转写记录</button>
      {liveRequest && <button type="button" disabled={stopping} onClick={() => {
        if (stopping) return; setStopping(true); setError("");
        void window.xinying.ai.stopAudioTranscription(conversationId, requestId).then(next => { if (live.current) setView(next); }, cause => { if (live.current) setError(userFacingError(cause)); }).finally(() => { if (live.current) setStopping(false); });
      }}>{stopping ? "正在停止并核对…" : "停止转写"}</button>}
    </div>
    {running && <p className="ai-caption" role="status">{view ? audioStatusLabel(view.status) : "正在本地准备音轨…"}；停止不会撤销已发送请求。</p>}
    {records.map(record => <button className="ai-audio-history" type="button" key={record.requestId} disabled={running || reading} onClick={() => void read(record.requestId)}>{record.archive ? "历史附件 · " : ""}{audioStatusLabel(record.status)}{record.textClearedAt ? " · 本机文字已清理" : ""} · {record.completedSegments}/{record.segments} 段 · {new Date(record.updatedAt).toLocaleString()}</button>)}
    {view && <section aria-label="音频转写结果" className="ai-audio-result"><p role="status">{audioStatusLabel(view.status)} · {view.segments.filter(segment => segment.status === "completed").length}/{view.segments.length} 段</p><small>请求：{view.requestId}</small>
      {view.error && <p className="ai-error">{view.error}</p>}{view.text && <pre>{view.text}</pre>}
      {view.nextOffset !== null && <button type="button" disabled={running || reading} onClick={() => void read(view.requestId, view.nextOffset!)}>继续读取转写文字</button>}
      {view.warnings.map(warning => <p className="ai-caption" key={warning}>{warning}</p>)}
    </section>}
    {error && <p className="ai-error" role="alert">{error}</p>}
  </details>;
}
