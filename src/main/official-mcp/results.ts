import { AppError } from "../../core/errors";
import type { Job } from "../../shared/contracts";
import type { ExecutionOutcome as AdapterOutcome } from "../execution-outcome";
import type { JsonObject } from "./transport";
import { imageDimensions } from "../../shared/result-quality";
import { officialTaskFailureMessage } from "./task-failure";

export interface OfficialOutput { url: string; mediaKind: "image" | "video"; width?: number; height?: number }

/** task_detail's normalized artifacts are the generation result contract.
 * Task SUCCESS alone is not evidence that an original is ready, and neither
 * input_params nor a preview-looking field is a substitute for an artifact. */
export function parseOfficialTaskResult(job: Job, receipt: JsonObject, result: JsonObject, running: Extract<AdapterOutcome, { status: "running" }>): { outcome: AdapterOutcome; outputs?: OfficialOutput[] } {
  if (result.code !== undefined && result.code !== 0 && result.code !== "0" || result.success === false
    || ["error", "fail", "failed"].includes(String(result.status).toLowerCase())) throw new AppError("OFFICIAL_TASK_MISMATCH", "官方任务详情返回业务错误，未采用其中的结果");
  if (!Array.isArray(result.data) || result.data.length !== 1 || result.data[0]?.task_id !== receipt.taskId) throw new AppError("OFFICIAL_TASK_MISMATCH", "官方任务详情未唯一对应原任务");
  const data = result.data[0];
  if ([result, data, data.input_params].some(row => row && typeof row === "object"
    && Object.hasOwn(row, "project_id") && row.project_id !== receipt.projectId)) throw new AppError("OFFICIAL_TASK_MISMATCH", "官方结果项目与原回执不一致");
  if (receipt.eventId !== undefined && data.event_id != null && data.event_id !== receipt.eventId
    || data.avp_event_id !== undefined && receipt.avpEventId !== undefined && data.avp_event_id !== receipt.avpEventId) throw new AppError("OFFICIAL_TASK_MISMATCH", "官方任务详情的会话事件与原回执不一致");
  const state = typeof data.status === "string" ? data.status.toUpperCase() : "";
  const mediaKind = job.parameters.mode === "image-generation" ? "image" : "video";
  const title = mediaKind === "image" ? "原图" : "原视频";
  if (["FAILED", "FAIL", "ERROR", "CANCELLED", "CANCELED"].includes(state)) return { outcome: { status: "failed", code: "PLATFORM_TASK_FAILED", message: officialTaskFailureMessage(data, ["CANCELLED", "CANCELED"].includes(state)), platformTaskId: job.platformTaskId ?? undefined } };
  if (["NEW", "WAITING", "QUEUED", "PROCESSING", "RUNNING", "PENDING"].includes(state)) return { outcome: running };
  if (!["SUCCESS", "SUCCEEDED", "COMPLETED"].includes(state)) throw new AppError("OFFICIAL_TASK_STATE_INVALID", "官方任务状态无法识别，保留原回执等待核对");
  if (!Array.isArray(data.artifacts) || !data.artifacts.length || data.artifacts.length > 100) throw new AppError("OFFICIAL_OUTPUT_UNAVAILABLE", `官方尚未返回可验证的${title}产物列表，未把预览冒充原文件`);
  if (data.artifacts.some((item: JsonObject) => !item || typeof item !== "object" || Array.isArray(item) || !["ready", "pending", "failed"].includes(item.state))) throw new AppError("OFFICIAL_OUTPUT_UNAVAILABLE", "官方产物状态不完整，未把预览冒充原文件");
  const outputs: OfficialOutput[] = [];
  for (const item of data.artifacts.filter((item: JsonObject) => item.state === "ready")) {
    if (job.parameters.draftUpgrade) {
      const resolution = (job.parameters.draftUpgrade as JsonObject).resolution;
      const minimumPixels = resolution === "4k" ? 7_000_000 : resolution === "1080p" ? 1_800_000 : Infinity;
      // Video tiers are pixel-area based for non-16:9 ratios (a square 4K
      // need not have a 3840px edge). Still never label a 480/1080 preview 4K.
      if (!Number.isSafeInteger(item.width) || !Number.isSafeInteger(item.height) || item.width <= 0 || item.height <= 0
        || item.width * item.height < minimumPixels) throw new AppError("DRAFT_UPGRADE_OUTPUT_UNVERIFIED", "官方尚未返回达到所选分辨率且尺寸可核实的高清原文件；保留原升级任务号，未将低清预览标为完成");
    }
    if (item.media_type !== mediaKind || typeof item.url !== "string" || item.url.length > 8192) throw new AppError("OFFICIAL_OUTPUT_UNAVAILABLE", `官方产物类型或${title}下载链接不可验证`);
    let url: URL;
    try { url = new URL(item.url); } catch { throw new AppError("OFFICIAL_OUTPUT_UNAVAILABLE", `官方尚无有效${title}地址`); }
    if (url.protocol !== "https:" || url.username || url.password) throw new AppError("OFFICIAL_OUTPUT_UNAVAILABLE", "官方原文件地址不符合安全要求");
    const dimensions = mediaKind === "image" ? imageDimensions(item) : null;
    outputs.push({ url: url.toString(), mediaKind, ...(dimensions ?? {}) });
  }
  if (data.artifacts.some((item: JsonObject) => item.state === "pending")) return { outcome: { ...running, progressLabel: `官方处理已完成，部分${title}仍在准备；未重新生成` } };
  if (!outputs.length) return { outcome: { status: "failed", code: "PLATFORM_TASK_FAILED", message: officialTaskFailureMessage(data), platformTaskId: job.platformTaskId ?? undefined } };
  return { outputs, outcome: { status: "completed", platformTaskId: job.platformTaskId ?? undefined, platformExecutionId: String(receipt.taskId), outputUrl: outputs[0].url,
    message: `官方已确认 ${outputs.length} 个${title}${data.artifacts.some((item: JsonObject) => item.state === "failed") ? "，另有产物失败，请核对官网" : "，全部进入结果库"}；未自动下载` } };
}
