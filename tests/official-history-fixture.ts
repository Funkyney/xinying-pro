// Synthetic fixture based on the documented exact response boundary. This is
// not a captured live response; live empty-history verification is separate.
export const historyDocument = () => ({ api_code: "t2v_session_task_query", operation: "query",
  request_schema: { type: "object", required: ["project_id", "avp_session_id"], additionalProperties: false,
    properties: { project_id: { type: "string" }, avp_session_id: { type: "string" }, event_id: { type: "integer", minimum: 1 } } },
  response_schema: { type: "object", required: ["code", "data"], properties: { code: { type: "integer" }, data: { type: "object", required: ["grouped_records", "has_more_before"],
    properties: { project_id: { type: ["string", "null"] }, avp_session_id: { type: ["string", "null"] },
      grouped_records: { type: "array", items: { type: "object", required: ["event_id"], properties: { event_id: { type: "integer" }, task_create_parmas: { type: ["object", "null"] } } } },
      has_more_before: { type: "boolean" } } } } } });
export const historyPage = (records: any[] = [], changes = {}) => ({ code: 0, data: { project_id: "remote-project", avp_session_id: "remote-session", grouped_records: records, has_more_before: false, ...changes } });
export const historyRecord = (id = 100) => ({ event_id: id, task_status: "SUCCESS", task_create_parmas: {
  prompt: "@图1 保持原构图。", model_name: "Seedance 2.5 全能参考", model_variant: "doubao-seedance-2-5-260628:reference2video",
  aspect: "16:9", resolution: "720p", duration: 5, generateAudio: true, output_format: "mp4", tools: [],
  auto_portrait_audit: true, prompt_optimizer: false, is_draft: false, enhance_video_hd: false,
  image: [{ material_id: 501, material_name: "场景", cdn_url: "https://media.example/original.png?signature=keep" }],
}, img2video_result: { base_task_id: 200, create_time: "2026-12-02T02:00:00Z", result: { videos: [{ cdn_url: "https://media.example/result.mov", post_cdn_url: "https://media.example/post.jpg" }] } } });
