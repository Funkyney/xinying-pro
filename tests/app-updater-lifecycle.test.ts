import fs from "node:fs";
import vm from "node:vm";
import { EventEmitter } from "node:events";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { AppQuitCoordinator } from "../src/main/app-quit";
import { IPC } from "../src/shared/ipc";

const source = ts.transpileModule(fs.readFileSync("src/main/app-updater.ts", "utf8"), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
}).outputText;
type Handoff = (install: () => void) => Promise<boolean>;
function fixture(handoff?: Handoff, platform = "win32") {
  const handlers = new Map<string, (...args: any[]) => any>(), timers: Array<() => void> = [];
  const installer = vi.fn(), spawn = vi.fn(() => ({ unref: vi.fn() })), forcedExit = vi.fn(() => { throw Error("Forced exit forbidden"); });
  const native = new EventEmitter();
  const updater = Object.assign(new EventEmitter(), {
    quitAndInstall: installer, checkForUpdates: vi.fn().mockResolvedValue(undefined), downloadUpdate: vi.fn().mockResolvedValue(undefined),
    autoInstallOnAppQuit: true, autoDownload: true,
  });
  const exports: any = {};
  vm.runInNewContext(source, { exports, Buffer, process: { platform, env: { XINYING_DISABLE_AUTO_UPDATE: "1" }, pid: 123,
    execPath: platform === "darwin" ? "/Applications/Synthetic.app/Contents/MacOS/Synthetic" : "C:\\synthetic\\心影Pro.exe" },
    setTimeout(callback: () => void) { timers.push(callback); return { unref() {} }; },
    require(name: string) {
      if (name === "electron") return { app: { isPackaged: true, getVersion: () => "0.5.71", getPath: () => "synthetic-no-read", exit: forcedExit }, autoUpdater: native,
        ipcMain: { removeHandler: (channel: string) => handlers.delete(channel), handle: (channel: string, handler: (...args: any[]) => any) => handlers.set(channel, handler) }, shell: { openExternal: vi.fn() } };
      if (name === "electron-updater") return { autoUpdater: updater };
      if (name === "../shared/ipc") return { IPC };
      if (name === "node:path") return { join: (...parts: string[]) => parts.join("/") };
      if (name === "node:fs") return { mkdirSync() { throw Error("No disk access in updater fixture"); } };
      if (name === "node:child_process") return { spawn, spawnSync: () => ({ status: 0, stdout: "Authority=Developer ID Application: Synthetic\n", stderr: "" }) };
      throw Error(`Unexpected updater fixture module: ${name}`);
    },
  }, { filename: "production-updater-with-isolated-native-dependencies.js", timeout: 3000 });
  exports.registerAppUpdater(() => ({ isDestroyed: () => false, isVisible: () => true, webContents: { send() {} } }), handoff);
  updater.emit("update-downloaded", { version: "0.5.72" });
  return { installer, spawn, forcedExit, updater, native, timers, install: () => handlers.get(IPC.updateInstall)!(),
    download: () => handlers.get(IPC.updateDownload)!(), state: () => handlers.get(IPC.updateState)!() };
}
function deferred() { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done; }); return { promise, resolve }; }

describe("production updater safe lifecycle handoff (no actual installer or network)", () => {
  it.each(["win32", "darwin"])("waits for real coordinator flush/drain before any %s installer or guardian", async platform => {
    const saved = deferred(), drained = deferred(), finalize = vi.fn(), normalQuit = vi.fn();
    const coordinator = new AppQuitCoordinator({ flush: () => saved.promise, prepare: vi.fn(), drain: () => drained.promise, finalize, quit: normalQuit, failed: vi.fn() });
    const tested = fixture(install => coordinator.installUpdate(install), platform);
    const pending = tested.install(); await Promise.resolve(); expect(tested.state().status).toBe("installing");
    expect(tested.installer).not.toHaveBeenCalled(); expect(tested.spawn).not.toHaveBeenCalled();
    await tested.install(); saved.resolve(); await Promise.resolve(); await Promise.resolve();
    expect(tested.installer).not.toHaveBeenCalled(); expect(finalize).not.toHaveBeenCalled();
    tested.installer.mockImplementation(() => { const prevented = vi.fn(); coordinator.beforeQuit({ preventDefault: prevented }); expect(prevented).not.toHaveBeenCalled(); });
    drained.resolve(); await pending;
    expect(finalize).toHaveBeenCalledOnce(); expect(tested.installer).toHaveBeenCalledExactlyOnceWith(true, true);
    expect(tested.spawn).toHaveBeenCalledTimes(platform === "win32" ? 1 : 0); expect(normalQuit).not.toHaveBeenCalled();
  });

  it("preserves downloaded update and allows explicit retry after failed draft persistence", async () => {
    const flush = vi.fn().mockRejectedValueOnce(Error("synthetic disk full")).mockResolvedValue(undefined), finalize = vi.fn();
    const coordinator = new AppQuitCoordinator({ flush, prepare: vi.fn(), drain: async () => undefined, finalize, quit: vi.fn(), failed: vi.fn() });
    const tested = fixture(install => coordinator.installUpdate(install));
    expect((await tested.install()).status).toBe("downloaded"); expect(tested.state().message).toContain("尚未完成安全退出");
    expect(tested.installer).not.toHaveBeenCalled(); expect(tested.spawn).not.toHaveBeenCalled(); expect(finalize).not.toHaveBeenCalled();
    await tested.install(); expect(tested.installer).toHaveBeenCalledOnce(); expect(finalize).toHaveBeenCalledOnce();
  });

  it("fails closed if no host lifecycle barrier was supplied", async () => {
    const tested = fixture(); expect((await tested.install()).status).toBe("downloaded");
    expect(tested.state().message).toContain("尚未连接安全退出检查"); expect(tested.installer).not.toHaveBeenCalled(); expect(tested.spawn).not.toHaveBeenCalled();
  });

  it("preserves installer error events and explains the stopped-backend restart boundary", async () => {
    const tested = fixture(async install => { install(); return true; });
    tested.installer.mockImplementation(() => { tested.updater.emit("error", Error("synthetic installer rejected")); });
    expect((await tested.install()).status).toBe("error"); expect(tested.state().message).toContain("关闭并重新打开 APP");
    expect(tested.forcedExit).not.toHaveBeenCalled();
  });

  it("does not arm native forced-exit timers or the library's unsafe auto-install-on-quit hook", async () => {
    const tested = fixture(async () => false); expect(tested.updater.autoInstallOnAppQuit).toBe(false); expect(tested.updater.autoDownload).toBe(false);
    tested.native.emit("before-quit-for-update"); expect(tested.timers).toHaveLength(0); expect(tested.forcedExit).not.toHaveBeenCalled();
    await tested.install(); expect(tested.timers).toHaveLength(0); expect(tested.forcedExit).not.toHaveBeenCalled();
  });

  it("routes download-complete auto-install through the same barrier without duplicate handoff", async () => {
    let release!: () => void; const handoff = vi.fn((install: () => void) => new Promise<boolean>(resolve => { release = () => { install(); resolve(true); }; }));
    const tested = fixture(handoff);
    tested.updater.checkForUpdates.mockImplementation(async () => { tested.updater.emit("update-available", { version: "0.5.72" }); });
    tested.updater.downloadUpdate.mockImplementation(async () => { tested.updater.emit("update-downloaded", { version: "0.5.72" }); });
    const pending = tested.download(); await vi.waitFor(() => expect(handoff).toHaveBeenCalledOnce());
    expect(tested.installer).not.toHaveBeenCalled(); for (const callback of tested.timers) callback();
    expect(handoff).toHaveBeenCalledOnce(); release(); await pending; expect(tested.installer).toHaveBeenCalledOnce();
  });
});
