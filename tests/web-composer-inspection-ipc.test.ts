import path from "node:path";
import { pathToFileURL } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IPC } from "../src/shared/ipc";
const f = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => any>() }));
vi.mock("electron", () => ({ app: {}, BrowserWindow: class {}, dialog: {}, shell: {}, ipcMain: {
  removeHandler: (channel: string) => f.handlers.delete(channel), handle: (channel: string, handler: any) => f.handlers.set(channel, handler),
} }));
import { registerIpcHandlers } from "../src/main/ipc-handlers";
const url = "https://blueaivideo.com/agentlab?tab=generation&projectId=p&sessionId=s";
describe("explicit no-cost web editor inspection", () => {
  let window: any, event: any, project: any, service: any, platform: any, adapter: any;
  beforeEach(() => {
    f.handlers.clear(); const frame = { url: pathToFileURL(path.resolve("dist/index.html")).href };
    window = { isDestroyed: () => false, webContents: { id: 71, mainFrame: frame, isDestroyed: () => false, on: vi.fn() } };
    event = { sender: { id: 71 }, senderFrame: frame };
    project = { id: "local", platformUrl: url }; service = { getProject: vi.fn(() => project) };
    platform = { withAutomationViewport: vi.fn(async action => action()) };
    adapter = { inspectWebComposer: vi.fn(async () => ({ projectId: "p", sessionId: "s", presentation: "revealed" })) };
    registerIpcHandlers(window, service, platform, adapter, {} as any, {} as any, {} as any);
  });
  const invoke = (e = event, id: any = "local", expected: any = url) => f.handlers.get(IPC.inspectWebComposer)!(e, id, expected);
  it("inspects the saved project only inside the shared automation lock, without changing it", async () => {
    expect(await invoke()).toMatchObject({ projectId: "p", sessionId: "s", presentation: "revealed" });
    expect(adapter.inspectWebComposer).toHaveBeenCalledExactlyOnceWith(project);
    expect(platform.withAutomationViewport).toHaveBeenCalledOnce(); expect(project.platformUrl).toBe(url);
  });
  it("rejects remote frames and other windows before touching the project or browser", () => {
    for (const e of [{ ...event, sender: { id: 72 } }, { ...event, senderFrame: { ...event.senderFrame } }, { ...event, senderFrame: { url: "https://blueaivideo.com" } }]) expect(() => invoke(e)).toThrow("无权");
    expect(service.getProject).not.toHaveBeenCalled(); expect(platform.withAutomationViewport).not.toHaveBeenCalled();
  });
  it("refuses stale targets both before queuing and after acquiring the lock", async () => {
    expect(() => invoke(event, "local", url + "&stale=1")).toThrow("会话已变化");
    platform.withAutomationViewport.mockImplementationOnce(async (action: () => Promise<unknown>) => { project = { ...project, platformUrl: "changed" }; return action(); });
    await expect(invoke()).rejects.toThrow("会话已变化"); expect(adapter.inspectWebComposer).not.toHaveBeenCalled();
  });
  it("refuses to return a successful delayed observation for a changed target", async () => {
    adapter.inspectWebComposer.mockImplementationOnce(async () => { project = { ...project, platformUrl: "changed" }; return {}; });
    await expect(invoke()).rejects.toThrow("会话已变化");
  });
  it("refuses to attribute a delayed metadata error to a changed target", async () => {
    adapter.inspectWebComposer.mockImplementationOnce(async () => { project = { ...project, platformUrl: "changed" }; throw Error("old session metadata"); });
    await expect(invoke()).rejects.toThrow("会话已变化");
  });
  it.each([null, {}, "", "a".repeat(101)])("rejects malformed project IDs: %j", id => {
    expect(() => invoke(event, id)).toThrow(); expect(platform.withAutomationViewport).not.toHaveBeenCalled();
  });
});
