import { useEffect, useSyncExternalStore } from "react";
import type { GenerationModelCatalogApi, GenerationModelCatalogSnapshot } from "../shared/generation-model-catalog";
import { generationModelProfiles, imageModelProfiles, replaceDynamicModelProfiles, videoModelProfiles, XINYING_MODEL_PROFILES } from "../shared/model-profiles";

const empty = (): GenerationModelCatalogSnapshot => ({ source: "official-mcp", scopeKey: null, target: null, autoCheck: true, checkedAt: null, checking: false, stale: true, items: [] });
let snapshot = empty(), api: GenerationModelCatalogApi | undefined, epoch = 0, targetKey: string | undefined;
let readSequence = 0;
const pendingActions = new Set<symbol>();
const listeners = new Set<() => void>();
const emit = () => { for (const listener of listeners) listener(); };
const currentApi = () => typeof window === "undefined" ? undefined : window.xinying?.generationModels;
const message = (cause: unknown) => cause instanceof Error ? cause.message : "暂时无法读取模型目录，已保留上次有效记录";

/** One renderer directory; publishing never chooses a model or edits a draft. */
export function publishGenerationModels(next: GenerationModelCatalogSnapshot) {
  // A retained profile only keeps an existing draft readable/editable. A latest
  // needs-adaptation item remains disabled below; submission rechecks live MCP.
  replaceDynamicModelProfiles(next.scopeKey, next.items.filter(item => (item.status === "compatible" || item.status === "needs-adaptation") && item.profile).map(item => item.profile!), next.target ?? undefined);
  snapshot = next; emit();
}
function prepareApi() {
  const next = currentApi();
  if (next !== api) { api = next; epoch++; targetKey = undefined; pendingActions.clear(); publishGenerationModels(empty()); }
  return next;
}
export const generationModelSnapshot = () => snapshot;
export const subscribeGenerationModels = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export function useGenerationModels() { return useSyncExternalStore(subscribeGenerationModels, generationModelSnapshot, generationModelSnapshot); }

export async function readGenerationModels() {
  const channel = prepareApi(); if (!channel) return snapshot;
  const identity = epoch, read = ++readSequence;
  try { const next = await channel.status(); if (identity === epoch && read === readSequence && !pendingActions.size && channel === currentApi()) publishGenerationModels(next); }
  catch (cause) { if (identity === epoch && !pendingActions.size) { snapshot = { ...snapshot, checking: false, stale: true, error: message(cause) }; emit(); } }
  return snapshot;
}
export async function checkGenerationModels(automatic = false) {
  const channel = prepareApi(); if (!channel || snapshot.checking || automatic && !snapshot.autoCheck) return snapshot;
  const identity = ++epoch;
  const owner = targetKey, action = Symbol(); pendingActions.add(action);
  snapshot = { ...snapshot, checking: true, error: undefined }; emit();
  try { const next = await channel.refresh({ automatic }); if (identity === epoch && channel === currentApi()) publishGenerationModels(next); }
  catch (cause) { if (identity === epoch) { snapshot = { ...snapshot, checking: false, stale: true, error: message(cause) }; emit(); } }
  finally {
    pendingActions.delete(action);
    if (identity !== epoch && channel === currentApi() && owner === targetKey) await readGenerationModels();
  }
  return snapshot;
}
export async function configureGenerationModels(autoCheck: boolean) {
  const channel = prepareApi(); if (!channel) return snapshot;
  const identity = ++epoch;
  const owner = targetKey, action = Symbol(); pendingActions.add(action);
  try { const next = await channel.configure({ autoCheck }); if (identity === epoch && channel === currentApi()) publishGenerationModels(next); }
  catch (cause) { if (identity === epoch) { snapshot = { ...snapshot, checking: false, error: message(cause) }; emit(); } }
  finally {
    pendingActions.delete(action);
    if (identity !== epoch && channel === currentApi() && owner === targetKey) await readGenerationModels();
  }
  return snapshot;
}

/** Re-read scope on shared-target changes/focus, never on every render. An
 * automatic refresh can be skipped by the host while its generation is busy. */
export function useGenerationModelDirectory(targetIdentity: string) {
  const value = useGenerationModels();
  useEffect(() => {
    prepareApi();
    if (targetKey !== targetIdentity) { targetKey = targetIdentity; epoch++; pendingActions.clear(); publishGenerationModels({ ...empty(), autoCheck: snapshot.autoCheck }); }
    let live = true;
    const read = async () => { const value = await readGenerationModels(); if (live && value.autoCheck) await checkGenerationModels(true); };
    void read();
    const focus = () => { if (document.visibilityState !== "hidden") void read(); };
    window.addEventListener("focus", focus);
    return () => { live = false; epoch++; window.removeEventListener("focus", focus); };
  }, [targetIdentity]);
  return value;
}

export function generationModelState(name: string) { return snapshot.items.find(item => item.name === name); }
export function generationModelDisabled(name: string) {
  const item = generationModelState(name), builtin = XINYING_MODEL_PROFILES.some(profile => profile.name === name);
  // A read-only projection can be incomplete without revoking an existing
  // preset. Execution still rechecks the exact live model contract and audit.
  return item?.status === "unavailable" || !builtin && item?.status !== "compatible";
}
export function generationModelSuffix(name: string) {
  const status = generationModelState(name)?.status;
  const builtin = XINYING_MODEL_PROFILES.some(profile => profile.name === name);
  return status === "unavailable" ? " · 当前账号不可用" : status === "needs-adaptation" ? builtin ? " · 待核对" : " · 待适配" : status === "discovered" ? " · 待检查" : "";
}
export function useGenerationModelProfiles() {
  useGenerationModels();
  return { models: generationModelProfiles(), images: imageModelProfiles(), videos: videoModelProfiles() };
}
