// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { PortraitsPage } from "../src/renderer/App";
import type { Job, PortraitAsset, XinyingApi } from "../src/shared/contracts";

it("shows an actionable paused card from a public job summary and opens its original details with no re-upload", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const original = { id: "job-original", portraitId: "portrait-local", kind: "portrait-review", status: "needs-human",
    platformTaskId: "official-portrait-pending:job-original", errorMessage: "官方注册请求被拒绝，具体原因待核实",
    createdAt: "2026-12-06T00:00:00Z", updatedAt: "2026-12-06T00:00:01Z", parameters: {} } as Job;
  const portrait = { id: "portrait-local", displayName: "本地测试", mimeType: "image/png", filePath: "/fixture/portrait.png",
    consentConfirmed: true, applicationScope: "domestic", platformStatus: "queued", reviewNote: "" } as PortraitAsset;
  const status = vi.fn(async () => original), events = vi.fn(async () => []), submitReview = vi.fn(), remove = vi.fn();
  window.xinying = { portraits: { onDeleteProgress: () => () => {}, submitReview, remove },
    jobs: { status, events }, references: { mediaUrl: (value: string) => value } } as unknown as XinyingApi;
  const host = document.createElement("div"), root = createRoot(host), navigate = vi.fn(); document.body.append(host);
  try {
    await act(async () => root.render(createElement(PortraitsPage, { portraits: [portrait], jobs: [original], platformPortraits: [], projects: [],
      selectedProject: null, workspaceName: "测试", onSelectProject: vi.fn(), onNavigate: navigate, run: async action => { await action(); } })));
    expect(host.querySelector(".portrait-status")?.textContent).toBe("提交待核实");
    expect(host.textContent).toContain(original.errorMessage);
    expect(host.textContent).not.toContain("queued");
    const details = [...host.querySelectorAll("button")].find(button => button.textContent === "查看处理详情")!;
    expect(details.disabled).toBe(false);
    expect(host.querySelector<HTMLButtonElement>('button[title="原审核任务尚未完成，保留素材与提交记录"]')?.disabled).toBe(true);
    await act(async () => details.click());
    expect(status).toHaveBeenCalledExactlyOnceWith(original.id); expect(events).toHaveBeenCalledExactlyOnceWith(original.id);
    expect(host.querySelector('[role="dialog"]')?.textContent).toContain("尚未取得正式审核编号");
    expect(host.querySelector('[role="dialog"]')?.textContent).toContain("不会重复注册");
    await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === "打开任务队列")!.click());
    expect(navigate).toHaveBeenCalledWith("jobs"); expect(submitReview).not.toHaveBeenCalled(); expect(remove).not.toHaveBeenCalled();
  } finally { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});
