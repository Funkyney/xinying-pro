import type { ProjectMode } from "../../shared/contracts";
import type { JsonObject } from "./transport";
import { isOfficialImageUpscale } from "./image-upscale";

/** A function is selected from the exact model record, never from a provider
 * name or position in the directory. HD is the one documented suffix alias. */
export function officialDeclaredFunction(model: JsonObject): JsonObject | undefined {
  if (!Array.isArray(model.function_list) || typeof model.model_variant !== "string") return;
  const matching = model.function_list.filter((fn: JsonObject) => fn && typeof fn.inner_task_type === "string"
    && model.model_variant.endsWith(`:${fn.inner_task_type}`));
  if (matching.length === 1) return matching[0];
  if (!matching.length && isOfficialImageUpscale(model) && model.function_list.length === 1
    && model.function_list[0]?.inner_task_type === "image_upscale") return model.function_list[0];
  if (!matching.length && model.model_variant === "vlc_enhance_video_hd:img2video" && model.function_list.length === 1
    && model.function_list[0]?.inner_task_type === "video-enhance-hd") return model.function_list[0];
}

export function officialDeclaredModes(model: JsonObject): ProjectMode[] {
  const fn = officialDeclaredFunction(model), slots = model.agent_schema?.input_slots;
  if (!fn || !Array.isArray(slots)) return [];
  const type = fn.inner_task_type, names = new Set(slots.map((slot: JsonObject) => slot.slot));
  if (type === "txt2img" || type === "img2layer" || type === "remove_bg" || type === "image_upscale") return ["image-generation"];
  if (type === "reference2video") {
    return [...(Array.isArray(model.model_tags) && model.model_tags.includes("文生视频")
      && slots.every((slot: JsonObject) => slot.slot === "prompt" || !slot.required && !(slot.min_count > 0)) ? ["text-to-video" as const] : []), "reference-to-video"];
  }
  if (type === "video-edit" || type === "videoextend" || type === "video-enhance-hd") return ["reference-to-video"];
  // Reviewed official capability: video sound generation is audio+picture,
  // and task_detail normalizes this exact model's deliverable as video. Do
  // not infer an output contract for other providers from the suffix alone.
  if (model.model_variant === "kling-v2-1:video-to-audio" && type === "video-to-audio") return ["reference-to-video"];
  if (type !== "img2video" && type !== "text2video" && type !== "start-end2video") return [];
  if (!names.has("firstFrame") && (names.has("image") || names.has("audio"))) return ["reference-to-video"];
  const modes: ProjectMode[] = [];
  if (type === "text2video" || Array.isArray(model.model_tags) && model.model_tags.includes("文生视频")
    && slots.every((slot: JsonObject) => slot.slot === "prompt" || !slot.required && !(slot.min_count > 0))) modes.push("text-to-video");
  if (names.has("firstFrame")) modes.push("image-to-video");
  if (names.has("tailFrame")) modes.push("first-last-frame");
  return modes;
}

/** image_options replace (not extend) the no-frame enum. Both planner and
 * directory use this projection; the untouched schema remains the final gate. */
export function officialEffectiveParameters(model: JsonObject, hasFirstFrame: boolean): JsonObject {
  const parameters = model.agent_schema?.params ?? {}, output = officialDeclaredFunction(model)?.outputConfig ?? {};
  const result: JsonObject = { ...parameters };
  for (const [key, outputKey] of [["aspect", "aspectRatioList"], ["resolution", "resolutionList"], ["duration", "durationList"]]) {
    const declared = parameters[key];
    if (!declared || typeof declared !== "object") continue;
    const images = Array.isArray(declared.image_options) ? declared.image_options : output[outputKey]?.image_options;
    if (hasFirstFrame && Array.isArray(images)) result[key] = { ...declared, options: images };
  }
  return result;
}

export function officialDeclaredCategory(model: JsonObject): string {
  const type = officialDeclaredFunction(model)?.inner_task_type;
  if (Array.isArray(model.model_tags) && model.model_tags.includes("数字人")) return "数字人";
  if (["img2layer", "remove_bg", "image_upscale"].includes(type)) return "图像处理";
  if (["video-edit", "videoextend", "video-enhance-hd", "video-to-audio"].includes(type)) return "视频处理";
  return type === "txt2img" ? "图像生成" : type === "reference2video" ? "参考生视频" : type === "text2video" ? "文生视频" : "首/尾帧生视频";
}
