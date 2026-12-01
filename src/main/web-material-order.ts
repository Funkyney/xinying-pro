import path from "node:path";
import type { ReferenceAsset } from "../shared/contracts";
import { AppError } from "../core/errors";
import { historyCloudIdentity, historyMaterialSlots, type HistoryComposerMaterials, type HistoryMaterialSlot } from "./history-composer";

const mismatch = () => new AppError("GENERATION_MATERIAL_ORDER_MISMATCH", "官网素材身份或顺序与生成方案不一致，已在发送前停止；未提交生成，不会按上传完成顺序猜测编号");
function identity(material: Record<string, any>): string {
  if (!material || typeof material !== "object" || !["material_id", "portrait_id", "cdn_url", "vlc_id"].some(key =>
    typeof material[key] === "string" && material[key].length > 0 || typeof material[key] === "number" && Number.isSafeInteger(material[key]) && material[key] > 0)) throw mismatch();
  return historyCloudIdentity(material);
}

/** Compare actual controlled data, not DOM labels, upload completion order or
 * ephemeral _uid keys. No cloud/audit metadata is synthesized or discarded. */
export function assertWebMaterialOrder(actual: HistoryComposerMaterials, expected: HistoryComposerMaterials, unordered = false): void {
  for (const slot of historyMaterialSlots) {
    if (!Array.isArray(actual[slot]) || !Array.isArray(expected[slot])) throw mismatch();
    const left = actual[slot].map(identity), right = expected[slot].map(identity);
    if (unordered) { left.sort(); right.sort(); }
    if (JSON.stringify(left) !== JSON.stringify(right)) throw mismatch();
  }
}

/** A batch may finish in any order. The website retains the exact selected
 * file's basename in material_name; job snapshots make those names unique.
 * Missing/ambiguous names fail closed, never fall back to array position. */
export function matchUploadedMaterialRun(before: HistoryComposerMaterials, after: HistoryComposerMaterials, slot: HistoryMaterialSlot,
  references: readonly Pick<ReferenceAsset, "filePath">[]): Record<string, any>[] {
  const previous = before[slot].map(identity);
  const previousSet = new Set(previous);
  if (previousSet.size !== previous.length || after[slot].length !== previous.length + references.length) throw mismatch();
  const retained = { ...after, [slot]: after[slot].filter(material => previousSet.has(identity(material))) };
  assertWebMaterialOrder(retained, before, true);
  const added = after[slot].filter(material => !previousSet.has(identity(material)));
  const names = references.map(reference => path.basename(reference.filePath));
  if (new Set(names).size !== names.length || added.length !== names.length) throw mismatch();
  const result = names.map(name => {
    const matches = added.filter(material => material.material_name === name);
    if (matches.length !== 1) throw mismatch();
    return matches[0];
  });
  if (new Set(result.map(identity)).size !== result.length) throw mismatch();
  return result;
}

/** DOM placeholders are not committed cloud materials. Wait only for the
 * native config to finish, without selecting/re-uploading any file. */
export async function waitForUploadedMaterialRun(read: () => Promise<HistoryComposerMaterials>, before: HistoryComposerMaterials, slot: HistoryMaterialSlot,
  references: readonly Pick<ReferenceAsset, "filePath">[], options: { timeoutMs?: number; pollMs?: number } = {}): Promise<Record<string, any>[]> {
  const deadline = Date.now() + (options.timeoutMs ?? 90_000);
  while (true) {
    const after = await read();
    if (after[slot].length >= before[slot].length + references.length) return matchUploadedMaterialRun(before, after, slot, references);
    if (Date.now() >= deadline) throw mismatch();
    await new Promise(resolve => setTimeout(resolve, options.pollMs ?? 200));
  }
}

/** Final native request guard: the official page may mutate between config
 * readback and its actual POST (including automatic review). Never rewrite it. */
export function assertWebRequestMaterialOrder(body: string | null, expected: HistoryComposerMaterials): void {
  let payload: Record<string, unknown>;
  try { payload = JSON.parse(body ?? ""); } catch { throw mismatch(); }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw mismatch();
  const actual = Object.fromEntries(historyMaterialSlots.map(slot => [slot, payload[slot] === undefined ? [] : payload[slot]])) as HistoryComposerMaterials;
  assertWebMaterialOrder(actual, expected);
}
