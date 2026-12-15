import { useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import type { OfficialMcpStatus, PlatformResultSource } from "../../shared/contracts";

export function ResultLibrarySync({ projectId, source, run, unavailableReason, successLabel }: {
  projectId?: string;
  source: PlatformResultSource;
  run: (action: () => Promise<unknown>, success?: string) => Promise<void>;
  unavailableReason?: string;
  successLabel?: string;
}) {
  const gate = useRef(false);
  const active = useRef(true);
  const scope = useRef({ projectId, source, revision: 0 });
  if (scope.current.projectId !== projectId || scope.current.source !== source) {
    scope.current = { projectId, source, revision: scope.current.revision + 1 };
  }
  const [syncing, setSyncing] = useState(false);
  const [notice, setNotice] = useState<{ revision: number; text: string; neutral: boolean } | null>(null);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; scope.current.revision++; };
  }, []);
  useEffect(() => { setNotice(null); }, [projectId, source]);
  const label = source === "personal" ? "我的生成" : "项目素材库（全员）";
  const sync = async () => {
    if (!projectId || gate.current) return;
    const revision = scope.current.revision;
    const current = () => active.current && scope.current.revision === revision;
    gate.current = true;
    setSyncing(true);
    setNotice(null);
    try {
      // The host may deliberately preserve a local-only view. Do not emit a
      // blanket success toast before reading this exact scope's outcome.
      await run(async () => {
        const result = await window.xinying.results.sync(projectId, source);
        if (!current()) return result;
        let status: OfficialMcpStatus | undefined;
        const statusAvailable = typeof window.xinying.officialMcp?.status === "function";
        if (statusAvailable) {
          try { status = await window.xinying.officialMcp.status(); }
          catch {
            if (current()) setNotice({ revision, text: "结果已刷新，暂无法确认同步范围；已有缓存保留。", neutral: true });
            return result;
          }
        }
        if (!current()) return result;
        const state = status?.resultLibrarySync;
        const matched = state?.projectId === projectId && state.source === source && ["complete", "partial", "local-only"].includes(state.state);
        if (statusAvailable && !matched) {
          setNotice({ revision, text: "结果已刷新，暂无法确认同步范围；已有缓存保留。", neutral: true });
          return result;
        }
        const localOnly = matched && state.state === "local-only";
        const partial = matched && state.state === "partial";
        const fallback = localOnly
          ? "本机已确认结果已刷新；官方当前会话不允许读取远端历史，可使用全员项目素材库，原缓存保留。"
          : partial ? "部分对话素材未在项目列表返回；已刷新可读取结果，原缓存保留。"
          : successLabel ?? (source === "personal" ? "当前对话生成素材已同步" : "项目全员图片与视频已同步");
        setNotice({ revision, text: matched && state.message ? state.message : fallback, neutral: localOnly || partial });
        return result;
      });
    } finally { gate.current = false; if (active.current) setSyncing(false); }
  };
  const feedback = notice?.revision === scope.current.revision ? notice : null;
  return <div className="result-library-sync">
    <button type="button" className="button primary" title={unavailableReason} disabled={!projectId || syncing} onClick={() => void sync()} aria-busy={syncing}>
      <RefreshCw size={16} className={syncing ? "spinning" : ""} />{syncing ? "正在同步…" : `同步${label}`}
    </button>
    {syncing && <small role="status">通道占用时最多等待 30 秒；随后分页读取，已有素材保留，不会重新生成。</small>}
    {!syncing && feedback && <small role={feedback.neutral ? "status" : undefined} aria-live="polite">{feedback.text}</small>}
    {!syncing && !feedback && unavailableReason && <small role="status">{unavailableReason}</small>}
  </div>;
}
