import type { JsonObject } from "./transport";
import { officialSeedancePortraitScope } from "../../shared/generation-reference-policy";

/** This flag belongs to the exact current audio slot, not a provider name or
 * a permission inherited from another model. Absent legacy declarations keep
 * their existing required-slot checks; explicit new declarations are binding. */
export function officialAudioOnlyReferenceFailure(model: JsonObject, materials: ReadonlyArray<{ slot: string }>): string | null {
  const slots = model.agent_schema?.input_slots;
  if (!Array.isArray(slots)) return "官方素材槽位声明不完整，未推断纯音频参考能力";
  const declarations = slots.filter(slot => slot && Object.hasOwn(slot, "allow_audio_only"));
  if (declarations.some(slot => slot.slot !== "audio" || typeof slot.allow_audio_only !== "boolean")) return "纯音频参考声明必须是当前 audio 槽的明确布尔值";
  if (materials.length && materials.every(item => item.slot === "audio")) {
    const audio = slots.filter(slot => slot?.slot === "audio");
    if (audio.length !== 1) return "官方未唯一声明音频参考槽，未推断纯音频能力";
    if (audio[0].allow_audio_only === false) return "当前模型明确不支持仅音频参考；请按官方要求添加图片、视频或文档，未自动补充或删除素材";
  }
  return null;
}

/** The active endpoint's generic Seedance note says 15s, while the exact
 * 2.5/2.6 model declarations say 30s. Do not silently erase audio, trim it,
 * widen that endpoint's promise or impose its ambiguity on the legacy route. */
export function officialRouteAudioDurationFailure(model: JsonObject, apiCode: unknown, totalSeconds: number): string | null {
  if (apiCode !== "generation_submit" || !officialSeedancePortraitScope(model.model_variant) || !(totalSeconds > 15)) return null;
  const fn = Array.isArray(model.function_list) ? model.function_list.find((item: JsonObject) => model.model_variant.endsWith(`:${item?.inner_task_type}`)) : undefined;
  const rule = fn?.inputConfig?.audioValidation;
  const declared = rule?.maxTotalDuration ?? rule?.limitTotalDuration ?? rule?.maxDuration;
  return typeof declared === "number" && Number.isFinite(declared) && declared > 15
    ? `官方接口与模型声明存在音频时长契约冲突：generation_submit 注释为 15 秒，当前型号声明 ${declared} 秒；所选合计 ${totalSeconds} 秒，未裁剪、删除、上传或提交，请先核实当前通道规则`
    : null;
}
