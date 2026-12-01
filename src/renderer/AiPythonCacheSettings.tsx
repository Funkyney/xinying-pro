import { useRef, useState } from "react";
import { RefreshCw, Trash2 } from "lucide-react";
import type { AiPythonCacheStatus } from "../shared/ai-contracts";
import { userFacingError } from "./interaction";

export function AiPythonCacheSettings() {
  const [status, setStatus] = useState<AiPythonCacheStatus | null>(null);
  const [working, setWorking] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const busy = useRef(false);
  const perform = async (recycle = false) => {
    if (busy.current || recycle && !status?.token) return;
    busy.current = true; setWorking(recycle ? "recycle" : "inspect"); setError(""); setMessage("");
    try {
      const next = recycle ? await window.xinying.ai.recyclePythonCache(status!.token!, true) : await window.xinying.ai.pythonCacheStatus();
      setStatus(next);
      if (recycle) setMessage("已移入系统回收站；下次使用时从随包原件重建，不会自动重跑旧脚本。清空回收站前可能仍占磁盘空间。");
    } catch (cause) { setError(userFacingError(cause)); if (recycle) setStatus(null); }
    finally { busy.current = false; setWorking(""); }
  };
  return <details className="ai-python-cache-settings ai-skills-section" onToggle={event => { if (event.currentTarget.open && !status) void perform(); }}>
    <summary>本地 Python 环境与缓存</summary>
    <div className="ai-python-cache-content" aria-label="Python 缓存维护" aria-busy={Boolean(working)}>
      <p className="ai-caption">仅维护 Pro 可重建的运行环境，不处理创作文件。查看占用不是完整性或 Mac 实机验证。</p>
      {status && (status.supported ? <><p className="ai-caption">{status.exists ? `${(status.bytes / 1024 ** 2).toFixed(1)} MB · ${status.files} 个文件 · ${status.environments} 个环境 · ${status.staging} 个未完成暂存` : "尚无私有缓存。需要时从随包原件准备，无须下载。"}</p><p className="ai-skill-path">{status.path}</p></> : <p className="ai-caption">当前平台使用随包运行组件，没有可清理的 Mac Python 私有缓存。不会删除安装资源。</p>)}
      <div className="ai-actions"><button type="button" disabled={Boolean(working)} onClick={() => void perform()}><RefreshCw size={14} />{working === "inspect" ? "正在检查占用…" : "刷新占用"}</button>{status?.supported && <button type="button" disabled={Boolean(working) || !status.token} onClick={() => void perform(true)}><Trash2 size={14} />{working === "recycle" ? "确认并移入回收站…" : "移入回收站，下次重建"}</button>}</div>
      {message && <p role="status" className="ai-notice">{message}</p>}{error && <p role="alert" className="ai-error">{error} 请刷新核对后再操作。</p>}
    </div>
  </details>;
}
