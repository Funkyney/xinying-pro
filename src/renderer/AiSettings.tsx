import { useEffect, useRef, useState } from "react";
import { Bot, KeyRound, RefreshCw, ShieldCheck } from "lucide-react";
import type { AiStatus } from "../shared/ai-contracts";
import { userFacingError } from "./interaction";
import "./ai-director.css";
import { AiSkillsSettings } from "./AiSkillsSettings";
import { AiPythonCacheSettings } from "./AiPythonCacheSettings";
import { AiAudioTranscriptionSettings } from "./AiAudioTranscription";
import { AiAttachmentStorageSettings } from "./AiAttachmentStorageSettings";
import { AiApiDiagnosticsSettings } from "./AiApiDiagnosticsSettings";
import { ManagedBackupSettings } from "./ManagedBackupSettings";

export function AiSettings() {
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [baseUrl, setBaseUrl] = useState("https://api.openai.com/v1");
  const [apiKey, setApiKey] = useState("");
  const [working, setWorking] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [diagnosing, setDiagnosing] = useState(false);
  const lock = useRef(false), alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    let live = true;
    void window.xinying.ai.status().then(value => { if (live) { setStatus(value); setBaseUrl(value.baseUrl); } }).catch(cause => { if (live) setError(userFacingError(cause)); });
    return () => { live = false; alive.current = false; };
  }, []);
  const perform = async (action: "save" | "test" | "clear") => {
    if (lock.current || diagnosing) return;
    if (action === "test" && !confirm("将使用已保存的 API 向 GPT‑6.1 Sol 发送一条短连接测试，消耗少量 Token。继续？")) return;
    if (action === "clear" && !confirm("删除这台电脑保存的 AI API Key？对话和心影授权会保留。")) return;
    lock.current = true; setWorking(action); setError(""); setMessage("");
    try {
      const next = action === "save" ? await window.xinying.ai.configure({ baseUrl, ...(apiKey.trim() ? { apiKey } : {}) })
        : action === "test" ? await window.xinying.ai.test() : await window.xinying.ai.clearKey();
      if (!alive.current) return;
      setStatus(next); setBaseUrl(next.baseUrl); setApiKey("");
      setMessage(action === "save" ? "已加密保存在本机，尚未消耗 Token 进行验证。" : action === "test" ? next.verificationNote : "已删除本机 API Key，对话已保留。");
    } catch (cause) { if (alive.current) setError(userFacingError(cause)); }
    finally { lock.current = false; if (alive.current) setWorking(""); }
  };
  return <section className="ai-settings-section" aria-label="AI 导演设置">
    <div className="page-heading"><div><span className="eyebrow">AI DIRECTOR</span><h1><Bot size={28} /> 内置 AI 导演</h1><p>使用自己的 API，在心影Pro中直接对话。与外部 Codex 的账号、配置和历史完全独立。</p></div><span className="ai-state">{status?.configured ? "已配置" : "待配置"}</span></div>
    <form className="ai-settings-form" onSubmit={event => { event.preventDefault(); void perform("save"); }}>
      <label>服务地址<input aria-label="AI 服务地址" type="url" value={baseUrl} onChange={event => setBaseUrl(event.target.value)} spellCheck={false} autoComplete="off" placeholder="https://api.openai.com/v1" /></label>
      <label>API Key<input aria-label="AI API Key" type="password" value={apiKey} onChange={event => setApiKey(event.target.value)} autoComplete="new-password" placeholder={status?.configured ? `已保存 ${status.maskedKey}，留空保持不变` : "仅保存在本机系统安全存储"} /></label>
      <div className="ai-settings-facts"><span><Bot size={16} /> GPT‑6.1 Sol · 不自动换模型</span><span><ShieldCheck size={16} /> {status?.secureStorageAvailable ? "系统加密存储可用" : "正在检查安全存储"}</span><span>官方引擎 {status?.runtimeVersion ?? "…"} · {status?.runtimeAvailable ? "已随 Pro 安装" : "检测中或未安装"}</span></div>
      <p className="ai-caption">更换服务地址需重新输入对应密钥。兼容 API 必须支持 Responses 协议；保存配置或快速测试不代表图片、工具和 Skill 全部兼容，可在下方逐项验证。</p>
      <div className="ai-actions"><button type="submit" className="primary" disabled={Boolean(working) || diagnosing || !baseUrl.trim() || !status?.secureStorageAvailable}><KeyRound size={16} />{working === "save" ? "保存中…" : "保存 API 配置"}</button><button type="button" disabled={Boolean(working) || diagnosing || !status?.configured} onClick={() => void perform("test")}><RefreshCw size={16} />{working === "test" ? "正在验证模型…" : "快速测试模型（少量 Token）"}</button><button type="button" disabled={Boolean(working) || diagnosing || !status?.configured} onClick={() => void perform("clear")}>删除密钥</button></div>
      {message && <p className="ai-notice" role="status">{message}</p>}{error && <p className="ai-error" role="alert">{error}</p>}
    </form>
    <AiApiDiagnosticsSettings configured={Boolean(status?.configured)} disabled={Boolean(working)} onBusy={setDiagnosing} />
    <AiAudioTranscriptionSettings />
    <AiSkillsSettings />
    <AiPythonCacheSettings />
    <AiAttachmentStorageSettings />
    <ManagedBackupSettings />
  </section>;
}
