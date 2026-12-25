// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DraftUpgradeButton } from "../src/renderer/components/DraftUpgradeButton";
import { historyDraftSource, resultDraftSource } from "../src/shared/draft-upgrade";
import type { Job } from "../src/shared/contracts";
import { DraftUpgradeProvider, DraftUpgradeSummary } from "../src/renderer/components/DraftUpgradeStatus";
let root: Root, host: HTMLDivElement;
const source = { projectId: "project", taskId: 100 };
const job = (patch: Partial<Job> = {}): Job => ({ id: "upgrade", kind: "generation", projectId: "project", status: "queued", progress: null,
  updatedAt: "2026-12-07T10:00:00Z", createdAt: "2026-12-07T10:00:00Z", references: [],
  parameters: { draftUpgrade: { sourceTaskId: 100, remoteProjectId: "remote", resolution: "4k" } }, ...patch } as Job);
const renderJobs = (jobs: Job[], options: { source?: typeof source; count?: number; onQueued?: () => void } = {}) => createElement(DraftUpgradeProvider,
  { jobs, onQueued: options.onQueued ?? (() => {}), children: createElement("div", {},
    createElement(DraftUpgradeSummary, { projectIds: ["project"] }),
    ...Array.from({ length: options.count ?? 1 }, (_, index) => createElement(DraftUpgradeButton, { key: index, source: options.source ?? source }))) });
beforeEach(() => { (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
it("provides both official actions, not a generation settings edit", async () => {
  const upgradeDraft = vi.fn(async () => job()); (window as any).xinying = { results: { upgradeDraft } };
  await act(async () => root.render(createElement(DraftUpgradeButton, { source: { projectId: "project", taskId: 100 } })));
  expect(host.textContent).toContain("样片升级到1080p"); expect(host.textContent).toContain("样片升级到4K");
  await act(async () => (Array.from(host.querySelectorAll("button")).find(button => button.textContent === "样片升级到4K")!).click());
  expect(upgradeDraft).toHaveBeenCalledExactlyOnceWith({ projectId: "project", taskId: 100, resolution: "4k" });
  expect(host.textContent).toContain("4K · 升级排队中"); expect(host.textContent).not.toContain("升级完成");
});
it("offers only 1080p for an exact Kling 4.5 source and never sends a 4K request", async () => {
  const upgradeDraft = vi.fn(async () => job({ parameters: { draftUpgrade: { sourceTaskId: 100, resolution: "1080p" } } }));
  (window as any).xinying = { results: { upgradeDraft } };
  const source = resultDraftSource({ projectId: "project", mediaKind: "video", parameters: { draftMode: true, executionEngine: "official-mcp",
    officialReceipt: { taskId: 100 }, officialAttempt: { body: { model: "kling-v4-5-preview:img2video" } } } } as any)!;
  expect(source.modelVariant).toBe("kling-v4-5-preview:img2video");
  await act(async () => root.render(createElement(DraftUpgradeButton, { source })));
  expect(host.textContent).toContain("样片升级到1080p"); expect(host.textContent).not.toContain("样片升级到4K");
  await act(async () => host.querySelector("button")!.click());
  expect(upgradeDraft).toHaveBeenCalledExactlyOnceWith({ projectId: "project", taskId: 100, resolution: "1080p" });
});
it("does not show a draft action for an ordinary result or an inferred 480p URL", () => {
  expect(resultDraftSource({ mediaKind: "video", outputUrl: "https://example.com/480p.mp4" } as any)).toBeNull();
  expect(historyDraftSource("project", { mediaKind: "video", status: "completed", settings: { draftMode: false }, officialTaskId: 100 } as any)).toBeNull();
  expect(resultDraftSource({ projectId: "project", mediaKind: "video", parameters: { draftMode: true, executionEngine: "official-mcp", officialReceipt: { taskId: 100 } } } as any)).toEqual({ projectId: "project", taskId: 100 });
});
it("keeps errors actionable and does not replace a failure with success", async () => {
  const upgradeDraft = vi.fn(async () => { throw Error("样片已过期"); }); (window as any).xinying = { results: { upgradeDraft } };
  await act(async () => root.render(createElement(DraftUpgradeButton, { source: { projectId: "project", taskId: 100 } })));
  await act(async () => host.querySelector("button")!.click());
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("过期"); expect(upgradeDraft).toHaveBeenCalledTimes(1);
});
it("updates all cards and the library summary immediately from one queue receipt without per-card reads", async () => {
  const upgradeDraft = vi.fn(async () => job()), onQueued = vi.fn();
  (window as any).xinying = { results: { upgradeDraft }, jobs: { list: vi.fn(), refreshReceipts: vi.fn() } };
  await act(async () => root.render(renderJobs([], { count: 2, onQueued })));
  await act(async () => host.querySelector("button")!.click());
  expect(host.querySelectorAll(".draft-upgrade-status")).toHaveLength(2);
  expect(host.textContent).toContain("1 项样片升级中");
  expect(onQueued).toHaveBeenCalledTimes(1); expect(upgradeDraft).toHaveBeenCalledTimes(1);
  expect(window.xinying.jobs.list).not.toHaveBeenCalled(); expect(window.xinying.jobs.refreshReceipts).not.toHaveBeenCalled();
});
it("restores a saved upgrade on mount and follows running progress to completion without clicking upgrade again", async () => {
  const upgradeDraft = vi.fn(); (window as any).xinying = { results: { upgradeDraft } };
  await act(async () => root.render(renderJobs([job()])));
  expect(host.textContent).toContain("升级排队中"); expect(host.querySelector("progress")).toBeNull();
  await act(async () => root.render(renderJobs([job({ status: "running", progress: 42.4, updatedAt: "2026-12-07T10:00:03Z" })])));
  expect(host.textContent).toContain("4K · 升级中"); expect(host.textContent).toContain("42%");
  expect(host.querySelector("progress")?.value).toBe(42); expect(host.querySelector("progress")?.max).toBe(100);
  await act(async () => root.render(renderJobs([job({ status: "completed", progress: 100, updatedAt: "2026-12-07T10:00:06Z" })])));
  expect(host.textContent).toContain("4K · 升级完成"); expect(host.textContent).toContain("高清结果已加入结果库");
  expect(host.querySelector(".draft-upgrade-summary")).toBeNull(); expect(upgradeDraft).not.toHaveBeenCalled();
});
it.each(["failed", "needs-human", "needs-login", "cancelled"] as const)("keeps %s visible instead of claiming success or retrying", async status => {
  const upgradeDraft = vi.fn(); (window as any).xinying = { results: { upgradeDraft } };
  await act(async () => root.render(renderJobs([job({ status, errorMessage: "核对原升级任务" })])));
  expect(host.querySelector(`.draft-upgrade-status.is-${status}`)).not.toBeNull();
  expect(host.querySelector("progress")).toBeNull(); expect(host.textContent).not.toContain("升级完成");
  expect(host.querySelector(".draft-upgrade-summary")).toBeNull(); expect(upgradeDraft).not.toHaveBeenCalled();
});
it("keeps two target resolutions distinct and hides another original or project", async () => {
  await act(async () => root.render(renderJobs([job(), job({ id: "1080", status: "completed", parameters: { draftUpgrade: { sourceTaskId: 100, remoteProjectId: "remote", resolution: "1080p" } } }),
    job({ id: "other-original", parameters: { draftUpgrade: { sourceTaskId: 101, remoteProjectId: "remote", resolution: "4k" } } }), job({ id: "other-project", projectId: "other" })])));
  expect(host.querySelectorAll(".draft-upgrade-status")).toHaveLength(2);
  expect(host.textContent).toContain("4K · 升级排队中"); expect(host.textContent).toContain("1080p · 升级完成");
});
it("does not leak a late response into a different source card", async () => {
  let resolve!: (value: Job) => void;
  const upgradeDraft = vi.fn(() => new Promise<Job>(done => { resolve = done; })); (window as any).xinying = { results: { upgradeDraft } };
  await act(async () => root.render(renderJobs([])));
  await act(async () => host.querySelector("button")!.click());
  await act(async () => root.render(renderJobs([], { source: { projectId: "other", taskId: 101 } })));
  await act(async () => resolve(job()));
  expect(host.querySelector(".draft-upgrade-status")).toBeNull(); expect(host.textContent).not.toContain("正在核对样片");
});
it("keeps authoritative newer dashboard state and removes archived status after receipt acknowledgement", async () => {
  (window as any).xinying = { results: { upgradeDraft: vi.fn(async () => job()) } };
  await act(async () => root.render(renderJobs([])));
  await act(async () => host.querySelector("button")!.click());
  await act(async () => root.render(renderJobs([job({ status: "completed", updatedAt: "2026-12-07T10:00:06Z" })])));
  expect(host.textContent).toContain("升级完成"); expect(host.textContent).not.toContain("升级排队中");
  await act(async () => root.render(renderJobs([])));
  expect(host.querySelector(".draft-upgrade-status")).toBeNull();
});
it("cancelling native confirmation leaves no invented upgrade task", async () => {
  (window as any).xinying = { results: { upgradeDraft: vi.fn(async () => null) } };
  await act(async () => root.render(renderJobs([])));
  await act(async () => host.querySelector("button")!.click());
  expect(host.querySelector(".draft-upgrade-status")).toBeNull(); expect(host.querySelector(".draft-upgrade-summary")).toBeNull();
});
