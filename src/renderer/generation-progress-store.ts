import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { AccountGenerationProgress, XinyingApi } from "../shared/contracts";
import { userFacingError } from "./interaction";

type ProgressApi = XinyingApi["generationProgress"];
export interface GenerationProgressSnapshot {
  progress: AccountGenerationProgress | null;
  error: string | null;
  available: boolean;
  connecting: boolean;
}
const unavailable: GenerationProgressSnapshot = Object.freeze({ progress: null, error: null, available: false, connecting: false });

/** A renderer-only lease manager for the existing account-progress IPC channel.
 * No poll, upload, result sync or generation is owned here. Start/stop are
 * serialized so a late stop from a closing surface cannot stop its successor. */
export function createGenerationProgressStore(api: ProgressApi) {
  let snapshot: GenerationProgressSnapshot = { ...unavailable, available: true };
  const listeners = new Set<() => void>(), leases = new Set<symbol>();
  let unsubscribe: (() => void) | null = null, draining = false, running = false, eventRevision = 0;
  const publish = (next: GenerationProgressSnapshot) => {
    snapshot = next;
    for (const listener of [...listeners]) listener();
  };
  const detach = () => { unsubscribe?.(); unsubscribe = null; };
  const reconcile = () => {
    if (draining) return;
    draining = true;
    void (async () => {
      while (true) {
        if (leases.size && !running) {
          running = true;
          if (!unsubscribe) unsubscribe = api.onChange(progress => {
            eventRevision++;
            publish({ progress, error: null, available: true, connecting: false });
          });
          const revision = eventRevision;
          // An issued start may have reached main even if its IPC reply fails;
          // the last lease still sends one cleanup stop in that case.
          publish({ ...snapshot, error: null, connecting: true });
          try {
            const progress = await api.start();
            if (eventRevision === revision) publish({ ...snapshot, progress: progress ?? snapshot.progress, error: null, connecting: false });
          } catch (cause) {
            if (eventRevision === revision) publish({ ...snapshot, error: userFacingError(cause), connecting: false });
          }
          continue;
        }
        if (!leases.size && running) {
          try { await api.stop(); } catch { /* Read-only monitor cleanup is retried by the next normal start/stop cycle. */ }
          running = false;
          continue;
        }
        if (!leases.size) detach();
        break;
      }
    })().catch(cause => {
      // Capability/listener setup can throw in old or unavailable preload APIs.
      publish({ ...snapshot, error: userFacingError(cause), connecting: false });
    }).finally(() => {
      draining = false;
      // A subscriber may have changed while an IPC promise was settling.
      if (Boolean(leases.size) !== running) reconcile();
    });
  };
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    acquire() {
      const lease = Symbol("generation-progress-reader"); leases.add(lease); reconcile();
      // React may release one route and acquire its successor in the same
      // commit. Coalesce that handoff before issuing an unnecessary stop.
      return () => { if (leases.delete(lease)) queueMicrotask(reconcile); };
    },
  };
}

const stores = new WeakMap<ProgressApi, ReturnType<typeof createGenerationProgressStore>>();
const idleSubscribe = () => () => undefined;
const getUnavailable = () => unavailable;

/** Every mounted surface sees the same snapshot; only active surfaces acquire a
 * lease. A closed Results popover can display Studio's current count for free. */
export function useGenerationProgress(active: boolean): GenerationProgressSnapshot {
  const api = typeof window !== "undefined" ? window.xinying?.generationProgress : undefined;
  const store = useMemo(() => {
    if (!api || typeof api.start !== "function" || typeof api.stop !== "function" || typeof api.onChange !== "function") return null;
    let current = stores.get(api);
    if (!current) { current = createGenerationProgressStore(api); stores.set(api, current); }
    return current;
  }, [api]);
  const snapshot = useSyncExternalStore(store?.subscribe ?? idleSubscribe, store?.getSnapshot ?? getUnavailable, getUnavailable);
  useEffect(() => active && store ? store.acquire() : undefined, [active, store]);
  return snapshot;
}
