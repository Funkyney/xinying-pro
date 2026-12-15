import type { ConversationHistoryEntry, ConversationHistoryMaterial, ConversationHistoryPage, ConversationHistorySource, Job, ProjectInput, ProjectMode } from "../../shared/contracts";
import { AppError } from "../../core/errors";
import { assignMediaLabels } from "../../shared/media";
import { modelProfile } from "../../shared/model-profiles";
import { officialReceiptContextSession } from "../../shared/official-receipt";
import { validateOfficialRequest, validateOfficialResponse } from "./request-contract";
import { officialSelectedMaterials } from "./history-materials";
import { validImageBackground } from "../../shared/image-background";
import { validImageOutputFormat } from "../../shared/image-output-format";
import type { OfficialContext } from "./plan";
import type { JsonObject } from "./transport";

const object = (v: unknown): v is JsonObject => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const positive = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) > 0;
const text = (v: unknown) => typeof v === "string" ? v : "";
function https(v: unknown): string | null {
  if (v == null || v === "") return null;
  try { const u = new URL(text(v)); return u.protocol === "https:" && !u.username && !u.password ? text(v) : null; } catch { return null; }
}
const invalid = () => new AppError("OFFICIAL_HISTORY_INVALID", "官方生成记录的范围、编号或分页信息不完整；原草稿保留，未回填或提交生成");
const failed = (v: JsonObject) => v.code !== undefined && v.code !== 0 && v.code !== "0" || v.success === false || ["fail", "failed", "error"].includes(String(v.status).toLowerCase());
function status(v: unknown): ConversationHistoryEntry["status"] {
  // Local persisted jobs use lowercase, while official history uses uppercase.
  // Normalize presentation only; never infer completion from an output URL.
  const value = typeof v === "string" ? v.toUpperCase() : "";
  return ["SUCCESS", "SUCCEEDED", "COMPLETED"].includes(value) ? "completed"
    : ["FAIL", "FAILED", "ERROR", "CANCELLED", "CANCELED"].includes(value) ? "failed"
      : ["NEW", "WAITING", "PROCESSING", "RUNNING", "QUEUED", "TEMP", "WAITING_CONSUME", "SUBMITTING"].includes(value) ? "running" : "unknown";
}
const stamp = (v: unknown) => typeof v === "string" && Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : "";
const exactTools = (v: unknown): v is JsonObject[] => Array.isArray(v) && v.length <= 1
  && v.every(tool => object(tool) && tool.type === "web_search" && Object.keys(tool).every(key => key === "type"));

function settingsIssue(settings: Partial<ProjectInput>): string {
  const profile = modelProfile(settings.modelName ?? "");
  if (!profile || !settings.mode || !profile.modes.includes(settings.mode)) return "原模型或模式尚不能在当前工作台完整回填，未替换模型";
  if (!settings.prompt?.trim() || !settings.aspectRatio || !settings.resolution) return "原记录的提示词或规格不完整，未用默认参数替换";
  if (settings.mode !== "image-generation" && (!Number.isFinite(settings.duration) || typeof settings.audioEnabled !== "boolean" || !["mp4", "mov"].includes(settings.videoFormat ?? ""))) return "原视频参数不完整，未猜测声音、时长或格式";
  if (["networkEnabled", "autoPortraitAudit", "promptOptimizer", "draftMode", "smartBalance"].some(key => typeof (settings as JsonObject)[key] !== "boolean")) return "原记录的高级选项回显不完整，未将缺失开关视为关闭";
  return "";
}

/** Exact official response, separate from the permissive legacy web parser.
 * Open task snapshots are consumed explicitly: omitted switches never become
 * false; no CDN filename is turned into a material/portrait identity. */
export function parseOfficialHistoryPage(document: JsonObject, response: JsonObject, context: OfficialContext, beforeEventId?: string, models: JsonObject[] = []): ConversationHistoryPage {
  const body: JsonObject = { project_id: context.project_id, avp_session_id: context.avp_session_id };
  if (beforeEventId !== undefined) {
    const cursor = Number(beforeEventId);
    if (!/^[1-9]\d*$/.test(beforeEventId) || !positive(cursor)) throw invalid();
    body.event_id = cursor;
  }
  if (document.api_code !== "t2v_session_task_query" || document.operation !== "query"
    || validateOfficialRequest(document.request_schema, body) || validateOfficialResponse(document.response_schema, response)
    || !object(response) || failed(response) || !object(response.data) || failed(response.data)) throw invalid();
  return parseWebsiteGenerationHistory(response, context, beforeEventId, models);
}

/** Shared payload parser, NOT an MCP context constructor. Website requests use
 * the site's own authenticated read client; no context_ref is manufactured. */
export function parseWebsiteGenerationHistory(response: JsonObject, context: Pick<OfficialContext, "project_id" | "avp_session_id">,
  beforeEventId?: string, models: JsonObject[] = []): ConversationHistoryPage {
  if (!object(response) || failed(response) || !object(response.data) || failed(response.data)
    || beforeEventId !== undefined && (!/^[1-9]\d*$/.test(beforeEventId) || !positive(Number(beforeEventId)))) throw invalid();
  const body = { event_id: beforeEventId === undefined ? undefined : Number(beforeEventId) };
  const data = response.data;
  if (data.project_id != null && data.project_id !== context.project_id || data.avp_session_id != null && data.avp_session_id !== context.avp_session_id
    || !Array.isArray(data.grouped_records) || data.grouped_records.length > 1000
    || typeof (data.has_more_before ?? data.has_more) !== "boolean") throw invalid();
  const seen = new Set<number>();
  const entries = data.grouped_records.map((record: JsonObject): ConversationHistoryEntry => {
    if (!object(record) || !positive(record.event_id) || seen.has(record.event_id) || body.event_id !== undefined && record.event_id >= body.event_id) throw invalid();
    seen.add(record.event_id);
    if (record.task_create_parmas != null && !object(record.task_create_parmas)
      || record.task_create_params != null && !object(record.task_create_params)) throw invalid();
    const same = (a: unknown, b: unknown): boolean => {
      if (a === b) return true;
      if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => same(v, b[i]));
      if (!object(a) || !object(b)) return false;
      return Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(key => Object.hasOwn(b, key) && same(a[key], b[key]));
    };
    if (object(record.task_create_parmas) && object(record.task_create_params) && !same(record.task_create_parmas, record.task_create_params)) throw invalid();
    const p = record.task_create_parmas ?? record.task_create_params ?? {};
    if (p.project_id != null && p.project_id !== context.project_id || p.avp_session_id != null && p.avp_session_id !== context.avp_session_id) throw invalid();
    const image = object(record.txt2img_result) ? record.txt2img_result : null, video = object(record.img2video_result) ? record.img2video_result : null;
    if (image && video) throw invalid();
    const details = video ?? image ?? {}, result = object(details.result) ? details.result : {};
    const { materials, ...creation } = parseOfficialCreationSnapshot(p, image ? "image" : "video", models, text(details.prompt));
    const outputs = image ? result.images : result.videos, output = Array.isArray(outputs) && object(outputs[0]) ? outputs[0] : {};
    const eventId = String(record.event_id);
    return { eventId, ...creation, ...(positive(details.base_task_id) ? { officialTaskId: details.base_task_id } : {}), mediaKind: image ? "image" : "video", status: status(record.task_status ?? details.base_task_status), createdAt: stamp(details.create_time),
      previewUrl: https(output.post_cdn_url ?? output.thumbnail_url ?? (image ? output.cdn_url : null)), outputUrl: https(output.cdn_url),
      source: { remoteProjectId: context.project_id, sessionId: context.avp_session_id, eventId, prompt: creation.prompt, materials } };
  });
  const ids = [...seen].sort((a, b) => a - b), hasMore = data.has_more_before ?? data.has_more;
  if (hasMore && !ids.length) throw invalid();
  return { sessionId: context.avp_session_id, entries: entries.sort((a, b) => Number(b.eventId) - Number(a.eventId)), beforeEventId: ids.length ? String(ids[0]) : null, hasMore };
}

/** Same explicit snapshot projection for conversation events and generated
 * project assets. No synthetic event, guessed session, URL-derived material
 * identity or current-workbench defaults are needed to parse an asset. */
export function parseOfficialCreationSnapshot(p: JsonObject, mediaKind: "image" | "video", models: JsonObject[] = [], fallbackPrompt = "") {
    const materials: ConversationHistoryMaterial[] = [];
    let materialIssue = "";
    for (const slot of ["firstFrame", "tailFrame", "image", "video", "audio"] as const) {
      if (p[slot] != null && !Array.isArray(p[slot])) { materialIssue = "旧记录素材列表不完整，未猜测原素材"; continue; }
      for (const [index, item] of (p[slot] ?? []).entries()) {
        if (!object(item)) { materialIssue = "旧记录素材缺少官方编号"; continue; }
        const kind = slot === "video" ? "video" : slot === "audio" ? "audio" : "image";
        const portrait = typeof item.portrait_id === "string" && /^portrait-[\w-]+$/.test(item.portrait_id) ? item.portrait_id : undefined;
        const id = positive(item.material_id) ? item.material_id : undefined;
        if (Boolean(id) === Boolean(portrait)) materialIssue = "旧记录素材缺少唯一官方编号，不能从缩略图反推";
        materials.push({ key: `${slot}:${index}`, kind, label: "", name: text(item.material_name ?? item.display_name ?? item.name) || `参考素材 ${materials.length + 1}`,
          previewUrl: https(item.post_cdn_url ?? item.thumbnail_url ?? (kind === "image" ? item.cdn_url : null)),
          ...(kind === "image" ? { originalUrl: https(item.cdn_url) } : {}),
          ...(id ? { officialMaterialId: id } : {}), ...(portrait ? { officialPortraitId: portrait } : {}) });
      }
    }
    const labels = assignMediaLabels(materials.map(item => item.kind)); materials.forEach((item, index) => { item.label = labels[index]; });
    const prompt = text(p.prompt) || text(p.text) || fallbackPrompt;
    const variantModels = models.filter(model => model.model_variant === p.model_variant);
    const modelName = text(p.model_name) || (variantModels.length === 1 ? text(variantModels[0].model_name) : "");
    const variantMode = String(p.model_variant ?? "").split(":").pop();
    const mode: ProjectMode = mediaKind === "image" ? "image-generation" : ({ reference2video: "reference-to-video", img2video: "image-to-video", "start-end2video": "first-last-frame", text2video: "text-to-video" } as Record<string, ProjectMode>)[variantMode!] ?? (materials.length ? "reference-to-video" : "text-to-video");
    const settings: Partial<ProjectInput> = { prompt, modelName, mode, aspectRatio: p.aspect === "adaptive" ? "自适应" : text(p.aspect), resolution: text(p.resolution),
      ...(typeof p.duration === "number" ? { duration: p.duration } : p.duration === "adaptive" ? { duration: 0 } : {}), ...(typeof p.generateAudio === "boolean" ? { audioEnabled: p.generateAudio } : {}),
      ...(["mov", "mp4"].includes(p.output_format) ? { videoFormat: p.output_format } : {}),
      ...(mediaKind === "image" ? { imageOutputFormat: p.output_format == null ? "default" as const : validImageOutputFormat(p.output_format) ? p.output_format : undefined } : {}),
      ...(exactTools(p.tools) ? { networkEnabled: p.tools.length === 1 } : {}),
      ...Object.fromEntries([["autoPortraitAudit", "auto_portrait_audit"], ["promptOptimizer", "prompt_optimizer"], ["draftMode", "is_draft"], ["smartBalance", "enhance_video_hd"]]
        .filter(([, key]) => typeof p[key] === "boolean").map(([key, official]) => [key, p[official]])),
      // The website explicitly serializes an unused optional background as
      // null, including for videos. This means no override, not an unknown
      // background mode. Reset a previous draft's override to the model default.
      ...(p.background_color === null ? { imageBackground: "default" as const }
        : validImageBackground(p.background_color) ? { imageBackground: p.background_color } : {}) };
    const unsupportedOptions = p.tools != null && !exactTools(p.tools)
      || mediaKind === "image" && p.output_format != null && !validImageOutputFormat(p.output_format)
      || [p.promptInspiration_dict, p.inspiration].some(value => object(value) && Object.keys(value).length)
      || p.background_color != null && !validImageBackground(p.background_color)
      || p.image_generation_numbers !== undefined && p.image_generation_numbers !== 1
      || p.is_final_from_draft === true;
    return { prompt, settings, materials,
      editUnavailableReason: materialIssue || (Array.isArray(p.document) && p.document.length ? "此记录含尚未适配的文档参考，未丢弃文档" : "")
        || (unsupportedOptions ? "原记录含尚未适配的工具、灵感或派生生成选项，未静默丢弃" : "")
        || (p.prompt && p.text && p.prompt !== p.text ? "旧记录提示词别名冲突，未任意选择" : "") || settingsIssue(settings) };
}

/** Local creative history is first-class: a paid MCP task may legitimately have
 * no website card/event. Preserve its real local ID, exact frozen settings and
 * only identities demonstrably present in the original accepted request. */
export function localOfficialHistoryEntry(job: Job, context: OfficialContext, actor: string,
  confirmedUpload: (hash: string) => number | null, personFree: (hash: string, mime: string) => boolean): { entry: ConversationHistoryEntry; personFreeIds: number[] } | null {
  const p = job.parameters, receipt = p.officialReceipt as JsonObject, attempt = p.officialAttempt as JsonObject;
  if (!officialReceiptContextSession(receipt) || receipt.projectId !== context.project_id || officialReceiptContextSession(receipt) !== context.avp_session_id
    || !object(attempt) || attempt.actor !== actor || attempt.state !== "accepted" || !object(attempt.body)
    || attempt.projectId !== context.project_id || attempt.sessionId !== context.avp_session_id) return null;
  const body = attempt.body, materials: ConversationHistoryMaterial[] = [], personFreeIds: number[] = [], positions: Record<string, number> = {};
  let issue = body.prompt !== job.promptSnapshot ? "原提交提示词与本地快照不一致，未任意选择或重新生成" : "";
  let selected: ReturnType<typeof officialSelectedMaterials> = [];
  try { selected = officialSelectedMaterials(job); } catch { issue = "原任务素材顺序不完整，未猜测素材映射"; }
  const saved = Array.isArray(attempt.historyMaterials) ? attempt.historyMaterials : null;
  if (saved && saved.length !== selected.length) issue = "原任务的素材快照数量不一致";
  selected.forEach((selection, index) => {
    const slot = p.mode === "first-last-frame" ? index === 0 ? "firstFrame" : "tailFrame" : p.mode === "image-to-video" ? "firstFrame" : selection.kind;
    const value = body[slot]?.[positions[slot] ?? 0]; positions[slot] = (positions[slot] ?? 0) + 1;
    const snapshot = saved?.[index];
    const reference = selection.reference, cloud = selection.cloud, portraitId = selection.portrait?.officialPortraitId ?? cloud?.officialPortraitId;
    const materialId = cloud?.officialMaterialId ?? (reference ? confirmedUpload(reference.sha256) : null);
    const valid = object(value) && (positive(materialId) && value.material_id === materialId && value.portrait_id === undefined
      || portraitId && value.material_id === undefined && (value.portrait_id === portraitId
        || snapshot?.portraitId === portraitId && typeof snapshot.sourceAssetId === "string" && snapshot.sourceAssetId
          && value.source_asset_id === snapshot.sourceAssetId && value.portrait_id === undefined));
    if (!valid || selection.kind === "unknown" || selection.unavailable
      || snapshot && (snapshot.key !== selection.key || snapshot.slot !== slot || snapshot.kind !== selection.kind
        || snapshot.materialId !== (materialId ?? undefined) || snapshot.portraitId !== portraitId)) issue = "原任务的素材编号、类型或顺序无法精确核对";
    const free = reference ? personFree(reference.sha256, reference.mimeType) : snapshot?.personFree === true;
    if (positive(materialId) && free) personFreeIds.push(materialId);
    materials.push({ key: `input:${index}`, kind: selection.kind === "unknown" ? "image" : selection.kind, name: selection.name, label: "",
      previewUrl: https(snapshot?.previewUrl ?? cloud?.previewUrl ?? selection.portrait?.previewUrl),
      ...(selection.kind === "image" ? { originalUrl: https(snapshot?.originalUrl ?? cloud?.originalUrl) } : {}),
      ...(positive(materialId) ? { officialMaterialId: materialId } : {}), ...(portraitId ? { officialPortraitId: portraitId } : {}) });
  });
  for (const slot of ["image", "video", "audio", "firstFrame", "tailFrame"]) if ((body[slot]?.length ?? 0) !== (positions[slot] ?? 0)) issue = "原提交还包含无法映射的素材，未丢弃旧素材";
  const labels = assignMediaLabels(materials.map(item => item.kind)); materials.forEach((item, index) => { item.label = labels[index]; });
  const fields = ["mode", "modelName", "aspectRatio", "duration", "resolution", "audioEnabled", "videoFormat", "networkEnabled", "autoPortraitAudit", "promptOptimizer", "draftMode", "smartBalance", "inspiration", "imageBackground", "imageOutputFormat"];
  const settings: Partial<ProjectInput> = { ...Object.fromEntries(fields.filter(key => p[key] !== undefined).map(key => [key, p[key]])), prompt: job.promptSnapshot };
  return { entry: { eventId: receipt.eventId ? String(receipt.eventId) : "", officialTaskId: receipt.taskId, prompt: job.promptSnapshot, mediaKind: p.mode === "image-generation" ? "image" : "video",
    status: status(job.status), createdAt: job.createdAt, previewUrl: p.mode === "image-generation" ? https(job.outputUrl) : null, outputUrl: https(job.outputUrl), settings,
    source: { remoteProjectId: context.project_id, sessionId: context.avp_session_id, eventId: receipt.eventId ? String(receipt.eventId) : "", localJobId: job.id, prompt: job.promptSnapshot, materials },
    editUnavailableReason: issue || settingsIssue(settings) }, personFreeIds };
}
