import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { PanelRightClose, X } from "lucide-react";

export interface AiDirectorTab { id: string; label: string; content: ReactNode; onClose?(): void }
/** Keep visited editing panes mounted; media panes stop through their active prop. */
export function AiDirectorDock({ tabs, active, onSelect, onCollapse }: { tabs: AiDirectorTab[]; active: string | null; onSelect(id: string): void; onCollapse(): void }) {
  const [visited, setVisited] = useState<string[]>(active ? [active] : []);
  if (active && !visited.includes(active)) setVisited([...visited, active]);
  const tablist = useRef<HTMLDivElement>(null);
  const focusAfterClose = useRef(false);
  useLayoutEffect(() => {
    if (!focusAfterClose.current) return;
    focusAfterClose.current = false;
    tablist.current?.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')?.focus();
  }, [active, tabs]);
  return <aside className="ai-director-dock" aria-label="导演工具与预览" hidden={!active} inert={!active}>
    <header className="ai-dock-heading"><div ref={tablist} role="tablist" aria-label="导演工作区标签" onKeyDown={event => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      const buttons = Array.from(tablist.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? []);
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement); if (index < 0) return;
      event.preventDefault();
      const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (index + (event.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length;
      onSelect(tabs[next].id); buttons[next].focus();
    }}>{tabs.map(tab => <div key={tab.id} className="ai-dock-tab" data-selected={active === tab.id}>
      <button type="button" role="tab" id={`director-tab-${tab.id}`} aria-selected={active === tab.id} aria-controls={`director-panel-${tab.id}`} tabIndex={active === tab.id ? 0 : -1} title={tab.label} onClick={() => onSelect(tab.id)}>{tab.label}</button>
      {tab.onClose && <button type="button" className="ai-dock-tab-close" aria-label={`关闭 ${tab.label}`} onClick={event => { event.stopPropagation(); focusAfterClose.current = true; tab.onClose?.(); }}><X size={12} /></button>}
    </div>)}</div><button type="button" className="ai-icon-button" title="收起右侧工作区" aria-label="收起右侧工作区" onClick={onCollapse}><PanelRightClose size={17} /></button></header>
    {tabs.map(tab => <div key={tab.id} id={`director-panel-${tab.id}`} role="tabpanel" aria-labelledby={`director-tab-${tab.id}`} hidden={active !== tab.id} inert={active !== tab.id} className="ai-dock-panel">{visited.includes(tab.id) || active === tab.id ? tab.content : null}</div>)}
  </aside>;
}
