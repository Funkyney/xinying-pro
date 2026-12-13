// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ResultProjectLibrarySync } from "../src/renderer/components/ResultLibraryProjectPicker";
import { ResultLibrarySync } from "../src/renderer/components/ResultLibrarySync";
import { GenerationProgressPanel } from "../src/renderer/components/GenerationProgressPanel";
import type { AccountGenerationProgress, OfficialMcpStatus, Project, XinyingApi } from "../src/shared/contracts";
import type { ResultLibraryProject } from "../src/shared/result-library-scope";

const scope: ResultLibraryProject = { id: "catalog-a", name: "结果库项目", workspaceId: "workspace-a", workspaceName: "测试工作空间", remoteProjectId: "remote-a", localProjectIds: ["bound-a"] };
const projects = [{ id: "bound-a", name: "真实本地绑定", platformUrl: "https://blueaivideo.com/agentlab?projectId=remote-a&sessionId=session-a" }] as Project[];
const connected = { connected: true, enabled: true, connecting: false, remoteProjectId: "remote-a", sessionId: "session-a" } as OfficialMcpStatus;
const progress: AccountGenerationProgress = { phase: "ready", message: "暂无进行中任务", tasks: [], runningCount: 0, succeededCount: 0, failedCount: 0, updatedAt: "2026-12-13T14:00:00Z", waveStartedAt: null, waveCompletedAt: null, projectWaves: {} };
const status = vi.fn(), sync = vi.fn(), start = vi.fn(), stop = vi.fn(), onChange = vi.fn(), rebind = vi.fn(), synced = vi.fn();
const run = vi.fn(async (action: () => Promise<unknown>, _success?: string) => { await action(); });
let host: HTMLDivElement, sheet: HTMLStyleElement, root: Root;
const tick = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });
const syncWrapper = () => host.querySelector<HTMLElement>(".result-library-sync")!;
const syncButton = () => syncWrapper().querySelector<HTMLButtonElement>(":scope > button")!;
const progressButton = () => host.querySelector<HTMLButtonElement>(".generation-progress-trigger")!;
const css = (node: Element) => window.getComputedStyle(node);
const shape = (node: Element) => ({ height: css(node).height, minHeight: css(node).minHeight, boxSizing: css(node).boxSizing, marginTop: css(node).marginTop, alignSelf: css(node).alignSelf });
function Heading({ reason, direct = false }: { reason?: string; direct?: boolean }) {
  return h("div", { className: "results-page" }, h("div", { className: "page-heading" },
    h("div", null, h("h1", null, "结果库")), h("div", { className: "heading-actions" },
      direct ? h(ResultLibrarySync, { projectId: reason ? undefined : "bound-a", source: "personal", run, unavailableReason: reason })
        : h(ResultProjectLibrarySync, { scope, projects, source: "personal", run }),
      h(GenerationProgressPanel, { scope, projects, onSynced: synced }))));
}
const render = async (props: Parameters<typeof Heading>[0] = {}) => { await act(async () => root.render(h(Heading, props))); await tick(); };
const expectAlignedRows = () => {
  // jsdom has no native geometry. These are the real scoped structural styles;
  // the separate Electron QA checks actual top/bottom pixel coordinates.
  expect(css(host.querySelector(".heading-actions")!).alignItems).toMatch(/^(start|flex-start)$/);
  expect(css(syncWrapper()).display).toBe("grid");
  expect(css(syncWrapper()).gridTemplateRows).toBe("34px auto");
  for (const button of [syncButton(), progressButton()]) {
    expect(css(button).height).toBe("34px"); expect(css(button).minHeight).toBe("34px");
    expect(css(button).boxSizing).toBe("border-box"); expect(css(button).alignSelf).toBe("flex-start");
  }
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(() => { throw Error("Alignment fixtures cannot access network or submit generation"); }));
  Object.assign(document.documentElement.dataset, { ui: "liquid", shell: "suite", design: "floating", theme: "light" });
  for (const mock of [status, sync, start, stop, onChange, rebind, synced, run]) mock.mockClear();
  status.mockResolvedValue(connected); sync.mockResolvedValue([]); start.mockResolvedValue(progress); stop.mockResolvedValue(undefined); onChange.mockReturnValue(() => undefined);
  window.xinying = { officialMcp: { status, createConversation: rebind }, results: { sync }, generationProgress: { start, stop, onChange } } as unknown as XinyingApi;
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  sheet = document.createElement("style"); sheet.textContent = fs.readFileSync(path.resolve("src/renderer/floating-results.css"), "utf8"); document.head.append(sheet);
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); sheet.remove(); await tick(); localStorage.clear();
  for (const key of ["ui", "shell", "design", "theme"]) delete document.documentElement.dataset[key];
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe("Results heading buttons reserve one equal-height top row independently of status text", () => {
  it.each(["light", "dark"] as const)("keeps sync and progress aligned for empty, short and wrapped notes in %s", async theme => {
    document.documentElement.dataset.theme = theme;
    let buttonShape: ReturnType<typeof shape> | undefined;
    for (const reason of [undefined, "暂未连接", "已有结果可浏览；请先连接当前项目的官方 MCP。".repeat(12)]) {
      await render({ direct: true, reason }); expectAlignedRows();
      const current = shape(syncButton()); buttonShape ??= current; expect(current).toEqual(buttonShape);
      const note = syncWrapper().querySelector("small");
      if (reason) {
        expect(note?.textContent).toBe(reason); expect(css(note!).gridRow).toBe("2");
        expect(css(note!).whiteSpace).not.toBe("nowrap"); expect(css(note!).overflowWrap).toBe("anywhere");
        expect(syncButton().contains(note)).toBe(false); expect(syncButton().disabled).toBe(true);
      } else expect(note).toBeNull();
    }
    expect(sync).not.toHaveBeenCalled(); expect(start).not.toHaveBeenCalled(); expect(rebind).not.toHaveBeenCalled();
  });

  it("preserves the exact bound sync callback and progress toggle while a busy note appears below the buttons", async () => {
    let complete!: (value: never[]) => void;
    const pending = new Promise<never[]>(resolve => { complete = resolve; }); sync.mockReturnValueOnce(pending);
    await render(); expectAlignedRows(); const before = shape(syncButton());
    expect(sync).not.toHaveBeenCalled(); expect(start).not.toHaveBeenCalled();
    await act(async () => { syncButton().click(); syncButton().click(); });
    expect(sync).toHaveBeenCalledExactlyOnceWith("bound-a", "personal"); expect(run).toHaveBeenCalledOnce();
    expect(syncButton().disabled).toBe(true); expect(syncButton().getAttribute("aria-busy")).toBe("true");
    expect(syncWrapper().querySelector('[role="status"]')?.textContent).toContain("最多等待 30 秒");
    expectAlignedRows(); expect(shape(syncButton())).toEqual(before);
    await act(async () => progressButton().click()); await tick();
    expect(progressButton().getAttribute("aria-expanded")).toBe("true"); expect(start).toHaveBeenCalledOnce();
    expect(document.querySelector('[role="dialog"][aria-label="账号生成进度"]')).not.toBeNull();
    expect(host.querySelector('[role="dialog"]')).toBeNull(); expect(sync).toHaveBeenCalledOnce();
    await act(async () => complete([])); await tick(); expect(syncButton().disabled).toBe(false); expectAlignedRows();
    await act(async () => progressButton().click()); await tick();
    expect(progressButton().getAttribute("aria-expanded")).toBe("false"); expect(stop).toHaveBeenCalledOnce();
    expect(rebind).not.toHaveBeenCalled(); expect(synced).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });
});
