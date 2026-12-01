import type { Job, PlatformPortrait, ReferenceAsset } from "../src/shared/contracts";
import type { OfficialContext } from "../src/main/official-mcp/plan";

// Model/context observations with an explicitly SYNTHETIC success-path create
// contract: `text` is added to exercise complete prompt/history transport.
// This does NOT claim current live create declares text/audit/output_format.
// Prompt-only/nested-only live-style declarations have explicit rejection tests.
export const context: OfficialContext = { context_ref: "fixture-context", project_id: "remote-project", avp_session_id: "remote-session", project_name: "测试项目", mode: "capability" };
export const properties = Object.fromEntries(["model_variant", "prompt", "text", "aspect", "duration", "resolution", "generateAudio", "is_draft", "image", "firstFrame", "tailFrame", "video", "audio"].map(key => [key, {}]));
export const model = {
  model_name: "Seedance 2.5 全能参考", model_variant: "doubao-seedance-2-5-260628:reference2video",
  agent_schema: { input_slots: [{ slot: "prompt", required: true }, { slot: "image", max_count: 30 }, { slot: "video", max_count: 10 }, { slot: "audio", max_count: 10 }],
    params: { aspect: { options: ["16:9", "9:16", "adaptive"] }, resolution: { options: ["480p", "720p", "1080p", "4k"] }, duration: { options: [-1, 4, 5, 10] }, generateAudio: { supported: true, default: true }, output_format: { supported: true, options: ["mp4", "mov"], default: "mp4" }, is_draft: { supported: true } } },
  function_list: [{ inner_task_type: "reference2video", inputConfig: { imageValidation: { maxSize: 30, formats: ["jpg", "jpeg", "png"] }, videoValidation: { maxSize: 200, formats: ["mp4", "mov"] }, audioValidation: { maxSize: 15, formats: ["mp3", "wav"] } },
    outputConfig: { enhance_video_hd: { supported: true, default: true }, auto_portrait_audit: { supported: true, default: false }, prompt_optimizer: { supported: false, default: null }, toolList: [{ type: "web_search", supported: true, default: false }] } }],
};
export const job = (patch: Partial<Job> = {}): Job => ({ id: "job", kind: "generation", promptSnapshot: "固定机位，角色保持一致。", references: [], parameters: { mode: "reference-to-video", modelName: model.model_name, platformUrl: "https://blueaivideo.com/avpAgent?projectId=remote-project&sessionId=remote-session", aspectRatio: "16:9", duration: 5, resolution: "720p", audioEnabled: true, videoFormat: "mp4", smartBalance: true, autoPortraitAudit: true }, ...patch } as Job);
export const reference = (id: string, kind = "image"): ReferenceAsset => ({ id, projectId: "p", sourceSharedMediaId: null, name: `${id}.${kind === "image" ? "png" : kind === "audio" ? "wav" : "mp4"}`, mimeType: `${kind}/${kind === "image" ? "png" : kind === "audio" ? "wav" : "mp4"}`, filePath: `/unused/${id}`, fileSize: 1024, position: 0, role: "reference", sha256: id, createdAt: "" } as ReferenceAsset);
export const portrait = (id: string, kind: "image" | "video" = "image"): PlatformPortrait => ({ id, officialPortraitId: `portrait-${id}`, displayName: id, platformAssetId: "filename-is-not-an-asset-id", previewUrl: "https://example.com/image.png", workspaceId: "team", ownerType: "team", mediaKind: kind, sortOrder: 0, deleteSortOrder: null, canDelete: true, available: true, lastSeenAt: "" });
