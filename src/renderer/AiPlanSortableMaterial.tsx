import { useRef, type ReactNode } from "react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";

export function AiPlanSortableMaterial({ id, index, disabled, keyboardDisabled, onMove, onPreview, previewDisabled, thumbnail, children }: {
  id: string; index: number; disabled: boolean; keyboardDisabled: boolean; onMove(delta: number): void;
  onPreview(): void; previewDisabled: boolean; thumbnail: ReactNode; children(handle: ReactNode): ReactNode;
}) {
  // The thumbnail is the activator; overlay actions are siblings, not nested
  // controls. Stable keys are never derived from paths (duplicates are valid).
  const sortable = useSortable({ id, disabled, transition: null });
  const press = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const dragged = useRef(false);
  if (sortable.isDragging) dragged.current = true;
  const handle = <button ref={sortable.setActivatorNodeRef} type="button" className="ai-plan-thumbnail"
    {...sortable.attributes} {...sortable.listeners} disabled={disabled}
    aria-label={`预览素材${index + 1}`} aria-keyshortcuts="ArrowLeft ArrowRight" title="点击查看 · 拖动排序；左右方向键也可排序"
    onPointerDown={event => { dragged.current = false; press.current = { x: event.clientX, y: event.clientY, moved: false }; sortable.listeners?.onPointerDown?.(event); }}
    onPointerMove={event => { const start = press.current; if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) >= 8) start.moved = true; }}
    onPointerCancel={() => { if (press.current) press.current.moved = true; }}
    onClick={event => {
      const moved = press.current?.moved; press.current = null;
      if (moved || dragged.current || sortable.isDragging || keyboardDisabled || previewDisabled) { event.preventDefault(); return; }
      onPreview();
    }}
    onKeyDown={event => {
      if (event.key === "Enter" || event.key === " ") { dragged.current = false; press.current = null; }
      if (disabled || keyboardDisabled || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
      // Direct keyboard ordering avoids KeyboardSensor's scroll-first/drop
      // ambiguity in the nested plan tray. Stable row keys preserve focus.
      event.preventDefault(); event.stopPropagation(); onMove(event.key === "ArrowUp" || event.key === "ArrowLeft" ? -1 : 1);
    }}>
    {thumbnail}
  </button>;
  return <li ref={sortable.setNodeRef} className={sortable.isDragging ? "ai-plan-material-dragging" : undefined}
    style={{ transform: CSS.Transform.toString(sortable.transform), position: "relative", zIndex: sortable.isDragging ? 2 : undefined }}>
    {children(handle)}
  </li>;
}
