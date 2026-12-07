import { pathToFileURL } from "node:url";
import path from "node:path";
import fs from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IPC } from "../src/shared/ipc";

const state = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => any>() }));
vi.mock("electron", () => ({ app: {}, BrowserWindow: class {}, dialog: {}, shell: {}, ipcMain: {
  removeHandler: (channel: string) => state.handlers.delete(channel), handle: (channel: string, listener: any) => state.handlers.set(channel, listener),
} }));
import { registerIpcHandlers } from "../src/main/ipc-handlers";

describe("manual generation uses trusted IPC and one durable engine", () => {
  let event: any, service: any;
  const id = "11111111-1111-4111-8111-111111111111", request = { requestId: "22222222-2222-4222-8222-222222222222", snapshotDigest: "a".repeat(64) };
  beforeEach(() => {
    state.handlers.clear();
    const frame = { url: pathToFileURL(path.resolve("dist/index.html")).href };
    const window = { isDestroyed: () => false, webContents: { id: 57, mainFrame: frame, isDestroyed: () => false, on: vi.fn() } };
    event = { sender: { id: 57 }, senderFrame: frame };
    service = { previewManualSubmission: vi.fn(() => ({ snapshotDigest: request.snapshotDigest })),
      listReferences: vi.fn(() => []), prepareMedia: vi.fn(async (_files, _copies, commit) => commit()),
      submitManualGeneration: vi.fn(() => ({ batchId: "batch", jobs: [{ id: "job" }], count: 1 })),
      manualSubmissionState: vi.fn(() => ({ state: "not-found" })), abandonManualSubmission: vi.fn(() => ({ state: "abandoned" })) };
    registerIpcHandlers(window as any, service, {} as any, {} as any, {} as any, {} as any);
  });
  it.each([IPC.jobsPreview, IPC.jobsSubmit, IPC.jobsSubmission, IPC.jobsAbandonSubmission])("rejects remote pages, other windows and subframes before touching %s", channel => {
    for (const sender of [{ ...event, sender: { id: 5 } }, { ...event, senderFrame: { ...event.senderFrame } },
      { ...event, senderFrame: { url: "https://blueaivideo.com/" } }]) {
      expect(() => state.handlers.get(channel)!(sender, id, 1, request)).toThrow(/无权/);
    }
    for (const fn of Object.values(service)) expect(fn).not.toHaveBeenCalled();
  });
  it("routes preview, single/batch submit, status and abandonment without unkeyed fallback", async () => {
    expect(state.handlers.get(IPC.jobsPreview)!(event, id)).toEqual({ snapshotDigest: request.snapshotDigest });
    expect(await state.handlers.get(IPC.jobsSubmit)!(event, id, 1, request)).toEqual({ id: "job" });
    expect(await state.handlers.get(IPC.jobsSubmit)!(event, id, 2, request)).toMatchObject({ batchId: "batch" });
    expect(service.submitManualGeneration.mock.calls).toEqual([[id, 1, request], [id, 2, request]]);
    expect(state.handlers.get(IPC.jobsSubmission)!(event, id, 2, request)).toEqual({ state: "not-found" });
    expect(state.handlers.get(IPC.jobsAbandonSubmission)!(event, id, 2, request)).toEqual({ state: "abandoned" });
    expect(service.manualSubmissionState).toHaveBeenCalledWith(id, 2, request); expect(service.abandonManualSubmission).toHaveBeenCalledWith(id, 2, request);
  });
  it("keeps sandbox preload self-contained with both new channels and all request arguments", () => {
    const preload = fs.readFileSync(path.resolve("src/main/preload.ts"), "utf8");
    for (const channel of [IPC.jobsSubmission, IPC.jobsAbandonSubmission]) expect(preload).toContain(`"${channel}"`);
    expect(preload).toContain("ipcRenderer.invoke(IPC.jobsSubmit, projectId, count, request)");
    expect(preload).toContain("ipcRenderer.invoke(IPC.jobsSubmission, projectId, count, request)");
  });
  it("rejects untrusted, unkeyed and non-boolean-confirm automation before loading a manifest", async () => {
    const run = state.handlers.get(IPC.automationDirectorRun)!;
    await expect(run({ ...event, senderFrame: { url: "https://blueaivideo.com/" } }, { manifestPath: "missing.json", requestId: "one", confirm: true })).rejects.toMatchObject({ code: "DIRECTOR_RUN_FORBIDDEN" });
    await expect(run(event, { manifestPath: "missing.json", confirm: true })).rejects.toMatchObject({ code: "GENERATION_REQUEST_ID_REQUIRED" });
    await expect(run(event, { manifestPath: "missing.json", requestId: "one", confirm: "true" })).rejects.toThrow(/confirm=true/);
    for (const fn of Object.values(service)) expect(fn).not.toHaveBeenCalled();
  });
});
