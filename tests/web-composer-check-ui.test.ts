// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WebComposerCheck } from "../src/renderer/components/WebComposerCheck";
import type { XinyingApi } from "../src/shared/contracts";
let host: HTMLDivElement, root: Root, inspect: ReturnType<typeof vi.fn>;
const render = (platformUrl: string = "exact-target") => act(() => root.render(createElement(WebComposerCheck, { projectId: "local", platformUrl })));
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host); inspect = vi.fn();
  window.xinying = { inspectWebComposer: inspect } as unknown as XinyingApi;
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
it("does not inspect on mount; one explicit click checks only the exact target", async () => {
  inspect.mockResolvedValue({ presentation: "revealed" }); render(); expect(inspect).not.toHaveBeenCalled();
  await act(async () => host.querySelector("button")!.click());
  expect(inspect).toHaveBeenCalledExactlyOnceWith("local", "exact-target");
  expect(host.textContent).toContain("未上传或生成"); expect(host.textContent).toContain("已恢复显示");
});
it("does not show an older observation after switching target", async () => {
  let resolve!: (value: unknown) => void; inspect.mockReturnValue(new Promise(done => { resolve = done; })); render();
  act(() => host.querySelector("button")!.click()); expect(host.querySelector("button")!.disabled).toBe(true);
  render("new-target"); await act(async () => resolve({ presentation: "revealed" }));
  expect(host.querySelector('[role="status"]')).toBeNull(); expect(host.querySelector("button")!.disabled).toBe(false);
});
it("reports refusal without offering to upload, change target or submit", async () => {
  inspect.mockRejectedValue(Error("欢迎框有未提交内容")); render(); await act(async () => host.querySelector("button")!.click());
  expect(host.textContent).toContain("欢迎框有未提交内容"); expect(host.querySelectorAll("button")).toHaveLength(1);
});
