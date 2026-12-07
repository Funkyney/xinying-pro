import crypto from "node:crypto";
import type { XinyingDatabase } from "./database";
import { AppError } from "./errors";
import type { ConversationHistorySource } from "../shared/contracts";

const prefix = "official_history_binding_v1:";
const invalid = () => new AppError("OFFICIAL_HISTORY_BINDING_INVALID", "历史素材身份未由官方通道确认或已变化，请重新读取生成记录；草稿保留，未上传或提交");
const object = (v: unknown): v is Record<string, any> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (object(value)) return `{${Object.keys(value).filter(key => value[key] !== undefined).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}
function immutable(source: ConversationHistorySource): Omit<ConversationHistorySource, "bindingId" | "materialOrder"> {
  const { bindingId: _binding, materialOrder: _order, ...original } = source;
  return original;
}
interface Binding {
  localProjectId: string;
  actor: string;
  source: Omit<ConversationHistorySource, "bindingId" | "materialOrder">;
  personFreeMaterialIds: number[];
}
const digest = (value: Binding) => crypto.createHash("sha256").update(stable(value)).digest("hex");

/** Main-process-only provenance. The renderer may edit ONLY the selected order,
 * never substitute cloud IDs, scope, previews or person-free evidence. Registry
 * records are durable so saved/restarted drafts retain the same authority. */
export class OfficialHistoryBindings {
  constructor(private readonly database: XinyingDatabase) {}
  /** An explicit, verified same-project target selection changes only where
   * the draft will run. Original provenance, selected replacements/order and
   * main-process person-free evidence remain intact; renderer cannot rebind. */
  retarget(localProjectId: string, source: ConversationHistorySource, actor: string,
    target: { remoteProjectId: string; sessionId: string }): ConversationHistorySource {
    const binding = this.assert(localProjectId, source, actor);
    if (target.remoteProjectId !== source.remoteProjectId || !/^[A-Za-z0-9_-]{1,512}$/.test(target.sessionId)) throw invalid();
    const { bindingId: _binding, materialOrder, needsTargetSelection: _pending, ...original } = source;
    const next = this.register(localProjectId, actor, { ...original, reuseTarget: { ...target } }, binding.personFreeMaterialIds);
    return { ...next, ...(materialOrder !== undefined ? { materialOrder: [...materialOrder] } : {}) };
  }
  register(localProjectId: string, actor: string, source: ConversationHistorySource, personFreeMaterialIds: number[] = []): ConversationHistorySource {
    const materialSource = Number.isSafeInteger(source.resultMaterialId) && source.resultMaterialId! > 0;
    if (!/^[a-f0-9]{64}$/.test(actor) || !localProjectId || !source.remoteProjectId || !source.sessionId && !materialSource
      || source.resultMaterialId !== undefined && !materialSource
      || !Array.isArray(source.materials) || source.materials.length > 500
      || source.materialOrder !== undefined) throw invalid();
    const binding: Binding = { localProjectId, actor, source: structuredClone(immutable(source)),
      personFreeMaterialIds: [...new Set(personFreeMaterialIds)].sort((a, b) => a - b) };
    const bindingId = digest(binding);
    this.database.db.prepare(`INSERT INTO settings (key,value_json,updated_at) VALUES (?,?,?)
      ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at`)
      .run(`${prefix}${bindingId}`, JSON.stringify(binding), new Date().toISOString());
    return { ...binding.source, bindingId };
  }
  assert(localProjectId: string, source: ConversationHistorySource, actor?: string): Readonly<Binding> {
    if (!/^[a-f0-9]{64}$/.test(source.bindingId ?? "")) throw invalid();
    const row = this.database.db.prepare("SELECT value_json FROM settings WHERE key = ?").get(`${prefix}${source.bindingId}`) as { value_json: string } | undefined;
    let binding: Binding;
    try { binding = JSON.parse(row?.value_json ?? "null"); } catch { throw invalid(); }
    if (!object(binding) || binding.localProjectId !== localProjectId || !/^[a-f0-9]{64}$/.test(binding.actor)
      || actor !== undefined && actor !== binding.actor || !object(binding.source) || !Array.isArray(binding.personFreeMaterialIds)
      || binding.personFreeMaterialIds.some(id => !Number.isSafeInteger(id) || id <= 0)
      || digest(binding) !== source.bindingId || stable(binding.source) !== stable(immutable(source))) throw invalid();
    if (source.materialOrder !== undefined && (!Array.isArray(source.materialOrder) || source.materialOrder.length > 500
      || source.materialOrder.some(key => typeof key !== "string" || key.length > 1024)
      || new Set(source.materialOrder).size !== source.materialOrder.length)) throw invalid();
    return binding;
  }
}
