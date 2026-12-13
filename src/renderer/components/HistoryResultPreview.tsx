import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Film, Maximize2, PencilLine, Play, X } from "lucide-react";
import type { ConversationHistoryEntry } from "../../shared/contracts";
import { historyResultMediaKind, historyResultPlaybackUrl, historySourceLabel } from "../../shared/conversation-history";
import { HistoryPreview } from "./HistoryPreview";
import { DraftUpgradeButton } from "./DraftUpgradeButton";
import { historyDraftSource } from "../../shared/draft-upgrade";
import { ProductMediaPlayer } from "./ProductMediaPlayer";

const statusLabels = { completed: "已完成", running: "生成中", failed: "生成失败", unknown: "状态未知" };

/** A paused decoded frame is the cover when the platform provides no poster.
 * Never autoplay to obtain a thumbnail (or copy cross-origin pixels to canvas). */
function VideoFrame({ src, active, onError, onSize }: { src: string; active: boolean; onError: () => void; onSize?(width: number, height: number): void }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);
  const showCoverFrame = (video: HTMLVideoElement) => {
    if (active || video.readyState < 1) return;
    const time = Number.isFinite(video.duration) && video.duration > 0 ? Math.min(.1, video.duration / 2) : 0;
    if (Math.abs(video.currentTime - time) > .01) video.currentTime = time;
  };
  useEffect(() => {
    const video = ref.current!;
    return () => { video.pause(); video.removeAttribute("src"); video.load(); };
  }, [src]);
  useEffect(() => {
    const video = ref.current!;
    video.muted = true;
    if (active) void video.play().catch(() => {}); // Click-to-view remains available if autoplay is blocked.
    else { video.pause(); showCoverFrame(video); }
  }, [active, src]);
  return <video ref={ref} className={`history-cover-video${active ? " history-hover-video" : ""}`} src={src} muted loop playsInline preload="metadata"
    style={{ opacity: ready ? 1 : 0 }} onLoadedMetadata={event => { showCoverFrame(event.currentTarget); onSize?.(event.currentTarget.videoWidth, event.currentTarget.videoHeight); }}
    onLoadedData={event => { if (!event.currentTarget.seeking) setReady(true); }} onSeeked={() => setReady(true)}
    onError={onError} aria-hidden="true" />;
}

function LazyVideoCover({ src, active, onError, onSize }: { src: string; active: boolean; onError: () => void; onSize?(width: number, height: number): void }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!ref.current || typeof IntersectionObserver === "undefined") { setVisible(true); return; }
    // The horizontal history scroller clips intersections too. Release decoders
    // and requests when cards leave the viewport or the history is collapsed.
    const observer = new IntersectionObserver(entries => setVisible(entries.some(entry => entry.isIntersecting)));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return <span ref={ref} className="history-video-cover" aria-hidden="true"><Film size={24} />
    {(visible || active) && <VideoFrame key={src} src={src} active={active} onError={onError} onSize={onSize} />}
  </span>;
}

/** Library and studio share the same idle-frame decoding and visibility rules. */
export function LibraryVideoPreview(props: { src: string; poster?: string; active: boolean; onSize?(width: number, height: number): void }) {
  return <LibraryCover key={`${props.src}\n${props.poster}`} {...props} />;
}
function LibraryCover({ src, poster, active, onSize }: { src: string; poster?: string; active: boolean; onSize?(width: number, height: number): void }) {
  const [posterFailed, setPosterFailed] = useState(false), [failed, setFailed] = useState(false);
  const cover = poster && !posterFailed;
  return <span className="library-video-cover">
    {cover && <img src={poster} alt="生成视频封面" loading="lazy" onError={() => setPosterFailed(true)} />}
    {!failed && (!cover || active) && <LazyVideoCover src={src} active={active} onError={() => setFailed(true)} onSize={onSize} />}
    {!cover && failed && <small>封面暂不可用 · 点击查看</small>}
  </span>;
}

type CoverProps = {
  entry: ConversationHistoryEntry; active: boolean; onView: () => void; onFocus: () => void; onBlur: () => void;
};

export function HistoryResultCover(props: CoverProps) {
  // A refreshed URL or another record must never inherit stale poster/player
  // errors or display the previous record's decoded frame.
  return <ResultCover key={JSON.stringify([props.entry.outputUrl, props.entry.previewUrl, props.entry.mediaKind])} {...props} />;
}

function ResultCover({ entry, active, onView, onFocus, onBlur }: CoverProps) {
  const src = historyResultPlaybackUrl(entry), video = historyResultMediaKind(entry) === "video";
  const [failed, setFailed] = useState(false), [posterFailed, setPosterFailed] = useState(false);
  const poster = video && entry.previewUrl && !posterFailed ? entry.previewUrl : null;
  return <button type="button" className="conversation-history-cover" disabled={!src} onClick={onView} onFocus={onFocus} onBlur={onBlur}
    aria-label={entry.source.localJobId ? `查看${historySourceLabel(entry.source)}` : `查看生成记录 ${entry.eventId}`} title={src ? (video ? "悬停静音播放，点击放大查看" : "点击放大查看") : "此记录尚无可查看的生成结果"}>
    {video ? <>
      {poster && <img src={poster} alt="生成视频封面" loading="lazy" onError={() => setPosterFailed(true)} />}
      {src && !failed && (!poster || active) ? <LazyVideoCover src={src} active={active} onError={() => setFailed(true)} />
        : !poster && <span className="history-preview-unavailable"><Film size={24} />{failed && <small>封面暂不可用 · 点击查看</small>}</span>}
    </> : <HistoryPreview key={entry.previewUrl} urls={entry.previewUrl ? [entry.previewUrl] : src ? [src] : []} alt="生成缩略图" />}
    {src && <span className="history-view-hint">{video ? <Play size={14} /> : <Maximize2 size={14} />}<span>{failed ? "点击查看" : video ? "悬停播放 · 点击查看" : "点击查看"}</span></span>}
    <span className={`history-status ${entry.status}`}>{statusLabels[entry.status]}</span>
  </button>;
}

/** Native top-layer dialog: viewport-centered, keyboard-contained and portal-safe. */
export function HistoryResultViewer({ entry, projectId, disabled, onClose, onEdit }: {
  entry: ConversationHistoryEntry; projectId?: string; disabled?: boolean; onClose: () => void; onEdit: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null), closeButton = useRef<HTMLButtonElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  const src = historyResultPlaybackUrl(entry), isVideo = historyResultMediaKind(entry) === "video";
  useEffect(() => {
    const node = dialog.current!, player = video.current, trigger = document.activeElement;
    node.showModal(); closeButton.current?.focus({ preventScroll: true });
    void player?.play().catch(() => {});
    return () => {
      player?.pause();
      node.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);
  return createPortal(<dialog ref={dialog} className="history-result-viewer" aria-label="历史生成预览"
    onCancel={(event) => { event.preventDefault(); onClose(); }}
    onClick={(event) => {
      if (event.target !== event.currentTarget) return;
      const rect = event.currentTarget.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose();
    }}>
    <header><div><h2>生成预览</h2><span>{historySourceLabel(entry.source)} · {statusLabels[entry.status]}</span></div><div>
      <button type="button" className="button ghost" disabled={disabled || Boolean(entry.editUnavailableReason)} title={entry.editUnavailableReason || "回填草稿，不会生成"} onClick={onEdit}><PencilLine size={15} />重新编辑</button>
      <button ref={closeButton} type="button" className="icon-button" aria-label="关闭生成预览" onClick={onClose}><X size={20} /></button>
    </div></header>
    <div className="history-result-viewer-body"><div className="history-result-stage">
      {src && !failed ? isVideo ? <ProductMediaPlayer kind="video" ref={video} src={src} poster={entry.previewUrl ?? undefined} controls autoPlay playsInline preload="metadata" onError={() => setFailed(true)} />
        : <HistoryPreview key={src} urls={[src]} alt="生成图片" />
        : <p role="status">{failed ? "视频暂时无法播放，请刷新记录后重试。" : "此记录尚无可查看的生成结果。"}</p>}
    </div><aside><DraftUpgradeButton source={projectId ? historyDraftSource(projectId, entry) : null} /><h3>生成提示词</h3><p>{entry.prompt || "无提示词"}</p><h3>生成参数</h3><div className="history-result-settings">
      {[entry.settings.modelName, entry.settings.aspectRatio, entry.settings.duration === 0 ? "自适应时长" : entry.settings.duration ? `${entry.settings.duration} 秒` : "", entry.settings.resolution?.toUpperCase()].filter(Boolean).map((value, index) => <span key={index}>{value}</span>)}
    </div><small>预览不会提交生成或修改草稿。{entry.editUnavailableReason}</small></aside></div>
  </dialog>, document.body);
}
