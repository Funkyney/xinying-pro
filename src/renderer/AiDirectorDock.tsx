import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { PanelRightClose, X } from "lucide-react";
import { ProductButton, ProductGlassBackdrop } from "./liqui/ProductControls";
import { Tabs, TabsList, TabsTab, TabsIndicator } from "./liqui/ui/tabs";

export interface AiDirectorTab { id: string; label: string; content: ReactNode; onClose?(): void }
/** Keep visited editing panes mounted; media panes stop through their active prop. */
export function AiDirectorDock({ tabs, active, onSelect, onCollapse }: { tabs: AiDirectorTab[]; active: string | null; onSelect(id: string): void; onCollapse(): void }) {
  const [visited, setVisited] = useState<string[]>(active ? [active] : []);
  if (active && !visited.includes(active)) setVisited([...visited, active]);
  const tablist = useRef<HTMLDivElement>(null);
  const focusAfterClose = useRef(false);
  const arrowActivation = useRef(false);
  const floating = document.documentElement.dataset.design === "floating";
  const order = ["plan", "media", "files", "notes"];
  const displayTabs = floating ? tabs.map((tab, index) => ({ tab, index })).sort((a, b) => {
    const left = order.indexOf(a.tab.id), right = order.indexOf(b.tab.id);
    return (left < 0 ? order.length : left) - (right < 0 ? order.length : right) || a.index - b.index;
  }).map(({ tab }) => tab) : tabs;
  const displayLabel = (tab: AiDirectorTab) => floating ? tab.id === "plan" ? tab.label.includes("已更新") ? "方案 · 已更新" : "方案" : tab.id === "files" ? "文件" : tab.label : tab.label;
  useLayoutEffect(() => {
    if (!focusAfterClose.current) return;
    focusAfterClose.current = false;
    tablist.current?.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')?.focus();
  }, [active, tabs]);
  return <aside className="ai-director-dock" aria-label="导演工具与预览" hidden={!active} inert={!active}>
    {floating && <ProductGlassBackdrop radius={24} frost={.72} className="floating-inspector-glass" />}
    <Tabs className="product-dock-tabs" value={active} onValueChange={(value, details) => {
      if (details.event.type === "focusin" || details.event.type === "focus") {
        if (!arrowActivation.current) { details.cancel(); return; }
        arrowActivation.current = false;
      }
      if (typeof value === "string") onSelect(value);
    }}>
    <header className="ai-dock-heading"><TabsList ref={tablist} className="product-dock-tablist" aria-label="导演工作区标签" activateOnFocus
      onKeyDownCapture={event => { arrowActivation.current = ["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key); }}
      onKeyUpCapture={() => { arrowActivation.current = false; }}
      onBlurCapture={event => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) arrowActivation.current = false; }}
      onPointerDownCapture={() => { arrowActivation.current = false; }}>{displayTabs.map(tab => <div key={tab.id} className="ai-dock-tab" data-selected={active === tab.id}>
      <TabsTab type="button" value={tab.id} id={`director-tab-${tab.id}`} aria-controls={`director-panel-${tab.id}`} title={tab.label} onClick={() => { if (active === tab.id) onSelect(tab.id); }}>{displayLabel(tab)}</TabsTab>
      {tab.onClose && <ProductButton type="button" className="ai-dock-tab-close" aria-label={`关闭 ${tab.label}`} onClick={event => { event.stopPropagation(); focusAfterClose.current = true; tab.onClose?.(); }}><X size={12} /></ProductButton>}
    </div>)}<TabsIndicator className="product-dock-indicator" /></TabsList><ProductButton type="button" className="ai-icon-button" title="收起右侧工作区" aria-label="收起右侧工作区" onClick={onCollapse}><PanelRightClose size={17} /></ProductButton></header>
    </Tabs>
    {tabs.map(tab => <div key={tab.id} id={`director-panel-${tab.id}`} role="tabpanel" aria-labelledby={`director-tab-${tab.id}`} hidden={active !== tab.id} inert={active !== tab.id} className="ai-dock-panel">{visited.includes(tab.id) || active === tab.id ? tab.content : null}</div>)}
  </aside>;
}
