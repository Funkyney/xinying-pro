import { AppError } from "../../core/errors";
import { officialRequestProperties, validateOfficialRequest, validateOfficialResponse } from "./request-contract";
import type { JsonObject } from "./transport";

const object = (value: unknown): value is JsonObject => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const positive = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;
const declared = (properties: JsonObject | null, key: string) => Boolean(properties && Object.hasOwn(properties, key) && properties[key] !== false);
const contractMessage = "官方素材详情契约不能确认原素材编号与媒体类型，未猜测字段或提交生成";
const invalid = () => new AppError("OFFICIAL_MATERIAL_DETAIL_INVALID", "官方素材详情未确认原素材编号或媒体类型；已确认的上传编号保留，未重复上传或提交生成");

/** Inspect the observed exact data.* contract, not a recursive field search.
 * An absent ID is used ONLY before uploading to check declarations; after an
 * upload/cache hit, the actual numeric receipt must satisfy the whole request.
 * No fabricated ID, local file path or schema default is ever dispatched. */
export function officialMaterialDetailContractFailure(document: JsonObject, materialId: number | undefined, mimeType: string): string | null {
  if (!object(document) || document.api_code !== "material_detail" || document.operation !== "query" || !/^(image|video|audio)\//.test(mimeType)) return contractMessage;
  const request = officialRequestProperties(document.request_schema);
  const response = officialRequestProperties(document.response_schema);
  const data = response && object(response.data) ? officialRequestProperties(response.data) : null;
  if (!declared(request, "material_id") || !declared(data, "material_id") || !declared(data, "material_type")) return contractMessage;
  if (materialId !== undefined && (!positive(materialId) || validateOfficialRequest(document.request_schema, { material_id: materialId }))) return contractMessage;
  return null;
}

const failed = (value: JsonObject) => value.code !== undefined && value.code !== 0 && value.code !== "0"
  || value.success === false || ["error", "fail", "failed"].includes(String(value.status).toLowerCase());

/** The official 2026-12-02 create contract accepts material_id alone and
 * enriches playback metadata on the server. Verify the ORIGINAL detail response,
 * exact upload ID and declared media type, then project only that identity.
 * Never copy CDN URLs, invent SourceInfo or infer identity/type from filenames. */
export function resolveOfficialUploadedMaterial(document: JsonObject, result: JsonObject, materialId: number, mimeType: string): JsonObject {
  if (officialMaterialDetailContractFailure(document, materialId, mimeType)
    || !object(result) || failed(result) || validateOfficialResponse(document.response_schema, result)
    || !Object.hasOwn(result, "data") || !object(result.data) || failed(result.data)) throw invalid();
  const data = result.data;
  const kind = mimeType.split("/")[0];
  if (!Object.hasOwn(data, "material_id") || !positive(data.material_id) || data.material_id !== materialId
    || !Object.hasOwn(data, "material_type") || ![kind, `ai_${kind}`].includes(data.material_type)) throw invalid();
  return { material_id: materialId };
}
