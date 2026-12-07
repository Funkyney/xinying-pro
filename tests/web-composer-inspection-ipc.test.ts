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
describe("retired web editor inspection in a pure MCP client", () => {
  let window: any, event: any, project: any, service: any, platform: any, adapter: any;
  beforeEach(() => {
    f.handlers.clear(); const frame = { url: pathToFileURL(path.resolve("dist/index.html")).href };
    window = { isDestroyed: () => false, webContents: { id: 71, mainFrame: frame, isDestroyed: () => false, on: vi.fn() } };
    event = { sender: { id: 71 }, senderFrame: frame };
    project = { id: "local", platformUrl: url }; service = { getProject: vi.fn(() => project) };
    platform = { withAutomationViewport: vi.fn(async action => action()) };
    adapter = { inspectWebComposer: vi.fn(async () => ({ projectId: "p", sessionId: "s", presentation: "revealed" })) };
    registerIpcHandlers(window, service, platform, {} as any, {} as any, {} as any);
  });
  const invoke = (e = event, id: any = "local", expected: any = url) => f.handlers.get(IPC.inspectWebComposer)!(e, id, expected);
  const expectNoProbe = () => {
    expect(adapter.inspectWebComposer).not.toHaveBeenCalled(); expect(platform.withAutomationViewport).not.toHaveBeenCalled();
    expect(service.getProject).not.toHaveBeenCalled(); expect(project.platformUrl).toBe(url);
  };
  it("rejects even a correctly bound trusted caller without starting browser automation", () => {
    expect(() => invoke()).toThrow("只通过官方 MCP");
    try { invoke(); } catch (error) { expect(error).toMatchObject({ code: "OFFICIAL_MCP_ONLY" }); }
    expectNoProbe();
  });
  it("rejects remote frames and other windows before touching the project or browser", () => {
    for (const e of [{ ...event, sender: { id: 72 } }, { ...event, senderFrame: { ...event.senderFrame } }, { ...event, senderFrame: { url: "https://blueaivideo.com" } }]) expect(() => invoke(e)).toThrow("无权");
    expectNoProbe();
  });
  it("does not use a stale target as a reason to navigate, queue or inspect a different session", () => {
    expect(() => invoke(event, "local", url + "&stale=1")).toThrow("不再检查或操作官网编辑器"); expectNoProbe();
  });
  it("cannot reach an adapter that would otherwise report a usable web editor", () => {
    adapter.inspectWebComposer.mockImplementationOnce(async () => { throw Error("Must never reach adapter"); });
    expect(() => invoke()).toThrow("请在设置中检查官方连接"); expectNoProbe();
  });
  it("does not read project state or expose old editor errors from a queued browser callback", () => {
    platform.withAutomationViewport.mockImplementationOnce(() => { throw Error("old session metadata"); });
    expect(() => invoke()).toThrow("未打开网页、上传或生成"); expectNoProbe();
  });
  it.each([null, {}, "", "a".repeat(101)])("rejects malformed project IDs: %j", id => {
    expect(() => invoke(event, id)).toThrow("只通过官方 MCP"); expectNoProbe();
  });
});
