import type { Job, PlatformPortrait } from "../../shared/contracts";
import { resolveHistoryMaterials } from "../../shared/history-material-order";
import { parseMaterialKey, reconcileMaterialOrder } from "../../shared/material-order";
import { mediaKindFromMime } from "../../shared/media";

/** One ordered sequence for new and re-edited jobs. No reconcile/append of
 * unrelated local draft materials when the user is editing a history record. */
export function officialSelectedMaterials(job: Job) {
  const portraits = (Array.isArray(job.parameters.platformPortraits) ? job.parameters.platformPortraits : []) as PlatformPortrait[];
  const source = job.parameters.conversationHistorySource;
  if (source) return resolveHistoryMaterials(source as any, job.references, portraits);
  const references = new Map(job.references.map(item => [item.id, item])), portraitMap = new Map(portraits.map(item => [item.id, item]));
  const order = reconcileMaterialOrder(Array.isArray(job.parameters.materialOrder) ? job.parameters.materialOrder as string[] : [], portraits.map(item => item.id), [...references.keys()]);
  return order.map(key => {
    const parsed = parseMaterialKey(key)!, reference = parsed.kind === "reference" ? references.get(parsed.id) : undefined;
    const portrait = parsed.kind === "portrait" ? portraitMap.get(parsed.id) : undefined;
    return { key, kind: reference ? mediaKindFromMime(reference.mimeType) : portrait?.mediaKind ?? "unknown", name: reference?.name ?? portrait?.displayName ?? "",
      label: "", reference, portrait, cloud: undefined, unavailable: !reference && !portrait };
  });
}
