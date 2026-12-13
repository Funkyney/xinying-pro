import { useCallback, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Maximize2, Minus, Plus, Scan, X } from "lucide-react";
import type { ImageViewSize } from "../image-view-transform";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "../liqui/ui/dialog";
import { ImageZoomCanvas, type ImageZoomCanvasHandle, type ImageZoomView } from "./ImageZoomCanvas";
import "./image-detail-viewer.css";

/** Read-only modal viewer. Uses the exact supplied pixels/URL; never
 * uploads, changes a plan, requests generation, or opens an external browser. */
export function ImageDetailViewer({ src, name, caption, onClose, actions, feedback }: {
  src: string; name: string; caption?: string; onClose(): void; actions?: ReactNode; feedback?: ReactNode;
}) {
  const closeButton = useRef<HTMLButtonElement>(null), canvas = useRef<ImageZoomCanvasHandle>(null), heading = useId();
  const closeRequested = useRef(false);
  const focusClose = useCallback((node: HTMLButtonElement | null) => {
    closeButton.current = node;
    // Preserve the original immediate focus handoff. A queued first-frame
    // focus would let a very fast Escape reach an underlying preview instead.
    node?.focus({ preventScroll: true });
  }, []);
  // Capture before the modal's own layout/focus effects run. Only this viewer
  // restores its original trigger; a close must not dismiss the parent preview.
  const [trigger] = useState(() => document.activeElement);
  const [pixels, setPixels] = useState<ImageViewSize | null>(null), [failed, setFailed] = useState(false);
  const [view, setView] = useState<ImageZoomView>({ scale: 1, minScale: .25, maxScale: 8, dragging: false });
  useLayoutEffect(() => {
    return () => {
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, [trigger]);
  const requestClose = () => {
    if (closeRequested.current) return;
    closeRequested.current = true; onClose();
  };
  const ready = Boolean(pixels) && !failed;
  return <Dialog open onOpenChange={open => { if (!open) requestClose(); }}>
    <DialogContent className="image-detail-viewer" aria-labelledby={heading} aria-describedby={undefined}
      initialFocus={closeButton} finalFocus={false} glass={{ radius: 18, blur: 2, frost: .55, refraction: 75, bezel: 24, contentClassName: "image-detail-glass-content" }}
    onKeyDownCapture={event => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); requestClose(); return; }
      if (event.altKey || event.ctrlKey || event.metaKey || !ready) return;
      if (["+", "=", "-", "0", "1", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
        event.preventDefault(); event.stopPropagation();
        if (event.key === "0") canvas.current?.fit();
        else if (event.key === "1") canvas.current?.actual();
        else if (event.key === "+" || event.key === "=") canvas.current?.zoomBy(1.25);
        else if (event.key === "-") canvas.current?.zoomBy(1 / 1.25);
        else canvas.current?.panBy(event.key === "ArrowLeft" ? 48 : event.key === "ArrowRight" ? -48 : 0, event.key === "ArrowUp" ? 48 : event.key === "ArrowDown" ? -48 : 0);
      }
    }}>
    <header className="image-detail-heading"><DialogTitle id={heading} title={name}>{name}</DialogTitle><div className="image-detail-tools" role="toolbar" aria-label="图片缩放工具">
      <button type="button" aria-label="缩小图片" disabled={!ready || view.scale <= view.minScale} onClick={() => canvas.current?.zoomBy(1 / 1.25)}><Minus size={17} /></button>
      <output aria-label="图片缩放比例">{ready ? `${Math.round(view.scale * 100)}%` : "—"}</output>
      <button type="button" aria-label="放大图片" disabled={!ready || view.scale >= view.maxScale} onClick={() => canvas.current?.zoomBy(1.25)}><Plus size={17} /></button>
      <button type="button" className="image-detail-fit" disabled={!ready} title="适应窗口（0）" onClick={() => canvas.current?.fit()}><Scan size={16} /><span>适应</span></button>
      <button type="button" disabled={!ready} title="实际像素（1）" aria-label="按一比一像素查看" onClick={() => canvas.current?.actual()}>1:1</button>
      {actions}<DialogClose ref={focusClose} type="button" aria-label="关闭大图查看" title="关闭（Esc）"><X size={20} /></DialogClose>
    </div></header>
    <div className="image-detail-stage" aria-label="图片细节画布" data-dragging={view.dragging}
      onDoubleClick={event => { if (ready) { event.preventDefault(); canvas.current?.toggleFit(); } }}>
      {!failed && <ImageZoomCanvas ref={canvas} src={src} name={name} onDimensions={setPixels} onError={() => setFailed(true)} onView={setView} />}
      {!ready && <p className="image-detail-state" role="status">{failed ? "图片暂时无法读取，请关闭后重试；未改用缩略图冒充原图。" : "正在读取图片…"}</p>}
    </div>
    {feedback && <div className="image-detail-feedback">{feedback}</div>}
    <footer className="image-detail-footer"><span>{caption}{ready ? `${caption ? " · " : ""}${pixels!.width} × ${pixels!.height}` : ""}</span><span>滚轮缩放 · 拖动平移 · 双击切换适应／1:1 · Esc 关闭</span></footer>
  </DialogContent></Dialog>;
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
