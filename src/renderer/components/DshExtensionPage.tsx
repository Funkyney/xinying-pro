import { useEffect, useRef, useState } from "react";
import { Bot, CheckCircle2, Download, RefreshCw, ShieldAlert } from "lucide-react";
import type { DshExtensionStatus } from "../../shared/contracts";
import { InteractionGate, userFacingError } from "../interaction";
import { EmbeddedMobileAccessPanel } from "./EmbeddedMobileAccessPanel";

const stateLabel: Record<DshExtensionStatus["state"], string> = {
  "not-installed": "未安装",
  installed: "已安装",
  "update-available": "可更新",
  conflict: "配置冲突",
  "source-missing": "资源缺失",
  disabled: "预览模式",
};

export function DshExtensionPage() {
  const [status, setStatus] = useState<DshExtensionStatus | null>(null);
  const [operation, setOperation] = useState<"read" | "install" | "mobile" | null>("read");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const gate = useRef(new InteractionGate());

  useEffect(() => {
    let active = true;
    void window.xinying.dshExtension.status().then(
      (value) => { if (active) setStatus(value); },
      (cause) => { if (active) setError(userFacingError(cause)); },
    ).finally(() => { if (active) setOperation(null); });
    return () => { active = false; };
  }, []);

  const run = async (action: "read" | "install" | "mobile") => {
    if (!gate.current.tryEnter()) return;
    setOperation(action);
    setError("");
    setMessage("");
    try {
      const extension = window.xinying.dshExtension;
      if (action === "mobile") {
        await extension.installMobile();
        setMessage("手机任务页已安装。重新打开已配对的 DSH Mobile 页面，在导航中选择心影Pro。");
        return;
      }
      const result = await (action === "install" ? extension.install() : extension.status());
      setStatus(result);
      if (action === "install" && result.state === "installed") setMessage("安装完成。请在当前任务结束后重启 DeepSeek Harness，在新会话使用心影Pro。");
    } catch (cause) {
      setError(userFacingError(cause));
    } finally {
      gate.current.leave();
      setOperation(null);
    }
  };

  const actionLabel = status?.state === "update-available" ? "更新 DeepSeek Harness 扩展"
    : status?.state === "installed" ? "重新安装" : "安装到 DeepSeek Harness";

  return <div className="codex-extension-page">
    <div className="page-heading">
      <div><h1>DeepSeek Harness 扩展</h1><p>在 DeepSeek Harness 中使用本机心影Pro的项目、素材和生成工具。</p></div>
      <button className="button ghost" disabled={Boolean(operation)} onClick={() => void run("read")}><RefreshCw size={15} className={operation === "read" ? "spinning" : ""} />刷新状态</button>
    </div>
    <section className="codex-extension-hero panel">
      <div className="codex-extension-icon"><Bot size={38} /></div>
      <div className="codex-extension-summary">
        <div><span className={"extension-state extension-" + (status?.state ?? "loading")}><span />{status ? stateLabel[status.state] : operation === "read" ? "检测中" : "读取失败"}</span></div>
        <h2>心影Pro MCP + DeepSeek Harness Skill</h2>
        <p>{status?.message ?? (error ? "请检查配置目录权限后刷新状态。" : "正在检测本机 DeepSeek Harness 扩展目录…")}</p>
      </div>
      <div className="codex-extension-actions">
        <button className="button primary" disabled={!status?.available || Boolean(operation)} onClick={() => void run("install")}>
          {operation === "install" ? <RefreshCw size={16} className="spinning" /> : <Download size={16} />}
          {operation === "install" ? "安装中…" : actionLabel}
        </button>
      </div>
    </section>
    {message && <div className="extension-notice success" role="status"><CheckCircle2 size={17} /><span>{message}</span></div>}
    {error && <div className="extension-notice error" role="alert"><ShieldAlert size={17} /><span>{error}</span></div>}
    <div className="codex-extension-grid">
      <section className="panel extension-detail-card"><h3>安装状态</h3><dl>
        <div><dt>APP 内置版本</dt><dd>{status?.currentVersion ?? "—"}</dd></div>
        <div><dt>已安装版本</dt><dd>{status?.installedVersion ?? "未安装"}</dd></div>
        <div><dt>MCP 配置</dt><dd>{status?.mcpConfigured ? "已写入（" + status.mcpServerName + "）" : "未写入"}</dd></div>
      </dl></section>
      <section className="panel extension-detail-card"><h3>本机位置</h3><dl>
        <div><dt>Skill</dt><dd title={status?.skillPath}>{status?.skillPath ?? "—"}</dd></div>
        <div><dt>配置文件</dt><dd title={status?.configPath}>{status?.configPath ?? "—"}</dd></div>
        <div><dt>CLI 启动器</dt><dd title={status?.launcherPath ?? undefined}>{status?.launcherPath ?? "安装时生成"}</dd></div>
      </dl></section>
      <section className="panel extension-detail-card extension-workflow-card"><h3>使用方式</h3><ol>
        <li><b>1</b><span>在心影Pro内登录自己的心影账号。</span></li>
        <li><b>2</b><span>安装扩展，重启 DeepSeek Harness 后新建会话。</span></li>
        <li><b>3</b><span>完成 Seedance 提示词后，使用 xinying-pro-dsh 或直接要求用心影Pro生成。</span></li>
      </ol></section>
    </div>
    <EmbeddedMobileAccessPanel />
  </div>;
}

