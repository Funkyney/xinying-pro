import { AppError } from "../../core/errors";
import { officialRequestProperties, validateOfficialRequest, validateOfficialResponse } from "./request-contract";
import type { OfficialContext } from "./plan";
import type { JsonObject } from "./transport";

export interface OfficialSessionMaterialMembership {
  mediaKind: "image" | "video";
  createdAt?: string;
  prompt?: string;
}

const object = (value: unknown): value is JsonObject => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const positive = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;
const failed = (value: JsonObject): boolean => value.success === false
  || value.code !== undefined && value.code !== 0 && value.code !== "0"
  || ["fail", "failed", "error"].includes(String(value.status).toLowerCase());
const MAX_PAGES = 5_000, MAX_ENTRIES = 100_000;
const fail = (reason: string, contract = false): never => {
  throw new AppError(contract ? "OFFICIAL_SESSION_MATERIAL_CONTRACT" : "OFFICIAL_SESSION_MATERIAL_INVALID",
    `当前会话产出素材无法完整核实（${reason}）；原结果和标记保留，未混入项目其他素材`, { reason });
};
const limit = (): never => {
  throw new AppError("OFFICIAL_SESSION_MATERIAL_LIMIT", "当前会话产出素材超过本次同步上限；原结果和标记保留，未截断覆盖");
};

/** Only the one declared non-null branch is inspected for field declarations.
 * All constraints, including nullable/composed ones, remain in the unchanged
 * document for complete request/response validation below. Ambiguous branches
 * are not merged to invent an admissible response shape. */
function nonNullSchema(value: unknown): JsonObject | null {
  if (!object(value)) return null;
  if (value.anyOf !== undefined) {
    if (!Array.isArray(value.anyOf)) return null;
    const branches = value.anyOf.filter((branch: unknown) => !object(branch) || branch.type !== "null");
    return branches.length === 1 ? nonNullSchema(branches[0]) : null;
  }
  return value;
}

function declaredProperties(value: unknown): JsonObject | null {
  const schema = nonNullSchema(value);
  return schema && object(schema.properties) ? schema.properties : null;
}

function declarationFailure(document: JsonObject): string | null {
  const request = officialRequestProperties(document.request_schema);
  if (document.api_code !== "t2v_session_task_query" || document.operation !== "query"
    || !request || !["project_id", "avp_session_id", "event_id", "only_show_success"].every(key => Object.hasOwn(request, key))) return "会话查询参数声明缺失";
  const root = declaredProperties(document.response_schema), data = root && declaredProperties(root.data);
  const records = data && nonNullSchema(data.grouped_records);
  const record = records && declaredProperties(records.items);
  if (!root?.code || !root.status || !data?.project_id || !data.avp_session_id || records?.type !== "array" || !record?.event_id
    || !data.has_more_before && !data.has_more) return "会话查询响应声明缺失";
  for (const field of ["txt2img_result", "img2video_result"]) {
    const details = record && declaredProperties(record[field]), ids = details && nonNullSchema(details.material_ids);
    if (!details?.base_task_status || !details.base_task_id || ids?.type !== "array" || ids.items?.type !== "integer") return "产出素材编号声明缺失";
  }
  return null;
}

/** A deprecated-but-still-declared QUERY is usable only for this explicit
 * read-side membership proof. It never enables creation or changes context.
 * IDs come solely from each successful result's documented material_ids;
 * result image positions, URLs and attachment IDs are not membership evidence. */
export async function readOfficialSessionMaterialMembership(input: {
  document: JsonObject;
  context: OfficialContext;
  query(body: JsonObject): Promise<JsonObject>;
  assertCurrent(): void;
}): Promise<Map<number, OfficialSessionMaterialMembership>> {
  const { document, context, query, assertCurrent } = input;
  assertCurrent();
  const contract = declarationFailure(document);
  if (contract) fail(contract, true);
  if (typeof context.project_id !== "string" || !context.project_id || typeof context.avp_session_id !== "string" || !context.avp_session_id) fail("会话范围缺失");
  const members = new Map<number, OfficialSessionMaterialMembership>(), seenEvents = new Set<number>();
  let cursor: number | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const body: JsonObject = { project_id: context.project_id, avp_session_id: context.avp_session_id, only_show_success: true,
      ...(cursor === undefined ? {} : { event_id: cursor }) };
    if (validateOfficialRequest(document.request_schema, body)) fail("会话查询参数不受当前接口支持", true);
    assertCurrent();
    const response = await query(body);
    assertCurrent();
    if (validateOfficialResponse(document.response_schema, response) || !object(response) || response.code !== 0 || response.status !== "success" || failed(response)
      || !object(response.data) || failed(response.data)) fail("会话查询状态或数据不完整");
    const data = response.data;
    if (data.project_id !== context.project_id || data.avp_session_id !== context.avp_session_id) fail("会话查询范围不一致");
    if (!Array.isArray(data.grouped_records)) fail("会话记录列表缺失");
    if (seenEvents.size + data.grouped_records.length > MAX_ENTRIES) limit();
    const before = data.has_more_before, legacy = data.has_more;
    if (typeof before !== "boolean" && typeof legacy !== "boolean"
      || typeof before === "boolean" && typeof legacy === "boolean" && before !== legacy) fail("会话分页标记不完整或冲突");
    const more = typeof before === "boolean" ? before : legacy;
    let first: number | undefined, previous: number | undefined;
    for (const record of data.grouped_records) {
      if (!object(record) || !positive(record.event_id) || seenEvents.has(record.event_id)
        || cursor !== undefined && record.event_id >= cursor || previous !== undefined && record.event_id <= previous) fail("会话事件编号重复或顺序异常");
      first ??= record.event_id; previous = record.event_id; seenEvents.add(record.event_id);
      const image = object(record.txt2img_result), video = object(record.img2video_result);
      if (image === video) fail("成功记录缺少唯一图片或视频产出");
      const details = image ? record.txt2img_result : record.img2video_result;
      if (details.base_task_status !== "SUCCESS" || record.task_status != null && record.task_status !== "SUCCESS"
        || !positive(details.base_task_id)) fail("成功记录任务状态或编号不完整");
      for (const snapshot of [record.task_create_parmas, details.input_params]) {
        if (snapshot != null && (!object(snapshot) || snapshot.project_id != null && snapshot.project_id !== context.project_id
          || snapshot.avp_session_id != null && snapshot.avp_session_id !== context.avp_session_id)) fail("原任务快照范围不一致");
      }
      const ids = details.material_ids;
      if (!Array.isArray(ids) || !ids.length || ids.some(id => !positive(id))) fail("成功产出缺少有效素材编号");
      if (members.size + ids.length > MAX_ENTRIES) limit();
      const createdAt = typeof details.create_time === "string" && Number.isFinite(Date.parse(details.create_time))
        ? new Date(details.create_time).toISOString() : undefined;
      const metadata: OfficialSessionMaterialMembership = { mediaKind: image ? "image" : "video",
        ...(createdAt ? { createdAt } : {}), ...(typeof details.prompt === "string" ? { prompt: details.prompt } : {}) };
      for (const id of ids) {
        if (members.has(id)) fail("成功产出素材编号重复");
        members.set(id, { ...metadata });
      }
    }
    if (!more) { assertCurrent(); return members; }
    if (first === undefined || cursor !== undefined && first >= cursor) fail("会话分页游标未向旧记录推进");
    cursor = first;
  }
  return limit();
}
