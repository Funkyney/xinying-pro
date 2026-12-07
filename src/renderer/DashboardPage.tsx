import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Plus } from "lucide-react";
import type { PlatformResult, Project } from "../shared/contracts";
import { resolutionLabel } from "../shared/model-profiles";
import { sortResultsNewestFirst, platformPlaybackVideoUrl } from "../shared/platform-results";
import type { PageKey } from "./components/AppNavigation";
import dashboardDirector from "./assets/dashboard-director.webp";
import dashboardLogo from "./assets/dashboard-logo-reference.png";
import xinyingLogo from "./assets/xinying-logo.svg";

const PAGE_SIZE = 8;
const modeLabels: Record<Project["mode"], string> = {
  "text-to-video": "文生视频",
  "image-generation": "图片生成",
  "image-to-video": "图生视频",
  "reference-to-video": "多模态参考",
  "first-last-frame": "首尾帧",
};

function isImagePreviewUrl(value: string | null | undefined) {
  if (!value) return false;
  try {
    return /\.(?:avif|gif|jpe?g|png|webp)$/i.test(new URL(value).pathname);
  } catch {
    return /\.(?:avif|gif|jpe?g|png|webp)(?:$|[?#])/i.test(value);
  }
}

function DashboardCoverMedia({ result, fallbackPosition }: { result?: PlatformResult; fallbackPosition: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [result?.id]);
  const localUrl = result?.outputPath ? window.xinying.references.mediaUrl(result.outputPath) : null;
  const imageUrl = result?.mediaKind === "image"
    ? result.previewUrl ?? localUrl ?? result.outputUrl
    : isImagePreviewUrl(result?.previewUrl) ? result?.previewUrl : null;
  const videoUrl = result?.mediaKind === "video"
    ? localUrl ?? platformPlaybackVideoUrl(result.outputUrl, result.previewUrl)
    : null;
  if (!failed && imageUrl) return <img src={imageUrl} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} />;
  if (!failed && videoUrl) return <video src={videoUrl} muted playsInline preload="metadata" onError={() => setFailed(true)} aria-hidden="true" />;
  return <img src={dashboardDirector} alt="" loading="lazy" decoding="async" style={{ objectPosition: fallbackPosition }} />;
}

export interface DashboardPageProps {
  projects: Project[];
  results: PlatformResult[];
  theme: "light" | "dark";
  onNavigate: (page: PageKey) => void;
  onOpenProject: (projectId: string) => void;
}

/** Recent local workbenches, not another official project directory or binding action. */
export function DashboardPage({ projects, results, onNavigate, onOpenProject }: DashboardPageProps) {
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
    if (id) [...grid.current?.querySelectorAll<HTMLButtonElement>("[data-project-id]") ?? []]
      .find(node => node.dataset.projectId === id)?.focus({ preventScroll: true });
  }, [visibleCount]);
  return <div className="dashboard-page">
    <section className="dashboard-feature" aria-labelledby="dashboard-welcome-title" aria-describedby="dashboard-welcome-description">
      <div className="hero-artboard">
        <header className="hero-brand">
          <img className="hero-brand-logo" src={xinyingLogo} alt="心影Pro 金色标志" width={40} height={31} />
          <h1 id="dashboard-welcome-title">/DEASWork <span>PRO</span></h1>
          <p className="hero-tagline">心之所影，自在其中。</p>
        </header>
        <div className="hero-visual" aria-hidden="true"><img src={dashboardLogo} alt="" width={2816} height={1584} /></div>
        <div className="hero-copy">
          <h2>基于心影MCP集成打造的一站式生成平台。</h2>
          <p id="dashboard-welcome-description"><span>下一部作品，从一句话开始。</span><span>带上你的图片、音频、视频与想法，和 AI 导演一起，把灵感推进到成片。</span></p>
        </div>
      </div>
    </section>
    <section className="dashboard-spaces" aria-labelledby="dashboard-spaces-title">
      <div className="dashboard-section-heading"><div><h2 id="dashboard-spaces-title">创作空间</h2><p id="dashboard-spaces-caption">最近在 Pro 打开的项目</p></div><button type="button" className="button ghost" onClick={() => onNavigate("projects")}>全部项目与对话<ChevronRight size={14} /></button></div>
      <ul ref={grid} id="dashboard-spaces-list" className="dashboard-cover-grid" aria-describedby="dashboard-spaces-caption">
        {visibleProjects.map((project, index) => <li key={project.id}>
          <button type="button" className="dashboard-cover-card" data-project-id={project.id} aria-label={`${project.name}，打开本机创作草稿`} onClick={() => onOpenProject(project.id)}>
            <DashboardCoverMedia result={latestResultByProject.get(project.id)} fallbackPosition={`${54 + (index % 3) * 7}% center`} />
            <span className="dashboard-cover-shade" aria-hidden="true" />
            <span className="dashboard-cover-copy"><strong>{project.name}</strong><small>{modeLabels[project.mode]} · {project.aspectRatio} · {project.mode === "image-generation" ? resolutionLabel(project.resolution) : `${project.duration}s`}</small></span>
          </button>
        </li>)}
        {!projects.length && <li><button type="button" className="dashboard-cover-card dashboard-cover-empty" onClick={() => onNavigate("projects")}><span><Plus size={25} /><strong>选择项目开始创作</strong><small>从全部项目选择已有项目或新建</small></span></button></li>}
      </ul>
      {projects.length > 0 && <div className="dashboard-spaces-footer">
        <span role="status" aria-live="polite" aria-atomic="true">已显示 {visibleProjects.length} / {projects.length}</span>
        {hasMore && <button type="button" className="button ghost dashboard-spaces-more" aria-controls="dashboard-spaces-list" onClick={event => {
          if (event.detail === 0) nextFocusId.current = projects[visibleCount]?.id ?? null;
          setVisibleCount(current => current + PAGE_SIZE);
        }}>更多<ChevronDown size={15} /></button>}
      </div>}
    </section>
  </div>;
}
