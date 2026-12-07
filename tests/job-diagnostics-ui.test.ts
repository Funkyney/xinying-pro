// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { JobDiagnosticsPanel } from "../src/renderer/components/JobDiagnosticsPanel";
import { JobSubmissionSnapshot } from "../src/renderer/components/JobSubmissionSnapshot";
import { buildJobDiagnosticReport } from "../src/core/job-diagnostics";

const id = "11111111-1111-4111-8111-111111111111", other = "22222222-2222-4222-8222-222222222222";
const report = (jobId = id) => buildJobDiagnosticReport({ id: jobId, kind: "generation", status: "needs-human", automationStage: "attention", parameters: { officialAttempt: { state: "sending", returnedIdEvidence: { taskId: 71 } } }, references: [], promptSnapshot: "PRIVATE" } as any,
  [{ code: "OFFICIAL_PHASE_TIMING", metadata: { phase: "generation-submit", elapsedMs: 1250, outcome: "interrupted" } } as any]);
let host: HTMLDivElement, root: Root, read: ReturnType<typeof vi.fn>, save: ReturnType<typeof vi.fn>;
const render = async (jobId = id, updatedAt = "version1") => act(async () => root.render(createElement(JobDiagnosticsPanel, { jobId, updatedAt })));
const expand = async () => act(async () => { const details = host.querySelector("details")!; details.open = true; details.dispatchEvent(new Event("toggle")); });
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  read = vi.fn(async (jobId: string) => report(jobId)); save = vi.fn(async () => ({ saved: true }));
  window.xinying = { jobs: { diagnostics: read, exportDiagnostics: save } } as any;
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe("collapsed support diagnostics", () => {
  it("does not fetch while hidden and explains unknown paid submission and client-only timings", async () => {
    await render(); expect(read).not.toHaveBeenCalled(); await expand();
    expect(read).toHaveBeenCalledExactlyOnceWith(id); expect(host.textContent).toContain("可能已提交，回执待核实");
    expect(host.textContent).toContain("1.25 秒 · 已中断"); expect(host.textContent).toContain("不包含官方排队、异步审核或渲染");
    expect(host.textContent).not.toContain("PRIVATE");
  });
  it("discards stale reads after the selected task changes", async () => {
    let resolve!: (value: any) => void; read.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    await render(); await expand(); await render(other); expect(read).toHaveBeenLastCalledWith(other);
    await act(async () => resolve({ ...report(), submission: { ...report().submission, officialTaskIds: [999] } }));
    expect(host.textContent).not.toContain("999"); expect(host.textContent).toContain("71");
  });
  it("exports once despite rapid clicks, and clearly reports cancellation", async () => {
    let resolve!: (value: any) => void; save.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    await render(); await expand(); const button = host.querySelector("button")!;
    await act(async () => { button.click(); button.click(); }); expect(save).toHaveBeenCalledExactlyOnceWith(id); expect(button.disabled).toBe(true);
    await act(async () => resolve({ saved: false })); expect(host.textContent).toContain("已取消导出"); expect(button.disabled).toBe(false);
  });
  it("keeps data unchanged when reading or exporting fails", async () => {
    read.mockRejectedValueOnce(Error("PRIVATE_ERROR")); save.mockRejectedValueOnce(Error("PRIVATE_PATH"));
    await render(); await expand(); expect(host.textContent).toContain("原任务未修改");
    await act(async () => host.querySelector<HTMLButtonElement>("button")!.click());
    expect(host.textContent).not.toContain("PRIVATE_"); expect(host.textContent).toContain("可写的新文件名");
  });
  it("does not show an old task's export completion after switching tasks", async () => {
    let resolve!: (value: any) => void; save.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    await render(); await expand(); await act(async () => host.querySelector<HTMLButtonElement>("button")!.click());
    await render(other); await act(async () => resolve({ saved: true }));
    expect(host.textContent).not.toContain("脱敏诊断已导出"); expect(host.querySelector<HTMLButtonElement>("button")!.disabled).toBe(false);
  });
});

describe("local readable submission snapshot", () => {
  it("keeps the original prompt and typed options, never stringify private execution objects", () => {
    const markup = renderToStaticMarkup(createElement(JobSubmissionSnapshot, { job: { promptSnapshot: "原始 @图1 提示词", references: [],
      parameters: { modelName: "Seedance 2.5 全能参考", autoPortraitAudit: true, officialAttempt: { token: "PRIVATE_TOKEN" }, inspiration: { private: true } } } as any }));
    expect(markup).toContain("原始 @图1 提示词"); expect(markup).toContain("autoPortraitAudit: true");
    expect(markup).not.toMatch(/PRIVATE_TOKEN|\[object Object\]|officialAttempt/);
  });
});
