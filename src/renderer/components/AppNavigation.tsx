import { ProductButton } from "../liqui/ProductControls";
import { Activity, Bot, Building2, CheckCircle2, CircleUserRound, Clapperboard, Download, ExternalLink, Film, LayoutDashboard, Moon, MoreHorizontal, RefreshCw, Settings2, Sparkles, Sun, ChevronRight } from "lucide-react";
import type { AppUpdateState } from "../../shared/contracts";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { PopoverContent, PopoverTitle, PopoverTrigger } from "../liqui/ui/popover";

export type PageKey = "dashboard" | "projects" | "studio" | "portraits" | "jobs" | "results" | "codex" | "settings" | "platform" | "director";

export const navigation: Array<{ key: PageKey; label: string; icon: typeof LayoutDashboard }> = [
  { key: "dashboard", label: "总览", icon: LayoutDashboard },
  { key: "projects", label: "空间与项目", icon: Building2 },
  { key: "studio", label: "生成工作台", icon: Clapperboard },
  { key: "portraits", label: "虚拟人像", icon: CircleUserRound },
  { key: "jobs", label: "任务队列", icon: Activity },
  { key: "results", label: "结果库", icon: Film },
  { key: "codex", label: "扩展", icon: Bot },
  { key: "director", label: "AI 导演", icon: Sparkles },
  { key: "settings", label: "设置", icon: Settings2 },
  { key: "platform", label: "原网页模式", icon: ExternalLink },
];

const primaryNavigation = navigation.filter((item) => ["dashboard", "studio", "portraits", "results", "platform"].includes(item.key));
const secondaryNavigation = navigation.filter((item) => ["projects", "jobs", "codex", "settings"].includes(item.key));
type NavigationItem = (typeof navigation)[number];

export interface GlobalTabBarProps {
  page: PageKey;
  moreOpen: boolean;
  theme: "light" | "dark";
  updateState: AppUpdateState;
  busy: boolean;
  onNavigate: (page: PageKey) => void;
  onToggleMore: () => void;
  onToggleTheme: () => void;
  onUpdate: () => void;
  onRefresh: () => void;
  /** The live app shares one controlled Liqui popover between both triggers. */
  liquiMenu?: boolean;
}

// Desktop presentation reorders the existing mobile DOM with CSS. Follow the
// visible rail only between its buttons; endpoints retain native page Tab flow.
function followDesktopRail(event: ReactKeyboardEvent<HTMLElement>) {
  if (event.key !== "Tab" || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey
    || document.documentElement.dataset.ui !== "liquid"
    || typeof window.matchMedia !== "function" || !window.matchMedia("(min-width: 901px)").matches) return;
  const nav = event.currentTarget;
  const current = event.target instanceof Element ? event.target.closest("button") : null;
  if (!current || !nav.contains(current)) return;
  const buttons = [...nav.querySelectorAll<HTMLButtonElement>("button")].map(button => ({ button, rect: button.getBoundingClientRect() })).filter(({ button, rect }) => {
    if (button.disabled || button.tabIndex < 0 || button.closest("[hidden], [inert]") || rect.width <= 0 || rect.height <= 0) return false;
    const style = window.getComputedStyle(button);
    return style.display !== "none" && style.visibility !== "hidden" && style.visibility !== "collapse" && style.opacity !== "0";
  }).sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left);
  const index = buttons.findIndex(item => item.button === current);
  if (index < 0) return;
  const next = buttons[index + (event.shiftKey ? -1 : 1)];
  if (!next) return;
  event.preventDefault();
  next.button.focus();
}

export function GlobalTabBar({ page, moreOpen, theme, updateState, busy, onNavigate, onToggleMore, onToggleTheme, onUpdate, onRefresh, liquiMenu = false }: GlobalTabBarProps) {
  const secondaryActive = secondaryNavigation.some((item) => item.key === page);
  const leftItems = primaryNavigation.slice(0, 3);
  const rightItems = primaryNavigation.slice(3);

  function tab(item: NavigationItem) {
    const Icon = item.icon;
    const active = page === item.key;
    return <ProductButton key={item.key} type="button" className={`global-tab-item ${active ? "active" : ""}`} aria-current={active ? "page" : undefined} aria-label={item.label}
      onClick={() => onNavigate(item.key)}>
      <Icon size={17} strokeWidth={active ? 2.25 : 1.8} /><span>{item.label}</span>
    </ProductButton>;
  }

  function lens(index: number, count: number) {
    return index >= 0 ? <span className="global-tab-lens" style={{ width: `${100 / count}%`, transform: `translateX(${index * 100}%)` }} aria-hidden="true" /> : null;
  }

  const moreContent = <>
      <div className="global-nav-popover-links">{secondaryNavigation.map((item) => {
        const Icon = item.icon;
        return <ProductButton key={item.key} type="button" className={page === item.key ? "active" : ""} onClick={() => onNavigate(item.key)}><Icon size={17} /><span>{item.label}</span><ChevronRight size={14} /></ProductButton>;
      })}</div>
      <div className="global-nav-utilities">
        <ProductButton type="button" onClick={onToggleTheme}>{theme === "light" ? <Moon size={16} /> : <Sun size={16} />}<span>{theme === "light" ? "夜间模式" : "日间模式"}</span></ProductButton>
        <UpdateControl state={updateState} onClick={onUpdate} />
        <ProductButton type="button" onClick={onRefresh}><RefreshCw size={16} className={busy ? "spinning" : ""} /><span>刷新工作台</span></ProductButton>
      </div>
    </>;
  const moreButton = <ProductButton type="button" className={`global-tab-item ${secondaryActive || moreOpen ? "active" : ""}`} aria-expanded={moreOpen} aria-label="更多" onClick={liquiMenu ? undefined : onToggleMore}><MoreHorizontal size={18} /><span>更多</span></ProductButton>;
  return <>
    {liquiMenu
      ? <PopoverContent className="global-nav-popover product-menu" glass={{ frost: .65, blur: 5, refraction: 70, bezel: 18 }} arrow={false} sideOffset={8} align="end"><PopoverTitle className="sr-only">更多功能</PopoverTitle>{moreContent}</PopoverContent>
      : moreOpen && <section className="global-nav-popover" aria-label="更多功能">{moreContent}</section>}
    <nav className="global-tabbar" aria-label="主要导航" onKeyDown={followDesktopRail}>
      <div className="global-tab-group global-tab-group-left" style={{ gridTemplateColumns: `repeat(${leftItems.length}, minmax(0, 1fr))` }}>
        {lens(leftItems.findIndex((item) => item.key === page), leftItems.length)}
        {leftItems.map(tab)}
      </div>
      <div className="global-director-slot">
        <ProductButton type="button" className={`global-director-button ${page === "director" ? "active" : ""}`} aria-label="AI 导演" aria-current={page === "director" ? "page" : undefined} title="AI 导演" onClick={() => onNavigate("director")}>
          <span className="global-director-material global-director-material-light" aria-hidden="true"><span className="global-director-core" /><span className="global-director-highlight" /></span>
          <span className="global-director-material global-director-material-dark" aria-hidden="true"><span className="global-director-core" /><span className="global-director-orbit" /><span className="global-director-orbit global-director-orbit-secondary" /><span className="global-director-highlight" /></span>
          <Sparkles size={24} strokeWidth={1.65} aria-hidden="true" />
          <span className="global-director-press-light" aria-hidden="true" />
        </ProductButton>
        <span className="global-director-label" aria-hidden="true">AI 导演</span>
      </div>
      <div className="global-tab-group global-tab-group-right" style={{ gridTemplateColumns: `repeat(${rightItems.length + 1}, minmax(0, 1fr))` }}>
        {lens(secondaryActive || moreOpen ? rightItems.length : rightItems.findIndex((item) => item.key === page), rightItems.length + 1)}
        {rightItems.map(tab)}
        {liquiMenu ? <PopoverTrigger render={moreButton} /> : moreButton}
      </div>
    </nav>
  </>;
}

function UpdateControl({ state, onClick }: { state: AppUpdateState; onClick: () => void }) {
  const checking = state.status === "checking";
  const downloading = state.status === "downloading";
  const downloaded = state.status === "downloaded";
  const installing = state.status === "installing";
  const manualInstall = state.installMode === "manual";
  const label = state.status === "available" ? manualInstall ? "打开下载页" : `更新至 ${state.availableVersion}`
    : downloading ? `下载 ${Math.round(state.progress ?? 0)}%`
      : downloaded ? "重启安装"
        : installing ? "正在重启安装…"
          : state.status === "not-available" ? "已是最新版"
            : state.status === "error" ? "重试更新"
              : state.status === "unsupported" ? "开发版本"
                : checking ? "检查中…" : "检查更新";
  const Icon = downloaded ? CheckCircle2 : manualInstall && state.status === "available" ? ExternalLink : state.status === "available" || downloading ? Download : RefreshCw;
  return <ProductButton className={`update-button update-${state.status}`} disabled={checking || downloading || installing || state.status === "unsupported"} onClick={onClick} title={state.message ?? label}><Icon size={15} className={checking || installing ? "spinning" : ""} /><span><strong>{label}</strong><small>v{state.currentVersion}</small></span></ProductButton>;
}
