import { useEffect, useRef, useState } from "react";
import type { AiChatGenerationEditSource } from "../shared/ai-contracts";
import type { AiChatResultSelection } from "./AiChatGeneration";
import { ImageResultEditor } from "./components/ImageResultEditor";
import { userFacingError } from "./interaction";

/** Explicit, read-only source lookup followed by the very same editor used in
 * the result library. Its durable drafts/requests are private to this result. */
export function AiChatResultEditor({ conversationId, selection, onClose }: {
  conversationId: string; selection: AiChatResultSelection; onClose(): void;
}) {
  const [source, setSource] = useState<AiChatGenerationEditSource | null>(null), [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0), [submitted, setSubmitted] = useState(0);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    let live = true; setSource(null); setError(""); setSubmitted(0); panel.current?.focus({ preventScroll: true });
    void window.xinying.ai.editChatGenerationResult(conversationId, selection.submissionId, selection.resultId).then(value => {
      if (!live) return;
      if (value.result.id !== selection.resultId || value.result.mediaKind !== "image") throw Error("编辑来源与所选图片不一致，未打开其他记录");
      setSource(value);
    }).catch(cause => { if (live) setError(userFacingError(cause)); });
    return () => { live = false; };
  }, [conversationId, selection.submissionId, selection.resultId, attempt]);
  return <section ref={panel} tabIndex={-1} className="ai-chat-result-editor" aria-label={`重新编辑图片 ${selection.name}`}>
    <header><h2>重新编辑</h2><p>原图片任务的提示词、素材和参数。独立保存草稿，不改动聊天和当前生成方案。</p></header>
    {error ? <><p className="ai-error" role="alert">{error}</p><button type="button" onClick={() => setAttempt(value => value + 1)}>重试读取原记录</button><button type="button" onClick={onClose}>返回图片</button></>
      : submitted ? <><p role="status">已加入 {submitted} 条新任务，请在任务队列查看实际提交状态。原结果未改变。</p><button type="button" onClick={onClose}>返回图片</button></>
      : source ? <ImageResultEditor key={`${conversationId}:${selection.submissionId}:${selection.resultId}`} result={source.result} initial={source.initial} onClose={onClose} onSubmitted={setSubmitted}
        submission={{ submit: input => window.xinying.ai.reuseChatGenerationResult(conversationId, selection.submissionId, selection.resultId, input),
          state: requestId => window.xinying.ai.reuseChatGenerationState(conversationId, selection.submissionId, selection.resultId, requestId) }}
        onImportChatImage={(reference, requestId) => window.xinying.ai.referenceChatImageForEdit(conversationId, selection.submissionId, selection.resultId, requestId, reference)} />
      : <p role="status">正在读取这张图片的原始生成记录…</p>}
  </section>;
}
