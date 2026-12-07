import { AppError } from "../../core/errors";
import type { ConversationHistoryPage } from "../../shared/contracts";
import type { OfficialContext } from "./plan";
import { validateOfficialResponse } from "./request-contract";
import type { JsonObject } from "./transport";

const object = (v: unknown): v is JsonObject => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const positive = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) > 0;
const fields = [
  ["aspect", "aspect"], ["resolution", "resolution"], ["generateAudio", "generate_audio"], ["output_format", "output_format"],
  ["tools", "tools"], ["auto_portrait_audit", "auto_portrait_audit"], ["prompt_optimizer", "prompt_optimizer"],
  ["is_draft", "is_draft"], ["enhance_video_hd", "enhance_video_hd"],
] as const;
const absent = (v: unknown) => v === undefined || v === null;
const invalid = () => new AppError("OFFICIAL_HISTORY_DETAIL_INVALID", "官方原任务参数的编号、范围或响应不完整；保留原记录，未猜测默认参数");

/** Enrich only incomplete remote records. Already complete history and local
 * accepted snapshots incur no extra query. Task IDs come from the original
 * same-conversation history, never a URL, output or positional guess. */
export function officialHistoryDetailTargets(response: JsonObject, page: ConversationHistoryPage): number[] {
  const entries = new Map(page.entries.map(entry => [Number(entry.eventId), entry]));
  return [...new Set((response.data?.grouped_records ?? []).flatMap((record: JsonObject) => {
    const entry = entries.get(record.event_id), p = object(record.task_create_parmas) ? record.task_create_parmas : {};
    return entry?.editUnavailableReason && positive(entry.officialTaskId)
      && fields.some(([name]) => absent(p[name])) ? [entry.officialTaskId] : [];
  }))] as number[];
}

/** Normalized task input supplements only its witnessed, exact parameter
 * paths. It is not a full original request: notably prompt, duration, model
 * and materials must NOT be reconstructed from defaults or result metadata. */
export function supplementOfficialHistoryDetails(document: JsonObject, response: JsonObject, details: JsonObject,
  taskIds: number[], context: OfficialContext): { response: JsonObject; issues: Map<string, string> } {
  if (document.api_code !== "task_detail" || document.operation !== "query" || !document.response_schema
    || validateOfficialResponse(document.response_schema, details) || !object(details)
    || details.code !== undefined && details.code !== 0 || details.success === false || ["fail", "failed", "error"].includes(details.status)
    || !Array.isArray(details.data) || !object(response.data) || !Array.isArray(response.data.grouped_records)
    || new Set(taskIds).size !== taskIds.length || taskIds.some(id => !positive(id))) throw invalid();
  const tasks = new Map<number, JsonObject>();
  for (const task of details.data) {
    if (!object(task) || !positive(task.task_id) || !taskIds.includes(task.task_id) || tasks.has(task.task_id)
      || task.project_id != null && task.project_id !== context.project_id
      || task.avp_session_id != null && task.avp_session_id !== context.avp_session_id) throw invalid();
    tasks.set(task.task_id, task);
  }
  const copy = structuredClone(response), issues = new Map<string, string>();
  for (const record of copy.data.grouped_records) {
    const result = record.img2video_result ?? record.txt2img_result, id = result?.base_task_id;
    if (!taskIds.includes(id)) continue;
    const task = tasks.get(id), p = object(record.task_create_parmas) ? record.task_create_parmas : {};
    if (!task) { issues.set(String(record.event_id), "官方原任务详情未返回，原参数仍不完整；未采用默认设置"); continue; }
    const input = task.input_params;
    if (task.event_id != null && task.event_id !== record.event_id
      || object(input) && (input.project_id != null && input.project_id !== context.project_id
        || input.avp_session_id != null && input.avp_session_id !== context.avp_session_id
        || input.model_variant != null && input.model_variant !== p.model_variant
        || input.inner_task_type != null && typeof p.model_variant === "string" && input.inner_task_type !== p.model_variant.split(":").at(-1))) {
      issues.set(String(record.event_id), "官方原任务详情与会话记录的身份或模式冲突，未回填"); continue;
    }
    if (!object(input)) continue;
    const next = { ...p };
    for (const [name, normalized] of fields) {
      const value = input[normalized];
      if (absent(value)) continue; // tools:null is UNKNOWN, never an empty list/off.
      if (!absent(p[name]) && JSON.stringify(p[name]) !== JSON.stringify(value)) {
        issues.set(String(record.event_id), "官方原任务参数与会话快照冲突，未任选其一或回填"); break;
      }
      if (absent(p[name])) next[name] = structuredClone(value);
    }
    if (!issues.has(String(record.event_id))) record.task_create_parmas = next;
  }
  return { response: copy, issues };
}
