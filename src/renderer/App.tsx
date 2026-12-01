import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useProjectDraft } from "./hooks/use-project-draft";
import { reconcileStudioHandoffs, rememberStudioGenerationCount, studioGenerationCount } from "./studio-handoff";
import {
  Activity,
  Bot,
  Building2,
  CheckCircle2,
  CheckSquare2,
  ChevronLeft,
  ChevronRight as ChevronRightIcon,
  ChevronRight,
  CircleUserRound,
  Clapperboard,
  Clock3,
  Download,
  ExternalLink,
  Film,
  FolderKanban,
  FolderPlus,
  Image as ImageIcon,
  KeyRound,
  LayoutDashboard,
  ListTree,
  LogIn,
  MoreHorizontal,
  Moon,
  Plus,
  RefreshCw,
  Repeat2,
  Save,
  SlidersHorizontal,
  Square,
  Star,
  Sun,
  Send,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserRoundCheck,
  UsersRound,
  Video,
  X,
} from "lucide-react";
import type {
  AppUpdateState,
  CodexExtensionStatus,
  DashboardSnapshot,
  Job,
  JobEvent,
  JobStatus,
  PlatformAutomationState,
  PortraitAsset,
  PlatformPortrait,
  PlatformPortraitDeleteProgress,
  PlatformProject,
  PlatformProjectCreateInput,
  PlatformResult,
  PlatformResultSource,
  PlatformWorkspace,
  Project,
  ProjectInput,
  GenerationOptions,
  ReferenceAsset,
  ReferenceRole,
  SharedMediaAsset,
  SubmissionPreview,
  TypeSafeSettingsStatus,
} from "../shared/contracts";
import { modelProfile, resolutionLabel, XINYING_MODEL_PROFILES } from "../shared/model-profiles";
import { generationOptions, nativeImageAuditEnabled } from "../shared/generation-options";
import { imageBackgroundLabel } from "../shared/image-background";
import { AdvancedGenerationControls } from "./components/AdvancedGenerationControls";
import { StudioParameters } from "./components/StudioParameters";
import { StudioSubmissionStatus } from "./components/StudioSubmissionStatus";
import { WebComposerCheck } from "./components/WebComposerCheck";
import { OfficialMcpSettings } from "./OfficialMcpSettings";
import { AiSettings } from "./AiSettings";
import { AiDirectorPage } from "./AiDirectorPage";
import { ProjectConversations } from "./components/ProjectConversations";
import { ConversationHistory } from "./components/ConversationHistory";
import { HistoryMaterialEditor } from "./components/HistoryMaterialEditor";
import { historyMaterialOrder, resolveHistoryMaterials, updateHistoryMaterialSelection } from "../shared/history-material-order";
import {
  parseMaterialKey,
  portraitMaterialKey,
  reconcileMaterialOrder,
  referenceMaterialKey,
} from "../shared/material-order";
import { assignMediaLabels, mediaKindFromMime } from "../shared/media";
import { platformPlaybackVideoUrl, resultMediaExtension } from "../shared/platform-results";
import { resultAnnotationGroups } from "../shared/result-annotations";
import { imageResultReuseIssue } from "../shared/result-reuse";
import { ImageResultEditor } from "./components/ImageResultEditor";

type ResultAnnotationUpdate = Pick<PlatformResult, "id" | "marked" | "clipMarkersMs">;
import { ReferenceBoard, type ReferenceAuthorizationState } from "./components/ReferenceBoard";
import { SharedMaterialLibrary } from "./components/SharedMaterialLibrary";
import { PlatformPanel } from "./components/PlatformPanel";
import { InteractionGate, userFacingError } from "./interaction";
import { useDragMultiSelect, withSelectionState } from "./use-drag-multi-select";
import dashboardCeo from "./assets/dashboard-ceo.webp";
import dashboardDirector from "./assets/dashboard-director.webp";
import dashboardDirectorDark from "./assets/dashboard-director-dark.jpg";
import xinyingLogo from "./assets/xinying-logo.svg";

type PageKey = "dashboard" | "projects" | "studio" | "portraits" | "jobs" | "results" | "codex" | "settings" | "platform" | "director";

const navigation: Array<{ key: PageKey; label: string; icon: typeof LayoutDashboard }> = [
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

const statusLabels: Record<JobStatus, string> = {
  draft: "草稿",
  queued: "排队中",
  submitting: "提交中",
  running: "生成中",
  completed: "已完成",
  failed: "失败",
  "needs-login": "需要登录",
  "needs-human": "需要人工处理",
  cancelled: "已取消",
};

const modeLabels: Record<Project["mode"], string> = {
  "text-to-video": "文生视频",
  "image-generation": "图片生成",
  "image-to-video": "图生视频",
  "reference-to-video": "多模态参考",
  "first-last-frame": "首尾帧",
};

function formatDate(value: string | null): string {
  if (!value) return "—";
  return new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

function platformSessionId(platformUrl: string | undefined): string {
  try {
    return platformUrl ? new URL(platformUrl).searchParams.get("sessionId") ?? "" : "";
  } catch {
    return "";
  }
}

function AppLogo() {
  return <div className="app-logo"><div className="logo-mark"><img src={xinyingLogo} alt="心影Pro Logo" /></div><div><strong>心影Pro</strong><span>AgentLab Pro</span></div></div>;
}

const primaryNavigation = navigation.filter((item) => ["dashboard", "studio", "portraits", "results"].includes(item.key));
const secondaryNavigation = navigation.filter((item) => ["projects", "jobs", "director", "codex", "settings", "platform"].includes(item.key));

function GlobalTabBar({ page, compact, moreOpen, theme, updateState, busy, onNavigate, onExpand, onToggleMore, onToggleTheme, onUpdate, onRefresh }: {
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
}) {
  const secondaryActive = secondaryNavigation.some((item) => item.key === page);
  const activeIndex = secondaryActive ? primaryNavigation.length : Math.max(0, primaryNavigation.findIndex((item) => item.key === page));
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
    <span className="global-tab-lens" style={{ transform: `translateX(${activeIndex * 100}%)` }} aria-hidden="true" />
    {primaryNavigation.map((item, index) => {
      const Icon = item.icon;
      const active = page === item.key;
      return <button
        key={item.key}
        type="button"
        className={`global-tab-item ${active ? "active" : ""}`}
        aria-current={active ? "page" : undefined}
        aria-label={item.label}
        onClick={() => compact && active ? onExpand() : onNavigate(item.key)}
      ><Icon size={17} strokeWidth={active ? 2.25 : 1.8} /><span>{item.label}</span></button>;
    })}
    <button type="button" className={`global-tab-item ${secondaryActive || moreOpen ? "active" : ""}`} aria-expanded={moreOpen} aria-label="更多" onClick={() => compact ? onExpand() : onToggleMore()}><MoreHorizontal size={18} /><span>更多</span></button>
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

function StatusPill({ status }: { status: JobStatus }) {
  return <span className={`status-pill status-${status}`}>{statusLabels[status]}</span>;
}

const automationStageLabels: Record<Job["automationStage"], string> = {
  queued: "等待执行",
  preparing: "准备素材与参数",
  authorizing: "上传并授权人像",
  submitting: "正在确认提交",
  submitted: "心影已接收",
  monitoring: "等待心影审核",
  recovering: "自动恢复中",
  attention: "等待人工确认",
  completed: "流程已完成",
  failed: "流程已停止",
  cancelled: "已取消",
};

function RecoveryPill({ job }: { job: Job }) {
  if (job.recoveryState === "none") return null;
  const label = job.recoveryState === "scheduled" ? "等待自动修复"
    : job.recoveryState === "recovering" ? "自动修复中"
      : job.recoveryState === "exhausted" ? "修复次数已用完"
        : "需要人工确认";
  return <span className={`recovery-pill recovery-${job.recoveryState}`}><RefreshCw size={10} className={job.recoveryState === "recovering" ? "spinning" : ""} />{label}</span>;
}

function EmptyState({ title, description, action }: { title: string; description: string; action?: React.ReactNode }) {
  return <div className="empty-state"><Sparkles size={28} /><h3>{title}</h3><p>{description}</p>{action}</div>;
}

export function App() {
  const [page, setPage] = useState<PageKey>("dashboard");
  const [theme, setTheme] = useState<"light" | "dark">(() => document.documentElement.dataset.theme === "dark" ? "dark" : "light");
  const [snapshot, setSnapshot] = useState<DashboardSnapshot | null>(null);
  const [platformPortraits, setPlatformPortraits] = useState<PlatformPortrait[]>([]);
  const [results, setResults] = useState<PlatformResult[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>("");
  const [studioRecoveryErrors, setStudioRecoveryErrors] = useState<Record<string, string>>({});
  const [toast, setToast] = useState<string>("");
  const [updateState, setUpdateState] = useState<AppUpdateState>({ status: "idle", currentVersion: "…" });
  const [platformAutomation, setPlatformAutomation] = useState<PlatformAutomationState>({
    phase: "idle", label: "", detail: "", pendingCount: 0, current: null, total: null, startedAt: null,
  });
  const actionGateRef = useRef(new InteractionGate());
  const updateGateRef = useRef(new InteractionGate());
  const refreshSequenceRef = useRef(0);
  const portraitLoadSequenceRef = useRef(0);
  const resultLoadSequenceRef = useRef(0);
  const [libraryRevision, setLibraryRevision] = useState(0);
  const [tabBarCompact, setTabBarCompact] = useState(false);
  const [moreNavigationOpen, setMoreNavigationOpen] = useState(false);
  const pageContentRef = useRef<HTMLDivElement>(null);
  const lastScrollTopRef = useRef(0);
  const dashboardResultRefreshKey = snapshot?.jobs
    .map((job) => `${job.id}:${job.status}:${job.updatedAt}`)
    .join("|") ?? "";
  const studioSubmitting = snapshot?.jobs.some(job => job.projectId === selectedProjectId && job.kind === "generation" && ["queued", "submitting"].includes(job.status)) ?? false;

  const navigate = useCallback((nextPage: PageKey) => {
    setPage(nextPage);
    setTabBarCompact(false);
    setMoreNavigationOpen(false);
    window.requestAnimationFrame(() => pageContentRef.current?.scrollTo({ top: 0, behavior: "auto" }));
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("xinying:theme", theme);
  }, [theme]);

  useEffect(() => {
    const content = pageContentRef.current;
    if (!content) return;
    lastScrollTopRef.current = content.scrollTop;
    const onScroll = () => {
      const next = content.scrollTop;
      const delta = next - lastScrollTopRef.current;
      if (next < 28) setTabBarCompact(false);
      else if (delta > 5) setTabBarCompact(true);
      else if (delta < -5) setTabBarCompact(false);
      lastScrollTopRef.current = next;
    };
    content.addEventListener("scroll", onScroll, { passive: true });
    return () => content.removeEventListener("scroll", onScroll);
  }, [page]);

  const refresh = useCallback(async (clearPreviousError = false, requiredProjectId?: string) => {
    const sequence = ++refreshSequenceRef.current;
    try {
      let next = await window.xinying.dashboard({ includeLibraries: false });
      if (sequence !== refreshSequenceRef.current) return false;
      // Replay committed local transitions before mounting or refreshing an
      // editor. A stale browser recovery must never overwrite a restored draft.
      let recoveryErrors: Record<string, string> = {};
      for (let attempt = 0; ; attempt++) {
        const outcomes = await Promise.all(next.projects.map(async project => {
          try { return { id: project.id, ready: await reconcileStudioHandoffs(project, after => window.xinying.projects.studioHandoffs(project.id, after)), error: "" }; }
          catch (cause) { return { id: project.id, ready: true, error: userFacingError(cause) }; }
        }));
        if (sequence !== refreshSequenceRef.current) return false;
        if (outcomes.every(item => item.ready)) {
          recoveryErrors = Object.fromEntries(outcomes.filter(item => item.error).map(item => [item.id, item.error])); break;
        }
        if (attempt >= 2) throw new Error("工作台内容正在更新，已保留草稿，请稍后刷新");
        next = await window.xinying.dashboard({ includeLibraries: false });
      }
      setStudioRecoveryErrors(recoveryErrors);
      setSnapshot(next);
      setSelectedProjectId((current) => next.projects.some((project) => project.id === current) ? current : next.projects[0]?.id || "");
      const messages = Object.values(recoveryErrors);
      if (messages.length) setError(`工作台缓存核对未完成：${messages[0]}。其他项目、设置和结果库仍可使用。`);
      else if (clearPreviousError) setError("");
      return requiredProjectId ? !recoveryErrors[requiredProjectId] : messages.length === 0;
    } catch (cause) {
      if (sequence === refreshSequenceRef.current) setError(userFacingError(cause));
      return false;
    }
  }, []);

  useEffect(() => {
    void refresh(true);
    const delay = page === "studio" && studioSubmitting ? 3_000 : page === "jobs" ? 6_000 : page === "dashboard" ? 12_000 : 20_000;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible" && !actionGateRef.current.isActive) void refresh();
    }, delay);
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible" && !actionGateRef.current.isActive) void refresh();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [page, refresh, studioSubmitting]);

  useEffect(() => {
    const sequence = ++portraitLoadSequenceRef.current;
    if (!selectedProjectId || (page !== "studio" && page !== "portraits")) {
      setPlatformPortraits([]);
      return;
    }
    void window.xinying.portraits.platformList(selectedProjectId).then((items) => {
      if (sequence === portraitLoadSequenceRef.current) setPlatformPortraits(items);
    }).catch((cause) => {
      if (sequence === portraitLoadSequenceRef.current) setError(userFacingError(cause));
    });
  }, [page, selectedProjectId, libraryRevision]);

  useEffect(() => {
    const sequence = ++resultLoadSequenceRef.current;
    if (page === "dashboard") {
      void window.xinying.results.list().then((items) => {
        if (sequence === resultLoadSequenceRef.current) setResults(items);
      }).catch((cause) => {
        if (sequence === resultLoadSequenceRef.current) setError(userFacingError(cause));
      });
      return;
    }
    if (!selectedProjectId || page !== "results") {
      setResults([]);
      return;
    }
    void window.xinying.results.list(selectedProjectId).then((items) => {
      if (sequence === resultLoadSequenceRef.current) setResults(items);
    }).catch((cause) => {
      if (sequence === resultLoadSequenceRef.current) setError(userFacingError(cause));
    });
  }, [page, selectedProjectId, libraryRevision, dashboardResultRefreshKey]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 2_500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    void window.xinying.updates.state().then(setUpdateState).catch((cause) => {
      setUpdateState((current) => ({ ...current, status: "error", message: userFacingError(cause) }));
    });
    return window.xinying.updates.onStateChange(setUpdateState);
  }, []);

  useEffect(() => window.xinying.session.onLoginCompleted(() => {
    navigate("dashboard");
    setToast("飞书登录成功，已返回工作台");
    void refresh(true);
  }), [navigate, refresh]);

  useEffect(() => window.xinying.platformView.onAutomationStateChange(setPlatformAutomation), []);

  useEffect(() => {
    if (snapshot?.platformAutomation) setPlatformAutomation(snapshot.platformAutomation);
  }, [snapshot?.platformAutomation]);

  const handleUpdate = async () => {
    if (!updateGateRef.current.tryEnter()) return;
    try {
      if (updateState.status === "downloaded") {
        if (confirm("新版已经下载完成。现在重启心影Pro并安装更新？")) await window.xinying.updates.install();
        return;
      }
      setUpdateState((current) => ({ ...current, status: current.status === "available" ? "downloading" : "checking", message: "正在连接更新服务…" }));
      const next = updateState.status === "available"
        ? await window.xinying.updates.download()
        : await window.xinying.updates.check();
      setUpdateState(next);
    } catch (cause) {
      setUpdateState((current) => ({ ...current, status: "error", message: userFacingError(cause) }));
    } finally {
      updateGateRef.current.leave();
    }
  };

  const updateResultAnnotations = useCallback((updates: ResultAnnotationUpdate[]) => {
    // Don't let an older library read overwrite a just-completed local edit.
    ++resultLoadSequenceRef.current;
    setResults(current => {
      const groups = resultAnnotationGroups(current);
      const byId = new Map<string, ResultAnnotationUpdate>();
      for (const update of updates) {
        for (const alias of groups.get(update.id) ?? []) byId.set(alias.id, update);
      }
      return current.map(item => {
        const update = byId.get(item.id);
        return update ? { ...item, marked: update.marked, clipMarkersMs: update.clipMarkersMs ?? item.clipMarkersMs } : item;
      });
    });
  }, []);

  const changeClipMarker = useCallback(async (id: string, timeMs: number, enabled: boolean) => {
    try {
      const clipMarkersMs = await window.xinying.results.setClipMarker(id, timeMs, enabled);
      ++resultLoadSequenceRef.current;
      setResults(current => {
        const aliases = new Set((resultAnnotationGroups(current).get(id) ?? []).map(item => item.id));
        return current.map(item => aliases.has(item.id) ? { ...item, clipMarkersMs, marked: enabled || item.marked } : item);
      });
      setToast((enabled ? "已打点并收藏 " : "已删除打点 ") + markerTimeLabel(timeMs));
    } catch (cause) { setError(userFacingError(cause)); }
  }, []);

  const run = async (action: () => Promise<unknown>, success?: string) => {
    if (!actionGateRef.current.tryEnter()) {
      setToast("上一项操作正在处理，请稍候");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await action();
      await refresh();
      setLibraryRevision((current) => current + 1);
      if (success) setToast(success);
    } catch (cause) {
      setError(userFacingError(cause));
    } finally {
      actionGateRef.current.leave();
      setBusy(false);
    }
  };

  const selectedProject = snapshot?.projects.find((project) => project.id === selectedProjectId) ?? null;
  const selectedPlatformWorkspace = snapshot?.platformCatalog.workspaces.find((workspace) => workspace.id === selectedProject?.platformWorkspaceId);
  const selectedPlatformProject = snapshot?.platformCatalog.projects.find((project) => project.id === selectedProject?.platformProjectId);
  const session = snapshot?.session;

  return (
    <div className={`app-shell ${tabBarCompact ? "tabbar-is-compact" : ""}`} aria-busy={busy}>
      <aside className="sidebar" aria-hidden="true" />

      <main className="main-content">
        <header className="topbar">
          <div className="topbar-leading"><AppLogo /><div className="breadcrumb"><span>工作空间</span><ChevronRight size={14} /><strong>{navigation.find((item) => item.key === page)?.label}</strong></div></div>
          <div className="topbar-actions">
            <button className="platform-context-button" onClick={() => navigate("projects")} title="切换个人/团队空间或心影项目"><Building2 size={15} /><span><small>{selectedPlatformWorkspace?.kind === "personal" ? "个人空间" : selectedPlatformWorkspace?.name ?? "尚未选择心影空间"}</small><strong>{selectedPlatformProject?.name ?? (selectedProject?.platformProjectId ? selectedProject.name : "选择项目后开始生成")}</strong></span><ChevronRight size={14} /></button>
            <button className={`connection-chip connection-${session?.status ?? "unknown"}`} onClick={() => { if (session?.status !== "logged-in") { navigate("platform"); void run(() => window.xinying.session.openLogin()); } }} title={session?.status === "logged-in" ? session.accountLabel ?? "心影连接正常" : "登录心影"}><span className="session-dot" /><span>{session?.status === "logged-in" ? "心影已连接" : session?.status === "needs-human" ? "等待扫码" : "登录心影"}</span>{session?.status !== "logged-in" && <LogIn size={14} />}</button>
          </div>
        </header>

        {error && <div className="error-banner"><ShieldAlert size={17} /><span>{error}</span><button onClick={() => setError("")}>×</button></div>}
        {toast && <div className="toast"><CheckCircle2 size={17} />{toast}</div>}

        <div className={`page-content ${page === "platform" ? "page-content-platform" : page === "director" ? "page-content-director" : ""}`} ref={pageContentRef}>
          {!snapshot ? <div className="loading-screen"><div className="loader" /><span>正在载入本地工作台…</span></div> : (
            <div key={page} className={`page-stage page-stage-${page}`}>
              {page === "dashboard" && <DashboardPage snapshot={snapshot} results={results} activeProject={selectedProject} theme={theme} onNavigate={navigate} onOpenProject={(projectId) => { setSelectedProjectId(projectId); navigate("studio"); }} />}
              {page === "projects" && <PlatformProjectsPage snapshot={snapshot} run={run} onOpened={async (project) => { await refresh(); setSelectedProjectId(project.id); navigate("studio"); }} />}
              {page === "studio" && (studioRecoveryErrors[selectedProjectId]
                ? <EmptyState title="工作台草稿待核对" description={studioRecoveryErrors[selectedProjectId]} action={<button type="button" className="button ghost" onClick={() => void refresh(true)}>重新核对本机草稿</button>} />
                : <StudioPage key={`${selectedProject?.id ?? "unbound"}:${selectedProject?.studioHandoff?.id ?? "legacy"}`} project={selectedProject} platformProjectName={selectedPlatformProject?.name} onConversationOpened={async () => { await refresh(); }} projects={snapshot.projects} portraits={snapshot.portraits} platformPortraits={platformPortraits} jobs={snapshot.jobs} onSelect={setSelectedProjectId} onNavigate={navigate} run={run} onOpenPlatform={(url) => run(async () => { await window.xinying.session.openUrl(url); navigate("platform"); })} onDelete={(id) => run(async () => { await window.xinying.projects.remove(id); setSelectedProjectId(""); navigate("dashboard"); }, "项目及其本地素材已删除")} />)}
              {page === "portraits" && <PortraitsPage portraits={snapshot.portraits} platformPortraits={platformPortraits} projects={snapshot.projects} selectedProject={selectedProject} workspaceName={selectedPlatformWorkspace?.name ?? "当前心影空间"} onSelectProject={setSelectedProjectId} run={run} onNavigate={navigate} />}
              {page === "jobs" && <JobsPage jobs={snapshot.jobs} projects={snapshot.projects} portraits={snapshot.portraits} run={run} />}
              {page === "results" && <ResultsPage results={results} projects={snapshot.projects} selectedProject={selectedProject} onSelectProject={setSelectedProjectId} run={run} changeClipMarker={changeClipMarker} onAnnotationsChanged={updateResultAnnotations} />}
              {page === "codex" && <CodexExtensionPage />}
              {page === "director" && <AiDirectorPage projectId={selectedProject?.id} projectName={selectedProject?.name} onSettings={() => navigate("settings")} onPlanApplied={async result => {
                if (!await refresh(false, result.project.id)) throw new Error("生成方案已保存，界面交接尚未完成；请刷新或重启 APP，勿清理本机缓存");
                setSelectedProjectId(result.project.id); navigate("studio"); setToast("生成方案已填入工作台，尚未上传或提交生成");
              }} onWorkbenchRestored={async result => {
                if (!await refresh(false, result.project.id)) throw new Error("工作台已恢复，界面缓存交接尚未完成；请刷新或重启 APP，勿清理本机缓存");
                setSelectedProjectId(result.project.id); navigate("studio"); setToast("工作台已恢复，恢复前草稿另有备份；未上传或生成");
              }} onGenerationStarted={async submission => {
                await refresh();
              }} />}
              {page === "settings" && <div className="connection-settings"><AiSettings /><OfficialMcpSettings projects={snapshot.projects} selectedProjectId={selectedProject?.id ?? ""} onChanged={() => refresh()} /><TypeSafeSettingsPage /></div>}
              {page === "platform" && <PlatformPanel />}
            </div>
          )}
        </div>
      </main>
      <GlobalTabBar page={page} compact={tabBarCompact} moreOpen={moreNavigationOpen} theme={theme} updateState={updateState} busy={busy} onNavigate={navigate} onExpand={() => setTabBarCompact(false)} onToggleMore={() => setMoreNavigationOpen((current) => !current)} onToggleTheme={() => setTheme((current) => current === "light" ? "dark" : "light")} onUpdate={() => void handleUpdate()} onRefresh={() => void refresh(true)} />
      {(busy || platformAutomation.phase !== "idle") && <div className="busy-overlay" role="status" aria-live="polite"><div className="loader" /><span><strong>{platformAutomation.phase === "queued" ? `排队等待：${platformAutomation.label}` : platformAutomation.label || "正在处理…"}</strong><small>{platformAutomation.detail || (busy ? "正在更新本地工作台" : "")}{platformAutomation.pendingCount > 0 ? ` · 后面还有 ${platformAutomation.pendingCount} 项` : ""}</small>{platformAutomation.total && platformAutomation.current !== null ? <em>{platformAutomation.current} / {platformAutomation.total}</em> : null}</span></div>}
    </div>
  );
}

function TypeSafeSettingsPage() {
  const [status, setStatus] = useState<TypeSafeSettingsStatus | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [working, setWorking] = useState<"" | "save" | "test" | "clear">("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const refreshStatus = useCallback(async () => {
    try {
      setStatus(await window.xinying.typeSafe.status());
      setError("");
    } catch (cause) {
      setError(userFacingError(cause));
    }
  }, []);

  useEffect(() => { void refreshStatus(); }, [refreshStatus]);

  const connectionMessage = (jevAvailable: boolean, latencyMs: number) => jevAvailable
    ? `连接成功 · Jev 可用 · ${latencyMs}ms`
    : `连接成功，但账号暂未返回 Jev 模型 · ${latencyMs}ms`;

  const saveAndTest = async () => {
    if (!apiKey.trim() || working) return;
    setWorking("save");
    setError("");
    setMessage("");
    try {
      const result = await window.xinying.typeSafe.save(apiKey);
      setStatus(result);
      setApiKey("");
      setMessage(connectionMessage(result.jevAvailable, result.latencyMs));
    } catch (cause) {
      setError(userFacingError(cause));
      await refreshStatus();
    } finally {
      setWorking("");
    }
  };

  const testConnection = async () => {
    if (working) return;
    setWorking("test");
    setError("");
    setMessage("");
    try {
      const result = await window.xinying.typeSafe.test();
      setStatus(result);
      setMessage(connectionMessage(result.jevAvailable, result.latencyMs));
    } catch (cause) {
      setError(userFacingError(cause));
    } finally {
      setWorking("");
    }
  };

  const clearKey = async () => {
    if (working || !confirm("删除这台电脑上保存的 TypeSafe API Key？")) return;
    setWorking("clear");
    setError("");
    setMessage("");
    try {
      const next = await window.xinying.typeSafe.clear();
      setStatus(next);
      setMessage(next.source === "environment" ? "已删除 APP 密钥，当前仍在使用系统环境变量" : "本机 TypeSafe API Key 已删除");
    } catch (cause) {
      setError(userFacingError(cause));
    } finally {
      setWorking("");
    }
  };

  const sourceLabel = status?.source === "app" ? "APP 本机安全存储"
    : status?.source === "environment" ? "系统环境变量"
      : "未配置";

  return <div className="typesafe-settings-page">
    <div className="page-heading">
      <div><span className="eyebrow">INTELLIGENCE</span><h1>TypeSafe Jev</h1><p>为素材人物路由、自动报错恢复和心影网页控件自愈提供快速、结构化的判断。每台电脑单独配置，不随项目或 GitHub 同步。</p></div>
      <span className={`typesafe-state ${status?.configured ? "configured" : "unconfigured"}`}><span />{status?.configured ? "已激活" : "未激活"}</span>
    </div>

    <section className="typesafe-key-panel panel">
      <div className="typesafe-key-icon"><KeyRound size={30} /></div>
      <div className="typesafe-key-copy">
        <span className="eyebrow">API CREDENTIAL</span>
        <h2>连接 TypeSafe</h2>
        <p>密钥使用系统安全存储加密，仅在 Electron 主进程调用 TypeSafe；页面、Codex、日志和生成清单都拿不到明文。</p>
        <div className="typesafe-current-key"><ShieldCheck size={16} /><span><small>当前来源</small><strong>{sourceLabel}{status?.maskedKey ? ` · ${status.maskedKey}` : ""}</strong></span></div>
      </div>
      <div className="typesafe-key-form">
        <label htmlFor="typesafe-api-key">TypeSafe API Key</label>
        <input id="typesafe-api-key" type="password" autoComplete="new-password" value={apiKey} onChange={(event) => setApiKey(event.target.value)} placeholder={status?.configured ? "输入新 Key 可替换当前配置" : "粘贴 apikey_…"} />
        <div>
          <button className="button primary" disabled={!apiKey.trim() || Boolean(working) || status?.secureStorageAvailable === false} onClick={() => void saveAndTest()}>{working === "save" || working === "test" && Boolean(apiKey) ? <RefreshCw size={15} className="spinning" /> : <KeyRound size={15} />}保存并测试</button>
          <button className="button secondary" disabled={!status?.configured || Boolean(working)} onClick={() => void testConnection()}>{working === "test" ? <RefreshCw size={15} className="spinning" /> : <Activity size={15} />}测试连接</button>
          <button className="button ghost" disabled={status?.source !== "app" || Boolean(working)} onClick={() => void clearKey()}><Trash2 size={15} />删除本机 Key</button>
        </div>
      </div>
    </section>

    {status?.secureStorageAvailable === false && <div className="extension-notice error"><ShieldAlert size={17} /><span>当前系统安全存储不可用。为避免明文落盘，APP 不会保存 API Key；可暂时使用系统环境变量 TYPESAFE_API_KEY。</span></div>}
    {message && <div className="extension-notice success"><CheckCircle2 size={17} /><span>{message}</span></div>}
    {error && <div className="extension-notice error"><ShieldAlert size={17} /><span>{error}</span></div>}

    <div className="typesafe-feature-grid">
      <section><span className="eyebrow">MEDIA ROUTING</span><h3>素材上传路由</h3><p>开启官网自动图片审核时，图片直接交给心影，不调用 Jev。含人物视频及未开启自动审核的图片仍先复用 SHA-256 检查缓存；视觉证据不稳时才交给 Jev 判断。</p></section>
      <section><span className="eyebrow">RECOVERY</span><h3>自动报错恢复</h3><p>把连接中断、页面变化、平台繁忙和需要人工处理区分开，决定有限重试或安全暂停，避免盲目重复提交。</p></section>
      <section><span className="eyebrow">PRIVACY</span><h3>不上传图片给 Jev</h3><p>Jev 只接收结构化状态与检查摘要，不读取图片、视频、心影 Cookie 或飞书登录信息。</p></section>
    </div>
  </div>;
}

function CodexExtensionPage() {
  const [status, setStatus] = useState<CodexExtensionStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [openingFolder, setOpeningFolder] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const statusGateRef = useRef(new InteractionGate());
  const operationGateRef = useRef(new InteractionGate());

  const refreshStatus = useCallback(async () => {
    if (!statusGateRef.current.tryEnter()) return;
    setLoading(true);
    try {
      setStatus(await window.xinying.codexExtension.status());
      setError("");
    } catch (cause) {
      setError(userFacingError(cause));
    } finally {
      statusGateRef.current.leave();
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refreshStatus(); }, [refreshStatus]);

  const install = async () => {
    if (!status) return;
    const replaceExisting = status.conflict;
    if (replaceExisting && !confirm("检测到同名的现有 Skill。心影Pro会先完整备份它，再安装受管版本。继续吗？")) return;
    if (!operationGateRef.current.tryEnter()) return;
    setWorking(true);
    setError("");
    setMessage("");
    try {
      const result = await window.xinying.codexExtension.install(replaceExisting);
      setStatus(result);
      setMessage(result.backupPath
        ? `安装完成；原 Skill 已备份到 ${result.backupPath}。请新建 Codex 任务或重启 Codex 后使用。`
        : "安装完成。请新建 Codex 任务或重启 Codex 后使用。");
    } catch (cause) {
      setError(userFacingError(cause));
    } finally {
      operationGateRef.current.leave();
      setWorking(false);
    }
  };

  const openExtensionFolder = async () => {
    if (!operationGateRef.current.tryEnter()) return;
    setOpeningFolder(true);
    setError("");
    try {
      await window.xinying.codexExtension.openFolder();
    } catch (cause) {
      setError(userFacingError(cause));
    } finally {
      operationGateRef.current.leave();
      setOpeningFolder(false);
    }
  };

  const actionLabel = status?.state === "conflict" ? "备份现有 Skill 并安装"
    : status?.state === "update-available" ? "更新 Codex 扩展"
      : status?.state === "installed" ? "重新安装"
        : "安装到 Codex";
  const stateLabel = status?.state === "installed" ? "已就绪"
    : status?.state === "update-available" ? "可更新"
      : status?.state === "conflict" ? "需要确认"
        : status?.state === "source-missing" ? "资源缺失"
          : "未安装";

  return <div className="codex-extension-page">
    <div className="page-heading">
      <div><span className="eyebrow">CODEX EXTENSION</span><h1>让 Codex 直接指挥心影Pro</h1><p>可选的外部 Codex 集成，内置 AI 导演无需安装此扩展。手动安装后，外部 Codex 可将定稿提示词、参考素材与生成数量交给本机心影Pro执行。</p></div>
      <button className="button ghost" disabled={loading} onClick={() => void refreshStatus()}><RefreshCw size={15} className={loading ? "spinning" : ""} />刷新状态</button>
    </div>

    <section className="codex-extension-hero panel">
      <div className="codex-extension-icon"><Bot size={38} /></div>
      <div className="codex-extension-summary">
        <div><span className={`extension-state extension-${status?.state ?? "loading"}`}><span />{loading ? "检测中" : stateLabel}</span><small>心影Pro × Codex</small></div>
        <h2>心影Pro MCP + 自动生成 Skill</h2>
        <p>{status?.message ?? "正在检测本机 Codex 扩展目录…"}</p>
      </div>
      <div className="codex-extension-actions">
        <button className="button primary" disabled={!status?.available || working || loading} onClick={() => void install()}>{working ? <RefreshCw size={16} className="spinning" /> : <Download size={16} />}{working ? "安装中…" : actionLabel}</button>
        <button className="button ghost" disabled={!status || working || openingFolder} onClick={() => void openExtensionFolder()}>{openingFolder ? <RefreshCw size={15} className="spinning" /> : <FolderKanban size={15} />}{openingFolder ? "打开中…" : "打开扩展目录"}</button>
      </div>
    </section>

    {message && <div className="extension-notice success"><CheckCircle2 size={17} /><span>{message}</span></div>}
    {error && <div className="extension-notice error"><ShieldAlert size={17} /><span>{error}</span></div>}

    <div className="codex-extension-grid">
      <section className="panel extension-detail-card"><span className="eyebrow">INSTALLATION</span><h3>安装状态</h3><dl><div><dt>APP内置版本</dt><dd>{status?.currentVersion ?? "—"}</dd></div><div><dt>已安装版本</dt><dd>{status?.installedVersion ?? "未安装"}</dd></div><div><dt>MCP连接器</dt><dd>{status?.mcpConfigured ? `已注册（${status.mcpServerName}）` : "未注册"}</dd></div><div><dt>扩展更新</dt><dd>仅在此页手动更新，APP启动不修改外部 Codex</dd></div></dl></section>
      <section className="panel extension-detail-card"><span className="eyebrow">LOCAL PATH</span><h3>本机位置</h3><dl><div><dt>Codex目录</dt><dd title={status?.codexHome}>{status?.codexHome ?? "检测中…"}</dd></div><div><dt>Skill目录</dt><dd title={status?.skillPath}>{status?.skillPath ?? "检测中…"}</dd></div><div><dt>CLI启动器</dt><dd title={status?.launcherPath ?? undefined}>{status?.launcherPath ?? "安装时自动生成"}</dd></div></dl></section>
      <section className="panel extension-detail-card extension-workflow-card"><span className="eyebrow">WORKFLOW</span><h3>同事怎么使用</h3><ol><li><b>1</b><span>安装心影Pro并用飞书登录自己的心影账号</span></li><li><b>2</b><span>在此页点击“安装到 Codex”，随后新建一次 Codex 任务</span></li><li><b>3</b><span>在 Codex 中完成 Seedance 提示词后说“用心影Pro生成 N 条”</span></li></ol></section>
    </div>

    <section className="extension-safety panel"><ShieldAlert size={18} /><div><strong>授权与费用仍由每位使用者控制</strong><span>Skill只在用户明确要求生成时才提交并可能扣费；不会读取 Cookie、Token、二维码，也不会绕过登录、审核、额度或付费确认。</span></div></section>
  </div>;
}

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

  if (!failed && imageUrl) {
    return <img src={imageUrl} alt="" onError={() => setFailed(true)} />;
  }
  if (!failed && videoUrl) {
    return <video src={videoUrl} muted playsInline preload="metadata" onError={() => setFailed(true)} aria-hidden="true" />;
  }
  return <img src={dashboardDirector} alt="" style={{ objectPosition: fallbackPosition }} />;
}

function DashboardPage({ snapshot, results, activeProject, theme, onNavigate, onOpenProject }: { snapshot: DashboardSnapshot; results: PlatformResult[]; activeProject: Project | null | undefined; theme: "light" | "dark"; onNavigate: (page: PageKey) => void; onOpenProject: (projectId: string) => void }) {
  const [ceoMode, setCeoMode] = useState(false);
  const featuredProject = activeProject ?? snapshot.projects[0];
  const featuredJob = featuredProject ? snapshot.jobs.find((job) => job.projectId === featuredProject.id) : undefined;
  const featuredProgress = featuredJob?.progress ?? (featuredJob?.status === "completed" ? 100 : null);
  const featuredStatus = featuredJob ? statusLabels[featuredJob.status] : featuredProject ? "项目已就绪" : "等待选择项目";
  const featuredIndeterminate = Boolean(featuredJob && featuredProgress === null && ["queued", "submitting", "running"].includes(featuredJob.status));
  const featuredProgressLabel = !featuredProject ? "未选择" : !featuredJob ? "待生成" : featuredProgress === null ? featuredStatus : `${featuredProgress}%`;
  const latestResultByProject = new Map<string, PlatformResult>();
  for (const result of [...results].sort((left, right) => right.createdAt.localeCompare(left.createdAt))) {
    if (result.available && !latestResultByProject.has(result.projectId)) latestResultByProject.set(result.projectId, result);
  }
  useEffect(() => {
    if (theme === "dark") setCeoMode(false);
  }, [theme]);
  const ceoActive = theme === "light" && ceoMode;
  return <div className="dashboard-page">
    <section className={`hero-panel dashboard-feature ${ceoActive ? "is-ceo" : ""}`}>
      {theme === "light" && <button type="button" className={`hero-ceo-toggle ${ceoActive ? "is-active" : ""}`} aria-pressed={ceoActive} onClick={() => setCeoMode((current) => !current)}><span aria-hidden="true" />CEO</button>}
      <div className="hero-visual" aria-hidden="true"><img className="hero-image-light" src={dashboardDirector} alt="" /><img className="hero-image-ceo" src={dashboardCeo} alt="" /><img className="hero-image-dark" src={dashboardDirectorDark} alt="" /></div>
      <div className="hero-copy"><span className="eyebrow">CREATIVE OPERATIONS</span><h1 key={ceoActive ? "ceo" : "director"}>{ceoActive ? <>深入贯彻潘总的All in AI伟大思想，<br />让心影发挥极致产能。</> : "心影让你当指挥家，心影Pro让你直接把片交了。"}</h1><p>整理参考图、锁定编号、管理虚拟人像与生成任务；需要时随时切回心影原网页。</p><div className="hero-actions"><button className="button primary" onClick={() => onNavigate("studio")}><Clapperboard size={17} />进入生成工作台</button><button className="button ghost" onClick={() => onNavigate("platform")}><ExternalLink size={17} />打开心影原网页</button></div></div>
      <div className="featured-project-glass">
        <div className="featured-project-title"><span>{featuredProject ? "当前项目" : "创作空间"}</span><strong>{featuredProject?.name ?? "选择项目后开始生成"}</strong></div>
        <div className="featured-specs"><span>{featuredProject ? modeLabels[featuredProject.mode] : "Seedance"}</span>{featuredProject && <><i /><span>{featuredProject.aspectRatio}</span>{featuredProject.mode !== "image-generation" && <><i /><span>{featuredProject.duration}s</span></>}<i /><span>{resolutionLabel(featuredProject.resolution)}</span></>}</div>
        <div className={`featured-progress ${featuredIndeterminate ? "indeterminate" : ""}`}><span><b>{featuredStatus}</b><em>{featuredProgressLabel}</em></span><div><i style={featuredProgress === null ? undefined : { transform: `scaleX(${featuredProgress / 100})` }} /></div></div>
        <button className="button primary featured-continue" onClick={() => featuredProject ? onOpenProject(featuredProject.id) : onNavigate("projects")}><span>{featuredProject ? "继续创作" : "选择项目"}</span><ChevronRight size={16} /></button>
      </div>
    </section>
    <section className="dashboard-spaces">
      <div className="dashboard-section-heading"><div><span className="eyebrow">CREATIVE SPACES</span><h2>创作空间</h2></div><button className="button ghost" onClick={() => onNavigate("projects")}>查看全部<ChevronRight size={14} /></button></div>
      <div className="dashboard-cover-strip">
        {snapshot.projects.slice(0, 8).map((project, index) => <button className="dashboard-cover-card" key={project.id} onClick={() => onOpenProject(project.id)}>
          <DashboardCoverMedia result={latestResultByProject.get(project.id)} fallbackPosition={`${54 + (index % 3) * 7}% center`} />
          <span className="dashboard-cover-shade" aria-hidden="true" />
          <span className="dashboard-cover-copy"><strong>{project.name}</strong><small>{modeLabels[project.mode]} · {project.aspectRatio} · {project.mode === "image-generation" ? resolutionLabel(project.resolution) : `${project.duration}s`}</small></span>
        </button>)}
        {!snapshot.projects.length && <button className="dashboard-cover-card dashboard-cover-empty" onClick={() => onNavigate("projects")}><span><Plus size={25} /><strong>建立第一个项目</strong><small>从心影空间选择项目与对话</small></span></button>}
      </div>
    </section>
  </div>;
}

function PlatformProjectsPage({ snapshot, run, onOpened }: { snapshot: DashboardSnapshot; run: (action: () => Promise<unknown>, success?: string) => Promise<void>; onOpened: (project: Project) => void | Promise<void> }) {
  const catalog = snapshot.platformCatalog;
  const [workspaceId, setWorkspaceId] = useState(catalog.currentWorkspaceId || catalog.workspaces[0]?.id || "");
  const [query, setQuery] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [conversationProject, setConversationProject] = useState<PlatformProject | null>(null);
  const [conversationChanging, setConversationChanging] = useState(false);
  const conversationDialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (conversationProject && !conversationDialogRef.current?.open) conversationDialogRef.current?.showModal();
  }, [conversationProject?.id]);
  const [form, setForm] = useState<PlatformProjectCreateInput>({ workspaceId, name: "", customer: catalog.customerOptions[0] ?? "", creationType: catalog.creationTypeOptions[0] ?? "" });
  useEffect(() => {
    if (!catalog.workspaces.some((workspace) => workspace.id === workspaceId)) setWorkspaceId(catalog.currentWorkspaceId || catalog.workspaces[0]?.id || "");
  }, [catalog.syncedAt, workspaceId]);
  useEffect(() => setForm((current) => ({ ...current, workspaceId })), [workspaceId]);
  const workspace = catalog.workspaces.find((item) => item.id === workspaceId);
  const normalizedQuery = query.trim().toLocaleLowerCase("zh-CN");
  const projects = catalog.projects.filter((project) => project.workspaceId === workspaceId && project.available && (!normalizedQuery || `${project.name} ${project.shortId}`.toLocaleLowerCase("zh-CN").includes(normalizedQuery)));
  const openCreate = () => {
    setForm({ workspaceId, name: "", customer: workspace?.kind === "team" ? catalog.customerOptions[0] ?? "" : "", creationType: catalog.creationTypeOptions[0] ?? "" });
    setCreateOpen(true);
  };
  const create = () => run(async () => {
    const created = await window.xinying.platformProjects.create(form);
    setCreateOpen(false);
    await onOpened(created);
  }, "心影项目已创建并进入生成工作台");
  const chooseProject = (project: PlatformProject) => {
    setConversationProject(project);
    setConversationChanging(false);
  };
  const boundLocalProject = conversationProject
    ? snapshot.projects.find((project) => project.platformProjectId === conversationProject.id)
    : null;
  const boundSessionId = platformSessionId(boundLocalProject?.platformUrl);
  return <div className="platform-projects-page">
    <div className="page-heading"><div><span className="eyebrow">XINYING WORKSPACES</span><h1>空间、项目与对话</h1><p>选择项目后再选择已有对话；后续手工或 Codex 生成都会继续追加到同一条对话，便于复用上一条。</p></div><div className="heading-actions"><button className="button secondary" onClick={() => run(() => window.xinying.platformProjects.sync(), "空间与项目目录已同步")}><RefreshCw size={15} />同步心影</button><button className="button primary" disabled={!workspaceId} onClick={openCreate}><FolderPlus size={16} />在当前空间新建项目</button></div></div>
    <section className="workspace-switcher panel"><div className="workspace-tabs">{catalog.workspaces.map((item) => <button key={item.id} className={item.id === workspaceId ? "active" : ""} onClick={() => setWorkspaceId(item.id)}>{item.kind === "personal" ? <CircleUserRound size={18} /> : <UsersRound size={18} />}<span><strong>{item.name}</strong><small>{item.kind === "personal" ? "仅自己可见" : "团队成员互通"}</small></span>{item.isCurrent && <em>心影当前</em>}</button>)}</div>{!catalog.workspaces.length && <EmptyState title="尚未同步心影空间" description="保持飞书登录后点击“同步心影”，APP 会读取个人空间、团队空间和各自的项目。" action={<button className="button primary" onClick={() => run(() => window.xinying.platformProjects.sync(), "空间与项目目录已同步")}><RefreshCw size={16} />立即同步</button>} />}</section>
    {workspace && <section className="panel platform-project-list"><div className="panel-heading compact"><div><span className="eyebrow">{workspace.kind === "personal" ? "PRIVATE" : "TEAM SHARED"}</span><h2>{workspace.name}</h2><p>{workspace.description}</p></div><div className="portrait-toolbar"><input className="portrait-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索项目名称或 ID…" /><span className="library-count">{projects.length} 个项目</span></div></div><div className="platform-project-grid">{projects.map((project) => { const local = snapshot.projects.find((item) => item.platformProjectId === project.id); const sessionId = platformSessionId(local?.platformUrl); return <article key={project.id} className={`platform-project-card ${project.isCurrent ? "current" : ""}`}><div className="project-card-icon"><FolderKanban size={21} /></div><div><strong>{project.name}</strong><span>ID：{project.shortId || "同步后获取"}</span><small>{sessionId ? `已绑定对话 · ${sessionId.slice(0, 8)}` : workspace.kind === "personal" ? "私有项目 · 尚未绑定对话" : "团队共享项目 · 尚未绑定对话"}{project.isCurrent ? " · 心影当前" : ""}</small></div><button className="button secondary" onClick={() => chooseProject(project)}>{sessionId ? "管理已绑定对话" : "选择项目与对话"}</button></article>; })}{!projects.length && <EmptyState title={query ? "没有匹配的项目" : "当前空间暂无可见项目"} description={query ? "换一个项目名称或 ID 搜索。" : "可以直接在当前空间新建项目。"} />}</div></section>}
    {createOpen && <div className="modal-backdrop"><section className="confirm-modal platform-create-modal"><div className="modal-icon"><FolderPlus size={21} /></div><h2>在{workspace?.kind === "personal" ? "个人空间" : `团队空间「${workspace?.name}」`}新建项目</h2><p>创建成功后 APP 会自动进入该项目并建立内容生成会话。</p><div className="form-stack"><label>项目名称<input autoFocus value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} placeholder="例如：秋季汽车广告" /></label>{workspace?.kind === "team" && <label>所属客户<input list="platform-customer-options" value={form.customer} onChange={(event) => setForm((current) => ({ ...current, customer: event.target.value }))} placeholder="请选择心影中的客户" /><datalist id="platform-customer-options">{catalog.customerOptions.map((item) => <option value={item} key={item} />)}</datalist></label>}<label>视频创作类型<input list="platform-creation-options" value={form.creationType} onChange={(event) => setForm((current) => ({ ...current, creationType: event.target.value }))} placeholder="请选择视频创作类型" /><datalist id="platform-creation-options">{catalog.creationTypeOptions.map((item) => <option value={item} key={item} />)}</datalist></label></div><div className="modal-actions"><button className="button ghost" onClick={() => setCreateOpen(false)}>取消</button><button className="button primary" disabled={!form.name.trim() || (workspace?.kind === "team" && !form.customer.trim()) || !form.creationType.trim()} onClick={() => void create()}><FolderPlus size={16} />确认创建</button></div></section></div>}
    {conversationProject && createPortal(<dialog ref={conversationDialogRef} className="confirm-modal conversation-picker-modal" aria-label="选择项目对话" onCancel={(event) => { event.preventDefault(); if (!conversationChanging) setConversationProject(null); }}><div className="conversation-picker-title"><h2>选择对话</h2><button type="button" className="icon-button" aria-label="关闭对话选择" disabled={conversationChanging} onClick={() => setConversationProject(null)}><X size={18} /></button></div><ProjectConversations key={conversationProject.id} projectId={conversationProject.id} localProjectId={boundLocalProject?.id} projectName={conversationProject.name} selectedId={boundSessionId} onBusyChange={setConversationChanging} onOpened={async (opened) => { await onOpened(opened); setConversationProject(null); }} /><div className="modal-actions"><button type="button" className="button ghost" disabled={conversationChanging} onClick={() => setConversationProject(null)}>取消</button></div></dialog>, document.body)}
  </div>;
}

function StudioPage({ project, platformProjectName, onConversationOpened, projects, portraits, platformPortraits, jobs, onSelect, onNavigate, run, onOpenPlatform, onDelete }: { project: Project | null; platformProjectName?: string; onConversationOpened: () => Promise<void>; projects: Project[]; portraits: PortraitAsset[]; platformPortraits: PlatformPortrait[]; jobs: Job[]; onSelect: (id: string) => void; onNavigate: (page: PageKey) => void; run: (action: () => Promise<unknown>, success?: string) => Promise<void>; onOpenPlatform: (url: string) => Promise<void>; onDelete: (id: string) => Promise<void> }) {
  const [references, setReferences] = useState<ReferenceAsset[]>([]);
  const [sharedMedia, setSharedMedia] = useState<SharedMediaAsset[]>([]);
  const { draft, setDraft, saveDraft, saving, saveError } = useProjectDraft(project);
  const [preview, setPreview] = useState<SubmissionPreview | null>(null);
  const [generationCount, setGenerationCount] = useState(() => studioGenerationCount(project?.id));
  useEffect(() => { if (project) rememberStudioGenerationCount(project.id, generationCount, project.studioHandoff?.id ?? null); }, [project?.id, project?.studioHandoff?.id, generationCount]);
  const [authorizationTarget, setAuthorizationTarget] = useState<ReferenceAsset | null>(null);
  const [authorizationConsent, setAuthorizationConsent] = useState(false);
  const [authorizingReferenceIds, setAuthorizingReferenceIds] = useState<Set<string>>(() => new Set());
  const [referenceDeleteTarget, setReferenceDeleteTarget] = useState<ReferenceAsset | null>(null);
  const [sharedMediaDeleteTarget, setSharedMediaDeleteTarget] = useState<SharedMediaAsset | null>(null);
  const [conversationChanging, setConversationChanging] = useState(false);
  const beforeHistoryDraft = useRef<Partial<ProjectInput> | null>(null);
  const [historyUploading, setHistoryUploading] = useState(false);

  useEffect(() => {
    setConversationChanging(false);
    beforeHistoryDraft.current = null;
  }, [project?.id]);

  useEffect(() => {
    if (!project) return;
    let active = true;
    void Promise.all([window.xinying.references.list(project.id), window.xinying.sharedMedia.list()]).then(([nextReferences, nextSharedMedia]) => {
      if (!active) return;
      setReferences(nextReferences);
      setSharedMedia(nextSharedMedia);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [project?.id, project?.updatedAt]);

  if (!project || !project.platformProjectId || !project.platformUrl) return <EmptyState title="请先选择心影空间和项目" description="生成工作台只在已选择或新建的心影项目下启用，确保团队/个人内容进入正确的位置。" action={<button className="button primary" onClick={() => onNavigate("projects")}><Building2 size={16} />选择或新建心影项目</button>} />;
  const updateDraft = <K extends keyof ProjectInput>(key: K, value: ProjectInput[K]) => setDraft((current) => ({ ...current, [key]: value }));
  const reloadRefs = async () => {
    const [nextReferences, nextSharedMedia] = await Promise.all([window.xinying.references.list(project.id), window.xinying.sharedMedia.list()]);
    setReferences(nextReferences);
    setSharedMedia(nextSharedMedia);
    return nextReferences;
  };
  const profile = modelProfile(draft.modelName);
  const selectedPortraitIds = draft.portraitIds ?? [];
  const materialOrder = reconcileMaterialOrder(draft.materialOrder, selectedPortraitIds, references.map((reference) => reference.id));
  const availablePortraits = platformPortraits.filter((portrait) => portrait.available
    && (!portrait.workspaceId || portrait.workspaceId === project.platformWorkspaceId)
    && (portrait.ownerType !== "public" || selectedPortraitIds.includes(portrait.id)));
  const historyMaterials = draft.historySource ? resolveHistoryMaterials(draft.historySource, references, platformPortraits) : [];
  const editHistoryOrder = (order: string[]) => {
    setPreview(null);
    setDraft((current) => current.historySource ? { ...current, historySource: { ...current.historySource, materialOrder: order } } : current);
  };
  const uploadHistoryMaterial = (replaceKey?: string) => {
    if (!draft.historySource || historyUploading) return;
    const source = draft.historySource;
    setHistoryUploading(true);
    void run(async () => {
      await saveDraft();
      const added = await window.xinying.references.pickForHistory(project.id, Boolean(replaceKey));
      if (!added?.length) return;
      const nextReferences = await window.xinying.references.list(project.id);
      const order = historyMaterialOrder(source);
      const addedKeys = added.map((reference) => referenceMaterialKey(reference.id));
      const nextOrder = updateHistoryMaterialSelection(order, addedKeys, replaceKey);
      const historySource = { ...source, materialOrder: nextOrder };
      await window.xinying.projects.update(project.id, { historySource });
      setReferences(nextReferences);
      setSharedMedia(await window.xinying.sharedMedia.list());
      setPreview(null);
      setDraft((current) => ({ ...current, historySource }));
    }).finally(() => setHistoryUploading(false));
  };
  const selectedPortraits = selectedPortraitIds.map((id) => availablePortraits.find((portrait) => portrait.id === id)).filter((portrait): portrait is PlatformPortrait => Boolean(portrait));
  const referencesById = new Map(references.map((reference) => [reference.id, reference]));
  const portraitsById = new Map(selectedPortraits.map((portrait) => [portrait.id, portrait]));
  const materialLabels = assignMediaLabels(materialOrder.map((key) => {
    const item = parseMaterialKey(key);
    if (item?.kind === "portrait") return portraitsById.get(item.id)?.mediaKind ?? "unknown";
    const reference = item?.kind === "reference" ? referencesById.get(item.id) : undefined;
    return reference ? mediaKindFromMime(reference.mimeType) : "unknown";
  }));
  const authorizationStates = Object.fromEntries(references.map((reference): [string, ReferenceAuthorizationState] => {
    const linkedPortraits = portraits.filter((portrait) => portrait.sourceReferenceId === reference.id);
    const linkedPortraitIds = new Set(linkedPortraits.map((portrait) => portrait.id));
    const linkedJobs = jobs.filter((job) => job.kind === "portrait-review" && job.portraitId && linkedPortraitIds.has(job.portraitId));
    const messageFor = (portraitStatuses: string[], jobStatuses: string[]) => {
      const portrait = linkedPortraits.find((item) => portraitStatuses.includes(item.platformStatus));
      const job = linkedJobs.find((item) => jobStatuses.includes(item.status));
      return portrait?.reviewNote || job?.requiresHumanReason || job?.errorMessage || undefined;
    };
    if (authorizingReferenceIds.has(reference.id)) return [reference.id, { status: "authorizing", message: "授权任务正在建立" }];
    if (linkedPortraits.some((portrait) => portrait.platformStatus === "approved") || linkedJobs.some((job) => job.status === "completed")) {
      return [reference.id, { status: "authorized", message: messageFor(["approved"], ["completed"]) || "已通过心影授权审核" }];
    }
    if (linkedPortraits.some((portrait) => ["queued", "reviewing"].includes(portrait.platformStatus)) || linkedJobs.some((job) => ["queued", "submitting", "running"].includes(job.status))) {
      return [reference.id, { status: "authorizing", message: messageFor(["queued", "reviewing"], ["queued", "submitting", "running"]) || "正在上传并等待心影审核" }];
    }
    if (linkedPortraits.some((portrait) => portrait.platformStatus === "needs-human") || linkedJobs.some((job) => ["needs-human", "needs-login"].includes(job.status))) {
      return [reference.id, { status: "needs-human", message: messageFor(["needs-human"], ["needs-human", "needs-login"]) || "请到任务队列查看需要处理的步骤" }];
    }
    if (linkedPortraits.some((portrait) => portrait.platformStatus === "rejected") || linkedJobs.some((job) => ["failed", "cancelled"].includes(job.status))) {
      return [reference.id, { status: "failed", message: messageFor(["rejected"], ["failed", "cancelled"]) || "上次授权未完成，可以重新授权" }];
    }
    return [reference.id, { status: "idle" }];
  }));
  const startReferenceAuthorization = (asset: ReferenceAsset, rememberConsent: boolean) => {
    if (rememberConsent) localStorage.setItem("xinying:portrait-compliance-v1", "confirmed");
    setAuthorizationTarget(null);
    setAuthorizingReferenceIds((current) => new Set(current).add(asset.id));
    void run(
      () => window.xinying.portraits.authorizeReference(asset.id, project.id, true),
      "已开始后台授权；卡片会自动更新状态",
    ).finally(() => setAuthorizingReferenceIds((current) => {
      const next = new Set(current);
      next.delete(asset.id);
      return next;
    }));
  };
  const chooseModel = (modelName: string) => {
    const nextProfile = modelProfile(modelName);
    setDraft((current) => {
      if (!nextProfile) return { ...current, modelName };
      const nextMode = current.mode && nextProfile.modes.includes(current.mode) ? current.mode : nextProfile.modes[0];
      const nextResolution = nextProfile.outputKind === "image" ? (nextProfile.resolutions.includes(current.resolution ?? "") ? current.resolution! : nextProfile.resolutions[0]) : !current.resolution || current.resolution === "auto" || nextProfile.resolutions.includes(current.resolution)
        ? (current.resolution ?? "auto")
        : "1080p";
      const nextDuration = Math.min(nextProfile.maxDuration, Math.max(nextProfile.minDuration, current.duration ?? 5));
      return {
        ...current,
        modelName,
        mode: nextMode,
        resolution: nextResolution,
        duration: nextDuration,
        videoFormat: nextProfile.videoFormats.includes(current.videoFormat ?? "mp4") ? (current.videoFormat ?? "mp4") : nextProfile.videoFormats[0],
        networkEnabled: nextProfile.networkSearchSupported ? (current.networkEnabled ?? true) : false,
        ...generationOptions({ modelName, ...(nextProfile.outputKind === "image" ? { autoPortraitAudit: current.autoPortraitAudit } : {}) }),
      };
    });
  };
  const togglePortrait = async (id: string) => {
    if (draft.historySource) {
      const key = portraitMaterialKey(id), order = historyMaterialOrder(draft.historySource);
      editHistoryOrder(order.includes(key) ? order.filter((item) => item !== key) : [...order, key]);
      return;
    }
    const removing = selectedPortraitIds.includes(id);
    const nextPortraitIds = removing ? selectedPortraitIds.filter((item) => item !== id) : [...selectedPortraitIds, id];
    let nextOrder = materialOrder.filter((key) => key !== portraitMaterialKey(id));
    if (!removing) nextOrder = [...nextOrder, portraitMaterialKey(id)];
    const portrait = availablePortraits.find((item) => item.id === id);
    await run(
      async () => {
        setDraft((current) => ({ ...current, portraitIds: nextPortraitIds, materialOrder: nextOrder }));
        await window.xinying.projects.update(project.id, { portraitIds: nextPortraitIds, materialOrder: nextOrder });
      },
      removing ? `“${portrait?.displayName ?? "虚拟人像"}”已从参考素材移除` : `“${portrait?.displayName ?? "虚拟人像"}”已加入上方参考素材`,
    );
  };
  const toggleSharedMedia = async (asset: SharedMediaAsset) => {
    if (draft.historySource) {
      const existing = historyMaterials.find((item) => item.reference?.sourceSharedMediaId === asset.id);
      if (existing) { editHistoryOrder(historyMaterialOrder(draft.historySource).filter((key) => key !== existing.key)); return; }
      const source = draft.historySource;
      await run(async () => {
        await saveDraft();
        const nextReferences = await window.xinying.sharedMedia.addToProject(project.id, asset.id);
        const reference = nextReferences.find((item) => item.sourceSharedMediaId === asset.id);
        if (!reference) throw Error("素材未能加入当前草稿，请重试");
        const historySource = { ...source, materialOrder: [...historyMaterialOrder(source), referenceMaterialKey(reference.id)] };
        await window.xinying.projects.update(project.id, { historySource });
        setReferences(nextReferences); setDraft((current) => ({ ...current, historySource })); setPreview(null);
      });
      return;
    }
    const selected = references.some((reference) => reference.sourceSharedMediaId === asset.id);
    await run(async () => {
      const nextReferences = selected
        ? await window.xinying.sharedMedia.removeFromProject(project.id, asset.id)
        : await window.xinying.sharedMedia.addToProject(project.id, asset.id);
      setReferences(nextReferences);
      setDraft((current) => ({
        ...current,
        materialOrder: reconcileMaterialOrder(current.materialOrder, current.portraitIds ?? [], nextReferences.map((reference) => reference.id)),
      }));
    }, selected ? `“${asset.name}”已从当前项目移出，共享库仍保留` : `“${asset.name}”已加入当前项目创作顺序`);
  };
  const reorderMaterials = (requestedOrder: string[]) => {
    const nextOrder = requestedOrder;
    const nextPortraitIds = nextOrder
      .map(parseMaterialKey)
      .filter((item): item is { kind: "portrait"; id: string } => item?.kind === "portrait")
      .map((item) => item.id);
    void run(async () => {
      setDraft((current) => ({ ...current, portraitIds: nextPortraitIds, materialOrder: nextOrder }));
      await window.xinying.projects.update(project.id, { portraitIds: nextPortraitIds, materialOrder: nextOrder });
    }, "APP 创作顺序已保存，提交时会自动换算心影编号");
  };
  const latestGeneration = jobs.filter(job => job.kind === "generation" && job.projectId === project.id)
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))[0];

  return <div className="studio-with-conversations">
    <ProjectConversations key={project.id} projectId={project.platformProjectId} localProjectId={project.id} projectName={platformProjectName ?? project.name} selectedId={platformSessionId(draft.platformUrl ?? project.platformUrl)} beforeOpen={async () => { await saveDraft(); setPreview(null); }} onOpened={async (opened) => { beforeHistoryDraft.current = null; setDraft((current) => ({ ...current, platformUrl: opened.platformUrl, historySource: null })); await onConversationOpened(); }} onBusyChange={setConversationChanging} />
    <fieldset className="studio-conversation-content" disabled={conversationChanging || historyUploading}><div className={`studio-page${draft.historySource ? " history-editing" : ""}`}>
    <ConversationHistory key={`${project.id}:${platformSessionId(draft.platformUrl ?? project.platformUrl)}`} projectId={project.id} sessionId={platformSessionId(draft.platformUrl ?? project.platformUrl)} selectedEventId={draft.historySource?.eventId} disabled={conversationChanging} onEdit={(entry) => {
      if (!beforeHistoryDraft.current) beforeHistoryDraft.current = { ...draft };
      setPreview(null);
      setDraft((current) => ({ ...current, ...entry.settings, historySource: entry.source }));
    }} />
    {draft.historySource && <HistoryMaterialEditor source={draft.historySource} materials={historyMaterials} busy={historyUploading || conversationChanging} onOrder={editHistoryOrder} onAdd={() => uploadHistoryMaterial()} onReplace={uploadHistoryMaterial} onReset={() => {
      setPreview(null); setDraft((current) => current.historySource ? { ...current, historySource: { ...current.historySource, materialOrder: undefined } } : current);
    }} onRole={(id, role) => run(async () => { await saveDraft(); await window.xinying.references.updateRole(id, role); await reloadRefs(); })} onAuthorize={(asset) => { if (localStorage.getItem("xinying:portrait-compliance-v1") === "confirmed") startReferenceAuthorization(asset, true); else { setAuthorizationTarget(asset); setAuthorizationConsent(false); } }} authorizationStates={authorizationStates} nativeImageAudit={nativeImageAuditEnabled(draft)} onExit={() => {
      setPreview(null);
      const previous = beforeHistoryDraft.current;
      setDraft((current) => ({ ...(previous ?? current), platformUrl: current.platformUrl, historySource: null }));
      beforeHistoryDraft.current = null;
    }} />}
    <div className="page-heading"><div><span className="eyebrow">GENERATION WORKSPACE</span><h1>生成工作台</h1><p>整理素材，选择参数，写下导演提示词。</p></div><div className="heading-actions"><button type="button" className="button ghost" onClick={() => onNavigate("projects")}><Building2 size={15} />切换空间/项目</button>{draft.platformUrl && <button className="button ghost" onClick={() => void onOpenPlatform(draft.platformUrl!)}><ExternalLink size={16} />查看绑定会话</button>}<button className="button danger" onClick={() => confirm(`删除项目“${project.name}”及其本地素材？历史任务记录会保留，但项目关联将清空。`) && void onDelete(project.id)}><Trash2 size={16} />删除项目</button></div></div>
    <ReferenceBoard nativeImageAudit={nativeImageAuditEnabled(draft)} assets={references} portraits={selectedPortraits} materialOrder={materialOrder} authorizationStates={authorizationStates} materialLimits={profile?.materialLimits} onAdd={() => run(async () => { const nextReferences = await window.xinying.references.pickAndAdd(project.id); setReferences(nextReferences); setSharedMedia(await window.xinying.sharedMedia.list()); setDraft((current) => ({ ...current, materialOrder: reconcileMaterialOrder(current.materialOrder, current.portraitIds ?? [], nextReferences.map((reference) => reference.id)) })); }, "参考素材已加入项目并保存到共享素材库")} onBatchReplace={() => run(async () => { setReferences(await window.xinying.references.batchReplace(project.id)); setSharedMedia(await window.xinying.sharedMedia.list()); }, "全部本地参考素材已替换，新素材已进入共享库")} onReorder={reorderMaterials} onRole={(id, role: ReferenceRole) => run(async () => { await window.xinying.references.updateRole(id, role); await reloadRefs(); })} onReplace={(id) => run(async () => { await window.xinying.references.replace(id); await reloadRefs(); }, "素材已替换并进入共享库，编号保持不变")} onAuthorize={(asset) => { if (localStorage.getItem("xinying:portrait-compliance-v1") === "confirmed") startReferenceAuthorization(asset, true); else { setAuthorizationTarget(asset); setAuthorizationConsent(false); } }} onRemove={(id) => setReferenceDeleteTarget(references.find((reference) => reference.id === id) ?? null)} onRemovePortrait={togglePortrait} />
    <SharedMaterialLibrary assets={sharedMedia} portraits={availablePortraits} references={draft.historySource ? historyMaterials.flatMap((item) => item.reference ? [item.reference] : []) : references} materialOrder={draft.historySource ? historyMaterials.map((item) => item.key) : materialOrder} materialLabels={draft.historySource ? historyMaterials.map((item) => item.label) : materialLabels} onUpload={() => run(async () => setSharedMedia(await window.xinying.sharedMedia.pickAndAdd()), "共享素材已上传；点击卡片即可加入当前项目")} onSyncPortraits={() => run(async () => { await saveDraft(); await window.xinying.portraits.sync(project.id); }, "当前空间虚拟人像库已同步")} onToggleAsset={toggleSharedMedia} onDeleteAsset={setSharedMediaDeleteTarget} onTogglePortrait={(portrait) => togglePortrait(portrait.id)} />
    <StudioParameters value={draft} project={project} onModelChange={chooseModel} onChange={next => setDraft(current => ({ ...current, ...next }))} />
    <section className="panel prompt-panel studio-prompt-panel"><div className="panel-heading compact"><div><span className="eyebrow">PROMPT</span><h2>导演提示词</h2></div><span className="studio-prompt-hint">随内容展开 · 页面滚动查看</span></div><textarea className="studio-prompt-input" aria-label="导演提示词" rows={7} value={draft.prompt ?? ""} onChange={(event) => updateDraft("prompt", event.target.value)} placeholder="描述可见动作、镜头、光线、声音和限制…" /><div className="prompt-footer"><span>{(draft.prompt ?? "").length} 字</span><span role="status">{saveError || (saving ? "正在自动保存…" : "草稿自动保存 · 输入即时本机备份")}</span><span>支持 @图1、@图一 和“参考图三”，提交时自动换算</span></div><div className="studio-prompt-actions"><div className="studio-draft-actions"><button type="button" className="button ghost" onClick={() => run(saveDraft, "项目已保存")}><Save size={16} />保存草稿</button>{latestGeneration && <StudioSubmissionStatus job={latestGeneration} label={statusLabels[latestGeneration.status]} onDetails={() => onNavigate("jobs")} />}</div><button type="button" className="button primary" onClick={() => run(async () => { await saveDraft(); setPreview(await window.xinying.jobs.preview(project.id)); })}><Send size={16} />预览提交</button></div></section>
    <WebComposerCheck projectId={project.id} platformUrl={draft.platformUrl ?? project.platformUrl} />
    {preview && <div className="modal-backdrop"><section className="confirm-modal"><div className="modal-icon"><Send size={21} /></div><h2>提交到心影任务队列？</h2>
      <p>{preview.project.generationExecution ? "按方案保留素材顺序及参数，优先使用官方 MCP。需要网页兼容时，在同一项目创建本批专用执行会话，批次内复用；记录保存在 Pro，不切换原官方绑定。" : "APP 将按下面的素材编号和参数，通过当前登录的心影页面执行。"}</p>
      <div className="preview-list">{preview.orderedLabels.map((label) => <span key={label}>{label}</span>)}{!preview.orderedLabels.length && <span>无参考素材</span>}</div><label className="generation-count-control"><span><strong>生成条数</strong><small>{generationCount > 1 ? "第 1 条完整提交；后续自动使用心影“重新编辑”复用素材与参数" : "提交 1 条生成任务"}</small></span><input type="number" min={1} max={20} value={generationCount} onChange={(event) => setGenerationCount(Math.min(20, Math.max(1, Number(event.target.value) || 1)))} /></label>{preview.warnings.length > 0 && <div className="warning-box">{preview.warnings.map((warning) => <span key={warning}><ShieldAlert size={14} />{warning}</span>)}</div>}<div className="modal-actions"><button className="button ghost" onClick={() => setPreview(null)}>返回检查</button><button className="button primary" disabled={!preview.ready} onClick={() => run(async () => { await saveDraft(); await window.xinying.jobs.submit(project.id, generationCount); setPreview(null); }, generationCount === 1 ? "任务已加入队列" : `${generationCount} 条任务已加入队列；后续条目将自动复用上一条`)}><Send size={16} />确认提交 {generationCount > 1 ? `${generationCount} 条` : ""}</button></div></section></div>}
    {authorizationTarget && <div className="modal-backdrop"><section className="confirm-modal portrait-authorization-modal"><div className="modal-icon"><UserRoundCheck size={21} /></div><h2>把“{authorizationTarget.name}”授权为虚拟人像</h2><p>这是首次合规确认。确认后会记住设置，以后点击卡片即可直接在后台授权，不再重复弹出本窗口。</p><label className="consent-banner"><input type="checkbox" checked={authorizationConsent} onChange={(event) => setAuthorizationConsent(event.target.checked)} /><span><strong>确认原创、合法权利与自动授权</strong>我确认该素材为原创设计的虚拟人像，享有完整合法权利，不与任何自然人的肖像或形象相同或相似，并同意心影《虚拟人像素材合规承诺与授权确认书》。</span></label><div className="modal-actions"><button className="button ghost" onClick={() => setAuthorizationTarget(null)}>取消</button><button className="button primary" disabled={!authorizationConsent} onClick={() => startReferenceAuthorization(authorizationTarget, true)}><UserRoundCheck size={16} />确认并开始后台授权</button></div></section></div>}
    {sharedMediaDeleteTarget && <div className="modal-backdrop"><section className="confirm-modal reference-delete-modal"><div className="modal-icon danger"><Trash2 size={21} /></div><h2>从共享素材库删除“{sharedMediaDeleteTarget.name}”？</h2><p>只删除共享库保存的母版；已经加入各项目的独立参考副本和已排队任务不会受影响。</p><div className="modal-actions"><button type="button" className="button ghost" onClick={() => setSharedMediaDeleteTarget(null)}>取消</button><button type="button" className="button danger" onClick={() => void run(async () => { const id = sharedMediaDeleteTarget.id; await window.xinying.sharedMedia.remove(id); setSharedMedia(await window.xinying.sharedMedia.list()); await reloadRefs(); setSharedMediaDeleteTarget(null); }, "共享素材已删除，项目中的独立副本保持不变")}><Trash2 size={16} />确认删除母版</button></div></section></div>}
    {referenceDeleteTarget && <div className="modal-backdrop"><section className="confirm-modal reference-delete-modal"><div className="modal-icon danger"><Trash2 size={21} /></div><h2>从当前项目删除 {materialLabels[materialOrder.indexOf(referenceMaterialKey(referenceDeleteTarget.id))]}？</h2><div className="reference-delete-summary"><div className="reference-delete-media">{mediaKindFromMime(referenceDeleteTarget.mimeType) === "image" ? <img src={window.xinying.references.mediaUrl(referenceDeleteTarget.filePath)} alt={referenceDeleteTarget.name} /> : mediaKindFromMime(referenceDeleteTarget.mimeType) === "video" ? <video src={window.xinying.references.mediaUrl(referenceDeleteTarget.filePath)} muted /> : <Film size={30} />}</div><div><strong>{referenceDeleteTarget.name}</strong><span>删除后，同类型素材编号会自动前移。</span></div></div><p>只删除 APP 为当前项目保存的这份参考素材，不会删除原始文件，也不会删除已经上传到心影的虚拟人像。</p><div className="modal-actions"><button type="button" className="button ghost" onClick={() => setReferenceDeleteTarget(null)}>取消</button><button type="button" className="button danger" onClick={() => void run(async () => { const id = referenceDeleteTarget.id; await window.xinying.references.remove(id); const nextReferences = await window.xinying.references.list(project.id); setReferences(nextReferences); setDraft((current) => ({ ...current, materialOrder: reconcileMaterialOrder(current.materialOrder?.filter((key) => key !== referenceMaterialKey(id)), current.portraitIds ?? [], nextReferences.map((reference) => reference.id)) })); setReferenceDeleteTarget(null); }, "素材已删除，同类型后续编号已前移")}><Trash2 size={16} />确认删除</button></div></section></div>}
  </div></fieldset></div>;
}

function PortraitsPage({ portraits, platformPortraits, projects, selectedProject, workspaceName, onSelectProject, run, onNavigate }: { portraits: PortraitAsset[]; platformPortraits: PlatformPortrait[]; projects: Project[]; selectedProject: Project | null; workspaceName: string; onSelectProject: (id: string) => void; run: (action: () => Promise<unknown>, success?: string) => Promise<void>; onNavigate: (page: PageKey) => void }) {
  const portraitPageSize = 120;
  const portraitDeleteLimit = 120;
  const [consent, setConsent] = useState(() => localStorage.getItem("xinying:portrait-compliance-v1") === "confirmed");
  const [portraitQuery, setPortraitQuery] = useState("");
  const [portraitSort, setPortraitSort] = useState<"newest" | "oldest">("newest");
  const [manageMode, setManageMode] = useState(false);
  const [selectedDeleteIds, setSelectedDeleteIds] = useState<Set<string>>(() => new Set());
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleteConsent, setDeleteConsent] = useState(false);
  const [deleteProgress, setDeleteProgress] = useState<PlatformPortraitDeleteProgress | null>(null);
  const [locallyDeletedIds, setLocallyDeletedIds] = useState<Set<string>>(() => new Set());
  const [portraitVisibleLimit, setPortraitVisibleLimit] = useState(portraitPageSize);
  const [showPublicPortraits, setShowPublicPortraits] = useState(() => localStorage.getItem("xinying:show-public-portraits-v1") === "true");
  const [localManageMode, setLocalManageMode] = useState(false);
  const [selectedLocalPortraitIds, setSelectedLocalPortraitIds] = useState<Set<string>>(() => new Set());
  const [localDeleteConfirmOpen, setLocalDeleteConfirmOpen] = useState(false);
  const updateConsent = (confirmed: boolean) => {
    setConsent(confirmed);
    if (confirmed) localStorage.setItem("xinying:portrait-compliance-v1", "confirmed");
    else localStorage.removeItem("xinying:portrait-compliance-v1");
  };
  const scopedPlatformPortraits = platformPortraits.filter((portrait) => !locallyDeletedIds.has(portrait.id) && portrait.available && (!selectedProject?.platformWorkspaceId || !portrait.workspaceId || portrait.workspaceId === selectedProject.platformWorkspaceId));
  const hiddenPublicPortraitCount = scopedPlatformPortraits.filter((portrait) => portrait.ownerType === "public").length;
  const availablePlatformPortraits = scopedPlatformPortraits.filter((portrait) => showPublicPortraits || portrait.ownerType !== "public");
  const normalizedQuery = portraitQuery.trim().toLocaleLowerCase("zh-CN");
  const filteredPlatformPortraits = availablePlatformPortraits.filter((portrait) => !normalizedQuery || portrait.displayName.toLocaleLowerCase("zh-CN").includes(normalizedQuery));
  const managedPlatformPortraits = manageMode ? filteredPlatformPortraits.filter((portrait) => portrait.canDelete) : filteredPlatformPortraits;
  const portraitUploadOrder = (portrait: PlatformPortrait) => manageMode ? (portrait.deleteSortOrder ?? portrait.sortOrder) : portrait.sortOrder;
  const sortedPlatformPortraits = [...managedPlatformPortraits]
    .sort((left, right) => portraitSort === "newest" ? portraitUploadOrder(left) - portraitUploadOrder(right) : portraitUploadOrder(right) - portraitUploadOrder(left));
  const visiblePlatformPortraits = sortedPlatformPortraits.slice(0, portraitVisibleLimit);
  const hasMorePlatformPortraits = visiblePlatformPortraits.length < sortedPlatformPortraits.length;
  const deletableVisiblePortraits = visiblePlatformPortraits.filter((portrait) => portrait.canDelete);
  const selectedDeletePortraits = availablePlatformPortraits
    .filter((portrait) => selectedDeleteIds.has(portrait.id) && portrait.canDelete)
    .sort((left, right) => portraitSort === "newest" ? (left.deleteSortOrder ?? left.sortOrder) - (right.deleteSortOrder ?? right.sortOrder) : (right.deleteSortOrder ?? right.sortOrder) - (left.deleteSortOrder ?? left.sortOrder));
  const selectedVisibleDeleteCount = deletableVisiblePortraits.filter((portrait) => selectedDeleteIds.has(portrait.id)).length;
  const allVisibleSelected = deletableVisiblePortraits.length > 0
    && selectedVisibleDeleteCount >= Math.min(portraitDeleteLimit, deletableVisiblePortraits.length);
  const loadMorePlatformPortraits = () => setPortraitVisibleLimit((current) => Math.min(current + portraitPageSize, sortedPlatformPortraits.length));
  const portraitDragSelection = useDragMultiSelect({
    enabled: manageMode,
    isSelected: (id) => selectedDeleteIds.has(id),
    setSelected: (id, selected) => setSelectedDeleteIds((current) => {
      if (selected && !current.has(id) && current.size >= portraitDeleteLimit) return current;
      return withSelectionState(current, id, selected);
    }),
  });
  const localPortraitLocked = (portrait: PortraitAsset) => ["queued", "reviewing", "needs-human"].includes(portrait.platformStatus);
  const deletableLocalPortraits = portraits.filter((portrait) => !localPortraitLocked(portrait));
  const selectedLocalPortraits = portraits.filter((portrait) => selectedLocalPortraitIds.has(portrait.id) && !localPortraitLocked(portrait));
  const allDeletableLocalSelected = deletableLocalPortraits.length > 0 && selectedLocalPortraits.length === deletableLocalPortraits.length;
  const localPortraitDragSelection = useDragMultiSelect({
    enabled: localManageMode,
    isSelected: (id) => selectedLocalPortraitIds.has(id),
    setSelected: (id, selected) => setSelectedLocalPortraitIds((current) => withSelectionState(current, id, selected)),
  });
  useEffect(() => {
    setManageMode(false);
    setSelectedDeleteIds(new Set());
    setDeleteConfirmOpen(false);
    setDeleteConsent(false);
    setDeleteProgress(null);
    setLocallyDeletedIds(new Set());
    setPortraitVisibleLimit(portraitPageSize);
  }, [selectedProject?.id, selectedProject?.platformWorkspaceId]);
  useEffect(() => {
    const valid = new Set(deletableLocalPortraits.map((portrait) => portrait.id));
    setSelectedLocalPortraitIds((current) => new Set([...current].filter((id) => valid.has(id))));
  }, [portraits]);
  useEffect(() => setPortraitVisibleLimit(portraitPageSize), [portraitQuery, portraitSort, manageMode]);
  useEffect(() => window.xinying.portraits.onDeleteProgress((progress) => {
    setDeleteProgress(progress);
    if (progress.deletedIds.length) {
      setLocallyDeletedIds((current) => new Set([...current, ...progress.deletedIds]));
    }
  }), []);
  useEffect(() => {
    const valid = new Set(availablePlatformPortraits.filter((portrait) => portrait.canDelete).map((portrait) => portrait.id));
    setSelectedDeleteIds((current) => new Set([...current].filter((id) => valid.has(id))));
  }, [platformPortraits, selectedProject?.platformWorkspaceId]);
  const toggleDeleteSelection = (portrait: PlatformPortrait) => {
    if (!portrait.canDelete) return;
    setSelectedDeleteIds((current) => {
      const next = new Set(current);
      if (next.has(portrait.id)) next.delete(portrait.id);
      else if (next.size < portraitDeleteLimit) next.add(portrait.id);
      return next;
    });
  };
  const toggleAllVisible = () => {
    setSelectedDeleteIds((current) => {
      const next = new Set(current);
      for (const portrait of deletableVisiblePortraits) {
        if (allVisibleSelected) next.delete(portrait.id);
        else if (next.size < portraitDeleteLimit) next.add(portrait.id);
      }
      return next;
    });
  };
  const updatePublicPortraitVisibility = (visible: boolean) => {
    setShowPublicPortraits(visible);
    localStorage.setItem("xinying:show-public-portraits-v1", String(visible));
    setPortraitVisibleLimit(portraitPageSize);
  };
  const toggleLocalPortraitSelection = (portrait: PortraitAsset) => {
    if (localPortraitLocked(portrait)) return;
    setSelectedLocalPortraitIds((current) => withSelectionState(current, portrait.id, !current.has(portrait.id)));
  };
  const toggleAllLocalPortraits = () => {
    setSelectedLocalPortraitIds(allDeletableLocalSelected
      ? new Set()
      : new Set(deletableLocalPortraits.map((portrait) => portrait.id)));
  };
  const addToCurrentProject = (portrait: PlatformPortrait) => {
    if (!selectedProject) return;
    const ids = selectedProject.portraitIds.includes(portrait.id) ? selectedProject.portraitIds : [...selectedProject.portraitIds, portrait.id];
    const portraitKey = portraitMaterialKey(portrait.id);
    const order = selectedProject.materialOrder.includes(portraitKey) ? selectedProject.materialOrder : [...selectedProject.materialOrder, portraitKey];
    void run(() => window.xinying.projects.update(selectedProject.id, { portraitIds: ids, materialOrder: order }), `“${portrait.displayName}”已加入当前项目参考素材`);
  };
  return <div><div className="page-heading"><div><span className="eyebrow">AUTHORIZED PORTRAITS</span><h1>虚拟人像管理</h1><p>同步当前个人/团队空间的共享角色，或上传新素材并自动完成合规授权。</p></div><div className="heading-actions"><button className="button secondary" disabled={!selectedProject} onClick={() => selectedProject && run(() => window.xinying.portraits.sync(selectedProject.id), "当前空间虚拟人像库已同步")}><RefreshCw size={15} />同步当前空间</button><button className="button primary" disabled={!consent || !selectedProject} onClick={() => run(() => window.xinying.portraits.pickAndAdd(consent), "虚拟人像素材已导入")}><Plus size={16} />导入新素材</button></div></div>
    {deleteProgress && <section className={`portrait-delete-progress progress-${deleteProgress.status}`} role="status" aria-live="polite"><div className="progress-heading"><span>{["queued", "deleting"].includes(deleteProgress.status) ? <RefreshCw size={17} className="spinning" /> : deleteProgress.status === "failed" ? <ShieldAlert size={17} /> : <CheckCircle2 size={17} />}</span><div><strong>{deleteProgress.status === "queued" ? "删除任务已排队" : deleteProgress.status === "deleting" ? "正在从心影删除" : deleteProgress.status === "failed" ? "删除在当前项目停止" : "删除已确认"}</strong><small>{deleteProgress.message}</small></div><b>{deleteProgress.current} / {deleteProgress.total}</b>{!["queued", "deleting"].includes(deleteProgress.status) && <button className="icon-button" title="关闭删除状态" onClick={() => setDeleteProgress(null)}><X size={15} /></button>}</div><div className="progress-track"><i style={{ width: `${deleteProgress.total ? Math.round((deleteProgress.current / deleteProgress.total) * 100) : 0}%` }} /></div></section>}
    <section className="portrait-project-context panel"><div><Building2 size={20} /><span><small>调用目标项目</small><strong>{selectedProject?.name ?? "尚未选择心影项目"}</strong></span></div>{projects.length > 0 && <select value={selectedProject?.id ?? ""} onChange={(event) => onSelectProject(event.target.value)}><option value="" disabled>选择项目</option>{projects.filter((project) => project.platformProjectId && project.platformUrl).map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select>}<button className="button ghost" onClick={() => onNavigate("projects")}><FolderKanban size={15} />切换空间/项目</button></section>
    <label className="consent-banner"><input type="checkbox" checked={consent} onChange={(event) => updateConsent(event.target.checked)} /><span><strong>记住我的合规确认，并在提交时自动勾选心影承诺</strong>我确认素材为我原创设计且享有完整合法权利，不与任何自然人的肖像或形象相同或相似，并同意心影《虚拟人像素材合规承诺与授权确认书》。</span></label>
    <section className="portrait-section">
      <div className="panel-heading compact">
        <div><span className="eyebrow">SYNCED FROM XINYING</span><h2>心影共享库 · {manageMode ? "批量管理" : "可直接调用"}</h2><p>排序使用心影原始上传顺序；进入管理模式后，可选择并永久删除你有权限管理的角色。</p></div>
        <div className="portrait-toolbar">
          <input className="portrait-search" value={portraitQuery} onChange={(event) => setPortraitQuery(event.target.value)} placeholder="搜索全部角色…" />
          <select className="portrait-sort" aria-label="按上传顺序排序" data-testid="portrait-sort" value={portraitSort} onChange={(event) => setPortraitSort(event.target.value as "newest" | "oldest")}>
            <option value="newest">最新上传优先</option>
            <option value="oldest">最早上传优先</option>
          </select>
          {hiddenPublicPortraitCount > 0 && <button className="button ghost" onClick={() => updatePublicPortraitVisibility(!showPublicPortraits)}><UsersRound size={15} />{showPublicPortraits ? "隐藏官方公共库" : `显示官方公共库（${hiddenPublicPortraitCount}）`}</button>}
          <button className={`button ${manageMode ? "ghost" : "secondary"}`} disabled={!selectedProject || !availablePlatformPortraits.length} onClick={() => { setManageMode((current) => !current); setSelectedDeleteIds(new Set()); }}><Settings2 size={15} />{manageMode ? "退出管理" : "批量管理"}</button>
          <span className="library-count">{manageMode ? "可管理" : "显示"} {visiblePlatformPortraits.length} / {sortedPlatformPortraits.length}</span>
          {hasMorePlatformPortraits && <button className="library-show-all" onClick={() => setPortraitVisibleLimit(sortedPlatformPortraits.length)}>显示全部</button>}
        </div>
      </div>
      {manageMode && <div className="portrait-batch-bar" data-testid="portrait-batch-bar"><div><strong>已选择 {selectedDeletePortraits.length} 项</strong><span>按住卡片拖过可连续多选；从已选卡片开始拖动可批量取消。当前已显示 {deletableVisiblePortraits.length} 项可删除，每批最多 {portraitDeleteLimit} 项。</span></div><div><button className="button ghost" disabled={!deletableVisiblePortraits.length} onClick={toggleAllVisible}>{allVisibleSelected ? "取消全选当前列表" : "全选当前列表"}</button><button className="button ghost" disabled={!selectedDeletePortraits.length} onClick={() => setSelectedDeleteIds(new Set())}>清空选择</button><button className="button danger" disabled={!selectedDeletePortraits.length} onClick={() => { setDeleteConsent(false); setDeleteConfirmOpen(true); }}><Trash2 size={15} />永久删除 {selectedDeletePortraits.length || ""} 项</button></div></div>}
      <div className={`portrait-grid platform-library ${manageMode ? "drag-select-surface" : ""} ${portraitDragSelection.isDragging ? "drag-select-active" : ""}`} {...portraitDragSelection.dragProps} onScroll={(event) => { const element = event.currentTarget; if (hasMorePlatformPortraits && element.scrollHeight - element.scrollTop - element.clientHeight < 320) loadMorePlatformPortraits(); }}>
        {visiblePlatformPortraits.map((portrait) => {
          const selected = selectedProject?.portraitIds.includes(portrait.id) ?? false;
          const order = selectedProject?.materialOrder.indexOf(portraitMaterialKey(portrait.id)) ?? -1;
          const selectedForDelete = selectedDeleteIds.has(portrait.id);
          return <article
            className={`portrait-card ${!manageMode && selected ? "selected-library-card" : ""} ${manageMode ? "manage-portrait-card" : ""} ${selectedForDelete ? "selected-delete-card" : ""} ${manageMode && !portrait.canDelete ? "delete-forbidden-card" : ""}`}
            key={portrait.id}
            data-drag-select-id={manageMode && portrait.canDelete ? portrait.id : undefined}
            onClick={manageMode ? () => { if (!portraitDragSelection.consumeSuppressedClick()) toggleDeleteSelection(portrait); } : undefined}
            onKeyDown={manageMode ? (event) => { if (event.currentTarget === event.target && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); toggleDeleteSelection(portrait); } } : undefined}
            role={manageMode ? "checkbox" : undefined}
            aria-checked={manageMode ? selectedForDelete : undefined}
            aria-disabled={manageMode ? !portrait.canDelete : undefined}
            tabIndex={manageMode && portrait.canDelete ? 0 : undefined}
          >
            <div className="portrait-media"><img loading="lazy" src={portrait.previewUrl} alt={portrait.displayName} />{manageMode && <span className={`portrait-select-indicator ${selectedForDelete ? "checked" : ""}`}>{selectedForDelete ? "✓" : ""}</span>}<span className={`portrait-status ${manageMode && !portrait.canDelete ? "portrait-not-deletable" : "portrait-approved"}`}>{manageMode ? (portrait.canDelete ? "可删除" : "无删除权限") : selected ? (order >= 0 ? `已加入 · ${portrait.mediaKind === "video" ? "视频" : portrait.mediaKind === "unknown" ? "待校验" : "图片"}` : "已加入") : portrait.mediaKind === "video" ? "视频角色" : "已授权"}</span></div>
            <div className="portrait-body"><strong>{portrait.displayName}</strong><span>{workspaceName} · {manageMode ? "可管理上传顺序" : "心影库顺序"}：最新第 {portraitUploadOrder(portrait) + 1}</span>{!manageMode && <button className="button secondary full" disabled={!selectedProject || selected} onClick={() => addToCurrentProject(portrait)}>{selected ? "已加入当前项目参考素材" : "加入当前项目"}</button>}{manageMode && <span className={portrait.canDelete ? "delete-capability" : "delete-capability unavailable"}>{portrait.canDelete ? (selectedForDelete ? "已加入删除清单" : "点击卡片加入删除清单") : "心影未授予当前账号删除权限"}</span>}</div>
          </article>;
        })}
        {!selectedProject && <EmptyState title="请先选择调用项目" description="不同空间的虚拟人像可见范围不同，先选择项目才能准确读取并调用。" action={<button className="button primary" onClick={() => onNavigate("projects")}><Building2 size={16} />选择空间和项目</button>} />}
        {selectedProject && !availablePlatformPortraits.length && <EmptyState title="尚未同步当前空间角色" description="点击“同步当前空间”，读取你或同事已经授权的虚拟人像。" />}
        {availablePlatformPortraits.length > 0 && !visiblePlatformPortraits.length && <EmptyState title={manageMode ? "没有可删除的匹配角色" : "没有匹配角色"} description={manageMode ? "当前筛选结果中没有心影授予本账号删除权限的角色。" : "换一个名称关键词继续搜索。"} />}
        {hasMorePlatformPortraits && <div className="portrait-load-more"><span>已显示 {visiblePlatformPortraits.length} / {sortedPlatformPortraits.length}</span><button className="button secondary" onClick={loadMorePlatformPortraits}>再显示 {Math.min(portraitPageSize, sortedPlatformPortraits.length - visiblePlatformPortraits.length)} 项</button><button className="button ghost" onClick={() => setPortraitVisibleLimit(sortedPlatformPortraits.length)}>显示全部</button></div>}
      </div>
    </section>
    <section className="portrait-section">
      <div className="panel-heading compact">
        <div><span className="eyebrow">LOCAL UPLOADS</span><h2>本地授权素材</h2><p>这是心影Pro为自动上传、审核重试和状态对应保留的本地副本；删除本地副本不会删除心影共享库中的已授权角色。</p></div>
        <div className="portrait-toolbar"><button className={`button ${localManageMode ? "ghost" : "secondary"}`} disabled={!portraits.length} onClick={() => { setLocalManageMode((current) => !current); setSelectedLocalPortraitIds(new Set()); }}><Settings2 size={15} />{localManageMode ? "退出本地管理" : "批量清理"}</button><span className="library-count">本地 {portraits.length} 项</span></div>
      </div>
      {localManageMode && <div className="portrait-batch-bar"><div><strong>已选择 {selectedLocalPortraits.length} 项</strong><span>可以点击或按住鼠标拖过卡片多选。排队中、审核中或等待人工处理的素材需先到任务队列取消任务。</span></div><div><button className="button ghost" disabled={!deletableLocalPortraits.length} onClick={toggleAllLocalPortraits}>{allDeletableLocalSelected ? "取消全选" : `全选可删除项（${deletableLocalPortraits.length}）`}</button><button className="button ghost" disabled={!selectedLocalPortraits.length} onClick={() => setSelectedLocalPortraitIds(new Set())}>清空选择</button><button className="button danger" disabled={!selectedLocalPortraits.length} onClick={() => setLocalDeleteConfirmOpen(true)}><Trash2 size={15} />删除本地副本 {selectedLocalPortraits.length || ""} 项</button></div></div>}
      <div className={`portrait-grid ${localManageMode ? "drag-select-surface" : ""} ${localPortraitDragSelection.isDragging ? "drag-select-active" : ""}`} {...localPortraitDragSelection.dragProps}>
        {portraits.map((portrait) => {
          const active = localPortraitLocked(portrait);
          const selectedForDelete = selectedLocalPortraitIds.has(portrait.id);
          const scope = portrait.applicationScope === "domestic" ? "国内版" : portrait.applicationScope === "overseas" ? "海外版" : "国内版 + 海外版";
          return <article className={`portrait-card ${localManageMode ? "manage-portrait-card" : ""} ${selectedForDelete ? "selected-delete-card" : ""} ${localManageMode && active ? "delete-forbidden-card" : ""}`} key={portrait.id} data-drag-select-id={localManageMode && !active ? portrait.id : undefined} onClick={localManageMode ? () => { if (!localPortraitDragSelection.consumeSuppressedClick()) toggleLocalPortraitSelection(portrait); } : undefined} role={localManageMode ? "checkbox" : undefined} aria-checked={localManageMode ? selectedForDelete : undefined} aria-disabled={localManageMode ? active : undefined} tabIndex={localManageMode && !active ? 0 : undefined}>
            <div className="portrait-media">{portrait.mimeType.startsWith("video") ? <video src={window.xinying.references.mediaUrl(portrait.filePath)} /> : <img src={window.xinying.references.mediaUrl(portrait.filePath)} alt={portrait.displayName} />}{localManageMode && <span className={`portrait-select-indicator ${selectedForDelete ? "checked" : ""}`}>{selectedForDelete ? "✓" : ""}</span>}<span className={`portrait-status portrait-${portrait.platformStatus}`}>{localManageMode && active ? "任务占用中" : portrait.platformStatus}</span></div>
            <div className="portrait-body"><strong>{portrait.displayName}</strong><span>{portrait.gender} · {portrait.ageGroup} · {portrait.ethnicity} · {scope}</span><span>{portrait.consentConfirmed ? "已记录合规确认" : "未确认合规承诺"}</span>{portrait.reviewNote && <p>{portrait.reviewNote}</p>}{!localManageMode && <div className="card-actions"><button className="button secondary" disabled={!selectedProject || !portrait.consentConfirmed || active || portrait.platformStatus === "approved"} onClick={() => selectedProject && run(() => window.xinying.portraits.submitReview(portrait.id, selectedProject.id), "上传审核任务已加入队列")}><UserRoundCheck size={15} />自动上传并授权</button><button className="icon-button danger" disabled={active} title={active ? "请先完成或取消关联审核任务" : "删除本地素材"} onClick={() => confirm("只删除心影Pro中的本地副本？心影共享库中的已授权角色不会被删除。") && run(() => window.xinying.portraits.remove(portrait.id), "本地副本已删除")}><Trash2 size={15} /></button></div>}{localManageMode && <span className={active ? "delete-capability unavailable" : "delete-capability"}>{active ? "请先在任务队列取消关联任务" : selectedForDelete ? "已加入本地删除清单" : "点击卡片加入删除清单"}</span>}</div>
          </article>;
        })}
        {!portraits.length && <EmptyState title="暂无本地授权素材" description="选择心影项目并确认合规声明后，可导入图片或视频并自动授权。" />}
      </div>
    </section>
    {deleteConfirmOpen && <div className="modal-backdrop"><section className="confirm-modal portrait-delete-modal"><div className="modal-icon danger-modal-icon"><Trash2 size={21} /></div><h2>永久删除 {selectedDeletePortraits.length} 个心影虚拟人像？</h2><p>目标空间：{workspaceName} · 调用项目：{selectedProject?.name ?? "未选择"}</p><div className="warning-box"><span><ShieldAlert size={14} />删除后不可恢复；这些角色会从心影个人或团队共享库中消失，并自动从本 APP 的相关项目参考素材中移除。</span></div><div className="portrait-delete-list">{selectedDeletePortraits.slice(0, 30).map((portrait, index) => <span key={portrait.id}><b>{index + 1}</b>{portrait.displayName}<small>可管理上传最新第 {(portrait.deleteSortOrder ?? portrait.sortOrder) + 1}</small></span>)}{selectedDeletePortraits.length > 30 && <em>另有 {selectedDeletePortraits.length - 30} 项，将按上方选择清单一并删除</em>}</div><label className="delete-confirm-check"><input type="checkbox" checked={deleteConsent} onChange={(event) => setDeleteConsent(event.target.checked)} /><span><strong>我确认永久删除以上虚拟人像</strong>此操作会真实修改心影共享库，无法撤销。</span></label><div className="modal-actions"><button className="button ghost" onClick={() => { setDeleteConfirmOpen(false); setDeleteConsent(false); }}>取消</button><button className="button danger" disabled={!deleteConsent || !selectedProject || !selectedDeletePortraits.length} onClick={() => { if (!selectedProject) return; const ids = selectedDeletePortraits.map((portrait) => portrait.id); setDeleteProgress({ status: "queued", requestedIds: ids, deletedIds: [], currentId: null, currentName: null, current: 0, total: ids.length, message: `已提交，等待删除 ${ids.length} 个虚拟人像` }); setDeleteConfirmOpen(false); setDeleteConsent(false); void run(async () => { await window.xinying.portraits.deletePlatform(selectedProject.id, ids); setSelectedDeleteIds(new Set()); setManageMode(false); }, `已确认心影中不再存在所选 ${ids.length} 个虚拟人像`); }}><Trash2 size={15} />确认永久删除</button></div></section></div>}
    {localDeleteConfirmOpen && <div className="modal-backdrop"><section className="confirm-modal portrait-delete-modal"><div className="modal-icon danger-modal-icon"><Trash2 size={21} /></div><h2>删除 {selectedLocalPortraits.length} 个本地授权素材副本？</h2><div className="warning-box"><span><ShieldAlert size={14} />只会删除心影Pro数据库记录和本地复制文件，不会删除心影共享库中已经授权的人像，也不会删除你最初导入的原文件。</span></div><div className="portrait-delete-list">{selectedLocalPortraits.slice(0, 30).map((portrait, index) => <span key={portrait.id}><b>{index + 1}</b>{portrait.displayName}<small>{portrait.platformStatus}</small></span>)}{selectedLocalPortraits.length > 30 && <em>另有 {selectedLocalPortraits.length - 30} 项</em>}</div><div className="modal-actions"><button className="button ghost" onClick={() => setLocalDeleteConfirmOpen(false)}>取消</button><button className="button danger" disabled={!selectedLocalPortraits.length} onClick={() => { const ids = selectedLocalPortraits.map((portrait) => portrait.id); setLocalDeleteConfirmOpen(false); void run(async () => { for (const id of ids) await window.xinying.portraits.remove(id); setSelectedLocalPortraitIds(new Set()); setLocalManageMode(false); }, `已删除 ${ids.length} 个本地副本，心影共享库不受影响`); }}><Trash2 size={15} />确认删除本地副本</button></div></section></div>}
  </div>;
}

type JobFilter = "all" | "active" | "recovering" | "completed" | "failed" | "attention" | "cancelled";

function JobsPage({ jobs, projects, portraits, run }: { jobs: Job[]; projects: Project[]; portraits: PortraitAsset[]; run: (action: () => Promise<unknown>, success?: string) => Promise<void> }) {
  const [detail, setDetail] = useState<{ job: Job; events: JobEvent[] } | null>(null);
  const [filter, setFilter] = useState<JobFilter>("all");
  const [query, setQuery] = useState("");
  const [manageMode, setManageMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    const jobId = detail?.job.id;
    if (!jobId || detail.job.kind !== "generation" || detail.job.promptSnapshot) return;
    let active = true;
    void window.xinying.jobs.status(jobId).then((fullJob) => {
      if (active) setDetail((current) => current?.job.id === jobId ? { ...current, job: fullJob } : current);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [detail?.job.id]);
  const terminal = (job: Job) => ["completed", "failed", "cancelled"].includes(job.status);
  const attention = (job: Job) => ["needs-human", "needs-login"].includes(job.status);
  const active = (job: Job) => ["draft", "queued", "submitting", "running"].includes(job.status);
  const recovering = (job: Job) => ["scheduled", "recovering"].includes(job.recoveryState);
  const displayName = (job: Job) => job.kind === "generation"
    ? projects.find((project) => project.id === job.projectId)?.name ?? "已删除项目"
    : portraits.find((portrait) => portrait.id === job.portraitId)?.name ?? "已删除人像素材";
  const filters: Array<{ key: JobFilter; label: string; count: number }> = [
    { key: "all", label: "全部", count: jobs.length },
    { key: "active", label: "进行中", count: jobs.filter(active).length },
    { key: "recovering", label: "自动修复", count: jobs.filter(recovering).length },
    { key: "completed", label: "已完成", count: jobs.filter((job) => job.status === "completed").length },
    { key: "failed", label: "失败", count: jobs.filter((job) => job.status === "failed").length },
    { key: "attention", label: "待处理", count: jobs.filter(attention).length },
    { key: "cancelled", label: "已取消", count: jobs.filter((job) => job.status === "cancelled").length },
  ];
  const normalizedQuery = query.trim().toLowerCase();
  const visibleJobs = jobs.filter((job) => {
    const matchesFilter = filter === "all"
      || (filter === "active" && active(job))
      || (filter === "recovering" && recovering(job))
      || (filter === "attention" && attention(job))
      || job.status === filter;
    const haystack = `${displayName(job)} ${job.id} ${job.platformTaskId ?? ""} ${job.platformExecutionId ?? ""}`.toLowerCase();
    return matchesFilter && (!normalizedQuery || haystack.includes(normalizedQuery));
  });
  const selected = jobs.filter((job) => selectedIds.has(job.id));
  const selectedTerminal = selected.filter(terminal);
  const allVisibleSelected = visibleJobs.length > 0 && visibleJobs.every((job) => selectedIds.has(job.id));
  const runningGenerationIds = jobs.filter((job) => job.kind === "generation" && job.status === "running").map((job) => job.id);
  const endedIds = jobs.filter(terminal).map((job) => job.id);
  const toggleSelected = (id: string) => setSelectedIds((current) => withSelectionState(current, id, !current.has(id)));
  const removeJobs = (ids: string[], label: string) => {
    if (!ids.length || !confirm(`${label}？\n\n只会删除心影Pro里的任务记录，不会删除心影网页中的生成结果。`)) return;
    void run(async () => {
      await window.xinying.jobs.removeMany(ids);
      setSelectedIds(new Set());
    }, `已删除 ${ids.length} 条任务记录`);
  };

  return <div className="jobs-page">
    <div className="page-heading"><div><span className="eyebrow">TASK CENTER</span><h1>任务队列</h1><p>自动同步心影真实进度、成功与失败状态；记录可以集中筛选和清理。</p></div><div className="heading-actions"><button className="button secondary" disabled={!runningGenerationIds.length} onClick={() => void run(() => window.xinying.jobs.refresh(runningGenerationIds), "已同步心影任务状态")}><RefreshCw size={16} />同步状态</button><button className={`button ${manageMode ? "primary" : "ghost"}`} onClick={() => { setManageMode((current) => !current); setSelectedIds(new Set()); }}><CheckSquare2 size={16} />{manageMode ? "退出管理" : "管理记录"}</button></div></div>
    <section className="panel self-heal-panel"><div className="self-heal-icon"><ShieldAlert size={19} /></div><div><strong>自动修复中心</strong><span>心影Pro 会保存当前阶段，遇到连接、页面、表单或平台繁忙时有限重试；提交确认中断会先查重，不会直接再次点击生成。</span></div><div className="self-heal-counts"><b>{jobs.filter(recovering).length}<small>修复中</small></b><b>{jobs.filter(attention).length}<small>待人工</small></b></div></section>
    <section className="job-summary-grid">
      <div><span>进行中</span><strong>{jobs.filter(active).length}</strong><small>含排队与提交</small></div>
      <div><span>自动修复</span><strong>{jobs.filter(recovering).length}</strong><small>按检查点安全续跑</small></div>
      <div><span>已完成</span><strong>{jobs.filter((job) => job.status === "completed").length}</strong><small>心影已确认成功</small></div>
      <div><span>失败 / 待处理</span><strong>{jobs.filter((job) => job.status === "failed" || attention(job)).length}</strong><small>可恢复或查看原因</small></div>
    </section>
    <section className="panel job-toolbar">
      <div className="result-filter-chips">{filters.map((item) => <button key={item.key} className={filter === item.key ? "active" : ""} onClick={() => setFilter(item.key)}><span>{item.label}</span><b>{item.count}</b></button>)}</div>
      <input className="job-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索项目名、任务 ID 或心影编号" />
    </section>
    {manageMode && <section className="panel job-management-bar"><div><button className="button ghost" disabled={!visibleJobs.length} onClick={() => setSelectedIds(allVisibleSelected ? new Set() : new Set(visibleJobs.map((job) => job.id)))}>{allVisibleSelected ? <CheckSquare2 size={16} /> : <Square size={16} />}{allVisibleSelected ? "取消当前全选" : "全选当前列表"}</button><span>已选 {selected.length} 条；其中 {selectedTerminal.length} 条可删除</span></div><div><button className="button danger" disabled={!selectedTerminal.length} onClick={() => removeJobs(selectedTerminal.map((job) => job.id), `永久删除选中的 ${selectedTerminal.length} 条已结束记录`)}><Trash2 size={16} />删除所选记录</button><button className="button danger ghost" disabled={!endedIds.length} onClick={() => removeJobs(endedIds, `清空全部 ${endedIds.length} 条已结束记录`)}><Trash2 size={16} />清空全部已结束</button></div></section>}
    <section className="panel table-panel job-table-panel"><table><thead><tr>{manageMode && <th className="job-select-column">选择</th>}<th>任务</th><th>类型</th><th>状态</th><th>生成进度</th><th>心影任务号</th><th>更新时间</th><th>操作</th></tr></thead><tbody>{visibleJobs.map((job) => {
      const resumeMessage = job.platformTaskId?.startsWith("pending-chat:") || job.errorCode === "APP_RESTART_DURING_SUBMIT" ? "该任务曾在生成提交阶段中断。请先在原网页确认没有对应的新对话；确认后恢复才可能再次点击生成，是否继续？" : "请确认已经在原网页完成登录、合规、付费或页面检查等人工步骤。现在恢复任务？";
      const progress = job.status === "completed" ? 100 : job.progress;
      return <tr key={job.id} className={selectedIds.has(job.id) ? "selected-job-row" : ""}>{manageMode && <td className="job-select-column"><button className={`job-row-check ${selectedIds.has(job.id) ? "checked" : ""}`} onClick={() => toggleSelected(job.id)}>{selectedIds.has(job.id) ? <CheckSquare2 size={17} /> : <Square size={17} />}</button></td>}<td><strong>{displayName(job)}</strong><span>任务 {job.id.slice(0, 8)}</span></td><td>{job.kind === "generation" ? "视频生成" : "人像审核"}</td><td><StatusPill status={job.status} /><RecoveryPill job={job} />{job.requiresHumanReason && <small className="human-reason">{job.requiresHumanReason}</small>}</td><td><div className={`job-progress ${progress === null && active(job) ? "indeterminate" : ""}`}><div><i style={{ width: `${progress ?? 0}%` }} /></div><span>{progress === null ? (active(job) ? "状态同步中" : "—") : `${Math.round(progress)}%`}</span></div><small className="job-stage-label">{automationStageLabels[job.automationStage]}</small>{job.progressLabel && <small className="job-progress-label" title={job.progressLabel}>{job.progressLabel}</small>}</td><td className="task-id-cell">{job.platformExecutionId ? `#${job.platformExecutionId}` : job.platformTaskId ?? "—"}</td><td>{formatDate(job.updatedAt)}{job.nextRetryAt && <small className="job-retry-at">重试 {formatDate(job.nextRetryAt)}</small>}{job.lastCheckedAt && <small className="job-checked-at">查询 {formatDate(job.lastCheckedAt)}</small>}</td><td><div className="table-actions"><button className="icon-button" title="查看任务详情与事件" onClick={() => void run(async () => setDetail({ job, events: await window.xinying.jobs.events(job.id) }))}><ListTree size={15} /></button>{job.status === "completed" && job.kind === "generation" && <button className="icon-button" title="下载" onClick={() => void run(() => window.xinying.jobs.download(job.id), "结果已保存")}><Download size={15} /></button>}{["needs-human", "needs-login", "failed"].includes(job.status) && <button className="icon-button" title="人工处理完成后恢复" onClick={() => confirm(resumeMessage) && void run(() => window.xinying.jobs.resume(job.id), "任务已恢复")}><RefreshCw size={15} /></button>}{["queued", "needs-human", "needs-login"].includes(job.status) && <button className="icon-button" title="取消尚未运行的任务" onClick={() => confirm("取消这项尚未运行的任务？") && void run(() => window.xinying.jobs.cancel(job.id), "任务已取消")}><X size={15} /></button>}{terminal(job) && <button className="icon-button danger" title="永久删除本地任务记录" onClick={() => removeJobs([job.id], "删除这条已结束的任务记录")}><Trash2 size={15} /></button>}</div></td></tr>;
    })}</tbody></table>{!visibleJobs.length && <EmptyState title={jobs.length ? "没有匹配的任务" : "暂无任务"} description={jobs.length ? "换一个状态或搜索关键词。" : "从生成工作台提交任务后，会出现在这里。"} />}</section>
    {detail && <div className="modal-backdrop"><section className="confirm-modal job-detail-modal"><div className="panel-heading compact"><div><span className="eyebrow">TASK AUDIT</span><h2>任务详情</h2></div><div className="detail-status"><StatusPill status={detail.job.status} /><RecoveryPill job={detail.job} /></div></div><dl className="job-facts"><div><dt>本地任务 ID</dt><dd>{detail.job.id}</dd></div><div><dt>自动化检查点</dt><dd>{automationStageLabels[detail.job.automationStage]} · 已恢复 {detail.job.retryCount} 次{detail.job.nextRetryAt ? ` · 下次 ${formatDate(detail.job.nextRetryAt)}` : ""}</dd></div><div><dt>心影会话定位</dt><dd>{detail.job.platformTaskId ?? "尚未生成"}</dd></div><div><dt>心影任务号</dt><dd>{detail.job.platformExecutionId ? `#${detail.job.platformExecutionId}` : "尚未绑定（旧任务将回退到对话查询）"}</dd></div><div><dt>生成进度</dt><dd>{detail.job.progress === null ? "等待心影返回" : `${detail.job.progress}%`} · {detail.job.progressLabel || "暂无说明"}</dd></div><div><dt>创建 / 更新</dt><dd>{formatDate(detail.job.createdAt)} / {formatDate(detail.job.updatedAt)}</dd></div>{detail.job.lastRecoveryCode && <div><dt>最近恢复原因</dt><dd>{detail.job.lastRecoveryCode}</dd></div>}{detail.job.errorMessage && <div><dt>错误</dt><dd className="danger-text">{detail.job.errorCode} · {detail.job.errorMessage}</dd></div>}{detail.job.requiresHumanReason && <div><dt>人工处理</dt><dd className="warning-text">{detail.job.requiresHumanReason}</dd></div>}</dl>{detail.job.kind === "generation" && <><h3 className="detail-section-title">提交快照</h3><div className="snapshot-box"><span>{detail.job.promptSnapshot || "无提示词"}</span>{Object.entries(detail.job.parameters).map(([key, value]) => <small key={key}>{key}: {String(value)}</small>)}{detail.job.references.map((reference, index) => <small key={reference.id}>@素材{index + 1} · {reference.role} · {reference.name}</small>)}</div></>}<h3 className="detail-section-title">事件记录</h3><div className="event-list">{detail.events.map((event) => <div key={event.id}><span>{formatDate(event.createdAt)}</span><strong>{event.code}</strong><p>{event.message}</p></div>)}{!detail.events.length && <span className="muted-text">暂无事件</span>}</div><div className="modal-actions"><button className="button primary" onClick={() => setDetail(null)}>关闭</button></div></section></div>}
  </div>;
}

type ResultFilter = "all" | "video" | "image" | "marked" | "platform-marked";

interface ResultReuseDraft extends GenerationOptions {
  prompt: string;
  modelName: string;
  mode: Project["mode"];
  aspectRatio: string;
  duration: number;
  resolution: string;
  audioEnabled: boolean;
  videoFormat: Project["videoFormat"];
  networkEnabled: boolean;
  count: number;
}

function markerTimeLabel(timeMs: number): string {
  const pad = (value: number, width = 2) => String(value).padStart(width, "0");
  return `${pad(Math.floor(timeMs / 3_600_000))}:${pad(Math.floor(timeMs / 60_000) % 60)}:${pad(Math.floor(timeMs / 1000) % 60)}.${pad(timeMs % 1000, 3)}`;
}

function supportsClipMarkers(result: PlatformResult): boolean {
  return result.mediaKind === "video" && [".mp4", ".mov"].includes(resultMediaExtension(result));
}

function ResultsPage({ results, projects, selectedProject, onSelectProject, run, changeClipMarker, onAnnotationsChanged }: { changeClipMarker: (id: string, timeMs: number, enabled: boolean) => Promise<void>; onAnnotationsChanged: (updates: ResultAnnotationUpdate[]) => void; results: PlatformResult[]; projects: Project[]; selectedProject: Project | null; onSelectProject: (id: string) => void; run: (action: () => Promise<unknown>, success?: string) => Promise<void> }) {
  const [source, setSource] = useState<PlatformResultSource>("personal");
  const [filter, setFilter] = useState<ResultFilter>("all");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [viewerId, setViewerId] = useState<string | null>(null);
  const [lastViewedId, setLastViewedId] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [visibleLimit, setVisibleLimit] = useState(120);
  const [cardWidth, setCardWidth] = useState(245);
  const [markOverrides, setMarkOverrides] = useState<Record<string, boolean>>({});
  useEffect(() => { setMarkOverrides({}); }, [results]);
  const [mediaRatios, setMediaRatios] = useState<Record<string, number>>({});
  const [reuseEditing, setReuseEditing] = useState(false);
  const [reuseDraft, setReuseDraft] = useState<ResultReuseDraft | null>(null);
  const [reuseSubmitting, setReuseSubmitting] = useState(false);
  const [reuseError, setReuseError] = useState("");
  const reuseRequest = useRef<string | null>(null);
  const cardRefs = useRef(new Map<string, HTMLElement>());
  const viewerVideo = useRef<HTMLVideoElement>(null);
  const markPending = useRef(new Set<string>());
  const projectResults = results.filter((result) => !selectedProject || result.projectId === selectedProject.id);
  const sourceResults = projectResults.filter((result) => result.source === source);
  const isLocallyMarked = useCallback((result: PlatformResult) => markOverrides[result.id] ?? result.marked, [markOverrides]);
  const isMarked = useCallback((result: PlatformResult) => isLocallyMarked(result) || result.platformMarked === true, [isLocallyMarked]);
  const currentResults = sourceResults.filter((result) => filter === "all" || filter === result.mediaKind || (filter === "marked" && isMarked(result)) || (filter === "platform-marked" && result.platformMarked === true));
  const visibleResults = currentResults.slice(0, visibleLimit);
  const sourceCounts = {
    personal: projectResults.filter((result) => result.source === "personal").length,
    project: projectResults.filter((result) => result.source === "project").length,
  };
  const mediaCounts = {
    all: sourceResults.length,
    video: sourceResults.filter((result) => result.mediaKind === "video").length,
    image: sourceResults.filter((result) => result.mediaKind === "image").length,
    marked: sourceResults.filter(isMarked).length,
    platformMarked: sourceResults.filter((result) => result.platformMarked === true).length,
  };
  const viewerIndex = currentResults.findIndex((result) => result.id === viewerId);
  const viewer = viewerIndex >= 0 ? currentResults[viewerIndex] : null;
  const selected = currentResults.filter((result) => selectedIds.has(result.id));
  const allSelected = currentResults.length > 0 && currentResults.every((result) => selectedIds.has(result.id));
  const resultDragSelection = useDragMultiSelect({
    isSelected: (id) => selectedIds.has(id),
    setSelected: (id, selectedState) => setSelectedIds((current) => withSelectionState(current, id, selectedState)),
  });

  useEffect(() => {
    setSelectedIds(new Set());
    setViewerId(null);
    setLastViewedId(null);
    setVisibleLimit(120);
  }, [selectedProject?.id, source, filter]);

  useEffect(() => {
    reuseRequest.current = null;
    setReuseError("");
    if (!viewer) {
      setReuseDraft(null);
      setReuseEditing(false);
      return;
    }
    const parameters = viewer.parameters ?? {};
    const project = projects.find((item) => item.id === viewer.projectId) ?? selectedProject;
    const text = (key: string, fallback: string) => typeof parameters[key] === "string" && String(parameters[key]).trim() ? String(parameters[key]) : fallback;
    const number = (key: string, fallback: number) => Number.isInteger(parameters[key]) ? Number(parameters[key]) : fallback;
    const mode = text("mode", project?.mode ?? "reference-to-video") as Project["mode"];
    setReuseDraft({
      prompt: viewer.prompt || viewer.name,
      modelName: text("modelName", project?.modelName ?? XINYING_MODEL_PROFILES[0].name),
      mode,
      aspectRatio: text("aspectRatio", project?.aspectRatio ?? "16:9"),
      duration: number("duration", project?.duration ?? 5),
      resolution: text("resolution", project?.resolution ?? "auto"),
      audioEnabled: typeof parameters.audioEnabled === "boolean" ? parameters.audioEnabled : (project?.audioEnabled ?? true),
      videoFormat: text("videoFormat", project?.videoFormat ?? "mp4").toLowerCase() === "mov" ? "mov" : "mp4",
      networkEnabled: typeof parameters.networkEnabled === "boolean" ? parameters.networkEnabled : (project?.networkEnabled ?? true),
      ...generationOptions(viewer.mediaKind === "image" ? parameters : { ...project, ...parameters }),
      count: 1,
    });
    setReuseEditing(false);
  }, [viewer?.id]);

  const moveViewer = useCallback((offset: number) => {
    if (!currentResults.length || viewerIndex < 0) return;
    const next = (viewerIndex + offset + currentResults.length) % currentResults.length;
    setViewerId(currentResults[next].id);
  }, [currentResults, viewerIndex]);

  const closeViewer = useCallback(() => {
    if (!viewerId) return;
    const id = viewerId;
    setLastViewedId(id);
    setViewerId(null);
    window.setTimeout(() => cardRefs.current.get(id)?.scrollIntoView({ behavior: "smooth", block: "center" }), 40);
  }, [viewerId]);

  const setResultMarked = useCallback(async (id: string, forced?: boolean) => {
    if (markPending.current.has(id)) return;
    const result = results.find((item) => item.id === id);
    if (!result) return;
    const previous = markOverrides[id] ?? result.marked;
    const next = forced ?? !previous;
    markPending.current.add(id);
    setMarkOverrides((current) => ({ ...current, [id]: next }));
    try {
      onAnnotationsChanged(await window.xinying.results.mark([id], next));
    } catch {
      setMarkOverrides((current) => ({ ...current, [id]: previous }));
    } finally {
      markPending.current.delete(id);
    }
  }, [results, markOverrides, onAnnotationsChanged]);

  useEffect(() => {
    const focusedResultVideo = () => {
      const video = viewer ? viewerVideo.current : hoveredId ? cardRefs.current.get(hoveredId)?.querySelector("video") : null;
      return video && document.activeElement === video;
    };
    const onKeyDown = (event: KeyboardEvent, fromVideoControl = false) => {
      if (event.defaultPrevented) return;
      if (!fromVideoControl && (event.key === "1" || event.key === "2") && focusedResultVideo()) return;
      const target = event.target as HTMLElement | null;
      const editingText = Boolean(target?.closest("textarea, select, .image-result-editor, [contenteditable]:not([contenteditable='false'])") || (target instanceof HTMLInputElement && target.type !== "range"));
      if (!editingText && !event.repeat && !event.isComposing && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey && (event.key === "1" || event.code === "Digit1")) {
        const id = viewer?.id ?? hoveredId;
        if (id) {
          event.preventDefault();
          void setResultMarked(id);
        }
      }
      if (!editingText && !event.repeat && !event.isComposing && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey && event.key === "2") {
        const result = viewer ?? currentResults.find(item => item.id === hoveredId);
        const video = viewer ? viewerVideo.current : hoveredId ? cardRefs.current.get(hoveredId)?.querySelector("video") : null;
        if (result && supportsClipMarkers(result) && video && video.readyState >= 2 && !video.seeking && Number.isFinite(video.currentTime) && video.currentTime >= 0 && video.currentTime < video.duration) {
          event.preventDefault();
          void changeClipMarker(result.id, Math.round(video.currentTime * 1000), true);
        }
      }
      if (!viewer || editingText) return;
      if (event.key === "Escape") closeViewer();
      if (event.key === "ArrowLeft") moveViewer(-1);
      if (event.key === "ArrowRight") moveViewer(1);
    };
    const unsubscribeVideoShortcut = window.xinying.results.onVideoShortcut(key => {
      if (focusedResultVideo()) onKeyDown(new KeyboardEvent("keydown", { key }), true);
    });
    window.addEventListener("keydown", onKeyDown);
    return () => { window.removeEventListener("keydown", onKeyDown); unsubscribeVideoShortcut(); };
  }, [viewer, hoveredId, currentResults, closeViewer, moveViewer, setResultMarked, changeClipMarker]);

  const toggleSelected = (id: string) => setSelectedIds((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const rememberMediaRatio = useCallback((id: string, width: number, height: number) => {
    if (!width || !height) return;
    const ratio = Math.max(0.3, Math.min(3, width / height));
    setMediaRatios((current) => Math.abs((current[id] ?? 0) - ratio) < 0.001 ? current : { ...current, [id]: ratio });
  }, []);
  const mediaUrl = (result: PlatformResult) => {
    if (result.mediaKind !== "video") return result.outputPath ? window.xinying.references.mediaUrl(result.outputPath) : result.outputUrl;
    const localIsMov = Boolean(result.outputPath?.toLowerCase().endsWith(".mov"));
    if (result.outputPath && !localIsMov) return window.xinying.references.mediaUrl(result.outputPath);
    return platformPlaybackVideoUrl(result.outputUrl, result.previewUrl);
  };
  const posterUrl = (result: PlatformResult) => result.previewUrl ?? undefined;
  const tabText = source === "personal" ? "我的生成" : "项目素材库（全员）";
  const syncSuccess = source === "personal" ? "我的生成已同步" : "项目全员图片与视频已同步";
  const filterItems: Array<{ key: ResultFilter; label: string; count: number }> = [
    { key: "all", label: "全部素材", count: mediaCounts.all },
    { key: "video", label: "视频", count: mediaCounts.video },
    { key: "image", label: "图片", count: mediaCounts.image },
    { key: "marked", label: "已标记", count: mediaCounts.marked },
    { key: "platform-marked", label: "官网收藏", count: mediaCounts.platformMarked },
  ];
  const imageReuseIssue = viewer?.mediaKind === "image" ? imageResultReuseIssue(viewer) : null;
  const imageReuse = viewer?.mediaKind === "image";
  const unorderedReferences = viewer?.references ?? [];
  const viewerReferences = imageReuse && !imageReuseIssue
    ? (viewer!.parameters!.materialOrder as string[]).map(key => unorderedReferences.find(reference => key === `reference:${reference.id}`)!)
    : unorderedReferences;
  const viewerPortraits = Array.isArray(viewer?.parameters?.platformPortraits)
    ? (viewer!.parameters!.platformPortraits as PlatformPortrait[]).filter((item) => item && typeof item.previewUrl === "string")
    : [];
  const canReuse = Boolean(viewer && viewer.source === "personal" && (imageReuse ? !imageReuseIssue : viewer.platformTaskId.startsWith("chat:")));
  const reuseProfile = modelProfile(reuseDraft?.modelName);

  return <div className="results-page">
    <div className="page-heading">
      <div><span className="eyebrow">OUTPUT LIBRARY</span><h1>结果库</h1><p>按来源、媒体类型与标记状态审阅心影素材；悬停视频即可播放，按键盘 1 快速标记。</p></div>
      <div className="heading-actions">
        {projects.length > 0 && <select value={selectedProject?.id ?? ""} onChange={(event) => onSelectProject(event.target.value)}>{projects.filter((project) => project.platformProjectId).map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select>}
        <button className="button primary" disabled={!selectedProject} onClick={() => selectedProject && run(() => window.xinying.results.sync(selectedProject.id, source), syncSuccess)}><RefreshCw size={16} />同步{tabText}</button>
      </div>
    </div>
    <div className="result-source-tabs" role="tablist" aria-label="结果来源">
      <button role="tab" aria-selected={source === "personal"} className={source === "personal" ? "active" : ""} onClick={() => setSource("personal")}><CircleUserRound size={17} /><span>我的生成</span><strong>{sourceCounts.personal}</strong></button>
      <button role="tab" aria-selected={source === "project"} className={source === "project" ? "active" : ""} onClick={() => setSource("project")}><UsersRound size={17} /><span>项目素材库（全员）</span><strong>{sourceCounts.project}</strong></button>
    </div>
    <p className="result-source-note">{source === "personal" ? "当前账号的生成会话：可查看提示词、参考素材并复用编辑。" : "心影网页项目素材库：汇总全员可见的图片和视频原片。"}官网收藏随同步更新；本地标记和 PR 打点独立保留，不回写官网。</p>
    <section className="result-review-toolbar panel" aria-label="素材分类与显示大小">
      <div className="result-filter-chips">{filterItems.map((item) => <button key={item.key} className={filter === item.key ? "active" : ""} onClick={() => setFilter(item.key)}>{item.key === "marked" && <Star size={13} fill="currentColor" />}<span>{item.label}</span><b>{item.count}</b></button>)}</div>
      <div className="result-size-control"><SlidersHorizontal size={15} /><span>卡片大小</span><input aria-label="结果卡片大小" type="range" min="170" max="390" step="5" value={cardWidth} onChange={(event) => setCardWidth(Number(event.target.value))} /><small>{cardWidth}px</small></div>
    </section>
    {currentResults.length > 0 && <section className="result-batch-bar panel">
      <div><button className="button ghost" onClick={() => setSelectedIds(allSelected ? new Set() : new Set(currentResults.map((result) => result.id)))}>{allSelected ? <CheckSquare2 size={16} /> : <Square size={16} />}{allSelected ? "取消全选" : "全选当前分类"}</button><span className="batch-selection-summary"><strong>已选择 {selected.length} / {currentResults.length}</strong><small>拖动扫选 · 鼠标悬停卡片后按 1 标记</small></span></div>
      <div><button className="button ghost" disabled={!selected.length} onClick={() => { const ids = selected.map((result) => result.id); setMarkOverrides((current) => Object.fromEntries([...Object.entries(current), ...ids.map((id) => [id, true])])); void run(() => window.xinying.results.mark(ids, true), `已标记 ${ids.length} 个素材`); }}><Star size={16} />标记</button><button className="button ghost" disabled={!selected.length} onClick={() => { const ids = selected.map((result) => result.id); setMarkOverrides((current) => Object.fromEntries([...Object.entries(current), ...ids.map((id) => [id, false])])); void run(() => window.xinying.results.mark(ids, false), `已取消 ${ids.length} 个标记`); }}>取消标记</button><button className="button secondary" disabled={!selected.length} onClick={() => run(() => window.xinying.results.batchDownload(selected.map((result) => result.id)), `已保存 ${selected.length} 个原片`)}><Download size={16} />批量下载原片</button>{mediaCounts.marked > 0 && <button className="button secondary" onClick={() => run(() => window.xinying.results.batchDownload(sourceResults.filter(isMarked).map((result) => result.id)), `已保存 ${mediaCounts.marked} 个已标记原片`)}><Download size={16} />下载全部已标记</button>}</div>
    </section>}
    <div className={`result-grid drag-select-surface ${resultDragSelection.isDragging ? "drag-select-active" : ""}`} style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${cardWidth}px, 1fr))` }} {...resultDragSelection.dragProps}>{visibleResults.map((result) => {
      const preview = mediaUrl(result);
      const projectName = projects.find((project) => project.id === result.projectId)?.name ?? "心影项目";
      const checked = selectedIds.has(result.id);
      const marked = isMarked(result);
      const ratio = mediaRatios[result.id] ?? 16 / 9;
      return <article ref={(node) => { if (node) cardRefs.current.set(result.id, node); else cardRefs.current.delete(result.id); }} className={`result-card ${ratio < 0.9 ? "portrait-result" : ""} ${lastViewedId === result.id ? "last-viewed" : ""} ${checked ? "selected-result" : ""} ${marked ? "marked-result" : ""}`} key={result.id} data-drag-select-id={result.id} onMouseEnter={(event) => { setHoveredId(result.id); const video = event.currentTarget.querySelector<HTMLVideoElement>("video.result-hover-video"); if (video) void video.play().catch(() => undefined); }} onMouseLeave={(event) => { setHoveredId((current) => current === result.id ? null : current); const video = event.currentTarget.querySelector<HTMLVideoElement>("video.result-hover-video"); if (video) { video.pause(); video.currentTime = 0; } }} onClick={() => { if (!resultDragSelection.consumeSuppressedClick()) setViewerId(result.id); }}>
        <button className={`result-select ${checked ? "checked" : ""}`} onClick={(event) => { event.stopPropagation(); toggleSelected(result.id); }} aria-label={checked ? "取消选择" : "选择素材"}>{checked ? <CheckSquare2 size={19} /> : <Square size={19} />}</button>
        {marked && <span className="result-mark"><Star size={11} fill="currentColor" />{result.platformMarked ? (isLocallyMarked(result) ? "本地 · 官网" : "官网收藏") : "已标记"}</span>}
        <span className="result-shortcut-hint">{supportsClipMarkers(result) ? "1 收藏 · 2 打点并收藏" : "按 1 标记"}</span>
        <div className="result-preview" style={{ aspectRatio: String(ratio) }}><span className={`result-kind result-kind-${result.mediaKind}`}>{result.mediaKind === "image" ? <ImageIcon size={12} /> : <Video size={12} />}{result.mediaKind === "image" ? "图片" : "视频"}</span>{result.mediaKind === "image" && preview ? <img loading="lazy" decoding="async" src={preview} alt={result.name || "心影图片素材"} onLoad={(event) => rememberMediaRatio(result.id, event.currentTarget.naturalWidth, event.currentTarget.naturalHeight)} /> : result.mediaKind === "video" && preview ? <video className="result-hover-video" src={preview} poster={posterUrl(result)} muted loop playsInline preload="none" onLoadedMetadata={(event) => rememberMediaRatio(result.id, event.currentTarget.videoWidth, event.currentTarget.videoHeight)} /> : result.mediaKind === "video" && result.previewUrl ? <img loading="lazy" decoding="async" src={result.previewUrl} alt={result.name || "心影视频封面"} onLoad={(event) => rememberMediaRatio(result.id, event.currentTarget.naturalWidth, event.currentTarget.naturalHeight)} /> : <div>{result.mediaKind === "image" ? <ImageIcon size={32} /> : <Film size={32} />}<span>暂无预览</span></div>}{result.mediaKind === "video" && <span className="result-play">▶</span>}</div>
        <div className="result-body"><div><strong>{projectName}</strong><span>{formatDate(result.createdAt)}</span></div><p title={result.prompt || result.name}>{result.prompt || result.name || "心影历史素材"}</p><button className="button secondary full" onClick={(event) => { event.stopPropagation(); void run(() => window.xinying.results.download(result.id), "原片已保存"); }}><Download size={16} />下载原片</button></div>
      </article>;
    })}{!currentResults.length && <EmptyState title={selectedProject ? (filter === "platform-marked" ? "当前分类还没有官网收藏" : filter === "marked" ? "当前分类还没有已标记素材" : `${tabText}还没有这类素材`) : "请先选择项目"} description={selectedProject ? (filter === "marked" ? "审片时把鼠标放在卡片上按 1，即可快速加入这里。" : `点击“同步${tabText}”，APP 会读取对应的心影素材。`) : "选择一个已绑定的心影项目后同步。"} />}</div>
    {visibleResults.length < currentResults.length && <div className="result-load-more"><span>已显示 {visibleResults.length} / {currentResults.length}</span><button className="button secondary" onClick={() => setVisibleLimit((current) => current + 120)}>继续加载 120 个</button></div>}
    {viewer && reuseDraft && createPortal(<div className="modal-backdrop result-viewer-backdrop" role="dialog" aria-modal="true" aria-label="结果详情" onMouseDown={(event) => { if (event.currentTarget === event.target) closeViewer(); }}><section className={`result-viewer ${(mediaRatios[viewer.id] ?? 16 / 9) < 0.9 ? "portrait-viewer" : ""}`}>
      <header><div><strong>{viewer.name || projects.find((project) => project.id === viewer.projectId)?.name || "心影素材"}</strong><span>{viewerIndex + 1} / {currentResults.length} · {formatDate(viewer.createdAt)}{viewer.platformMarked ? " · 官网收藏" : ""}</span></div><div><button className={`button ${isLocallyMarked(viewer) ? "marked-action" : "ghost"}`} title="仅修改 Pro 本地标记，不改变官网收藏" onClick={() => void setResultMarked(viewer.id)}><Star size={16} fill={isLocallyMarked(viewer) ? "currentColor" : "none"} />{isLocallyMarked(viewer) ? "已标记" : "按 1 标记"}</button><button className="button secondary" onClick={() => run(() => window.xinying.results.download(viewer.id), "原片已保存")}><Download size={16} />下载原{viewer.mediaKind === "image" ? "图" : "视频"}</button><button className="icon-button" onClick={closeViewer} title="关闭"><X size={19} /></button></div></header>
      <div className="result-viewer-body">
        <div className="result-viewer-stage"><button className="viewer-nav previous" onClick={() => moveViewer(-1)} title="上一个"><ChevronLeft size={30} /></button>{mediaUrl(viewer) ? viewer.mediaKind === "image" ? <img key={viewer.id} src={mediaUrl(viewer)!} alt={viewer.name || "心影图片素材"} onLoad={(event) => rememberMediaRatio(viewer.id, event.currentTarget.naturalWidth, event.currentTarget.naturalHeight)} /> : <video ref={viewerVideo} key={viewer.id} src={mediaUrl(viewer)!} poster={posterUrl(viewer)} controls autoPlay playsInline preload="metadata" onLoadedMetadata={(event) => rememberMediaRatio(viewer.id, event.currentTarget.videoWidth, event.currentTarget.videoHeight)} /> : <div className="viewer-missing"><Film size={42} /><span>请重新同步后查看</span></div>}<button className="viewer-nav next" onClick={() => moveViewer(1)} title="下一个"><ChevronRightIcon size={30} /></button></div>
        <aside className="result-viewer-inspector">
          {supportsClipMarkers(viewer) && <section className="result-detail-section result-clip-markers" aria-label="PR 打点">
            <h3>PR 打点 <small>{viewer.clipMarkersMs?.length ?? 0} 个</small></h3>
            <p className="result-detail-empty">按 2 记录当前时间并收藏；下载 MP4 / MOV 时自动写入剪辑标记。</p>
            <button className="button secondary" onClick={() => { const video = viewerVideo.current; if (video && video.readyState >= 2 && !video.seeking && Number.isFinite(video.currentTime) && video.currentTime < video.duration) void changeClipMarker(viewer.id, Math.round(video.currentTime * 1000), true); }}><Plus size={14} />在当前时间打点 <kbd>2</kbd></button>
            <div className="result-marker-chips">{viewer.clipMarkersMs?.map(time => <span key={time}>
              <button className="button ghost" title="定位到标记" onClick={() => { if (viewerVideo.current) viewerVideo.current.currentTime = time / 1000; }}>{markerTimeLabel(time)}</button>
              <button className="icon-button" aria-label={"删除打点 " + markerTimeLabel(time)} onClick={() => void changeClipMarker(viewer.id, time, false)}><X size={13} /></button>
            </span>)}</div>
          </section>}
          {imageReuse && reuseEditing && canReuse ? <ImageResultEditor key={viewer.id} result={viewer} initial={reuseDraft} onClose={() => setReuseEditing(false)} onSubmitted={count => {
            void run(async () => closeViewer(), `已加入 ${count} 条生成任务，请在任务队列查看实际提交状态`);
          }} /> : <>
          <section className="result-detail-section"><span className="eyebrow">PROMPT</span><h3>生成提示词</h3>{reuseEditing ? <textarea aria-label="重新编辑提示词" disabled={reuseSubmitting} value={reuseDraft.prompt} onChange={(event) => setReuseDraft((current) => current && ({ ...current, prompt: event.target.value }))} /> : <p className="result-full-prompt">{viewer.prompt || viewer.name || "没有同步到提示词记录"}</p>}</section>
          <section className="result-detail-section"><span className="eyebrow">REFERENCES</span><h3>参考素材 <small>{viewerPortraits.length + viewerReferences.length} 项</small></h3>{viewerPortraits.length + viewerReferences.length > 0 ? <div className="result-reference-list">{viewerPortraits.map((portrait, index) => <div className="result-reference-item" key={`portrait:${portrait.id}`}><img src={portrait.previewUrl} alt={portrait.displayName} /><span><b>@角色 {index + 1}</b><small>{portrait.displayName}</small></span></div>)}{viewerReferences.map((reference, index) => <div className="result-reference-item" key={reference.id}>{reference.mimeType.startsWith("image/") ? <img src={window.xinying.references.mediaUrl(reference.filePath)} alt={reference.name} /> : reference.mimeType.startsWith("video/") ? <video src={window.xinying.references.mediaUrl(reference.filePath)} muted /> : <div className="result-audio-reference">音频</div>}<span><b>@素材 {viewerPortraits.length + index + 1}</b><small>{reference.name}</small></span></div>)}</div> : <p className="result-detail-empty">{imageReuse ? imageReuseIssue ? "原参考素材快照不完整，未假定这是无参考图任务。" : "原任务未使用参考素材；重新编辑不会带入当前工作台的图片。" : "较早从网页同步的结果没有本地参考快照；复用时仍会由心影原生“重新编辑”还原素材。"}</p>}</section>
          <section className="result-detail-section"><span className="eyebrow">PARAMETERS</span><h3>生成参数</h3>{reuseEditing ? <fieldset className="result-reuse-form" disabled={reuseSubmitting} aria-label="重新编辑参数">
            {!imageReuse && <AdvancedGenerationControls value={reuseDraft} onChange={(next) => setReuseDraft((current) => current ? ({ ...current, ...next }) : current)} />}
            <label>{imageReuse ? "图片模型" : "模型"}<select aria-label={imageReuse ? "图片模型" : "模型"} value={reuseDraft.modelName} onChange={(event) => {
              const profile = modelProfile(event.target.value);
              setReuseDraft((current) => current && (imageReuse ? { ...current, modelName: event.target.value } : {
                ...current, modelName: event.target.value, mode: profile?.modes.includes(current.mode) ? current.mode : (profile?.modes[0] ?? current.mode),
                aspectRatio: profile?.aspectRatios.includes(current.aspectRatio) ? current.aspectRatio : (profile?.aspectRatios[0] ?? current.aspectRatio),
                resolution: current.resolution === "auto" || profile?.resolutions.includes(current.resolution) ? current.resolution : "auto",
                duration: profile ? Math.min(profile.maxDuration, Math.max(profile.minDuration, current.duration)) : current.duration,
                videoFormat: profile?.videoFormats.includes(current.videoFormat) ? current.videoFormat : (profile?.videoFormats[0] ?? "mp4"),
                networkEnabled: profile?.networkSearchSupported ? current.networkEnabled : false, ...generationOptions({ modelName: event.target.value }),
              }));
            }}>{XINYING_MODEL_PROFILES.filter(profile => imageReuse ? profile.outputKind === "image" : profile.outputKind !== "image").map((profile) => <option key={profile.name} value={profile.name}>{profile.name}</option>)}</select></label>
            {!imageReuse && <label>模式<select value={reuseDraft.mode} onChange={(event) => setReuseDraft((current) => current && ({ ...current, mode: event.target.value as Project["mode"] }))}>{(reuseProfile?.modes ?? [reuseDraft.mode]).map((mode) => <option key={mode} value={mode}>{modeLabels[mode]}</option>)}</select></label>}
            <label>比例<select aria-label="比例" value={reuseDraft.aspectRatio} onChange={(event) => setReuseDraft((current) => current && ({ ...current, aspectRatio: event.target.value }))}>{[...new Set([...(reuseProfile?.aspectRatios ?? []), reuseDraft.aspectRatio])].map((ratio) => <option key={ratio} value={ratio}>{ratio}</option>)}</select></label>
            <label>分辨率<select aria-label="分辨率" disabled={Boolean(reuseDraft.draftMode)} value={reuseDraft.resolution} onChange={(event) => setReuseDraft((current) => current && ({ ...current, resolution: event.target.value }))}>{!imageReuse && <option value="auto">自动</option>}{[...new Set([...(reuseProfile?.resolutions ?? []), reuseDraft.resolution])].filter(value => imageReuse || value !== "auto").map((resolution) => <option key={resolution} value={resolution}>{resolutionLabel(resolution)}</option>)}</select></label>
            {!imageReuse && <label>时长（秒）<input type="number" min={reuseProfile?.minDuration ?? 4} max={reuseProfile?.maxDuration ?? 30} value={reuseDraft.duration} onChange={(event) => setReuseDraft((current) => current && ({ ...current, duration: Number(event.target.value) }))} /></label>}
            <label>{imageReuse ? "独立任务数" : "生成条数"}<input aria-label={imageReuse ? "独立任务数" : "生成条数"} type="number" min="1" max="20" value={reuseDraft.count} onChange={(event) => setReuseDraft((current) => current && ({ ...current, count: Number(event.target.value) }))} /></label>
            {!imageReuse && reuseProfile && reuseProfile.videoFormats.length > 1 && <label>视频格式<select disabled={Boolean(reuseDraft.draftMode)} value={reuseDraft.videoFormat} onChange={(event) => setReuseDraft((current) => current && ({ ...current, videoFormat: event.target.value as Project["videoFormat"] }))}>{reuseProfile.videoFormats.map((format) => <option key={format} value={format}>{format.toUpperCase()}</option>)}</select></label>}
            {!imageReuse && <label className="result-audio-toggle"><input type="checkbox" checked={reuseDraft.audioEnabled} onChange={(event) => setReuseDraft((current) => current && ({ ...current, audioEnabled: event.target.checked }))} />生成声音</label>}
            {(imageReuse || reuseProfile?.networkSearchSupported) && <label className="result-audio-toggle"><input type="checkbox" checked={reuseDraft.networkEnabled} onChange={(event) => setReuseDraft((current) => current && ({ ...current, networkEnabled: event.target.checked }))} />联网搜索</label>}
            {imageReuse && <>
              <label className="result-audio-toggle"><input type="checkbox" checked={reuseDraft.autoPortraitAudit} onChange={(event) => setReuseDraft((current) => current && ({ ...current, autoPortraitAudit: event.target.checked }))} />自动图片人像审核</label>
              <label className="result-audio-toggle"><input type="checkbox" checked={reuseDraft.promptOptimizer} onChange={(event) => setReuseDraft((current) => current && ({ ...current, promptOptimizer: event.target.checked }))} />提示词优化</label>
              <p className="result-reuse-note">保持原参考图顺序，在原项目／会话中创建新任务，不改动工作台。每条出图数量以官方模型契约为准；审核或参数无法等效传递时停止，不关闭审核兜底。</p>
            </>}
          </fieldset> : <div className="result-parameter-chips"><span>{reuseDraft.modelName}</span><span>{reuseDraft.aspectRatio}</span><span>{reuseDraft.resolution === "auto" ? "自动分辨率" : resolutionLabel(reuseDraft.resolution)}</span>{viewer.mediaKind === "image" && reuseDraft.imageBackground !== undefined && <span>背景：{imageBackgroundLabel(reuseDraft.imageBackground)}</span>}{viewer.mediaKind !== "image" && <><span>{reuseDraft.duration} 秒</span><span>{reuseDraft.audioEnabled ? "有声" : "无声"}</span><span>{reuseDraft.videoFormat.toUpperCase()}</span></>}{reuseDraft.networkEnabled && <span>已联网</span>}</div>}</section>
          {reuseError && <p role="alert" className="danger-text">{reuseError}</p>}
          <div className="result-reuse-actions">{canReuse ? !reuseEditing ? <button className="button primary full" onClick={() => { reuseRequest.current = crypto.randomUUID(); setReuseError(""); setReuseEditing(true); }}><Repeat2 size={16} />复用并编辑</button> : <><button className="button ghost" disabled={reuseSubmitting} onClick={() => setReuseEditing(false)}>取消编辑</button><button className="button primary" disabled={reuseSubmitting || !reuseDraft.prompt.trim() || !Number.isInteger(reuseDraft.count) || reuseDraft.count < 1 || reuseDraft.count > 20} onClick={async () => {
            if (reuseSubmitting) return;
            setReuseSubmitting(true); setReuseError("");
            try { await run(async () => {
              try { await window.xinying.results.reuse(viewer.id, { ...reuseDraft, ...(imageReuse ? { requestId: reuseRequest.current! } : {}) }); }
              catch (error) { setReuseError(userFacingError(error)); throw error; }
              closeViewer();
            }, `已加入 ${reuseDraft.count} 条生成任务，请在任务队列查看实际提交状态`); }
            finally { setReuseSubmitting(false); }
          }}><Send size={16} />{reuseSubmitting ? "确认中…" : `提交生成 ${reuseDraft.count} 条`}</button></> : <p>{viewer.source === "project" ? "项目素材库中的全员素材没有对应生成会话，不能直接复用提交。" : imageReuse ? imageReuseIssue : "此官方直连结果暂不支持网页复用编辑；可在原 AI 方案中修改并确认新一批。"}</p>}</div>
          </>}
        </aside>
      </div>
    </section></div>, document.body)}
  </div>;
}
