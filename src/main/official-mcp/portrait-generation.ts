import { AppError } from "../../core/errors";
import type { OfficialPortraitRecord } from "./portrait-library";
import type { JsonObject } from "./transport";

const object = (v: unknown): v is JsonObject => !!v && typeof v === "object" && !Array.isArray(v);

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
  return { source_asset_id: record.assetId, [kind === "video" ? "cdn_url" : "thumbnail_url"]: url };
}

/** Inspect the witnessed ordered image/video paths for BOTH ordinary media and
 * authorized assets. Assets require this echo; omitted ordinary echoes are not
 * fabricated or interpreted as rejection. Any explicit contradiction wins over
 * missing evidence, so a later read cannot erase a known different binding. */
export function officialOrderedMaterialReadbackFailure(body: JsonObject, result: JsonObject, source: "create" | "task-detail"): "missing" | "contradictory" | null {
  const task = source === "create" ? result?.data?.data?.task_data
    : Array.isArray(result?.data) && result.data.length === 1 ? result.data[0] : undefined;
  const input = object(task?.input_params) ? task.input_params : {};
  let missing = false;
  for (const [slot, echo] of [["image", "image_items_ordered"], ["video", "video_items_ordered"]]) {
    const expected = body[slot];
    if (!Array.isArray(expected)) continue;
    if (!Object.hasOwn(input, echo) || input[echo] == null) {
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
