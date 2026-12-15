import crypto from "node:crypto";
import { AppError } from "../../core/errors";
import type { PlatformResult, PlatformResultSource, Project } from "../../shared/contracts";
import type { OfficialContext } from "./plan";
import { validateOfficialRequest } from "./request-contract";
import type { JsonObject } from "./transport";
import { normalizeVideoResolution } from "../../shared/result-quality";
import { officialSourceVideoResolution } from "./material-video-quality";
import { inspectOfficialMaterialPageProtocol, officialMaterialPageSize, readOfficialMaterialPage, type OfficialMaterialPageProtocol } from "./material-list-protocol";

const object = (value: unknown): value is JsonObject => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const integer = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
// The reason is user visible: a failed sync must name the check that failed so
// the next report identifies the offending field without another repro round.
const invalid = (reason: string) => new AppError("OFFICIAL_LIBRARY_INVALID",
  `本次素材同步未完成（${reason}）；已有结果、收藏和剪辑标记保留，可稍后重试`, { reason });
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
  if (typeof value !== "string" || value.length > 8192) throw invalid("素材地址格式异常");
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) throw invalid("素材地址不可用");
    return value; // Exact official URL, including signatures. Never derive an original from a cover/preview.
  } catch { throw invalid("素材地址不可用"); }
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
  /** Exact generated material IDs from the selected official conversation.
   * Numbered-page material_list has NO conversation filter. */
  sessionMaterials?: ReadonlyMap<number, { mediaKind: "image" | "video"; createdAt?: string; prompt?: string }>;
}

function materialResultId(projectId: string, remoteProjectId: string, source: PlatformResultSource, materialId: number): string {
  return `official-material:${crypto.createHash("sha256").update(JSON.stringify([projectId, remoteProjectId, source, materialId])).digest("hex")}`;
}

async function readNumberedMaterialLibrary(input: OfficialLibraryRead, protocol: OfficialMaterialPageProtocol): Promise<PlatformResult[]> {
  const { project, context, source, document, query, assertCurrent } = input;
  if (source === "personal" && !input.sessionMaterials) throw new AppError("OFFICIAL_LIBRARY_SESSION_REQUIRED",
    "官方素材接口不再提供会话筛选，需先核对当前对话的生成记录；已有结果保留，未混入其他对话素材");
  const syncedAt = input.syncedAt ?? new Date().toISOString();
  const previous = new Map(input.previous.map(result => [result.id, result]));
  const results: PlatformResult[] = [], ids = new Set<number>();
  for (const mediaKind of ["video", "image"] as const) {
    const base = { project_id: context.project_id, material_type: mediaKind };
    let size = officialMaterialPageSize(document, { ...base, page: 1 }), total: number | undefined;
    if (size === null) throw new AppError("OFFICIAL_LIBRARY_CONTRACT_CHANGED", "官方素材查询参数已变化；本次未刷新，已有结果保留");
    for (let page = 1; ; page++) {
      if (page > 5_000) throw new AppError("OFFICIAL_LIBRARY_LIMIT", "素材分页超过本次同步上限；已有结果保留，未截断覆盖");
      let response: JsonObject;
      while (true) {
        const body = { ...base, page, page_size: size };
        if (validateOfficialRequest(document.request_schema, body)) throw new AppError("OFFICIAL_LIBRARY_CONTRACT_CHANGED", "官方素材分页参数已变化；本次未刷新，已有结果保留");
        assertCurrent();
        try { response = await query(body); break; }
        catch (error) {
          assertCurrent();
          // Changing the size after page 1 changes every offset. Never skip or
          // replay a later page under a different size and call it complete.
          if (!(error instanceof AppError) || error.code !== "OFFICIAL_MCP_RESPONSE_TOO_LARGE" || page !== 1) throw error;
          const smaller = officialMaterialPageSize(document, { ...base, page }, size - 1, Math.floor(size / 2));
          if (smaller === null) throw new AppError("OFFICIAL_LIBRARY_PAGE_TOO_LARGE", "官方单页素材数据过大；已有结果保留，请稍后重试");
          size = smaller;
        }
      }
      assertCurrent();
      const current = readOfficialMaterialPage(protocol, response, { page, pageSize: size });
      if (current.projectId !== undefined && current.projectId !== context.project_id) throw invalid("返回项目与当前选择不一致");
      if (current.total > MAX_ITEMS_PER_TYPE) throw new AppError("OFFICIAL_LIBRARY_LIMIT", "素材数量超过本次同步上限；已有结果保留，未截断覆盖");
      // Offset pagination has no snapshot/cursor guarantee. A changing total or
      // repeated ID is not a complete read: leave the entire old cache intact.
      if (total !== undefined && total !== current.total) throw invalid("同步期间素材数量变化，请重试");
      total = current.total;
      for (const item of current.items) {
        if (!integer(item.material_id) || item.material_id === 0 || ids.has(item.material_id)
          || ![mediaKind, `ai_${mediaKind}`].includes(item.material_type)
          || item.project_id != null && item.project_id !== context.project_id) throw invalid("素材编号、类型或项目不一致");
        ids.add(item.material_id);
        const membership = input.sessionMaterials?.get(item.material_id);
        if (source === "personal" && !membership) continue;
        if (source === "personal" && membership?.mediaKind !== mediaKind) throw invalid("素材类型与当前对话记录不一致");
        if (item.material_name != null && typeof item.material_name !== "string") throw invalid("素材名称格式异常");
        if (item.tag_list != null && (!Array.isArray(item.tag_list) || item.tag_list.some((tag: unknown) => typeof tag !== "string"))) throw invalid("素材收藏标记格式异常");
        const id = materialResultId(project.id, context.project_id, source, item.material_id), old = previous.get(id);
        const outputUrl = https(item.cdn_url), previewUrl = https(item.post_cdn_url);
        const sameOriginal = !outputUrl || old?.outputUrl === outputUrl;
        const quality = mediaKind === "video" && sameOriginal ? old?.officialMaterial?.videoQuality : undefined;
        const resolution = mediaKind === "video" && outputUrl && Number.isSafeInteger(item.width) && item.width > 0
          && Number.isSafeInteger(item.height) && item.height > 0 ? normalizeVideoResolution(`${Math.min(item.width, item.height)}p`) : null;
        const videoQuality = { ...quality, ...(resolution ? { resolution } : {}) };
        // No creation time or reusable generation snapshot is declared by the
        // new material API. Never fabricate a date from sync time/ID or a plan
        // from current controls. Exact session evidence can supply its own date.
        results.push({ id, projectId: project.id, platformProjectId: project.platformProjectId,
          platformTaskId: `material:${context.project_id}:${item.material_id}`, jobId: null, source, mediaKind,
          officialMaterial: { materialId: item.material_id, remoteProjectId: context.project_id,
            timestampSource: membership?.createdAt ? "server" : old?.officialMaterial?.timestampSource === "server" ? "server" : "first-seen",
            ...(source === "personal" ? { sessionId: context.avp_session_id } : {}),
            ...(Object.keys(videoQuality).length ? { videoQuality } : {}) },
          name: item.material_name || old?.name || `${mediaKind}-${item.material_id}`,
          prompt: membership?.prompt ?? old?.prompt ?? "", outputUrl,
          previewUrl: previewUrl ?? (mediaKind === "image" ? outputUrl : null), outputPath: sameOriginal ? old?.outputPath ?? null : null,
          marked: old?.marked ?? false,
          ...(Object.hasOwn(item, "tag_list") ? { platformMarked: item.tag_list?.includes("liked") ?? false } : {}),
          available: true, createdAt: membership?.createdAt ?? old?.createdAt ?? syncedAt, lastSeenAt: syncedAt });
      }
      if (!current.hasMore) break;
    }
  }
  assertCurrent(); return results;
}

/** Read only the documented exact data.items boundary. The response document
 * includes an unresolved recursive OpenAPI dir_items ref: do not pretend that
 * dropping it is full JSON-schema validation. Validate every consumed field,
 * all page identities and the ORIGINAL complete request schema instead. */
export async function readOfficialMaterialLibrary(input: OfficialLibraryRead): Promise<PlatformResult[]> {
  const { project, context, source, document, query, assertCurrent } = input;
  if (!["personal", "project"].includes(source)) throw invalid("来源类型未知");
  const protocol = inspectOfficialMaterialPageProtocol(document);
  if (protocol) return readNumberedMaterialLibrary(input, protocol);
  const dataSchema = document.response_schema?.properties?.data?.properties;
  if (document.api_code !== "material_list" || document.operation !== "query"
    || !document.request_schema || !dataSchema?.items?.items?.properties?.material_id
    || !dataSchema.page_info?.properties?.total_count || !dataSchema.has_more_after) throw invalid("素材接口契约已变化");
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
      if (!object(response) || failed(response) || !object(response.data) || failed(response.data)) throw invalid("返回结构或状态异常");
      const data = response.data, info = data.page_info;
      // The echoed project is advisory: a shared workspace library and the MCP
      // gateway can both report the workspace project instead of the requested
      // one, while rows are still keyed to this local project. The echoed
      // conversation is authoritative for "my generations" and must be exact.
      if (Object.hasOwn(data, "avp_session_id") && source === "personal" && data.avp_session_id !== context.avp_session_id) throw invalid("返回数据所属会话与当前选择不一致");
      // total_page is advisory: the walk is bounded by has_more_after plus the
      // observed total, and a response may round the page count with a page size
      // other than the requested one. Requiring an exact ceil() here rejected
      // otherwise complete lists.
      if (!object(info) || !Array.isArray(data.items) || data.items.length > size
        || !integer(info.total_count) || !integer(info.total_page) || info.total_count > 0 && info.total_page < 1
        || info.count !== data.items.length || info.page_index !== 1 || typeof data.has_more_after !== "boolean") throw invalid("分页字段不完整");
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
          || !Object.hasOwn(item, "cdn_url") || item.material_name != null && typeof item.material_name !== "string") throw invalid("素材标识或类型异常");
        if (item.task_create_parmas != null && !object(item.task_create_parmas)) throw invalid("素材生成参数格式异常");
        // Materials are shareable. A reused original still records the project or
        // conversation that created it, while this list is already scoped by the
        // query, so its foreign origin must not abort the whole sync. Skip that
        // snapshot instead of adopting its project, session or prompt.
        const snapshot = item.task_create_parmas;
        const foreignOrigin = Object.hasOwn(item, "project_id") && item.project_id !== context.project_id
          || snapshot?.project_id != null && snapshot.project_id !== context.project_id
          || source === "personal" && snapshot?.avp_session_id != null && snapshot.avp_session_id !== context.avp_session_id;
        if (item.tag_list != null && (!Array.isArray(item.tag_list) || item.tag_list.some((tag: unknown) => typeof tag !== "string"))) throw invalid("素材收藏标记格式异常");
        const id = materialResultId(project.id, context.project_id, source, item.material_id);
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
          if (typeof item.show_updated_time !== "string" || !Number.isFinite(Date.parse(item.show_updated_time))) throw invalid("素材时间格式异常");
          createdAt = new Date(item.show_updated_time).toISOString();
          timestampSource = "server";
        }
        results.push({ id, projectId: project.id, platformProjectId: project.platformProjectId,
          platformTaskId: `material:${context.project_id}:${item.material_id}`, jobId: null, source, mediaKind,
          officialMaterial: { materialId: item.material_id, remoteProjectId: context.project_id, timestampSource,
            ...(Object.keys(videoQuality).length ? { videoQuality } : {}),
            ...(source === "personal" ? { sessionId: context.avp_session_id } : {}) },
          name: item.material_name || old?.name || `${mediaKind}-${item.material_id}`,
          prompt: !foreignOrigin && typeof snapshot?.prompt === "string" ? snapshot.prompt : old?.prompt ?? "",
          outputUrl, previewUrl: previewUrl ?? (mediaKind === "image" ? outputUrl : null), outputPath: old?.outputPath ?? null,
          marked: old?.marked ?? false,
          ...(Object.hasOwn(item, "tag_list") ? { platformMarked: item.tag_list?.includes("liked") ?? false } : {}),
          available: true, createdAt, lastSeenAt: syncedAt });
        materialIds.add(item.material_id); cursor = item.material_id; count++;
      }
      if (!data.has_more_after) {
        if (count < minimumExpected || count > maximumObserved) throw invalid("列表尾部数量与总数不一致");
        break;
      }
      if (!data.items.length || count >= maximumObserved) throw invalid("分页游标提前结束");
    }
  }
  assertCurrent();
  return results;
}
