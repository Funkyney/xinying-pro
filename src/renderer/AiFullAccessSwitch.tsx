import { useEffect, useRef, useState } from "react";
import { ShieldCheck, ShieldOff } from "lucide-react";
import type { AiConversation, AiWorkspaceGrant } from "../shared/ai-contracts";
import { hasAiFullAccess } from "../shared/ai-access";
import { userFacingError } from "./interaction";

export function AiFullAccessSwitch({ conversation, busy, disabled, compact = false, onChanged, onPending }: {
  conversation: AiConversation; busy: boolean; disabled: boolean; compact?: boolean;
  onChanged(workspace: AiWorkspaceGrant | null): void; onPending(pending: boolean): void;
}) {
  const [pending, setPending] = useState(false), [error, setError] = useState("");
  const mounted = useRef(false), locked = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const enabled = hasAiFullAccess(conversation.workspace);
  const referenceUpload = conversation.workspace?.platformUpload === true;
  const update = async (nextEnabled: boolean) => {
    if (locked.current || disabled || busy && nextEnabled) return;
    locked.current = true; setPending(true); setError(""); onPending(true);
    try {
      const workspace = await window.xinying.ai.setFullAccess(conversation.id, nextEnabled);
      if (mounted.current) onChanged(workspace);
    } catch (cause) { if (mounted.current) setError(userFacingError(cause)); }
    finally { locked.current = false; if (mounted.current) setPending(false); onPending(false); }
  };
  const analysisDescription = "可按聊天指令读取普通文件、看图和分析音轨；素材会发送给已配置模型，音轨转写另计 API 费用。";
  const referenceDescription = "纳入生成方案或参考的素材，可在点击生成前上传心影并自动申请视频审核；普通聊天分析附件不会因此上传心影，审核结果以官方为准。";
  const description = enabled ? referenceUpload ? `${analysisDescription}${referenceDescription}可随时关闭；不自动提交收费生成。`
    : `${analysisDescription}当前尚未允许参考素材自动上传送审；点击“开启参考自动送审”可单独补充确认，无需关闭现有分析权限。`
    : `开启前会明确确认文件分析与生成参考上传权限。${analysisDescription}${referenceDescription}`;
  return <div className={`ai-composer-access${compact ? " ai-composer-access-compact" : ""}`}>
    <div className="ai-access-row">
      <button type="button" role="switch" aria-label="完全访问" aria-checked={enabled} aria-busy={pending}
        aria-describedby="ai-full-access-description" title={description} className="ai-full-access-switch" data-enabled={enabled}
        disabled={disabled || pending || busy && !enabled} onClick={() => void update(!enabled)}>
        {enabled ? <ShieldCheck size={15} /> : <ShieldOff size={15} />}<span>完全访问</span>
        <span className="ai-access-track" aria-hidden="true"><span /></span>
      </button>
      {enabled && !referenceUpload && <button type="button" className="ai-full-access-switch ai-reference-upload-upgrade"
        aria-label="开启参考自动送审" aria-busy={pending} title="仅补充本对话生成参考的上传送审许可；普通聊天分析附件不上传心影，已有方案与草稿保留。"
        disabled={disabled || pending || busy} onClick={() => void update(true)}>开启参考自动送审</button>}
      <span className={compact ? "sr-only" : "ai-access-state"} role="status" title={description}>{pending ? "正在更新权限…" : enabled ? referenceUpload ? "当前对话已开启 · 参考自动送审已允许" : "当前对话已开启 · 仅素材分析" : "未开启"}</span>
    </div>
    <p id="ai-full-access-description" className="sr-only">{description}</p>
    {error && <p className="ai-error" role="alert">{error}</p>}
  </div>;
}
