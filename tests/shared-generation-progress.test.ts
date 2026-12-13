// @vitest-environment jsdom
import { act, createElement as h, Fragment } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AccountGenerationProgress, Job, Project, XinyingApi } from "../src/shared/contracts";
import { createGenerationProgressStore } from "../src/renderer/generation-progress-store";
import { StudioGenerationProgress } from "../src/renderer/components/StudioGenerationProgress";
import { clampGenerationProgressPoint, GenerationProgressPanel } from "../src/renderer/components/GenerationProgressPanel";
import type { ResultLibraryProject } from "../src/shared/result-library-scope";

const progress = (patch: Partial<AccountGenerationProgress> = {}): AccountGenerationProgress => ({ phase: "ready", message: "暂无进行中任务", updatedAt: "2026-12-13T12:00:00Z", tasks: [], runningCount: 0, succeededCount: 0, failedCount: 0, waveStartedAt: null, waveCompletedAt: null, projectWaves: {}, ...patch });
const tick = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
const deferred = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(accept => { resolve = accept; }); return { promise, resolve }; };
const makeApi = () => {
  let listener: ((value: AccountGenerationProgress) => void) | undefined;
  const unsubscribe = vi.fn();
  return {
    start: vi.fn(async () => progress()), stop: vi.fn(async () => undefined), unsubscribe,
    onChange: vi.fn((next: (value: AccountGenerationProgress) => void) => { listener = next; return unsubscribe; }),
    emit: (value: AccountGenerationProgress) => listener?.(value),
  };
};

describe("one serialized renderer generation-progress channel", () => {
  it("shares one listener/start between readers and stops only after the last lease", async () => {
    const api = makeApi(), store = createGenerationProgressStore(api);
    const first = store.acquire(), second = store.acquire(); await tick();
    expect(api.start).toHaveBeenCalledOnce(); expect(api.onChange).toHaveBeenCalledOnce();
    first(); await tick(); expect(api.stop).not.toHaveBeenCalled();
    second(); second(); await tick(); expect(api.stop).toHaveBeenCalledOnce(); expect(api.unsubscribe).toHaveBeenCalledOnce();
  });

  it("coalesces a same-commit route handoff without stop/restart", async () => {
    const api = makeApi(), store = createGenerationProgressStore(api);
    const old = store.acquire(); await tick(); old(); const next = store.acquire(); await tick();
    expect(api.start).toHaveBeenCalledOnce(); expect(api.stop).not.toHaveBeenCalled();
    next(); await tick(); expect(api.stop).toHaveBeenCalledOnce();
  });

  it("does not overwrite a newer push event with a delayed initial IPC snapshot", async () => {
    const api = makeApi(), initial = deferred<AccountGenerationProgress>(); api.start.mockImplementation(() => initial.promise);
    const store = createGenerationProgressStore(api), release = store.acquire();
    api.emit(progress({ message: "较新的消息" })); initial.resolve(progress({ message: "过期的启动快照" })); await tick();
    expect(store.getSnapshot().progress?.message).toBe("较新的消息"); release(); await tick();
  });

  it("serializes late start cleanup and a successor acquired while stop is pending", async () => {
    const api = makeApi(), starting = deferred<AccountGenerationProgress>(), stopping = deferred<void>();
    api.start.mockImplementationOnce(() => starting.promise); api.stop.mockImplementationOnce(() => stopping.promise);
    const store = createGenerationProgressStore(api), first = store.acquire(); first(); await tick();
    expect(api.stop).not.toHaveBeenCalled(); starting.resolve(progress()); await tick();
    expect(api.stop).toHaveBeenCalledOnce(); const second = store.acquire(); await tick();
    expect(api.start).toHaveBeenCalledOnce(); stopping.resolve(); await tick();
    expect(api.start).toHaveBeenCalledTimes(2); expect(api.onChange).toHaveBeenCalledOnce();
    second(); await tick(); expect(api.stop).toHaveBeenCalledTimes(2);
  });

  it("contains a broken preload subscription without a retry loop", async () => {
    const api = makeApi(); api.onChange.mockImplementation(() => { throw Error("本地进度组件不可用"); });
    const store = createGenerationProgressStore(api), release = store.acquire(); await tick();
    expect(api.onChange).toHaveBeenCalledOnce(); expect(store.getSnapshot().error).toContain("不可用");
    release(); await tick(); expect(api.stop).toHaveBeenCalledOnce();
  });

  it("cleans up an issued start after IPC rejection and can start a fresh lease", async () => {
    const api = makeApi(); api.start.mockRejectedValueOnce(Error("进度读取暂不可用"));
    const store = createGenerationProgressStore(api), first = store.acquire(); await tick();
    expect(store.getSnapshot().error).toContain("暂不可用");
    expect(api.start).toHaveBeenCalledOnce();
    first(); await tick();
    expect(api.stop).toHaveBeenCalledOnce(); expect(api.unsubscribe).toHaveBeenCalledOnce();
    const second = store.acquire(); await tick();
    expect(api.start).toHaveBeenCalledTimes(2); expect(api.onChange).toHaveBeenCalledTimes(2);
    expect(store.getSnapshot().error).toBeNull();
    second(); await tick(); expect(api.stop).toHaveBeenCalledTimes(2);
  });
});

describe("manual Studio read-only progress projection", () => {
  let host: HTMLDivElement, root: Root, api: ReturnType<typeof makeApi>;
  const project = { id: "local-a", name: "项目A", platformUrl: "https://blueaivideo.com/agentlab?projectId=remote-a&sessionId=session-a" } as Project;
  const job = (status: Job["status"], extra: Partial<Job> = {}) => ({ id: `local-${status}`, kind: "generation", projectId: "local-a", status, progress: 83, createdAt: "", updatedAt: "", ...extra }) as Job;
  const scope: ResultLibraryProject = { id: "catalog-a", name: "项目A", workspaceId: "workspace-a", workspaceName: "空间A", remoteProjectId: "remote-a", localProjectIds: ["local-a"] };
  const details = vi.fn(), sync = vi.fn();
  const render = async (jobs: Job[] = [], panel = false) => {
    await act(async () => root.render(h(Fragment, null, h(StudioGenerationProgress, { project, jobs, onDetails: details }), panel && h(GenerationProgressPanel, { scope, projects: [project], onSynced: vi.fn() }))));
    await act(tick);
  };
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); details.mockClear(); sync.mockClear(); api = makeApi(); localStorage.clear();
    window.xinying = { generationProgress: api, results: { sync }, session: { openLogin: vi.fn() } } as unknown as XinyingApi;
    host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); await tick(); vi.unstubAllGlobals(); });

  it("shows only current-project official tasks and never invents unknown percentages", async () => {
    const first = { id: "official-a", name: "A官方任务", typeName: "视频", projectId: "remote-a", projectName: "项目A", createdAt: "", progress: 44, canceled: false, state: "running" as const };
    api.start.mockResolvedValue(progress({ tasks: [first, { ...first, id: "official-b", name: "B官方任务", projectId: "remote-b", progress: 92 }], runningCount: 2 }));
    await render([job("running")]);
    expect(host.textContent).toContain("A官方任务"); expect(host.textContent).not.toContain("B官方任务");
    expect(host.querySelector("progress")?.getAttribute("value")).toBe("44");
    await act(async () => api.emit(progress({ tasks: [{ ...first, progress: null }], runningCount: 1 })));
    expect(host.querySelector("progress")?.hasAttribute("value")).toBe(false); expect(host.textContent).not.toContain("83%");
    await act(async () => host.querySelector<HTMLButtonElement>("button")!.click()); expect(details).toHaveBeenCalledOnce();
    expect(sync).not.toHaveBeenCalled();
  });

  it("keeps pending/attention/failure local records without claiming an official percentage", async () => {
    await render([job("queued"), job("needs-human"), job("failed"), job("running", { projectId: "other-local-project" })]);
    expect(host.textContent).toContain("本机任务处理中"); expect(host.textContent).toContain("本机 1 项待处理"); expect(host.textContent).toContain("本机失败记录 1");
    expect(host.querySelector("progress")?.hasAttribute("value")).toBe(false); expect(sync).not.toHaveBeenCalled();
  });

  it("safely falls back to local state when progress capability is absent", async () => {
    window.xinying = { results: { sync } } as unknown as XinyingApi;
    await render([job("queued")]); expect(host.textContent).toContain("仅显示本机任务状态");
    expect(api.start).not.toHaveBeenCalled(); expect(sync).not.toHaveBeenCalled();
  });

  it("does not acquire a monitor for an unbound project or display another project's tasks", async () => {
    await act(async () => root.render(h(StudioGenerationProgress, { project: { ...project, platformUrl: "" }, jobs: [job("queued")], onDetails: details })));
    await act(tick);
    expect(host.textContent).toContain("绑定心影项目后");
    expect(api.start).not.toHaveBeenCalled(); expect(api.onChange).not.toHaveBeenCalled();
    expect(sync).not.toHaveBeenCalled();
  });

  it("treats invalid official percentages as indeterminate without converting local receipt progress", async () => {
    const task = { id: "official-a", name: "A官方任务", typeName: "视频", projectId: "remote-a", projectName: "项目A", createdAt: "", progress: -1, canceled: false, state: "running" as const };
    api.start.mockResolvedValue(progress({ tasks: [task], runningCount: 1 }));
    await render([job("running")]);
    for (const value of [-1, 101, Number.NaN, Number.POSITIVE_INFINITY]) {
      await act(async () => api.emit(progress({ tasks: [{ ...task, progress: value }], runningCount: 1 })));
      expect(host.querySelector("progress")?.hasAttribute("value")).toBe(false);
      expect(host.textContent).not.toContain("83%");
    }
    expect(sync).not.toHaveBeenCalled();
  });

  it("Results and Studio share one backend reader, and closing Results does not stop Studio", async () => {
    await render([], true);
    await act(async () => host.querySelector<HTMLButtonElement>(".generation-progress-trigger")!.click()); await act(tick);
    expect(api.start).toHaveBeenCalledOnce(); expect(api.onChange).toHaveBeenCalledOnce();
    await act(async () => host.querySelector<HTMLButtonElement>(".generation-progress-trigger")!.click()); await act(tick);
    expect(api.stop).not.toHaveBeenCalled(); expect(sync).not.toHaveBeenCalled();
  });

  it("clamps the entire floating panel inside the viewport, not just its header", () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1120 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 720 });
    expect(clampGenerationProgressPoint({ x: 1090, y: 700 }, { width: 380, height: 480 })).toEqual({ x: 732, y: 232 });
    expect(clampGenerationProgressPoint({ x: -10, y: -20 }, { width: 380, height: 480 })).toEqual({ x: 8, y: 8 });
  });
});
