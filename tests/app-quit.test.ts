import { describe, expect, it, vi } from "vitest";
import { AppQuitCoordinator, ManagedBackupExitError } from "../src/main/app-quit";

function deferred() {
  let resolve!: () => void; let reject!: (error: Error) => void;
  const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

describe("owned AI engine app-quit barrier", () => {
  it.each(["flush", "drain", "backup"] as const)("routes a backup %s failure to its dedicated progress surface", async stage => {
    const error = Error(`synthetic ${stage} failure`), failed = vi.fn(), finalize = vi.fn(), quit = vi.fn();
    const coordinator = new AppQuitCoordinator({ flush: async () => { if (stage === "flush") throw error; }, prepare: vi.fn(),
      drain: async () => { if (stage === "drain") throw error; }, finalize, quit, failed });
    expect(await coordinator.backupAndQuit(async () => { if (stage === "backup") throw error; })).toBe(false);
    expect(failed).toHaveBeenCalledOnce(); expect(failed.mock.calls[0][0]).toBeInstanceOf(ManagedBackupExitError);
    expect(failed.mock.calls[0][0].cause).toBe(error); expect(finalize).not.toHaveBeenCalled(); expect(quit).not.toHaveBeenCalled();
  });
  it("does not report successful backup exit handoff when quit throws, or replay the backup on retry", async () => {
    const quit = vi.fn().mockImplementationOnce(() => { throw Error("synthetic quit unavailable"); }), failed = vi.fn(), backup = vi.fn().mockResolvedValue(undefined), finalize = vi.fn();
    const coordinator = new AppQuitCoordinator({ prepare: vi.fn(), drain: async () => undefined, finalize, quit, failed });
    expect(await coordinator.backupAndQuit(backup)).toBe(false); expect(coordinator.canClose).toBe(true); expect(failed.mock.calls[0][0]).toBeInstanceOf(ManagedBackupExitError);
    coordinator.beforeQuit({ preventDefault: vi.fn() }); expect(quit).toHaveBeenCalledOnce();
    expect(await coordinator.installUpdate(quit)).toBe(true); expect(backup).toHaveBeenCalledOnce(); expect(finalize).toHaveBeenCalledOnce();
  });
  it("backs up under the shutdown lease after draining but before closing SQLite", async () => {
    const copied = deferred(), log: string[] = [];
    const coordinator = new AppQuitCoordinator({ flush: async () => { log.push("flush"); }, prepare: () => { log.push("freeze"); }, drain: async () => { log.push("drain"); },
      finalize: () => { log.push("close-db"); }, quit: () => { log.push("quit"); }, failed: vi.fn() });
    const result = coordinator.backupAndQuit(() => { log.push("backup"); return copied.promise; });
    await vi.waitFor(() => expect(log).toEqual(["flush", "freeze", "drain", "backup"])); expect(coordinator.canClose).toBe(false);
    expect(await coordinator.installUpdate(vi.fn())).toBe(false); expect(await coordinator.backupAndQuit(vi.fn())).toBe(false);
    copied.resolve(); expect(await result).toBe(true); expect(log).toEqual(["flush", "freeze", "drain", "backup", "close-db", "quit"]);
  });
  it("retains the database on backup failure, then permits explicit exit without retrying the backup", async () => {
    const backup = vi.fn().mockRejectedValue(Error("backup cancelled")), finalize = vi.fn(), quit = vi.fn(), failed = vi.fn();
    const coordinator = new AppQuitCoordinator({ prepare: vi.fn(), drain: async () => undefined, finalize, quit, failed });
    expect(await coordinator.backupAndQuit(backup)).toBe(false); expect(failed).toHaveBeenCalled(); expect(finalize).not.toHaveBeenCalled();
    coordinator.beforeQuit({ preventDefault: vi.fn() }); await vi.waitFor(() => expect(quit).toHaveBeenCalledOnce());
    expect(backup).toHaveBeenCalledOnce(); expect(finalize).toHaveBeenCalledOnce();
  });
  it("hands updates off only after flush/drain, coalescing native close and duplicate install", async () => {
    const saved = deferred(), drained = deferred(), log: string[] = [], install = vi.fn(() => log.push("install"));
    const coordinator = new AppQuitCoordinator({ flush: () => saved.promise, prepare: () => { log.push("freeze"); },
      drain: () => drained.promise, finalize: () => { log.push("close-db"); }, quit: vi.fn(), failed: vi.fn() });
    const result = coordinator.installUpdate(install);
    coordinator.beforeQuit({ preventDefault: vi.fn() });
    expect(await coordinator.installUpdate(install)).toBe(false); expect(install).not.toHaveBeenCalled();
    saved.resolve(); await vi.waitFor(() => expect(log).toEqual(["freeze"])); expect(coordinator.canClose).toBe(false);
    drained.resolve(); expect(await result).toBe(true); expect(log).toEqual(["freeze", "close-db", "install"]); expect(install).toHaveBeenCalledOnce();
    expect(coordinator.canClose).toBe(true);
  });
  it("does not start an installer after a failed draft flush and permits explicit retry", async () => {
    const flush = vi.fn().mockRejectedValueOnce(Error("disk full")).mockResolvedValue(undefined), install = vi.fn(), finalize = vi.fn();
    const coordinator = new AppQuitCoordinator({ flush, prepare: vi.fn(), drain: async () => undefined, finalize, quit: vi.fn(), failed: vi.fn() });
    expect(await coordinator.installUpdate(install)).toBe(false); expect(install).not.toHaveBeenCalled(); expect(finalize).not.toHaveBeenCalled();
    expect(await coordinator.installUpdate(install)).toBe(true); expect(install).toHaveBeenCalledOnce(); expect(finalize).toHaveBeenCalledOnce();
  });
  it("does not reopen or re-finalize closed resources when the installer handoff throws", async () => {
    const flush = vi.fn().mockResolvedValue(undefined), finalize = vi.fn(), failed = vi.fn();
    const coordinator = new AppQuitCoordinator({ flush, prepare: vi.fn(), drain: async () => undefined, finalize, quit: vi.fn(), failed });
    expect(await coordinator.installUpdate(() => { throw Error("installer unavailable"); })).toBe(false);
    expect(failed).toHaveBeenCalled(); expect(coordinator.canClose).toBe(true);
    const install = vi.fn(); expect(await coordinator.installUpdate(install)).toBe(true);
    expect(install).toHaveBeenCalledOnce(); expect(finalize).toHaveBeenCalledOnce(); expect(flush).toHaveBeenCalledOnce();
  });
  it("keeps draft IPC alive until flush completes, and permits window close only after finalization", async () => {
    const saved = deferred(), log: string[] = [];
    const coordinator = new AppQuitCoordinator({ flush: () => { log.push("flush"); return saved.promise; }, prepare: () => { log.push("freeze"); },
      drain: async () => { log.push("drain"); }, finalize: () => { log.push("close-db"); }, quit: () => { log.push("quit"); }, failed: vi.fn() });
    coordinator.beforeQuit({ preventDefault: vi.fn() }); await Promise.resolve(); expect(log).toEqual(["flush"]); expect(coordinator.canClose).toBe(false);
    saved.resolve(); await vi.waitFor(() => expect(coordinator.canClose).toBe(true)); expect(log).toEqual(["flush", "freeze", "drain", "close-db", "quit"]);
  });
  it("does not start resource teardown when the final draft cannot be saved", async () => {
    const actions = { flush: vi.fn().mockRejectedValue(Error("draft not saved")), prepare: vi.fn(), drain: vi.fn(), finalize: vi.fn(), quit: vi.fn(), failed: vi.fn() };
    const coordinator = new AppQuitCoordinator(actions); coordinator.beforeQuit({ preventDefault: vi.fn() });
    await vi.waitFor(() => expect(coordinator.waiting).toBe(false)); expect(actions.failed).toHaveBeenCalled(); expect(actions.prepare).not.toHaveBeenCalled(); expect(coordinator.canClose).toBe(false);
  });
  it("defers Electron quit, coalesces repeated requests and closes DB only after real resource release", async () => {
    const release = deferred(); const log: string[] = []; const prevented = vi.fn();
    const actions = { prepare: vi.fn(() => { log.push("stop-new-work"); }), drain: vi.fn(() => release.promise), finalize: vi.fn(() => { log.push("close-db"); }),
      quit: vi.fn(() => { log.push("quit"); coordinator.beforeQuit({ preventDefault: prevented }); }), failed: vi.fn() };
    const coordinator = new AppQuitCoordinator(actions);
    coordinator.beforeQuit({ preventDefault: prevented }); coordinator.beforeQuit({ preventDefault: prevented });
    expect(coordinator.waiting).toBe(true);
    await Promise.resolve();
    expect(actions.prepare).toHaveBeenCalledOnce(); expect(actions.drain).toHaveBeenCalledOnce();
    expect(actions.finalize).not.toHaveBeenCalled(); expect(actions.quit).not.toHaveBeenCalled();
    release.resolve(); await vi.waitFor(() => expect(coordinator.waiting).toBe(false));
    expect(log).toEqual(["stop-new-work", "close-db", "quit"]);
    expect(prevented).toHaveBeenCalledTimes(2); expect(actions.failed).not.toHaveBeenCalled();
    coordinator.beforeQuit({ preventDefault: prevented }); expect(prevented).toHaveBeenCalledTimes(2);
  });
  it("does not close live data or force quit on a failed drain, and permits a deliberate retry", async () => {
    const first = deferred(); const prevented = vi.fn();
    const actions = { prepare: vi.fn(), drain: vi.fn().mockImplementationOnce(() => first.promise).mockResolvedValue(undefined), finalize: vi.fn(), quit: vi.fn(), failed: vi.fn() };
    const coordinator = new AppQuitCoordinator(actions);
    coordinator.beforeQuit({ preventDefault: prevented });
    const failure = new Error("child still owns profile"); first.reject(failure);
    await vi.waitFor(() => expect(coordinator.waiting).toBe(false));
    expect(actions.failed).toHaveBeenCalledWith(failure); expect(actions.finalize).not.toHaveBeenCalled(); expect(actions.quit).not.toHaveBeenCalled();
    coordinator.beforeQuit({ preventDefault: prevented });
    await vi.waitFor(() => expect(actions.quit).toHaveBeenCalledOnce());
    expect(actions.prepare).toHaveBeenCalledTimes(2); expect(actions.finalize).toHaveBeenCalledOnce();
  });
  it("handles synchronous teardown failure without reporting a clean exit", async () => {
    const error = new Error("prepare failed");
    const actions = { prepare: () => { throw error; }, drain: vi.fn(), finalize: vi.fn(), quit: vi.fn(), failed: vi.fn() };
    const coordinator = new AppQuitCoordinator(actions); coordinator.beforeQuit({ preventDefault: vi.fn() });
    await vi.waitFor(() => expect(coordinator.waiting).toBe(false));
    expect(actions.failed).toHaveBeenCalledWith(error); expect(actions.drain).not.toHaveBeenCalled(); expect(actions.finalize).not.toHaveBeenCalled();
  });
});
