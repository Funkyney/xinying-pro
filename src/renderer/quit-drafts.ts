import type { AppLifecycleApi } from "../shared/app-lifecycle";
import { captureRendererRecovery } from "../shared/renderer-recovery";

type DraftFlusher = () => void | Promise<void>;
const flushers = new Set<DraftFlusher>();

/** Components register existing, non-generating save operations. Registration
 * grants no file, network, model or paid-generation authority. */
export function registerQuitDraft(flush: DraftFlusher): () => void {
  flushers.add(flush); return () => { flushers.delete(flush); };
}
export async function flushQuitDrafts(): Promise<void> {
  const results = await Promise.allSettled([...flushers].map(flush => Promise.resolve().then(flush)));
  const failure = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
  if (failure) throw failure.reason;
}

/** Host asks while trusted save IPCs are still available. Freeze interaction
 * before flushing so the last keystroke cannot race a successful reply. */
export function installQuitDrafts(api: Pick<AppLifecycleApi, "onQuitRequest" | "replyToQuit">, root: HTMLElement): () => void {
  let active: string | null = null, originalInert = root.inert;
  const unsubscribe = api.onQuitRequest(request => {
    if (request.action === "cancel") {
      if (active === request.id) { active = null; root.inert = originalInert; }
      return;
    }
    if (active) return;
    active = request.id; originalInert = root.inert; root.inert = true;
    void flushQuitDrafts().then(() => {
      if (active === request.id) api.replyToQuit({ id: request.id, ok: true,
        ...(request.captureRecovery ? { recovery: captureRendererRecovery(localStorage) } : {}) });
    }).catch(() => {
      if (active === request.id) api.replyToQuit({ id: request.id, ok: false });
    });
  });
  return () => { unsubscribe(); active = null; root.inert = originalInert; };
}
