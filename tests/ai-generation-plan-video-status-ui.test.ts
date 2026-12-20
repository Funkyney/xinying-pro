// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../src/renderer/AiPlanMaterialThumbnail", () => ({ AiPlanMaterialThumbnail: () => null }));
import { AiGenerationPlanPanel } from "../src/renderer/AiGenerationPlanPanel";
import type { AiApi, AiGenerationPlan } from "../src/shared/ai-contracts";
import type { XinyingApi } from "../src/shared/contracts";
import type { VideoReferenceAuthorization } from "../src/shared/video-reference-authorization";
import { planFixture } from "./ai-generation-plan-fixture";

const video = "C:\\fixture\\person.mp4", secondVideo = "C:\\fixture\\other.mp4";
const approved: VideoReferenceAuthorization = { status: "authorized", message: "原视频已核实授权", jobId: "review" };
const videoPlan = () => {
  const plan = planFixture(); plan.manifest.materials = [{ kind: "file", path: video }]; plan.materialLabels = ["@视频1"];
  return plan;
};
let host: HTMLDivElement, root: Root, api: Partial<AiApi>;
const render = async (plan: AiGenerationPlan, targetRevision = 0) => {
  await act(async () => root.render(createElement(AiGenerationPlanPanel, { plan, targetRevision, busy: false, onChanged: vi.fn() })));
};
const statuses = () => [...host.querySelectorAll(".video-authorization-status summary")].map(element => element.textContent);
beforeEach(() => {
  vi.useFakeTimers(); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); localStorage.clear();
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  api = { videoReferenceAuthorization: vi.fn() }; window.xinying = { ai: api } as XinyingApi;
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("plan video authorization readback failures", () => {
  it("replaces an old same-job failure with queued, reviewing and actual approval instead of retaining stale error text", async () => {
    const jobId = "legacy-review";
    api.videoReferenceAuthorization = vi.fn()
      .mockResolvedValueOnce({ [video]: { status: "needs-human", label: "送审前检查未完成", message: "旧错误：项目列表未找到当前项目", jobId } })
      .mockResolvedValueOnce({ [video]: { status: "authorizing", label: "排队中", message: "已恢复原任务，正在重新检查", jobId } })
      .mockResolvedValueOnce({ [video]: { status: "authorizing", label: "官方审核中", message: "官方审核中", jobId } })
      .mockResolvedValueOnce({ [video]: { status: "authorized", message: "官方回执已核实，视频已授权", jobId } });
    await render(videoPlan()); expect(statuses()).toEqual(["送审前检查未完成"]);
    await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
    expect(statuses()).toEqual(["排队中"]); expect(host.textContent).not.toContain("旧错误"); expect(host.textContent).not.toContain("视频已授权");
    await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
    expect(statuses()).toEqual(["官方审核中"]); expect(host.textContent).not.toContain("视频已授权");
    await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
    expect(statuses()).toEqual(["视频已授权"]); expect(host.textContent).not.toContain("旧错误");
    expect(vi.mocked(api.videoReferenceAuthorization!).mock.calls.every(call => call[2] === undefined)).toBe(true);
  });
  it("retains verified approval on a polling failure and accepts the next actual readback", async () => {
    api.videoReferenceAuthorization = vi.fn().mockResolvedValueOnce({ [video]: approved }).mockRejectedValueOnce(Error("状态查询暂不可用"))
      .mockResolvedValueOnce({ [video]: { status: "authorizing", label: "官方审核中", message: "官方正在审核", jobId: "next-review" } });
    await render(videoPlan()); expect(statuses()).toEqual(["视频已授权"]);
    await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
    expect(statuses()).toEqual(["视频已授权"]); expect(host.textContent).toContain("保留上次已核实结果");
    expect(host.textContent).toContain("原视频已核实授权"); expect(host.textContent).not.toContain("授权待处理");
    await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
    expect(statuses()).toEqual(["官方审核中"]); expect(host.textContent).not.toContain("状态查询暂不可用");
    expect(vi.mocked(api.videoReferenceAuthorization!).mock.calls.every(call => call[2] === undefined)).toBe(true);
  });
  it("does not reuse an approval after the project binding changes and the new read fails", async () => {
    api.videoReferenceAuthorization = vi.fn().mockResolvedValueOnce({ [video]: approved }).mockRejectedValue(Error("新目标查询暂不可用"));
    const plan = videoPlan(); await render(plan); expect(statuses()).toEqual(["视频已授权"]);
    await render({ ...plan, target: { ...plan.target, remoteProjectId: "different-project" } }, 1);
    expect(statuses()).toEqual(["授权状态待更新"]); expect(host.textContent).not.toContain("原视频已核实授权");
    expect(host.textContent).not.toContain("视频已授权"); expect(host.textContent).not.toContain("授权失败");
  });
  it("keeps unrelated approved references intact when preparing an added video loses its IPC result", async () => {
    api.pickGenerationMaterials = vi.fn().mockResolvedValue([secondVideo]);
    api.videoReferenceAuthorization = vi.fn().mockResolvedValueOnce({ [video]: approved }).mockRejectedValue(Error("授权状态暂无法核对"));
    await render(videoPlan());
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "添加本地素材")!.click(); });
    expect(statuses()).toEqual(["视频已授权", "授权状态待更新"]);
    expect(host.textContent).not.toContain("授权失败"); expect(host.textContent).not.toContain("授权待处理");
    expect(vi.mocked(api.videoReferenceAuthorization!).mock.calls).toContainEqual(["conversation", [video, secondVideo], true]);
  });
});
