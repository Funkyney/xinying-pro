import { useEffect, useRef, useState } from "react";
import type { GenerationCapabilities, GenerationOptions, ProjectMode } from "../../shared/contracts";
import { generationOptions } from "../../shared/generation-options";
import { modelProfile } from "../../shared/model-profiles";

export function AdvancedGenerationControls({ value, onChange, showInspiration = true }: {
  value: GenerationOptions & { modelName?: string; mode?: ProjectMode; networkEnabled?: boolean };
  onChange: (next: GenerationOptions & { resolution?: string; videoFormat?: "mp4" | "mov" }) => void;
  showInspiration?: boolean;
}) {
  const [capabilities, setCapabilities] = useState<GenerationCapabilities | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const mode = value.mode ?? (modelProfile(value.modelName)?.outputKind === "image" ? "image-generation" : "reference-to-video");
  const selection = `${mode}:${value.modelName ?? ""}`;
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const requestRef = useRef(0);
  useEffect(() => { setCapabilities(null); setError(""); setLoading(false); requestRef.current++; }, [selection]);
  const options = generationOptions(value);
  // Verified baseline prevents unsupported Seedance options before a manual
  // sync. Live account-specific capability flags always take precedence.
  const unavailable = { autoPortraitAudit: false, promptOptimizer: false, draftMode: false, smartBalance: false, inspiration: false };
  const liveModel = capabilities?.models.find((item) => item.name === value.modelName);
  const model = capabilities ? liveModel ?? unavailable
    : (/^Seedance 2\.(?:0|5)\s/.test(value.modelName ?? "") ? {
      autoPortraitAudit: true, promptOptimizer: false, draftMode: value.modelName?.includes("Seedance 2.5") === true,
      smartBalance: true, inspiration: true,
    } : modelProfile(value.modelName)?.outputKind === "image" ? { autoPortraitAudit: false, promptOptimizer: false, draftMode: false, smartBalance: false, inspiration: false } : undefined);
  const switches = [
    { key: "autoPortraitAudit", label: "自动图片人像审核", note: "图片直接交由心影自动审核，不再单独上传授权。含人物视频使用独立授权流程；官方能力未确认时停止，不改走网页。" },
    { key: "promptOptimizer", label: "提示词优化", note: "由心影自动润色提示词；需要严格执行定稿提示词时请关闭。" },
    { key: "draftMode", label: "样片模式", note: "先生成 480P MP4 样片，支持在有效期内二次渲染高清版本；完成后可在结果库点击样片升级，选择 1080p 或 4K，以官方支持与回执为准。" },
    { key: "smartBalance", label: "智能均衡模式", note: "1080p / 4K 下由官网启用均衡高清流程，可能延长生成时间；480p / 720p 不启用该高清阶段。样片模式强制关闭。" },
  ] as const;
  const transmission = liveModel?.optionTransmission;
  const mappingLabel = (method: NonNullable<typeof transmission>["networkEnabled"]["on"]): string => ({
    "request-field": "接口已声明字段",
    "verified-field": "MCP 实测映射，提交后核对官方回显",
    "declared-default": "仅与官方声明默认值一致，未发送独立开关",
    "fixed-off": "功能关闭且无须发送开关",
    "unconfirmed": "有效请求映射尚未核实，提交前会停止",
  })[method];
  const transportChoices = transmission ? [
    ...(typeof value.networkEnabled === "boolean" ? [{ label: "联网搜索", enabled: value.networkEnabled, method: transmission.networkEnabled[value.networkEnabled ? "on" : "off"] }] : []),
    ...(mode !== "image-generation" && !options.draftMode ? [{ label: "智能均衡", enabled: options.smartBalance, method: transmission.smartBalance[options.smartBalance ? "on" : "off"] }] : []),
  ] : [];
  return <div className="advanced-generation-controls">
    <div className="panel-heading compact"><h3>官网高级配置</h3><button type="button" className="button ghost" disabled={loading} onClick={async () => {
      const request = ++requestRef.current, current = () => request === requestRef.current && selectionRef.current === selection;
      setLoading(true); setError("");
      try { const result = await window.xinying.generationCapabilities(mode); if (current()) setCapabilities(result); }
      catch (cause) { if (current()) setError(cause instanceof Error ? cause.message : "读取官方模型选项失败，请检查 MCP 连接"); }
      finally { if (current()) setLoading(false); }
    }}>{loading ? "读取中…" : "同步官网选项"}</button></div>
    {capabilities?.source === "official-mcp" && <small className="muted-text">来自官方 MCP 模型目录；声明支持不等于提交接口已开放，提交前仍独立校验，不自动改动已选参数。{liveModel?.unavailableReason ?? (!liveModel ? " 当前目录未匹配所选模型。" : "")}</small>}
    {!!transportChoices.length && <div className="official-option-transmission form-stack" aria-label="当前选项的 MCP 传递状态">
      {transportChoices.map(item => <small key={item.label} className={item.method === "unconfirmed" ? "danger-text" : "muted-text"}>
        {item.label}（{item.enabled ? "开启" : "关闭"}）：{mappingLabel(item.method)}。
      </small>)}
      <small className="muted-text">此处只核对字段与当前设置，不能代替完整提交校验；没有修改开关，也不表示官网不支持该功能。</small>
    </div>}
    {mode === "image-generation" && <small className="muted-text">参考图按图片模型的官方规则处理，无需提前注册视频角色库；官方内容审核仍生效。</small>}
    {switches.filter(({ key }) => key !== "autoPortraitAudit" || mode !== "image-generation" || liveModel?.autoPortraitAudit === true).map(({ key, label, note }) => <label className="switch-row" key={key}>
      <div><strong>{label}</strong><span>{note}{model?.[key] === false ? " 当前账号/模型暂不支持。" : ""}</span></div>
      <input type="checkbox" checked={options[key]} disabled={(model?.[key] === false && !options[key]) || key === "smartBalance" && options.draftMode} onChange={(event) => onChange({ [key]: event.target.checked, ...(key === "draftMode" && event.target.checked ? { resolution: "480p", videoFormat: "mp4" as const, smartBalance: false } : {}) })} />
    </label>)}
    {options.autoPortraitAudit && (mode !== "image-generation" || liveModel?.autoPortraitAudit === true) && <p className="muted-text">官方实验功能，审核可能失败且增加处理时间；请勿传入真人形象 IP。角色库满 300 项时，心影会自动删除最旧素材。开启视为同意<a href="https://bluefocus.feishu.cn/docx/FB2JdsKJbo1XzoxKzI6cTetGn8e" target="_blank" rel="noreferrer">《虚拟人像素材合规承诺与授权确认书》</a>。</p>}
    {showInspiration && <div className="form-stack"><strong>灵感镜头</strong>
      {!capabilities && <small>点击“同步官网选项”，读取当前账号支持的镜头与风格预设。</small>}
      {model?.inspiration !== false && Object.entries(capabilities?.inspirations ?? {}).map(([category, names]) => <label key={category}>{category}<select value={options.inspiration[category] ?? ""} onChange={(event) => {
        const next = { ...options.inspiration }; if (event.target.value) next[category] = event.target.value; else delete next[category]; onChange({ inspiration: next });
      }}><option value="">不使用</option>{names.map((name) => <option key={name}>{name}</option>)}</select></label>)}
      {Object.keys(options.inspiration).length > 0 && <><small>{Object.entries(options.inspiration).map(([category, name]) => `${category}：${name}`).join(" · ")}</small><button type="button" className="button ghost" onClick={() => onChange({ inspiration: {} })}>清空灵感镜头</button></>}
    </div>}
    {error && <p role="alert" className="danger-text">{error}</p>}
    <small className="muted-text">选项以账号和模型能力为准；提交前逐项确认，未支持或未生效时停止，不静默忽略。</small>
  </div>;
}
