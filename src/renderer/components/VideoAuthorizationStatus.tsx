import { CheckCircle2, LoaderCircle, ShieldAlert } from "lucide-react";
import type { VideoReferenceAuthorization } from "../../shared/video-reference-authorization";

/** Same compact status everywhere. Failure explanations are keyboard/touch
 * accessible, not hidden in a hover-only tooltip or another confirmation. */
export function VideoAuthorizationStatus({ state }: { state?: VideoReferenceAuthorization }) {
  const status = state?.status ?? "idle";
  const label = status === "authorizing" ? "正在授权" : status === "authorized" ? "视频已授权"
    : status === "not-required" ? "无需人像授权" : status === "failed" ? "授权失败"
      : status === "needs-human" ? "授权待处理" : "等待授权";
  const Icon = status === "authorizing" ? LoaderCircle : status === "authorized" || status === "not-required" ? CheckCircle2 : ShieldAlert;
  return <details className={`video-authorization-status video-authorization-${status}`}>
    <summary aria-label={label} title={state?.message}><Icon size={12} /><span>{label}</span></summary>
    <p>{state?.message || "加入生成参考后自动申请视频授权；查看历史或分析文件不会上传。"}</p>
  </details>;
}
