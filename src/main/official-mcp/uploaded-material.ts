import { AppError } from "../../core/errors";
import { officialRequestProperties, officialSchemaPropertiesAt, preflightOfficialMaterialDetailRequest, validateOfficialRequest, validateOfficialResponse } from "./request-contract";
import type { JsonObject } from "./transport";

const object = (value: unknown): value is JsonObject => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const positive = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;
const declared = (properties: JsonObject | null, key: string) => Boolean(properties && Object.hasOwn(properties, key) && properties[key] !== false);
const contractMessage = (reason: string) => `官方素材详情契约${reason}；未猜测字段、上传或提交生成`;
const invalid = () => new AppError("OFFICIAL_MATERIAL_DETAIL_INVALID", "官方素材详情未确认原素材编号或媒体类型；已确认的上传编号保留，未重复上传或提交生成");

type DetailLocation = "root" | "data";
const identity = (value: JsonObject | null) => Boolean(value && ["material_id", "material_type"].some(key => Object.hasOwn(value, key)));
function materialDetailLocation(document: JsonObject): { location: DetailLocation } | { reason: string } {
  const root = officialSchemaPropertiesAt(document.response_schema, []);
  if (!root) return { reason: "的响应声明无法安全解析" };
  const data = declared(root, "data") ? officialSchemaPropertiesAt(document.response_schema, ["data"]) : null;
  const directIdentity = identity(root), nestedIdentity = identity(data);
  // Two plausible identities are never resolved by precedence, even if only
  // one is complete or the values happen to match in this response.
  if (directIdentity && (nestedIdentity || declared(root, "data"))) return { reason: "的响应位置不明确" };
  if (directIdentity) return declared(root, "material_id") && declared(root, "material_type")
    ? { location: "root" } : { reason: "缺少完整的响应素材身份字段" };
  if (declared(root, "data") && !data) return { reason: "的响应声明无法安全解析" };
  return declared(data, "material_id") && declared(data, "material_type")
    ? { location: "data" } : { reason: "缺少完整的响应素材身份字段" };
}

/** Inspect the declared exact root or legacy data.* contract, never search.
 * An absent ID is used ONLY before uploading to check declarations; after an
 * upload/cache hit, the actual numeric receipt must satisfy the whole request.
 * No fabricated ID, local file path or schema default is ever dispatched. */
export function officialMaterialDetailContractFailure(document: JsonObject, materialId: number | undefined, mimeType: string): string | null {
  if (!object(document) || document.api_code !== "material_detail" || document.operation !== "query") return contractMessage("的接口声明不兼容");
  if (!/^(image|video|audio)\//.test(mimeType)) return contractMessage("的媒体类型输入无效");
  const request = officialRequestProperties(document.request_schema);
  if (!request) return contractMessage("的请求声明无法安全解析");
  if (!declared(request, "material_id")) return contractMessage("缺少请求素材编号字段");
  const protocol = materialDetailLocation(document);
  if ("reason" in protocol) return contractMessage(protocol.reason);
  if (materialId === undefined && preflightOfficialMaterialDetailRequest(document.request_schema)) return contractMessage("的上传前请求参数无法安全核对");
  if (materialId !== undefined && (!positive(materialId) || validateOfficialRequest(document.request_schema, { material_id: materialId }))) return contractMessage("与原素材请求参数不兼容");
  return null;
}

const failed = (value: JsonObject) => value.code !== undefined && value.code !== 0 && value.code !== "0"
  || value.success === false || ["error", "fail", "failed"].includes(String(value.status).toLowerCase());

/** Return the exact verified business payload for metadata consumers. Current
 * docs describe a root payload, while MCP may retain its observed single
 * {code: 0, data: payload} success envelope. Legacy docs describe data directly.
 * Validate the ORIGINAL full declaration against its described object; never
 * recursively unwrap, combine identity fields, or synthesize missing metadata. */
export function resolveOfficialMaterialDetail(document: JsonObject, result: JsonObject, materialId: number, mimeType: string): JsonObject {
  if (officialMaterialDetailContractFailure(document, materialId, mimeType) || !object(result) || failed(result)) throw invalid();
  const protocol = materialDetailLocation(document);
  if (!("location" in protocol)) throw invalid();
  const location = protocol.location;
  let data: JsonObject, described: JsonObject;
  if (location === "data") {
    if (identity(result) || !Object.hasOwn(result, "data") || !object(result.data)) throw invalid();
    data = result.data; described = result;
  } else if (identity(result)) {
    // A second data identity must not be ignored when accepting a direct body.
    if (Object.hasOwn(result, "data")) throw invalid();
    data = result; described = result;
  } else {
    if ((result.code !== 0 && result.code !== "0") || !Object.hasOwn(result, "data") || !object(result.data)) throw invalid();
    data = result.data; described = data;
  }
  if (failed(data) || validateOfficialResponse(document.response_schema, described)
    || object(data.data) && identity(data.data)) throw invalid();
  const kind = mimeType.split("/")[0];
  if (!Object.hasOwn(data, "material_id") || !positive(data.material_id) || data.material_id !== materialId
    || !Object.hasOwn(data, "material_type") || ![kind, `ai_${kind}`].includes(data.material_type)) throw invalid();
  return data;
}

/** Create still receives material_id alone. Never forward metadata, copy CDN
 * URLs, invent SourceInfo, or infer identity/type from a filename. */
export function resolveOfficialUploadedMaterial(document: JsonObject, result: JsonObject, materialId: number, mimeType: string): JsonObject {
  resolveOfficialMaterialDetail(document, result, materialId, mimeType);
  return { material_id: materialId };
}
