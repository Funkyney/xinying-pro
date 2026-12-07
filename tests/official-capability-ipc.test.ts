import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IPC } from "../src/shared/ipc";
const fixture = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => any>() }));
vi.mock("electron", () => ({ app: {}, BrowserWindow: class {}, dialog: {}, shell: {}, ipcMain: {
  removeHandler: (channel: string) => fixture.handlers.delete(channel), handle: (channel: string, callback: any) => fixture.handlers.set(channel, callback),
} }));
import { registerIpcHandlers } from "../src/main/ipc-handlers";

describe("trusted-main-frame capability metadata IPC", () => {
  let frame: { url: string }, window: any, event: any, capabilities: ReturnType<typeof vi.fn>, inspect: ReturnType<typeof vi.fn>, tools: ReturnType<typeof vi.fn>;
  const invoke = (channel: string, ...args: unknown[]) => fixture.handlers.get(channel)!(event, ...args);
  beforeEach(() => {
    fixture.handlers.clear(); frame = { url: pathToFileURL(path.resolve("dist/index.html")).href };
    window = { isDestroyed: () => false, webContents: { id: 97, mainFrame: frame, isDestroyed: () => false, on: vi.fn() } };
    event = { sender: { id: 97 }, senderFrame: frame }; capabilities = vi.fn(async () => ({ items: [] })); inspect = vi.fn(async () => ({ apiCode: "selected" }));
    tools = vi.fn(async () => ({ items: [] }));
    registerIpcHandlers(window, {} as any, {} as any, {} as any, {} as any, {} as any, { capabilities, inspectCapability: inspect, toolCatalog: tools } as any);
  });
  afterEach(() => vi.restoreAllMocks());
  it("dispatches only bounded service methods and ignores renderer catalogue arguments", async () => {
    expect(capabilities).not.toHaveBeenCalled(); await invoke(IPC.officialMcpCapabilities, "other-project", "other-ref");
    await invoke(IPC.officialMcpInspectCapability, "opaque-selection", "other-api");
    await invoke(IPC.officialMcpToolCatalog, "forged-cursor", "tool-to-execute", "other-ref");
    expect(capabilities).toHaveBeenCalledExactlyOnceWith(); expect(inspect).toHaveBeenCalledExactlyOnceWith("opaque-selection");
    expect(tools).toHaveBeenCalledExactlyOnceWith();
  });
  it.each(["other-window", "subframe", "remote", "navigated", "closed-window", "closed-contents"])("rejects %s before dispatch", async reason => {
    if (reason === "other-window") event.sender.id++;
    if (reason === "subframe") event.senderFrame = { ...frame };
    if (reason === "remote") event.senderFrame = { url: "https://blueaivideo.com/home" };
    if (reason === "navigated") frame.url = "https://example.invalid";
    if (reason === "closed-window") window.isDestroyed = () => true;
    if (reason === "closed-contents") window.webContents.isDestroyed = () => true;
    for (const channel of [IPC.officialMcpCapabilities, IPC.officialMcpInspectCapability, IPC.officialMcpToolCatalog]) await expect(invoke(channel, "opaque-selection")).rejects.toThrow("无权");
    expect(capabilities).not.toHaveBeenCalled(); expect(inspect).not.toHaveBeenCalled(); expect(tools).not.toHaveBeenCalled();
  });
  it.each([IPC.officialMcpCapabilities, IPC.officialMcpInspectCapability, IPC.officialMcpToolCatalog])("withholds late %s responses from a replaced frame", async channel => {
    let finish!: (value: unknown) => void; const pending = new Promise(done => { finish = done; });
    capabilities.mockReturnValue(pending); inspect.mockReturnValue(pending); tools.mockReturnValue(pending); const operation = invoke(channel, "opaque-selection");
    window.webContents.mainFrame = { ...frame }; finish({ private: "not-returned" });
    await expect(operation).rejects.toThrow("原设置页面已变化");
  });
});
