import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Maximize2, Minus, Plus, Scan, X } from "lucide-react";
import { boundImageView, imageFitScale, zoomImageView, type ImageViewSize, type ImageViewTransform } from "../image-view-transform";
import "./image-detail-viewer.css";

/** Read-only, top-layer viewer. Uses the exact supplied pixels/URL; never
 * uploads, changes a plan, requests generation, or opens an external browser. */
export function ImageDetailViewer({ src, name, caption, onClose, actions, feedback }: {
  src: string; name: string; caption?: string; onClose(): void; actions?: ReactNode; feedback?: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null), stage = useRef<HTMLDivElement>(null), heading = useId();
  const [pixels, setPixels] = useState<ImageViewSize | null>(null), [failed, setFailed] = useState(false);
  const size = useRef<ImageViewSize>({ width: 0, height: 0 }), image = useRef<ImageViewSize | null>(null);
  const current = useRef<ImageViewTransform>({ scale: 1, x: 0, y: 0 });
  const [view, setView] = useState(current.current), [dragging, setDragging] = useState(false);
  const fitMode = useRef(true), drag = useRef<{ id: number; x: number; y: number; view: ImageViewTransform } | null>(null);
  const apply = (next: ImageViewTransform) => { current.current = next; setView(next); };
  const fit = () => {
    if (!image.current) return;
    fitMode.current = true; apply({ scale: imageFitScale(image.current, size.current), x: 0, y: 0 });
  };
  const zoom = (scale: number, anchor = { x: 0, y: 0 }) => {
    if (!image.current) return;
    fitMode.current = false; apply(zoomImageView(current.current, scale, anchor, image.current, size.current));
  };
  useLayoutEffect(() => {
    const node = dialog.current!, trigger = document.activeElement;
    node.showModal(); node.querySelector<HTMLButtonElement>('[aria-label="关闭大图查看"]')?.focus({ preventScroll: true });
    return () => {
      node.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);
  useLayoutEffect(() => {
    const node = stage.current!;
    const measure = () => {
      size.current = { width: node.clientWidth, height: node.clientHeight };
      if (image.current) {
        if (fitMode.current) fit();
        else apply(boundImageView(current.current, image.current, size.current));
      }
    };
    measure(); const observer = new ResizeObserver(measure); observer.observe(node);
    // React wheel handlers are passive in Chromium; this must prevent the
    // underlying chat/dock scrolling and browser page-zoom on a trackpad.
    const wheel = (event: WheelEvent) => {
      event.preventDefault(); event.stopPropagation();
      if (!image.current || drag.current) return;
      const rect = node.getBoundingClientRect(), unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? size.current.height : 1;
      const delta = Math.max(-100, Math.min(100, event.deltaY * unit));
      zoom(current.current.scale * Math.exp(-delta * .003), { x: event.clientX - rect.left - rect.width / 2, y: event.clientY - rect.top - rect.height / 2 });
    };
    node.addEventListener("wheel", wheel, { passive: false });
    return () => { observer.disconnect(); node.removeEventListener("wheel", wheel); };
  }, []);
  const stopDrag = (id: number, node: HTMLDivElement) => {
    if (drag.current?.id !== id) return;
    drag.current = null; setDragging(false); if (node.hasPointerCapture(id)) node.releasePointerCapture(id);
  };
  const ready = Boolean(pixels) && !failed;
  return createPortal(<dialog ref={dialog} className="image-detail-viewer" aria-labelledby={heading}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); onClose(); }}
    onKeyDownCapture={event => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); return; }
      if (event.altKey || event.ctrlKey || event.metaKey || !ready) return;
      if (["+", "=", "-", "0", "1", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
        event.preventDefault(); event.stopPropagation();
        if (event.key === "0") fit();
        else if (event.key === "1") zoom(1);
        else if (event.key === "+" || event.key === "=") zoom(current.current.scale * 1.25);
        else if (event.key === "-") zoom(current.current.scale / 1.25);
        else {
          fitMode.current = false;
          apply(boundImageView({ ...current.current, x: current.current.x + (event.key === "ArrowLeft" ? 48 : event.key === "ArrowRight" ? -48 : 0), y: current.current.y + (event.key === "ArrowUp" ? 48 : event.key === "ArrowDown" ? -48 : 0) }, image.current!, size.current));
        }
      }
    }} onClick={event => {
      if (event.target !== event.currentTarget) return;
      const rect = event.currentTarget.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose();
    }}>
    <header className="image-detail-heading"><h2 id={heading} title={name}>{name}</h2><div className="image-detail-tools" role="toolbar" aria-label="图片缩放工具">
      <button type="button" aria-label="缩小图片" disabled={!ready || view.scale <= (pixels ? imageFitScale(pixels, size.current) / 4 : 0)} onClick={() => zoom(current.current.scale / 1.25)}><Minus size={17} /></button>
      <output aria-label="图片缩放比例">{ready ? `${Math.round(view.scale * 100)}%` : "—"}</output>
      <button type="button" aria-label="放大图片" disabled={!ready || view.scale >= 8} onClick={() => zoom(current.current.scale * 1.25)}><Plus size={17} /></button>
      <button type="button" className="image-detail-fit" disabled={!ready} title="适应窗口（0）" onClick={fit}><Scan size={16} /><span>适应</span></button>
      <button type="button" disabled={!ready} title="实际像素（1）" aria-label="按一比一像素查看" onClick={() => zoom(1)}>1:1</button>
      {actions}<button type="button" aria-label="关闭大图查看" title="关闭（Esc）" onClick={onClose}><X size={20} /></button>
    </div></header>
    <div ref={stage} className="image-detail-stage" aria-label="图片细节画布" data-dragging={dragging}
      onDoubleClick={event => { if (ready) { event.preventDefault(); if (Math.abs(current.current.scale - imageFitScale(image.current!, size.current)) < .00001) zoom(1); else fit(); } }}
      onPointerDown={event => {
        if (!ready || event.button !== 0 || !event.isPrimary || drag.current) return;
        event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, view: current.current }; setDragging(true);
      }} onPointerMove={event => {
        const from = drag.current; if (!from || from.id !== event.pointerId || !image.current) return;
        fitMode.current = false;
        apply(boundImageView({ ...from.view, x: from.view.x + event.clientX - from.x, y: from.view.y + event.clientY - from.y }, image.current, size.current));
      }} onPointerUp={event => stopDrag(event.pointerId, event.currentTarget)} onPointerCancel={event => stopDrag(event.pointerId, event.currentTarget)}
      onLostPointerCapture={() => { drag.current = null; setDragging(false); }}>
      {!failed && <img src={src} alt={name} referrerPolicy="no-referrer" draggable={false} className="image-detail-pixels"
        style={{ visibility: ready ? "visible" : "hidden", width: pixels?.width, height: pixels?.height, transform: `translate(-50%, -50%) translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}
        onLoad={event => {
          const next = { width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight };
          if (!next.width || !next.height) { setFailed(true); return; }
          image.current = next; setPixels(next); fit();
        }} onError={() => setFailed(true)} />}
      {!ready && <p className="image-detail-state" role="status">{failed ? "图片暂时无法读取，请关闭后重试；未改用缩略图冒充原图。" : "正在读取图片…"}</p>}
    </div>
    {feedback && <div className="image-detail-feedback">{feedback}</div>}
    <footer className="image-detail-footer"><span>{caption}{ready ? `${caption ? " · " : ""}${pixels!.width} × ${pixels!.height}` : ""}</span><span>滚轮缩放 · 拖动平移 · 双击切换适应／1:1 · Esc 关闭</span></footer>
  </dialog>, document.body);
}

/** Expands only on explicit click. Existing analysis previews stay labelled as
 * previews; magnifying them does not pretend to recover original pixels. */
export function ImageDetailPreview({ src, name, caption, onLoad }: { src: string; name: string; caption?: string; onLoad?(): void }) {
  const [open, setOpen] = useState<string | null>(null);
  useLayoutEffect(() => setOpen(null), [src, name]);
  return <><button type="button" className="image-detail-trigger" aria-label={`放大查看 ${name}`} title="点击放大 · 滚轮查看细节" onClick={() => setOpen(src)}>
    <img src={src} alt={name} draggable={false} onLoad={onLoad} /><Maximize2 size={17} className="image-detail-hint" />
  </button>{open === src && <ImageDetailViewer key={src} src={src} name={name} caption={caption} onClose={() => setOpen(null)} />}</>;
}
