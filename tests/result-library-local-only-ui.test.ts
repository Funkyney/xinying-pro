// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ResultLibrarySync } from "../src/renderer/components/ResultLibrarySync";
import type { OfficialMcpStatus, PlatformResultSource, XinyingApi } from "../src/shared/contracts";

const localMessage = "本机已确认结果已刷新；官方当前会话不允许读取远端历史，可使用全员项目素材库，原缓存保留。";
let host: HTMLDivElement, root: Root;
const sync = vi.fn(), status = vi.fn(), caught = vi.fn();
const run = vi.fn(async (action: () => Promise<unknown>) => { try { await action(); } catch (error) { caught(error); } });
const state = (projectId = "local", source: PlatformResultSource = "personal", value = "local-only", message = localMessage) =>
  ({ resultLibrarySync: { projectId, source, state: value, message } }) as OfficialMcpStatus;
const render = async (projectId = "local", source: PlatformResultSource = "personal", successLabel?: string) =>
  act(async () => root.render(h(ResultLibrarySync, { projectId, source, run, successLabel })));
const click = async () => act(async () => host.querySelector<HTMLButtonElement>("button")!.click());
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  for (const mock of [sync, status, caught, run]) mock.mockClear();
  sync.mockReset().mockResolvedValue([]); status.mockReset().mockResolvedValue(state());
  window.xinying = { results: { sync }, officialMcp: { status } } as unknown as XinyingApi;
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("precisely scoped local-only library feedback", () => {
  it("shows a neutral status notice instead of a full-sync success toast", async () => {
    await render(); await click();
    expect(host.querySelector('[role="status"]')?.textContent).toBe(localMessage);
    expect(host.querySelector(".error-banner")).toBeNull();
    expect(host.textContent).not.toContain("当前对话生成素材已同步");
    expect(run).toHaveBeenCalledTimes(1); expect(run.mock.calls[0]).toHaveLength(1);
    expect(status).toHaveBeenCalledTimes(1); expect(caught).not.toHaveBeenCalled();
  });
  it("uses the fixed limited-result explanation if the exact host outcome has no message", async () => {
    status.mockResolvedValue(state("local", "personal", "local-only", ""));
    await render(); await click(); expect(host.querySelector('[role="status"]')?.textContent).toBe(localMessage);
  });
  it.each(["当前对话共3项产出，已刷新2项，1项未在项目素材中返回；原缓存保留。", ""])("shows a neutral partial-result message rather than full success: %s", async message => {
    status.mockResolvedValue(state("local", "personal", "partial", message));
    await render("local", "personal", "不应显示全量同步成功"); await click();
    expect(host.querySelector('[role="status"]')?.textContent).toBe(message || "部分对话素材未在项目列表返回；已刷新可读取结果，原缓存保留。");
    expect(host.querySelector(".error-banner")).toBeNull(); expect(caught).not.toHaveBeenCalled();
    expect(host.textContent).not.toContain("当前对话生成素材已同步"); expect(host.textContent).not.toContain("不应显示全量同步成功");
    expect(run.mock.calls[0]).toHaveLength(1); expect(sync).toHaveBeenCalledTimes(1);
    expect(host.querySelector<HTMLButtonElement>("button")!.disabled).toBe(false);
  });
  it.each([state("other"), state("local", "project"), {} as OfficialMcpStatus, state("local", "personal", "unknown")])("never borrows a missing or another scope's outcome to claim a full sync", async value => {
    status.mockResolvedValue(value); await render(); await click();
    expect(host.textContent).not.toContain(localMessage);
    expect(host.textContent).not.toContain("当前对话生成素材已同步");
    expect(host.querySelector('[role="status"]')?.textContent).toBe("结果已刷新，暂无法确认同步范围；已有缓存保留。");
  });
  it("uses complete host feedback and supports old clients without a status function", async () => {
    status.mockResolvedValue(state("local", "project", "complete", "官方项目素材已完整读取"));
    await render("local", "project"); await click();
    expect(host.textContent).toContain("官方项目素材已完整读取");
    window.xinying = { results: { sync } } as unknown as XinyingApi;
    await render("next", "project", "指定成功说明"); await click(); expect(host.textContent).toContain("指定成功说明");
    expect(run.mock.calls.every(call => call.length === 1)).toBe(true);
  });
  it("propagates a real sync error into run and never invents a success notice", async () => {
    const error = Error("unknown sync failure");
    sync.mockRejectedValueOnce(error);
    await render(); await click();
    expect(caught).toHaveBeenCalledExactlyOnceWith(error);
    expect(host.textContent).not.toContain(localMessage); expect(host.textContent).not.toContain("当前对话生成素材已同步");
    expect(host.querySelector<HTMLButtonElement>("button")!.disabled).toBe(false);
    expect(status).not.toHaveBeenCalled();
  });
  it("keeps a successful refresh neutral if only the subsequent status read fails", async () => {
    status.mockRejectedValueOnce(Error("local status read failed"));
    await render(); await click();
    expect(caught).not.toHaveBeenCalled();
    expect(host.querySelector('[role="status"]')?.textContent).toBe("结果已刷新，暂无法确认同步范围；已有缓存保留。");
    expect(host.textContent).not.toContain("当前对话生成素材已同步");
    expect(host.querySelector<HTMLButtonElement>("button")!.disabled).toBe(false);
    expect(sync).toHaveBeenCalledTimes(1); expect(run.mock.calls[0]).toHaveLength(1);
  });
  it("clears a prior notice on project/source changes and ignores a late sync response", async () => {
    await render(); await click(); expect(host.textContent).toContain(localMessage);
    await render("next"); expect(host.textContent).not.toContain(localMessage);
    let release!: () => void;
    sync.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; }));
    await act(async () => host.querySelector<HTMLButtonElement>("button")!.click());
    await render("next", "project");
    await act(async () => { release(); });
    expect(host.textContent).not.toContain(localMessage); expect(host.textContent).not.toContain("已同步");
  });
  it("discards a late status read even when selection leaves and returns to the same scope", async () => {
    let release!: (value: OfficialMcpStatus) => void;
    status.mockImplementationOnce(() => new Promise<OfficialMcpStatus>(resolve => { release = resolve; }));
    await render(); await act(async () => host.querySelector<HTMLButtonElement>("button")!.click());
    await render("other"); await render();
    await act(async () => { release(state()); });
    expect(host.textContent).not.toContain(localMessage); expect(host.textContent).not.toContain("已同步");
  });
  it("does not display a stale uncertain-scope notice after the status read fails in a different selection", async () => {
    let reject!: (error: Error) => void;
    status.mockImplementationOnce(() => new Promise<OfficialMcpStatus>((_resolve, fail) => { reject = fail; }));
    await render(); await act(async () => host.querySelector<HTMLButtonElement>("button")!.click());
    await render("other");
    await act(async () => { reject(Error("status unavailable")); });
    expect(host.textContent).not.toContain("结果已刷新"); expect(caught).not.toHaveBeenCalled();
  });
});
