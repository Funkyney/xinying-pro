import { ProductSelect } from "../liqui/ProductSelect";
import { ProductSwitch } from "../liqui/ProductSwitch";
import { useId, useState, type KeyboardEvent } from "react";
import { Check, Settings2, SlidersHorizontal } from "lucide-react";
import type { Project, ProjectInput } from "../../shared/contracts";
import { resolveProjectDraft, type ProjectDraft } from "../../shared/project-draft";
import { DEFAULT_XINYING_MODEL, modelAspectRatios, modelDurationLabel, modelDurationValues, modelProfile, resolutionLabel, seedance25Edition, SEEDANCE_25_EDITIONS } from "../../shared/model-profiles";
import { generationModelDisabled, generationModelSuffix, useGenerationModelProfiles } from "../generation-model-store";
import { AdvancedGenerationControls } from "./AdvancedGenerationControls";
import { ImageBackgroundControl } from "./ImageBackgroundControl";
import { ImageOutputFormatControl } from "./ImageOutputFormatControl";
import { useImageCapabilities } from "../hooks/use-image-capabilities";
import { imageConstraints, imageGenerationIssues, imageNetworkAvailable } from "../../shared/image-generation-constraints";
import { ImageModelLimits } from "./ImageModelLimits";
import { isKling45DraftVariant } from "../../shared/draft-upgrade";

const modes: Record<Project["mode"], string> = { "text-to-video": "文生视频", "image-to-video": "图生视频", "reference-to-video": "全能参考", "first-last-frame": "首尾帧", "image-generation": "图片生成（可选参考图）" };
const tabs = [{ id: "model", label: "模型", icon: Settings2 }, { id: "advanced", label: "高级选项", icon: SlidersHorizontal }] as const;

export function StudioParameters({ value, project, onChange, onModelChange, modelSelectionLocked = false, hideImageLimits = false, presentation, hasFirstFrame }: {
  value: ProjectDraft; project: Project; onChange: (patch: ProjectDraft) => void; onModelChange: (name: string) => void; modelSelectionLocked?: boolean; hideImageLimits?: boolean;
  presentation?: "inspector" | "manual";
  hasFirstFrame?: boolean;
}) {
  const [active, setActive] = useState<"model" | "advanced">("model");
  const { models, images } = useGenerationModelProfiles();
  const id = useId();
  // Recovered/older plans may contain only the fields changed by the user.
  const resolved = resolveProjectDraft(project, value);
  const modelName = resolved.modelName;
  const profile = modelProfile(modelName);
  const image = profile?.outputKind === "image" || resolved.mode === "image-generation";
  const capabilities = useImageCapabilities(image);
  const limits = image ? imageConstraints(modelName, capabilities) : undefined;
  const issues = image ? imageGenerationIssues(resolved, undefined, capabilities) : [];
  const aspects = limits?.aspectRatios ?? modelAspectRatios(profile, resolved.mode, hasFirstFrame);
  const resolutions = limits?.resolutions ?? profile?.resolutions;
  const edition = seedance25Edition(modelName);
  const selectedModel = edition ? DEFAULT_XINYING_MODEL : modelName;
  const modelChoices = models.filter(item => item.outputKind !== "image" && item.name !== SEEDANCE_25_EDITIONS[1].modelName);
  const durationChoices = modelDurationValues(profile);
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
  const inspector = presentation === "inspector";
  const manual = presentation === "manual";
  const manualModelPicker = <label className="studio-manual-model">生成模型<ProductSelect aria-label="手动生成模型" disabled={modelSelectionLocked} value={modelName} onChange={event => onModelChange(event.target.value)}>{!models.some(item => item.name === modelName) && <option value={modelName} disabled>{modelName} · 原选择保留</option>}{models.map(item => <option key={item.name} value={item.name} disabled={generationModelDisabled(item.name)}>{item.name}{generationModelSuffix(item.name)}</option>)}</ProductSelect></label>;
  const modelPicker = modelSelectionLocked ? <div className="studio-model-picker studio-model-picker-locked"><span className="studio-field-label">方案模型</span><strong className="studio-locked-model-name" title="生成模型由聊天栏选择，Agent 不会自行更换。更换后自动按新模型适配方案参数；原提示词和素材顺序保留，不会自动生成。">{modelName}</strong><span className="studio-locked-hint">跟随聊天栏</span></div> : <div className="studio-model-picker"><span className="studio-field-label">视频模型</span><div className="model-choice-grid">{modelChoices.map(item => <button type="button" key={item.name} className={`model-choice ${selectedModel === item.name ? "active" : ""}`} aria-pressed={selectedModel === item.name} disabled={generationModelDisabled(item.name)} onClick={() => { if (selectedModel !== item.name) onModelChange(item.name); }}><strong>{item.shortName}{selectedModel === item.name && <Check size={15} aria-hidden="true" />}</strong><span>{item.description}</span></button>)}</div>{edition && <label className="studio-model-edition">模型版本<ProductSelect aria-label="模型版本" value={modelName} onChange={event => onModelChange(event.target.value)}>{SEEDANCE_25_EDITIONS.map(item => <option key={item.modelName} value={item.modelName}>{item.label}</option>)}</ProductSelect></label>}<label className="studio-image-model">图片模型<ProductSelect aria-label="图片模型" value={image ? modelName : ""} onChange={event => { if (event.target.value) onModelChange(event.target.value); }}><option value="" disabled>选择图片生成模型</option>{images.map(item => <option key={item.name} value={item.name} disabled={generationModelDisabled(item.name)}>{item.name}{generationModelSuffix(item.name)}</option>)}</ProductSelect></label>{image && <p className="studio-draft-note">图片生成仅使用官方 MCP。视频时长、声音和格式保留为草稿字段，不传入图片任务；数量按独立任务计算，单条使用模型默认出图规则。</p>}</div>;
  const modeControl = <label>生成模式<ProductSelect value={currentMode} onChange={event => update("mode", event.target.value as ProjectInput["mode"])}>{profile && !profile.modes.includes(currentMode) && <option value={currentMode} disabled>{modes[currentMode]}（当前模型不支持）</option>}{(profile?.modes ?? [project.mode]).map(mode => <option value={mode} key={mode}>{modes[mode]}</option>)}</ProductSelect></label>;
  const defaultFormatOnly = profile?.parameterSupport?.videoFormat === false;
  const formatControl = !image && <label>视频格式<ProductSelect disabled={Boolean(resolved.draftMode) || (defaultFormatOnly ? currentFormat === "mp4" : formats.length === 1 && formats.includes(currentFormat))} value={currentFormat} onChange={event => update("videoFormat", event.target.value as Project["videoFormat"])}>{defaultFormatOnly ? <>{currentFormat !== "mp4" && <option value={currentFormat} disabled>{currentFormat.toUpperCase()}（原参数保留，需核对）</option>}<option value="mp4">模型默认输出</option></> : <>{!formats.includes(currentFormat) && <option value={currentFormat} disabled>{currentFormat.toUpperCase()}（当前模型不支持）</option>}{formats.map(format => <option key={format} value={format}>{format.toUpperCase()}</option>)}</>}</ProductSelect></label>;
  const mediaSwitches = <div className="studio-media-switches">
    {!image && <label className="switch-row studio-audio-switch"><div><strong>生成声音</strong><span>{profile?.controlSupport?.audioEnabled === false ? `当前通道仅支持官方默认${typeof profile.controlDefaults?.audioEnabled === "boolean" ? `（${profile.controlDefaults.audioEnabled ? "开启" : "关闭"}）` : "，需核对"}` : profile?.audioSupported ? "当前心影模型支持音画同出" : "具体能力以当前心影页面为准"}</span></div><ProductSwitch type="checkbox" disabled={profile?.controlSupport?.audioEnabled === false} checked={resolved.audioEnabled} onChange={event => update("audioEnabled", event.target.checked)} /></label>}
    <label className="switch-row studio-network-switch"><div><strong>联网搜索</strong><span>{image && !imageNetworkAvailable(modelName, capabilities) ? profile?.networkSearchSupported ? "官方目录支持；当前 MCP 生图请求映射未核实，暂不可开启" : "当前图片模型不支持联网搜索" : profile?.networkSearchSupported ? "生成时允许心影使用联网信息" : "当前模型不支持联网搜索"}</span></div><ProductSwitch type="checkbox" disabled={!resolved.networkEnabled && (image ? !imageNetworkAvailable(modelName, capabilities) : !profile?.networkSearchSupported)} checked={resolved.networkEnabled} onChange={event => update("networkEnabled", event.target.checked)} /></label>
  </div>;
  const advancedControls = <AdvancedGenerationControls value={resolved} showInspiration={false} onChange={onChange} />;
  return <section className="studio-parameters" data-presentation={presentation} aria-label="生成参数">
    <div className="studio-parameters-heading"><h2>{inspector ? "生成设置" : "生成参数"}</h2><span>{inspector ? profile?.shortName ?? modelName : <>{profile?.shortName ?? modelName} · {currentRatio} · {image ? currentResolution : modelDurationLabel(currentDuration)}</>}</span></div>
    {!inspector && !manual && <div className="studio-parameter-tabs" role="tablist" aria-label="生成参数分类">{tabs.map((tab, index) => <button type="button" role="tab" key={tab.id} id={`${id}-${tab.id}-tab`} aria-selected={active === tab.id} aria-controls={`${id}-${tab.id}-panel`} tabIndex={active === tab.id ? 0 : -1} onClick={() => setActive(tab.id)} onKeyDown={event => onTabKey(event, index)}><tab.icon size={15} aria-hidden="true" />{tab.label}</button>)}</div>}
    <div className="studio-parameter-panel studio-model-panel" role={inspector || manual ? undefined : "tabpanel"} id={`${id}-model-panel`} aria-labelledby={inspector || manual ? undefined : `${id}-model-tab`} hidden={!inspector && !manual && active !== "model"} tabIndex={inspector || manual ? undefined : 0}>
      {!inspector && (manual ? manualModelPicker : modelPicker)}
      <div className="form-grid studio-model-options">
        {!inspector && modeControl}
        <label>{inspector ? "画幅" : "画面比例"}<ProductSelect disabled={profile?.parameterSupport?.aspect === false} value={currentRatio} onChange={event => update("aspectRatio", event.target.value)}>{aspects && !aspects.includes(currentRatio) && <option value={currentRatio} disabled>{currentRatio}（原参数保留，需核对）</option>}{(aspects ?? [project.aspectRatio]).map(ratio => <option key={ratio}>{ratio}</option>)}</ProductSelect></label>
        {!image && <label>时长<ProductSelect disabled={profile?.parameterSupport?.duration === false} value={currentDuration} onChange={event => update("duration", Number(event.target.value))}>{!durationChoices.includes(currentDuration) && <option value={currentDuration} disabled>{modelDurationLabel(currentDuration)}（原参数保留，需核对）</option>}{durationChoices.map(seconds => <option key={seconds} value={seconds}>{modelDurationLabel(seconds)}</option>)}</ProductSelect></label>}
        <label>{inspector ? "画质" : "分辨率"}<ProductSelect disabled={profile?.parameterSupport?.resolution === false || !image && Boolean(resolved.draftMode)} value={currentResolution} onChange={event => update("resolution", event.target.value)}>{!image && <option value="auto">跟随心影当前值（推荐）</option>}{resolutions && (image || currentResolution !== "auto") && !resolutions.includes(currentResolution) && <option value={currentResolution} disabled>{currentResolution}（原参数保留，需核对）</option>}{(resolutions ?? []).map(resolution => <option key={resolution} value={resolution}>{resolutionLabel(resolution)}</option>)}</ProductSelect></label>
        {!inspector && formatControl}
        {image && <ImageBackgroundControl modelName={modelName} value={resolved.imageBackground} capabilities={capabilities} onChange={next => update("imageBackground", next)} />}
        {image && <ImageOutputFormatControl modelName={modelName} value={resolved.imageOutputFormat} onChange={next => update("imageOutputFormat", next)} />}
        {!image && resolved.draftMode && <p className="studio-draft-note">样片模式使用 480P MP4；{isKling45DraftVariant(profile?.officialModelVariant) ? "可灵 4.5 正式片固定为 1080p；" : ""}可在高级选项中关闭。</p>}
      </div>
      {image && !hideImageLimits && <ImageModelLimits modelName={modelName} capabilities={capabilities} />}
      {!!issues.length && <div role="status" aria-label="图片参数需要调整">{issues.map(issue => <p className="studio-draft-note" key={issue}>{issue}</p>)}</div>}
    </div>
    {manual ? <div className="studio-manual-options">{mediaSwitches}<details className="studio-manual-advanced"><summary><span>更多参数</span><SlidersHorizontal size={14} aria-hidden="true" /></summary>{advancedControls}</details></div> : inspector ? <div className="studio-inspector-options">{mediaSwitches}<details className="studio-inspector-advanced"><summary><span>高级设置</span><SlidersHorizontal size={14} aria-hidden="true" /></summary><div className="studio-inspector-advanced-fields">{modelPicker}{modeControl}{formatControl}{advancedControls}</div></details></div> : <div className="studio-parameter-panel studio-advanced-panel" role="tabpanel" id={`${id}-advanced-panel`} aria-labelledby={`${id}-advanced-tab`} hidden={active !== "advanced"} tabIndex={0}>{mediaSwitches}{advancedControls}</div>}
  </section>;
}
