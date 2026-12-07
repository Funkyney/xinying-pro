// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ResultLibrarySync } from "../src/renderer/components/ResultLibrarySync";
import type { XinyingApi } from "../src/shared/contracts";

let host: HTMLDivElement, root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("result library sync feedback", () => {
  it("shows bounded-wait feedback, prevents repeated clicks, and does not change the selected scope", async () => {
    let complete!: () => void;
    const pending = new Promise<void>(resolve => { complete = resolve; });
    const sync = vi.fn(() => pending), run = vi.fn(async (action: () => Promise<unknown>) => { await action(); });
    window.xinying = { results: { sync } } as unknown as XinyingApi;
    await act(async () => root.render(createElement(ResultLibrarySync, { projectId: "local", source: "project", run })));
    const button = host.querySelector("button")!;
    act(() => { button.click(); button.click(); });
    expect(button.disabled).toBe(true); expect(button.getAttribute("aria-busy")).toBe("true");
    expect(host.querySelector('[role="status"]')?.textContent).toContain("最多等待 30 秒");
    expect(host.textContent).toContain("不会重新生成"); expect(sync).toHaveBeenCalledExactlyOnceWith("local", "project");
    await act(async () => { complete(); await pending; });
    expect(button.disabled).toBe(false); expect(host.querySelector('[role="status"]')).toBeNull();
    expect(button.textContent).toContain("同步项目素材库（全员）");
  });
  it("does not sync without a selected project and makes failure recoverable", async () => {
    const sync = vi.fn().mockRejectedValue(Error("read failed"));
    const run = vi.fn(async (action: () => Promise<unknown>) => { try { await action(); } catch { /* App owns the visible error. */ } });
    window.xinying = { results: { sync } } as unknown as XinyingApi;
    await act(async () => root.render(createElement(ResultLibrarySync, { source: "personal", run })));
    expect(host.querySelector("button")!.disabled).toBe(true); expect(sync).not.toHaveBeenCalled();
    await act(async () => root.render(createElement(ResultLibrarySync, { projectId: "local", source: "personal", run })));
    await act(async () => host.querySelector("button")!.click());
    expect(sync).toHaveBeenCalledExactlyOnceWith("local", "personal"); expect(host.querySelector("button")!.disabled).toBe(false);
  });
});
