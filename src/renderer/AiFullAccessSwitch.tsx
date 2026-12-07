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
  const toggle = async () => {
    if (locked.current || disabled || busy && !enabled) return;
    locked.current = true; setPending(true); setError(""); onPending(true);
    try {
      const workspace = await window.xinying.ai.setFullAccess(conversation.id, !enabled);
      if (mounted.current) onChanged(workspace);
    } catch (cause) { if (mounted.current) setError(userFacingError(cause)); }
    finally { locked.current = false; if (mounted.current) setPending(false); onPending(false); }
  };
  const description = enabled ? "当前对话可直接给出文件夹路径分析；素材会发送给已配置模型，音轨转写另计 API 费用。可随时关闭；删除、脚本与付费生成仍单独确认。"
    : "开启后可按聊天指令读取各磁盘普通文件、看图和分析音轨，无需逐个目录授权。素材会发送给已配置模型，音轨转写另计 API 费用。";
  return <div className={`ai-composer-access${compact ? " ai-composer-access-compact" : ""}`}>
    <div className="ai-access-row">
      <button type="button" role="switch" aria-label="完全访问" aria-checked={enabled} aria-busy={pending}
        aria-describedby="ai-full-access-description" title={description} className="ai-full-access-switch" data-enabled={enabled}
        disabled={disabled || pending || busy && !enabled} onClick={() => void toggle()}>
        {enabled ? <ShieldCheck size={15} /> : <ShieldOff size={15} />}<span>完全访问</span>
        <span className="ai-access-track" aria-hidden="true"><span /></span>
      </button>
      <span className={compact ? "sr-only" : "ai-access-state"} role="status" title={description}>{pending ? "正在更新权限…" : enabled ? "当前对话已开启" : "未开启"}</span>
    </div>
    <p id="ai-full-access-description" className="sr-only">{description}</p>
    {error && <p className="ai-error" role="alert">{error}</p>}
  </div>;
}
