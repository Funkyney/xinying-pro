import type { PlatformResult, ResultReuseInput } from "./contracts";
import { validImageBackground } from "./image-background";
import { validImageOutputFormat } from "./image-output-format";
import { officialReceiptContextSession } from "./official-receipt";
import { generationOptions } from "./generation-options";
import { isPromptlessImageProcessingSelection } from "./promptless-image-processing";

/** A review marker, not execution authority. Any subsequent prompt/order edit
 * invalidates it. Source hashes prevent a stale draft accepting new bytes. */
export function resultReferenceReviewKey(result: PlatformResult, input: ResultReuseInput): string | null {
  const stored = result.parameters?.materialOrder;
  const original = Array.isArray(stored) ? stored.filter((key): key is string => typeof key === "string" && key.startsWith("reference:")).map(key => key.slice("reference:".length))
    : (result.references ?? []).map(ref => ref.id);
  const selected = input.referenceIds ?? original;
  if (JSON.stringify(original) === JSON.stringify(selected) || !/[@＠]/.test(input.prompt)) return null;
  return JSON.stringify({ source: result.jobId, refs: (result.references ?? []).map(ref => [ref.id, ref.sha256]), selected, prompt: input.prompt });
}

/** Same initial editor state in the library and chat. Never borrows the live
 * workbench, chat model preferences, output image, or another result's refs. */
export function resultReuseInput(result: PlatformResult): ResultReuseInput {
  const issue = resultReuseIssue(result); if (issue) throw Error(issue);
  const p = result.parameters!;
  return {
    prompt: isPromptlessImageProcessingSelection({ modelName: p.modelName as string, mode: p.mode as ResultReuseInput["mode"] }) ? result.prompt : result.prompt || result.name,
    modelName: p.modelName as string, mode: p.mode as ResultReuseInput["mode"],
    aspectRatio: p.aspectRatio as string, resolution: p.resolution as string,
    duration: Number.isInteger(p.duration) ? Number(p.duration) : 5,
    audioEnabled: typeof p.audioEnabled === "boolean" ? p.audioEnabled : true,
    videoFormat: p.videoFormat === "mov" ? "mov" : "mp4", networkEnabled: p.networkEnabled as boolean,
    ...generationOptions(p), ...(result.mediaKind === "image" ? { draftMode: false, smartBalance: false } : {}), count: 1,
  };
}

/** A local image snapshot is not the same thing as a web task's opaque reuse
 * handle. Never guess missing references or borrow the current workbench. */
export function imageResultReuseIssue(result: PlatformResult): string | null {
  if (result.mediaKind !== "image") return "此结果不是图片，未作为图片任务重新提交。";
  return resultReuseIssue(result);
}

/** Both media types use the same accepted-task provenance and private immutable
 * snapshots. A legacy chat handle is not an official material binding. */
export function resultReuseIssue(result: PlatformResult): string | null {
  const p = result.parameters;
  const image = result.mediaKind === "image", title = image ? "图片" : "视频";
  if (result.source !== "personal" || !["image", "video"].includes(result.mediaKind) || !result.jobId || !p
    || (image ? p.mode !== "image-generation" : !["text-to-video", "reference-to-video", "image-to-video", "first-last-frame"].includes(String(p.mode)))
    || p.executionEngine !== "official-mcp") return `此${title}没有完整的本地官方生成快照，请从已核实的会话生成记录重新编辑；未通过网页还原。`;
  const receipt = p.officialReceipt as Record<string, unknown> | undefined;
  const attempt = p.officialAttempt as Record<string, unknown> | undefined;
  const contextSession = officialReceiptContextSession(receipt);
  if (!receipt || !contextSession
    || result.platformTaskId !== `official:${receipt.taskId}` || attempt?.state !== "accepted"
    || typeof attempt.actor !== "string" || !attempt.actor
    || attempt.projectId !== receipt.projectId || attempt.sessionId !== contextSession) return `原${title}任务的官方回执不完整，未猜测原会话或素材。`;
  if (p.conversationHistorySource || p.reuseUnknownMaterials || p.reuseFromPlatformTaskId
    || !Array.isArray(p.portraitIds) || p.portraitIds.length || !Array.isArray(p.platformPortraits) || p.platformPortraits.length) return "原记录含有尚不能等效还原的官网素材，不能当作普通参考图重新提交。";
  const refs = result.references, order = p.materialOrder;
  if (!Array.isArray(refs) || !Array.isArray(order) || order.length !== refs.length
    || new Set(order).size !== order.length || refs.some(item => !item || typeof item.id !== "string" || typeof item.mimeType !== "string")
    || new Set(refs.map(item => item.id)).size !== refs.length
    || refs.some(item => !(image ? item.mimeType.startsWith("image/") : /^(image|video|audio)\//.test(item.mimeType)) || !order.includes(`reference:${item.id}`))) return `原${image ? "参考图" : "参考素材"}顺序或身份不完整，请回到原生成方案核对。`;
  for (const key of ["modelName", "aspectRatio", "resolution", "platformUrl"]) {
    if (typeof p[key] !== "string" || !p[key]) return `原${title}参数或项目快照不完整，未使用当前工作台参数替代。`;
  }
  // A directly bound local project may legitimately have no catalog IDs.
  if (["platformWorkspaceId", "platformProjectId"].some(key => typeof p[key] !== "string")) return `原${title}项目绑定字段缺失，未猜测当前目标。`;
  if (["autoPortraitAudit", "networkEnabled", "promptOptimizer", "draftMode", "smartBalance"].some(key => typeof p[key] !== "boolean")
    || !p.inspiration || typeof p.inspiration !== "object" || Array.isArray(p.inspiration)) return `原${title}审核或高级设置缺失，未采用其他草稿的设置。`;
  if (p.imageBackground !== undefined && !validImageBackground(p.imageBackground)) return "原图片背景设置无法确认，未采用当前工作台或默认值替代。";
  if (p.imageOutputFormat !== undefined && !validImageOutputFormat(p.imageOutputFormat)) return "原图片输出格式无法确认，未采用当前工作台或默认值替代。";
  if (!image && (typeof p.audioEnabled !== "boolean" || !Number.isFinite(p.duration) || !["mp4", "mov"].includes(String(p.videoFormat)))) return "原视频声音、时长或格式快照缺失，未采用当前工作台参数替代。";
  return null;
}
