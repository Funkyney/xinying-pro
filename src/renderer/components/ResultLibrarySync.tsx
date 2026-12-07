import { useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import type { PlatformResultSource } from "../../shared/contracts";

export function ResultLibrarySync({ projectId, source, run, unavailableReason, successLabel }: {
  projectId?: string;
  source: PlatformResultSource;
  run: (action: () => Promise<unknown>, success?: string) => Promise<void>;
  unavailableReason?: string;
  successLabel?: string;
}) {
  const gate = useRef(false);
  const [syncing, setSyncing] = useState(false);
  const label = source === "personal" ? "我的生成" : "项目素材库（全员）";
  const sync = async () => {
    if (!projectId || gate.current) return;
    gate.current = true;
    setSyncing(true);
    try {
      await run(() => window.xinying.results.sync(projectId, source), successLabel ?? (source === "personal" ? "当前对话生成素材已同步" : "项目全员图片与视频已同步"));
    } finally { gate.current = false; setSyncing(false); }
  };
  return <div className="result-library-sync">
    <button type="button" className="button primary" title={unavailableReason} disabled={!projectId || syncing} onClick={() => void sync()} aria-busy={syncing}>
      <RefreshCw size={16} className={syncing ? "spinning" : ""} />{syncing ? "正在同步…" : `同步${label}`}
    </button>
    {syncing && <small role="status">通道占用时最多等待 30 秒；随后分页读取，已有素材保留，不会重新生成。</small>}
    {!syncing && unavailableReason && <small role="status">{unavailableReason}</small>}
  </div>;
}
