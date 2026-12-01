import { AppError } from "../../core/errors";
import type { OfficialTaskIdentity } from "../../shared/official-receipt";
import { officialEventUuid } from "../../shared/official-receipt";
import type { OfficialContext } from "./plan";
import { matchesOfficialIntent } from "./reconciliation";
import type { JsonObject } from "./transport";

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
export function verifyOfficialCreateReceipt(result: JsonObject, context: OfficialContext, ids: OfficialCreateIds, current: () => void): VerifiedOfficialCreateReceipt {
  current();
  if (!matchesOfficialIntent(ids, officialCreateIds(result))) throw unknown("官方任务编号在核对期间变化");
  return receipt(ids, context, [result, result.data, result.data.data], "create-response");
}

/** Recover only the exact ID returned to the original CREATE. Missing normalized
 * fields are not defaults or proof of fidelity; local immutable snapshots keep
 * the prompt/settings/order. Explicit contradictions still stop recovery. */
export function verifyOfficialTaskDetailReceipt(result: JsonObject, context: OfficialContext, ids: OfficialCreateIds,
  sentBody: JsonObject, current: () => void): VerifiedOfficialCreateReceipt {
  current();
  if (!succeeded(result) || !Array.isArray(result.data) || result.data.length !== 1
    || !object(result.data[0]) || result.data[0].task_id !== ids.taskId) throw unknown("官方未返回唯一的原任务详情");
  const task = result.data[0], snapshot = object(task.input_params) ? task.input_params : {};
  const states = ["NEW", "WAITING", "QUEUED", "PROCESSING", "RUNNING", "PENDING", "SUCCESS", "SUCCEEDED", "COMPLETED", "FAILED", "FAIL", "ERROR", "CANCELLED", "CANCELED"];
  if (!states.includes(String(task.status).toUpperCase())
    || ids.eventId !== undefined && task.event_id != null && task.event_id !== ids.eventId
    || ids.avpEventId !== undefined && task.avp_event_id != null && task.avp_event_id !== ids.avpEventId
    || Object.entries(sentBody).some(([key, value]) => !["project_id", "avp_session_id"].includes(key) && Object.hasOwn(snapshot, key) && !matchesOfficialIntent(value, snapshot[key]))) {
    throw unknown("原任务详情的编号、已返回参数或素材顺序与原提交矛盾");
  }
  return receipt(ids, context, [result, task, snapshot], "task-detail");
}
