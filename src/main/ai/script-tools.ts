import path from "node:path";
import { AI_MEDIA_RECIPE, resolveAiMediaBinary, type AiMediaBinaryName } from "./media-binaries";

/** Dependency information, not execution permission. Never consult another
 * app's PATH or expand model-supplied executable/environment placeholders. */
export function aiScriptTools(resolve: (name: AiMediaBinaryName) => string = name => resolveAiMediaBinary(name, { pathValue: "" })) {
  const common = {
    pathLookup: "disabled" as const,
    automaticInstall: false,
    executionAuthorized: false,
    sandboxed: false,
    note: "仅为依赖信息，不会运行脚本或授予权限。run_script仍须本轮完整读取、完全访问及独立原生确认；不继承Pro凭据。",
  };
  try {
    const ffmpeg = resolve("ffmpeg"), ffprobe = resolve("ffprobe");
    if (!path.isAbsolute(ffmpeg) || !path.isAbsolute(ffprobe)) throw new Error("Managed executable path must be absolute");
    return { ...common, media: { available: true, source: "pro-managed" as const,
      version: AI_MEDIA_RECIPE.version, ffmpeg, ffprobe,
      imageOutputExtensions: [".jpg", ".jpeg", ".png"], audioOutputExtensions: [".wav"],
      protocols: ["file", "pipe"],
      note: "脚本可显式传入上述绝对路径；PATH保持为空。支持真实JPEG、PNG图片与PCM/WAV输出，不支持网络协议。原Seedance20抽帧脚本的默认PNG输出可用，但其末帧分支只取结尾附近第一帧，不能当作精确最终帧；需要观察真实最终画面时优先view_video_endpoint的last端点。实际执行前仍需处理目标文件覆盖风险。" } };
  } catch {
    return { ...common, media: { available: false, source: "unavailable" as const, version: null,
      ffmpeg: null, ffprobe: null, imageOutputExtensions: [], audioOutputExtensions: [], protocols: [],
      note: "Pro管理的媒体组件不可用或不完整；没有回退系统PATH、其他应用或下载替代组件。可继续读取脚本，不能把依赖缺失当作执行成功。" } };
  }
}
