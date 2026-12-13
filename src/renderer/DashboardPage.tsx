import { ProductButton, ProductGlassBackdrop } from "./liqui/ProductControls";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowUp, ArrowUpRight, ChevronDown, ChevronRight, Clapperboard, Image, Paperclip, Plus, SlidersHorizontal } from "lucide-react";
import type { PlatformResult, Project } from "../shared/contracts";
import { resolutionLabel } from "../shared/model-profiles";
import { sortResultsNewestFirst, platformPlaybackVideoUrl } from "../shared/platform-results";
import type { PageKey } from "./components/AppNavigation";
import dashboardDirector from "./assets/dashboard-director.webp";
import dashboardLogo from "./assets/dashboard-logo-reference.png";
import xinyingLogo from "./assets/xinying-logo.svg";
import landscape from "./assets/suite-landscape.jpg";
import logoLake from "./assets/floating-logo-lake-flow.webp";
import logoLakeDay from "./assets/floating-logo-lake-flow-day.webp";
import logoLakeLoop from "./assets/floating-logo-lake-motion-night.mp4";
import logoLakeDayLoop from "./assets/floating-logo-lake-motion-day.mp4";
import { HomeCoverScene } from "./HomeCoverScene";

const PAGE_SIZE = 8;
export const DASHBOARD_IDEA_DRAFT_KEY = "xinying:dashboard-idea:v1";
const modeLabels: Record<Project["mode"], string> = {
  "text-to-video": "文生视频",
  "image-generation": "图片生成",
  "image-to-video": "图生视频",
  "reference-to-video": "多模态参考",
  "first-last-frame": "首尾帧",
};

function projectUpdatedTime(project: Project) {
  const value = project.updatedAt || project.createdAt;
  if (!value || !Number.isFinite(Date.parse(value))) return null;
  return { value, label: new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(value)) };
}

function isImagePreviewUrl(value: string | null | undefined) {
  if (!value) return false;
  try {
    return /\.(?:avif|gif|jpe?g|png|webp)$/i.test(new URL(value).pathname);
  } catch {
    return /\.(?:avif|gif|jpe?g|png|webp)(?:$|[?#])/i.test(value);
  }
}

function DashboardCoverMedia({ result, fallbackPosition, floating = false }: { result?: PlatformResult; fallbackPosition: string; floating?: boolean }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [result?.id]);
  const localUrl = result?.outputPath ? window.xinying.references.mediaUrl(result.outputPath) : null;
  const imageUrl = result?.mediaKind === "image"
    ? result.previewUrl ?? localUrl ?? result.outputUrl
    : isImagePreviewUrl(result?.previewUrl) ? result?.previewUrl : null;
  const videoUrl = result?.mediaKind === "video"
    ? localUrl ?? platformPlaybackVideoUrl(result.outputUrl, result.previewUrl)
    : null;
  if (!failed && imageUrl) return <img src={imageUrl} alt="" width={112} height={112} loading="lazy" decoding="async" onError={() => setFailed(true)} />;
  if (!failed && videoUrl) return <video src={videoUrl} muted playsInline preload="metadata" onError={() => setFailed(true)} aria-hidden="true" />;
  if (floating) return <span className="floating-project-placeholder"><img src={landscape} alt="" width={112} height={112} loading="lazy" decoding="async" /><span>{result ? "封面暂不可用" : "暂无项目封面"}</span></span>;
  return <img src={dashboardDirector} alt="" width={112} height={112} loading="lazy" decoding="async" style={{ objectPosition: fallbackPosition }} />;
}

export interface DashboardPageProps {
  projects: Project[];
  results: PlatformResult[];
  theme: "light" | "dark";
  onNavigate: (page: PageKey) => void;
  onOpenProject: (projectId: string) => void;
  /** Copies a homepage idea to the Director composer only; it never sends it. */
  onStartIdea?: (text: string) => void;
  /** A stable mount for the one real Director composer; no duplicate draft. */
  onComposerHost?: (host: HTMLDivElement | null) => void;
}

/** Recent local workbenches, not another official project directory or binding action. */
export function DashboardPage({ projects, results, theme, onNavigate, onOpenProject, onStartIdea, onComposerHost }: DashboardPageProps) {
  const suiteShell = document.documentElement.dataset.shell === "suite";
  const floatingShell = document.documentElement.dataset.design === "floating";
  const homeSceneSrc = theme === "dark" ? logoLake : logoLakeDay;
  const homeSceneAlt = theme === "dark"
    ? "心影 PRO 蓝白流光标志映亮暮色山湖，水面映出倒影"
    : "心影 PRO 蓝白流光标志融入青山绿水，水面映出倒影";
  const [idea, setIdea] = useState(() => {
    try { return localStorage.getItem(DASHBOARD_IDEA_DRAFT_KEY) ?? ""; }
    catch { return ""; }
  });
  const [ideaStorageError, setIdeaStorageError] = useState(false);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const grid = useRef<HTMLUListElement>(null);
  const nextFocusId = useRef<string | null>(null);
  const visibleProjects = projects.slice(0, visibleCount);
  const hasMore = projects.length > visibleCount;
  const latestResultByProject = new Map<string, PlatformResult>();
  for (const result of sortResultsNewestFirst(results)) {
    if (result.available && !latestResultByProject.has(result.projectId)) latestResultByProject.set(result.projectId, result);
  }
  useLayoutEffect(() => {
    const id = nextFocusId.current;
    nextFocusId.current = null;
    if (id) {
      const target = [...grid.current?.querySelectorAll<HTMLButtonElement>("[data-project-id]") ?? []].find(node => node.dataset.projectId === id);
      target?.focus({ preventScroll: true });
      if (floatingShell) target?.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: "auto" });
    }
  }, [visibleCount]);
  const updateIdea = (value: string) => {
    setIdea(value);
    try { localStorage.setItem(DASHBOARD_IDEA_DRAFT_KEY, value); setIdeaStorageError(false); }
    catch { setIdeaStorageError(true); }
  };
  const startIdea = () => { if (onStartIdea) onStartIdea(idea); else onNavigate("director"); };
  return <div className={`dashboard-page${suiteShell ? " suite-home-page" : ""}${floatingShell ? " floating-home-page" : ""}`}>
    {floatingShell ? <section className="dashboard-feature floating-home-feature" aria-labelledby="dashboard-welcome-title" aria-describedby="dashboard-welcome-description">
      <header className="hero-brand floating-home-brand"><h1 id="dashboard-welcome-title" translate="no">/DEASWork <span>PRO</span></h1><p className="hero-tagline">心之所影，自在其中。</p></header>
      <div className={`floating-home-stage${onComposerHost ? " floating-home-stage-quick" : ""}`}><HomeCoverScene theme={theme} className="floating-home-scene" builtinImage={homeSceneSrc} builtinLoop={theme === "dark" ? logoLakeLoop : logoLakeDayLoop} alt={homeSceneAlt} /><div className="floating-home-scene-shade" aria-hidden="true" />
        <div className="floating-home-story"><h2>下一部作品，从一句话开始。</h2><p id="dashboard-welcome-description">带上你的图片、音频、视频与想法，和 AI 导演一起，把灵感推进到成片。</p></div>
        {onComposerHost ? <div ref={onComposerHost} className="floating-home-input-island floating-home-quick-island" aria-label="首页快捷创作" /> : <form className="floating-home-input-island" onSubmit={event => { event.preventDefault(); startIdea(); }}>
          <ProductGlassBackdrop radius={28} frost={.27} />
          <label className="sr-only" htmlFor="dashboard-idea">描述你的创作想法</label><textarea id="dashboard-idea" name="dashboard-idea" aria-label="描述你的创作想法" value={idea} rows={2} autoComplete="off" onChange={event => updateIdea(event.target.value)} onKeyDown={event => { if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) { event.preventDefault(); startIdea(); } }} placeholder="描述一个想法，或在 AI 导演中添加素材…" />
          <div className="floating-home-input-actions"><ProductButton type="button" className="floating-home-attach" onClick={startIdea} title="在 AI 导演中添加图片、音频、视频或文件"><Paperclip size={17} aria-hidden="true" /><span>添加素材</span></ProductButton><ProductButton type="button" className="floating-home-models" onClick={startIdea} title="打开 AI 导演，选择模型与参考素材"><Image size={15} aria-hidden="true" /><Clapperboard size={15} aria-hidden="true" /><span>模型与参考</span><SlidersHorizontal size={13} aria-hidden="true" /></ProductButton><ProductButton type="submit" className="floating-home-start" aria-label="开始导演创作" title="将想法放入导演输入框，不会直接提交生成"><ArrowUp size={22} aria-hidden="true" /></ProductButton></div>
        </form>}
      </div><p className="floating-home-platform">基于心影MCP集成打造的一站式生成平台。</p>
      {!onComposerHost && ideaStorageError && <p className="floating-home-draft-note" role="status">当前想法暂存在本窗口；本机草稿存储不可用，请复制保留后再退出。</p>}
    </section> : <section className="dashboard-feature" aria-labelledby="dashboard-welcome-title" aria-describedby="dashboard-welcome-description">
      <div className="hero-artboard">
        <header className="hero-brand">
          {suiteShell ? <div className="suite-home-brand"><img className="hero-brand-logo" src={xinyingLogo} alt="心影Pro 标志" width={23} height={19} /><span>心影 PRO</span></div> : <img className="hero-brand-logo" src={xinyingLogo} alt="心影Pro 标志" width={40} height={31} />}
          <h1 id="dashboard-welcome-title">/DEASWork <span>PRO</span></h1>
          <p className="hero-tagline">心之所影，自在其中。</p>
        </header>
        <div className="hero-visual" aria-hidden="true"><img src={dashboardLogo} alt="" width={2816} height={1584} /></div>
        <div className="hero-copy">
          <h2>基于心影MCP集成打造的一站式生成平台。</h2>
          <p id="dashboard-welcome-description"><span>下一部作品，从一句话开始。</span><span>带上你的图片、音频、视频与想法，和 AI 导演一起，把灵感推进到成片。</span></p>
          {suiteShell && <div className="suite-home-actions"><ProductButton type="button" className="button primary" onClick={() => onNavigate("director")}>开始创作<ArrowUpRight size={14} /></ProductButton><ProductButton type="button" className="button ghost" onClick={() => onNavigate("studio")}>探索工作台<ChevronRight size={14} /></ProductButton></div>}
        </div>
      </div>
    </section>}
    <section className="dashboard-spaces" aria-labelledby="dashboard-spaces-title">
      <div className="dashboard-section-heading"><div><h2 id="dashboard-spaces-title">创作空间</h2><p id="dashboard-spaces-caption">最近在 Pro 打开的项目</p></div><ProductButton type="button" className="button ghost" onClick={() => onNavigate("projects")}>全部项目与对话<ChevronRight size={14} /></ProductButton></div>
      <ul ref={grid} id="dashboard-spaces-list" className="dashboard-cover-grid" aria-describedby="dashboard-spaces-caption">
        {visibleProjects.map((project, index) => {
          const updated = suiteShell ? projectUpdatedTime(project) : null;
          const summary = `${modeLabels[project.mode]} · ${project.aspectRatio} · ${project.mode === "image-generation" ? resolutionLabel(project.resolution) : project.duration === 0 ? "自适应时长" : `${project.duration}s`}`;
          const cover = <DashboardCoverMedia result={latestResultByProject.get(project.id)} fallbackPosition={`${54 + (index % 3) * 7}% center`} floating={floatingShell} />;
          return <li key={project.id}>
          <ProductButton type="button" className="dashboard-cover-card" data-project-id={project.id} aria-label={`${project.name}，打开本机创作草稿`} onClick={() => onOpenProject(project.id)}>
            {suiteShell ? <span className="suite-home-cover">{cover}<ArrowUpRight size={15} aria-hidden="true" /></span> : cover}
            {!suiteShell && <span className="dashboard-cover-shade" aria-hidden="true" />}
            <span className="dashboard-cover-copy"><strong title={project.name}>{project.name}</strong><small>{summary}</small>{suiteShell && <small className="suite-home-updated">{updated ? <time dateTime={updated.value}>更新于 {updated.label}</time> : "更新时间未提供"}</small>}</span>
          </ProductButton>
        </li>;
        })}
        {!projects.length && <li><ProductButton type="button" className="dashboard-cover-card dashboard-cover-empty" onClick={() => onNavigate("projects")}><span><Plus size={25} /><strong>选择项目开始创作</strong><small>从全部项目选择已有项目或新建</small></span></ProductButton></li>}
      </ul>
      {projects.length > 0 && <div className="dashboard-spaces-footer">
        <span role="status" aria-live="polite" aria-atomic="true">已显示 {visibleProjects.length} / {projects.length}</span>
        {hasMore && <ProductButton type="button" className="button ghost dashboard-spaces-more" aria-controls="dashboard-spaces-list" onClick={event => {
          if (event.detail === 0) nextFocusId.current = projects[visibleCount]?.id ?? null;
          setVisibleCount(current => current + PAGE_SIZE);
        }}>更多<ChevronDown size={15} /></ProductButton>}
      </div>}
    </section>
  </div>;
}
