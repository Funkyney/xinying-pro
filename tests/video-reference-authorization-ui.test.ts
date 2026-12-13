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
    ["needs-human", "授权待处理"], ["not-required", "无需人像授权"], ["idle", "等待授权"],
  ] as const)("shows %s without a confirmation or manual authorize button", async (status, label) => {
    const state: VideoReferenceAuthorization = { status, message: "官方原因：视频超过30秒，要求2至30秒", jobId: "job" };
    await act(async () => root.render(createElement(VideoAuthorizationStatus, { state })));
    expect(host.querySelector("summary")?.textContent).toBe(label);
    expect(host.querySelector("summary")?.getAttribute("aria-label")).toBe(label);
    expect(host.querySelector("details p")?.textContent).toBe(state.message);
    expect(host.querySelector("button")).toBeNull(); expect(host.querySelector('[role="dialog"]')).toBeNull();
  });
});
