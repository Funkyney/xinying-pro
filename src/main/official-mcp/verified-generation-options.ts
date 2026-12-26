import type { JsonObject } from "./transport";
import { isExactOfficialResolutionCaseVariant } from "../../shared/official-resolution";

// Not a model selector or a replacement schema. These exact model/field pairs
// have official model-catalog declarations AND real MCP create/readback evidence.
// See docs/PURE_MCP_PORTRAIT_TEST_20261202.md and
// docs/PURE_MCP_TOGGLE_MATRIX_20261203.md and
// docs/PURE_MCP_DOMESTIC_MOV_20261203.md. An open, incomplete agent schema
// must not be mistaken for a server rejection; closed/original schemas still win.
const verified = new Map<string, ReadonlySet<string>>([
  ["doubao-seedance-2-5-260628:reference2video", new Set(["auto_portrait_audit", "output_format", "tools", "enhance_video_hd"])],
  ["dreamina-seedance-2-5-260628:reference2video", new Set(["auto_portrait_audit", "output_format", "tools", "enhance_video_hd"])],
]);
const ownObject = (value: unknown): value is JsonObject => Boolean(value) && typeof value === "object" && !Array.isArray(value);

export function verifiedOfficialOptionProperty(properties: JsonObject, model: JsonObject, name: string, capability: unknown): unknown {
  // A restrictive or unusable EXPLICIT declaration must never be supplemented.
  if (Object.hasOwn(properties, name)) return properties[name];
  if (!verified.get(model.model_variant)?.has(name) || !ownObject(capability) || capability.supported !== true) return undefined;
  if (name === "auto_portrait_audit" || name === "enhance_video_hd") return { type: "boolean" };
  if (name === "tools") return { type: "array", minItems: 0, maxItems: 1,
    items: { type: "object", properties: { type: { const: "web_search" } }, required: ["type"], additionalProperties: false } };
  if (name === "output_format" && Array.isArray(capability.options) && capability.options.length
    && capability.options.every((option: unknown) => typeof option === "string")) return { type: "string", enum: [...capability.options] };
  return undefined;
}

/** Every catalog supplement requires an exact server echo, not just HTTP 200.
 * tools always requires readback, including if a later schema declares it.
 * Only witnessed normalized paths are read; unrelated nested booleans or defaults
 * are not evidence. A missing echo leaves the original paid receipt recoverable. */
export function requiredVerifiedOptionReadback(body: JsonObject, declared: JsonObject): JsonObject {
  const required = Object.fromEntries(["auto_portrait_audit", "output_format", "tools"]
    .filter(name => Object.hasOwn(body, name) && (name === "tools" || !Object.hasOwn(declared, name))).map(name => [name, body[name]]));
  // At lower resolutions the official service deliberately has no embedded HD
  // stage, even when its UI default is on. Only the operative 1080p/4k branch
  // has a meaningful enhancement receipt. This scope is NOT a generic rule
  // that absent booleans mean false: paired native-vs-HD live tasks prove it.
  if (verified.get(body.model_variant)?.has("enhance_video_hd") && Object.hasOwn(body, "enhance_video_hd")
    && ["1080p", "4k"].includes(body.resolution) && body.is_draft !== true) {
    required.enhance_video_hd = { enabled: body.enhance_video_hd, resolution: body.resolution };
  }
  return required;
}

const webSearchTools = (value: unknown): boolean => Array.isArray(value) && value.length === 1
  && ownObject(value[0]) && Object.keys(value[0]).length === 1 && value[0].type === "web_search";
const canonicalTools = (value: unknown): value is unknown[] => Array.isArray(value) && (value.length === 0 || webSearchTools(value));
// The official negative normalization drops false audit/HD flags. Never accept
// an arbitrary empty/missing input, a different mode, or unrelated nested data.
const normalizedInput = (value: unknown): value is JsonObject => ownObject(value) && value.inner_task_type === "reference2video"
  && typeof value.resolution === "string" && typeof value.generate_audio === "boolean"
  && canonicalTools(value.tools) && Array.isArray(value.image_items_ordered) && Array.isArray(value.video_items_ordered)
  && ["mp4", "mov"].includes(value.output_format);

export function verifiedOptionReadbackFailure(required: JsonObject, result: JsonObject, source: "create" | "task-detail"): "missing" | "contradictory" | null {
  if (!ownObject(required) || Object.keys(required).some(name => !["auto_portrait_audit", "output_format", "tools", "enhance_video_hd", "draft_upgrade"].includes(name))) return "contradictory";
  const task = source === "create" && ownObject(result?.data?.data) ? result.data.data
    : source === "task-detail" && Array.isArray(result?.data) && result.data.length === 1 && ownObject(result.data[0]) ? result.data[0] : {};
  const input = source === "create" ? task.task_data?.input_params : task.input_params;
  let missing = false;
  for (const [name, expected] of Object.entries(required)) {
    if (name === "draft_upgrade") {
      if (!ownObject(expected) || Object.keys(expected).sort().join() !== "engineId,resolution"
        || typeof expected.engineId !== "string" || !expected.engineId || !["1080p", "4k"].includes(expected.resolution)) return "contradictory";
      if (!ownObject(input)) { missing = true; continue; }
      const fields = { is_final_from_draft: true, seedance_draft_task_id: expected.engineId, resolution: expected.resolution };
      if (Object.entries(fields).some(([key, value]) => Object.hasOwn(input, key) && input[key] !== value
        && !(key === "resolution" && isExactOfficialResolutionCaseVariant(value, input[key])))
        || input.is_draft === true) return "contradictory";
      if (Object.keys(fields).some(key => !Object.hasOwn(input, key))) missing = true;
      continue;
    }
    if (name === "auto_portrait_audit" && typeof expected !== "boolean"
      || name === "output_format" && !["mp4", "mov"].includes(expected)
      || name === "tools" && !canonicalTools(expected)) return "contradictory";
    if (name === "enhance_video_hd") {
      if (!ownObject(expected) || Object.keys(expected).length !== 2 || typeof expected.enabled !== "boolean"
        || !["1080p", "4k"].includes(expected.resolution)) return "contradictory";
      if (!normalizedInput(input)) { missing = true; continue; }
      if (input.resolution !== expected.resolution && !isExactOfficialResolutionCaseVariant(expected.resolution, input.resolution)
        || input.is_draft === true) return "contradictory";
      if (Object.hasOwn(input, name) && input[name] !== expected.enabled) return "contradictory";
      if (expected.enabled) {
        if (input[name] !== true || input.hd_billing_mode !== "real_task") missing = true;
      } else if (["hd_billing_mode", "enhance_hd_task_id"].some(key => Object.hasOwn(input, key))) return "contradictory";
      continue;
    }
    const echoes: unknown[] = [];
    if (ownObject(input) && Object.hasOwn(input, name)) echoes.push(input[name]);
    if (name === "auto_portrait_audit" && ownObject(task.auto_portrait_audit)
      && Object.hasOwn(task.auto_portrait_audit, "enabled")) echoes.push(task.auto_portrait_audit.enabled);
    if (echoes.some(value => name === "tools" ? !canonicalTools(value) || JSON.stringify(value) !== JSON.stringify(expected) : value !== expected)) return "contradictory";
    if (!echoes.length && !(name === "auto_portrait_audit" && expected === false && normalizedInput(input)
      && (source === "task-detail" || task.auto_portrait_audit === null))) missing = true;
  }
  return missing ? "missing" : null;
}
