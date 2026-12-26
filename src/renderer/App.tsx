import { ProductButton, ProductInput } from "./liqui/ProductControls";
import { Popover, PopoverTrigger } from "./liqui/ui/popover";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { downloadFeedback } from "../shared/download-feedback";
import { portraitReviewStatus } from "../shared/portrait-review-status";
import { useProjectDraft } from "./hooks/use-project-draft";
import { availableWorkspaceId, platformWorkspaceSelection, projectGroupLocalDrafts } from "./workspace-selection";
import { platformProjectGroups } from "../shared/platform-project-groups";
import { useResultMarks } from "./hooks/use-result-marks";
import { LibraryVideoPreview } from "./components/HistoryResultPreview";
import { PortraitMediaCover } from "./components/PortraitMediaCover";
import { ResultCardTools } from "./components/ResultCardTools";
import { projectDraft } from "../shared/project-draft";
import { projectGenerationSettings, resolveProjectDraft } from "../shared/project-draft";
import { adaptGenerationModelMaterialRoles, adaptGenerationModelSettings } from "../shared/generation-model-switch";
import { generationModelAdaptationNote } from "./generation-model-adaptation-note";
import { useImageCapabilities } from "./hooks/use-image-capabilities";
import { imageFileIssue, imageConstraints, imageGenerationIssues } from "../shared/image-generation-constraints";
import { usePublicPortraits } from "./hooks/use-public-portraits";
import { useIsMobileViewport } from "./hooks/use-mobile-viewport";
import { useDismissableDetails } from "./hooks/use-dismissable-details";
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
  Filter,
  FolderKanban,
  FolderPlus,
  Image as ImageIcon,
  KeyRound,
  ListTree,
  LogIn,
  Plus,
  RefreshCw,
  Repeat2,
  Save,
  Search,
  SlidersHorizontal,
  Square,
  Star,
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
  ManualSubmissionPreview,
  TypeSafeSettingsStatus,
  DirectorMaterialInput,
} from "../shared/contracts";
import { generationModelProfiles, modelAspectRatios, modelProfile, resolutionLabel, XINYING_MODEL_PROFILES } from "../shared/model-profiles";
import { generationOptions, nativeImageAuditEnabled } from "../shared/generation-options";
import { imageBackgroundLabel } from "../shared/image-background";
import { imageOutputFormatLabel } from "../shared/image-output-format";
import { ImageOutputFormatControl } from "./components/ImageOutputFormatControl";
import { AdvancedGenerationControls } from "./components/AdvancedGenerationControls";
import { StudioParameters } from "./components/StudioParameters";
import { GenerationDurationControl } from "./components/GenerationDurationControl";
import { FloatingStudioDock, FloatingStudioDockPanel } from "./FloatingStudioDock";
import { StudioSubmissionStatus } from "./components/StudioSubmissionStatus";
import { JobDiagnosticsPanel } from "./components/JobDiagnosticsPanel";
import { JobSubmissionSnapshot } from "./components/JobSubmissionSnapshot";
import { JobIdentityFacts, JobOriginBadge, JobType } from "./components/JobIdentity";
import { jobCategoryLabels, jobMethodLabels, jobOriginLabels, jobPresentation } from "../shared/job-presentation";
import { ResultLibraryProjectPicker, ResultProjectLibrarySync } from "./components/ResultLibraryProjectPicker";
import { GenerationProgressPanel } from "./components/GenerationProgressPanel";
import { StudioGenerationProgress } from "./components/StudioGenerationProgress";
import { ManualGenerationSubmission } from "./components/ManualGenerationSubmission";
import { DshExtensionPage } from "./components/DshExtensionPage";
import { OfficialMcpSettings } from "./OfficialMcpSettings";
import { AiSettings } from "./AiSettings";
import { AiDirectorPage } from "./AiDirectorPage";
import { DashboardPage } from "./DashboardPage";
import { SettingsWorkspace } from "./SettingsWorkspace";
import { HomeCoverSettings } from "./HomeCoverSettings";
import { generationModelDisabled, generationModelSuffix, useGenerationModelDirectory } from "./generation-model-store";
import homeCoverDay from "./assets/floating-logo-lake-flow-day.webp";
import homeCoverNight from "./assets/floating-logo-lake-flow.webp";
import homeCoverDayLoop from "./assets/floating-logo-lake-motion-day.mp4";
import homeCoverNightLoop from "./assets/floating-logo-lake-motion-night.mp4";
import { ProjectConversations, conversationIdFromUrl } from "./components/ProjectConversations";
import { ProjectTargetPicker } from "./components/ProjectTargetPicker";
import { GlobalTabBar, navigation, type PageKey } from "./components/AppNavigation";
import { WorkspaceSwitcher, useLiquidStage } from "./liquid-presentation";
import { SuiteSidebar } from "./SuiteSidebar";
import { EmbeddedMobileAccessPanel } from "./components/EmbeddedMobileAccessPanel";
import { flushQuitDrafts } from "./quit-drafts";
import { ConversationHistory } from "./components/ConversationHistory";
import { historySourceKey } from "../shared/conversation-history";
import { HistoryMaterialEditor } from "./components/HistoryMaterialEditor";
import { historyMaterialOrder, resolveHistoryMaterials, updateHistoryMaterialSelection } from "../shared/history-material-order";
import {
  parseMaterialKey,
  portraitMaterialKey,
  reconcileMaterialOrder,
  referenceMaterialKey,
} from "../shared/material-order";
import { assignMediaLabels, mediaKindFromMime } from "../shared/media";
import { platformPlaybackVideoUrl, resultMediaExtension, sortResultsNewestFirst, resultTimestamp } from "../shared/platform-results";
import { officialProjectResultRows, resultLibraryProjects, type ResultLibraryProject } from "../shared/result-library-scope";
import { resultDisplayName } from "../shared/download-naming";
import { resultAnnotationGroups } from "../shared/result-annotations";
import { resultReuseInput, resultReuseIssue } from "../shared/result-reuse";
import { activeDraftUpgrade, resultDraftSource } from "../shared/draft-upgrade";
import { DraftUpgradeButton } from "./components/DraftUpgradeButton";
import { DraftUpgradeProvider, DraftUpgradeSummary } from "./components/DraftUpgradeStatus";
import { ResultQualityBadges } from "./components/ResultQualityBadges";
import { ResultQualityFilters } from "./components/ResultQualityFilters";
import { imageDimensions, matchesResultQuality, type ImageDimensions, type ResultQualityFilter } from "../shared/result-quality";
import { ImageResultEditor } from "./components/ImageResultEditor";
import { ResultHistoryEditButton } from "./components/ResultHistoryEditButton";

type ResultAnnotationUpdate = Pick<PlatformResult, "id" | "marked" | "clipMarkersMs">;
import { ReferenceBoard, type ReferenceAuthorizationState } from "./components/ReferenceBoard";
import { SharedMaterialLibrary } from "./components/SharedMaterialLibrary";
import { PlatformPanel } from "./components/PlatformPanel";
import { InteractionGate, userFacingError } from "./interaction";
import { useDragMultiSelect, withSelectionState } from "./use-drag-multi-select";
import xinyingLogo from "./assets/xinying-logo.svg";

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
  return <div className="app-logo"><div className="logo-mark"><img src={xinyingLogo} alt="心影Pro Logo" /></div><div><strong translate="no">/DEASWork <em>PRO</em></strong><span>心影 PRO</span></div></div>;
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
  const [resultCatalogProjectId, setResultCatalogProjectId] = useState("");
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
  const [moreNavigationOpen, setMoreNavigationOpen] = useState(false);
  const [targetPickerOpen, setTargetPickerOpen] = useState(false);
  const headerTools = useRef<HTMLDetailsElement>(null);
  const closeHeaderTools = useDismissableDetails(headerTools);
  const pageContentRef = useRef<HTMLDivElement>(null);
  const [suiteHistoryHost, setSuiteHistoryHost] = useState<HTMLDivElement | null>(null);
  const [homeComposerHost, setHomeComposerHost] = useState<HTMLDivElement | null>(null);
  const [directorComposeRequest, setDirectorComposeRequest] = useState<{ token: string; text: string } | null>(null);
  useLiquidStage(page, pageContentRef);
  const dashboardResultRefreshKey = snapshot?.jobs
    .map((job) => `${job.id}:${job.status}:${job.updatedAt}`)
    .join("|") ?? "";
  const studioSubmitting = snapshot?.jobs.some(job => job.projectId === selectedProjectId && job.kind === "generation" && ["queued", "submitting"].includes(job.status)) ?? false;
  const resultUpgrading = page === "results" && Boolean(snapshot?.jobs.some(activeDraftUpgrade));
  const libraryProjects = useMemo(() => snapshot ? resultLibraryProjects(snapshot.projects, snapshot.platformCatalog) : [], [snapshot?.projects, snapshot?.platformCatalog]);
  const libraryProject = libraryProjects.find(project => project.id === resultCatalogProjectId)
    ?? libraryProjects.find(project => project.localProjectIds.includes(selectedProjectId)) ?? libraryProjects[0];
  const libraryScopeKey = JSON.stringify([libraryProject?.id, libraryProject?.localProjectIds]);
  useEffect(() => { setResultCatalogProjectId(""); }, [selectedProjectId]);

  const navigate = useCallback((nextPage: PageKey) => {
    closeHeaderTools();
    setPage(nextPage);
    setMoreNavigationOpen(false);
    window.requestAnimationFrame(() => pageContentRef.current?.scrollTo({ top: 0, behavior: "auto" }));
  }, [closeHeaderTools]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("xinying:theme", theme);
  }, [theme]);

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
      setSelectedProjectId((current) => next.generationProjectId && next.projects.some(project => project.id === next.generationProjectId)
        ? next.generationProjectId : next.projects.some((project) => project.id === current) ? current : next.projects[0]?.id || "");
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
    const delay = page === "studio" && studioSubmitting || resultUpgrading ? 3_000 : page === "jobs" ? 6_000 : page === "dashboard" ? 12_000 : 20_000;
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
  }, [page, refresh, studioSubmitting, resultUpgrading]);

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
    if (!libraryProject || page !== "results") {
      setResults([]);
      return;
    }
    void window.xinying.results.projectLibrary(libraryProject.id).then((items) => {
      if (sequence === resultLoadSequenceRef.current) setResults(items);
    }).catch((cause) => {
      if (sequence === resultLoadSequenceRef.current) setError(userFacingError(cause));
    });
  }, [page, libraryScopeKey, libraryRevision, dashboardResultRefreshKey]);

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
    setToast("原网页登录成功；官方 MCP 授权独立保留");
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
      const outcome = await action();
      const download = downloadFeedback(outcome);
      if (download?.canceled) { setToast("已取消下载，未保存文件"); return; }
      await refresh();
      setLibraryRevision((current) => current + 1);
      if (download?.error) { setToast(""); setError(download.error); }
      else if (success) setToast(success);
    } catch (cause) {
      setError(userFacingError(cause));
    } finally {
      actionGateRef.current.leave();
      setBusy(false);
    }
  };

  const selectSharedProject = async (id: string, nextPage?: PageKey, createdProject?: Project) => {
    const project = createdProject ?? snapshot?.projects.find(item => item.id === id);
    if (!project?.platformProjectId) { setTargetPickerOpen(true); return; }
    await flushQuitDrafts();
    const selected = await window.xinying.platformProjects.select(project.platformProjectId, project.id);
    if (!await refresh(false, selected.id)) throw Error("项目已切换，界面刷新未完成，请刷新核对");
    setSelectedProjectId(selected.id);
    if (nextPage) navigate(nextPage);
  };
  const chooseSharedProject = (id: string, nextPage?: PageKey) => run(() => selectSharedProject(id, nextPage));
  const selectedProject = snapshot?.projects.find((project) => project.id === selectedProjectId) ?? null;
  const selectedPlatformWorkspace = snapshot?.platformCatalog.workspaces.find((workspace) => workspace.id === selectedProject?.platformWorkspaceId);
  const selectedPlatformProject = snapshot?.platformCatalog.projects.find((project) => project.id === selectedProject?.platformProjectId);
  const session = snapshot?.session;
  useGenerationModelDirectory(`${selectedProject?.platformProjectId ?? ""}:${selectedProject?.platformUrl ?? ""}:${session?.status ?? ""}`);

  return (
    <DraftUpgradeProvider jobs={snapshot?.jobs ?? []} onQueued={() => { void refresh(); }}><Popover open={moreNavigationOpen} onOpenChange={setMoreNavigationOpen}><div className={`app-shell ${page === "dashboard" ? "app-shell-dashboard" : ""}`} data-page={page} data-contextual={page === "director" || (page === "studio" && Boolean(selectedProject?.platformProjectId && selectedProject?.platformUrl))} aria-busy={busy}>
      <div className="floating-window-drag-region" aria-hidden="true" />
      <a className="floating-skip-link" href="#xinying-main-content">跳至创作内容</a>
      <aside className="sidebar" aria-hidden="true" />
      <SuiteSidebar page={page} theme={theme} projectName={selectedPlatformProject?.name ?? (selectedProject?.platformProjectId ? selectedProject.name : undefined)} workspaceName={selectedPlatformWorkspace?.kind === "personal" ? "个人空间" : selectedPlatformWorkspace?.name} connectionLabel={session?.status === "logged-in" ? "MCP 已连接" : session?.status === "needs-human" ? "MCP 待确认" : "MCP 未连接"} busy={!snapshot || busy || studioSubmitting} taskCount={snapshot?.jobs.filter(job => ["queued", "submitting", "running"].includes(job.status)).length ?? 0} onNavigate={navigate} onSelectTarget={() => { if (page === "platform") navigate("projects"); setTargetPickerOpen(true); }} onToggleTheme={() => setTheme(current => current === "light" ? "dark" : "light")}>
        <div id="suite-director-history" ref={setSuiteHistoryHost} />
        {page !== "director" && page !== "studio" && <div className="suite-sidebar-guide"><span>创作工作空间</span><p>{selectedPlatformProject?.name ?? "选择一个项目，开始你的下一部作品。"}</p><ProductButton type="button" onClick={() => navigate("director")}><Sparkles size={13} />与 AI 导演创作</ProductButton></div>}
      </SuiteSidebar>

      <main className="main-content" id="xinying-main-content" tabIndex={-1}>
        <header className="topbar">
          <div className="topbar-leading"><AppLogo /><div className="breadcrumb"><span>工作空间</span><ChevronRight size={14} /><strong>{navigation.find((item) => item.key === page)?.label}</strong></div></div>
          <WorkspaceSwitcher page={page} onNavigate={navigate} />
          <div className="floating-target-slot"><ProductButton className="platform-context-button" disabled={!snapshot || busy || studioSubmitting} aria-haspopup="dialog" aria-expanded={targetPickerOpen} onClick={() => { if (page === "platform") navigate("projects"); setTargetPickerOpen(true); }} title="选择项目与对话并核实 MCP 绑定"><Building2 size={15} /><span><small>{selectedPlatformWorkspace?.kind === "personal" ? "个人空间" : selectedPlatformWorkspace?.name ?? "尚未选择心影空间"}</small><strong>{selectedPlatformProject?.name ?? (selectedProject?.platformProjectId ? selectedProject.name : "选择项目后开始生成")}</strong></span><ChevronRight size={14} /></ProductButton></div>
          <div className="topbar-actions">
            <ProductButton type="button" className="suite-header-icon suite-search-trigger" title="搜索项目与对话" aria-label="搜索项目与对话" onClick={() => setTargetPickerOpen(true)}><Search size={15} /><span className="floating-search-label">搜索项目与对话</span></ProductButton>
            <details ref={headerTools} className="floating-header-tools"><summary title="连接、移动端与更多工具" aria-label="连接、移动端与更多工具"><span className={`session-dot session-${session?.status ?? "unknown"}`} /></summary><div className="floating-header-tools-content">
            {document.documentElement.dataset.xinyingMobile !== "1" && <EmbeddedMobileAccessPanel compact />}
            <ProductButton className={`connection-chip connection-${session?.status ?? "unknown"}`} onClick={() => navigate("settings")} title={session?.reason ?? "打开官方 MCP 连接设置"}><span className="session-dot" /><span>{session?.status === "logged-in" ? "MCP 已授权" : session?.status === "needs-human" ? "MCP 待确认" : "连接官方 MCP"}</span>{session?.status !== "logged-in" && <LogIn size={14} />}</ProductButton>
            <PopoverTrigger render={<ProductButton type="button" className="suite-header-icon suite-more-trigger" aria-label="更多功能" />}><span aria-hidden="true">•••</span><span className="floating-header-tool-label">更多功能</span></PopoverTrigger>
            </div></details>
          </div>
        </header>

        {targetPickerOpen && snapshot && <ProjectTargetPicker catalog={snapshot.platformCatalog} projects={snapshot.projects} selectedProject={selectedProject} beforeBind={flushQuitDrafts} onClose={() => setTargetPickerOpen(false)} onOpened={async project => {
          if (!await refresh(false, project.id)) throw new Error("官方绑定已核实，但工作台刷新未完成；请刷新核对，未提交生成。");
          setSelectedProjectId(project.id); setTargetPickerOpen(false);
          setToast(conversationIdFromUrl(project.platformUrl) ? "已切换项目，工作台与 AI 导演共用此 MCP 目标" : "已选择项目；可先创作，生成前请新建 MCP 会话");
        }} />}

        <div className="app-notification-stack">
          {error && <div className="error-banner"><ShieldAlert size={17} /><span>{error}</span><ProductButton aria-label="关闭错误提示" onClick={() => setError("")}>×</ProductButton></div>}
          {toast && <div className="toast"><CheckCircle2 size={17} /><span>{toast}</span></div>}
        </div>

        <div className={`page-content ${page === "platform" ? "page-content-platform" : page === "director" ? "page-content-director" : page === "dashboard" ? "page-content-dashboard" : ""}`} ref={pageContentRef}>
          {!snapshot ? <div className="loading-screen"><div className="loader" /><span>正在载入本地工作台…</span></div> : (
            <>{page !== "director" && <div key={page} className={`page-stage page-stage-${page}`}>
              {page === "dashboard" && <DashboardPage projects={snapshot.projects} results={results} theme={theme} onNavigate={navigate} onComposerHost={setHomeComposerHost} onOpenProject={(projectId) => { void chooseSharedProject(projectId, "studio"); }} onStartIdea={text => { if (text.trim()) setDirectorComposeRequest({ token: crypto.randomUUID(), text }); navigate("director"); }} />}
              {page === "projects" && <PlatformProjectsPage snapshot={snapshot} run={run} onOpened={async (project) => { await refresh(); setSelectedProjectId(project.id); navigate("studio"); }} />}
              {page === "studio" && (studioRecoveryErrors[selectedProjectId]
                ? <EmptyState title="工作台草稿待核对" description={studioRecoveryErrors[selectedProjectId]} action={<ProductButton type="button" className="button ghost" onClick={() => void refresh(true)}>重新核对本机草稿</ProductButton>} />
                : <StudioPage conversationHost={suiteHistoryHost} key={`${selectedProject?.id ?? "unbound"}:${selectedProject?.studioHandoff?.id ?? "legacy"}`} project={selectedProject} platformProjectName={selectedPlatformProject?.name} onConversationOpened={async () => { await refresh(); }} projects={snapshot.projects} portraits={snapshot.portraits} platformPortraits={platformPortraits} jobs={snapshot.jobs} onSelect={id => { void chooseSharedProject(id); }} onNavigate={navigate} run={run} onOpenPlatform={(url) => run(async () => { await window.xinying.session.openUrl(url); navigate("platform"); })} onDelete={(id) => run(async () => { await window.xinying.projects.remove(id); setSelectedProjectId(""); navigate("dashboard"); }, "项目及其本地素材已删除")} />)}
              {page === "portraits" && <PortraitsPage portraits={snapshot.portraits} jobs={snapshot.jobs} platformPortraits={platformPortraits} projects={snapshot.projects} selectedProject={selectedProject} workspaceName={selectedPlatformWorkspace?.name ?? "当前心影空间"} onSelectProject={id => { void chooseSharedProject(id); }} run={run} onNavigate={navigate} />}
              {page === "jobs" && <JobsPage jobs={snapshot.jobs} projects={snapshot.projects} portraits={snapshot.portraits} run={run} />}
              {page === "results" && <ResultsPage results={results} projects={snapshot.projects} libraryProject={libraryProject} libraryProjects={libraryProjects} onSelectProject={setResultCatalogProjectId} run={run} changeClipMarker={changeClipMarker} onAnnotationsChanged={updateResultAnnotations} onLibrarySynced={(message) => { setLibraryRevision((current) => current + 1); setToast(message); }} onHistoryEdited={async project => {
                if (!await refresh(false, project.id)) throw new Error("重新编辑草稿已保存，请刷新项目后打开；原结果未改变，也未提交生成");
                await selectSharedProject(project.id, "studio", project); setToast("原方案已复制，可修改素材和参数；生成使用当前项目的 MCP 会话");
              }} />}
              {page === "codex" && <ExtensionsPage />}
              {page === "settings" && <SettingsWorkspace appearance={active => document.documentElement.dataset.xinyingMobile === "1" ? <p>请在桌面版设置本机首页封面。</p> : <HomeCoverSettings theme={theme} active={active} builtinImages={{ light: homeCoverDay, dark: homeCoverNight }} builtinLoops={{ light: homeCoverDayLoop, dark: homeCoverNightLoop }} />}><div className="connection-settings">{document.documentElement.dataset.xinyingMobile !== "1" && <EmbeddedMobileAccessPanel />}<AiSettings /><OfficialMcpSettings projects={snapshot.projects} selectedProjectId={selectedProject?.id ?? ""} onChanged={() => refresh()} /><TypeSafeSettingsPage /></div></SettingsWorkspace>}
              {page === "platform" && <PlatformPanel />}
            </div>}
            {(page === "dashboard" || page === "director") && <div key="shared-director" className="page-stage page-stage-director" hidden={page !== "director"}>
              <AiDirectorPage composerHost={homeComposerHost} homeQuick={page === "dashboard"} onOpenDirector={() => navigate("director")} composeRequest={directorComposeRequest ?? undefined} onComposeConsumed={token => setDirectorComposeRequest(current => current?.token === token ? null : current)} historyHost={suiteHistoryHost} projectId={selectedProject?.id} projectName={selectedProject?.name} sharedTargetActive={Boolean(snapshot.generationProjectId)} onSelectTarget={() => setTargetPickerOpen(true)} projectBinding={JSON.stringify([selectedProject?.platformUrl, selectedProject?.platformWorkspaceId, selectedProject?.platformProjectId])} onSettings={() => navigate("settings")} onPlanApplied={async result => {
                if (!await refresh(false, result.project.id)) throw new Error("生成方案已保存，界面交接尚未完成；请刷新或重启 APP，勿清理本机缓存");
                setSelectedProjectId(result.project.id); navigate("studio"); setToast("生成方案已填入工作台，尚未上传或提交生成");
              }} onWorkbenchRestored={async result => {
                if (!await refresh(false, result.project.id)) throw new Error("工作台已恢复，界面缓存交接尚未完成；请刷新或重启 APP，勿清理本机缓存");
                setSelectedProjectId(result.project.id); navigate("studio"); setToast("工作台已恢复，恢复前草稿另有备份；未上传或生成");
              }} onGenerationStarted={async submission => {
                await refresh();
              }} />
            </div>}</>
          )}
        </div>
      </main>
      <GlobalTabBar liquiMenu page={page} moreOpen={moreNavigationOpen} theme={theme} updateState={updateState} busy={busy} onNavigate={navigate} onToggleMore={() => setMoreNavigationOpen((current) => !current)} onToggleTheme={() => setTheme((current) => current === "light" ? "dark" : "light")} onUpdate={() => void handleUpdate()} onRefresh={() => void refresh(true)} />
      {(busy || platformAutomation.phase !== "idle") && <div className="busy-overlay" role="status" aria-live="polite"><div className="loader" /><span><strong>{platformAutomation.phase === "queued" ? `排队等待：${platformAutomation.label}` : platformAutomation.label || "正在处理…"}</strong><small>{platformAutomation.detail || (busy ? "正在更新本地工作台" : "")}{platformAutomation.pendingCount > 0 ? ` · 后面还有 ${platformAutomation.pendingCount} 项` : ""}</small>{platformAutomation.total && platformAutomation.current !== null ? <em>{platformAutomation.current} / {platformAutomation.total}</em> : null}</span></div>}
    </div></Popover></DraftUpgradeProvider>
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
      <div><span className="eyebrow">INTELLIGENCE</span><h1>TypeSafe Jev</h1><p>为人物检查摘要和错误分类提供结构化辅助，不替代官方审核，也不驱动网页操作。每台电脑单独配置，不随项目或 GitHub 同步。</p></div>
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
        <ProductInput id="typesafe-api-key" type="password" autoComplete="new-password" value={apiKey} onChange={(event) => setApiKey(event.target.value)} placeholder={status?.configured ? "输入新 Key 可替换当前配置" : "粘贴 apikey_…"} />
        <div>
          <ProductButton className="button primary" disabled={!apiKey.trim() || Boolean(working) || status?.secureStorageAvailable === false} onClick={() => void saveAndTest()}>{working === "save" || working === "test" && Boolean(apiKey) ? <RefreshCw size={15} className="spinning" /> : <KeyRound size={15} />}保存并测试</ProductButton>
          <ProductButton className="button secondary" disabled={!status?.configured || Boolean(working)} onClick={() => void testConnection()}>{working === "test" ? <RefreshCw size={15} className="spinning" /> : <Activity size={15} />}测试连接</ProductButton>
          <ProductButton className="button ghost" disabled={status?.source !== "app" || Boolean(working)} onClick={() => void clearKey()}><Trash2 size={15} />删除本机 Key</ProductButton>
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

function ExtensionsPage() {
  const [tab, setTab] = useState<"codex" | "dsh">("codex");
  return <>
    <nav aria-label="扩展平台" className="studio-parameter-tabs">
      <ProductButton type="button" aria-pressed={tab === "codex"} onClick={() => setTab("codex")}>Codex</ProductButton>
      <ProductButton type="button" aria-pressed={tab === "dsh"} onClick={() => setTab("dsh")}>DeepSeek Harness</ProductButton>
    </nav>
    {tab === "codex" ? <CodexExtensionPage /> : <DshExtensionPage />}
  </>;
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
        : status?.state === "disabled" ? "体验版已隔离"
        : status?.state === "source-missing" ? "资源缺失"
          : "未安装";

  return <div className="codex-extension-page">
    <div className="page-heading">
      <div><span className="eyebrow">CODEX EXTENSION</span><h1>让 Codex 直接指挥心影Pro</h1><p>可选的外部 Codex 集成，内置 AI 导演无需安装此扩展。手动安装后，外部 Codex 可将定稿提示词、参考素材与生成数量交给本机心影Pro执行。</p></div>
      <ProductButton className="button ghost" disabled={loading} onClick={() => void refreshStatus()}><RefreshCw size={15} className={loading ? "spinning" : ""} />刷新状态</ProductButton>
    </div>

    <section className="codex-extension-hero panel">
      <div className="codex-extension-icon"><Bot size={38} /></div>
      <div className="codex-extension-summary">
        <div><span className={`extension-state extension-${status?.state ?? "loading"}`}><span />{loading ? "检测中" : stateLabel}</span><small>心影Pro × Codex</small></div>
        <h2>心影Pro MCP + 自动生成 Skill</h2>
        <p>{status?.message ?? "正在检测本机 Codex 扩展目录…"}</p>
      </div>
      <div className="codex-extension-actions">
        <ProductButton className="button primary" disabled={!status?.available || working || loading} onClick={() => void install()}>{working ? <RefreshCw size={16} className="spinning" /> : <Download size={16} />}{working ? "安装中…" : actionLabel}</ProductButton>
        <ProductButton className="button ghost" disabled={!status || status.state === "disabled" || working || openingFolder} onClick={() => void openExtensionFolder()}>{openingFolder ? <RefreshCw size={15} className="spinning" /> : <FolderKanban size={15} />}{openingFolder ? "打开中…" : "打开扩展目录"}</ProductButton>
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

export function PlatformProjectsPage({ snapshot, run, onOpened }: { snapshot: DashboardSnapshot; run: (action: () => Promise<unknown>, success?: string) => Promise<void>; onOpened: (project: Project) => void | Promise<void> }) {
  const catalog = snapshot.platformCatalog;
  const [requestedWorkspaceId, setWorkspaceId] = useState(catalog.currentWorkspaceId || "");
  const { workspaces, workspace, workspaceId } = platformWorkspaceSelection(catalog, requestedWorkspaceId);
  const [query, setQuery] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const createDialog = useRef<HTMLDialogElement>(null);
  const createTrigger = useRef<HTMLElement | null>(null);
  const creatingProject = useRef(false);
  const [createPending, setCreatePending] = useState(false);
  const closeCreate = () => { if (!creatingProject.current) setCreateOpen(false); };
  useLayoutEffect(() => {
    if (!createOpen || !createDialog.current) return;
    const node = createDialog.current, trigger = createTrigger.current;
    const focusable = () => [...node.querySelectorAll<HTMLElement>("*")]
      .filter(item => item.matches('button, input, select, textarea, a[href], [tabindex]') && !item.matches(":disabled") && item.tabIndex >= 0
        && !item.closest('[hidden], [inert]') && getComputedStyle(item).display !== "none" && getComputedStyle(item).visibility !== "hidden");
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); if (!creatingProject.current) setCreateOpen(false); return; }
      if (event.key !== "Tab" || event.defaultPrevented) return;
      const items = focusable(), first = items[0], last = items.at(-1);
      if (!first) { event.preventDefault(); node.focus(); return; }
      if (event.shiftKey && (document.activeElement === first || !node.contains(document.activeElement))) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || !node.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
    };
    node.addEventListener("keydown", key, true);
    node.showModal(); node.querySelector<HTMLInputElement>("input")?.focus();
    return () => {
      node.removeEventListener("keydown", key, true);
      if (node.open) node.close();
      if (trigger?.isConnected && !trigger.matches(":disabled") && !trigger.closest('[hidden], [inert]')) trigger.focus({ preventScroll: true });
    };
  }, [createOpen]);
  const [form, setForm] = useState<PlatformProjectCreateInput>({ workspaceId, name: "", customer: catalog.customerOptions[0] ?? "", creationType: catalog.creationTypeOptions[0] ?? "" });
  useEffect(() => {
    if (requestedWorkspaceId !== workspaceId) setWorkspaceId(workspaceId);
  }, [requestedWorkspaceId, workspaceId]);
  useEffect(() => setForm((current) => ({ ...current, workspaceId })), [workspaceId]);
  const normalizedQuery = query.trim().toLocaleLowerCase("zh-CN");
  const projects = platformProjectGroups(catalog).filter((project) => project.entries.some(entry => (workspace?.workspaceIds ?? [workspaceId]).includes(entry.workspaceId)) && project.available && (!normalizedQuery || `${project.name} ${project.shortId}`.toLocaleLowerCase("zh-CN").includes(normalizedQuery)));
  const openCreate = (event: { currentTarget: HTMLButtonElement }) => {
    createTrigger.current = event.currentTarget;
    setForm({ workspaceId, name: "", customer: catalog.officialDirectory ? "" : workspace?.kind === "team" ? catalog.customerOptions[0] ?? "" : "",
      creationType: catalog.officialDirectory ? "" : catalog.creationTypeOptions[0] ?? "", requestId: crypto.randomUUID() });
    setCreateOpen(true);
  };
  const create = async () => {
    if (creatingProject.current) return;
    creatingProject.current = true; setCreatePending(true);
    try {
      await run(async () => {
        const created = await window.xinying.platformProjects.create(form);
        setCreateOpen(false);
        await onOpened(created);
      }, "心影项目已创建并进入生成工作台");
    } finally { creatingProject.current = false; setCreatePending(false); }
  };
  const chooseProject = (project: PlatformProject) => {
    void run(async () => {
      await flushQuitDrafts();
      await onOpened(await window.xinying.platformProjects.select(project.id));
    });
  };
  return <div className="platform-projects-page">
    <div className="page-heading"><div><span className="eyebrow">XINYING WORKSPACES</span><h1>空间、项目与对话</h1><p>点击项目即可进入，工作台与 AI 导演同步跟随。通过顶部“项目与对话”管理会话。</p></div><div className="heading-actions"><ProductButton className="button secondary" onClick={() => run(() => window.xinying.platformProjects.sync(), "空间与项目目录已同步")}><RefreshCw size={15} />同步心影</ProductButton><ProductButton className="button primary" disabled={!workspaceId} onClick={openCreate}><FolderPlus size={16} />在当前空间新建项目</ProductButton></div></div>
    <section className="workspace-switcher panel"><div className="workspace-tabs">{workspaces.map((item) => <ProductButton key={item.id} className={item.id === workspace?.id ? "active" : ""} onClick={() => setWorkspaceId(availableWorkspaceId(catalog, item, requestedWorkspaceId))}>{item.kind === "personal" ? <CircleUserRound size={18} /> : <UsersRound size={18} />}<span><strong>{item.name}</strong><small>{item.kind === "personal" ? "仅自己可见" : "团队成员互通"}</small></span>{item.isCurrent && <em>心影当前</em>}</ProductButton>)}</div>{!workspaces.length && <EmptyState title="尚未同步心影空间" description="保持飞书登录后点击“同步心影”，APP 会读取个人空间、团队空间和各自的项目。" action={<ProductButton className="button primary" onClick={() => run(() => window.xinying.platformProjects.sync(), "空间与项目目录已同步")}><RefreshCw size={16} />立即同步</ProductButton>} />}</section>
    {workspace && <section className="panel platform-project-list"><div className="panel-heading compact"><div><span className="eyebrow">{workspace.kind === "personal" ? "PRIVATE" : "TEAM SHARED"}</span><h2>{workspace.name}</h2><p>{workspace.description}</p></div><div className="portrait-toolbar"><ProductInput className="portrait-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索项目名称或 ID…" /><span className="library-count">{projects.length} 个项目</span></div></div><div className="platform-project-grid">{projects.map((project) => { const drafts = projectGroupLocalDrafts(project, snapshot.projects); const local = drafts.find(item => item.id === snapshot.generationProjectId) ?? drafts[0]; const sessionId = platformSessionId(local?.platformUrl); return <article key={project.id} className={`platform-project-card ${project.isCurrent ? "current" : ""}`}><div className="project-card-icon"><FolderKanban size={21} /></div><div><strong>{project.name}</strong><span>ID：{project.shortId || "同步后获取"}</span><small>{sessionId ? `已绑定对话 · ${sessionId.slice(0, 8)}` : workspace.kind === "personal" ? "私有项目 · 尚未绑定对话" : "团队共享项目 · 尚未绑定对话"}{project.isCurrent ? " · 心影当前" : ""}</small></div><ProductButton className="button secondary" onClick={() => chooseProject(project)}>进入项目</ProductButton></article>; })}{!projects.length && <EmptyState title={query ? "没有匹配的项目" : "当前空间暂无可见项目"} description={query ? "换一个项目名称或 ID 搜索。" : "可以直接在当前空间新建项目。"} />}</div></section>}
    {createOpen && <dialog ref={createDialog} className="modal-backdrop platform-create-dialog" aria-labelledby="platform-create-title" aria-modal="true" aria-busy={createPending} onCancel={event => { event.preventDefault(); closeCreate(); }} onClick={event => { if (event.currentTarget === event.target) closeCreate(); }}><section className="confirm-modal platform-create-modal"><div className="modal-icon"><FolderPlus size={21} /></div><h2 id="platform-create-title">在{workspace?.kind === "personal" ? "个人空间" : `团队空间「${workspace?.name}」`}新建项目</h2><p>创建成功后 APP 会自动进入该项目并建立内容生成会话。</p><div className="form-stack"><label>项目名称<ProductInput disabled={createPending} autoFocus value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} placeholder="例如：秋季汽车广告" /></label>{workspace?.kind === "team" && <label>所属客户<ProductInput disabled={createPending} list="platform-customer-options" value={form.customer} onChange={(event) => setForm((current) => ({ ...current, customer: event.target.value }))} placeholder={catalog.officialDirectory ? "可选；填写后将核对该空间中的精确客户编号" : "请选择心影中的客户"} /><datalist id="platform-customer-options">{catalog.customerOptions.map((item) => <option value={item} key={item} />)}</datalist></label>}{catalog.officialDirectory ? <p>官方 MCP 使用默认项目类型；个人授权暂未公开自定义视频创作类型，不会猜测该参数。</p> : <label>视频创作类型<ProductInput disabled={createPending} list="platform-creation-options" value={form.creationType} onChange={(event) => setForm((current) => ({ ...current, creationType: event.target.value }))} placeholder="请选择视频创作类型" /><datalist id="platform-creation-options">{catalog.creationTypeOptions.map((item) => <option value={item} key={item} />)}</datalist></label>}</div><div className="modal-actions"><ProductButton type="button" className="button ghost" disabled={createPending} onClick={closeCreate}>取消</ProductButton><ProductButton className="button primary" disabled={createPending || !form.name.trim() || (!catalog.officialDirectory && ((workspace?.kind === "team" && !form.customer.trim()) || !form.creationType.trim()))} onClick={() => void create()}><FolderPlus size={16} />确认创建</ProductButton></div></section></dialog>}
  </div>;
}

export function StudioPage({ project, platformProjectName, conversationHost, onConversationOpened, projects, portraits, platformPortraits, jobs, onSelect, onNavigate, run, onOpenPlatform, onDelete }: { project: Project | null; platformProjectName?: string; conversationHost?: HTMLElement | null; onConversationOpened: () => Promise<void>; projects: Project[]; portraits: PortraitAsset[]; platformPortraits: PlatformPortrait[]; jobs: Job[]; onSelect: (id: string) => void; onNavigate: (page: PageKey) => void; run: (action: () => Promise<unknown>, success?: string) => Promise<void>; onOpenPlatform: (url: string) => Promise<void>; onDelete: (id: string) => Promise<void> }) {
  const [references, setReferences] = useState<ReferenceAsset[]>([]);
  const [sharedMedia, setSharedMedia] = useState<SharedMediaAsset[]>([]);
  const conversationFallback = useRef<HTMLDivElement>(null);
  const [conversationCarrier] = useState(() => document.createElement("div"));
  const [desktopConversations, setDesktopConversations] = useState(() => window.innerWidth > 900);
  const conversationsPortaled = Boolean(conversationHost && desktopConversations && project?.platformProjectId && project?.platformUrl);
  useEffect(() => {
    const resize = () => setDesktopConversations(window.innerWidth > 900);
    window.addEventListener("resize", resize); return () => window.removeEventListener("resize", resize);
  }, []);
  useLayoutEffect(() => {
    const destination = conversationsPortaled ? conversationHost : conversationFallback.current;
    conversationCarrier.className = conversationsPortaled ? "suite-studio-conversations" : "suite-studio-local-conversations";
    conversationCarrier.style.display = conversationsPortaled ? "" : "contents";
    if (!destination) { conversationCarrier.remove(); return; }
    if (conversationCarrier.parentElement === destination) return;
    const active = document.activeElement instanceof HTMLElement && conversationCarrier.contains(document.activeElement) ? document.activeElement : null;
    destination.append(conversationCarrier);
    if (active) {
      if (!active.closest("[hidden], [inert]")) active.focus({ preventScroll: true });
      else conversationCarrier.querySelector<HTMLButtonElement>(".project-conversations-mobile-toggle")?.focus({ preventScroll: true });
    }
  }, [conversationCarrier, conversationHost, conversationsPortaled, project?.id]);
  useLayoutEffect(() => () => conversationCarrier.remove(), [conversationCarrier]);
  const isMobile = useIsMobileViewport();
  const { draft, setDraft, saveDraft, saving, saveError } = useProjectDraft(project);
  const imageCapabilities = useImageCapabilities((draft.mode ?? project?.mode) === "image-generation");
  const historyReuseScope = useRef<object | null>(null);
  useLayoutEffect(() => {
    const scope = {}; historyReuseScope.current = scope;
    return () => { if (historyReuseScope.current === scope) historyReuseScope.current = null; };
  }, [project?.id, draft.platformUrl]);
  const [preview, setPreview] = useState<ManualSubmissionPreview | null>(null);
  const [modelSwitchNote, setModelSwitchNote] = useState("");
  const [modelSwitching, setModelSwitching] = useState(false);
  const manualSubmitting = useRef(false);
  const [manualPending, setManualPending] = useState(false);
  const manualBusyChanged = (value: boolean) => { manualSubmitting.current = value; setManualPending(value); };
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
    if (!project || !references.some(ref => ref.videoAuthorization?.status === "authorizing")) return;
    let active = true, pending = false;
    const timer = window.setInterval(() => {
      if (pending) return;
      pending = true;
      void window.xinying.references.list(project.id).then(next => { if (active) { setReferences(next); setPreview(null); } })
        .catch(() => undefined).finally(() => { pending = false; });
    }, 2500);
    return () => { active = false; window.clearInterval(timer); };
  }, [project?.id, references.some(ref => ref.videoAuthorization?.status === "authorizing")]);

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

  if (!project || !project.platformProjectId || !project.platformUrl) return <EmptyState title="请先选择心影空间和项目" description="生成工作台只在已选择或新建的心影项目下启用，确保团队/个人内容进入正确的位置。" action={<ProductButton className="button primary" onClick={() => onNavigate("projects")}><Building2 size={16} />选择或新建心影项目</ProductButton>} />;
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
  const imageSettings = resolveProjectDraft(project, draft);
  const modelMaterialKinds = draft.historySource ? historyMaterials.map(item => item.kind) : materialOrder.map(key => {
    const item = parseMaterialKey(key);
    if (item?.kind === "portrait") return availablePortraits.find(portrait => portrait.id === item.id)?.mediaKind ?? "unknown" as const;
    const reference = item?.kind === "reference" ? references.find(reference => reference.id === item.id) : undefined;
    return reference ? mediaKindFromMime(reference.mimeType) : "unknown" as const;
  });
  const imageLimits = imageConstraints(imageSettings.modelName, imageCapabilities);
  const localImageReferences = draft.historySource ? historyMaterials.flatMap(item => item.reference ? [item.reference] : []) : references;
  const imageIssues = imageSettings.mode === "image-generation" ? imageGenerationIssues(imageSettings,
    draft.historySource ? historyMaterials.length : materialOrder.length, imageCapabilities, localImageReferences.length) : [];
  imageIssues.push(...adaptGenerationModelSettings(imageSettings, imageSettings.modelName,
    { materialKinds: modelMaterialKinds, platformUrl: imageSettings.platformUrl }).blockers);
  if (imageSettings.mode === "image-generation" && imageLimits) for (const reference of localImageReferences) { const issue = imageFileIssue(reference, imageLimits); if (issue) imageIssues.push(issue); }
  const editHistoryOrder = (order: string[]) => {
    setPreview(null);
    setDraft((current) => current.historySource ? { ...current, historySource: { ...current.historySource, materialOrder: order } } : current);
    // Persist deselection so background authorization cannot continue from a
    // reference removed only from the visible history draft.
    if (draft.historySource) {
      const historySource = { ...draft.historySource, materialOrder: order };
      void run(() => window.xinying.projects.update(project.id, { historySource }));
    }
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
    if (modelSwitching || (draft.modelName ?? project.modelName) === modelName) return;
    const kinds = modelMaterialKinds;
    const adapted = adaptGenerationModelSettings(projectGenerationSettings(resolveProjectDraft(project, draft)), modelName,
      { materialKinds: kinds, platformUrl: draft.platformUrl ?? project.platformUrl });
    setDraft(current => ({ ...current, ...adapted.settings })); setPreview(null); setModelSwitchNote(generationModelAdaptationNote(adapted));
    if (draft.historySource) return;
    const materials: DirectorMaterialInput[] = materialOrder.map(key => {
      const item = parseMaterialKey(key);
      const reference = item?.kind === "reference" ? referencesById.get(item.id) : undefined;
      return reference ? { kind: "file", path: reference.filePath, role: reference.role } : { kind: "platform-portrait", portraitId: item?.id ?? "" };
    });
    const adaptedRoles = adaptGenerationModelMaterialRoles(materials, adapted.settings.mode, kinds);
    const roleChanges = adaptedRoles.flatMap((material, index) => {
      const key = parseMaterialKey(materialOrder[index]);
      const reference = key?.kind === "reference" ? referencesById.get(key.id) : undefined;
      return material.kind === "file" && reference && material.role && material.role !== reference.role ? [{ id: reference.id, role: material.role }] : [];
    });
    if (!roleChanges.length) return;
    setModelSwitching(true);
    void run(async () => {
      for (const change of roleChanges) await window.xinying.references.updateRole(change.id, change.role);
      await reloadRefs();
    }).finally(() => setModelSwitching(false));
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

  const projectConversations = <ProjectConversations key={project.id} projectId={project.platformProjectId} localProjectId={project.id} projectName={platformProjectName ?? project.name} selectedId={platformSessionId(draft.platformUrl ?? project.platformUrl)} selectOnClick activeWorkbench beforeOpen={async () => { await saveDraft(); setPreview(null); }} onOpened={async (opened) => { setDraft((current) => ({ ...current, platformUrl: opened.platformUrl, historySource: opened.historySource ?? null })); await onConversationOpened(); }} onHistoryReused={async (updated) => {
      if (!beforeHistoryDraft.current) beforeHistoryDraft.current = { ...draft };
      setPreview(null); setDraft(projectDraft(updated)); await onConversationOpened();
    }} onBusyChange={setConversationChanging} />;
  const floating = document.documentElement.dataset.design === "floating";
  const generationHistory = <ConversationHistory key={`${project.id}:${platformSessionId(draft.platformUrl ?? project.platformUrl)}`} projectId={project.id} catalogProjectId={project.platformProjectId} channel="auto" sessionId={platformSessionId(draft.platformUrl ?? project.platformUrl)} selectedEventId={draft.historySource ? historySourceKey(draft.historySource) : undefined} disabled={conversationChanging} presentation={floating ? "strip" : undefined} onOpenLibrary={() => onNavigate("results")} onEdit={(entry, sourceChannel, acceptDefaults) => {
      if (sourceChannel === "website") {
        const originalProject = project.id, originalSession = platformSessionId(draft.platformUrl ?? project.platformUrl);
        const scope = historyReuseScope.current;
        void run(async () => {
          await saveDraft();
          if (!scope || historyReuseScope.current !== scope) return;
          const updated = await window.xinying.websiteHistory.copy(project.platformProjectId, originalSession, entry.eventId, originalProject, acceptDefaults);
          if (historyReuseScope.current !== scope) return;
          if (!beforeHistoryDraft.current) beforeHistoryDraft.current = { ...draft };
          setPreview(null); setDraft(projectDraft(updated)); await onConversationOpened();
        });
        return;
      }
      if (!beforeHistoryDraft.current) beforeHistoryDraft.current = { ...draft };
      setPreview(null);
      setDraft((current) => ({ ...current, ...entry.settings, historySource: entry.source }));
    }} />;
  return <div className="studio-with-conversations" data-conversations-portaled={conversationsPortaled || undefined}>
    {createPortal(projectConversations, conversationCarrier)}
    <div ref={conversationFallback} className="suite-studio-conversations-fallback" style={{ display: "contents" }} />
    <fieldset className="studio-conversation-content" disabled={conversationChanging || historyUploading || modelSwitching}><div className={`studio-page${draft.historySource ? " history-editing" : ""}`} data-layout={floating ? "manual" : undefined}>
    <div className="page-heading"><div><h1>{document.documentElement.dataset.design === "floating" ? project.name : "生成工作台"}</h1><p>{document.documentElement.dataset.design === "floating" ? "工作台 / 当前项目" : "整理素材，选择参数，写下导演提示词。"}</p></div><details className="floating-studio-action-menu" open={document.documentElement.dataset.design !== "floating" || undefined}><summary aria-label="工作台更多操作"><Settings2 size={19} /><span>更多操作</span></summary><div className="heading-actions"><ProductButton type="button" className="button ghost" onClick={() => onNavigate("projects")}><Building2 size={15} />切换空间/项目</ProductButton>{draft.platformUrl && !isMobile && <ProductButton className="button ghost" onClick={() => void onOpenPlatform(draft.platformUrl!)}><ExternalLink size={16} />查看绑定会话</ProductButton>}<ProductButton className="button danger" onClick={() => confirm(`删除项目“${project.name}”及其本地素材？历史任务记录会保留，但项目关联将清空。`) && void onDelete(project.id)}><Trash2 size={16} />删除项目</ProductButton></div></details></div>
    {modelSwitchNote && <p className="studio-draft-note" role="status">{modelSwitchNote}</p>}
    <div className="suite-studio-columns floating-studio-workspace">
    <aside className="suite-studio-history" aria-label="当前会话生成记录">{generationHistory}</aside>
    {floating && <StudioGenerationProgress project={project} jobs={jobs} onDetails={() => onNavigate("jobs")} />}
    <div className="suite-studio-creation">
    <FloatingStudioDock promptLength={(draft.prompt ?? "").length} layout={floating ? "manual" : "tabs"}>
    <FloatingStudioDockPanel value="materials">
    {draft.historySource && <HistoryMaterialEditor presentation={floating ? "tiles" : undefined} source={draft.historySource} materials={historyMaterials} busy={historyUploading || conversationChanging} onOrder={editHistoryOrder} onAdd={() => uploadHistoryMaterial()} onReplace={uploadHistoryMaterial} onReset={() => {
      setPreview(null); setDraft((current) => current.historySource ? { ...current, historySource: { ...current.historySource, materialOrder: undefined } } : current);
    }} onRole={(id, role) => run(async () => { await saveDraft(); await window.xinying.references.updateRole(id, role); await reloadRefs(); })} onAuthorize={(asset) => { if (localStorage.getItem("xinying:portrait-compliance-v1") === "confirmed") startReferenceAuthorization(asset, true); else { setAuthorizationTarget(asset); setAuthorizationConsent(false); } }} authorizationStates={authorizationStates} nativeImageAudit={nativeImageAuditEnabled(draft)} imageGeneration={draft.mode === "image-generation"} onExit={() => {
      setPreview(null);
      const previous = beforeHistoryDraft.current;
      setDraft((current) => ({ ...(previous ?? current), platformUrl: current.platformUrl, historySource: null }));
      beforeHistoryDraft.current = null;
    }} />}
    <ReferenceBoard presentation={floating ? "tiles" : undefined} nativeImageAudit={nativeImageAuditEnabled(draft)} imageGeneration={draft.mode === "image-generation"} assets={references} portraits={selectedPortraits} materialOrder={materialOrder} authorizationStates={authorizationStates} materialLimits={profile?.materialLimits} onAdd={() => run(async () => { const nextReferences = await window.xinying.references.pickAndAdd(project.id); setReferences(nextReferences); setSharedMedia(await window.xinying.sharedMedia.list()); setDraft((current) => ({ ...current, materialOrder: reconcileMaterialOrder(current.materialOrder, current.portraitIds ?? [], nextReferences.map((reference) => reference.id)) })); }, "参考素材已加入项目并保存到共享素材库")} onBatchReplace={() => run(async () => { setReferences(await window.xinying.references.batchReplace(project.id)); setSharedMedia(await window.xinying.sharedMedia.list()); }, "全部本地参考素材已替换，新素材已进入共享库")} onReorder={reorderMaterials} onRole={(id, role: ReferenceRole) => run(async () => { await window.xinying.references.updateRole(id, role); await reloadRefs(); })} onReplace={(id) => run(async () => { await window.xinying.references.replace(id); await reloadRefs(); }, "素材已替换并进入共享库，编号保持不变")} onAuthorize={(asset) => { if (localStorage.getItem("xinying:portrait-compliance-v1") === "confirmed") startReferenceAuthorization(asset, true); else { setAuthorizationTarget(asset); setAuthorizationConsent(false); } }} onRemove={(id) => setReferenceDeleteTarget(references.find((reference) => reference.id === id) ?? null)} onRemovePortrait={togglePortrait} />
    <details className="manual-studio-library" open={!floating || undefined}><summary>从素材库选择<span>共享素材与虚拟人像</span></summary><SharedMaterialLibrary assets={sharedMedia} portraits={availablePortraits} references={draft.historySource ? historyMaterials.flatMap((item) => item.reference ? [item.reference] : []) : references} materialOrder={draft.historySource ? historyMaterials.map((item) => item.key) : materialOrder} materialLabels={draft.historySource ? historyMaterials.map((item) => item.label) : materialLabels} onUpload={() => run(async () => setSharedMedia(await window.xinying.sharedMedia.pickAndAdd()), "共享素材已上传；点击卡片即可加入当前项目")} onSyncPortraits={() => run(async () => { await saveDraft(); await window.xinying.portraits.sync(project.id); }, "当前空间虚拟人像库已同步")} onToggleAsset={toggleSharedMedia} onDeleteAsset={setSharedMediaDeleteTarget} onTogglePortrait={(portrait) => togglePortrait(portrait.id)} /></details>
    </FloatingStudioDockPanel>
    <FloatingStudioDockPanel value="prompt"><section className="panel prompt-panel studio-prompt-panel"><div className="panel-heading compact"><div><h2>导演提示词</h2></div><span className="studio-prompt-hint">描述画面，继续打磨</span></div><textarea className="studio-prompt-input" aria-label="导演提示词" rows={7} value={draft.prompt ?? ""} onChange={(event) => updateDraft("prompt", event.target.value)} placeholder="描述可见动作、镜头、光线、声音和限制…" /><div className="prompt-footer"><span>{(draft.prompt ?? "").length} 字</span><span role="status">{saveError || (saving ? "正在自动保存…" : "草稿自动保存 · 输入即时本机备份")}</span><span>支持 @图1、@图一 和“参考图三”，提交时自动换算</span></div></section></FloatingStudioDockPanel>
    <FloatingStudioDockPanel value="parameters"><StudioParameters value={draft} project={project} presentation={floating ? "manual" : undefined} hasFirstFrame={references.some(reference => reference.mimeType.startsWith("image/")) || selectedPortraits.some(portrait => portrait.mediaKind === "image")} onModelChange={chooseModel} onChange={next => setDraft(current => ({ ...current, ...next }))} /></FloatingStudioDockPanel>
    <div className="studio-prompt-actions"><div className="studio-draft-actions"><details className="floating-studio-draft-tools" open={document.documentElement.dataset.design !== "floating" || undefined}><summary hidden={document.documentElement.dataset.design !== "floating"} aria-label="草稿操作"><Save size={15} /><span>草稿</span></summary><div><ProductButton type="button" className="button ghost" onClick={() => run(saveDraft, "项目已保存")}><Save size={16} />保存草稿</ProductButton></div></details>{latestGeneration && <StudioSubmissionStatus job={latestGeneration} label={statusLabels[latestGeneration.status]} onDetails={() => onNavigate("jobs")} />}</div><ProductButton type="button" className="button primary" disabled={manualPending} onClick={() => { if (manualSubmitting.current) return; manualBusyChanged(true); void run(async () => { let prepared = false; try { await saveDraft(); setPreview(await window.xinying.jobs.preview(project.id)); prepared = true; } finally { if (!prepared) manualBusyChanged(false); } }); }}><Send size={16} />{manualPending ? "正在提交…" : "提交生成"}</ProductButton></div>
    <ManualGenerationSubmission autoSubmit onBusyChange={manualBusyChanged} key={project.id} projectId={project.id} preview={preview} count={generationCount} onCount={setGenerationCount} onClose={() => setPreview(null)} beforeSubmit={saveDraft} run={run} onDetails={() => onNavigate("jobs")} blockingIssues={imageIssues} />
    </FloatingStudioDock>
    </div>
    </div>
    {authorizationTarget && <div className="modal-backdrop"><section className="confirm-modal portrait-authorization-modal"><div className="modal-icon"><UserRoundCheck size={21} /></div><h2>把“{authorizationTarget.name}”授权为虚拟人像</h2><p>这是首次合规确认。确认后会记住设置，以后点击卡片即可直接在后台授权，不再重复弹出本窗口。</p><label className="consent-banner"><input type="checkbox" checked={authorizationConsent} onChange={(event) => setAuthorizationConsent(event.target.checked)} /><span><strong>确认原创、合法权利与自动授权</strong>我确认该素材为原创设计的虚拟人像，享有完整合法权利，不与任何自然人的肖像或形象相同或相似，并同意心影《虚拟人像素材合规承诺与授权确认书》。</span></label><div className="modal-actions"><ProductButton className="button ghost" onClick={() => setAuthorizationTarget(null)}>取消</ProductButton><ProductButton className="button primary" disabled={!authorizationConsent} onClick={() => startReferenceAuthorization(authorizationTarget, true)}><UserRoundCheck size={16} />确认并开始后台授权</ProductButton></div></section></div>}
    {sharedMediaDeleteTarget && <div className="modal-backdrop"><section className="confirm-modal reference-delete-modal"><div className="modal-icon danger"><Trash2 size={21} /></div><h2>从共享素材库删除“{sharedMediaDeleteTarget.name}”？</h2><p>只删除共享库保存的母版；已经加入各项目的独立参考副本和已排队任务不会受影响。</p><div className="modal-actions"><ProductButton type="button" className="button ghost" onClick={() => setSharedMediaDeleteTarget(null)}>取消</ProductButton><ProductButton type="button" className="button danger" onClick={() => void run(async () => { const id = sharedMediaDeleteTarget.id; await window.xinying.sharedMedia.remove(id); setSharedMedia(await window.xinying.sharedMedia.list()); await reloadRefs(); setSharedMediaDeleteTarget(null); }, "共享素材已删除，项目中的独立副本保持不变")}><Trash2 size={16} />确认删除母版</ProductButton></div></section></div>}
    {referenceDeleteTarget && <div className="modal-backdrop"><section className="confirm-modal reference-delete-modal"><div className="modal-icon danger"><Trash2 size={21} /></div><h2>从当前项目删除 {materialLabels[materialOrder.indexOf(referenceMaterialKey(referenceDeleteTarget.id))]}？</h2><div className="reference-delete-summary"><div className="reference-delete-media">{mediaKindFromMime(referenceDeleteTarget.mimeType) === "image" ? <img src={window.xinying.references.mediaUrl(referenceDeleteTarget.filePath)} alt={referenceDeleteTarget.name} /> : mediaKindFromMime(referenceDeleteTarget.mimeType) === "video" ? <video src={window.xinying.references.mediaUrl(referenceDeleteTarget.filePath)} muted /> : <Film size={30} />}</div><div><strong>{referenceDeleteTarget.name}</strong><span>删除后，同类型素材编号会自动前移。</span></div></div><p>只删除 APP 为当前项目保存的这份参考素材，不会删除原始文件，也不会删除已经上传到心影的虚拟人像。</p><div className="modal-actions"><ProductButton type="button" className="button ghost" onClick={() => setReferenceDeleteTarget(null)}>取消</ProductButton><ProductButton type="button" className="button danger" onClick={() => void run(async () => { const id = referenceDeleteTarget.id; await window.xinying.references.remove(id); const nextReferences = await window.xinying.references.list(project.id); setReferences(nextReferences); setDraft((current) => ({ ...current, materialOrder: reconcileMaterialOrder(current.materialOrder?.filter((key) => key !== referenceMaterialKey(id)), current.portraitIds ?? [], nextReferences.map((reference) => reference.id)) })); setReferenceDeleteTarget(null); }, "素材已删除，同类型后续编号已前移")}><Trash2 size={16} />确认删除</ProductButton></div></section></div>}
  </div></fieldset></div>;
}

export function PortraitsPage({ portraits, jobs, platformPortraits, projects, selectedProject, workspaceName, onSelectProject, run, onNavigate }: { portraits: PortraitAsset[]; jobs: Job[]; platformPortraits: PlatformPortrait[]; projects: Project[]; selectedProject: Project | null; workspaceName: string; onSelectProject: (id: string) => void; run: (action: () => Promise<unknown>, success?: string) => Promise<void>; onNavigate: (page: PageKey) => void }) {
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
  const publicPortraits = usePublicPortraits(showPublicPortraits ? selectedProject?.id ?? null : null, portraitQuery,
    JSON.stringify([selectedProject?.platformWorkspaceId, selectedProject?.platformProjectId, selectedProject?.platformUrl]));
  const [localManageMode, setLocalManageMode] = useState(false);
  const [selectedLocalPortraitIds, setSelectedLocalPortraitIds] = useState<Set<string>>(() => new Set());
  const [localDeleteConfirmOpen, setLocalDeleteConfirmOpen] = useState(false);
  const isMobile = useIsMobileViewport();
  const [mobileSection, setMobileSection] = useState<"shared" | "local">("shared");
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);
  const [consentExpanded, setConsentExpanded] = useState(false);
  const [reviewDetail, setReviewDetail] = useState<{ job: Job; events: JobEvent[] } | null>(null);
  const updateConsent = (confirmed: boolean) => {
    setConsent(confirmed);
    if (confirmed) localStorage.setItem("xinying:portrait-compliance-v1", "confirmed");
    else localStorage.removeItem("xinying:portrait-compliance-v1");
  };
  const scopedPlatformPortraits = [...platformPortraits.filter(portrait => portrait.ownerType !== "public"), ...publicPortraits.portraits]
    .filter((portrait) => !locallyDeletedIds.has(portrait.id) && portrait.available && (!selectedProject?.platformWorkspaceId || !portrait.workspaceId || portrait.workspaceId === selectedProject.platformWorkspaceId));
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
  const localPortraitLocked = (portrait: PortraitAsset) => portraitReviewStatus(portrait, jobs).locked;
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
  return <div><div className="page-heading"><div><span className="eyebrow">AUTHORIZED PORTRAITS</span><h1>虚拟人像管理</h1><p>同步当前个人/团队空间的共享角色，或上传新素材并自动完成合规授权。</p></div><div className="heading-actions"><ProductButton className="button secondary" disabled={!selectedProject} onClick={() => selectedProject && run(() => window.xinying.portraits.sync(selectedProject.id), "当前空间虚拟人像库已同步")}><RefreshCw size={15} />同步当前空间</ProductButton><ProductButton className="button primary" disabled={!consent || !selectedProject} onClick={() => run(() => window.xinying.portraits.pickAndAdd(consent), "虚拟人像素材已导入")}><Plus size={16} />导入新素材</ProductButton></div></div>
    {deleteProgress && <section className={`portrait-delete-progress progress-${deleteProgress.status}`} role="status" aria-live="polite"><div className="progress-heading"><span>{["queued", "deleting"].includes(deleteProgress.status) ? <RefreshCw size={17} className="spinning" /> : deleteProgress.status === "failed" ? <ShieldAlert size={17} /> : <CheckCircle2 size={17} />}</span><div><strong>{deleteProgress.status === "queued" ? "删除任务已排队" : deleteProgress.status === "deleting" ? "正在从心影删除" : deleteProgress.status === "failed" ? "删除在当前项目停止" : "删除已确认"}</strong><small>{deleteProgress.message}</small></div><b>{deleteProgress.current} / {deleteProgress.total}</b>{!["queued", "deleting"].includes(deleteProgress.status) && <ProductButton className="icon-button" title="关闭删除状态" onClick={() => setDeleteProgress(null)}><X size={15} /></ProductButton>}</div><div className="progress-track"><i style={{ width: `${deleteProgress.total ? Math.round((deleteProgress.current / deleteProgress.total) * 100) : 0}%` }} /></div></section>}
    <section className="portrait-project-context panel"><div><Building2 size={18} /><span><small>调用目标项目</small><strong>{selectedProject?.name ?? "尚未选择心影项目"}</strong></span></div><div className="portrait-context-controls">{projects.length > 0 && <select aria-label="切换调用目标项目" value={selectedProject?.id ?? ""} onChange={(event) => onSelectProject(event.target.value)}><option value="" disabled>选择项目</option>{projects.filter((project) => project.platformProjectId && project.platformUrl).map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select>}<ProductButton className="button ghost" onClick={() => onNavigate("projects")}><FolderKanban size={15} />{isMobile ? "切换" : "切换空间/项目"}</ProductButton></div></section>
    {isMobile && consent && !consentExpanded ? (
      <div className="consent-compact panel"><label className="consent-compact-check"><input type="checkbox" checked={consent} onChange={(event) => updateConsent(event.target.checked)} /><span>已勾选合规承诺</span></label><ProductButton type="button" className="button ghost" onClick={() => setConsentExpanded(true)}>查看详情</ProductButton></div>
    ) : (
      <label className="consent-banner"><input type="checkbox" checked={consent} onChange={(event) => { updateConsent(event.target.checked); if (!event.target.checked) setConsentExpanded(false); }} /><span><strong>记住我的合规确认，并在提交时自动勾选心影承诺</strong>我确认素材为我原创设计且享有完整合法权利，不与任何自然人的肖像或形象相同或相似，并同意心影《虚拟人像素材合规承诺与授权确认书》。{isMobile && consent && <ProductButton type="button" className="consent-collapse-link" onClick={(event) => { event.preventDefault(); setConsentExpanded(false); }}>收起</ProductButton>}</span></label>
    )}
    {isMobile && <div className="mobile-segment-tabs" role="tablist" aria-label="人像分类">
      <ProductButton type="button" role="tab" aria-selected={mobileSection === "shared"} className={mobileSection === "shared" ? "active" : ""} onClick={() => setMobileSection("shared")}><span>共享角色</span><b>{sortedPlatformPortraits.length}</b></ProductButton>
      <ProductButton type="button" role="tab" aria-selected={mobileSection === "local"} className={mobileSection === "local" ? "active" : ""} onClick={() => setMobileSection("local")}><span>本地授权</span><b>{portraits.length}</b></ProductButton>
    </div>}
    {(!isMobile || mobileSection === "shared") && <section className="portrait-section">
      <div className="panel-heading compact">
        <div><span className="eyebrow">SYNCED FROM XINYING</span><h2>心影共享库 · {manageMode ? "批量管理" : "可直接调用"}</h2><p>排序使用心影原始上传顺序；进入管理模式后，可选择并永久删除你有权限管理的角色。</p></div>
        <div className="portrait-toolbar">
          <div className="portrait-toolbar-primary">
            <ProductInput className="portrait-search" value={portraitQuery} onChange={(event) => setPortraitQuery(event.target.value)} placeholder="搜索全部角色…" />
            {isMobile && <ProductButton type="button" className={`button ${mobileToolsOpen || showPublicPortraits ? "secondary" : "ghost"} icon-filter-toggle`} aria-expanded={mobileToolsOpen} aria-label="筛选与排序" onClick={() => setMobileToolsOpen(open => !open)}><SlidersHorizontal size={15} /></ProductButton>}
            <ProductButton className={`button ${manageMode ? "primary" : "secondary"}`} disabled={!selectedProject || !availablePlatformPortraits.length} onClick={() => { setManageMode((current) => !current); setSelectedDeleteIds(new Set()); }}><Settings2 size={15} />{manageMode ? "完成" : isMobile ? "管理" : "批量管理"}</ProductButton>
          </div>
          {(!isMobile || mobileToolsOpen) && <div className="portrait-toolbar-secondary">
            <select className="portrait-sort" aria-label="按上传顺序排序" data-testid="portrait-sort" value={portraitSort} onChange={(event) => setPortraitSort(event.target.value as "newest" | "oldest")}>
              <option value="newest">最新上传优先</option>
              <option value="oldest">最早上传优先</option>
            </select>
            <ProductButton className="button ghost" disabled={!selectedProject} onClick={() => updatePublicPortraitVisibility(!showPublicPortraits)}><UsersRound size={15} />{showPublicPortraits ? "隐藏官方公共库" : "显示官方公共库"}</ProductButton>
            <span className="library-count">{manageMode ? "可管理" : "显示"} {visiblePlatformPortraits.length} / {sortedPlatformPortraits.length}</span>
            {hasMorePlatformPortraits && <ProductButton className="library-show-all" onClick={() => setPortraitVisibleLimit(sortedPlatformPortraits.length)}>显示全部</ProductButton>}
          </div>}
        </div>
      </div>
      {showPublicPortraits && <div className="portrait-batch-bar" role="status" aria-live="polite"><span>官方公共库按需加载{publicPortraits.total !== null ? ` · 已载入 ${publicPortraits.portraits.length} / ${publicPortraits.total}` : ""}{publicPortraits.loading ? " · 加载中…" : ""}；搜索框可搜索尚未载入的公共角色。</span><div>{publicPortraits.error ? <><span role="alert">{userFacingError(publicPortraits.error)}</span><ProductButton className="button ghost" disabled={publicPortraits.loading} onClick={publicPortraits.retry}>重试读取</ProductButton></> : publicPortraits.nextCursor && <ProductButton className="button ghost" disabled={publicPortraits.loading} onClick={publicPortraits.more}>加载更多公共角色</ProductButton>}</div></div>}
      {manageMode && <div className="portrait-batch-bar" data-testid="portrait-batch-bar"><div><strong>已选择 {selectedDeletePortraits.length} 项</strong><span>按住卡片拖过可连续多选；从已选卡片开始拖动可批量取消。当前已显示 {deletableVisiblePortraits.length} 项可删除，每批最多 {portraitDeleteLimit} 项。</span></div><div><ProductButton className="button ghost" disabled={!deletableVisiblePortraits.length} onClick={toggleAllVisible}>{allVisibleSelected ? "取消全选当前列表" : "全选当前列表"}</ProductButton><ProductButton className="button ghost" disabled={!selectedDeletePortraits.length} onClick={() => setSelectedDeleteIds(new Set())}>清空选择</ProductButton><ProductButton className="button danger" disabled={!selectedDeletePortraits.length} onClick={() => { setDeleteConsent(false); setDeleteConfirmOpen(true); }}><Trash2 size={15} />永久删除 {selectedDeletePortraits.length || ""} 项</ProductButton></div></div>}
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
            <div className="portrait-media"><PortraitMediaCover src={portrait.previewUrl} name={portrait.displayName} mediaKind={portrait.mediaKind} />{manageMode && <span className={`portrait-select-indicator ${selectedForDelete ? "checked" : ""}`}>{selectedForDelete ? "✓" : ""}</span>}<span className={`portrait-status ${manageMode && !portrait.canDelete ? "portrait-not-deletable" : "portrait-approved"}`}>{manageMode ? (portrait.canDelete ? "可删除" : "无删除权限") : selected ? (order >= 0 ? `已加入 · ${portrait.mediaKind === "video" ? "视频" : portrait.mediaKind === "unknown" ? "待校验" : "图片"}` : "已加入") : portrait.mediaKind === "video" ? "视频角色" : "已授权"}</span></div>
            <div className="portrait-body"><strong>{portrait.displayName}</strong><span>{workspaceName} · {manageMode ? "可管理上传顺序" : "心影库顺序"}：最新第 {portraitUploadOrder(portrait) + 1}</span>{!manageMode && <ProductButton className="button secondary full" disabled={!selectedProject || selected} onClick={() => addToCurrentProject(portrait)}>{selected ? "已加入当前项目参考素材" : "加入当前项目"}</ProductButton>}{manageMode && <span className={portrait.canDelete ? "delete-capability" : "delete-capability unavailable"}>{portrait.canDelete ? (selectedForDelete ? "已加入删除清单" : "点击卡片加入删除清单") : "心影未授予当前账号删除权限"}</span>}</div>
          </article>;
        })}
        {!selectedProject && <EmptyState title="请先选择调用项目" description="不同空间的虚拟人像可见范围不同，先选择项目才能准确读取并调用。" action={<ProductButton className="button primary" onClick={() => onNavigate("projects")}><Building2 size={16} />选择空间和项目</ProductButton>} />}
        {selectedProject && !availablePlatformPortraits.length && <EmptyState title="尚未同步当前空间角色" description="点击“同步当前空间”，读取你或同事已经授权的虚拟人像。" />}
        {availablePlatformPortraits.length > 0 && !visiblePlatformPortraits.length && <EmptyState title={manageMode ? "没有可删除的匹配角色" : "没有匹配角色"} description={manageMode ? "当前筛选结果中没有心影授予本账号删除权限的角色。" : "换一个名称关键词继续搜索。"} />}
        {hasMorePlatformPortraits && <div className="portrait-load-more"><span>已显示 {visiblePlatformPortraits.length} / {sortedPlatformPortraits.length}</span><ProductButton className="button secondary" onClick={loadMorePlatformPortraits}>再显示 {Math.min(portraitPageSize, sortedPlatformPortraits.length - visiblePlatformPortraits.length)} 项</ProductButton><ProductButton className="button ghost" onClick={() => setPortraitVisibleLimit(sortedPlatformPortraits.length)}>显示全部</ProductButton></div>}
      </div>
    </section>}
    {(!isMobile || mobileSection === "local") && <section className="portrait-section">
      <div className="panel-heading compact">
        <div><span className="eyebrow">LOCAL UPLOADS</span><h2>本地授权素材</h2><p>这是心影Pro为自动上传、审核重试和状态对应保留的本地副本；删除本地副本不会删除心影共享库中的已授权角色。</p></div>
        <div className="portrait-toolbar"><ProductButton className={`button ${localManageMode ? "ghost" : "secondary"}`} disabled={!portraits.length} onClick={() => { setLocalManageMode((current) => !current); setSelectedLocalPortraitIds(new Set()); }}><Settings2 size={15} />{localManageMode ? "退出本地管理" : "批量清理"}</ProductButton><span className="library-count">本地 {portraits.length} 项</span></div>
      </div>
      {localManageMode && <div className="portrait-batch-bar"><div><strong>已选择 {selectedLocalPortraits.length} 项</strong><span>可以点击或按住鼠标拖过卡片多选。排队中、审核中或等待人工处理的素材需先到任务队列取消任务。</span></div><div><ProductButton className="button ghost" disabled={!deletableLocalPortraits.length} onClick={toggleAllLocalPortraits}>{allDeletableLocalSelected ? "取消全选" : `全选可删除项（${deletableLocalPortraits.length}）`}</ProductButton><ProductButton className="button ghost" disabled={!selectedLocalPortraits.length} onClick={() => setSelectedLocalPortraitIds(new Set())}>清空选择</ProductButton><ProductButton className="button danger" disabled={!selectedLocalPortraits.length} onClick={() => setLocalDeleteConfirmOpen(true)}><Trash2 size={15} />删除本地副本 {selectedLocalPortraits.length || ""} 项</ProductButton></div></div>}
      <div className={`portrait-grid ${localManageMode ? "drag-select-surface" : ""} ${localPortraitDragSelection.isDragging ? "drag-select-active" : ""}`} {...localPortraitDragSelection.dragProps}>
        {portraits.map((portrait) => {
          const review = portraitReviewStatus(portrait, jobs);
          const active = localPortraitLocked(portrait);
          const selectedForDelete = selectedLocalPortraitIds.has(portrait.id);
          const scope = portrait.applicationScope === "domestic" ? "国内版" : portrait.applicationScope === "overseas" ? "海外版" : "国内版 + 海外版";
          return <article className={`portrait-card ${localManageMode ? "manage-portrait-card" : ""} ${selectedForDelete ? "selected-delete-card" : ""} ${localManageMode && active ? "delete-forbidden-card" : ""}`} key={portrait.id} data-drag-select-id={localManageMode && !active ? portrait.id : undefined} onClick={localManageMode ? () => { if (!localPortraitDragSelection.consumeSuppressedClick()) toggleLocalPortraitSelection(portrait); } : undefined} role={localManageMode ? "checkbox" : undefined} aria-checked={localManageMode ? selectedForDelete : undefined} aria-disabled={localManageMode ? active : undefined} tabIndex={localManageMode && !active ? 0 : undefined}>
            <div className="portrait-media">{portrait.mimeType.startsWith("video") ? <PortraitMediaCover src={window.xinying.references.mediaUrl(portrait.filePath)} name={portrait.displayName} mediaKind="video" sourceType="video" /> : <PortraitMediaCover src={window.xinying.references.mediaUrl(portrait.filePath)} name={portrait.displayName} mediaKind="image" sourceType="image" />}{localManageMode && <span className={`portrait-select-indicator ${selectedForDelete ? "checked" : ""}`}>{selectedForDelete ? "✓" : ""}</span>}<span className={`portrait-status portrait-${review.status}`}>{localManageMode && active ? "任务占用中" : review.label}</span></div>
            <div className="portrait-body">
              <strong>{portrait.displayName}</strong><span>{portrait.gender} · {portrait.ageGroup} · {portrait.ethnicity} · {scope}</span>
              <span>{portrait.consentConfirmed ? "已记录合规确认" : "未确认合规承诺"}</span>
              {review.message && <p role={review.attention ? "status" : undefined}>{review.message}</p>}
              {!localManageMode && <div className="card-actions">
                {review.jobId && review.attention && <ProductButton className="button secondary" onClick={() => void run(async () => {
                  const [job, events] = await Promise.all([window.xinying.jobs.status(review.jobId!), window.xinying.jobs.events(review.jobId!)]);
                  setReviewDetail({ job, events });
                })}><ListTree size={15} />查看处理详情</ProductButton>}
                {(!review.attention || !active) && <ProductButton className="button secondary" disabled={!selectedProject || !portrait.consentConfirmed || active || portrait.platformStatus === "approved"} onClick={() => selectedProject && run(() => window.xinying.portraits.submitReview(portrait.id, selectedProject.id), "上传审核任务已加入队列")}><UserRoundCheck size={15} />{active ? review.label : portrait.platformStatus === "approved" ? "已授权" : "自动上传并授权"}</ProductButton>}
                <ProductButton className="icon-button danger" disabled={active} title={active ? "原审核任务尚未完成，保留素材与提交记录" : "删除本地素材"} onClick={() => confirm("只删除心影Pro中的本地副本？心影共享库中的已授权角色不会被删除。") && run(() => window.xinying.portraits.remove(portrait.id), "本地副本已删除")}><Trash2 size={15} /></ProductButton>
              </div>}
              {localManageMode && <span className={active ? "delete-capability unavailable" : "delete-capability"}>{active ? "原审核任务未完成，请先查看处理详情" : selectedForDelete ? "已加入本地删除清单" : "点击卡片加入删除清单"}</span>}
            </div>
          </article>;
        })}
        {!portraits.length && <EmptyState title="暂无本地授权素材" description="选择心影项目并确认合规声明后，可导入图片或视频并自动授权。" />}
      </div>
    </section>}
    {reviewDetail && <div className="modal-backdrop"><section className="confirm-modal job-detail-modal" role="dialog" aria-label="人像授权处理详情">
      <h2>人像授权处理详情</h2>
      <p>{reviewDetail.job.errorMessage || reviewDetail.job.requiresHumanReason || reviewDetail.job.progressLabel}</p>
      <p>上传成功不等于已授权。只有官方返回审核编号并确认通过后，素材才会标记为“已授权”；回执未明时不会重复注册，也不会改走网页。</p>
      <dl className="job-facts"><div><dt>本地任务</dt><dd>{reviewDetail.job.id}</dd></div><div><dt>审核编号</dt><dd>{reviewDetail.job.platformTaskId?.startsWith("official-portrait:") ? reviewDetail.job.platformTaskId : "尚未取得正式审核编号"}</dd></div></dl>
      <JobDiagnosticsPanel jobId={reviewDetail.job.id} updatedAt={reviewDetail.job.updatedAt} />
      <div className="event-list">{reviewDetail.events.map(event => <div key={event.id}><span>{formatDate(event.createdAt)}</span><strong>{event.code}</strong><p>{event.message}</p></div>)}</div>
      <div className="modal-actions"><ProductButton className="button ghost" onClick={() => onNavigate("jobs")}>打开任务队列</ProductButton><ProductButton className="button primary" onClick={() => setReviewDetail(null)}>关闭</ProductButton></div>
    </section></div>}
    {deleteConfirmOpen && <div className="modal-backdrop"><section className="confirm-modal portrait-delete-modal"><div className="modal-icon danger-modal-icon"><Trash2 size={21} /></div><h2>永久删除 {selectedDeletePortraits.length} 个心影虚拟人像？</h2><p>目标空间：{workspaceName} · 调用项目：{selectedProject?.name ?? "未选择"}</p><div className="warning-box"><span><ShieldAlert size={14} />删除后不可恢复；这些角色会从心影个人或团队共享库中消失，并自动从本 APP 的相关项目参考素材中移除。</span></div><div className="portrait-delete-list">{selectedDeletePortraits.slice(0, 30).map((portrait, index) => <span key={portrait.id}><b>{index + 1}</b>{portrait.displayName}<small>可管理上传最新第 {(portrait.deleteSortOrder ?? portrait.sortOrder) + 1}</small></span>)}{selectedDeletePortraits.length > 30 && <em>另有 {selectedDeletePortraits.length - 30} 项，将按上方选择清单一并删除</em>}</div><label className="delete-confirm-check"><input type="checkbox" checked={deleteConsent} onChange={(event) => setDeleteConsent(event.target.checked)} /><span><strong>我确认永久删除以上虚拟人像</strong>此操作会真实修改心影共享库，无法撤销。</span></label><div className="modal-actions"><ProductButton className="button ghost" onClick={() => { setDeleteConfirmOpen(false); setDeleteConsent(false); }}>取消</ProductButton><ProductButton className="button danger" disabled={!deleteConsent || !selectedProject || !selectedDeletePortraits.length} onClick={() => { if (!selectedProject) return; const ids = selectedDeletePortraits.map((portrait) => portrait.id); setDeleteProgress({ status: "queued", requestedIds: ids, deletedIds: [], currentId: null, currentName: null, current: 0, total: ids.length, message: `已提交，等待删除 ${ids.length} 个虚拟人像` }); setDeleteConfirmOpen(false); setDeleteConsent(false); void run(async () => { await window.xinying.portraits.deletePlatform(selectedProject.id, ids); setSelectedDeleteIds(new Set()); setManageMode(false); }, `已确认心影中不再存在所选 ${ids.length} 个虚拟人像`); }}><Trash2 size={15} />确认永久删除</ProductButton></div></section></div>}
    {localDeleteConfirmOpen && <div className="modal-backdrop"><section className="confirm-modal portrait-delete-modal"><div className="modal-icon danger-modal-icon"><Trash2 size={21} /></div><h2>删除 {selectedLocalPortraits.length} 个本地授权素材副本？</h2><div className="warning-box"><span><ShieldAlert size={14} />只会删除心影Pro数据库记录和本地复制文件，不会删除心影共享库中已经授权的人像，也不会删除你最初导入的原文件。</span></div><div className="portrait-delete-list">{selectedLocalPortraits.slice(0, 30).map((portrait, index) => <span key={portrait.id}><b>{index + 1}</b>{portrait.displayName}<small>{portrait.platformStatus}</small></span>)}{selectedLocalPortraits.length > 30 && <em>另有 {selectedLocalPortraits.length - 30} 项</em>}</div><div className="modal-actions"><ProductButton className="button ghost" onClick={() => setLocalDeleteConfirmOpen(false)}>取消</ProductButton><ProductButton className="button danger" disabled={!selectedLocalPortraits.length} onClick={() => { const ids = selectedLocalPortraits.map((portrait) => portrait.id); setLocalDeleteConfirmOpen(false); void run(async () => { for (const id of ids) await window.xinying.portraits.remove(id); setSelectedLocalPortraitIds(new Set()); setLocalManageMode(false); }, `已删除 ${ids.length} 个本地副本，心影共享库不受影响`); }}><Trash2 size={15} />确认删除本地副本</ProductButton></div></section></div>}
  </div>;
}

type JobFilter = "all" | "active" | "recovering" | "completed" | "failed" | "attention" | "cancelled";

function JobsPage({ jobs, projects, portraits, run }: { jobs: Job[]; projects: Project[]; portraits: PortraitAsset[]; run: (action: () => Promise<unknown>, success?: string) => Promise<void> }) {
  const isMobile = useIsMobileViewport();
  const [detail, setDetail] = useState<{ job: Job; events: JobEvent[] } | null>(null);
  const [filter, setFilter] = useState<JobFilter>("all");
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [originFilter, setOriginFilter] = useState("all");
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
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
    const presentation = jobPresentation(job);
    const haystack = `${displayName(job)} ${job.id} ${job.platformTaskId ?? ""} ${job.platformExecutionId ?? ""} ${jobCategoryLabels[presentation.category]} ${jobMethodLabels[presentation.method]} ${jobOriginLabels[presentation.origin]} ${presentation.modelName ?? ""}`.toLowerCase();
    return matchesFilter && (categoryFilter === "all" || presentation.category === categoryFilter)
      && (originFilter === "all" || presentation.origin === originFilter) && (!normalizedQuery || haystack.includes(normalizedQuery));
  });
  const selected = jobs.filter((job) => selectedIds.has(job.id));
  const selectedTerminal = selected.filter(terminal);
  const allVisibleSelected = visibleJobs.length > 0 && visibleJobs.every((job) => selectedIds.has(job.id));
  const runningGenerationIds = jobs.filter((job) => job.kind === "generation" && job.status === "running").map((job) => job.id);
  const endedIds = jobs.filter(terminal).map((job) => job.id);
  const toggleSelected = (id: string) => setSelectedIds((current) => withSelectionState(current, id, !current.has(id)));
  const removeJobs = (ids: string[], label: string) => {
    if (!ids.length || !confirm(`${label}？\n\n从本地任务列表移除，不会删除官网结果。已完成 MCP 生成的参考素材和参数会保留，以便在结果库继续重新编辑；此操作不会释放这些快照占用的磁盘空间。`)) return;
    void run(async () => {
      const result = await window.xinying.jobs.removeMany(ids);
      setSelectedIds(new Set());
      if (result.skipped.length) throw new Error(`已移除 ${result.removedIds.length} 条记录；另有 ${result.skipped.length} 条任务未结束或原官方回执待核实，已保留，未重新提交。`);
    }, `已移除 ${ids.length} 条任务记录，已完成 MCP 生成的重新编辑数据保留`);
  };

  return <div className="jobs-page">
    <div className="page-heading"><div><span className="eyebrow">TASK CENTER</span><h1>任务队列</h1><p>自动同步心影真实进度、成功与失败状态；记录可以集中筛选和清理。</p></div><div className="heading-actions"><ProductButton className="button secondary" disabled={!runningGenerationIds.length} onClick={() => void run(() => window.xinying.jobs.refresh(runningGenerationIds), "已同步心影任务状态")}><RefreshCw size={16} />同步状态</ProductButton><ProductButton className={`button ${manageMode ? "primary" : "ghost"}`} onClick={() => { setManageMode((current) => !current); setSelectedIds(new Set()); }}><CheckSquare2 size={16} />{manageMode ? "退出管理" : "管理记录"}</ProductButton></div></div>
    {(!isMobile || jobs.filter(recovering).length > 0 || jobs.filter(attention).length > 0) && <section className="panel self-heal-panel"><div className="self-heal-icon"><ShieldAlert size={19} /></div><div><strong>自动修复中心</strong><span>心影Pro 会保存当前阶段，遇到连接、页面、表单或平台繁忙时有限重试；提交确认中断会先查重，不会直接再次点击生成。</span></div><div className="self-heal-counts"><b>{jobs.filter(recovering).length}<small>修复中</small></b><b>{jobs.filter(attention).length}<small>待人工</small></b></div></section>}
    {!isMobile && <section className="job-summary-grid">
      <div><span>进行中</span><strong>{jobs.filter(active).length}</strong><small>含排队与提交</small></div>
      <div><span>自动修复</span><strong>{jobs.filter(recovering).length}</strong><small>按检查点安全续跑</small></div>
      <div><span>已完成</span><strong>{jobs.filter((job) => job.status === "completed").length}</strong><small>心影已确认成功</small></div>
      <div><span>失败 / 待处理</span><strong>{jobs.filter((job) => job.status === "failed" || attention(job)).length}</strong><small>可恢复或查看原因</small></div>
    </section>}
    <section className="panel job-toolbar">
      <div className="job-toolbar-top">
        <div className="result-filter-chips">{filters.map((item) => <ProductButton key={item.key} className={filter === item.key ? "active" : ""} onClick={() => setFilter(item.key)}><span>{item.label}</span><b>{item.count}</b></ProductButton>)}</div>
        {isMobile && <ProductButton type="button" className={`button ${mobileSearchOpen || categoryFilter !== "all" || originFilter !== "all" || query ? "secondary" : "ghost"} icon-filter-toggle`} aria-expanded={mobileSearchOpen} aria-label="搜索与筛选任务" onClick={() => setMobileSearchOpen(open => !open)}><Filter size={15} /></ProductButton>}
      </div>
      {(!isMobile || mobileSearchOpen) && <div className="job-search-filters"><select aria-label="任务类型" value={categoryFilter} onChange={event => setCategoryFilter(event.target.value)}><option value="all">全部类型</option>{Object.entries(jobCategoryLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select><select aria-label="任务来源" value={originFilter} onChange={event => setOriginFilter(event.target.value)}><option value="all">全部来源</option>{Object.entries(jobOriginLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select><ProductInput className="job-search" value={query} onChange={(event) => setQuery(event.target.value)} aria-label="搜索任务" placeholder="搜索项目、模型、来源或任务编号" /></div>}
    </section>
    {manageMode && <section className="panel job-management-bar"><div><ProductButton className="button ghost" disabled={!visibleJobs.length} onClick={() => setSelectedIds(allVisibleSelected ? new Set() : new Set(visibleJobs.map((job) => job.id)))}>{allVisibleSelected ? <CheckSquare2 size={16} /> : <Square size={16} />}{allVisibleSelected ? "取消当前全选" : "全选当前列表"}</ProductButton><span>已选 {selected.length} 条；其中 {selectedTerminal.length} 条可移除</span></div><div><ProductButton className="button danger" disabled={!selectedTerminal.length} onClick={() => removeJobs(selectedTerminal.map((job) => job.id), `移除选中的 ${selectedTerminal.length} 条已结束记录`)}><Trash2 size={16} />移除所选记录</ProductButton><ProductButton className="button danger ghost" disabled={!endedIds.length} onClick={() => removeJobs(endedIds, `清空全部 ${endedIds.length} 条已结束记录`)}><Trash2 size={16} />清空全部已结束</ProductButton></div></section>}
    {isMobile ? <section className="job-mobile-list">{visibleJobs.map((job) => {
      const resumeMessage = job.platformTaskId?.startsWith("pending-chat:") || job.errorCode === "APP_RESTART_DURING_SUBMIT" ? "该任务曾在生成提交阶段中断。请先在原网页确认没有对应的新对话；确认后恢复才可能再次点击生成，是否继续？" : "请确认已经在原网页完成登录、合规、付费或页面检查等人工步骤。现在恢复任务？";
      const progress = job.status === "completed" ? 100 : job.progress;
      return <article key={job.id} data-job-id={job.id} className={`panel job-mobile-card ${selectedIds.has(job.id) ? "selected-job-row" : ""}`}>
        <div className="job-mobile-head">
          {manageMode && <ProductButton className={`job-row-check ${selectedIds.has(job.id) ? "checked" : ""}`} onClick={() => toggleSelected(job.id)}>{selectedIds.has(job.id) ? <CheckSquare2 size={17} /> : <Square size={17} />}</ProductButton>}
          <div className="job-mobile-title"><strong>{displayName(job)}</strong><span>{formatDate(job.updatedAt)} · #{job.id.slice(0, 8)}</span></div>
          <div className="job-mobile-pills"><StatusPill status={job.status} /><RecoveryPill job={job} /></div>
        </div>
        <div className="job-mobile-meta"><JobType job={job} /><JobOriginBadge job={job} />{job.platformExecutionId && <span className="job-exec-chip">#{job.platformExecutionId}</span>}</div>
        {(active(job) || progress !== null || job.requiresHumanReason || job.progressLabel) && <div className="job-mobile-progress-block">
          <div className={`job-progress ${progress === null && active(job) ? "indeterminate" : ""}`}><div><i style={{ width: `${progress ?? 0}%` }} /></div><span>{progress === null ? (active(job) ? "同步中" : "—") : `${Math.round(progress)}%`}</span></div>
          {job.progressLabel && <small className="job-progress-label">{job.progressLabel}</small>}
          {job.requiresHumanReason && <small className="human-reason">{job.requiresHumanReason}</small>}
        </div>}
        <div className="job-mobile-actions">
          <ProductButton className="button ghost" onClick={() => void run(async () => setDetail({ job, events: await window.xinying.jobs.events(job.id) }))}><ListTree size={14} />详情</ProductButton>
          {job.status === "completed" && job.kind === "generation" && <ProductButton className="button secondary" onClick={() => void run(() => window.xinying.jobs.download(job.id), "结果已保存")}><Download size={14} />下载</ProductButton>}
          {["needs-human", "needs-login", "failed"].includes(job.status) && <ProductButton className="button secondary" onClick={() => confirm(resumeMessage) && void run(() => window.xinying.jobs.resume(job.id), "任务已恢复")}><RefreshCw size={14} />恢复</ProductButton>}
          {["queued", "needs-human", "needs-login"].includes(job.status) && <ProductButton className="button ghost" onClick={() => confirm("取消这项尚未运行的任务？") && void run(() => window.xinying.jobs.cancel(job.id), "任务已取消")}><X size={14} />取消</ProductButton>}
          {terminal(job) && <ProductButton className="icon-button danger" title="移除" onClick={() => removeJobs([job.id], "移除这条已结束的任务记录")}><Trash2 size={15} /></ProductButton>}
        </div>
      </article>;
    })}{!visibleJobs.length && <EmptyState title={jobs.length ? "没有匹配的任务" : "暂无任务"} description={jobs.length ? "换一个状态或搜索关键词。" : "从生成工作台提交任务后，会出现在这里。"} />}</section> : <section className="panel table-panel job-table-panel"><table><thead><tr>{manageMode && <th className="job-select-column">选择</th>}<th>任务</th><th>类型 / 方式</th><th>来源</th><th>状态</th><th>生成进度</th><th>心影任务号</th><th>更新时间</th><th>操作</th></tr></thead><tbody>{visibleJobs.map((job) => {
      const resumeMessage = job.platformTaskId?.startsWith("pending-chat:") || job.errorCode === "APP_RESTART_DURING_SUBMIT" ? "该任务曾在生成提交阶段中断。请先在原网页确认没有对应的新对话；确认后恢复才可能再次点击生成，是否继续？" : "请确认已经在原网页完成登录、合规、付费或页面检查等人工步骤。现在恢复任务？";
      const progress = job.status === "completed" ? 100 : job.progress;
      return <tr key={job.id} data-job-id={job.id} className={selectedIds.has(job.id) ? "selected-job-row" : ""}>{manageMode && <td className="job-select-column"><ProductButton className={`job-row-check ${selectedIds.has(job.id) ? "checked" : ""}`} onClick={() => toggleSelected(job.id)}>{selectedIds.has(job.id) ? <CheckSquare2 size={17} /> : <Square size={17} />}</ProductButton></td>}<td><strong>{displayName(job)}</strong><span>任务 {job.id.slice(0, 8)}</span></td><td><JobType job={job} /></td><td><JobOriginBadge job={job} /></td><td><StatusPill status={job.status} /><RecoveryPill job={job} />{job.requiresHumanReason && <small className="human-reason">{job.requiresHumanReason}</small>}</td><td><div className={`job-progress ${progress === null && active(job) ? "indeterminate" : ""}`}><div><i style={{ width: `${progress ?? 0}%` }} /></div><span>{progress === null ? (active(job) ? "状态同步中" : "—") : `${Math.round(progress)}%`}</span></div><small className="job-stage-label">{automationStageLabels[job.automationStage]}</small>{job.progressLabel && <small className="job-progress-label" title={job.progressLabel}>{job.progressLabel}</small>}</td><td className="task-id-cell">{job.platformExecutionId ? `#${job.platformExecutionId}` : job.platformTaskId ?? "—"}</td><td>{formatDate(job.updatedAt)}{job.nextRetryAt && <small className="job-retry-at">重试 {formatDate(job.nextRetryAt)}</small>}{job.lastCheckedAt && <small className="job-checked-at">查询 {formatDate(job.lastCheckedAt)}</small>}</td><td><div className="table-actions"><ProductButton className="icon-button" title="查看任务详情与事件" onClick={() => void run(async () => setDetail({ job, events: await window.xinying.jobs.events(job.id) }))}><ListTree size={15} /></ProductButton>{job.status === "completed" && job.kind === "generation" && <ProductButton className="icon-button" title="下载" onClick={() => void run(() => window.xinying.jobs.download(job.id), "结果已保存")}><Download size={15} /></ProductButton>}{["needs-human", "needs-login", "failed"].includes(job.status) && <ProductButton className="icon-button" title="人工处理完成后恢复" onClick={() => confirm(resumeMessage) && void run(() => window.xinying.jobs.resume(job.id), "任务已恢复")}><RefreshCw size={15} /></ProductButton>}{["queued", "needs-human", "needs-login"].includes(job.status) && <ProductButton className="icon-button" title="取消尚未运行的任务" onClick={() => confirm("取消这项尚未运行的任务？") && void run(() => window.xinying.jobs.cancel(job.id), "任务已取消")}><X size={15} /></ProductButton>}{terminal(job) && <ProductButton className="icon-button danger" title="移出本地任务列表，保留结果快照" onClick={() => removeJobs([job.id], "移除这条已结束的任务记录")}><Trash2 size={15} /></ProductButton>}</div></td></tr>;
    })}</tbody></table>{!visibleJobs.length && <EmptyState title={jobs.length ? "没有匹配的任务" : "暂无任务"} description={jobs.length ? "换一个状态或搜索关键词。" : "从生成工作台提交任务后，会出现在这里。"} />}</section>}
    {detail && <div className="modal-backdrop"><section className="confirm-modal job-detail-modal"><div className="panel-heading compact"><div><span className="eyebrow">TASK AUDIT</span><h2>任务详情</h2></div><div className="detail-status"><StatusPill status={detail.job.status} /><RecoveryPill job={detail.job} /></div></div><JobIdentityFacts job={detail.job} /><dl className="job-facts"><div><dt>本地任务 ID</dt><dd>{detail.job.id}</dd></div><div><dt>自动化检查点</dt><dd>{automationStageLabels[detail.job.automationStage]} · 已恢复 {detail.job.retryCount} 次{detail.job.nextRetryAt ? ` · 下次 ${formatDate(detail.job.nextRetryAt)}` : ""}</dd></div><div><dt>心影会话定位</dt><dd>{detail.job.platformTaskId ?? "尚未生成"}</dd></div><div><dt>心影任务号</dt><dd>{detail.job.platformExecutionId ? `#${detail.job.platformExecutionId}` : "尚未确认；原记录保留，不通过网页补查或重新提交"}</dd></div><div><dt>生成进度</dt><dd>{detail.job.progress === null ? "等待心影返回" : `${detail.job.progress}%`} · {detail.job.progressLabel || "暂无说明"}</dd></div><div><dt>创建 / 更新</dt><dd>{formatDate(detail.job.createdAt)} / {formatDate(detail.job.updatedAt)}</dd></div>{detail.job.lastRecoveryCode && <div><dt>最近恢复原因</dt><dd>{detail.job.lastRecoveryCode}</dd></div>}{detail.job.errorMessage && <div><dt>错误</dt><dd className="danger-text">{detail.job.errorCode} · {detail.job.errorMessage}</dd></div>}{detail.job.requiresHumanReason && <div><dt>人工处理</dt><dd className="warning-text">{detail.job.requiresHumanReason}</dd></div>}</dl><JobDiagnosticsPanel jobId={detail.job.id} updatedAt={detail.job.updatedAt} />{detail.job.kind === "generation" && <><h3 className="detail-section-title">提交快照</h3><JobSubmissionSnapshot job={detail.job} /></>}<h3 className="detail-section-title">事件记录</h3><div className="event-list">{detail.events.map((event) => <div key={event.id}><span>{formatDate(event.createdAt)}</span><strong>{event.code}</strong><p>{event.message}</p></div>)}{!detail.events.length && <span className="muted-text">暂无事件</span>}</div><div className="modal-actions"><ProductButton className="button primary" onClick={() => setDetail(null)}>关闭</ProductButton></div></section></div>}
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

function ResultsPage({ results, projects, libraryProject, libraryProjects, onSelectProject, run, changeClipMarker, onAnnotationsChanged, onLibrarySynced, onHistoryEdited }: { onHistoryEdited: (project: Project) => Promise<void>; changeClipMarker: (id: string, timeMs: number, enabled: boolean) => Promise<void>; onAnnotationsChanged: (updates: ResultAnnotationUpdate[]) => void; onLibrarySynced: (message: string) => void; results: PlatformResult[]; projects: Project[]; libraryProject?: ResultLibraryProject; libraryProjects: ResultLibraryProject[]; onSelectProject: (id: string) => void; run: (action: () => Promise<unknown>, success?: string) => Promise<void> }) {
  const isMobile = useIsMobileViewport();
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [mobileBatchOpen, setMobileBatchOpen] = useState(false);
  const selectedProject = projects.find(project => libraryProject?.localProjectIds.includes(project.id)) ?? null;
  const [source, setSource] = useState<PlatformResultSource>("personal");
  const [filter, setFilter] = useState<ResultFilter>("all");
  const [qualityFilter, setQualityFilter] = useState<ResultQualityFilter>("all");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [viewerId, setViewerId] = useState<string | null>(null);
  const [lastViewedId, setLastViewedId] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [visibleLimit, setVisibleLimit] = useState(120);
  const [cardWidth, setCardWidth] = useState(() => document.documentElement.dataset.design === "floating" ? 390 : document.documentElement.dataset.shell === "suite" ? 340 : 245);
  const { overrides: markOverrides, error: markError, mark: markResults } = useResultMarks(results, onAnnotationsChanged);
  const [mediaRatios, setMediaRatios] = useState<Record<string, number>>({});
  const [originalImageSizes, setOriginalImageSizes] = useState<Record<string, ImageDimensions>>({});
  const [reuseEditing, setReuseEditing] = useState(false);
  const [reuseDraft, setReuseDraft] = useState<ResultReuseDraft | null>(null);
  const [reuseSubmitting, setReuseSubmitting] = useState(false);
  const [reuseError, setReuseError] = useState("");
  const [reuseModelNote, setReuseModelNote] = useState("");
  useEffect(() => setReuseModelNote(""), [viewerId]);
  const reuseRequest = useRef<string | null>(null);
  const cardRefs = useRef(new Map<string, HTMLElement>());
  const viewerVideo = useRef<HTMLVideoElement>(null);
  const resultDisplayOptions = useRef<HTMLDetailsElement>(null);
  const resultBatchTools = useRef<HTMLDetailsElement>(null);
  useDismissableDetails(resultDisplayOptions, document.documentElement.dataset.design === "floating");
  const projectResults = libraryProject ? officialProjectResultRows(results, libraryProject) : [];
  const sourceResults = sortResultsNewestFirst(projectResults.filter((result) => result.source === source));
  const isLocallyMarked = useCallback((result: PlatformResult) => markOverrides[result.id] ?? result.marked, [markOverrides]);
  const isMarked = useCallback((result: PlatformResult) => isLocallyMarked(result) || result.platformMarked === true, [isLocallyMarked]);
  const mediaFilteredResults = sourceResults.filter((result) => filter === "all" || filter === result.mediaKind || (filter === "marked" && isMarked(result)) || (filter === "platform-marked" && result.platformMarked === true));
  const currentResults = mediaFilteredResults.filter(result => matchesResultQuality(result, qualityFilter));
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
  useDismissableDetails(resultBatchTools, document.documentElement.dataset.design === "floating" && selected.length === 0);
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
  }, [libraryProject?.id, source, filter, qualityFilter]);

  useEffect(() => {
    reuseRequest.current = null;
    setReuseError("");
    if (!viewer) {
      setReuseDraft(null);
      setReuseEditing(false);
      return;
    }
    if (!resultReuseIssue(viewer)) {
      setReuseDraft(resultReuseInput(viewer)); setReuseEditing(false); return;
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
    await markResults([id], forced);
  }, [markResults]);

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
  // Image cards already load the original, never previewUrl. Reuse that decode:
  // no second download/probe and no thumbnail-derived dimensions. Key by exact
  // source so replacing or refreshing an original cannot reuse a stale size.
  const rememberOriginalImage = (result: PlatformResult, source: string, image: HTMLImageElement) => {
    rememberMediaRatio(result.id, image.naturalWidth, image.naturalHeight);
    const dimensions = imageDimensions({ width: image.naturalWidth, height: image.naturalHeight });
    if (dimensions) setOriginalImageSizes(current => current[source]?.width === dimensions.width && current[source]?.height === dimensions.height ? current : { ...current, [source]: dimensions });
  };
  const posterUrl = (result: PlatformResult) => result.previewUrl ?? undefined;
  const tabText = source === "personal" ? "我的生成" : "项目素材库（全员）";
  const filterItems: Array<{ key: ResultFilter; label: string; count: number }> = [
    { key: "all", label: isMobile ? "全部" : "全部素材", count: mediaCounts.all },
    { key: "video", label: "视频", count: mediaCounts.video },
    { key: "image", label: "图片", count: mediaCounts.image },
    { key: "marked", label: "已标记", count: mediaCounts.marked },
    { key: "platform-marked", label: "官网收藏", count: mediaCounts.platformMarked },
  ];
  const imageReuseIssue = viewer ? resultReuseIssue(viewer) : null;
  const imageReuse = viewer?.mediaKind === "image";
  const unorderedReferences = viewer?.references ?? [];
  const viewerReferences = viewer && !imageReuseIssue
    ? (viewer!.parameters!.materialOrder as string[]).map(key => unorderedReferences.find(reference => key === `reference:${reference.id}`)!)
    : unorderedReferences;
  const viewerPortraits = Array.isArray(viewer?.parameters?.platformPortraits)
    ? (viewer!.parameters!.platformPortraits as PlatformPortrait[]).filter((item) => item && typeof item.previewUrl === "string")
    : [];
  const canReuse = Boolean(viewer && viewer.source === "personal" && !imageReuseIssue);
  const reuseProfile = modelProfile(reuseDraft?.modelName);
  const reuseAspects = modelAspectRatios(reuseProfile, reuseDraft?.mode, viewerReferences.some(reference => reference.mimeType.startsWith("image/")) || viewerPortraits.some(portrait => portrait.mediaKind === "image")) ?? [];

  return <div className="results-page" data-has-selection={selected.length > 0 || undefined}>
    <div className="page-heading">
      <div><h1>结果库</h1>{libraryProject && <p className="floating-result-project-name">{libraryProject.name}</p>}</div>
      <div className="heading-actions">
        <DraftUpgradeSummary projectIds={libraryProject?.localProjectIds ?? []} />
        <ResultLibraryProjectPicker projects={libraryProjects} value={libraryProject?.id ?? ""} onChange={onSelectProject} />
        <ResultProjectLibrarySync scope={libraryProject} projects={projects} source={source} run={run} />
        <GenerationProgressPanel scope={libraryProject} projects={projects} onSynced={onLibrarySynced} />
      </div>
    </div>
    <div className="floating-results-filters">
    <div className="result-source-tabs" role="tablist" aria-label="结果来源">
      <ProductButton role="tab" aria-selected={source === "personal"} className={source === "personal" ? "active" : ""} onClick={() => setSource("personal")}><CircleUserRound size={17} /><span>我的生成</span><strong>{sourceCounts.personal}</strong></ProductButton>
      <ProductButton role="tab" aria-selected={source === "project"} className={source === "project" ? "active" : ""} onClick={() => setSource("project")}><UsersRound size={17} /><span>{document.documentElement.dataset.design === "floating" ? "全员生成" : isMobile ? "项目素材库" : "项目素材库（全员）"}</span><strong>{sourceCounts.project}</strong></ProductButton>
    </div>
    {markError && <p className="danger-text" role="alert">{markError}，请重试。</p>}
    <section className="result-review-toolbar panel" aria-label="素材分类与显示大小">
      <div className="result-filter-chips">{filterItems.map((item) => <ProductButton key={item.key} aria-pressed={filter === item.key} className={filter === item.key ? "active" : ""} onClick={() => { setFilter(item.key); if (item.key === "image") setQualityFilter("all"); }}>{item.key === "marked" && <Star size={13} fill="currentColor" />}<span>{item.label}</span><b>{item.count}</b></ProductButton>)}</div>
      {isMobile && currentResults.length > 0 && <div className="result-mobile-controls">
        <ProductButton type="button" className={`button ${mobileFiltersOpen || qualityFilter !== "all" ? "secondary" : "ghost"}`} aria-expanded={mobileFiltersOpen} onClick={() => setMobileFiltersOpen(open => !open)}><SlidersHorizontal size={14} />{qualityFilter === "all" ? "画质" : qualityFilter.toUpperCase()}</ProductButton>
        <ProductButton type="button" className={`button ${mobileBatchOpen || selected.length > 0 ? "secondary" : "ghost"}`} aria-expanded={mobileBatchOpen || selected.length > 0} onClick={() => { if (mobileBatchOpen) setSelectedIds(new Set()); setMobileBatchOpen(open => !open); }}><CheckSquare2 size={14} />{mobileBatchOpen || selected.length > 0 ? `选择 (${selected.length})` : "批量"}</ProductButton>
        {mediaCounts.marked > 0 && <ProductButton type="button" className="button ghost" title="下载全部已标记" onClick={() => run(() => window.xinying.results.batchDownload(sourceResults.filter(isMarked).map((result) => result.id)), `已保存 ${mediaCounts.marked} 个已标记原片`)}><Download size={14} />已标记</ProductButton>}
      </div>}
    </section>
    <span className="floating-results-sort" title="最新生成在前；保留现有官方时间与本机回执排序">最新生成优先</span>
    <details ref={resultDisplayOptions} className="floating-results-options" open={document.documentElement.dataset.design !== "floating" || undefined}><summary aria-label="画质筛选与卡片显示"><SlidersHorizontal size={18} /><span>筛选与显示</span></summary><div className="floating-results-options-content">
      <div className="result-size-control"><small title="最新生成在前；自动关联本机生成时间，官方时间缺失时按官方素材编号倒序，不使用同步或下载时间">最新生成在前</small><SlidersHorizontal size={15} /><span>卡片大小</span><input aria-label="结果卡片大小" type="range" min="170" max="390" step="5" value={cardWidth} onChange={(event) => setCardWidth(Number(event.target.value))} /><small>{cardWidth}px</small></div>
    {(!isMobile || mobileFiltersOpen || qualityFilter !== "all") && <ResultQualityFilters results={filter === "image" ? sourceResults : mediaFilteredResults} value={qualityFilter} onChange={value => { setQualityFilter(value); if (value !== "all" && filter === "image") setFilter("video"); }} />}
    {qualityFilter !== "all" && !currentResults.length && <p className="result-quality-empty">当前分类没有符合画质的结果。<ProductButton className="button ghost" onClick={() => setQualityFilter("all")}>清除画质筛选</ProductButton></p>}
    </div></details>
    </div>
    <div className="floating-results-grid-heading"><span>当前分类 <small>{currentResults.length} 个作品</small></span><span>{qualityFilter === "all" ? "全部画质" : qualityFilter.toUpperCase()}</span></div>
    {currentResults.length > 0 && (!isMobile || mobileBatchOpen || selected.length > 0) && <details ref={resultBatchTools} className="floating-results-batch-tools" open={document.documentElement.dataset.design !== "floating" || selected.length > 0 || undefined}><summary hidden={document.documentElement.dataset.design !== "floating"} aria-label="批量选择素材"><CheckSquare2 size={18} /><span>批量选择</span></summary><section className="result-batch-bar panel">
      <div><ProductButton className="button ghost" onClick={() => setSelectedIds(allSelected ? new Set() : new Set(currentResults.map((result) => result.id)))}>{allSelected ? <CheckSquare2 size={16} /> : <Square size={16} />}{allSelected ? "取消全选" : "全选当前分类"}</ProductButton><span className="batch-selection-summary"><strong>已选择 {selected.length} / {currentResults.length}</strong><small>拖动扫选 · 鼠标悬停卡片后按 1 标记</small></span></div>
      <div><ProductButton className="button ghost" disabled={!selected.length} onClick={() => void markResults(selected.map(result => result.id), true)}><Star size={16} />标记</ProductButton><ProductButton className="button ghost" disabled={!selected.length} onClick={() => void markResults(selected.map(result => result.id), false)}>取消标记</ProductButton><ProductButton className="button secondary" disabled={!selected.length} onClick={() => run(() => window.xinying.results.batchDownload(selected.map((result) => result.id)), `已保存 ${selected.length} 个原片`)}><Download size={16} />批量下载原片</ProductButton>{mediaCounts.marked > 0 && <ProductButton className="button secondary" onClick={() => run(() => window.xinying.results.batchDownload(sourceResults.filter(isMarked).map((result) => result.id)), `已保存 ${mediaCounts.marked} 个已标记原片`)}><Download size={16} />下载全部已标记</ProductButton>}</div>
    </section></details>}
    <div className={`result-grid drag-select-surface ${resultDragSelection.isDragging ? "drag-select-active" : ""} ${isMobile && (mobileBatchOpen || selected.length > 0) ? "mobile-selecting" : ""}`} style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${cardWidth}px, 1fr))` }} {...resultDragSelection.dragProps}>{visibleResults.map((result) => {
      const preview = mediaUrl(result);
      const resultTitle = resultDisplayName(result);
      const checked = selectedIds.has(result.id);
      const marked = isMarked(result);
      const ratio = mediaRatios[result.id] ?? 16 / 9;
      return <article ref={(node) => { if (node) cardRefs.current.set(result.id, node); else cardRefs.current.delete(result.id); }} className={`result-card ${ratio < 0.9 ? "portrait-result" : ""} ${lastViewedId === result.id ? "last-viewed" : ""} ${checked ? "selected-result" : ""} ${marked ? "marked-result" : ""}`} key={result.id} data-drag-select-id={result.id} onMouseEnter={(event) => { setHoveredId(result.id); const video = event.currentTarget.querySelector<HTMLVideoElement>("video.result-hover-video"); if (video) void video.play().catch(() => undefined); }} onMouseLeave={(event) => { setHoveredId((current) => current === result.id ? null : current); const video = event.currentTarget.querySelector<HTMLVideoElement>("video.result-hover-video"); if (video) { video.pause(); video.currentTime = 0; } }} onClick={() => { if (!resultDragSelection.consumeSuppressedClick()) setViewerId(result.id); }}>
        <ProductButton className={`result-select ${checked ? "checked" : ""}`} onClick={(event) => { event.stopPropagation(); toggleSelected(result.id); }} aria-label={checked ? "取消选择" : "选择素材"}>{checked ? <CheckSquare2 size={19} /> : <Square size={19} />}</ProductButton>
        {marked && <span className="result-mark"><Star size={11} fill="currentColor" />{result.platformMarked ? (isLocallyMarked(result) ? "本地 · 官网" : "官网收藏") : "已标记"}</span>}
        <span className="result-shortcut-hint">{supportsClipMarkers(result) ? "1 收藏 · 2 打点并收藏" : "按 1 标记"}</span>
        <button type="button" className="result-preview" data-drag-select-preview="" aria-label={`查看${result.mediaKind === "image" ? "图片" : "视频"}：${resultTitle}`} style={{ aspectRatio: String(ratio) }}>
          <ResultQualityBadges result={result} originalImageSize={preview ? originalImageSizes[preview] : undefined} />
          <span className={`result-kind result-kind-${result.mediaKind}`}>{result.mediaKind === "image" ? <ImageIcon size={12} /> : <Video size={12} />}{result.mediaKind === "image" ? "图片" : "视频"}</span>
          {result.mediaKind === "image" && preview ? <img key={preview} loading="lazy" decoding="async" src={preview} alt={result.name || "心影图片素材"} onLoad={(event) => rememberOriginalImage(result, preview, event.currentTarget)} /> : result.mediaKind === "video" && preview ? <LibraryVideoPreview src={preview} poster={posterUrl(result)} active={hoveredId === result.id} onSize={(width, height) => rememberMediaRatio(result.id, width, height)} /> : result.mediaKind === "video" && result.previewUrl ? <img loading="lazy" decoding="async" src={result.previewUrl} alt={result.name || "心影视频封面"} onLoad={(event) => rememberMediaRatio(result.id, event.currentTarget.naturalWidth, event.currentTarget.naturalHeight)} /> : <span className="result-preview-missing">{result.mediaKind === "image" ? <ImageIcon size={32} /> : <Film size={32} />}<span>暂无预览</span></span>}
          {result.mediaKind === "video" && <span className="result-play">▶</span>}
        </button>
        <div className="result-body"><div><strong title={resultTitle}>{resultTitle}</strong><ProductButton type="button" className="floating-result-favorite" aria-label={isLocallyMarked(result) ? "取消本地标记" : "本地标记素材"} aria-pressed={isLocallyMarked(result)} title="仅修改 Pro 本地标记，不改变官网收藏" onClick={event => { event.stopPropagation(); void setResultMarked(result.id); }}><Star size={17} fill={isLocallyMarked(result) ? "currentColor" : "none"} /></ProductButton></div><div className="floating-result-meta"><span>{result.source === "personal" ? "我的生成" : "全员生成"} · </span><span>{resultTimestamp(result) === null ? (isMobile ? "未知时间" : "时间未提供") : formatDate(result.createdAt)}</span></div><ResultCardTools><p title={result.prompt || result.name}>{result.prompt || result.name || "心影历史素材"}</p><div className="result-card-actions"><DraftUpgradeButton source={resultDraftSource(result)} /><ProductButton className="button secondary full" onClick={(event) => { event.stopPropagation(); void run(() => window.xinying.results.download(result.id), "原片已保存"); }}><Download size={16} />{isMobile ? "下载" : "下载原片"}</ProductButton></div></ResultCardTools></div>
      </article>;
    })}{!currentResults.length && <EmptyState title={libraryProject ? (filter === "platform-marked" ? "当前分类还没有官网收藏" : filter === "marked" ? "当前分类还没有已标记素材" : "此项目暂无这类已缓存素材") : "暂无官网项目记录"} description={libraryProject ? (filter === "marked" ? "审片时把鼠标放在卡片上按 1，即可快速加入这里。" : "连接所选官网项目后可同步更多历史；已有记录会保留。") : "从右上角选择官网项目后，可在这里查看结果。"} />}</div>
    {visibleResults.length < currentResults.length && <div className="result-load-more"><span>已显示 {visibleResults.length} / {currentResults.length}</span><ProductButton className="button secondary" onClick={() => setVisibleLimit((current) => current + 120)}>继续加载 120 个</ProductButton></div>}
    {viewer && reuseDraft && createPortal(<div className="modal-backdrop result-viewer-backdrop" role="dialog" aria-modal="true" aria-label="结果详情" onMouseDown={(event) => { if (event.currentTarget === event.target) closeViewer(); }}><section className={`result-viewer ${(mediaRatios[viewer.id] ?? 16 / 9) < 0.9 ? "portrait-viewer" : ""}`}>
      <header><div><strong title={resultDisplayName(viewer)}>{resultDisplayName(viewer)}</strong><span>{viewerIndex + 1} / {currentResults.length} · {resultTimestamp(viewer) === null ? "时间未提供" : formatDate(viewer.createdAt)}{viewer.platformMarked ? " · 官网收藏" : ""}</span></div><div><ProductButton className={`button ${isLocallyMarked(viewer) ? "marked-action" : "ghost"}`} title="仅修改 Pro 本地标记，不改变官网收藏" onClick={() => void setResultMarked(viewer.id)}><Star size={16} fill={isLocallyMarked(viewer) ? "currentColor" : "none"} />{isLocallyMarked(viewer) ? "已标记" : isMobile ? "标记" : "按 1 标记"}</ProductButton><ProductButton className="button secondary" onClick={() => run(() => window.xinying.results.download(viewer.id), "原片已保存")}><Download size={16} />下载原{viewer.mediaKind === "image" ? "图" : "视频"}</ProductButton><ProductButton className="icon-button" onClick={closeViewer} title="关闭"><X size={19} /></ProductButton></div></header>
      <div className="result-viewer-body">
        <div className="result-viewer-stage"><ProductButton className="viewer-nav previous" onClick={() => moveViewer(-1)} title="上一个"><ChevronLeft size={30} /></ProductButton>{mediaUrl(viewer) ? viewer.mediaKind === "image" ? <img key={`${viewer.id}:${mediaUrl(viewer)}`} src={mediaUrl(viewer)!} alt={viewer.name || "心影图片素材"} onLoad={(event) => rememberOriginalImage(viewer, mediaUrl(viewer)!, event.currentTarget)} /> : <video ref={viewerVideo} key={viewer.id} src={mediaUrl(viewer)!} poster={posterUrl(viewer)} controls autoPlay playsInline preload="metadata" onLoadedMetadata={(event) => rememberMediaRatio(viewer.id, event.currentTarget.videoWidth, event.currentTarget.videoHeight)} /> : <div className="viewer-missing"><Film size={42} /><span>请重新同步后查看</span></div>}<ProductButton className="viewer-nav next" onClick={() => moveViewer(1)} title="下一个"><ChevronRightIcon size={30} /></ProductButton></div>
        <aside className="result-viewer-inspector">
          <div className="result-quality-detail"><span>{viewer.mediaKind === "image" ? "图片尺寸" : "视频画质"}</span><ResultQualityBadges result={viewer} originalImageSize={originalImageSizes[mediaUrl(viewer) ?? ""]} /></div>
          <DraftUpgradeButton key={`draft:${viewer.id}`} source={resultDraftSource(viewer)} />
          {supportsClipMarkers(viewer) && <section className="result-detail-section result-clip-markers" aria-label="PR 打点">
            <h3>PR 打点 <small>{viewer.clipMarkersMs?.length ?? 0} 个</small></h3>
            <p className="result-detail-empty">按 2 记录当前时间并收藏；下载 MP4 / MOV 时自动写入剪辑标记。</p>
            <ProductButton className="button secondary" onClick={() => { const video = viewerVideo.current; if (video && video.readyState >= 2 && !video.seeking && Number.isFinite(video.currentTime) && video.currentTime < video.duration) void changeClipMarker(viewer.id, Math.round(video.currentTime * 1000), true); }}><Plus size={14} />在当前时间打点 <kbd>2</kbd></ProductButton>
            <div className="result-marker-chips">{viewer.clipMarkersMs?.map(time => <span key={time}>
              <ProductButton className="button ghost" title="定位到标记" onClick={() => { if (viewerVideo.current) viewerVideo.current.currentTime = time / 1000; }}>{markerTimeLabel(time)}</ProductButton>
              <ProductButton className="icon-button" aria-label={"删除打点 " + markerTimeLabel(time)} onClick={() => void changeClipMarker(viewer.id, time, false)}><X size={13} /></ProductButton>
            </span>)}</div>
          </section>}
          {reuseEditing && canReuse ? <ImageResultEditor key={viewer.id} result={viewer} initial={reuseDraft} onClose={() => setReuseEditing(false)} onSubmitted={count => {
            void run(async () => closeViewer(), `已加入 ${count} 条生成任务，请在任务队列查看实际提交状态`);
          }} /> : <>
          <section className="result-detail-section"><span className="eyebrow">PROMPT</span><h3>生成提示词</h3>{reuseEditing ? <textarea aria-label="重新编辑提示词" disabled={reuseSubmitting} value={reuseDraft.prompt} onChange={(event) => setReuseDraft((current) => current && ({ ...current, prompt: event.target.value }))} /> : <p className="result-full-prompt">{viewer.prompt || viewer.name || "没有同步到提示词记录"}</p>}</section>
          <section className="result-detail-section"><span className="eyebrow">REFERENCES</span><h3>参考素材 <small>{viewerPortraits.length + viewerReferences.length} 项</small></h3>{viewerPortraits.length + viewerReferences.length > 0 ? <div className="result-reference-list">{viewerPortraits.map((portrait, index) => <div className="result-reference-item" key={`portrait:${portrait.id}`}><img src={portrait.previewUrl} alt={portrait.displayName} /><span><b>@角色 {index + 1}</b><small>{portrait.displayName}</small></span></div>)}{viewerReferences.map((reference, index) => <div className="result-reference-item" key={reference.id}>{reference.mimeType.startsWith("image/") ? <img src={window.xinying.references.mediaUrl(reference.filePath)} alt={reference.name} /> : reference.mimeType.startsWith("video/") ? <video src={window.xinying.references.mediaUrl(reference.filePath)} muted /> : <div className="result-audio-reference">音频</div>}<span><b>@素材 {viewerPortraits.length + index + 1}</b><small>{reference.name}</small></span></div>)}</div> : <p className="result-detail-empty">{imageReuse ? imageReuseIssue ? "原参考素材快照不完整，未假定这是无参考图任务。" : "原任务未使用参考素材；重新编辑不会带入当前工作台的图片。" : "此结果没有完整本地参考快照，请从已核实的会话生成记录重新编辑；不会通过网页还原素材。"}</p>}</section>
          <section className="result-detail-section"><span className="eyebrow">PARAMETERS</span><h3>生成参数</h3>{reuseEditing ? <fieldset className="result-reuse-form" disabled={reuseSubmitting} aria-label="重新编辑参数">
            {!imageReuse && <AdvancedGenerationControls value={reuseDraft} onChange={(next) => setReuseDraft((current) => current ? ({ ...current, ...next }) : current)} />}
            <label>{imageReuse ? "图片模型" : "模型"}<select aria-label={imageReuse ? "图片模型" : "模型"} value={reuseDraft.modelName} onChange={(event) => {
              if (!reuseDraft || reuseDraft.modelName === event.target.value) return;
              const adapted = adaptGenerationModelSettings(reuseDraft, event.target.value, {
                materialKinds: [...viewerPortraits.map(item => item.mediaKind), ...viewerReferences.map(item => mediaKindFromMime(item.mimeType))],
                platformUrl: viewer.parameters?.platformUrl,
              });
              setReuseDraft(adapted.settings); setReuseModelNote(generationModelAdaptationNote(adapted));
            }}>{!generationModelProfiles().some(item => item.name === reuseDraft.modelName) && <option value={reuseDraft.modelName} disabled>{reuseDraft.modelName} · 原选择保留</option>}{generationModelProfiles().filter(profile => imageReuse ? profile.outputKind === "image" : profile.outputKind !== "image").map((profile) => <option key={profile.name} value={profile.name} disabled={generationModelDisabled(profile.name)}>{profile.name}{generationModelSuffix(profile.name)}</option>)}</select></label>
            {reuseModelNote && <p className="result-reuse-note" role="status">{reuseModelNote}</p>}
            {!imageReuse && <label>模式<select value={reuseDraft.mode} onChange={(event) => setReuseDraft((current) => current && ({ ...current, mode: event.target.value as Project["mode"] }))}>{(reuseProfile?.modes ?? [reuseDraft.mode]).map((mode) => <option key={mode} value={mode}>{modeLabels[mode]}</option>)}</select></label>}
            <label>比例<select aria-label="比例" disabled={reuseProfile?.parameterSupport?.aspect === false} value={reuseDraft.aspectRatio} onChange={(event) => setReuseDraft((current) => current && ({ ...current, aspectRatio: event.target.value }))}>{!reuseAspects.includes(reuseDraft.aspectRatio) && <option value={reuseDraft.aspectRatio} disabled>{reuseDraft.aspectRatio} · 原参数保留，需核对</option>}{reuseAspects.map((ratio) => <option key={ratio} value={ratio}>{ratio}</option>)}</select></label>
            <label>分辨率<select aria-label="分辨率" disabled={reuseProfile?.parameterSupport?.resolution === false || !imageReuse && Boolean(reuseDraft.draftMode)} value={reuseDraft.resolution} onChange={(event) => setReuseDraft((current) => current && ({ ...current, resolution: event.target.value }))}>{!imageReuse && <option value="auto">自动</option>}{!(reuseProfile?.resolutions ?? []).includes(reuseDraft.resolution) && (imageReuse || reuseDraft.resolution !== "auto") && <option value={reuseDraft.resolution} disabled>{reuseDraft.resolution} · 原参数保留，需核对</option>}{(reuseProfile?.resolutions ?? []).filter(value => imageReuse || value !== "auto").map((resolution) => <option key={resolution} value={resolution}>{resolutionLabel(resolution)}</option>)}</select></label>
            {imageReuse && <ImageOutputFormatControl modelName={reuseDraft.modelName} value={reuseDraft.imageOutputFormat} onChange={imageOutputFormat => setReuseDraft(current => current && ({ ...current, imageOutputFormat }))} />}
            {!imageReuse && <label>时长（秒）<GenerationDurationControl profile={reuseProfile} value={reuseDraft.duration} onChange={duration => setReuseDraft(current => current && ({ ...current, duration }))} /></label>}
            <label>{imageReuse ? "独立任务数" : "生成条数"}<ProductInput aria-label={imageReuse ? "独立任务数" : "生成条数"} type="number" min="1" max="20" value={reuseDraft.count} onChange={(event) => setReuseDraft((current) => current && ({ ...current, count: Number(event.target.value) }))} /></label>
            {!imageReuse && reuseProfile && (reuseProfile.videoFormats.length > 1 || reuseProfile.parameterSupport?.videoFormat === false) && <label>视频格式<select disabled={Boolean(reuseDraft.draftMode) || reuseProfile.parameterSupport?.videoFormat === false && reuseDraft.videoFormat === "mp4"} value={reuseDraft.videoFormat} onChange={(event) => setReuseDraft((current) => current && ({ ...current, videoFormat: event.target.value as Project["videoFormat"] }))}>{reuseProfile.parameterSupport?.videoFormat === false ? <>{reuseDraft.videoFormat !== "mp4" && <option value={reuseDraft.videoFormat} disabled>{reuseDraft.videoFormat.toUpperCase()} · 原参数保留，需核对</option>}<option value="mp4">模型默认输出</option></> : reuseProfile.videoFormats.map((format) => <option key={format} value={format}>{format.toUpperCase()}</option>)}</select></label>}
            {!imageReuse && <label className="result-audio-toggle"><input type="checkbox" checked={reuseDraft.audioEnabled} onChange={(event) => setReuseDraft((current) => current && ({ ...current, audioEnabled: event.target.checked }))} />生成声音</label>}
            {(imageReuse || reuseProfile?.networkSearchSupported) && <label className="result-audio-toggle"><input type="checkbox" checked={reuseDraft.networkEnabled} onChange={(event) => setReuseDraft((current) => current && ({ ...current, networkEnabled: event.target.checked }))} />联网搜索</label>}
            {imageReuse && <>
              <p className="result-reuse-note">参考图按图片模型的官方规则处理，无需先注册视频角色库；官方内容审核仍生效。</p>
              <label className="result-audio-toggle"><input type="checkbox" checked={reuseDraft.promptOptimizer} onChange={(event) => setReuseDraft((current) => current && ({ ...current, promptOptimizer: event.target.checked }))} />提示词优化</label>
              <p className="result-reuse-note">保持原参考图顺序，在原项目／会话中创建新任务，不改动工作台。每条出图数量以官方模型契约为准；审核或参数无法等效传递时停止，不关闭审核兜底。</p>
            </>}
          </fieldset> : !canReuse && viewer.officialMaterial ? <p className="result-detail-empty">点击下方“重新编辑”读取原模型、参数和参考素材；不使用当前工作台参数代替。</p> : <div className="result-parameter-chips"><span>{reuseDraft.modelName}</span><span>{reuseDraft.aspectRatio}</span><span>{reuseDraft.resolution === "auto" ? "自动分辨率" : resolutionLabel(reuseDraft.resolution)}</span>{viewer.mediaKind === "image" && reuseDraft.imageBackground !== undefined && <span>背景：{imageBackgroundLabel(reuseDraft.imageBackground)}</span>}{viewer.mediaKind === "image" && reuseDraft.imageOutputFormat !== undefined && <span>格式：{imageOutputFormatLabel(reuseDraft.imageOutputFormat)}</span>}{viewer.mediaKind !== "image" && <><span>{reuseDraft.duration} 秒</span><span>{reuseDraft.audioEnabled ? "有声" : "无声"}</span><span>{reuseDraft.videoFormat.toUpperCase()}</span></>}{reuseDraft.networkEnabled && <span>已联网</span>}</div>}</section>
          {reuseError && <p role="alert" className="danger-text">{reuseError}</p>}
          <div className="result-reuse-actions">{canReuse ? !reuseEditing ? <ProductButton className="button primary full" onClick={() => { reuseRequest.current = crypto.randomUUID(); setReuseError(""); setReuseEditing(true); }}><Repeat2 size={16} />复用并编辑</ProductButton> : <><ProductButton className="button ghost" disabled={reuseSubmitting} onClick={() => setReuseEditing(false)}>取消编辑</ProductButton><ProductButton className="button primary" disabled={reuseSubmitting || reuseProfile?.promptRequired !== false && !reuseDraft.prompt.trim() || !Number.isInteger(reuseDraft.count) || reuseDraft.count < 1 || reuseDraft.count > 20} onClick={async () => {
            if (reuseSubmitting) return;
            setReuseSubmitting(true); setReuseError("");
            try { await run(async () => {
              try { await window.xinying.results.reuse(viewer.id, { ...reuseDraft, ...(imageReuse ? { requestId: reuseRequest.current! } : {}) }); }
              catch (error) { setReuseError(userFacingError(error)); throw error; }
              closeViewer();
            }, `已加入 ${reuseDraft.count} 条生成任务，请在任务队列查看实际提交状态`); }
            finally { setReuseSubmitting(false); }
          }}><Send size={16} />{reuseSubmitting ? "确认中…" : `提交生成 ${reuseDraft.count} 条`}</ProductButton></> : viewer.officialMaterial ? <ResultHistoryEditButton key={viewer.id} resultId={viewer.id} onEdited={onHistoryEdited} /> : <p>{imageReuseIssue ?? "原生成快照不完整，请先同步结果库，再读取原生成信息。"}</p>}</div>
          </>}
        </aside>
      </div>
    </section></div>, document.body)}
  </div>;
}
