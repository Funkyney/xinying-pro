import type { JsonObject } from "./transport";
import { officialDeclaredModes } from "./model-declaration";

/** Use a declared mode of the exact selected model, never directory order.
 * Official TEXT2VIDEO documents text2video as the prompt-only inner task type.
 * Prefer that explicit variant over optional-reference siblings. If it is not
 * present, retain the existing single-candidate compatibility path: the full
 * planner still checks required material slots, functions and parameters.
 * No model identifier, provider prefix or domestic/overseas alias is invented.
 */
export function officialModelCandidates(models: JsonObject[], modelName: unknown, mode: unknown): JsonObject[] {
  const matches = models.filter(model => model.model_name === modelName && typeof model.model_variant === "string");
  const suffix = ({
    "reference-to-video": "reference2video",
    "image-to-video": "img2video",
    "first-last-frame": "start-end2video",
    "image-generation": "txt2img",
    "text-to-video": "text2video",
  } as Record<string, string>)[String(mode)];
  if (!suffix) return [];
  const exact = matches.filter(model => model.model_variant.endsWith(`:${suffix}`));
  if (exact.length) return exact;
  const declared = matches.filter(model => officialDeclaredModes(model).includes(mode as any));
  return declared.length ? declared : mode === "text-to-video" ? matches : [];
}
