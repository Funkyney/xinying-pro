import { ProductButton, ProductGlassBackdrop } from "./liqui/ProductControls";
import { Moon, Sun, ChevronDown, ChevronRight, Settings2, PanelLeft, Folder, MoreHorizontal, Plus, Home, Sparkle, CalendarDays, LayoutGrid, type LucideIcon } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";
import { navigation, type PageKey } from "./components/AppNavigation";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "./liqui/ui/popover";
import logo from "./assets/xinying-logo.svg";
import { useDismissableDetails } from "./hooks/use-dismissable-details";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./liqui/ui/tooltip";

const pages: PageKey[] = ["dashboard", "director", "studio", "results", "portraits", "projects", "jobs", "codex", "settings", "platform"];
const floatingPrimary: PageKey[] = ["dashboard", "director", "studio", "results"];
const floatingSecondary = pages.filter(key => !floatingPrimary.includes(key));
const floatingIcons: Partial<Record<PageKey, LucideIcon>> = { dashboard: Home, director: Sparkle, studio: CalendarDays, results: LayoutGrid };

interface SuiteSidebarProps {
  page: PageKey; theme: "light" | "dark"; projectName?: string; workspaceName?: string;
  connectionLabel: string; busy: boolean; taskCount: number;
  onNavigate: (page: PageKey) => void; onSelectTarget: () => void; onToggleTheme: () => void;
  children?: ReactNode;
}

/** View-only navigation. Uses the existing App callbacks and current snapshot;
 * it does not load, bind or create a project/conversation of its own. */
export function SuiteSidebar(props: SuiteSidebarProps) {
  const { page, theme, projectName, workspaceName, connectionLabel, busy, taskCount, onNavigate, onSelectTarget, onToggleTheme, children } = props;
  if (document.documentElement.dataset.design === "floating") return <FloatingSidebar {...props} />;
  return <aside className="suite-sidebar" aria-label="工作空间侧栏">
    <ProductGlassBackdrop radius={22} frost={.58} />
    <div className="suite-sidebar-brand"><img src={logo} alt="" /><div><strong>心影 <span>PRO</span></strong><small>IDEASWORK STUDIO</small></div><PanelLeft size={14} aria-hidden="true" /></div>
    <nav className="suite-navigation" aria-label="工作空间导航">
      {pages.map(key => {
        const item = navigation.find(value => value.key === key)!;
        const Icon = item.icon;
        return <ProductButton key={key} type="button" aria-current={page === key ? "page" : undefined} onClick={() => onNavigate(key)}><Icon size={16} strokeWidth={1.6} /><span>{item.label}</span>{key === "jobs" && taskCount > 0 && <small>{taskCount}</small>}</ProductButton>;
      })}
    </nav>
    <div className="suite-sidebar-context">{children}</div>
    <footer className="suite-sidebar-footer">
      <ProductButton type="button" className="suite-project-target" disabled={busy} onClick={onSelectTarget} aria-haspopup="dialog" title="选择项目与对话"><span className="suite-project-symbol" aria-hidden="true"><Folder size={16} /></span><span><strong>{projectName || "选择项目与对话"}</strong><small>{workspaceName || "本机工作空间"} · {connectionLabel}</small></span><ChevronDown size={13} /></ProductButton>
      <div className="suite-account-row"><ProductButton type="button" onClick={() => onNavigate("settings")} title="打开连接与 API 设置"><Settings2 size={15} /><span>{connectionLabel}</span></ProductButton><ProductButton type="button" onClick={onToggleTheme} aria-label={theme === "light" ? "切换夜间模式" : "切换日间模式"} title={theme === "light" ? "夜间模式" : "日间模式"}>{theme === "light" ? <Moon size={15} /> : <Sun size={15} />}</ProductButton></div>
    </footer>
  </aside>;
}

/** Presentation-only rail and a stable, separate conversation portal host.
 * Changing pages hides the context surface; it never recreates its children. */
function FloatingSidebar({ page, theme, projectName, workspaceName, connectionLabel, busy, taskCount, onNavigate, onSelectTarget, onToggleTheme, children }: SuiteSidebarProps) {
  const [moreOpen, setMoreOpen] = useState(false);
  const drawer = useRef<HTMLDetailsElement>(null);
  const closeDrawer = useDismissableDetails(drawer, page === "studio");
  useEffect(() => { if (page !== "director") closeDrawer(); }, [page, closeDrawer]);
  const navigate = (next: PageKey) => { if (page === "studio") closeDrawer(); onNavigate(next); };
  const reduced = useReducedMotion();
  const quietMotion = reduced || document.documentElement.dataset.uiInput === "keyboard";
  const taskDescription = useId();
  const contextual = page === "director" || page === "studio";
  const secondaryActive = floatingSecondary.includes(page);
  return <TooltipProvider delay={260} closeDelay={0}>
    <aside className="suite-sidebar floating-navigation" aria-label="工作空间侧栏">
      <ProductGlassBackdrop radius={30} frost={.27} />
      <div className="suite-sidebar-brand floating-rail-brand"><img src={logo} width={32} height={32} alt="心影 PRO" /></div>
      <nav className="suite-navigation floating-primary-navigation" aria-label="工作空间导航">
        {floatingPrimary.map(key => {
          const item = navigation.find(value => value.key === key)!;
          const Icon = floatingIcons[key] ?? item.icon;
          return <div className="floating-navigation-slot" key={key}>
            {page === key && <motion.span className="floating-navigation-lens" layoutId="floating-product-navigation" aria-hidden="true" transition={quietMotion ? { duration: 0 } : { type: "spring", bounce: 0, duration: .26 }} />}
            <Tooltip><TooltipTrigger render={<ProductButton type="button" className="floating-rail-button" aria-label={item.label} aria-current={page === key ? "page" : undefined} onClick={() => navigate(key)} />}>
              <Icon size={21} strokeWidth={1.7} aria-hidden="true" />
            </TooltipTrigger><TooltipContent side="right" align="center" sideOffset={12} className="floating-navigation-tooltip">{item.label}</TooltipContent></Tooltip>
          </div>;
        })}
      </nav>
      <span className="floating-rail-separator" aria-hidden="true" />
      <ProductButton type="button" className="floating-rail-button floating-create-button" aria-label="打开 AI 导演创作" title="打开 AI 导演创作" onClick={() => navigate("director")}><Plus size={22} aria-hidden="true" /></ProductButton>
      <footer className="suite-sidebar-footer floating-rail-footer">
        <Popover open={moreOpen} onOpenChange={setMoreOpen}>
          <PopoverTrigger render={<ProductButton type="button" className="floating-rail-button floating-more-button" aria-label="更多页面与任务" aria-describedby={taskCount > 0 ? taskDescription : undefined} data-active={secondaryActive || undefined} title="更多页面与任务" />}>
            <MoreHorizontal size={22} aria-hidden="true" />{taskCount > 0 && <small className="floating-task-count" aria-hidden="true">{taskCount > 99 ? "99+" : taskCount}</small>}
          </PopoverTrigger>
          <PopoverContent className="floating-navigation-menu" side="right" align="end" sideOffset={12} arrow={false} glass={{ radius: 22, frost: .48, blur: 7, refraction: 60, bezel: 18 }}>
            <PopoverTitle>更多功能</PopoverTitle>
            <div className="floating-navigation-menu-items">{floatingSecondary.map(key => {
              const item = navigation.find(value => value.key === key)!;
              const Icon = item.icon;
              return <ProductButton type="button" key={key} aria-current={page === key ? "page" : undefined} onClick={() => { setMoreOpen(false); navigate(key); }}><Icon size={17} aria-hidden="true" /><span>{item.label}</span>{key === "jobs" && taskCount > 0 ? <small>{taskCount}</small> : <ChevronRight size={14} aria-hidden="true" />}</ProductButton>;
            })}</div>
          </PopoverContent>
        </Popover>
        {taskCount > 0 && <span id={taskDescription} className="sr-only">当前有 {taskCount} 个进行中任务</span>}
        <div className="suite-account-row floating-rail-account">
          <ProductButton type="button" className="floating-rail-button" onClick={onToggleTheme} aria-label={theme === "light" ? "切换夜间模式" : "切换日间模式"} title={theme === "light" ? "夜间模式" : "日间模式"}>{theme === "light" ? <Moon size={20} aria-hidden="true" /> : <Sun size={20} aria-hidden="true" />}</ProductButton>
          <ProductButton type="button" className="floating-rail-button floating-connection-button" aria-label="打开连接与 API 设置" onClick={() => navigate("settings")} title={`打开连接与 API 设置 · ${connectionLabel}`}><Settings2 size={19} aria-hidden="true" /><span className={`floating-connection-dot ${connectionLabel === "MCP 已连接" ? "connected" : ""}`} aria-hidden="true" /></ProductButton>
        </div>
      </footer>
    </aside>
    <aside className="floating-context-sidebar" hidden={!contextual} aria-label={page === "studio" ? "工作台项目与对话" : "导演会话列表"}>
      <ProductGlassBackdrop radius={24} frost={.27} />
      <details ref={drawer} className="floating-context-disclosure" open={page === "director"}>
      <summary className="floating-context-toggle" title="展开或收起项目与对话"><PanelLeft size={17} aria-hidden="true" /><span className="sr-only">项目与对话</span></summary>
      <div className="suite-sidebar-context">{children}</div>
      <footer className="floating-context-footer"><ProductButton type="button" className="suite-project-target" disabled={busy} onClick={onSelectTarget} aria-haspopup="dialog" title="选择项目与对话"><Folder size={16} aria-hidden="true" /><span><strong>{projectName || "选择项目与对话"}</strong><small>{workspaceName || "本机工作空间"} · {connectionLabel}</small></span><ChevronDown size={13} aria-hidden="true" /></ProductButton></footer>
      </details>
    </aside>
  </TooltipProvider>;
}
