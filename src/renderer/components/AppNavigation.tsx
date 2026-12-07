import { Activity, Bot, Building2, CheckCircle2, CircleUserRound, Clapperboard, Download, ExternalLink, Film, LayoutDashboard, Moon, MoreHorizontal, RefreshCw, Settings2, Sparkles, Sun, ChevronRight } from "lucide-react";
import type { AppUpdateState } from "../../shared/contracts";

export type PageKey = "dashboard" | "projects" | "studio" | "portraits" | "jobs" | "results" | "codex" | "settings" | "platform" | "director";

export const navigation: Array<{ key: PageKey; label: string; icon: typeof LayoutDashboard }> = [
  { key: "dashboard", label: "总览", icon: LayoutDashboard },
  { key: "projects", label: "空间与项目", icon: Building2 },
  { key: "studio", label: "生成工作台", icon: Clapperboard },
  { key: "portraits", label: "虚拟人像", icon: CircleUserRound },
  { key: "jobs", label: "任务队列", icon: Activity },
  { key: "results", label: "结果库", icon: Film },
  { key: "codex", label: "Codex扩展", icon: Bot },
  { key: "director", label: "AI 导演", icon: Sparkles },
  { key: "settings", label: "设置", icon: Settings2 },
  { key: "platform", label: "原网页模式", icon: ExternalLink },
];

const primaryNavigation = navigation.filter((item) => ["dashboard", "studio", "portraits", "results"].includes(item.key));
const secondaryNavigation = navigation.filter((item) => ["projects", "jobs", "codex", "settings", "platform"].includes(item.key));
type NavigationItem = (typeof navigation)[number];

export interface GlobalTabBarProps {
  page: PageKey;
  compact: boolean;
  moreOpen: boolean;
  theme: "light" | "dark";
  updateState: AppUpdateState;
  busy: boolean;
  onNavigate: (page: PageKey) => void;
  onExpand: () => void;
  onToggleMore: () => void;
  onToggleTheme: () => void;
  onUpdate: () => void;
  onRefresh: () => void;
}

export function GlobalTabBar({ page, compact, moreOpen, theme, updateState, busy, onNavigate, onExpand, onToggleMore, onToggleTheme, onUpdate, onRefresh }: GlobalTabBarProps) {
  const secondaryActive = secondaryNavigation.some((item) => item.key === page);
  // Keep the director at the viewport center, including when scrolling collapses
  // the dock. The compact side control retains a way back to the full navigation.
  const currentItem = navigation.find((item) => item.key === page && item.key !== "director") ?? primaryNavigation[0];
  const leftItems = compact ? [currentItem] : primaryNavigation.slice(0, 3);
  const rightItems = compact ? [] : primaryNavigation.slice(3);

  function tab(item: NavigationItem) {
    const Icon = item.icon;
    const active = page === item.key;
    return <button key={item.key} type="button" className={`global-tab-item ${active ? "active" : ""}`} aria-current={active ? "page" : undefined} aria-label={item.label}
      onClick={() => compact && active ? onExpand() : onNavigate(item.key)}>
      <Icon size={17} strokeWidth={active ? 2.25 : 1.8} /><span>{item.label}</span>
    </button>;
  }

  function lens(index: number, count: number) {
    return index >= 0 ? <span className="global-tab-lens" style={{ width: `${100 / count}%`, transform: `translateX(${index * 100}%)` }} aria-hidden="true" /> : null;
  }

  return <>
    {moreOpen && <section className="global-nav-popover" aria-label="更多功能">
      <div className="global-nav-popover-links">{secondaryNavigation.map((item) => {
        const Icon = item.icon;
        return <button key={item.key} type="button" className={page === item.key ? "active" : ""} onClick={() => onNavigate(item.key)}><Icon size={17} /><span>{item.label}</span><ChevronRight size={14} /></button>;
      })}</div>
      <div className="global-nav-utilities">
        <button type="button" onClick={onToggleTheme}>{theme === "light" ? <Moon size={16} /> : <Sun size={16} />}<span>{theme === "light" ? "夜间模式" : "日间模式"}</span></button>
        <UpdateControl state={updateState} onClick={onUpdate} />
        <button type="button" onClick={onRefresh}><RefreshCw size={16} className={busy ? "spinning" : ""} /><span>刷新工作台</span></button>
      </div>
    </section>}
    <nav className={`global-tabbar ${compact ? "compact" : ""}`} aria-label="主要导航">
      <div className="global-tab-group global-tab-group-left" style={{ gridTemplateColumns: `repeat(${leftItems.length}, minmax(0, 1fr))` }}>
        {lens(leftItems.findIndex((item) => item.key === page), leftItems.length)}
        {leftItems.map(tab)}
      </div>
      <div className="global-director-slot">
        <button type="button" className={`global-director-button ${page === "director" ? "active" : ""}`} aria-label="AI 导演" aria-current={page === "director" ? "page" : undefined} title="AI 导演" onClick={() => onNavigate("director")}>
          <span className="global-director-material global-director-material-light" aria-hidden="true"><span className="global-director-core" /><span className="global-director-highlight" /></span>
          <span className="global-director-material global-director-material-dark" aria-hidden="true"><span className="global-director-core" /><span className="global-director-orbit" /><span className="global-director-orbit global-director-orbit-secondary" /><span className="global-director-highlight" /></span>
          <Sparkles size={24} strokeWidth={1.65} aria-hidden="true" />
          <span className="global-director-press-light" aria-hidden="true" />
        </button>
        <span className="global-director-label" aria-hidden="true">AI 导演</span>
      </div>
      <div className="global-tab-group global-tab-group-right" style={{ gridTemplateColumns: `repeat(${rightItems.length + 1}, minmax(0, 1fr))` }}>
        {lens(secondaryActive || moreOpen ? rightItems.length : rightItems.findIndex((item) => item.key === page), rightItems.length + 1)}
        {rightItems.map(tab)}
        <button type="button" className={`global-tab-item ${secondaryActive || moreOpen ? "active" : ""}`} aria-expanded={moreOpen} aria-label="更多" onClick={() => compact ? onExpand() : onToggleMore()}><MoreHorizontal size={18} /><span>更多</span></button>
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
  return <button className={`update-button update-${state.status}`} disabled={checking || downloading || installing || state.status === "unsupported"} onClick={onClick} title={state.message ?? label}><Icon size={15} className={checking || installing ? "spinning" : ""} /><span><strong>{label}</strong><small>v{state.currentVersion}</small></span></button>;
}
