// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AccountGenerationProgress, Project } from "../src/shared/contracts";
import type { ResultLibraryProject } from "../src/shared/result-library-scope";
import { GenerationProgressPanel } from "../src/renderer/components/GenerationProgressPanel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe("GenerationProgressPanel per-project auto sync", () => {
  let host: HTMLDivElement;
  let root: Root;
  let listener: ((progress: AccountGenerationProgress) => void) | null = null;
  let startMock: ReturnType<typeof vi.fn>;
  let stopMock: ReturnType<typeof vi.fn>;
  let syncMock: ReturnType<typeof vi.fn>;
  let statusMock: ReturnType<typeof vi.fn>;

  const scopeA: ResultLibraryProject = {
    id: "catalog-a",
    name: "项目 A",
    workspaceId: "ws-1",
    workspaceName: "空间 1",
    remoteProjectId: "project-a",
    localProjectIds: ["local-a"],
  };

  const projects: Project[] = [{
    id: "local-a",
    name: "项目 A",
    platformUrl: "https://www.blueaivideo.com/agentlab?projectId=project-a&sessionId=sess-a",
    platformProjectId: "catalog-a",
    platformWorkspaceId: "ws-1",
  } as Project];

  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    listener = null;
    startMock = vi.fn();
    stopMock = vi.fn();
    syncMock = vi.fn(async () => ({}));
    statusMock = vi.fn(async () => ({
      connected: true,
      enabled: true,
      connecting: false,
      contextMismatch: false,
      remoteProjectId: "project-a",
      sessionId: "sess-a",
    }));
    (window as unknown as { xinying: unknown }).xinying = {
      generationProgress: {
        start: startMock,
        stop: stopMock,
        onChange: (cb: (progress: AccountGenerationProgress) => void) => {
          listener = cb;
          return () => { if (listener === cb) listener = null; };
        },
      },
      officialMcp: {
        status: statusMock,
      },
      results: {
        sync: syncMock,
      },
      session: {
        openLogin: vi.fn(),
      },
    };
  });

  afterEach(async () => {
    await act(async () => { root.unmount(); });
    host.remove();
  });

  it("syncs project library as soon as current project tasks finish even while another project is still running", async () => {
    const initial: AccountGenerationProgress = {
      phase: "ready",
      message: "2 项任务生成中",
      updatedAt: "2026-12-10T09:00:00.000Z",
      tasks: [
        { id: "101", name: "A 任务", typeName: "视频", projectId: "project-a", projectName: "项目 A", createdAt: "2026-12-10T08:59:00.000Z", progress: 50, canceled: false, state: "running" },
        { id: "201", name: "B 任务", typeName: "视频", projectId: "project-b", projectName: "项目 B", createdAt: "2026-12-10T08:59:10.000Z", progress: 20, canceled: false, state: "running" },
      ],
      runningCount: 2,
      succeededCount: 0,
      failedCount: 0,
      waveStartedAt: "2026-12-10T09:00:00.000Z",
      waveCompletedAt: null,
      projectWaves: {
        "project-a": { runningCount: 1, waveStartedAt: "2026-12-10T09:00:00.000Z", waveCompletedAt: null },
        "project-b": { runningCount: 1, waveStartedAt: "2026-12-10T09:00:00.000Z", waveCompletedAt: null },
      },
    };
    startMock.mockResolvedValueOnce(initial);
    const onSynced = vi.fn();

    await act(async () => {
      root.render(createElement(GenerationProgressPanel, { scope: scopeA, projects, onSynced }));
    });
    const trigger = host.querySelector(".generation-progress-trigger") as HTMLButtonElement;
    await act(async () => {
      trigger.click();
      await flushMicrotasks();
    });

    expect(startMock).toHaveBeenCalledTimes(1);
    expect(syncMock).not.toHaveBeenCalled();

    const projectADone: AccountGenerationProgress = {
      phase: "ready",
      message: "1 项任务生成中",
      updatedAt: "2026-12-10T09:01:00.000Z",
      tasks: [
        { id: "201", name: "B 任务", typeName: "视频", projectId: "project-b", projectName: "项目 B", createdAt: "2026-12-10T08:59:10.000Z", progress: 60, canceled: false, state: "running" },
        { id: "101", name: "A 任务", typeName: "视频", projectId: "project-a", projectName: "项目 A", createdAt: "2026-12-10T08:59:00.000Z", progress: 100, canceled: false, state: "succeeded" },
      ],
      runningCount: 1,
      succeededCount: 1,
      failedCount: 0,
      waveStartedAt: "2026-12-10T09:00:00.000Z",
      waveCompletedAt: null,
      projectWaves: {
        "project-a": { runningCount: 0, waveStartedAt: "2026-12-10T09:00:00.000Z", waveCompletedAt: "2026-12-10T09:01:00.000Z" },
        "project-b": { runningCount: 1, waveStartedAt: "2026-12-10T09:00:00.000Z", waveCompletedAt: null },
      },
    };

    await act(async () => {
      listener?.(projectADone);
      await flushMicrotasks();
    });

    expect(syncMock).toHaveBeenCalledTimes(1);
    expect(syncMock).toHaveBeenCalledWith("local-a", "project");
    expect(onSynced).toHaveBeenCalledTimes(1);

    // A later poll where project-b finishes must NOT re-trigger project-a sync for the same completed wave.
    const projectBDone: AccountGenerationProgress = {
      ...projectADone,
      message: "本轮任务已全部结束",
      updatedAt: "2026-12-10T09:02:00.000Z",
      runningCount: 0,
      succeededCount: 2,
      waveCompletedAt: "2026-12-10T09:02:00.000Z",
      projectWaves: {
        "project-a": { runningCount: 0, waveStartedAt: "2026-12-10T09:00:00.000Z", waveCompletedAt: "2026-12-10T09:01:00.000Z" },
        "project-b": { runningCount: 0, waveStartedAt: "2026-12-10T09:00:00.000Z", waveCompletedAt: "2026-12-10T09:02:00.000Z" },
      },
    };

    await act(async () => {
      listener?.(projectBDone);
      await flushMicrotasks();
    });

    expect(syncMock).toHaveBeenCalledTimes(1);
  });

  it("does not trigger sync when only another project completes", async () => {
    const initial: AccountGenerationProgress = {
      phase: "ready",
      message: "1 项任务生成中",
      updatedAt: "2026-12-10T09:00:00.000Z",
      tasks: [
        { id: "201", name: "B 任务", typeName: "视频", projectId: "project-b", projectName: "项目 B", createdAt: "2026-12-10T08:59:10.000Z", progress: 50, canceled: false, state: "running" },
      ],
      runningCount: 1,
      succeededCount: 0,
      failedCount: 0,
      waveStartedAt: "2026-12-10T09:00:00.000Z",
      waveCompletedAt: null,
      projectWaves: {
        "project-b": { runningCount: 1, waveStartedAt: "2026-12-10T09:00:00.000Z", waveCompletedAt: null },
      },
    };
    startMock.mockResolvedValueOnce(initial);
    const onSynced = vi.fn();

    await act(async () => {
      root.render(createElement(GenerationProgressPanel, { scope: scopeA, projects, onSynced }));
    });
    const trigger = host.querySelector(".generation-progress-trigger") as HTMLButtonElement;
    await act(async () => {
      trigger.click();
      await flushMicrotasks();
    });

    await act(async () => {
      listener?.({
        ...initial,
        message: "本轮任务已全部结束",
        updatedAt: "2026-12-10T09:01:00.000Z",
        runningCount: 0,
        succeededCount: 1,
        waveCompletedAt: "2026-12-10T09:01:00.000Z",
        projectWaves: {
          "project-b": { runningCount: 0, waveStartedAt: "2026-12-10T09:00:00.000Z", waveCompletedAt: "2026-12-10T09:01:00.000Z" },
        },
      });
      await flushMicrotasks();
    });

    expect(syncMock).not.toHaveBeenCalled();
    expect(onSynced).not.toHaveBeenCalled();
  });

  it("keeps monitoring in background when closed until current project finishes, syncs, then stops", async () => {
    const initial: AccountGenerationProgress = {
      phase: "ready",
      message: "2 项任务生成中",
      updatedAt: "2026-12-10T09:00:00.000Z",
      tasks: [
        { id: "101", name: "A 任务", typeName: "视频", projectId: "project-a", projectName: "项目 A", createdAt: "2026-12-10T08:59:00.000Z", progress: 50, canceled: false, state: "running" },
        { id: "201", name: "B 任务", typeName: "视频", projectId: "project-b", projectName: "项目 B", createdAt: "2026-12-10T08:59:10.000Z", progress: 20, canceled: false, state: "running" },
      ],
      runningCount: 2,
      succeededCount: 0,
      failedCount: 0,
      waveStartedAt: "2026-12-10T09:00:00.000Z",
      waveCompletedAt: null,
      projectWaves: {
        "project-a": { runningCount: 1, waveStartedAt: "2026-12-10T09:00:00.000Z", waveCompletedAt: null },
        "project-b": { runningCount: 1, waveStartedAt: "2026-12-10T09:00:00.000Z", waveCompletedAt: null },
      },
    };
    startMock.mockResolvedValueOnce(initial);
    const onSynced = vi.fn();

    await act(async () => {
      root.render(createElement(GenerationProgressPanel, { scope: scopeA, projects, onSynced }));
    });
    const trigger = host.querySelector(".generation-progress-trigger") as HTMLButtonElement;
    await act(async () => {
      trigger.click();
      await flushMicrotasks();
    });
    // Close the floating panel while project-a is still running.
    await act(async () => {
      trigger.click();
      await flushMicrotasks();
    });
    expect(stopMock).not.toHaveBeenCalled();

    // Now project-a completes while project-b is still running.
    await act(async () => {
      listener?.({
        ...initial,
        message: "1 项任务生成中",
        updatedAt: "2026-12-10T09:01:00.000Z",
        runningCount: 1,
        succeededCount: 1,
        projectWaves: {
          "project-a": { runningCount: 0, waveStartedAt: "2026-12-10T09:00:00.000Z", waveCompletedAt: "2026-12-10T09:01:00.000Z" },
          "project-b": { runningCount: 1, waveStartedAt: "2026-12-10T09:00:00.000Z", waveCompletedAt: null },
        },
      });
      await flushMicrotasks();
    });

    expect(syncMock).toHaveBeenCalledTimes(1);
    expect(syncMock).toHaveBeenCalledWith("local-a", "project");
    expect(stopMock).toHaveBeenCalledTimes(1);
  });
});

