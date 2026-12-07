export const libraryDocument = () => ({ api_code: "material_list", operation: "query", request_schema: {
  type: "object", required: ["project_id"], additionalProperties: false,
  properties: { project_id: { type: "string" }, material_type: { type: "string", enum: ["video", "image", "ai_video", "ai_image"] },
    page_index: { type: "integer", minimum: 1 }, page_size: { type: "integer", minimum: 10 }, sortBy: { const: "material_id" },
    sortOrder: { const: "desc" }, filter_avp_session_id: { type: "string" }, after_material_id: { type: "integer" } },
}, response_schema: { properties: { data: { properties: { page_info: { properties: { total_count: { type: "integer" } } },
  items: { items: { properties: { material_id: { type: "integer" } } } }, has_more_after: { type: "boolean" } } } } } });
export const libraryItem = (id: number, type = "ai_video") => ({ material_id: id, material_type: type,
  material_name: "clip.mov", cdn_url: `https://media.example/${id}.mov?signature=exact`, post_cdn_url: "https://media.example/cover.jpg",
  tag_list: ["liked"], show_updated_time: null, task_create_parmas: null });
export const libraryPage = (items: unknown[] = [], total = items.length, more = false, size = 25) => ({ code: 0, status: "success", data: {
  items, page_info: { total_count: total, total_page: Math.ceil(total / size), count: items.length, page_index: 1 }, has_more_after: more } });
