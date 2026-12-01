// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiPythonCacheSettings } from "../src/renderer/AiPythonCacheSettings";
import type { AiApi, AiPythonCacheStatus } from "../src/shared/ai-contracts";
import type { XinyingApi } from "../src/shared/contracts";

let root: Root, host: HTMLDivElement, api: AiApi;
const snapshot: AiPythonCacheStatus = { supported: true, path: "/private/pro/python-runtime-cache", exists: true, token: "a".repeat(64), bytes: 12345678, files: 50, directories: 10, environments: 1, staging: 2 };
const click = async (text: string) => act(async () => [...host.querySelectorAll<HTMLButtonElement>("button")].find(node => node.textContent!.includes(text))!.click());
const expand = async () => act(async () => { const details = host.querySelector("details")!; details.open = true; details.dispatchEvent(new Event("toggle")); });
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  api = { pythonCacheStatus: vi.fn(async () => ({ ...snapshot })), recyclePythonCache: vi.fn(async () => ({ ...snapshot, exists: false, token: null, bytes: 0, files: 0, environments: 0, staging: 0 })) } as unknown as AiApi;
  window.xinying = { ai: api } as XinyingApi;
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
const render = () => act(async () => root.render(createElement(AiPythonCacheSettings)));
describe("low-interruption runtime maintenance settings", () => {
  it("stays collapsed and does not scan until explicitly opened", async () => {
    await render(); expect(host.querySelector("details")!.open).toBe(false); expect(api.pythonCacheStatus).not.toHaveBeenCalled();
    await expand(); expect(api.pythonCacheStatus).toHaveBeenCalledOnce(); expect(host.textContent).toContain("50 个文件"); expect(host.textContent).toContain("2 个未完成暂存");
    expect(api.recyclePythonCache).not.toHaveBeenCalled();
  });
  it("passes only the viewed token and native-confirmation request, then explains recovery and disk-space limits", async () => {
    await render(); await expand(); await click("移入回收站");
    expect(api.recyclePythonCache).toHaveBeenCalledExactlyOnceWith(snapshot.token, true); expect(host.textContent).toContain("不会自动重跑");
    expect(host.textContent).toContain("可能仍占磁盘空间"); expect(host.querySelectorAll("button")[1].disabled).toBe(true);
  });
  it("clears a stale token after cancellation/error and requires a new explicit preview without automatic retry", async () => {
    vi.mocked(api.recyclePythonCache).mockRejectedValueOnce(Error("已取消"));
    await render(); await expand(); await click("移入回收站"); expect(host.textContent).toContain("已取消");
    expect(api.recyclePythonCache).toHaveBeenCalledOnce(); expect(api.pythonCacheStatus).toHaveBeenCalledOnce();
    expect([...host.querySelectorAll("button")].some(node => node.textContent!.includes("移入回收站"))).toBe(false);
    await click("刷新占用"); expect(api.pythonCacheStatus).toHaveBeenCalledTimes(2);
  });
  it("never offers to delete Windows bundled resources", async () => {
    vi.mocked(api.pythonCacheStatus).mockResolvedValueOnce({ ...snapshot, supported: false, path: null, token: null, exists: false });
    await render(); await expand(); expect(host.textContent).toContain("不会删除安装资源"); expect(host.querySelectorAll("button")).toHaveLength(1);
  });
  it("guards repeated clicks during an unresolved native operation", async () => {
    let complete!: (value: AiPythonCacheStatus) => void; vi.mocked(api.recyclePythonCache).mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
    await render(); await expand(); await click("移入回收站");
    expect(host.getAttribute("aria-busy")).toBeNull(); expect(host.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect([...host.querySelectorAll("button")].every(node => node.disabled)).toBe(true); expect(api.recyclePythonCache).toHaveBeenCalledOnce();
    await act(async () => complete({ ...snapshot, exists: false, token: null }));
  });
});
