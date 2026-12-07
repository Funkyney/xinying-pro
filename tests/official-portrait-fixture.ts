export const portraitDocument = () => ({ api_code: "portrait_list", operation: "query", request_schema: {
  type: "object", required: ["project_id"], properties: { project_id: { type: "string" }, source: { type: "array", items: { enum: ["virtual", "liveness"] } },
    owner_type: { type: "array", items: { enum: ["public", "team", "user"] } }, keyword: { type: "string" },
    after_portrait_id: { type: "string" }, around_portrait_id: { type: "string" } }, additionalProperties: false,
}, response_schema: { type: "object", required: ["code", "data"], properties: { code: { type: "integer" }, data: { type: "object", properties: { portraits: { type: "array" } } } } } });
export const portraitRecord = (id = "one", patch: Record<string, unknown> = {}) => ({
  portrait_id: `portrait-${id}`, display_name: `人像 ${id}`, thumbnail_url: `https://media.bluemediacdn.com/${id}.png`,
  source_asset_id: `asset-${id}`, owner_type: "team", asset_type: "Image", material_type: "image", application_scope: "seedance",
  liveness_status: "active", source: "virtual", __disableInfo: { disabled: false, reason: [] }, ...patch,
});
export const portraitWindow = (rows = [portraitRecord()], options: { total?: number; size?: number; before?: boolean; after?: boolean } = {}) => ({ code: 0, data: {
  page_info: { page_index: 1, page_size: options.size ?? 20, total_count: options.total ?? rows.length, total_page: Math.ceil((options.total ?? rows.length) / (options.size ?? 20)), count: rows.length },
  portraits: rows, has_more_before: options.before ?? false, has_more_after: options.after ?? false,
} });
