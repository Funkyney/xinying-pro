// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VideoAuthorizationStatus } from "../src/renderer/components/VideoAuthorizationStatus";
import type { VideoReferenceAuthorization } from "../src/shared/video-reference-authorization";

let host: HTMLDivElement, root: Root;
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
describe("shared inline video authorization status", () => {
  it.each([
    ["authorizing", "正在授权"], ["authorized", "视频已授权"], ["failed", "授权失败"],
    ["needs-human", "授权已暂停"], ["not-required", "无需人像授权"], ["idle", "尚未送审"],
  ] as const)("shows %s without a confirmation or manual authorize button", async (status, label) => {
    const state: VideoReferenceAuthorization = { status, message: "官方原因：视频超过30秒，要求2至30秒", jobId: "job" };
    await act(async () => root.render(createElement(VideoAuthorizationStatus, { state })));
    expect(host.querySelector("summary")?.textContent).toBe(label);
    expect(host.querySelector("summary")?.getAttribute("aria-label")).toBe(label);
    expect(host.querySelector("details p")?.textContent).toBe(state.message);
    expect(host.querySelector("button")).toBeNull(); expect(host.querySelector('[role="dialog"]')).toBeNull();
  });
  it("does not confuse missing upload permission with an official rejection", async () => {
    const state: VideoReferenceAuthorization = { status: "idle", message: "尚未开启向心影上传素材权限；未上传视频", jobId: null };
    await act(async () => root.render(createElement(VideoAuthorizationStatus, { state })));
    expect(host.querySelector("summary")?.textContent).toBe("尚未送审");
    expect(host.querySelector("details p")?.textContent).toBe(state.message);
    expect(host.textContent).not.toContain("授权失败");
    expect(host.querySelector("button")).toBeNull();
  });
  it("uses the verified preflight label without pretending the official audit rejected the video", async () => {
    const state: VideoReferenceAuthorization = { status: "needs-human", label: "送审前检查未完成", message: "项目归属资料尚未核实；未上传或送审", jobId: "job" };
    await act(async () => root.render(createElement(VideoAuthorizationStatus, { state })));
    expect(host.querySelector("summary")?.textContent).toBe("送审前检查未完成");
    expect(host.textContent).not.toContain("授权待处理"); expect(host.textContent).not.toContain("授权失败");
    expect(host.querySelector("details p")?.textContent).toBe(state.message);
  });
  it("keeps known approval separate from an unavailable status query", async () => {
    const state: VideoReferenceAuthorization = { status: "authorized", message: "视频已授权，可直接复用", jobId: "job" };
    await act(async () => root.render(createElement(VideoAuthorizationStatus, { state, queryError: "连接暂不可用" })));
    expect(host.querySelector("summary")?.textContent).toBe("视频已授权");
    expect(host.querySelector('[role="status"]')?.textContent).toContain("保留上次已核实结果");
    expect(host.querySelector('[role="status"]')?.textContent).toContain("连接暂不可用");
    expect(host.querySelector("details p")?.textContent).toBe(state.message);
  });
  it("does not invent an audit failure or unsent state when the first status query fails", async () => {
    await act(async () => root.render(createElement(VideoAuthorizationStatus, { queryError: "查询中断" })));
    expect(host.querySelector("summary")?.textContent).toBe("授权状态待更新");
    expect(host.textContent).not.toContain("授权失败"); expect(host.textContent).not.toContain("尚未送审");
  });
});
