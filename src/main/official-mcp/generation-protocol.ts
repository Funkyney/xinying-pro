import { AppError } from "../../core/errors";
import { inspectActiveGenerationReceiptEvidence, type ActiveGenerationReceiptEvidence } from "../../shared/active-generation-receipt-evidence";
import type { OfficialCreateIds, VerifiedOfficialCreateReceipt } from "./create-receipt";
import { officialInputMismatches } from "./create-receipt";
import type { OfficialContext, OfficialMaterial } from "./plan";
import { officialRequestProperties, preflightOfficialRequest, validateOfficialRequest, validateOfficialResponse } from "./request-contract";
import type { JsonObject } from "./transport";

export { safeActiveGenerationReceiptEvidence } from "../../shared/active-generation-receipt-evidence";
export type { ActiveGenerationReceiptEvidence } from "../../shared/active-generation-receipt-evidence";
export type GenerationProtocolContext = Pick<OfficialContext, "project_id" | "avp_session_id">;
export type SelectedGenerationProtocol = { apiCode: "generation_submit"; queryApiCode: "task_status_query"; body: JsonObject; modelVariant: string; reason?: undefined }
  | { apiCode: "t2v_session_task_create"; queryApiCode: "task_detail"; body: JsonObject; modelVariant: string; reason: string };
export interface ActiveGenerationReceiptExpected { body: JsonObject; modelVariant: string; context: GenerationProtocolContext }
export type VerifiedActiveGenerationReceipt = VerifiedOfficialCreateReceipt & { apiCode: "generation_submit"; modelVariant: string };
const object = (value: unknown): value is JsonObject => Boolean(value) && typeof value === "object" && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const positive = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;
const scopePart = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9_-]{1,512}$/.test(value) && value !== "uninitialized";
const modelPart = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 512
  && value === value.trim() && !/[\u0000-\u001f\u007f]/.test(value);
const invalid = () => new AppError("OFFICIAL_GENERATION_PROTOCOL_INVALID", "生成协议的冻结模型、项目或请求不一致；未选择接口、上传或提交");
const unknown = () => new AppError("OFFICIAL_SUBMISSION_UNKNOWN", "新官方生成接口未返回与冻结模型和项目一致的有效回执；保留原提交待核对，未改走旧接口或再次生成");
const mismatch = () => new AppError("OFFICIAL_TASK_MISMATCH", "新官方任务查询与原回执、项目或已返回输入不一致；原回执保留，未重提生成");
function assertContext(context: GenerationProtocolContext, variant: string, body: JsonObject, active: boolean): void {
  if (!object(context) || !scopePart(context.project_id) || !scopePart(context.avp_session_id) || !modelPart(variant)
    || validateOfficialRequest({ type: "object" }, body) || body[active ? "model" : "model_variant"] !== variant
    || Object.hasOwn(body, active ? "model_variant" : "model")
    || Object.hasOwn(body, "project_id") && body.project_id !== context.project_id
    || Object.hasOwn(body, "avp_session_id") && body.avp_session_id != null && body.avp_session_id !== context.avp_session_id
    || active && body.project_id !== context.project_id) throw invalid();
}
/** Pure, pre-dispatch route selection. The only rename is model_variant →
 * model; every other field/value survives untouched. A legacy result means
 * choose legacy BEFORE sending, never retry it after an active failure. */
export function selectGenerationProtocol(input: { legacyBody: JsonObject; modelVariant: string; activeSubmitDocument: JsonObject | null | undefined;
  context: GenerationProtocolContext; materials?: readonly OfficialMaterial[] }): SelectedGenerationProtocol {
  assertContext(input.context, input.modelVariant, input.legacyBody, false);
  const legacy = (reason: string): SelectedGenerationProtocol => ({ apiCode: "t2v_session_task_create", queryApiCode: "task_detail",
    body: structuredClone(input.legacyBody), modelVariant: input.modelVariant, reason });
  const document = input.activeSubmitDocument;
  if (!object(document) || document.api_code !== "generation_submit" || document.operation !== "create" || document.status !== "active") {
    return legacy("新官方提交接口尚无已确认的 active create 声明；保留原请求，仅可选择原协议");
  }
  const schema = document.request_schema;
  if (!object(schema) || schema.type !== "object" || schema.additionalProperties !== false || !object(schema.properties)) {
    return legacy("新官方接口没有可完整核对的封闭请求声明；未假定额外字段会生效");
  }
  const properties = officialRequestProperties(schema);
  if (!properties || !Object.hasOwn(properties, "model") || Object.hasOwn(properties, "model_variant")) {
    return legacy("新官方模型字段声明不能等价确认；未猜测别名或默认值");
  }
  const body = Object.fromEntries(Object.entries(input.legacyBody).map(([key, value]) => [key === "model_variant" ? "model" : key, structuredClone(value)]));
  if (Object.keys(body).some(key => !Object.hasOwn(properties, key))) {
    return legacy("新官方接口不能等价表达原请求的全部字段；未删除审核、工具或生成控制项");
  }
  const failure = input.materials?.length ? preflightOfficialRequest(schema, body, [...input.materials]) : validateOfficialRequest(schema, body);
  if (failure) return legacy("原请求的字段或素材不能通过新官方完整契约；未改值、补默认值或删除字段");
  assertContext(input.context, input.modelVariant, body, true);
  return { apiCode: "generation_submit", queryApiCode: "task_status_query", body, modelVariant: input.modelVariant };
}
export function inspectActiveGenerationReceipt(response: unknown, expected?: ActiveGenerationReceiptExpected): ActiveGenerationReceiptEvidence {
  return inspectActiveGenerationReceiptEvidence(response, expected ? { projectId: expected.context.project_id, modelVariant: expected.modelVariant } : undefined);
}
function clearEnvelope(value: unknown): boolean {
  return object(value) && (!Object.hasOwn(value, "code") || typeof value.code === "number" && Number.isSafeInteger(value.code) && value.code === 0)
    && (!Object.hasOwn(value, "success") || value.success === true)
    && (!Object.hasOwn(value, "status") || typeof value.status === "string" && !["error", "fail", "failed", "failure"].includes(value.status.toLowerCase()));
}
function matchingRows(rows: JsonObject[], expected: ActiveGenerationReceiptExpected): boolean {
  return rows.every(row => (!Object.hasOwn(row, "project_id") || row.project_id === expected.context.project_id)
    && (!Object.hasOwn(row, "model") || row.model === expected.modelVariant)
    && (!Object.hasOwn(row, "model_variant") || row.model_variant === expected.modelVariant)
    && (!Object.hasOwn(row, "avp_session_id") || row.avp_session_id == null || row.avp_session_id === expected.context.avp_session_id));
}
function explicitInput(value: unknown, expected: ActiveGenerationReceiptExpected): boolean {
  return value == null || object(value) && matchingRows([value], expected) && officialInputMismatches(value, expected.body).length === 0;
}
function receipt(ids: OfficialCreateIds, expected: ActiveGenerationReceiptExpected, targetVerification: VerifiedActiveGenerationReceipt["targetVerification"]): VerifiedActiveGenerationReceipt {
  return { taskId: ids.taskId, ...(ids.eventId !== undefined ? { eventId: ids.eventId } : {}), projectId: expected.context.project_id,
    contextSessionId: expected.context.avp_session_id, conversationScope: "pro-local", targetVerification,
    apiCode: "generation_submit", modelVariant: expected.modelVariant };
}
/** This parser is only for an attempt durably tagged generation_submit. It
 * never reads legacy identifiers or repairs a previously unknown old attempt. */
export function parseActiveGenerationReceipt(response: unknown, expected: ActiveGenerationReceiptExpected): VerifiedActiveGenerationReceipt {
  assertContext(expected.context, expected.modelVariant, expected.body, true);
  if (!clearEnvelope(response) || !object(response) || !Object.hasOwn(response, "data") || !object(response.data) || !clearEnvelope(response.data)) throw unknown();
  const data = response.data;
  if (!Object.hasOwn(data, "task_id") || !positive(data.task_id) || !Object.hasOwn(data, "project_id") || data.project_id !== expected.context.project_id
    || !Object.hasOwn(data, "model") || data.model !== expected.modelVariant || !matchingRows([response, data], expected)
    || Object.hasOwn(data, "event_id") && !positive(data.event_id)
    || !explicitInput(data.input_params, expected)) throw unknown();
  return receipt({ taskId: data.task_id, ...(Object.hasOwn(data, "event_id") ? { eventId: data.event_id } : {}) }, expected, "create-response");
}
/** Identity only, not active status interpretation. Result consumers MUST use
 * readActiveGenerationTaskResult before the legacy result parser, because the
 * active contract reserves only exact SUCCESS / FAIL as terminal states. */
export function verifyActiveGenerationTaskReceipt(response: unknown, expected: ActiveGenerationReceiptExpected & { ids: OfficialCreateIds }): VerifiedActiveGenerationReceipt {
  assertContext(expected.context, expected.modelVariant, expected.body, true);
  if (!positive(expected.ids.taskId) || expected.ids.eventId !== undefined && !positive(expected.ids.eventId)
    || expected.ids.avpEventId !== undefined || !clearEnvelope(response) || !object(response) || !Object.hasOwn(response, "data")
    || validateOfficialResponse({ type: "object" }, response)
    || !Array.isArray(response.data) || response.data.length !== 1 || !object(response.data[0])) throw mismatch();
  const task = response.data[0];
  if (task.task_id !== expected.ids.taskId || typeof task.status !== "string" || !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(task.status)
    || !matchingRows([response, task], expected) || !explicitInput(task.input_params, expected)
    || task.event_id != null && (!positive(task.event_id) || expected.ids.eventId !== undefined && task.event_id !== expected.ids.eventId)) throw mismatch();
  return receipt(expected.ids, expected, "task-detail");
}
/** Keep exact IDs, echoes and artifacts. The sole normalization is the active
 * contract's explicit rule: every non-SUCCESS/non-FAIL state is still running.
 * No legacy completion/failure aliases can manufacture a terminal result. */
export function readActiveGenerationTaskResult(response: unknown, expected: ActiveGenerationReceiptExpected & { ids: OfficialCreateIds }): {
  receipt: VerifiedActiveGenerationReceipt; result: JsonObject;
} {
  const verified = verifyActiveGenerationTaskReceipt(response, expected), result = structuredClone(response) as JsonObject;
  const task = result.data[0];
  if (task.status !== "SUCCESS" && task.status !== "FAIL") task.status = "RUNNING";
  return { receipt: verified, result };
}
