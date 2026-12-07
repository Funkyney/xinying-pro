import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IPC } from "../src/shared/ipc";
import { buildJobDiagnosticReport } from "../src/core/job-diagnostics";

const state = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => any>(), save: vi.fn() }));
vi.mock("electron", () => ({ app: { getPath: () => os.tmpdir() }, BrowserWindow: class {}, dialog: { showSaveDialog: state.save }, shell: {}, ipcMain: {
  removeHandler: (channel: string) => state.handlers.delete(channel), handle: (channel: string, handler: any) => state.handlers.set(channel, handler),
} }));
import { registerIpcHandlers } from "../src/main/ipc-handlers";

const id = "11111111-1111-4111-8111-111111111111";
describe("diagnostics trusted read/export IPC", () => {
  let temporary: string, file: string, event: any, service: any, report: any, frame: any;
  beforeEach(() => {
    temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-diag-export-")); file = path.join(temporary, "diagnostic.json");
    state.handlers.clear(); state.save.mockReset().mockResolvedValue({ canceled: false, filePath: file });
    frame = { url: pathToFileURL(path.resolve("dist/index.html")).href };
    const window = { isDestroyed: () => false, webContents: { id: 83, mainFrame: frame, isDestroyed: () => false, on: vi.fn() } };
    event = { sender: { id: 83 }, senderFrame: frame };
    report = buildJobDiagnosticReport({ id, kind: "generation", status: "queued", automationStage: "queued", parameters: { token: "SECRET_CREDENTIAL" },
      promptSnapshot: "SECRET_PROMPT", references: [], errorMessage: "SECRET_ERROR" } as any, []);
    service = { jobDiagnostics: vi.fn(() => report) };
    registerIpcHandlers(window as any, service, {} as any, {} as any, {} as any, {} as any);
  });
  afterEach(() => { expect(path.dirname(temporary)).toBe(fs.realpathSync(os.tmpdir())); expect(path.basename(temporary)).toMatch(/^xinying-diag-export-/);
    fs.rmSync(temporary, { recursive: true, force: true }); });
  const invoke = (channel = IPC.jobsDiagnostics, sender = event, jobId: any = id) => state.handlers.get(channel)!(sender, jobId);
  it("returns the same shared local projection without a dialog or write", () => {
    expect(invoke()).toBe(report); expect(service.jobDiagnostics).toHaveBeenCalledExactlyOnceWith(id);
    expect(state.save).not.toHaveBeenCalled(); expect(fs.readdirSync(temporary)).toEqual([]);
  });
  it.each([IPC.jobsDiagnostics, IPC.jobsExportDiagnostics])("rejects other windows, subframes, remote pages and malformed IDs: %s", async channel => {
    for (const sender of [{ ...event, sender: { id: 9 } }, { ...event, senderFrame: { ...frame } },
      { ...event, senderFrame: { url: "https://blueaivideo.com/home" } }]) {
      if (channel === IPC.jobsDiagnostics) expect(() => invoke(channel, sender)).toThrow("无权");
      else await expect(invoke(channel, sender)).rejects.toMatchObject({ code: "JOB_DIAGNOSTICS_FORBIDDEN" });
    }
    if (channel === IPC.jobsDiagnostics) expect(() => invoke(channel, event, "PRIVATE_INVALID_ID")).toThrow("本地任务编号无效");
    else await expect(invoke(channel, event, "PRIVATE_INVALID_ID")).rejects.toMatchObject({ code: "JOB_DIAGNOSTICS_INVALID" });
    expect(service.jobDiagnostics).not.toHaveBeenCalled(); expect(state.save).not.toHaveBeenCalled();
  });
  it("writes only the explicitly selected new JSON file, without raw data", async () => {
    expect(await invoke(IPC.jobsExportDiagnostics)).toEqual({ saved: true });
    const content = fs.readFileSync(file, "utf8"); expect(JSON.parse(content)).toEqual(report); expect(content).not.toContain("SECRET_");
    expect(fs.readdirSync(temporary)).toEqual(["diagnostic.json"]);
  });
  it("does not overwrite an existing file", async () => {
    fs.writeFileSync(file, "ORIGINAL");
    await expect(invoke(IPC.jobsExportDiagnostics)).rejects.toMatchObject({ code: "JOB_DIAGNOSTICS_SAVE_FAILED" });
    expect(fs.readFileSync(file, "utf8")).toBe("ORIGINAL");
  });
  it("does not write after cancel or after the requesting frame navigates", async () => {
    state.save.mockResolvedValueOnce({ canceled: true, filePath: file });
    expect(await invoke(IPC.jobsExportDiagnostics)).toEqual({ saved: false }); expect(fs.existsSync(file)).toBe(false);
    state.save.mockImplementationOnce(async () => { frame.url = "https://blueaivideo.com/home"; return { canceled: false, filePath: file }; });
    await expect(invoke(IPC.jobsExportDiagnostics)).rejects.toMatchObject({ code: "JOB_DIAGNOSTICS_FORBIDDEN" }); expect(fs.existsSync(file)).toBe(false);
  });
  it("returns a bounded safe failure without disclosing a failed destination", async () => {
    state.save.mockResolvedValueOnce({ canceled: false, filePath: path.join(temporary, "PRIVATE_DESTINATION", "report.json") });
    await expect(invoke(IPC.jobsExportDiagnostics)).rejects.toMatchObject({ code: "JOB_DIAGNOSTICS_SAVE_FAILED", message: expect.not.stringContaining("PRIVATE_DESTINATION") });
  });
});
