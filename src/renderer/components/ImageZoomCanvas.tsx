import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { TransformComponent, TransformWrapper, type ReactZoomPanPinchContentRef } from "react-zoom-pan-pinch";
import { imageFitScale, type ImageViewSize } from "../image-view-transform";

export interface ImageZoomView { scale: number; minScale: number; maxScale: number; dragging: boolean }
export interface ImageZoomCanvasHandle { fit(): void; actual(): void; zoomBy(factor: number): void; panBy(x: number, y: number): void; toggleFit(): void }

/** The selected open-source engine owns every pixel transform, bounds, wheel,
 * pinch and pan. Consumers retain the original source and window/actions. */
export const ImageZoomCanvas = forwardRef<ImageZoomCanvasHandle, {
  src: string; name: string; onDimensions(size: ImageViewSize): void; onError(): void; onView(view: ImageZoomView): void;
}>(function ImageZoomCanvas({ src, name, onDimensions, onError, onView }, forwardedRef) {
  const host = useRef<HTMLDivElement>(null), engine = useRef<ReactZoomPanPinchContentRef>(null);
  const dimensions = useRef<ImageViewSize | null>(null), viewport = useRef<ImageViewSize>({ width: 0, height: 0 });
  const fitMode = useRef(true), dragging = useRef(false), fitScale = useRef(1);
  const [pixels, setPixels] = useState<ImageViewSize | null>(null), [minimum, setMinimum] = useState(.0001);
  const callbacks = useRef({ onDimensions, onError, onView }); callbacks.current = { onDimensions, onError, onView };
  const publish = () => callbacks.current.onView({ scale: engine.current?.state.scale ?? fitScale.current, minScale: fitScale.current / 4, maxScale: 8, dragging: dragging.current });
  const measure = () => {
    const node = host.current;
    if (!node) return;
    viewport.current = { width: node.clientWidth, height: node.clientHeight };
    if (dimensions.current) {
      fitScale.current = imageFitScale(dimensions.current, viewport.current);
      setMinimum(fitScale.current / 4);
    }
  };
  const fit = () => {
    fitMode.current = true; measure();
    if (dimensions.current && engine.current?.instance.isInitialized) void engine.current.centerView(fitScale.current, 0);
    publish();
  };
  const actual = () => { fitMode.current = false; if (dimensions.current) void engine.current?.centerView(1, 0); };
  const zoomBy = (factor: number) => {
    const api = engine.current, node = host.current;
    if (!api || !node || !dimensions.current) return;
    fitMode.current = false;
    const rect = node.getBoundingClientRect();
    void api.zoomToPoint(api.state.scale * factor, rect.left + rect.width / 2, rect.top + rect.height / 2, 0);
  };
  useImperativeHandle(forwardedRef, () => ({ fit, actual, zoomBy,
    panBy(x, y) { fitMode.current = false; if (dimensions.current) void engine.current?.panBy(x, y, 0); },
    toggleFit() { if (Math.abs((engine.current?.state.scale ?? 1) - fitScale.current) < .00001) actual(); else fit(); },
  }));
  useLayoutEffect(() => {
    measure();
    const resize = () => { measure(); if (fitMode.current) fit(); else publish(); };
    if (typeof ResizeObserver === "undefined") { window.addEventListener("resize", resize); return () => window.removeEventListener("resize", resize); }
    const observer = new ResizeObserver(resize); observer.observe(host.current!);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => { if (pixels) fit(); }, [pixels]);

  return <div ref={host} className="image-zoom-engine" data-zoom-engine="react-zoom-pan-pinch">
    <TransformWrapper key={src} ref={engine} minScale={minimum} maxScale={8} limitToBounds centerZoomedOut smooth={false}
      wheel={{ step: .1 }} panning={{ velocityDisabled: true, suppressClickAfterPan: true }} pinch={{ allowPanning: true }}
      doubleClick={{ disabled: true }} keyboard={{ disabled: true }} zoomAnimation={{ disabled: true }}
      autoAlignment={{ animationTime: 0, velocityAlignmentTime: 0 }} velocityAnimation={{ disabled: true }}
      onInit={() => { if (dimensions.current) fit(); }} onTransform={(_ref, state) => callbacks.current.onView({ ...state, minScale: fitScale.current / 4, maxScale: 8, dragging: dragging.current })}
      onWheelStart={() => { fitMode.current = false; }} onPinchStart={() => { fitMode.current = false; }}
      onPanningStart={() => { fitMode.current = false; dragging.current = true; publish(); }} onPanningStop={() => { dragging.current = false; publish(); }}>
      <TransformComponent wrapperClass="image-zoom-viewport" contentClass="image-zoom-content" wrapperStyle={{ width: "100%", height: "100%" }}
        contentStyle={{ width: pixels?.width, height: pixels?.height }}>
        <img src={src} alt={name} referrerPolicy="no-referrer" draggable={false} className="image-detail-pixels"
          style={{ visibility: pixels ? "visible" : "hidden", width: pixels?.width, height: pixels?.height }}
          onLoad={event => {
            const next = { width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight };
            if (!next.width || !next.height) { callbacks.current.onError(); return; }
            dimensions.current = next; setPixels(next); callbacks.current.onDimensions(next);
          }} onError={() => callbacks.current.onError()} />
      </TransformComponent>
    </TransformWrapper>
  </div>;
});
