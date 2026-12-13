import type { JsonObject } from "../src/main/official-mcp/transport";

/** Synthetic declarations only; no real service, credentials or generation. */
export const catalogImageModel = (): JsonObject => ({
  model_name: "Catalog Fixture Image 2027", model_variant: "fixture-image:txt2img",
  agent_schema: { input_slots: [{ slot: "prompt", required: true, max_length: 32000 }, { slot: "image", required: false, max_count: 3 }],
    params: { aspect: { options: ["1:1", "16:9"] }, resolution: { options: ["1K", "2K"] }, image_generation_numbers: { supported: true, options: [1], default: 1 } } },
  function_list: [{ inner_task_type: "txt2img", inputConfig: { imageValidation: { maxSize: 8, formats: ["png", "jpg"] } },
    outputConfig: { toolList: [{ type: "web_search", supported: false, default: false }], prompt_optimizer: { supported: false, default: false } } }],
});
export const catalogVideoModel = (): JsonObject => ({
  model_name: "Catalog Fixture Video 2027", model_variant: "fixture-video:text2video",
  agent_schema: { input_slots: [{ slot: "prompt", required: true, max_length: 32000 }],
    params: { aspect: { options: ["16:9", "9:16"] }, resolution: { options: ["720p", "1080p"] }, duration: { options: [4, 8] },
      generateAudio: { supported: false, default: false }, output_format: { supported: true, options: ["mp4"], default: "mp4" }, is_draft: { supported: false, default: false } } },
  function_list: [{ inner_task_type: "text2video", inputConfig: {}, outputConfig: { toolList: [{ type: "web_search", supported: false, default: false }],
    prompt_optimizer: { supported: false, default: false }, enhance_video_hd: { supported: false, default: false }, auto_portrait_audit: { supported: false, default: false } } }],
});
export const catalogCreateDocument = (): JsonObject => ({ api_code: "t2v_session_task_create", operation: "create", request_schema: {
  type: "object", required: ["model_variant", "prompt", "aspect", "resolution"],
  properties: { model_variant: { type: "string" }, prompt: { type: "string", minLength: 1, maxLength: 32000 }, aspect: { type: "string" }, resolution: { type: "string" },
    project_id: { type: "string" }, avp_session_id: { type: "string" }, image: { type: "array", items: { type: "object" } }, image_generation_numbers: { type: "integer", const: 1 },
    duration: { type: "integer" }, generateAudio: { type: "boolean" }, is_draft: { type: "boolean" }, output_format: { type: "string" } }, additionalProperties: false,
} });
