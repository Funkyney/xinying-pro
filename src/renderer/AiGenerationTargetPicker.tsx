import { Building2, ChevronDown } from "lucide-react";
import type { AiConversation } from "../shared/ai-contracts";
import { generationTargetDescription, generationTargetShortId } from "../shared/ai-generation-target-label";

/** One selector for the entire application, never a second per-chat binding. */
export function AiGenerationTargetPicker({ conversation, busy, onSelect }: {
  conversation: AiConversation; busy: boolean; onSelect(): void;
}) {
  const target = conversation.generationTarget;
  return <section className="ai-target-picker" aria-label="AI 导演生成目标">
    <button type="button" className="ai-target-summary" disabled={busy} aria-haspopup="dialog"
      title={target ? generationTargetDescription(target) : "选择全应用共用的生成项目"} onClick={onSelect}>
      <Building2 size={16} /><span><small>与工作台共用生成目标</small><strong>{target?.name ?? "选择项目与对话"}</strong>
        <span>{target?.sessionId ? `MCP 会话 ${generationTargetShortId(target.sessionId)}` : "可先创作；生成前需选择或新建 MCP 会话"}</span>
      </span><ChevronDown size={15} />
    </button>
  </section>;
}
