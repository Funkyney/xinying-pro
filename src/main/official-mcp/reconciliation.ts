import { createHash, randomUUID } from "node:crypto";
import type { XinyingService } from "../../core/service";
import { AppError } from "../../core/errors";
import type { Job } from "../../shared/contracts";
import type { OfficialSubmissionCandidate, OfficialSubmissionCandidatePage } from "../../shared/generation-reconciliation";
import type { OfficialContext } from "./plan";
import type { JsonObject } from "./transport";

type Api = (code: string, body: JsonObject, context: OfficialContext) => Promise<JsonObject>;
const positive = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;
const object = (value: unknown): value is JsonObject => Boolean(value && typeof value === "object" && !Array.isArray(value));
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const states = new Set(["NEW", "WAITING", "QUEUED", "PROCESSING", "RUNNING", "SUCCESS", "SUCCEEDED", "COMPLETED", "FAIL", "FAILED", "ERROR", "CANCELLED", "CANCELED"]);

/** Compare EVERY sent field, preserving array length/order and primitive types.
 * Server-added presentation metadata is irrelevant, but missing/changed input
 * is never inferred from a similar prompt, filename, default or timestamp. */
export function matchesOfficialIntent(expected: unknown, actual: unknown): boolean {
  if (Array.isArray(expected)) return Array.isArray(actual) && expected.length === actual.length && expected.every((item, index) => matchesOfficialIntent(item, actual[index]));
  if (object(expected)) return object(actual) && Object.entries(expected).every(([key, value]) => Object.hasOwn(actual, key) && matchesOfficialIntent(value, actual[key]));
  return expected === actual;
}

export class OfficialSubmissionReconciler {
  private readonly choices = new Map<string, { jobId: string; attempt: string; actor: string; contextRef: string; eventId: number; taskId: number; at: number; candidate: OfficialSubmissionCandidate }>();
  constructor(private readonly core: XinyingService) {}
  clear(): void { this.choices.clear(); }
  describe(jobId: string, selectionId: string): OfficialSubmissionCandidate {
    const choice = this.choices.get(selectionId), job = this.core.getJob(jobId);
    if (!choice || choice.jobId !== jobId || choice.attempt !== hash(job.parameters.officialAttempt) || Date.now() - choice.at > 5 * 60_000 || job.parameters.officialReceipt) throw new AppError("OFFICIAL_RECONCILE_STALE", "候选选择已失效，请重新查询原任务");
    return { ...choice.candidate };
  }
  private original(jobId: string, context: OfficialContext, actor: string): Job {
    const job = this.core.getJob(jobId), attempt = job.parameters.officialAttempt as JsonObject | undefined;
    if (job.kind !== "generation" || job.parameters.executionEngine !== "official-mcp" || !object(attempt) || job.parameters.officialReceipt) throw new AppError("OFFICIAL_RECONCILE_NOT_UNKNOWN", "此任务不是待核对的官方提交，未更改已有回执");
    if (attempt.receiptRejected) throw new AppError("OFFICIAL_RECONCILE_MISMATCH", "原创建回执存在矛盾，只能按原任务号只读诊断，不能用后来的会话记录消除原证据");
    if (job.status === "submitting") throw new AppError("OFFICIAL_RECONCILE_IN_FLIGHT", "原提交仍在执行，请等待原请求结束后再核对");
    if (attempt.projectId !== context.project_id || attempt.sessionId !== context.avp_session_id || attempt.actor && attempt.actor !== actor) throw new AppError("OFFICIAL_CONTEXT_MISMATCH", "当前官方账号、项目或会话与原提交不一致；未切换工作区或查询其他任务");
    let target: URL;
    try { target = new URL(String(job.parameters.platformUrl)); } catch { throw new AppError("OFFICIAL_CONTEXT_MISMATCH", "原任务目标无效"); }
    if (target.searchParams.get("projectId") !== context.project_id || target.searchParams.get("sessionId") !== context.avp_session_id) throw new AppError("OFFICIAL_CONTEXT_MISMATCH", "原任务快照与提交意图的项目或会话不一致");
    return job;
  }
  private async records(context: OfficialContext, body: JsonObject, api: Api): Promise<JsonObject> {
    const result = await api("t2v_session_task_query", { project_id: context.project_id, avp_session_id: context.avp_session_id, ...body }, context);
    const data = result.data;
    if (result.code !== undefined && result.code !== 0 || result.status === "fail" || !object(data) || data.project_id !== context.project_id || data.avp_session_id !== context.avp_session_id || !Array.isArray(data.grouped_records) || data.grouped_records.length > 100) throw new AppError("OFFICIAL_RECONCILE_INVALID", "官方未返回可核对的原项目／会话记录；空结果不代表未提交");
    const ids = new Set<number>();
    for (const row of data.grouped_records) {
      if (!object(row) || !positive(row.event_id) || ids.has(row.event_id)) throw new AppError("OFFICIAL_RECONCILE_INVALID", "官方事件编号缺失或冲突，未关联回执");
      ids.add(row.event_id);
    }
    return data;
  }
  private candidate(job: Job, row: JsonObject): Omit<OfficialSubmissionCandidate, "selectionId"> | null {
    const video = row.img2video_result, image = row.txt2img_result;
    if (Boolean(video) === Boolean(image)) return null;
    const task = video || image;
    if (!object(task) || !positive(task.base_task_id)) return null;
    const attempt = job.parameters.officialAttempt as JsonObject;
    const status = String(row.task_status ?? task.base_task_status ?? "").toUpperCase();
    const snapshot = row.task_create_parmas;
    const known = object(attempt.body) && typeof attempt.body.model_variant === "string";
    const scopeMatches = object(snapshot) && (!snapshot.project_id || snapshot.project_id === attempt.projectId) && (!snapshot.avp_session_id || snapshot.avp_session_id === attempt.sessionId);
    const consistent = !row.task_status || !task.base_task_status || row.task_status === task.base_task_status;
    const matched = known && scopeMatches && matchesOfficialIntent(attempt.body, snapshot) && states.has(status) && consistent;
    const linked = this.core.database.db.prepare("SELECT id FROM jobs WHERE id <> ? AND (platform_task_id = ? OR (json_extract(parameters_json, '$.officialReceipt.taskId') = ? AND json_extract(parameters_json, '$.officialReceipt.projectId') = ?)) LIMIT 1")
      .get(job.id, `official:${task.base_task_id}`, task.base_task_id, attempt.projectId);
    return { eventId: row.event_id, taskId: task.base_task_id, status, prompt: String(snapshot?.prompt ?? task.prompt ?? "").slice(0, 100_000),
      modelVariant: String(snapshot?.model_variant ?? task.model ?? "").slice(0, 500), createdAt: typeof task.create_time === "string" ? task.create_time.slice(0, 100) : null,
      matchesIntent: matched && !linked,
      reason: linked ? "此官方任务已关联其他本地条目，不能重复计入本批次" : !known ? "旧提交没有完整请求快照，无法验证全部参数；请在官网核对，不自动认领" : matched ? "提示词、已发送参数及素材编号／顺序全部匹配；仍需你确认这是原任务" : "参数、素材顺序或状态不能与原请求完整匹配，不能关联" };
  }
  async list(jobId: string, cursor: number | undefined, context: OfficialContext, actor: string, api: Api, guard: () => void): Promise<OfficialSubmissionCandidatePage> {
    if (cursor !== undefined && !positive(cursor)) throw new AppError("OFFICIAL_RECONCILE_CURSOR", "查询游标无效");
    guard(); const job = this.original(jobId, context, actor), fingerprint = hash(job.parameters.officialAttempt);
    const data = await this.records(context, cursor === undefined ? {} : { event_id: cursor }, api);
    guard(); const current = this.original(jobId, context, actor);
    if (hash(current.parameters.officialAttempt) !== fingerprint) throw new AppError("OFFICIAL_RECONCILE_STALE", "查询期间原提交已变化，请重新核对");
    const candidates: OfficialSubmissionCandidate[] = [];
    for (const row of data.grouped_records) {
      const candidate = this.candidate(current, row); if (!candidate) continue;
      const selectionId = randomUUID();
      if (candidate.matchesIntent) this.choices.set(selectionId, { jobId, actor, contextRef: context.context_ref, attempt: fingerprint, eventId: candidate.eventId, taskId: candidate.taskId, at: Date.now(), candidate: { ...candidate, selectionId } });
      candidates.push({ ...candidate, selectionId });
    }
    while (this.choices.size > 200) this.choices.delete(this.choices.keys().next().value!);
    const first = data.grouped_records.length ? Math.min(...data.grouped_records.map((row: JsonObject) => row.event_id)) : null;
    const more = data.has_more_before ?? data.has_more;
    if (more === true && (!first || cursor !== undefined && first >= cursor)) throw new AppError("OFFICIAL_RECONCILE_INVALID", "官方翻页游标未前进，未重复读取");
    return { jobId, candidates, nextCursor: more === true ? first : null, checkedAt: new Date().toISOString(),
      message: "仅查询原官方会话，不上传、不生成、不收费。没有匹配记录不等于未提交；不会据此自动重提。" };
  }
  async bind(jobId: string, selectionId: string, context: OfficialContext, actor: string, api: Api, guard: () => void): Promise<Job> {
    guard(); const job = this.original(jobId, context, actor), choice = this.choices.get(selectionId);
    if (!choice || choice.jobId !== jobId || choice.actor !== actor || choice.contextRef !== context.context_ref || choice.attempt !== hash(job.parameters.officialAttempt) || Date.now() - choice.at > 5 * 60_000) throw new AppError("OFFICIAL_RECONCILE_STALE", "候选选择已失效，请重新查询原任务，未关联其他回执");
    const data = await this.records(context, { check_event_ids: String(choice.eventId) }, api);
    guard(); const current = this.original(jobId, context, actor);
    if (choice.attempt !== hash(current.parameters.officialAttempt)) throw new AppError("OFFICIAL_RECONCILE_STALE", "确认期间原提交已变化");
    const row = data.grouped_records.find((item: JsonObject) => item.event_id === choice.eventId), candidate = row && this.candidate(current, row);
    if (!candidate?.matchesIntent || candidate.taskId !== choice.taskId) throw new AppError("OFFICIAL_RECONCILE_MISMATCH", "官方回读未确认同一任务和完整请求参数，未关联");
    const failed = ["FAIL", "FAILED", "ERROR", "CANCELLED", "CANCELED"].includes(candidate.status);
    const receipt = { taskId: choice.taskId, eventId: choice.eventId, projectId: context.project_id, sessionId: context.avp_session_id };
    const result = this.core.database.transaction(() => {
      const value = this.core.recordJobExecutionState(jobId, { officialReceipt: receipt, officialAttempt: { ...(current.parameters.officialAttempt as JsonObject), contextRef: context.context_ref, state: "accepted", reconciledAt: new Date().toISOString(), remoteStatus: candidate.status } }, {
        status: failed ? "failed" : "running", platformTaskId: `official:${choice.taskId}`, platformExecutionId: String(choice.taskId), automationStage: failed ? "failed" : "submitted",
        recoveryState: "none", nextRetryAt: null, requiresHumanReason: null, errorCode: failed ? "PLATFORM_TASK_FAILED" : null,
        errorMessage: failed ? "已核对到原提交；官方任务已失败或取消，未生成替代任务" : null,
        progressLabel: failed ? "原提交已确认，官方生成失败／取消" : "已从原官方会话找回提交回执", lastCheckedAt: new Date().toISOString(),
      });
      this.core.addJobEvent(jobId, "info", "OFFICIAL_RECEIPT_RECONCILED", "用户确认并经官方回读关联原任务；没有上传、重提或创建付费任务", { eventId: choice.eventId, taskId: choice.taskId });
      return value;
    });
    this.choices.delete(selectionId); return result;
  }
}
