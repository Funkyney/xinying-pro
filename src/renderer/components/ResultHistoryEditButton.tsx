import { useEffect, useRef, useState } from "react";
import { Repeat2 } from "lucide-react";
import type { Project, ResultHistoryEditPreview } from "../../shared/contracts";
import { userFacingError } from "../interaction";

/** All sources, including the project-wide library, may expose an original
 * plan. Reading/copying it is not approval to upload or generate. */
export function ResultHistoryEditButton({ resultId, onEdited }: { resultId: string; onEdited(project: Project): Promise<void> }) {
  const live = useRef(false), pending = useRef(false);
  const prepared = useRef<ResultHistoryEditPreview | null>(null), copied = useRef<Project | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [preview, setPreview] = useState<ResultHistoryEditPreview | null>(null);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  async function edit(accepted?: ResultHistoryEditPreview) {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError("");
    try {
      if (copied.current) { await onEdited(copied.current); return; }
      const value = accepted ?? prepared.current ?? await window.xinying.results.prepareHistoryEdit(resultId);
      if (!live.current) return;
      prepared.current = value;
      if (!accepted && value.entry.editWarnings?.length) { setPreview(value); return; }
      const project = await window.xinying.results.copyHistoryEdit(value.selectionId, accepted ? true : undefined);
      if (!live.current) return;
      copied.current = project;
      await onEdited(project);
    } catch (cause) { if (live.current) setError(userFacingError(cause)); }
    finally { pending.current = false; if (live.current) setBusy(false); }
  }
  return <section className="result-history-edit" aria-label="官方结果重新编辑" aria-busy={busy}>
    {!preview ? <button type="button" className="button primary full" disabled={busy} onClick={() => void edit()}><Repeat2 size={16} />{busy ? "正在读取原生成信息…" : "重新编辑"}</button>
      : <div className="result-detail-section" aria-label="确认重新编辑草稿设置">
        <p>旧记录缺少部分开关。以下仅是本次新草稿的设置，仍可修改，不会提交生成。</p>
        <ul>{preview.entry.editWarnings?.map(warning => <li key={warning}>{warning}</li>)}</ul>
        <button type="button" className="button ghost" disabled={busy} onClick={() => { prepared.current = null; setPreview(null); }}>取消</button>
        <button type="button" className="button primary" disabled={busy} onClick={() => void edit(preview)}>{busy ? "正在准备草稿…" : "确认并重新编辑"}</button>
      </div>}
    {error && <p className="result-detail-empty" role="alert">{error}</p>}
    {error && !copied.current && <button type="button" className="button ghost" disabled={busy} onClick={() => { prepared.current = null; setPreview(null); void edit(); }}>重新读取原信息</button>}
    <p className="result-detail-empty">复制原方案到独立草稿；素材可替换、排序，生成前自行选择 MCP 对话。原结果不变。</p>
  </section>;
}
