import { useId, useState, type KeyboardEvent } from "react";
import { Check, Settings2, SlidersHorizontal } from "lucide-react";
import type { Project, ProjectInput } from "../../shared/contracts";
import { resolveProjectDraft, type ProjectDraft } from "../../shared/project-draft";
import { DEFAULT_XINYING_MODEL, modelProfile, resolutionLabel, seedance25Edition, SEEDANCE_25_EDITIONS, XINYING_MODEL_PROFILES, XINYING_IMAGE_PROFILES } from "../../shared/model-profiles";
import { AdvancedGenerationControls } from "./AdvancedGenerationControls";
import { ImageBackgroundControl } from "./ImageBackgroundControl";
import { useImageCapabilities } from "../hooks/use-image-capabilities";
import { imageConstraints, imageGenerationIssues, imageNetworkAvailable } from "../../shared/image-generation-constraints";
import { ImageModelLimits } from "./ImageModelLimits";

const modes: Record<Project["mode"], string> = { "text-to-video": "文生视频", "image-to-video": "图生视频", "reference-to-video": "全能参考", "first-last-frame": "首尾帧", "image-generation": "图片生成（可选参考图）" };
const tabs = [{ id: "model", label: "模型", icon: Settings2 }, { id: "advanced", label: "高级选项", icon: SlidersHorizontal }] as const;

export function StudioParameters({ value, project, onChange, onModelChange, modelSelectionLocked = false }: {
  value: ProjectDraft; project: Project; onChange: (patch: ProjectDraft) => void; onModelChange: (name: string) => void; modelSelectionLocked?: boolean;
}) {
  const [active, setActive] = useState<"model" | "advanced">("model");
  const id = useId();
  // Recovered/older plans may contain only the fields changed by the user.
  const resolved = resolveProjectDraft(project, value);
  const modelName = resolved.modelName;
  const profile = modelProfile(modelName);
  const image = profile?.outputKind === "image";
  const capabilities = useImageCapabilities(image);
  const limits = image ? imageConstraints(modelName, capabilities) : undefined;
  const issues = image ? imageGenerationIssues(resolved, undefined, capabilities) : [];
  const aspects = limits?.aspectRatios ?? profile?.aspectRatios;
  const resolutions = limits?.resolutions ?? profile?.resolutions;
  const edition = seedance25Edition(modelName);
  const selectedModel = edition ? DEFAULT_XINYING_MODEL : modelName;
  const modelChoices = XINYING_MODEL_PROFILES.filter(item => item.outputKind !== "image" && item.name !== SEEDANCE_25_EDITIONS[1].modelName);
  const update = <K extends keyof ProjectInput>(key: K, next: ProjectInput[K]) => onChange({ [key]: next });
  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1
      : event.key === "ArrowRight" ? (index + 1) % tabs.length : event.key === "ArrowLeft" ? (index + tabs.length - 1) % tabs.length : -1;
    if (next < 0) return;
    event.preventDefault(); setActive(tabs[next].id);
    event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  };
  const formats = profile?.videoFormats ?? [resolved.videoFormat];
  const currentMode = resolved.mode, currentRatio = resolved.aspectRatio;
  const currentDuration = resolved.duration, currentResolution = resolved.resolution;
  const currentFormat = resolved.videoFormat;
  return <section className="studio-parameters" aria-label="生成参数">
    <div className="studio-parameters-heading"><h2>生成参数</h2><span>{profile?.shortName ?? modelName} · {currentRatio} · {image ? currentResolution : `${currentDuration} 秒`}</span></div>
    <div className="studio-parameter-tabs" role="tablist" aria-label="生成参数分类">{tabs.map((tab, index) => <button type="button" role="tab" key={tab.id} id={`${id}-${tab.id}-tab`} aria-selected={active === tab.id} aria-controls={`${id}-${tab.id}-panel`} tabIndex={active === tab.id ? 0 : -1} onClick={() => setActive(tab.id)} onKeyDown={event => onTabKey(event, index)}><tab.icon size={15} aria-hidden="true" />{tab.label}</button>)}</div>
    <div className="studio-parameter-panel studio-model-panel" role="tabpanel" id={`${id}-model-panel`} aria-labelledby={`${id}-model-tab`} hidden={active !== "model"} tabIndex={0}>
      {modelSelectionLocked ? <div className="studio-model-picker"><span className="studio-field-label">方案模型</span><strong>{modelName}</strong><p className="studio-draft-note">生成模型由聊天栏选择，Agent 不会自行更换。更换后可让导演按新模型更新方案；原提示词和素材保留。</p></div> : <div className="studio-model-picker"><span className="studio-field-label">视频模型</span><div className="model-choice-grid">{modelChoices.map(item => <button type="button" key={item.name} className={`model-choice ${selectedModel === item.name ? "active" : ""}`} aria-pressed={selectedModel === item.name} onClick={() => { if (selectedModel !== item.name) onModelChange(item.name); }}><strong>{item.shortName}{selectedModel === item.name && <Check size={15} aria-hidden="true" />}</strong><span>{item.description}</span></button>)}</div>{edition && <label className="studio-model-edition">模型版本<select aria-label="模型版本" value={modelName} onChange={event => update("modelName", event.target.value)}>{SEEDANCE_25_EDITIONS.map(item => <option key={item.modelName} value={item.modelName}>{item.label}</option>)}</select></label>}<label className="studio-image-model">图片模型<select aria-label="图片模型" value={image ? modelName : ""} onChange={event => { if (event.target.value) onModelChange(event.target.value); }}><option value="" disabled>选择图片生成模型</option>{XINYING_IMAGE_PROFILES.map(item => <option key={item.name} value={item.name}>{item.name}</option>)}</select></label>{image && <p className="studio-draft-note">图片生成仅使用官方 MCP。视频时长、声音和格式保留为草稿字段，不传入图片任务；数量按独立任务计算，单条使用模型默认出图规则。</p>}</div>}
      <div className="form-grid studio-model-options">
        <label>生成模式<select value={currentMode} onChange={event => update("mode", event.target.value as ProjectInput["mode"])}>{profile && !profile.modes.includes(currentMode) && <option value={currentMode} disabled>{modes[currentMode]}（当前模型不支持）</option>}{(profile?.modes ?? [project.mode]).map(mode => <option value={mode} key={mode}>{modes[mode]}</option>)}</select></label>
        <label>画面比例<select value={currentRatio} onChange={event => update("aspectRatio", event.target.value)}>{aspects && !aspects.includes(currentRatio) && <option value={currentRatio} disabled>{currentRatio}（当前模型不支持）</option>}{(aspects ?? [project.aspectRatio]).map(ratio => <option key={ratio}>{ratio}</option>)}</select></label>
        {!image && <label>时长<select value={currentDuration} onChange={event => update("duration", Number(event.target.value))}>{profile && (currentDuration < profile.minDuration || currentDuration > profile.maxDuration) && <option value={currentDuration} disabled>{currentDuration} 秒（当前模型不支持）</option>}{Array.from({ length: (profile?.maxDuration ?? 30) - (profile?.minDuration ?? 4) + 1 }, (_, i) => i + (profile?.minDuration ?? 4)).map(seconds => <option key={seconds} value={seconds}>{seconds} 秒</option>)}</select></label>}
        <label>分辨率<select disabled={!image && Boolean(resolved.draftMode)} value={currentResolution} onChange={event => update("resolution", event.target.value)}>{!image && <option value="auto">跟随心影当前值（推荐）</option>}{resolutions && (image || currentResolution !== "auto") && !resolutions.includes(currentResolution) && <option value={currentResolution} disabled>{currentResolution}（当前模型不支持）</option>}{(resolutions ?? []).map(resolution => <option key={resolution} value={resolution}>{resolutionLabel(resolution)}</option>)}</select></label>
        {!image && <label>视频格式<select disabled={Boolean(resolved.draftMode) || formats.length === 1 && formats.includes(currentFormat)} value={currentFormat} onChange={event => update("videoFormat", event.target.value as Project["videoFormat"])}>{!formats.includes(currentFormat) && <option value={currentFormat} disabled>{currentFormat.toUpperCase()}（当前模型不支持）</option>}{formats.map(format => <option key={format} value={format}>{format.toUpperCase()}</option>)}</select></label>}
        {image && <ImageBackgroundControl modelName={modelName} value={resolved.imageBackground} capabilities={capabilities} onChange={next => update("imageBackground", next)} />}
        {resolved.draftMode && <p className="studio-draft-note">样片模式使用 480P MP4；可在高级选项中关闭。</p>}
      </div>
      {image && <ImageModelLimits modelName={modelName} capabilities={capabilities} />}
      {!!issues.length && <div role="status" aria-label="图片参数需要调整">{issues.map(issue => <p className="studio-draft-note" key={issue}>{issue}</p>)}</div>}
    </div>
    <div className="studio-parameter-panel studio-advanced-panel" role="tabpanel" id={`${id}-advanced-panel`} aria-labelledby={`${id}-advanced-tab`} hidden={active !== "advanced"} tabIndex={0}>
      <div className="studio-media-switches">
        {!image && <label className="switch-row"><div><strong>生成声音</strong><span>{profile?.audioSupported ? "当前心影模型支持音画同出" : "具体能力以当前心影页面为准"}</span></div><input type="checkbox" checked={resolved.audioEnabled} onChange={event => update("audioEnabled", event.target.checked)} /></label>}
        <label className="switch-row"><div><strong>联网搜索</strong><span>{image && !imageNetworkAvailable(modelName, capabilities) ? profile?.networkSearchSupported ? "官方目录支持；当前 MCP 生图请求映射未核实，暂不可开启" : "当前图片模型不支持联网搜索" : profile?.networkSearchSupported ? "生成时允许心影使用联网信息" : "当前模型不支持联网搜索"}</span></div><input type="checkbox" disabled={!resolved.networkEnabled && (image ? !imageNetworkAvailable(modelName, capabilities) : !profile?.networkSearchSupported)} checked={resolved.networkEnabled} onChange={event => update("networkEnabled", event.target.checked)} /></label>
      </div>
      <AdvancedGenerationControls value={resolved} showInspiration={false} onChange={onChange} />
    </div>
  </section>;
}
