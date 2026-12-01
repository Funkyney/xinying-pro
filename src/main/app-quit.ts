interface QuitEvent { preventDefault(): void }

/** Every failure in the human backup exit path uses its own progress surface,
 * including draft flush/drain failures before the copy callback is reached. */
export class ManagedBackupExitError extends Error {}

/** Electron does not await async before-quit listeners. Keep the process (and
 * database) alive until owned engines have released their handles, then re-enter
 * app.quit exactly once. A failed drain must not be mistaken for a clean exit. */
export class AppQuitCoordinator {
  private pending: Promise<void> | null = null;
  private ready = false;
  constructor(private readonly actions: {
    flush?(captureRecovery?: boolean): Promise<void>;
    prepare(): void;
    drain(): Promise<void>;
    finalize(): void;
    quit(): void;
    failed(error: unknown): void;
  }) {}

  get waiting(): boolean { return this.pending !== null; }
  get canClose(): boolean { return this.ready; }

  beforeQuit(event: QuitEvent): void {
    if (this.ready) return;
    event.preventDefault();
    if (this.pending) return;
    void this.start(() => this.actions.quit());
  }

  /** Hand an already downloaded update to the installer only after the same
   * draft/resource barrier as ordinary quit. Never replace an in-flight quit
   * with a competing installer, or repeat finalization after install throws. */
  async installUpdate(install: () => void): Promise<boolean> {
    if (this.pending) return false;
    let handedOff = false;
    await this.start(() => { install(); handedOff = true; });
    return handedOff;
  }

  /** The backup runs with owned resources and admitted IPCs drained, while
   * SQLite remains open. Failure keeps the application paused, not resumed. */
  async backupAndQuit(backup: () => Promise<void>): Promise<boolean> {
    if (this.pending || this.ready) return false;
    let completed = false;
    await this.start(() => { this.actions.quit(); completed = true; }, backup);
    return completed;
  }

  private start(quit: () => void, beforeFinalize?: () => Promise<void>): Promise<void> {
    this.pending = Promise.resolve().then(async () => {
      if (!this.ready) {
        if (this.actions.flush) {
          if (beforeFinalize) await this.actions.flush(true);
          else await this.actions.flush();
        }
        this.actions.prepare();
        await this.actions.drain();
        await beforeFinalize?.();
        this.actions.finalize();
        this.ready = true;
      }
      quit();
    }).catch(error => {
      // Leave the DB open and permit a later explicit quit attempt. Never throw
      // an unhandled rejection from an Electron event listener. If the final
      // handoff failed after finalization, keep resources closed and paused.
      const failure = beforeFinalize && !(error instanceof ManagedBackupExitError)
        ? new ManagedBackupExitError("托管资料备份或退出未完成", { cause: error }) : error;
      try { this.actions.failed(failure); } catch { /* A closed host window cannot prevent a later quit retry. */ }
    }).finally(() => { this.pending = null; });
    return this.pending;
  }
}
