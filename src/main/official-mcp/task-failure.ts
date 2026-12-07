import type { JsonObject } from "./transport";

/** Only the documented normalized customer-facing error is displayable.
 * Legacy raw err_msg gets a narrow known-message projection, never a dump. */
export function officialTaskFailureMessage(data: JsonObject, cancelled = false): string {
  const error = data.error;
  let reason: string | undefined;
  if (error && typeof error === "object" && !Array.isArray(error)
    && ["content_policy", "unknown", "unsupported_task_type"].includes(error.code)
    && typeof error.message === "string" && error.message.length <= 512
    && !/[\u0000-\u001f\u007f<>]|https?:|file:|[a-z]:[\\/]|[\\/](?:Users|home|tmp)[\\/]|token|secret|cookie|authorization|bearer|api[_ -]?key|密码|密钥/i.test(error.message)) {
    reason = error.message.trim();
  }
  if (!reason && typeof data.err_msg === "string" && data.err_msg.length <= 512
    && /^自动图片人像审核失败[，,。\s]*(?:请前往角色库查看具体原因)?[。\s]*$/.test(data.err_msg)) {
    reason = "自动图片人像审核失败，请前往角色库查看具体原因";
  }
  return reason ? `官方${cancelled ? "任务已取消" : "生成失败"}：${reason}；未重新生成`
    : `官方任务${cancelled ? "已取消" : "生成失败，未返回可安全展示的具体原因"}；未重新生成`;
}
