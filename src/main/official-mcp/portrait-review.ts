import { AppError } from "../../core/errors";
import type { Job } from "../../shared/contracts";
import { parseOfficialPortraitRecord, type OfficialPortraitRecord } from "./portrait-library";
import { validateOfficialRequest, validateOfficialResponse } from "./request-contract";
import type { JsonObject } from "./transport";

const object = (v: unknown): v is JsonObject => !!v && typeof v === "object" && !Array.isArray(v);
const positive = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) > 0;
const failure = () => new AppError("OFFICIAL_PORTRAIT_RECEIPT_INVALID", "官方人像审核回执、素材编号或范围不一致；原记录保留，未重新注册或猜测授权");
export interface OfficialPortraitReviewItem { portraitId: string; taskId: number; scope: string }
export type OfficialPortraitRegistrationOwner = { ownerType: "team"; teamId: string } | { ownerType: "user" };
const teamIdentity = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 512
  && value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value);

/** Read-only ownership proof. Old receipts were registered only as team;
 * missing legacy metadata must never promote them into personal approvals. */
export function officialPortraitReviewOwner(job: Job): "team" | "user" {
  const receipt = job.parameters.officialPortraitReceipt, attempt = job.parameters.officialPortraitAttempt;
  if (job.kind !== "portrait-review" || !object(receipt) || attempt != null && !object(attempt)) throw failure();
  const hasBody = object(attempt) && Object.hasOwn(attempt, "body");
  if (hasBody && !object(attempt.body)) throw failure();
  const body = hasBody ? attempt.body as JsonObject : undefined;
  if (!Object.hasOwn(receipt, "ownerType")) {
    if (Object.hasOwn(receipt, "teamId")) throw failure();
    if (body && (body.owner_type !== "team" || !teamIdentity(body.team_id))) throw failure();
    return "team";
  }
  if (!["team", "user"].includes(receipt.ownerType) || !body || body.owner_type !== receipt.ownerType) throw failure();
  if (receipt.ownerType === "team") {
    if (!teamIdentity(receipt.teamId) || body.team_id !== receipt.teamId) throw failure();
  } else if (Object.hasOwn(receipt, "teamId") || Object.hasOwn(body, "team_id")) throw failure();
  return receipt.ownerType;
}

/** These are the documented registration codes, not inferred demographics.
 * Unspecified metadata stays omitted for the platform to label itself. */
export function officialPortraitRegistration(job: Job, materialId: number, ownership: string | OfficialPortraitRegistrationOwner): JsonObject {
  const owner = typeof ownership === "string" ? { ownerType: "team" as const, teamId: ownership } : ownership;
  if (!object(owner) || !["team", "user"].includes(owner.ownerType)
    || Object.keys(owner).some(key => !(owner.ownerType === "team" ? ["ownerType", "teamId"] : ["ownerType"]).includes(key))
    || owner.ownerType === "team" && !teamIdentity(owner.teamId)) throw failure();
  const snapshot = job.parameters.portraitReviewSnapshot;
  if (job.kind !== "portrait-review" || !object(snapshot) || snapshot.id !== job.portraitId || snapshot.consentConfirmed !== true
    || typeof snapshot.displayName !== "string" || !snapshot.displayName.trim() || snapshot.displayName.trim().length > 50
    || !["domestic", "overseas", "both"].includes(snapshot.applicationScope) || !positive(materialId)) throw failure();
  const genders: Record<string, string> = { 男: "male", 女: "female", 其他: "" };
  const ages: Record<string, string> = { "儿童（0-12）": "child", "少年（13-18）": "teenager", "青年（19-35）": "young_adult", "中年（36-55）": "middle_aged", "老年（55+）": "senior", 其他: "" };
  const ethnicities: Record<string, string> = { 东亚裔: "east_asian", 其他: "" };
  // Only explicitly documented codes may leave Pro. Non-default ethnicity
  // codes beyond east_asian are not enumerated by the current API document.
  if (!Object.hasOwn(genders, snapshot.gender) || !Object.hasOwn(ages, snapshot.ageGroup) || !Object.hasOwn(ethnicities, snapshot.ethnicity)) throw new AppError("OFFICIAL_PORTRAIT_METADATA_UNSUPPORTED", "当前官方声明未列出所选人像属性的明确代码，未猜测或改写属性");
  const item: JsonObject = { material_id: materialId, display_name: snapshot.displayName.trim() };
  if (genders[snapshot.gender]) item.gender = genders[snapshot.gender];
  if (ages[snapshot.ageGroup]) item.age_group = ages[snapshot.ageGroup];
  if (ethnicities[snapshot.ethnicity]) item.ethnicity = ethnicities[snapshot.ethnicity];
  return { project_id: "", items: [item], owner_type: owner.ownerType, ...(owner.ownerType === "team" ? { team_id: owner.teamId } : {}), agreement_confirmed: true,
    application_scope_list: snapshot.applicationScope === "both" ? ["seedance", "seedance_overseas"] : [snapshot.applicationScope === "overseas" ? "seedance_overseas" : "seedance"] };
}

export function parseOfficialPortraitCreate(document: JsonObject, result: JsonObject, body: JsonObject): OfficialPortraitReviewItem[] {
  if (document.api_code !== "portrait_create" || document.operation !== "create" || validateOfficialRequest(document.request_schema, body)
    || !document.response_schema || validateOfficialResponse(document.response_schema, result) || result.code !== 0 || result.status !== "success"
    || !object(result.data) || result.data.project_id !== body.project_id || !Array.isArray(result.data.items)
    || result.data.items.length !== body.application_scope_list.length) throw failure();
  const seen = new Set<string>(), tasks = new Set<number>(), scopes = new Set<string>();
  return result.data.items.map((item: unknown) => {
    if (!object(item) || typeof item.portrait_id !== "string" || !/^portrait-[\w-]+$/.test(item.portrait_id) || item.portrait_id.length > 256
      || !positive(item.base_task_id) || item.liveness_status !== "reviewing" || !body.application_scope_list.includes(item.application_scope)
      || seen.has(item.portrait_id) || tasks.has(item.base_task_id) || scopes.has(item.application_scope)) throw failure();
    seen.add(item.portrait_id); tasks.add(item.base_task_id); scopes.add(item.application_scope);
    return { portraitId: item.portrait_id, taskId: item.base_task_id, scope: item.application_scope };
  });
}

/** The live query API currently has response_schema:null. Validate the exact
 * observed tasks shape and consumed IDs instead of manufacturing a schema. */
export function parseOfficialPortraitQuery(result: JsonObject, items: OfficialPortraitReviewItem[], materialId: number, kind: string, expectedOwner: "team" | "user" = "team"): { state: "running" | "failed" | "completed"; records: OfficialPortraitRecord[]; absentIds: string[]; failureReason?: string } {
  if (!positive(materialId) || !["image", "video"].includes(kind) || !Array.isArray(items) || items.length < 1 || items.length > 2
    || !["team", "user"].includes(expectedOwner)
    || items.some(item => !object(item) || !positive(item.taskId) || typeof item.portraitId !== "string" || !/^portrait-[\w-]+$/.test(item.portraitId)
      || !["seedance", "seedance_overseas"].includes(item.scope)) || new Set(items.map(item => item.taskId)).size !== items.length
    || new Set(items.map(item => item.portraitId)).size !== items.length || new Set(items.map(item => item.scope)).size !== items.length
    || result.code !== 0 || result.status !== "success" || !object(result.data) || !Array.isArray(result.data.tasks)
    || result.data.tasks.length !== items.length || !items.length) throw failure();
  const expected = new Map(items.map(item => [item.taskId, item])), seen = new Set<number>();
  const records: OfficialPortraitRecord[] = [], absentIds: string[] = []; let pending = false, failed = false, failureReason: string | undefined;
  for (const row of result.data.tasks) {
    if (!object(row) || !positive(row.task_id) || seen.has(row.task_id) || !expected.has(row.task_id) || row.material_id !== materialId
      || !["NEW", "PROCESSING", "SUCCESS", "FAIL"].includes(row.status)) throw failure();
    seen.add(row.task_id);
    if (row.status === "FAIL") {
      failed = true;
      // Narrow projection of an actually observed platform constraint, never
      // raw server text, URLs, credentials or arbitrary moderation messages.
      const minimum = typeof row.fail_reason === "string" && row.fail_reason.length < 2048
        ? /分辨率过低[，,\s]*总像素需\s*≥\s*(\d{3,9})(?:[（(\s]|$)/.exec(row.fail_reason) : null;
      if (minimum && Number(minimum[1]) >= 100 && Number(minimum[1]) <= 100_000_000) failureReason = `官方要求授权素材总像素不少于 ${Number(minimum[1]).toLocaleString("en-US")}；本素材分辨率过低，请更换符合规格的素材`;
      continue;
    }
    if (row.status !== "SUCCESS") { pending = true; continue; }
    // Live deletion readback preserves the successful registration task but
    // returns portrait:null. SUCCESS is not perpetual authorization.
    if (row.portrait === null) {
      failed = true; absentIds.push(expected.get(row.task_id)!.portraitId);
      failureReason = "原审核对应的人像已删除或失效"; continue;
    }
    const record = parseOfficialPortraitRecord(row.portrait), item = expected.get(row.task_id)!;
    if (record.id !== item.portraitId || record.kind !== kind || record.applicationScope !== item.scope
      || record.owner !== (expectedOwner === "user" ? "personal" : "team")) throw failure();
    if (!record.active) { pending = true; continue; }
    records.push(record);
  }
  return { state: failed ? "failed" : pending ? "running" : "completed", records, absentIds, ...(failureReason ? { failureReason } : {}) };
}
