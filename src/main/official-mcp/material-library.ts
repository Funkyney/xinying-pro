import crypto from "node:crypto";
import { AppError } from "../../core/errors";
import type { PlatformResult, PlatformResultSource, Project } from "../../shared/contracts";
import type { OfficialContext } from "./plan";
import { validateOfficialRequest } from "./request-contract";
import type { JsonObject } from "./transport";
import { normalizeVideoResolution } from "../../shared/result-quality";
import { officialSourceVideoResolution } from "./material-video-quality";

const object = (value: unknown): value is JsonObject => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const integer = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const invalid = () => new AppError("OFFICIAL_LIBRARY_INVALID", "官方素材列表、分页或素材身份不完整；原结果、收藏和剪辑标记已保留，未改走网页");
const failed = (value: JsonObject) => value.code !== undefined && value.code !== 0 && value.code !== "0"
  || value.success === false || ["fail", "failed", "error"].includes(String(value.status).toLowerCase());
const MAX_ITEMS_PER_TYPE = 50_000;

/** Pick a small page using the COMPLETE current request contract, including
 * composed/conditional restrictions. Page size is a documented read parameter,
 * not a guessed schema alias or permission to remove constraints. */
function pageSize(schema: unknown, body: JsonObject, maximum = 200, preferred = 25): number | null {
  preferred = Math.min(maximum, preferred);
  for (let size = preferred; size >= 1; size--) if (!validateOfficialRequest(schema, { ...body, page_size: size })) return size;
  for (let size = preferred + 1; size <= maximum; size++) if (!validateOfficialRequest(schema, { ...body, page_size: size })) return size;
  return null;
}

function https(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || value.length > 8192) throw invalid();
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) throw invalid();
    return value; // Exact official URL, including signatures. Never derive an original from a cover/preview.
  } catch { throw invalid(); }
}

export interface OfficialLibraryRead {
  project: Project;
  context: OfficialContext;
  source: PlatformResultSource;
  document: JsonObject;
  previous: readonly PlatformResult[];
  query: (body: JsonObject) => Promise<JsonObject>;
  assertCurrent: () => void;
  syncedAt?: string;
}

/** Read only the documented exact data.items boundary. The response document
 * includes an unresolved recursive OpenAPI dir_items ref: do not pretend that
 * dropping it is full JSON-schema validation. Validate every consumed field,
 * all page identities and the ORIGINAL complete request schema instead. */
export async function readOfficialMaterialLibrary(input: OfficialLibraryRead): Promise<PlatformResult[]> {
  const { project, context, source, document, query, assertCurrent } = input;
  if (!["personal", "project"].includes(source)) throw invalid();
  const dataSchema = document.response_schema?.properties?.data?.properties;
  if (document.api_code !== "material_list" || document.operation !== "query"
    || !document.request_schema || !dataSchema?.items?.items?.properties?.material_id
    || !dataSchema.page_info?.properties?.total_count || !dataSchema.has_more_after) throw invalid();
  const syncedAt = input.syncedAt ?? new Date().toISOString();
  const previous = new Map(input.previous.map(result => [result.id, result]));
  const results: PlatformResult[] = [], materialIds = new Set<number>();
  // "My generations" is the explicitly selected conversation; project library
  // includes the project's image/video assets. Never inspect another context.
  const types = source === "personal" ? ["ai_video", "ai_image"] : ["video", "image"];
  for (const type of types) {
    let cursor: number | undefined, total: number | undefined, count = 0, minimumExpected = 0, maximumObserved = 0;
    const mediaKind = type.endsWith("video") ? "video" : "image";
    const base = { project_id: context.project_id, material_type: type, page_index: 1,
      sortBy: "material_id", sortOrder: "desc", ...(source === "personal" ? { filter_avp_session_id: context.avp_session_id } : {}) };
    let size = pageSize(document.request_schema, base);
    if (size === null) throw new AppError("OFFICIAL_LIBRARY_CONTRACT_CHANGED", "官方素材查询参数已变化；未猜测字段或通过网页查询");
    for (let page = 1; ; page++) {
      if (page > 5_000) throw new AppError("OFFICIAL_LIBRARY_LIMIT", "官方素材列表超过本次同步上限；已保留原缓存，未截断覆盖结果");
      const position = { ...base, ...(cursor === undefined ? {} : { after_material_id: cursor }) };
      let response: JsonObject;
      while (true) {
        assertCurrent();
        const body = { ...position, page_size: size };
        if (validateOfficialRequest(document.request_schema, body)) throw new AppError("OFFICIAL_LIBRARY_CONTRACT_CHANGED", "官方素材查询参数已变化；未猜测字段或通过网页查询");
        try { response = await query(body); break; }
        catch (error) {
          assertCurrent();
          // Retry ONLY a typed response-size rejection of this independently
          // known read, at the SAME cursor and scope. Malformed data, permission
          // failures and unknown errors must not cause another query here.
          if (!(error instanceof AppError) || error.code !== "OFFICIAL_MCP_RESPONSE_TOO_LARGE") throw error;
          const smaller = pageSize(document.request_schema, position, size - 1, Math.floor(size / 2));
          if (smaller === null) throw new AppError("OFFICIAL_LIBRARY_PAGE_TOO_LARGE", "官方单页素材数据仍过大，且接口不允许继续缩小分页；原结果与标记已保留，未重新上传或生成");
          size = smaller;
        }
      }
      assertCurrent();
      if (!object(response) || failed(response) || !object(response.data) || failed(response.data)) throw invalid();
      const data = response.data, info = data.page_info;
      if (Object.hasOwn(data, "project_id") && data.project_id !== context.project_id
        || Object.hasOwn(data, "avp_session_id") && source === "personal" && data.avp_session_id !== context.avp_session_id) throw invalid();
      if (!object(info) || !Array.isArray(data.items) || data.items.length > size
        || !integer(info.total_count) || !integer(info.total_page) || info.total_page !== Math.ceil(info.total_count / size)
        || info.count !== data.items.length || info.page_index !== 1 || typeof data.has_more_after !== "boolean") throw invalid();
      // Descending IDs form a bounded high-water cursor walk, not a database
      // snapshot. New head inserts belong to the next sync; observed deletions
      // can reduce the remaining tail. Never restart the walk on every insert.
      // Retain a conservative lower bound so a short/truncated stable tail is
      // still rejected. The caller merges non-authoritatively, never deletes.
      if (total === undefined) minimumExpected = info.total_count;
      else minimumExpected = Math.max(0, minimumExpected - Math.max(0, total - info.total_count));
      total = info.total_count;
      maximumObserved = Math.max(maximumObserved, total);
      if (total > MAX_ITEMS_PER_TYPE || count + data.items.length > MAX_ITEMS_PER_TYPE) throw new AppError("OFFICIAL_LIBRARY_LIMIT", "官方素材列表超过本次同步上限；已保留原缓存，未截断覆盖结果");
      for (const item of data.items) {
        if (!object(item) || !integer(item.material_id) || item.material_id === 0 || materialIds.has(item.material_id)
          || cursor !== undefined && item.material_id >= cursor
          || ![mediaKind, `ai_${mediaKind}`].includes(item.material_type)
          || !Object.hasOwn(item, "cdn_url") || item.material_name != null && typeof item.material_name !== "string") throw invalid();
        if (Object.hasOwn(item, "project_id") && item.project_id !== context.project_id) throw invalid();
        if (item.task_create_parmas != null && !object(item.task_create_parmas)) throw invalid();
        const snapshot = item.task_create_parmas;
        if (snapshot?.project_id != null && snapshot.project_id !== context.project_id
          || source === "personal" && snapshot?.avp_session_id != null && snapshot.avp_session_id !== context.avp_session_id) throw invalid();
        if (item.tag_list != null && (!Array.isArray(item.tag_list) || item.tag_list.some((tag: unknown) => typeof tag !== "string"))) throw invalid();
        const id = `official-material:${crypto.createHash("sha256").update(JSON.stringify([project.id, context.project_id, source, item.material_id])).digest("hex")}`;
        const old = previous.get(id), outputUrl = https(item.cdn_url), previewUrl = https(item.post_cdn_url);
        // Keep only the two known generation fields; never turn an arbitrary
        // server snapshot into a trusted/reusable local generation plan.
        // Quality belongs to this exact original, not merely a material ID:
        // upgrading/replacing a file must not retain its old sample/size flags.
        const oldQuality = outputUrl && old?.outputUrl === outputUrl ? old.officialMaterial?.videoQuality : undefined;
        const videoQuality: { draft?: boolean; resolution?: string } = {};
        if (mediaKind === "video") {
          if (typeof oldQuality?.draft === "boolean") videoQuality.draft = oldQuality.draft;
          const resolution = normalizeVideoResolution(oldQuality?.resolution);
          if (resolution) videoQuality.resolution = resolution;
        }
        if (mediaKind === "video" && snapshot) {
          if (Object.hasOwn(snapshot, "is_draft")) {
            delete videoQuality.draft;
            if (typeof snapshot.is_draft === "boolean") videoQuality.draft = snapshot.is_draft;
          }
          if (Object.hasOwn(snapshot, "resolution")) {
            delete videoQuality.resolution;
            const resolution = normalizeVideoResolution(snapshot.resolution);
            if (resolution) videoQuality.resolution = resolution;
          }
        }
        if (mediaKind === "video" && outputUrl) {
          const resolution = officialSourceVideoResolution(item.source_info);
          if (resolution) videoQuality.resolution = resolution;
        }
        let createdAt = old?.createdAt ?? syncedAt; // Missing server date = first seen, NOT an invented generation time.
        let timestampSource: "server" | "first-seen" = old?.officialMaterial?.timestampSource === "server" ? "server" : "first-seen";
        if (item.show_updated_time != null) {
          if (typeof item.show_updated_time !== "string" || !Number.isFinite(Date.parse(item.show_updated_time))) throw invalid();
          createdAt = new Date(item.show_updated_time).toISOString();
          timestampSource = "server";
        }
        results.push({ id, projectId: project.id, platformProjectId: project.platformProjectId,
          platformTaskId: `material:${context.project_id}:${item.material_id}`, jobId: null, source, mediaKind,
          officialMaterial: { materialId: item.material_id, remoteProjectId: context.project_id, timestampSource,
            ...(Object.keys(videoQuality).length ? { videoQuality } : {}),
            ...(source === "personal" ? { sessionId: context.avp_session_id } : {}) },
          name: item.material_name || old?.name || `${mediaKind}-${item.material_id}`,
          prompt: typeof snapshot?.prompt === "string" ? snapshot.prompt : old?.prompt ?? "",
          outputUrl, previewUrl: previewUrl ?? (mediaKind === "image" ? outputUrl : null), outputPath: old?.outputPath ?? null,
          marked: old?.marked ?? false,
          ...(Object.hasOwn(item, "tag_list") ? { platformMarked: item.tag_list?.includes("liked") ?? false } : {}),
          available: true, createdAt, lastSeenAt: syncedAt });
        materialIds.add(item.material_id); cursor = item.material_id; count++;
      }
      if (!data.has_more_after) {
        if (count < minimumExpected || count > maximumObserved) throw invalid();
        break;
      }
      if (!data.items.length || count >= maximumObserved) throw invalid();
    }
  }
  assertCurrent();
  return results;
}
