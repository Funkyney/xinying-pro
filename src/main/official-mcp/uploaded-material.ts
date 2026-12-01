import { AppError } from "../../core/errors";
import { officialRequestProperties, validateOfficialRequest } from "./request-contract";
import type { JsonObject } from "./transport";

const object = (value: unknown): value is JsonObject => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const positive = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;
const declared = (properties: JsonObject | null, key: string) => Boolean(properties && Object.hasOwn(properties, key) && properties[key] !== false);
const contractMessage = "官方素材详情契约不能确认原素材编号、地址或播放信息，未猜测字段或提交生成";
const invalid = () => new AppError("OFFICIAL_MATERIAL_DETAIL_INVALID", "官方素材详情未确认原素材编号、可用地址或真实播放信息；已确认的上传编号保留，未重复上传或提交生成");

/** Inspect the observed exact data.* contract, not a recursive field search.
 * An absent ID is used ONLY before uploading to check declarations; after an
 * upload/cache hit, the actual numeric receipt must satisfy the whole request.
 * No fabricated ID, local file path or schema default is ever dispatched. */
export function officialMaterialDetailContractFailure(document: JsonObject, materialId: number | undefined, mimeType: string): string | null {
  if (!object(document) || document.api_code !== "material_detail" || document.operation !== "query" || !/^(image|video|audio)\//.test(mimeType)) return contractMessage;
  const request = officialRequestProperties(document.request_schema);
  const response = officialRequestProperties(document.response_schema);
  const data = response && object(response.data) ? officialRequestProperties(response.data) : null;
  if (!declared(request, "material_id") || !declared(data, "material_id") || !declared(data, "cdn_url")
    || mimeType.startsWith("audio/") && !declared(data, "source_info")) return contractMessage;
  if (materialId !== undefined && (!positive(materialId) || validateOfficialRequest(document.request_schema, { material_id: materialId }))) return contractMessage;
  return null;
}

function safeCdnUrl(value: unknown): value is string {
  if (typeof value !== "string" || !value || value.length > 8192 || /\s/.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && Boolean(url.hostname) && !url.username && !url.password && !url.hash;
  } catch { return false; }
}

const failed = (value: JsonObject) => value.code !== undefined && value.code !== 0 && value.code !== "0"
  || value.success === false || ["error", "fail", "failed"].includes(String(value.status).toLowerCase());

/** A confirmed upload is not yet a complete generation/history material.
 * Validate the ORIGINAL response and exact ID before projecting only public
 * playback fields. Never promote portrait_id to source_asset_id, fetch a URL,
 * infer duration/format from a filename, or persist the arbitrary raw response. */
export function resolveOfficialUploadedMaterial(document: JsonObject, result: JsonObject, materialId: number, mimeType: string): JsonObject {
  if (officialMaterialDetailContractFailure(document, materialId, mimeType)
    || !object(result) || failed(result) || validateOfficialRequest(document.response_schema, result)
    || !Object.hasOwn(result, "data") || !object(result.data) || failed(result.data)) throw invalid();
  const data = result.data;
  if (!Object.hasOwn(data, "material_id") || !positive(data.material_id) || data.material_id !== materialId
    || !Object.hasOwn(data, "cdn_url") || !safeCdnUrl(data.cdn_url)) throw invalid();
  const material: JsonObject = { material_id: materialId, cdn_url: data.cdn_url };
  if (mimeType.startsWith("audio/")) {
    const source = Object.hasOwn(data, "source_info") && object(data.source_info) && Object.hasOwn(data.source_info, "SourceInfo") ? data.source_info.SourceInfo : null;
    if (!object(source) || !["NormalizedFileType", "NormalizedFormat", "Duration"].every(key => Object.hasOwn(source, key))
      || source.NormalizedFileType !== "audio" || typeof source.NormalizedFormat !== "string" || !/^[a-z0-9]{1,24}$/i.test(source.NormalizedFormat)
      || typeof source.Duration !== "number" || !Number.isFinite(source.Duration) || source.Duration <= 0) throw invalid();
    material.source_info = { SourceInfo: { NormalizedFileType: "audio", NormalizedFormat: source.NormalizedFormat, Duration: source.Duration } };
  }
  return material;
}
