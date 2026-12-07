import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ constructed: 0, fromPartition: vi.fn(), views: [] as any[] }));
vi.mock("electron", () => ({ app: {}, shell: {}, BrowserWindow: class {}, session: { fromPartition: state.fromPartition },
  WebContentsView: class {
    webContents: any; setVisible = vi.fn(); setBounds = vi.fn();
    constructor() {
      state.constructed++; state.views.push(this); let url = "";
      this.webContents = Object.assign(new EventEmitter(), { getURL: vi.fn(() => url), loadURL: vi.fn(async (value: string) => { url = value; }),
        setWindowOpenHandler: vi.fn(), isDestroyed: vi.fn(() => false), close: vi.fn(), reload: vi.fn() });
    }
  },
}));
import { PlatformViewManager } from "../src/main/platform-view";

function fixture() {
  const addChildView = vi.fn(), window = { contentView: { addChildView } };
  const selectors = { baseUrl: "https://blueaivideo.com/", loginUrl: "https://blueaivideo.com/login", authenticatedUrlPatterns: [] };
  return { manager: new PlatformViewManager(window as any, selectors as any), addChildView };
}
beforeEach(() => { state.constructed = 0; state.views.length = 0; state.fromPartition.mockReturnValue(Object.assign(new EventEmitter(), { setPermissionRequestHandler: vi.fn() })); });
afterEach(() => { vi.clearAllMocks(); vi.useRealTimers(); });

describe("optional website is not an official MCP startup dependency", () => {
  it("does not create a view/session or navigate for startup, native page layout, status, background work or shutdown", async () => {
    const { manager, addChildView } = fixture(); const operation = vi.fn();
    manager.hide(); manager.setBounds({ x: 0, y: 0, width: 900, height: 600 });
    expect(manager.currentUrl()).toBe(""); expect(manager.isVisible()).toBe(false); expect(manager.getAutomationState().phase).toBe("idle");
    expect(await manager.withBackgroundAutomation(operation)).toBeUndefined(); manager.destroy();
    expect(operation).not.toHaveBeenCalled(); expect(state.constructed).toBe(0); expect(state.fromPartition).not.toHaveBeenCalled(); expect(addChildView).not.toHaveBeenCalled();
  });
  it("loads only on explicit website open, reuses the same view and preserves manual hide/reopen", async () => {
    const { manager, addChildView } = fixture(); await manager.openPlatform();
    const view = state.views[0]; expect(state.constructed).toBe(1); expect(addChildView).toHaveBeenCalledExactlyOnceWith(view);
    expect(view.webContents.loadURL).toHaveBeenCalledExactlyOnceWith("https://blueaivideo.com/"); expect(manager.isVisible()).toBe(true);
    manager.hide(); await manager.openPlatform(); expect(state.constructed).toBe(1); expect(view.webContents.loadURL).toHaveBeenCalledOnce();
    manager.destroy(); expect(view.webContents.close).toHaveBeenCalledOnce(); expect(() => manager.show()).toThrow("已关闭"); expect(state.constructed).toBe(1);
  });
  it("explicit login loads only the login URL, without a racing home navigation", async () => {
    const { manager } = fixture(); await manager.openLogin();
    expect(state.views[0].webContents.loadURL).toHaveBeenCalledExactlyOnceWith("https://blueaivideo.com/login"); manager.destroy();
  });
  it("explicit project open loads only the exact target without a racing home navigation", async () => {
    const { manager } = fixture(); const url = "https://blueaivideo.com/agentlab?projectId=p&sessionId=s&tab=generation";
    await manager.openUrl(url); expect(state.views[0].webContents.loadURL).toHaveBeenCalledExactlyOnceWith(url); manager.destroy();
  });
  it("an explicit visibility request still opens the website and contains load errors", async () => {
    const { manager } = fixture(); const view = manager.view; (view.webContents.loadURL as any).mockRejectedValue(Error("synthetic offline"));
    manager.show(); await Promise.resolve(); expect(view.webContents.loadURL).toHaveBeenCalledOnce(); expect(manager.isVisible()).toBe(true); manager.destroy();
  });
  it("reload before any website open remains an explicit navigation", async () => {
    const { manager } = fixture(); await manager.reload(); expect(state.constructed).toBe(1);
    expect(state.views[0].webContents.loadURL).toHaveBeenCalledExactlyOnceWith("https://blueaivideo.com/"); manager.destroy();
  });
  it("unwinds explicit legacy viewport state if the view has been destroyed", async () => {
    const { manager } = fixture(); manager.destroy();
    await expect(manager.withAutomationViewport(async () => 1)).rejects.toThrow("已关闭");
    expect(manager.getAutomationState().phase).toBe("idle"); expect(state.constructed).toBe(0);
  });
  it("creates the optional site only for explicit history read, without showing it or navigating an already loaded page", async () => {
    const { manager } = fixture(), view = manager.view;
    view.webContents.executeJavaScript = vi.fn().mockResolvedValue({ ok: true, data: { uid: "42" } });
    expect(await manager.readWebsiteHistory({ kind: "account" })).toEqual({ uid: "42" });
    expect(view.webContents.loadURL).toHaveBeenCalledExactlyOnceWith("https://blueaivideo.com/"); expect(manager.isVisible()).toBe(false);
    await manager.openUrl("https://blueaivideo.com/agentlab?projectId=kept&sessionId=kept");
    view.webContents.loadURL.mockClear();
    await manager.readWebsiteHistory({ kind: "history", projectId: "p", sessionId: "s" });
    expect(view.webContents.loadURL).not.toHaveBeenCalled(); expect(manager.currentUrl()).toContain("sessionId=kept");
    expect(manager.getAutomationState().phase).toBe("idle"); manager.destroy();
  });
  it("sanitizes errors and bounds a stalled history read without altering the generation queue", async () => {
    vi.useFakeTimers(); const { manager } = fixture(), view = manager.view;
    view.webContents.executeJavaScript = vi.fn().mockRejectedValue({ message: "not-for-renderer", config: { headers: { secret: "not-for-renderer" } } });
    await expect(manager.readWebsiteHistory({ kind: "account" })).rejects.toMatchObject({ code: "WEBSITE_HISTORY_READ_FAILED", message: expect.not.stringContaining("not-for-renderer") });
    view.webContents.executeJavaScript.mockReturnValue(new Promise(() => {}));
    const rejected = expect(manager.readWebsiteHistory({ kind: "account" })).rejects.toMatchObject({ code: "WEBSITE_HISTORY_READ_FAILED" });
    await vi.advanceTimersByTimeAsync(20_000); await rejected;
    expect(manager.getAutomationState().phase).toBe("idle"); expect(manager.isVisible()).toBe(false); manager.destroy();
  });
});
