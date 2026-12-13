import { createContext, useContext, useId, useState, type ReactNode } from "react";
import { FileText, Images, SlidersHorizontal } from "lucide-react";
import { ProductGlassBackdrop } from "./liqui/ProductControls";
import { Tabs, TabsIndicator, TabsList, TabsTab } from "./liqui/ui/tabs";

type StudioSection = "prompt" | "materials" | "parameters";
const DockSection = createContext<{ value: StudioSection; id: string; layout: "tabs" | "manual" }>({ value: "prompt", id: "studio-editor", layout: "tabs" });
const sections = [
  { value: "prompt", label: "提示词", Icon: FileText },
  { value: "materials", label: "参考素材", Icon: Images },
  { value: "parameters", label: "生成参数", Icon: SlidersHorizontal },
] as const;

/** Presentation only. Every supplied editor stays mounted, with the original
 * controlled fields and business callbacks owned by StudioPage. */
export function FloatingStudioDock({ children, promptLength, layout = "tabs" }: { children: ReactNode; promptLength?: number; layout?: "tabs" | "manual" }) {
  const [value, setValue] = useState<StudioSection>("prompt");
  const id = useId();
  return <DockSection.Provider value={{ value, id, layout }}><section className="floating-studio-dock" data-layout={layout} aria-label="创作编辑器">
    <ProductGlassBackdrop radius={25} frost={.28}/>
    <header className="floating-studio-dock-heading">{layout === "manual" ? <h2>手动创作</h2> : <Tabs className="floating-studio-tabs" value={value} onValueChange={next => setValue(next as StudioSection)}>
      <TabsList aria-label="工作台编辑分类" activateOnFocus>{sections.map(section => <TabsTab key={section.value} type="button" value={section.value} id={`${id}-${section.value}-tab`} aria-controls={`${id}-${section.value}-panel`}><section.Icon size={15} aria-hidden="true"/>{section.label}</TabsTab>)}<TabsIndicator/></TabsList>
    </Tabs>}<span className="floating-studio-editor-caption">{promptLength === undefined ? "在当前项目中创作" : `${promptLength} 字`}</span></header>
    {children}
  </section></DockSection.Provider>;
}

export function FloatingStudioDockPanel({ value, children }: { value: StudioSection; children: ReactNode }) {
  const active = useContext(DockSection);
  const manual = active.layout === "manual";
  return <div role={manual ? "region" : "tabpanel"} id={`${active.id}-${value}-panel`} aria-label={manual ? sections.find(section => section.value === value)?.label : undefined} aria-labelledby={manual ? undefined : `${active.id}-${value}-tab`} className={`floating-studio-editor-panel floating-studio-editor-${value}`} hidden={!manual && active.value !== value}>{children}</div>;
}
