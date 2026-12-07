import type { Job, JobGenerationMethod, JobOrigin, JobPresentation } from "./contracts";
import { modelProfile } from "./model-profiles";

export const jobCategoryLabels: Record<JobPresentation["category"], string> = {
  image: "图片生成", video: "视频生成", "portrait-review": "人像审核", "draft-upgrade": "样片升级", unknown: "生成任务",
};
export const jobOriginLabels: Record<JobOrigin, string> = {
  "ai-director": "AI导演", workbench: "工作台", "reuse-edit": "复用编辑", automation: "自动化",
  "portrait-review": "审核流程", "draft-upgrade": "样片升级", unknown: "来源未记录",
};
export const jobMethodLabels: Record<JobGenerationMethod, string> = {
  "image-generation": "图片生成", "text-to-image": "文生图", "image-to-image": "参考图生图",
  "text-to-video": "文生视频", "image-to-video": "图生视频", "reference-to-video": "全能参考",
  "first-last-frame": "首尾帧", "portrait-review": "人像审核", "draft-upgrade": "样片高清升级", unknown: "方式未记录",
};
const object = (value: unknown): boolean => Boolean(value && typeof value === "object" && !Array.isArray(value));
const text = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const aiKey = (value: unknown): boolean => typeof value === "string" && /^ai-plan:[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i.test(value);

/** Only persisted evidence; never infer provenance from project names, current
 * project settings, MCP/web transport, output extensions, or prompt contents. */
export function inferJobOrigin(kind: Job["kind"], parameters: Record<string, unknown>): JobOrigin {
  const explicit = parameters.taskOrigin;
  if (typeof explicit === "string" && Object.hasOwn(jobOriginLabels, explicit)) return explicit as JobOrigin;
  if (aiKey(parameters.directorRunKey)) return "ai-director";
  if (object(parameters.draftUpgrade)) return "draft-upgrade";
  if (kind === "portrait-review") return "portrait-review";
  if (text(parameters.reuseResultId) || object(parameters.conversationHistorySource)) return "reuse-edit";
  if (text(parameters.manualSubmissionRequestId)) return "workbench";
  if (text(parameters.directorRunKey)) return "automation";
  return "unknown";
}

export function jobPresentationFromSnapshot(kind: Job["kind"], parameters: Record<string, unknown>, referenceCount = 0): JobPresentation {
  const modelName = text(parameters.modelName) ? parameters.modelName : null;
  const origin = inferJobOrigin(kind, parameters);
  if (kind === "portrait-review") return { category: "portrait-review", method: "portrait-review", origin, modelName: null };
  if (object(parameters.draftUpgrade)) {
    const value = parameters.draftUpgrade as Record<string, unknown>;
    const valid = Number.isSafeInteger(value.sourceTaskId) && Number(value.sourceTaskId) > 0
      && (value.resolution === "1080p" || value.resolution === "4k") && text(value.remoteProjectId);
    return { category: "draft-upgrade", method: "draft-upgrade", origin, modelName,
      ...(valid ? { draftUpgrade: { sourceTaskId: value.sourceTaskId as number,
        resolution: value.resolution as "1080p" | "4k", remoteProjectId: value.remoteProjectId as string } } : {}) };
  }
  const mode = parameters.mode;
  const videoMode = mode === "text-to-video" || mode === "image-to-video" || mode === "reference-to-video" || mode === "first-last-frame";
  // The exact frozen mode wins. Known model presets help legacy rows only when
  // their mode is absent; an unknown task must not default to video.
  const profile = modelName ? modelProfile(modelName) : undefined;
  const image = mode === "image-generation" || mode == null && profile?.outputKind === "image";
  const video = videoMode || mode == null && profile && profile.outputKind !== "image";
  if (image) {
    const hasReferences = referenceCount > 0 || [parameters.materialOrder, parameters.portraitIds].some(value => Array.isArray(value) && value.length > 0);
    return { category: "image", method: hasReferences ? "image-to-image" : "text-to-image", origin, modelName };
  }
  return { category: video ? "video" : "unknown", method: videoMode ? mode : "unknown", origin, modelName };
}

export function jobPresentation(job: Pick<Job, "kind" | "parameters" | "references" | "presentation">): JobPresentation {
  return job.presentation ?? jobPresentationFromSnapshot(job.kind, job.parameters, job.references.length);
}
