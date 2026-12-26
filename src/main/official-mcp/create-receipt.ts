import { AppError } from "../../core/errors";
import type { OfficialTaskIdentity } from "../../shared/official-receipt";
import { officialEventUuid } from "../../shared/official-receipt";
import type { OfficialContext } from "./plan";
import { matchesOfficialIntent } from "./reconciliation";
import type { JsonObject } from "./transport";
import type { OfficialInputMismatch } from "../../shared/official-receipt-inspection";
import { isExactOfficialAspectDimensions } from "../../shared/official-aspect";
import { isExactOfficialResolutionCaseVariant } from "../../shared/official-resolution";

export { officialEventUuid } from "../../shared/official-receipt";
export type OfficialCreateIds = { taskId: number; eventId?: number; avpEventId?: string };
export type VerifiedOfficialCreateReceipt = OfficialTaskIdentity & {
  conversationScope: "pro-local"; contextSessionId: string;
  targetVerification: "create-response" | "task-detail";
};
const object = (value: unknown): value is JsonObject => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const positive = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;
const unknown = (detail: string) => new AppError("OFFICIAL_SUBMISSION_UNKNOWN", `${detail}；保留原提交与返回编号待核对，未再次上传、生成或切换会话`);
const succeeded = (result: JsonObject) => !(result.code !== undefined && result.code !== 0 && result.code !== "0"
  || result.success === false || ["error", "fail", "failed"].includes(String(result.status).toLowerCase()));

/** Safe evidence must survive even a malformed response. No arbitrary upstream
 * text, media URLs or credentials are persisted here. Rejections are durable so
 * a later read cannot accidentally accept a contradictory create response. */
export function officialReturnedIdEvidence(result: JsonObject): JsonObject {
  if (!object(result) || !object(result.data)) return {};
  const event = result.data, task = Object.hasOwn(event, "data") && object(event.data) ? event.data : {};
  const evidence: JsonObject = {};
  if (Object.hasOwn(task, "base_task_id") && positive(task.base_task_id)) evidence.taskId = task.base_task_id;
  if (Object.hasOwn(event, "id") && positive(event.id)) evidence.eventId = event.id;
  if (Object.hasOwn(event, "avp_event_id")) {
    if (officialEventUuid(event.avp_event_id)) evidence.avpEventId = event.avp_event_id;
    else if (positive(event.avp_event_id)) evidence.legacyAvpEventId = event.avp_event_id;
  }
  if (!succeeded(result)) evidence.rejected = true;
  if ([event.id, event.avp_event_id].some(value => value != null && !positive(value) && !officialEventUuid(value))
    || event.id != null && !positive(event.id)
    || positive(event.id) && positive(event.avp_event_id) && event.id !== event.avp_event_id) evidence.invalidEventIds = true;
  return evidence;
}

/** A real task number is the primary receipt. Modern MCP creates legitimately
 * return id:null and no avp_event_id. Optional event IDs are never fabricated. */
export function officialCreateIds(result: JsonObject): OfficialCreateIds {
  if (!object(result) || !succeeded(result) || !Object.hasOwn(result, "data") || !object(result.data)
    || !Object.hasOwn(result.data, "data") || !object(result.data.data)
    || !Object.hasOwn(result.data.data, "base_task_id")) throw unknown("官方返回未包含有效任务回执");
  const event = result.data, taskId = event.data.base_task_id;
  const id = Object.hasOwn(event, "id") ? event.id : undefined, avpId = Object.hasOwn(event, "avp_event_id") ? event.avp_event_id : undefined;
  const eventIds = [id, officialEventUuid(avpId) ? undefined : avpId].filter(value => value != null);
  const eventId = eventIds[0], avpEventId = officialEventUuid(avpId) ? avpId : undefined;
  if (!positive(taskId) || eventIds.some(value => !positive(value) || value !== eventId)) throw unknown("官方返回的任务或事件编号无效／冲突");
  return { taskId, ...(eventId !== undefined ? { eventId } : {}), ...(avpEventId ? { avpEventId } : {}) };
}

function receipt(ids: OfficialCreateIds, context: OfficialContext, rows: JsonObject[], verification: VerifiedOfficialCreateReceipt["targetVerification"]): VerifiedOfficialCreateReceipt {
  if (rows.some(row => Object.hasOwn(row, "project_id") && row.project_id !== context.project_id)) throw unknown("官方返回的任务项目与批准目标不一致");
  const sessions = rows.filter(row => row.avp_session_id != null).map(row => row.avp_session_id);
  if (sessions.some(value => typeof value !== "string" || !/^[A-Za-z0-9_-]{1,512}$/.test(value) || value !== sessions[0])) throw unknown("官方返回的可选网页会话编号无效／冲突");
  return { ...ids, projectId: context.project_id, contextSessionId: context.avp_session_id,
    conversationScope: "pro-local", ...(sessions.length ? { sessionId: sessions[0] } : {}), targetVerification: verification };
}

/** The response to our durable CREATE identifies the task; task_detail is not
 * a request echo and web conversation history is not an acceptance gate. */
export function verifyOfficialCreateReceipt(result: JsonObject, context: OfficialContext, ids: OfficialCreateIds, current: () => void, sentBody: JsonObject): VerifiedOfficialCreateReceipt {
  current();
  if (!matchesOfficialIntent(ids, officialCreateIds(result))) throw unknown("官方任务编号在核对期间变化");
  const task = result.data.data, input = explicitInput(task.task_data?.input_params, sentBody);
  return receipt(ids, context, [result, result.data, task, input], "create-response");
}

/** Normalized input is not a full request echo. Missing fields stay unknown;
 * explicitly returned same-name fields must nevertheless match every sent
 * value, primitive type and array position. Aspect permits exact ratio-
 * equivalent pixel dimensions; resolution permits only unit-letter case.
 * Do not search nested metadata for a convenient match or infer defaults. */
const inputLabels: Record<string, string> = {
  prompt: "提示词", model_variant: "模型", aspect: "画面比例", resolution: "分辨率", duration: "时长",
  image: "参考图片顺序", video: "参考视频顺序", audio: "参考音频顺序", document: "参考文档顺序",
  firstFrame: "首帧", lastFrame: "尾帧", image_generation_numbers: "图片数量", generateAudio: "声音",
};
function valueSummary(field: string, value: unknown): string {
  if (value === null) return "null（未提供值）";
  if (value === undefined) return "未返回";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "无效数值";
  // Only bounded dimension enums can be shown verbatim. Never persist prompts,
  // arbitrary upstream strings, material metadata, URLs, or credentials here.
  if (["aspect", "resolution"].includes(field) && typeof value === "string"
    && /^(?:\d{1,5}[x×:]\d{1,5}|\d{1,2}(?:\.\d)?[kK]|\d{3,4}[pP]|auto)$/.test(value)) return value;
  if (typeof value === "string") return `文本（${value.length} 字符）`;
  if (Array.isArray(value)) return `列表（${value.length} 项）`;
  return typeof value === "object" ? "对象" : "无效类型";
}
/** Field-level diagnostic only: all but the documented aspect/unit-case
 * normalizations stay strict. Normalized input
 * is not an exact echo; do not silently turn null, reordered media, a different
 * prompt/model/ratio, or a primitive-type change into proof of acceptance. */
export function officialInputMismatches(value: unknown, sentBody: JsonObject): OfficialInputMismatch[] {
  if (!object(value)) return [];
  return Object.entries(sentBody).filter(([key, expected]) => !["project_id", "avp_session_id"].includes(key)
    && Object.hasOwn(value, key) && !matchesOfficialIntent(expected, value[key])
    && !(key === "aspect" && isExactOfficialAspectDimensions(expected, value[key]))
    && !(key === "resolution" && isExactOfficialResolutionCaseVariant(expected, value[key]))).slice(0, 50)
    .map(([key, expected]) => ({ field: /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key) ? key : "parameter",
      label: inputLabels[key] ?? "生成参数", expected: valueSummary(key, expected), returned: valueSummary(key, value[key]) }));
}
function explicitInput(value: unknown, sentBody: JsonObject): JsonObject {
  if (value != null && !object(value)) throw unknown("官方任务的输入回显格式无效");
  const input = value ?? {};
  const mismatches = officialInputMismatches(input, sentBody);
  if (mismatches.length) {
    throw unknown(`官方回显与原提交不一致：${mismatches.map(item => `${item.label}（${item.field}）`).join("、")}`);
  }
  return input;
}

/** Recover only the exact ID returned to the original CREATE. Missing normalized
 * fields are not defaults or proof of fidelity; local immutable snapshots keep
 * the prompt/settings/order. Explicit contradictions still stop recovery. */
export function verifyOfficialTaskDetailReceipt(result: JsonObject, context: OfficialContext, ids: OfficialCreateIds,
  sentBody: JsonObject, current: () => void): VerifiedOfficialCreateReceipt {
  current();
  if (!succeeded(result) || !Array.isArray(result.data) || result.data.length !== 1
    || !object(result.data[0]) || result.data[0].task_id !== ids.taskId) throw unknown("官方未返回唯一的原任务详情");
  const task = result.data[0], snapshot = explicitInput(task.input_params, sentBody);
  const states = ["NEW", "WAITING", "QUEUED", "PROCESSING", "RUNNING", "PENDING", "SUCCESS", "SUCCEEDED", "COMPLETED", "FAILED", "FAIL", "ERROR", "CANCELLED", "CANCELED"];
  if (!states.includes(String(task.status).toUpperCase())
    || ids.eventId !== undefined && task.event_id != null && task.event_id !== ids.eventId
    || ids.avpEventId !== undefined && task.avp_event_id != null && task.avp_event_id !== ids.avpEventId) {
    throw unknown("原任务详情的编号、已返回参数或素材顺序与原提交矛盾");
  }
  return receipt(ids, context, [result, task, snapshot], "task-detail");
}
