import { useEffect, useRef, useState } from "react";

/** A manual, no-cost diagnostic, not a generation precondition or an automatic
 * page probe. The main process checks the saved target before and after it. */
export function WebComposerCheck({ projectId, platformUrl }: { projectId: string; platformUrl?: string | null }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const revision = useRef(0);
  useEffect(() => { revision.current++; setMessage(""); setBusy(false); return () => { revision.current++; }; }, [projectId, platformUrl]);
  const check = async () => {
    if (!platformUrl || busy) return;
    const version = revision.current;
    setBusy(true); setMessage("");
    try {
      const result = await window.xinying.inspectWebComposer(projectId, platformUrl);
      if (version === revision.current) setMessage(result.presentation === "revealed"
        ? "所选空会话编辑器可用，检查后已恢复显示；未上传或生成"
        : "当前编辑器绑定所选会话；未上传或生成");
    } catch (error) {
      if (version === revision.current) setMessage(error instanceof Error ? error.message : "编辑器检查未完成；未上传或生成");
    } finally { if (version === revision.current) setBusy(false); }
  };
  return <span className="web-composer-check">
    <button type="button" className="button ghost" disabled={busy || !platformUrl} onClick={() => void check()}
      title="检查当前网页是否绑定所选会话；不匹配时仅查询该会话的状态与类型。不导航、不上传、不填写、不生成">
      {busy ? "检查编辑器中…" : "检查网页编辑器"}
    </button>
    {message && <small role="status">{message}</small>}
  </span>;
}
