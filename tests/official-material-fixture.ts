// Synthetic identity fixture matching the observed 2026-12-02 data.* locations.
// These values are NOT live API responses; create projects only material_id.
export const materialDetailDoc = () => ({
  api_code: "material_detail", operation: "query",
  request_schema: { type: "object", required: ["material_id"], additionalProperties: false,
    properties: { material_id: { type: "integer", minimum: 1 } } },
  response_schema: { type: "object", required: ["data"], properties: {
    data: { type: "object", required: ["material_id", "material_type", "material_name", "cdn_url"], properties: {
      material_id: { type: "integer", minimum: 1 }, material_type: { type: "string", enum: ["image", "video", "audio", "ai_image", "ai_video", "ai_audio", "unknown"] },
      material_name: { type: "string" }, cdn_url: { type: "string" }, source_info: { type: "object" },
    } },
  } },
});
export const materialAudioInfo = () => ({ SourceInfo: { NormalizedFileType: "audio", NormalizedFormat: "wav", Duration: 2.5 } });
export const materialDetailResult = (id: number, kind = "audio") => ({ data: { material_id: id, material_type: kind, material_name: "synthetic reference", cdn_url: `https://media.example/material-${id}`, source_info: materialAudioInfo() } });
export const mappedAudioMaterial = (id: number) => ({ material_id: id });

// Synthetic business payload following the public 2026-12-17 root declaration.
// No real material ID, user filename, URL or business response is embedded.
export const materialDetailRootDoc = () => ({
  api_code: "material_detail", operation: "query",
  request_schema: { type: "object", required: ["material_id"], additionalProperties: false,
    properties: { material_id: { type: "integer" } } },
  response_schema: { type: "object", required: ["material_id", "material_type", "is_ai_generated"], properties: {
    material_id: { type: "integer" }, material_type: { type: "string" }, is_ai_generated: { type: "boolean" },
    material_name: { type: "string" }, cdn_url: { type: "string" }, project_id: { type: "string" },
    duration: { type: "number" }, width: { type: "integer" }, height: { type: "integer" }, format: { type: "string" },
    task_create_parmas: { type: "object" },
  } },
});
export const materialDetailRootResult = (id: number, kind = "image") => ({ material_id: id, material_type: kind,
  is_ai_generated: kind.startsWith("ai_"), material_name: "synthetic current reference", cdn_url: `https://example.invalid/material-${id}`,
  width: 1920, height: 1080, format: "png" });
