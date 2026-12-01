/** Tracks host IPC work, not just model streams. Freezing is irreversible for
 * this application instance: a failed shutdown must not restart paid queues.
 * Background workers/engines need their own drain before an app-wide idle claim. */
export class AppActivityGate {
  private closed = false;
  private readonly pending = new Set<symbol>();
  private readonly waiters = new Set<() => void>();
  private readonly freezeListeners = new Set<() => void>();

  get frozen(): boolean { return this.closed; }
  get active(): number { return this.pending.size; }

  async run<T>(operation: () => T | Promise<T>): Promise<T> {
    if (this.closed) throw Error("心影Pro正在退出，已暂停新操作；不会重新提交任务。");
    const token = Symbol(); this.pending.add(token);
    try { return await operation(); }
    finally {
      this.pending.delete(token);
      if (!this.pending.size) { for (const resolve of this.waiters) resolve(); this.waiters.clear(); }
    }
  }

  /** Cancel independently running read-only work before drain. A listener
   * cannot reopen admission or prevent other owners from being notified. */
  onFreeze(listener: () => void): () => void {
    if (this.closed) { try { listener(); } catch { /* Draining remains mandatory. */ } return () => undefined; }
    this.freezeListeners.add(listener); return () => { this.freezeListeners.delete(listener); };
  }
  freeze(): void {
    if (this.closed) return; this.closed = true;
    const listeners = [...this.freezeListeners]; this.freezeListeners.clear();
    for (const listener of listeners) { try { listener(); } catch { /* One owner must not prevent another owner's cancellation. */ } }
  }
  async drain(): Promise<void> {
    if (!this.closed) throw Error("尚未阻止新操作，不能核对退出空闲状态");
    if (this.pending.size) await new Promise<void>(resolve => this.waiters.add(resolve));
    this.assertIdle();
  }
  assertIdle(): void {
    if (!this.closed || this.pending.size) throw Error("仍有本机操作未释放，不能备份或关闭数据库");
  }
}
