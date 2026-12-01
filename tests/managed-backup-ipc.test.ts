import path from "node:path";
import { pathToFileURL } from "node:url";
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const native = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => any>(), choose: vi.fn(), confirm: vi.fn(), exit: vi.fn() }));
vi.mock("electron", () => ({ app: { quit: native.exit }, dialog: { showOpenDialog: native.choose, showMessageBox: native.confirm },
  ipcMain: { removeHandler: (name: string) => native.handlers.delete(name), handle: (name: string, action: (...args: any[]) => any) => native.handlers.set(name, action) } }));
import { registerManagedBackupIpc } from "../src/main/managed-backup-ipc";
import { AppActivityGate } from "../src/main/app-activity";
import { AppQuitCoordinator } from "../src/main/app-quit";
import { IPC } from "../src/shared/ipc";
import { captureRendererRecovery } from "../src/shared/renderer-recovery";
import { MANAGED_BACKUP_COVERAGE } from "../src/shared/managed-backup";

let window: any, event: any, activity: AppActivityGate, coordinator: AppQuitCoordinator, run: ReturnType<typeof vi.fn>, flush: ReturnType<typeof vi.fn>, finalize: ReturnType<typeof vi.fn>, dispose: () => void;
let inspectRun: ReturnType<typeof vi.fn>;
const inspectionReport = (directory: string) => ({ directory, backupId: "a877a158-0384-40b3-b7ae-a4e9583ad87a", createdAt: "2026-11-29T00:00:00Z", checkedAt: "2026-11-29T01:00:00Z", formatVersion: 2,
  files: 2, directories: 0, bytes: 50, manifestSha256: "a".repeat(64), unrecognizedCount: 0,
  coverage: Object.keys(MANAGED_BACKUP_COVERAGE).map(kind => ({ kind, present: kind === "database" || kind === "recovery", files: kind === "database" || kind === "recovery" ? 1 : 0, directories: 0, bytes: kind === "database" ? 40 : kind === "recovery" ? 10 : 0 })),
  scope: "managed-state-not-complete-app", activation: "review-required-no-replay", permitsActivation: false, encrypted: false });
const invoke = (channel: string, ...args: unknown[]) => native.handlers.get(channel)!(event, ...args);
beforeEach(() => {
  vi.clearAllMocks(); native.handlers.clear(); activity = new AppActivityGate();
  window = Object.assign(new EventEmitter(), { isDestroyed: () => false, webContents: Object.assign(new EventEmitter(), { id: 17,
    mainFrame: { url: pathToFileURL(path.resolve("dist/index.html")).toString() }, isDestroyed: () => false, send: vi.fn() }) });
  event = { sender: window.webContents, senderFrame: window.webContents.mainFrame };
  native.choose.mockResolvedValue({ canceled: false, filePaths: [path.resolve("synthetic-backup-parent")] }); native.confirm.mockResolvedValue({ response: 1 });
  flush = vi.fn().mockResolvedValue(undefined); finalize = vi.fn();
  coordinator = new AppQuitCoordinator({ flush, prepare: () => activity.freeze(), drain: () => activity.drain(), finalize, quit: vi.fn(), failed: vi.fn() });
  run = vi.fn(async (_source, directory, control) => { control.assertIdle(); control.progress({ phase: "copy", files: 3, bytes: 12 });
    return { directory, id: "synthetic", createdAt: "2026-11-28T00:00:00Z", files: 3, directories: 1, bytes: 12, token: "a".repeat(64), exclusions: [], unrecognized: [], activation: "review-required-no-replay" as const }; });
  inspectRun = vi.fn(async (directory, control) => { control.assertCurrent(); control.progress({ entriesChecked: 2, bytes: 50 }); return inspectionReport(directory); });
  dispose = registerManagedBackupIpc(window, path.resolve("synthetic-data"), activity, coordinator, run,
    () => captureRendererRecovery({ length: 0, key: () => null, getItem: () => null }), inspectRun);
});

describe("native-selected non-activating inspection", () => {
  it("rejects all remote/frame/path arguments before selection", () => {
    for (const channel of [IPC.managedBackupInspect, IPC.managedBackupInspectionCancel, IPC.managedBackupInspectionState]) {
      expect(() => invoke(channel, path.resolve("not-selected"))).toThrow(/额外参数/);
      event.senderFrame = { url: "https://blueaivideo.com" }; expect(() => invoke(channel)).toThrow(/主界面/); event.senderFrame = window.webContents.mainFrame;
    }
    expect(native.choose).not.toHaveBeenCalled(); expect(inspectRun).not.toHaveBeenCalled();
  });
  it("inspects only the native-selected archive while other app work remains admitted", async () => {
    let release!: () => void; const other = activity.run(() => new Promise<void>(done => { release = done; }));
    await invoke(IPC.managedBackupInspect);
    expect(inspectRun).toHaveBeenCalledOnce(); expect(inspectRun.mock.calls[0][0]).toBe(path.resolve("synthetic-backup-parent"));
    expect(native.choose.mock.calls[0][1].properties).toEqual(["openDirectory"]); expect(native.confirm).not.toHaveBeenCalled();
    expect(invoke(IPC.managedBackupInspectionState)).toMatchObject({ phase: "passed", report: { permitsActivation: false } });
    expect(activity.frozen).toBe(false); expect(activity.active).toBe(1); expect(flush).not.toHaveBeenCalled(); expect(run).not.toHaveBeenCalled(); expect(finalize).not.toHaveBeenCalled();
    release(); await other;
  });
  it("does not read a cancelled chooser or a late selection after freeze", async () => {
    native.choose.mockResolvedValueOnce({ canceled: true, filePaths: [] }); await invoke(IPC.managedBackupInspect);
    expect(inspectRun).not.toHaveBeenCalled(); expect(invoke(IPC.managedBackupInspectionState).phase).toBe("idle");
    let choose!: (value: unknown) => void; native.choose.mockImplementationOnce(() => new Promise(resolve => { choose = resolve; }));
    const pending = invoke(IPC.managedBackupInspect); expect(activity.active).toBe(0); activity.freeze(); await activity.drain();
    choose({ canceled: false, filePaths: [path.resolve("late-selection")] }); await pending;
    expect(inspectRun).not.toHaveBeenCalled(); expect(invoke(IPC.managedBackupInspectionState).phase).toBe("cancelled"); expect(invoke(IPC.managedBackupInspectionState).report).toBeUndefined();
  });
  it.each(["cancel", "freeze", "navigation", "crash", "close", "dispose"])("cancels on %s but does not release the activity token before worker settlement", async reason => {
    let release!: () => void;
    inspectRun.mockImplementationOnce((directory, control) => new Promise(resolve => { release = () => resolve(inspectionReport(directory)); }));
    const pending = invoke(IPC.managedBackupInspect); await vi.waitFor(() => expect(inspectRun).toHaveBeenCalledOnce());
    expect(activity.active).toBe(1);
    window.webContents.emit("did-start-navigation", {}, "file:///ignored", false, false);
    window.webContents.emit("did-start-navigation", {}, "file:///ignored#fragment", true, true);
    const signal = inspectRun.mock.calls[0][1].signal; expect(signal.aborted).toBe(false);
    if (reason === "cancel") invoke(IPC.managedBackupInspectionCancel);
    if (reason === "freeze") activity.freeze();
    if (reason === "navigation") window.webContents.emit("did-start-navigation", {}, "file:///replacement", false, true);
    if (reason === "crash") window.webContents.emit("render-process-gone");
    if (reason === "close") window.emit("closed");
    if (reason === "dispose") dispose();
    expect(signal.aborted).toBe(true); expect(activity.active).toBe(1);
    if (reason !== "dispose") expect(invoke(IPC.managedBackupInspectionState).phase).toBe("stopping");
    let drained = false; activity.freeze(); const drain = activity.drain().then(() => { drained = true; }); await Promise.resolve(); expect(drained).toBe(false);
    release(); await pending; await drain; expect(activity.active).toBe(0); expect(drained).toBe(true);
    if (reason !== "dispose") { expect(invoke(IPC.managedBackupInspectionState).phase).toBe("cancelled"); expect(invoke(IPC.managedBackupInspectionState).report).toBeUndefined(); }
    expect(run).not.toHaveBeenCalled(); expect(finalize).not.toHaveBeenCalled();
  });
  it("serializes backup and inspection selection and rejects false activation evidence", async () => {
    let choose!: (value: unknown) => void; native.choose.mockImplementationOnce(() => new Promise(resolve => { choose = resolve; }));
    const pending = invoke(IPC.managedBackupInspect);
    await expect(invoke(IPC.managedBackupInspect)).rejects.toThrow(/已有/); await expect(invoke(IPC.managedBackupCreate)).rejects.toThrow(/已有/);
    choose({ canceled: true, filePaths: [] }); await pending;
    inspectRun.mockImplementationOnce(async directory => ({ ...inspectionReport(directory), permitsActivation: true })); await invoke(IPC.managedBackupInspect);
    expect(invoke(IPC.managedBackupInspectionState).phase).toBe("failed"); expect(invoke(IPC.managedBackupInspectionState).report).toBeUndefined(); expect(activity.frozen).toBe(false);
  });
});
afterEach(() => { dispose(); });

describe("human-only backup native selection and exit lease", () => {
  it("rejects remote frames and renderer-supplied paths before any native action", () => {
    expect(() => invoke(IPC.managedBackupCreate, { destination: "C:\\not-authorized" })).toThrow(/额外参数/);
    event.senderFrame = { url: "https://blueaivideo.com" }; expect(() => invoke(IPC.managedBackupCreate)).toThrow(/主界面/);
    event.senderFrame = window.webContents.mainFrame; event.sender = { id: 99 }; expect(() => invoke(IPC.managedBackupState)).toThrow(/主界面/);
    expect(native.choose).not.toHaveBeenCalled(); expect(run).not.toHaveBeenCalled();
  });
  it("does not save, freeze, copy or quit after either native cancellation", async () => {
    native.choose.mockResolvedValueOnce({ canceled: true, filePaths: [] }); await invoke(IPC.managedBackupCreate);
    expect(native.confirm).not.toHaveBeenCalled(); native.confirm.mockResolvedValueOnce({ response: 0 }); await invoke(IPC.managedBackupCreate);
    expect(native.confirm.mock.calls[0][1]).toMatchObject({ defaultId: 0, cancelId: 0 });
    expect(flush).not.toHaveBeenCalled(); expect(activity.frozen).toBe(false); expect(run).not.toHaveBeenCalled(); expect(native.exit).not.toHaveBeenCalled();
  });
  it("creates only the native-selected new child after actual flush/freeze/drain", async () => {
    await invoke(IPC.managedBackupCreate); expect(flush).toHaveBeenCalledOnce(); expect(activity.frozen).toBe(true); expect(finalize).toHaveBeenCalledOnce();
    const [source, target] = run.mock.calls[0]; expect(source).toBe(path.resolve("synthetic-data")); expect(path.dirname(target)).toBe(path.resolve("synthetic-backup-parent"));
    expect(path.basename(target)).toMatch(/^Xinying-Pro-backup-/); expect(invoke(IPC.managedBackupState)).toMatchObject({ phase: "completed", token: "a".repeat(64) });
    expect(native.confirm.mock.calls[0][1].detail).toContain("备份未额外加密"); expect(native.confirm.mock.calls[0][1].detail).toContain("选定的界面恢复草稿");
    expect(run.mock.calls[0][2].rendererRecovery).toMatchObject({ scope: "selected-ui-recovery-not-permissions", entries: [] });
    expect(flush).toHaveBeenCalledWith(true);
  });
  it("does not treat changed frames or a quit during native approval as approval to continue", async () => {
    let approve!: (value: unknown) => void; native.confirm.mockImplementationOnce(() => new Promise(resolve => { approve = resolve; }));
    const pending = invoke(IPC.managedBackupCreate); await vi.waitFor(() => expect(native.confirm).toHaveBeenCalled());
    window.webContents.mainFrame = { url: "https://untrusted.invalid" }; approve({ response: 1 });
    await expect(pending).rejects.toThrow(/主界面/); expect(run).not.toHaveBeenCalled(); expect(activity.frozen).toBe(false);
  });
  it("cancels the worker, waits for actual completion, retains paused state and permits explicit exit", async () => {
    let release!: () => void;
    run.mockImplementationOnce((_source, _target, control) => new Promise((_resolve, reject) => { release = () => reject(Error("synthetic cancelled")); control.signal.addEventListener("abort", () => undefined); }));
    const pending = invoke(IPC.managedBackupCreate); await vi.waitFor(() => expect(run).toHaveBeenCalledOnce());
    invoke(IPC.managedBackupCancel); expect(invoke(IPC.managedBackupState).phase).toBe("stopping"); expect(finalize).not.toHaveBeenCalled();
    expect(() => invoke(IPC.managedBackupExit)).toThrow(/收尾/); release(); await pending;
    expect(invoke(IPC.managedBackupState)).toMatchObject({ phase: "failed", paused: true }); expect(finalize).not.toHaveBeenCalled();
    expect(() => invoke(IPC.managedBackupDismiss)).toThrow(/后台已暂停/); invoke(IPC.managedBackupExit); expect(native.exit).toHaveBeenCalledOnce();
  });
  it("allows returning to fix an unsaved draft when shutdown has not frozen any resources", async () => {
    flush.mockRejectedValueOnce(Error("draft unavailable")); await invoke(IPC.managedBackupCreate);
    expect(run).not.toHaveBeenCalled(); expect(activity.frozen).toBe(false); expect(invoke(IPC.managedBackupState)).toMatchObject({ phase: "failed", paused: false });
    expect(invoke(IPC.managedBackupState).message).toContain("请返回设置"); expect(invoke(IPC.managedBackupState).message).not.toContain("请退出");
    invoke(IPC.managedBackupDismiss); expect(invoke(IPC.managedBackupState).phase).toBe("idle");
  });
  it("does not admit a second request while a native selector is pending", async () => {
    let cancel!: (value: unknown) => void; native.choose.mockImplementationOnce(() => new Promise(resolve => { cancel = resolve; }));
    const pending = invoke(IPC.managedBackupCreate); await expect(invoke(IPC.managedBackupCreate)).rejects.toThrow(/已有退出或备份/);
    cancel({ canceled: true, filePaths: [] }); await pending; expect(native.choose).toHaveBeenCalledOnce();
  });
  it("refuses to copy when the current renderer recovery provider is missing", async () => {
    dispose(); dispose = registerManagedBackupIpc(window, path.resolve("synthetic-data"), activity, coordinator, run);
    await invoke(IPC.managedBackupCreate); expect(run).not.toHaveBeenCalled(); expect(finalize).not.toHaveBeenCalled();
    expect(invoke(IPC.managedBackupState)).toMatchObject({ phase: "failed", paused: true });
  });
});
