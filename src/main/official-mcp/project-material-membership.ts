import { AppError } from "../../core/errors";
import { officialRequestProperties, validateOfficialRequest } from "./request-contract";
import { inspectOfficialMaterialPageProtocol, officialMaterialPageSize, readOfficialMaterialPage } from "./material-list-protocol";
import type { JsonObject } from "./transport";

const object = (value: unknown): value is JsonObject => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const failed = (value: JsonObject) => value.code !== undefined && value.code !== 0 && value.code !== "0"
  || value.success === false || ["fail", "failed", "error"].includes(String(value.status).toLowerCase());
const scopeError = () => new AppError("RESULT_HISTORY_SCOPE", "未在当前项目确认这项素材，请刷新结果库后重试；原草稿保留");
const contractError = () => new AppError("RESULT_HISTORY_CONTRACT", "官方素材定位查询契约已变化，未猜测原记录");

/** material_id is currently not an exact filter on every official deployment.
 * Prove membership by the exact ID IN the project-scoped response, not by the
 * number of rows. Prefer the documented around-ID window so old assets need
 * no whole-library sync. Where targeting is no longer declared, use only the
 * recognized numbered-page contract. Both bounded read-only paths yield to
 * generation through the caller's per-request background read lease. */
export async function findOfficialProjectMaterial(input: {
  document: JsonObject;
  projectId: string;
  materialId: number;
  mediaKind: "image" | "video";
  query(body: JsonObject): Promise<JsonObject>;
  assertCurrent(): void;
}): Promise<JsonObject> {
  const { document, projectId, materialId, mediaKind, query, assertCurrent } = input;
  const properties = officialRequestProperties(document.request_schema);
  if (document.api_code !== "material_list" || document.operation !== "query" || !properties?.project_id
    || !Number.isSafeInteger(materialId) || materialId <= 0) throw contractError();
  if (!properties.around_material_id && !properties.material_id) {
    const protocol = inspectOfficialMaterialPageProtocol(document);
    if (!protocol) throw contractError();
    const base = { project_id: projectId, material_type: mediaKind };
    const size = officialMaterialPageSize(document, { ...base, page: 1 });
    if (size === null) throw contractError();
    const seen = new Set<number>();
    // Page ordering is not declared by the current API. Walk forward only;
    // neither an ID below the target nor a name/URL is evidence of absence.
    for (let page = 1; page <= 100; page++) {
      const body = { ...base, page, page_size: size };
      if (validateOfficialRequest(document.request_schema, body)) throw contractError();
      assertCurrent();
      const response = await query(body);
      assertCurrent();
      const current = readOfficialMaterialPage(protocol, response, { page, pageSize: size });
      if (current.projectId !== undefined && current.projectId !== projectId) throw scopeError();
      let member: JsonObject | undefined;
      for (const item of current.items) {
        if (!object(item) || !Number.isSafeInteger(item.material_id) || item.material_id <= 0 || seen.has(item.material_id)
          || ![mediaKind, `ai_${mediaKind}`].includes(item.material_type)
          || item.project_id != null && item.project_id !== projectId) throw scopeError();
        seen.add(item.material_id);
        if (item.material_id === materialId) member = item;
      }
      // Validate the entire page before trusting even an exact target row.
      if (member) return member;
      if (!current.hasMore) throw new AppError("RESULT_HISTORY_SCOPE", "已读取当前项目素材列表，未找到这项素材；请刷新结果库后重试，原草稿保留");
    }
    throw new AppError("RESULT_HISTORY_LOOKUP_LIMIT", "本次素材定位已达100页查询上限，尚未确认这项素材；请刷新结果库后重试，原草稿保留");
  }
  const base = { project_id: projectId, material_type: mediaKind, page_index: 1,
    ...(properties.sortBy && properties.sortOrder ? { sortBy: "material_id", sortOrder: "desc" } : {}) };
  const position = properties.around_material_id ? { around_material_id: materialId } : { material_id: materialId };
  const size = Array.from({ length: 41 }, (_, i) => i + 10)
    .find(page_size => !validateOfficialRequest(document.request_schema, { ...base, ...position, page_size }));
  if (!size) throw contractError();
  let cursor: number | undefined;
  const seen = new Set<number>();
  for (let page = 0; page < 100; page++) {
    const body = { ...base, ...(cursor === undefined ? position : { after_material_id: cursor }), page_size: size };
    if (validateOfficialRequest(document.request_schema, body)) throw contractError();
    assertCurrent();
    const response = await query(body);
    assertCurrent();
    if (!object(response) || failed(response) || !object(response.data) || failed(response.data)) throw scopeError();
    const data = response.data;
    if (data.project_id != null && data.project_id !== projectId
      || !Array.isArray(data.items) || data.items.length > size) throw scopeError();
    let member: JsonObject | undefined, previous: number | undefined;
    let descending = true;
    for (const item of data.items) {
      if (!object(item) || !Number.isSafeInteger(item.material_id) || item.material_id <= 0 || seen.has(item.material_id)
        || ![mediaKind, `ai_${mediaKind}`].includes(item.material_type)
        || item.project_id != null && item.project_id !== projectId
        || cursor !== undefined && item.material_id >= cursor) throw scopeError();
      seen.add(item.material_id);
      if (previous !== undefined && item.material_id >= previous) descending = false;
      previous = item.material_id;
      if (item.material_id === materialId) member = item;
    }
    if (member) return member;
    // Do not infer membership from names, CDN URLs or the first unrelated row.
    // Only a documented, strictly progressing cursor may extend this lookup.
    if (!data.items.length || data.has_more_after !== true || !properties.after_material_id
      || !properties.sortBy || !properties.sortOrder || !descending || previous! < materialId) throw scopeError();
    cursor = previous;
  }
  throw new AppError("RESULT_HISTORY_LOOKUP_LIMIT", "本次素材定位已达查询上限，请刷新结果库后重试；原草稿保留");
}
