import { Children, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { Group, Panel, Separator, type GroupImperativeHandle, type Layout, type LayoutChangedMeta } from "react-resizable-panels";
import { savedDirectorWidths } from "./DirectorResizeHandle";
import "./director-resizable-workspace.css";

const preferenceKey = "xinying:director-column-widths:v1";
const chatId = "director-chat-panel", dockId = "director-dock-panel";
const bounded = (value: number) => Math.max(25, Math.min(60, value));
const floatingDockDefault = () => document.documentElement.dataset.design === "floating" && window.innerWidth > 900
  ? window.innerWidth <= 1250 ? 30 : 28 : null;

export function directorDockPreference(container: HTMLElement | null): number {
  const saved = savedDirectorWidths() as Record<string, string>;
  const configured = Number.parseFloat(container?.style.getPropertyValue("--director-dock-width") || saved["--director-dock-width"] || "");
  if (Number.isFinite(configured) && configured >= 25 && configured <= 60) return configured;
  const computed = container ? getComputedStyle(container) : null;
  const explicit = Number.parseFloat(computed?.getPropertyValue("--director-dock-width") || "");
  if (Number.isFinite(explicit) && explicit >= 25 && explicit <= 60) return explicit;
  const floatingDefault = floatingDockDefault();
  if (floatingDefault !== null) return floatingDefault;
  // Preserve the current suite CSS fallback (30%, or 34% in its compact
  // desktop rule) rather than accidentally replacing it with the legacy 38%.
  const fallback = Number.parseFloat(computed?.getPropertyValue("--director-dock-track").match(/([\d.]+)%/)?.[1] || "");
  if (Number.isFinite(fallback) && fallback >= 25 && fallback <= 60) return fallback;
  return document.documentElement.dataset.shell === "suite" && window.innerWidth > 900 ? window.innerWidth <= 1250 ? 34 : 30 : 38;
}

export function saveDirectorDockPreference(container: HTMLElement, value: number): number {
  const dock = bounded(value);
  container.style.setProperty("--director-dock-width", `${dock}%`);
  const saved = savedDirectorWidths() as Record<string, string>;
  const history = Number.parseFloat(container.style.getPropertyValue("--director-history-width") || saved["--director-history-width"] || "") || 208;
  try { localStorage.setItem(preferenceKey, JSON.stringify({ history, dock })); }
  catch { /* A layout preference must never block chat, editing or resizing. */ }
  return dock;
}

/** Real panels own pointer/keyboard geometry; original chat and dock children
 * stay mounted in stable slots across closing, resizing and drawer breakpoints.
 * No conversation, media, draft, generation or backend state is owned here. */
export function DirectorResizableWorkspace({ container, dockOpen, children }: {
  container: RefObject<HTMLDivElement | null>; dockOpen: boolean; children: ReactNode;
}) {
  const [chat, dock] = Children.toArray(children);
  const group = useRef<GroupImperativeHandle>(null), element = useRef<HTMLDivElement>(null);
  const preferredDock = useRef<number | null>(null);
  const [geometry, setGeometry] = useState(() => ({ width: 0, workspace: 0, viewport: window.innerWidth }));
  const overlay = geometry.viewport <= 780;
  const resizable = geometry.viewport > 1190 && dockOpen;
  const suite = document.documentElement.dataset.shell === "suite";
  const compact = geometry.viewport <= 1250;
  const chatMinimum = suite ? compact ? 300 : 320 : compact ? 330 : 360;
  const dockMinimum = suite ? compact ? 270 : 280 : 320;
  const ratio = geometry.width > 0 && geometry.workspace > 0 ? geometry.workspace / geometry.width : 1;
  const [initial] = useState(() => directorDockPreference(container.current));
  const visibleDock = dockOpen && !overlay;
  const defaultLayout = useMemo(() => ({ [chatId]: visibleDock ? 100 - initial : 100, [dockId]: visibleDock ? initial : 0 }), [initial, visibleDock]);
  const maxDock = visibleDock ? Math.max(0, Math.min(60 * ratio, geometry.width > 0 ? 100 - Math.min(chatMinimum, geometry.width * .6) / geometry.width * 100 : 60)) : 0;
  const minDock = visibleDock ? Math.min(maxDock, Math.max(25 * ratio, geometry.width > 0 ? dockMinimum / geometry.width * 100 : 25)) : 0;

  useLayoutEffect(() => {
    const node = element.current;
    // A parent host ref can attach after a child's layout effect. The actual
    // existing workspace DOM is already present; observe it without remounting.
    const workspace = container.current ?? node?.closest<HTMLDivElement>(".ai-workspace");
    if (!node || !workspace) return;
    const measure = () => {
      const width = node.getBoundingClientRect().width, total = workspace.getBoundingClientRect().width, viewport = window.innerWidth;
      setGeometry(current => current.width === width && current.workspace === total && current.viewport === viewport ? current : { width, workspace: total, viewport });
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(node); observer?.observe(workspace);
    window.addEventListener("resize", measure);
    return () => { observer?.disconnect(); window.removeEventListener("resize", measure); };
  }, [container]);

  useLayoutEffect(() => {
    preferredDock.current ??= directorDockPreference(container.current);
    const percent = visibleDock ? Math.min(99, preferredDock.current * ratio) : 0;
    group.current?.setLayout({ [chatId]: 100 - percent, [dockId]: percent });
  }, [container, visibleDock, ratio, geometry.width, minDock, maxDock]);

  const persistLayout = (layout: Layout, meta: LayoutChangedMeta) => {
    if (!meta.isUserInteraction || !resizable || !container.current) return;
    const requested = meta.requestedLayout?.[dockId] ?? layout[dockId];
    if (!Number.isFinite(requested)) return;
    preferredDock.current = saveDirectorDockPreference(container.current, requested / ratio);
  };

  return <Group id="director-chat-dock-layout" className="director-resizable-workspace" orientation="horizontal" elementRef={element} groupRef={group}
    disabled={!resizable} resizePreviewMode="panel" resizeTargetMinimumSize={{ fine: 10, coarse: 20 }}
    defaultLayout={defaultLayout}
    onLayoutChanged={persistLayout} style={{ overflow: "visible", position: "relative" }} data-director-overlay={overlay || undefined} data-director-dock-open={dockOpen}>
    <Panel id={chatId} data-director-panel="chat" className="director-resizable-chat" minSize={visibleDock ? `${Math.min(chatMinimum, geometry.width > 0 ? geometry.width * .6 : chatMinimum)}px` : "0%"} style={{ height: "100%", overflow: "hidden" }}>
      {chat}
    </Panel>
    <Separator id="director-chat-dock-separator" className="director-panels-separator" disabled={!resizable} disableDoubleClick
      aria-label="调整右侧窗口宽度" title="拖动调整宽度；方向键微调，Home 恢复默认" style={{ width: visibleDock ? 12 : 0 }}
      onKeyDownCapture={event => {
        if (event.key !== "Home" || !resizable || !container.current) return;
        event.preventDefault(); event.stopPropagation();
        preferredDock.current = saveDirectorDockPreference(container.current, floatingDockDefault() ?? 38);
        const percent = preferredDock.current * ratio;
        group.current?.setLayout({ [chatId]: 100 - percent, [dockId]: percent });
      }} />
    <Panel id={dockId} data-director-panel="dock" className="director-resizable-dock" minSize={`${minDock}%`} maxSize={`${maxDock}%`}
      style={{ height: "100%", overflow: "hidden", ...(overlay && dockOpen ? { position: "absolute", inset: 0, width: "100%", zIndex: 10 } : {}) }}>
      {dock}
    </Panel>
  </Group>;
}
