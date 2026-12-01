// Synthetic complete metadata fixture. The data.* locations were observed
// in the official document; values/required rules are NOT live API responses.
export const materialDetailDoc = () => ({
  api_code: "material_detail", operation: "query",
  request_schema: { type: "object", required: ["material_id"], additionalProperties: false,
    properties: { material_id: { type: "integer", minimum: 1 } } },
  response_schema: { type: "object", required: ["data"], properties: {
    data: { type: "object", required: ["material_id", "cdn_url"], properties: {
      material_id: { type: "integer", minimum: 1 }, cdn_url: { type: "string" }, source_info: { type: "object" },
    } },
  } },
});
export const materialAudioInfo = () => ({ SourceInfo: { NormalizedFileType: "audio", NormalizedFormat: "wav", Duration: 2.5 } });
export const materialDetailResult = (id: number) => ({ data: { material_id: id, cdn_url: `https://media.example/material-${id}.wav`, source_info: materialAudioInfo() } });
export const mappedAudioMaterial = (id: number) => ({ ...materialDetailResult(id).data });
