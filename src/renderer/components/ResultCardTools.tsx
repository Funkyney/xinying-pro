import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Settings2 } from "lucide-react";
import { useDismissableDetails } from "../hooks/use-dismissable-details";

interface MenuRect { left: number; right: number; top: number; bottom: number }

/** Pure display geometry: fit the actual scroll viewport and flip above when
 * its lower side cannot contain the menu. Never changes selection or actions. */
export function placeResultCardMenu(anchor: MenuRect, menu: { width: number; height: number }, viewport: { width: number; height: number }, surface?: MenuRect) {
  const edge = 8, gap = 8;
  const outer = { left: Math.min(edge, viewport.width / 2), top: Math.min(edge, viewport.height / 2), right: Math.max(edge, viewport.width - edge), bottom: Math.max(edge, viewport.height - edge) };
  const intersection = surface && { left: Math.max(outer.left, surface.left + edge), top: Math.max(outer.top, surface.top + edge), right: Math.min(outer.right, surface.right - edge), bottom: Math.min(outer.bottom, surface.bottom - edge) };
  const bounds = intersection && intersection.right > intersection.left && intersection.bottom > intersection.top ? intersection : outer;
  const width = Math.min(menu.width, bounds.right - bounds.left);
  const belowStart = Math.max(bounds.top, Math.min(bounds.bottom, anchor.bottom + gap));
  const aboveEnd = Math.max(bounds.top, Math.min(bounds.bottom, anchor.top - gap));
  const below = bounds.bottom - belowStart, above = aboveEnd - bounds.top;
  const desiredHeight = Math.min(320, menu.height);
  const upward = desiredHeight > below && above > below;
  const maxHeight = Math.max(1, Math.min(320, upward ? above : below));
  const height = Math.min(desiredHeight, maxHeight);
  return {
    left: Math.max(bounds.left, Math.min(bounds.right - width, anchor.right + 36 - width)),
    top: Math.max(bounds.top, Math.min(bounds.bottom - height, upward ? aboveEnd - height : belowStart)),
    maxWidth: Math.max(1, bounds.right - bounds.left), maxHeight, side: upward ? "top" : "bottom",
  };
}

/** Keep the original disclosure DOM, action state and keyboard tab order. The
 * native manual popover escapes scroll clipping without moving/remounting its
 * children; existing outside/Escape/focus dismissal continues to own details. */
export function ResultCardTools({ children }: { children: ReactNode }) {
  const floating = document.documentElement.dataset.design === "floating";
  const [open, setOpen] = useState(!floating);
  const host = useRef<HTMLDetailsElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useDismissableDetails(host, floating);
  useLayoutEffect(() => {
    if (!floating || !open || !host.current || !panel.current) return;
    const disclosure = host.current, surface = panel.current;
    const boundary = disclosure.closest<HTMLElement>(".page-content");
    // Electron's bundled Chromium supports the native top layer on Win/Mac.
    // Fixed-position geometry remains usable in older non-Electron browsers.
    try { surface.showPopover?.(); } catch { /* A disappearing disclosure may already have closed its popover. */ }
    let frame = 0;
    const place = () => {
      frame = 0;
      if (!disclosure.open || !surface.isConnected) return;
      const bounds = boundary?.getBoundingClientRect();
      // Measure without a previous side's shorter height constraining the next
      // placement after scrolling or a nested upgrade menu changes its size.
      surface.style.maxWidth = `${Math.max(1, Math.min(window.innerWidth, bounds?.width || window.innerWidth) - 16)}px`;
      surface.style.maxHeight = `${Math.max(1, Math.min(320, window.innerHeight - 16))}px`;
      const box = surface.getBoundingClientRect();
      const anchor = disclosure.querySelector("summary")?.getBoundingClientRect() ?? disclosure.getBoundingClientRect();
      const placement = placeResultCardMenu(anchor, { width: box.width, height: Math.max(box.height, surface.scrollHeight) }, { width: window.innerWidth, height: window.innerHeight }, bounds);
      Object.assign(surface.style, { left: `${placement.left}px`, top: `${placement.top}px`, maxWidth: `${placement.maxWidth}px`, maxHeight: `${placement.maxHeight}px` });
      surface.dataset.side = placement.side;
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(place); };
    place();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    observer?.observe(surface);
    if (boundary) observer?.observe(boundary);
    window.addEventListener("resize", schedule);
    document.addEventListener("scroll", schedule, true);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      try { surface.hidePopover?.(); } catch { /* Native details may have hidden it first. */ }
      observer?.disconnect();
      window.removeEventListener("resize", schedule);
      document.removeEventListener("scroll", schedule, true);
    };
  }, [floating, open]);
  return <details ref={host} className="floating-result-card-tools" data-drag-select-ignore="" open={!floating || undefined}
    onToggle={event => setOpen(event.currentTarget.open)} onClick={event => event.stopPropagation()}>
    <summary hidden={!floating} aria-label="素材操作与完整提示词"><Settings2 size={16} /></summary>
    <div ref={panel} className="floating-result-card-menu" popover={floating ? "manual" : undefined}>{children}</div>
  </details>;
}
