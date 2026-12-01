import type { AiGenerationTarget } from "../shared/ai-contracts";

/** Display the supplied snapshot, not the global toolbar/current workbench.
 * Historical submissions must continue to identify their original target. */
export function AiGenerationBindingIdentity({ target }: { target: AiGenerationTarget }) {
  return <dl className="ai-binding-identity" aria-label="生成目标绑定标识">
    <div><dt>本地草稿</dt><dd>{target.name}</dd></div>
    <div><dt>心影项目 ID</dt><dd>{target.remoteProjectId}</dd></div>
    <div><dt>心影会话</dt><dd>{target.sessionId || "尚未选择"}</dd></div>
  </dl>;
}
