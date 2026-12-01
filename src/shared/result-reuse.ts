import type { PlatformResult } from "./contracts";
import { validImageBackground } from "./image-background";
import { officialReceiptContextSession } from "./official-receipt";

/** A local image snapshot is not the same thing as a web task's opaque reuse
 * handle. Never guess missing references or borrow the current workbench. */
export function imageResultReuseIssue(result: PlatformResult): string | null {
  const p = result.parameters;
  if (result.source !== "personal" || result.mediaKind !== "image" || !result.jobId || !p
    || p.mode !== "image-generation" || p.executionEngine !== "official-mcp") return "这张图片没有完整的本地生成快照，暂不能还原编辑。";
  const receipt = p.officialReceipt as Record<string, unknown> | undefined;
  const attempt = p.officialAttempt as Record<string, unknown> | undefined;
  const contextSession = officialReceiptContextSession(receipt);
  if (!receipt || !contextSession
    || result.platformTaskId !== `official:${receipt.taskId}` || attempt?.state !== "accepted"
    || typeof attempt.actor !== "string" || !attempt.actor
    || attempt.projectId !== receipt.projectId || attempt.sessionId !== contextSession) return "原图片任务的官方回执不完整，未猜测原会话或素材。";
  if (p.conversationHistorySource || p.reuseUnknownMaterials || p.reuseFromPlatformTaskId
    || !Array.isArray(p.portraitIds) || p.portraitIds.length || !Array.isArray(p.platformPortraits) || p.platformPortraits.length) return "原记录含有尚不能等效还原的官网素材，不能当作普通参考图重新提交。";
  const refs = result.references, order = p.materialOrder;
  if (!Array.isArray(refs) || !Array.isArray(order) || order.length !== refs.length
    || new Set(order).size !== order.length || refs.some(item => !item || typeof item.id !== "string" || typeof item.mimeType !== "string")
    || new Set(refs.map(item => item.id)).size !== refs.length
    || refs.some(item => !item.mimeType.startsWith("image/") || !order.includes(`reference:${item.id}`))) return "原参考图顺序或身份不完整，请回到原生成方案核对。";
  for (const key of ["modelName", "aspectRatio", "resolution", "platformUrl"]) {
    if (typeof p[key] !== "string" || !p[key]) return "原图片参数或项目快照不完整，未使用当前工作台参数替代。";
  }
  // A directly bound local project may legitimately have no catalog IDs.
  if (["platformWorkspaceId", "platformProjectId"].some(key => typeof p[key] !== "string")) return "原图片项目绑定字段缺失，未猜测当前目标。";
  if (["autoPortraitAudit", "networkEnabled", "promptOptimizer", "draftMode", "smartBalance"].some(key => typeof p[key] !== "boolean")
    || !p.inspiration || typeof p.inspiration !== "object" || Array.isArray(p.inspiration)) return "原图片审核或高级设置缺失，未采用其他草稿的设置。";
  if (p.imageBackground !== undefined && !validImageBackground(p.imageBackground)) return "原图片背景设置无法确认，未采用当前工作台或默认值替代。";
  return null;
}
