import { AppError } from "../../core/errors";
import type { OfficialPortraitRecord } from "./portrait-library";
import type { JsonObject } from "./transport";
import { officialSeedancePortraitScope } from "../../shared/generation-reference-policy";

const object = (v: unknown): v is JsonObject => !!v && typeof v === "object" && !Array.isArray(v);
const verifiedAssetKinds = new WeakMap<JsonObject, "image" | "video">();

export function officialDedicatedPortraitImageVariant(variant: unknown): boolean {
  return variant === "MiniMax-H3:reference2video" || variant === "omnihuman-2.0:img2video";
}

/** Asset metadata belongs to its dedicated official library protocol, not the
 * ordinary-file uploader. This is a closed list of reviewed complete models. */
export function officialPortraitAssetProtocol(variant: unknown, kind: unknown): boolean {
  return Boolean(officialSeedancePortraitScope(variant)) && (kind === "image" || kind === "video")
    || officialDedicatedPortraitImageVariant(variant) && kind === "image";
}

/** Process-local provenance does not survive JSON, spreading or mutation. */
export function verifiedOfficialPortraitAssetKind(value: unknown): "image" | "video" | undefined {
  return object(value) && Object.isFrozen(value) ? verifiedAssetKinds.get(value) : undefined;
}

/** Live Dec 2 CREATE rejects video[].portrait_id, even after a successful
 * portrait_create. Use only the exact authorized asset channel documented for
 * these slots, never an ordinary material upload or a preview-derived ID. */
export function officialPortraitAssetValue(record: OfficialPortraitRecord, kind: string): JsonObject {
  if (!record.active || record.kind !== kind || !record.assetId || !["image", "video"].includes(kind)) {
    throw new AppError("OFFICIAL_PORTRAIT_NOT_ACTIVE", "官方人像未确认可用或媒体类型不符，未转为普通素材");
  }
  const url = kind === "video" ? record.originalUrl : record.previewUrl;
  if (!url) throw new AppError("OFFICIAL_PORTRAIT_ASSET_UNAVAILABLE", "官方已授权人像未返回所需的原视频地址；原审核编号保留，未用缩略图代替视频或重复授权");
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) throw Error();
  } catch { throw new AppError("OFFICIAL_PORTRAIT_ASSET_UNAVAILABLE", "官方已授权资产地址不可验证，未猜测地址或重新上传"); }
  const value = Object.freeze({ source_asset_id: record.assetId, [kind === "video" ? "cdn_url" : "thumbnail_url"]: url });
  verifiedAssetKinds.set(value, kind as "image" | "video");
  return value;
}

function directImageAssetReadback(expected: JsonObject[], actual: unknown): "missing" | "contradictory" | null {
  if (!Array.isArray(actual) || actual.length !== expected.length) return "contradictory";
  let missing = false;
  for (let i = 0; i < expected.length; i++) {
    const sent = expected[i], returned = actual[i];
    if (!object(sent) || !object(returned)) return "contradictory";
    const asset = Boolean(sent.source_asset_id);
    if (returned.type != null && returned.type !== (asset ? "asset" : "normal")
      || asset && returned.material_id != null || !asset && returned.source_asset_id != null) return "contradictory";
    for (const field of asset ? ["source_asset_id", "thumbnail_url"] : ["material_id"]) {
      if (!Object.hasOwn(returned, field) || returned[field] == null) missing = true;
      else if (returned[field] !== sent[field]) return "contradictory";
    }
  }
  return missing ? "missing" : null;
}

function readbackInput(result: JsonObject, source: "create" | "task-detail"): JsonObject {
  const task = source === "create" ? result?.data?.data?.task_data
    : Array.isArray(result?.data) && result.data.length === 1 ? result.data[0] : undefined;
  return object(task?.input_params) ? task.input_params : {};
}

/** Witnessed OmniHuman normalization reports the exact character image URL,
 * not its asset ID. Only an immutable asset freshly minted from a verified
 * official portrait record may use this mapping. Serialized requests cannot
 * manufacture the process-local proof. All explicit contradictions still win. */
function omniImageUrlReadback(body: JsonObject, input: JsonObject): "contradictory" | null | undefined {
  const expected = body.image;
  if (body.model_variant !== "omnihuman-2.0:img2video" || !Array.isArray(expected) || expected.length !== 1
    || !object(expected[0]) || !expected[0].source_asset_id || typeof expected[0].thumbnail_url !== "string") return;
  if (Object.hasOwn(input, "source_asset_id") && input.source_asset_id !== expected[0].source_asset_id) return "contradictory";
  if (Object.hasOwn(input, "inner_task_type") && input.inner_task_type !== "img2video") return "contradictory";
  if (!Object.hasOwn(input, "reference_images")) return;
  if (!Array.isArray(input.reference_images) || input.reference_images.length !== expected.length
    || input.reference_images.some((url: unknown, index: number) => typeof url !== "string" || url !== expected[index].thumbnail_url)) return "contradictory";
  if (input.inner_task_type === "img2video" && expected.every(item => verifiedOfficialPortraitAssetKind(item) === "image")) return null;
}

/** This is content/order URL evidence, deliberately not a claim that CREATE
 * echoed the asset ID. Callers still apply the full contradiction validator. */
export function officialOmniImageContentReadback(body: JsonObject, result: JsonObject, source: "create" | "task-detail"): boolean {
  return omniImageUrlReadback(body, readbackInput(result, source)) === null;
}

/** Inspect the witnessed ordered image/video paths for BOTH ordinary media and
 * authorized assets. Assets require this echo; omitted ordinary echoes are not
 * fabricated or interpreted as rejection. Any explicit contradiction wins over
 * missing evidence, so a later read cannot erase a known different binding. */
export function officialOrderedMaterialReadbackFailure(body: JsonObject, result: JsonObject, source: "create" | "task-detail"): "missing" | "contradictory" | null {
  const input = readbackInput(result, source);
  const omni = omniImageUrlReadback(body, input);
  if (omni === "contradictory") return "contradictory";
  let missing = false;
  for (const [slot, echo] of [["image", "image_items_ordered"], ["video", "video_items_ordered"]]) {
    const expected = body[slot];
    if (!Array.isArray(expected)) continue;
    // These two documented asset workflows may return the complete same-name
    // image array. Accept only its exact ordered asset/URL bindings; no alias,
    // thumbnail guess or incomplete direct array substitutes for the proof.
    const direct = slot === "image" && officialDedicatedPortraitImageVariant(body.model_variant) && Object.hasOwn(input, slot)
      ? directImageAssetReadback(expected, input[slot]) : undefined;
    if (direct === "contradictory") return "contradictory";
    if (!Object.hasOwn(input, echo) || input[echo] == null) {
      if (direct === null || slot === "image" && omni === null) continue;
      missing ||= expected.some(item => object(item) && item.source_asset_id);
      continue;
    }
    const actual = input[echo];
    if (!Array.isArray(actual) || actual.length !== expected.length) return "contradictory";
    for (let i = 0; i < expected.length; i++) {
      const sent = expected[i], received = actual[i];
      if (!object(sent) || !object(received)) return "contradictory";
      if (sent.source_asset_id) {
        const urlKey = slot === "video" ? "cdn_url" : "thumbnail_url";
        if (received.type !== "asset" || received.source_asset_id !== sent.source_asset_id
          || received[urlKey] !== sent[urlKey] || received.material_id != null) return "contradictory";
      } else if (received.type !== "normal" || received.material_id !== sent.material_id || received.source_asset_id != null) return "contradictory";
    }
  }
  return missing ? "missing" : null;
}
