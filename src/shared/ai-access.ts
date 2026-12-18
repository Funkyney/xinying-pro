import type { AiWorkspaceGrant } from "./ai-contracts";

/** All three conditions are required; old grants never gain new privileges. */
export function hasAiFullAccess(grant: AiWorkspaceGrant | null | undefined): boolean {
  return grant?.mode === "full-access" && grant.cloudAnalysis === true && grant.automaticAnalysis === true;
}

export function aiWorkspacePrompt(grant: AiWorkspaceGrant | null): string {
  if (hasAiFullAccess(grant)) return `\n\n[Pro完全访问已开启（当前AI对话）：默认相对路径基准为${grant!.root}，不是访问范围限制。用户在聊天中给出的其他磁盘或文件夹绝对路径也已允许，可直接用Pro文件工具按需列目录、读取文档、view_image查看图片、抽取视频画面，无需再让用户选择目录或重复开启云端分析。仅引用音频来生成演唱不需要先转写；音量/静音分析可用本机analyze_audio，不上传原音频、不调用转写API。确需歌词/台词文字时才按需transcribe_audio，统一许可已包含这项单独收费的音轨分析，不需重复申请；先查已有转写，失败不阻塞不依赖歌词的创作，不能把转写冒充音乐旋律、音色或节拍分析。不要扫描全盘；先查看用户指定的具体目录并实际读取相关素材，再写基于素材的提示词。敏感路径与系统权限仍受保护。${grant!.platformUpload ? "本对话已明确允许生成参考自动上传：仅纳入生成方案或参考的素材，可在点击生成前通过官方MCP上传心影、申请视频人像审核并回绑；普通聊天分析附件、本地浏览或打开历史不会因此上传心影。自动申请不代表官方审核通过，不能关闭审核或绕过失败。删除、覆盖、执行脚本和付费生成不由此自动批准。" : "本对话尚未允许向心影上传生成参考；可提示用户在完全访问旁一次性开启参考自动送审，不要要求每条视频重复手动授权。删除、覆盖、执行脚本、心影上传和付费生成不由此自动批准。"}当前授权状态优先于历史中的未授权提示。]`;
  return grant?.cloudAnalysis ? `\n\n[Pro工作区：${grant.root}；模式：${grant.mode}；已允许云端分析，但不代表心影上传授权。]`
    : "\n\n[未授权工作区的云端分析；不要尝试读取本地资料。可提示用户打开输入框下方的完全访问。]";
}
