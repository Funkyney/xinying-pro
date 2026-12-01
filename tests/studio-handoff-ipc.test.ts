import path from "node:path";
import { pathToFileURL } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IPC } from "../src/shared/ipc";

const fixture = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => any>() }));
vi.mock("electron", () => ({ app: {}, BrowserWindow: class {}, dialog: {}, shell: {}, ipcMain: {
  removeHandler: (channel: string) => fixture.handlers.delete(channel),
  handle: (channel: string, handler: any) => fixture.handlers.set(channel, handler),
} }));
import { registerIpcHandlers } from "../src/main/ipc-handlers";

describe("workbench handoff IPC contract", () => {
  const frame = { url: pathToFileURL(path.resolve("dist/index.html")).href };
  const studioHandoffs = vi.fn(), updateProject = vi.fn();
  const trusted = { sender: { id: 97 }, senderFrame: frame };
  beforeEach(() => {
    fixture.handlers.clear(); studioHandoffs.mockReset().mockReturnValue({ head: 0, items: [] }); updateProject.mockReset();
    registerIpcHandlers({ webContents: { id: 97, mainFrame: frame, on: vi.fn() } } as any,
      { studioHandoffs, updateProject } as any, {} as any, {} as any, {} as any, {} as any, {} as any);
  });
  it("allows only the trusted main frame to read the local transition log", () => {
    const read = fixture.handlers.get(IPC.projectsStudioHandoffs)!;
    expect(read(trusted, "project", 4)).toEqual({ head: 0, items: [] }); expect(studioHandoffs).toHaveBeenCalledWith("project", 4);
    for (const event of [{ ...trusted, sender: { id: 98 } }, { ...trusted, senderFrame: { ...frame } }, { ...trusted, senderFrame: { url: "https://blueaivideo.com/home" } }]) {
      expect(() => read(event, "project", 0)).toThrow("无权读取");
    }
    expect(studioHandoffs).toHaveBeenCalledTimes(1);
  });
  it("passes the editor's handoff fence intact to the synchronous core update", () => {
    const guard = { studioHandoffId: "approved-local-transition" };
    fixture.handlers.get(IPC.projectsUpdate)!(trusted, "project", { prompt: "最后输入" }, guard);
    expect(updateProject).toHaveBeenCalledWith("project", { prompt: "最后输入" }, guard);
  });
});
