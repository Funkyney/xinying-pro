import { useRef, useState, type CSSProperties, type RefObject } from "react";

const key = "xinying:director-column-widths:v1";
export function savedDirectorWidths(): CSSProperties {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "{}");
    return { ...(Number.isFinite(value.history) && value.history >= 180 && value.history <= 320 ? { "--director-history-width": `${value.history}px` } : {}),
      ...(Number.isFinite(value.dock) && value.dock >= 25 && value.dock <= 60 ? { "--director-dock-width": `${value.dock}%` } : {}) } as CSSProperties;
  } catch { return {}; }
}
export function DirectorResizeHandle({ side, container }: { side: "history" | "dock"; container: RefObject<HTMLDivElement | null> }) {
  const drag = useRef<number | null>(null);
  const [value, setValue] = useState(() => Number.parseFloat((savedDirectorWidths() as Record<string, string>)[side === "history" ? "--director-history-width" : "--director-dock-width"]) || (side === "history" ? 208 : 38));
  const update = (value: number) => {
    const node = container.current; if (!node) return;
    const width = node.getBoundingClientRect().width;
    const history = node.dataset.historyCollapsed === "true" ? 0 : Number.parseFloat(getComputedStyle(node).getPropertyValue("--director-history-width")) || 208;
    const dock = node.querySelector<HTMLElement>(".ai-director-dock:not([hidden])")?.getBoundingClientRect().width ?? 0;
    const next = side === "history" ? Math.max(180, Math.min(320, width - dock - 352, value))
      : Math.max(25, Math.min(60, (width - history - 352) / width * 100, value));
    node.style.setProperty(side === "history" ? "--director-history-width" : "--director-dock-width", `${next}${side === "history" ? "px" : "%"}`);
    setValue(Math.round(next));
    return next;
  };
  const save = () => {
    const node = container.current; if (!node) return;
    try { localStorage.setItem(key, JSON.stringify({ history: Number.parseFloat(node.style.getPropertyValue("--director-history-width")) || 208,
      dock: Number.parseFloat(node.style.getPropertyValue("--director-dock-width")) || 38 })); } catch { /* Layout persistence must never block editing. */ }
  };
  return <div className={`director-column-resizer director-resize-${side}`} role="separator" tabIndex={0} aria-orientation="vertical"
    aria-valuenow={value} aria-valuemin={side === "history" ? 180 : 25} aria-valuemax={side === "history" ? 320 : 60}
    aria-label={side === "history" ? "调整会话列表宽度" : "调整右侧窗口宽度"} title="拖动调整宽度；方向键微调，Home 恢复默认"
    onPointerDown={event => { if (!event.isPrimary || event.button !== 0 || drag.current !== null) return; event.preventDefault(); drag.current = event.pointerId; event.currentTarget.setPointerCapture(event.pointerId); }}
    onPointerMove={event => { if (drag.current !== event.pointerId || !container.current) return; const bounds = container.current.getBoundingClientRect();
      update(side === "history" ? event.clientX - bounds.left : (bounds.right - event.clientX) / bounds.width * 100); }}
    onPointerUp={event => { if (drag.current !== event.pointerId) return; drag.current = null; save(); event.currentTarget.releasePointerCapture(event.pointerId); }}
    onPointerCancel={() => { drag.current = null; save(); }} onLostPointerCapture={() => { drag.current = null; save(); }}
    onKeyDown={event => { if (!["ArrowLeft", "ArrowRight", "Home"].includes(event.key) || !container.current) return; event.preventDefault();
      const name = side === "history" ? "--director-history-width" : "--director-dock-width";
      const current = Number.parseFloat(getComputedStyle(container.current).getPropertyValue(name)) || (side === "history" ? 208 : 38);
      update(event.key === "Home" ? (side === "history" ? 208 : 38) : current + (event.key === "ArrowRight" ? 1 : -1) * (side === "history" ? 16 : -2)); save(); }} />;
}
