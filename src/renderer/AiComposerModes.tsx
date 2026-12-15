import { useEffect, useRef } from "react";
import { SlidersHorizontal } from "lucide-react";
import type { AiAttachment } from "../shared/ai-contracts";
import { AI_COMPOSER_MODES, defaultQuickOptions, quickAttachmentsIssue, quickOptionsIssue, quickVideoMode, type AiComposerMode, type AiQuickGenerationOptions } from "../shared/ai-quick-generation";
import { modelAspectRatios, modelDurationLabel, modelDurationValues, modelProfile, resolutionLabel } from "../shared/model-profiles";
import { generationModelDisabled, generationModelSuffix, useGenerationModelProfiles } from "./generation-model-store";
import { validImageOutputFormat } from "../shared/image-output-format";
import { ImageOutputFormatControl } from "./components/ImageOutputFormatControl";

export interface AiComposerModeState {
  mode: AiComposerMode;
  image: Extract<AiQuickGenerationOptions, { mode: "text-image" | "reference-image" }>;
  video: Extract<AiQuickGenerationOptions, { mode: "video" }>;
  personChecks: Record<string, boolean>;
}
const defaults = (): AiComposerModeState => ({ mode: "agent", image: defaultQuickOptions("text-image") as AiComposerModeState["image"], video: defaultQuickOptions("video") as AiComposerModeState["video"], personChecks: {} });
function savedOptions(value: unknown, mode: "text-image" | "video"): value is AiQuickGenerationOptions {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as AiQuickGenerationOptions;
  if (item.mode !== mode || ![item.modelName, item.aspectRatio, item.resolution].every(field => typeof field === "string" && field.length > 0 && field.length <= 256)
    || !Number.isInteger(item.count) || item.count < 1 || item.count > 20 || typeof item.networkEnabled !== "boolean") return false;
  return item.mode === "video" ? Number.isInteger(item.duration) && item.duration >= -1 && item.duration <= 45 && typeof item.audioEnabled === "boolean" && typeof item.draftMode === "boolean" && ["mp4", "mov"].includes(item.videoFormat)
    : ["default", "opaque", "transparent"].includes(item.imageBackground) && (item.imageOutputFormat === undefined || validImageOutputFormat(item.imageOutputFormat));
}
export function readComposerMode(id?: string): AiComposerModeState {
  const fallback = defaults();
  if (!id) return fallback;
  try {
    const saved = JSON.parse(localStorage.getItem(`xinying:ai-composer-mode:${id}`) ?? "null") as AiComposerModeState | null;
    if (!saved || !AI_COMPOSER_MODES.some(item => item.value === saved.mode)) return fallback;
    // A directory that has not loaded (or changed rules) must not replace the
    // user's saved model/settings. Exact compatibility is checked at submit.
    return { mode: saved.mode, image: savedOptions(saved.image, "text-image") && saved.image.mode === "text-image" ? saved.image : fallback.image,
      video: savedOptions(saved.video, "video") && saved.video.mode === "video" ? saved.video : fallback.video, personChecks: {} };
  } catch { return fallback; }
}
export function saveComposerMode(id: string, value: AiComposerModeState): void {
  try { localStorage.setItem(`xinying:ai-composer-mode:${id}`, JSON.stringify({ ...value, personChecks: {} })); } catch { /* A full UI cache must not lose the user's prompt. */ }
}
export function composerQuickOptions(value: AiComposerModeState): AiQuickGenerationOptions | null {
  return value.mode === "agent" ? null : value.mode === "video" ? value.video : { ...value.image, mode: value.mode };
}

export function AiComposerModes({ value, attachments, disabled, onChange }: { value: AiComposerModeState; attachments: AiAttachment[]; disabled: boolean; onChange(value: AiComposerModeState): void }) {
  const { images, videos } = useGenerationModelProfiles();
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const outside = (event: PointerEvent) => { if (event.target instanceof Node && menu.current && !menu.current.contains(event.target)) menu.current.open = false; };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape" && menu.current?.open) { event.preventDefault(); menu.current.open = false; menu.current.querySelector("summary")?.focus(); } };
    document.addEventListener("pointerdown", outside); document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, []);
  useEffect(() => { if (disabled && menu.current) menu.current.open = false; }, [disabled]);
  const options = composerQuickOptions(value), profile = options && modelProfile(options.modelName);
  const choices = options?.mode === "video" ? videos : images;
  const durations = modelDurationValues(profile ?? undefined);
  const selectedMode = options?.mode === "video" && profile ? quickVideoMode(profile, attachments) : "image-generation";
  const ratios = modelAspectRatios(profile ?? undefined, selectedMode, (selectedMode === "image-to-video" || selectedMode === "first-last-frame") && attachments.some(item => item.kind === "image"));
  const update = (patch: Partial<AiQuickGenerationOptions>) => {
    if (!options) return;
    if (options.mode === "video") onChange({ ...value, video: { ...options, ...patch } as AiComposerModeState["video"] });
    else onChange({ ...value, image: { ...options, ...patch, mode: "text-image" } as AiComposerModeState["image"] });
  };
  const issue = quickAttachmentsIssue(value.mode, attachments) ?? (options ? quickOptionsIssue(options, attachments) : null);
  const needsPersonCheck = false;
  return <div className="ai-quick-composer">
    <fieldset className="ai-quick-controls" disabled={disabled} aria-label="聊天创作模式与参数">
      <label className="ai-quick-mode"><span className="sr-only">创作模式</span><select aria-label="创作模式" title={options ? "快捷模式：原提示词直接提交官方 MCP" : "Agent：分析素材、调用 Skill、整理生成方案"} value={value.mode} onChange={event => { if (menu.current) menu.current.open = false; onChange({ ...value, mode: event.target.value as AiComposerMode }); }}>{AI_COMPOSER_MODES.map(mode => <option key={mode.value} value={mode.value}>{mode.label}</option>)}</select></label>
      {options && <>
        <label className="ai-quick-model"><span className="sr-only">生成模型</span><select aria-label="快捷生成模型" title={options.modelName} value={options.modelName} onChange={event => {
          const next = modelProfile(event.target.value)!;
          const nextMode = options.mode === "video" ? quickVideoMode(next, attachments) : "image-generation", nextRatios = modelAspectRatios(next, nextMode, (nextMode === "image-to-video" || nextMode === "first-last-frame") && attachments.some(item => item.kind === "image")) ?? [];
          update({ modelName: next.name, aspectRatio: next.parameterSupport?.aspect === false || nextRatios.includes(options.aspectRatio) ? options.aspectRatio : nextRatios[0] ?? options.aspectRatio, resolution: next.parameterSupport?.resolution === false || next.resolutions.includes(options.resolution) ? options.resolution : next.resolutions.at(-1) ?? options.resolution, networkEnabled: options.networkEnabled && next.networkSearchSupported,
            ...(options.mode !== "video" ? { imageBackground: options.imageBackground === "default" || next.imageBackgrounds?.includes(options.imageBackground) ? options.imageBackground : "default" } : {}) });
        }}>{!choices.some(item => item.name === options.modelName) && <option value={options.modelName} disabled>{options.modelName} · 原选择保留</option>}{choices.map(item => <option key={item.name} value={item.name} disabled={generationModelDisabled(item.name)}>{item.name}{generationModelSuffix(item.name)}</option>)}</select></label>
        <details ref={menu} className="ai-quick-more"><summary aria-label="更多快捷生成参数" aria-disabled={disabled} data-needs-review={Boolean(issue || needsPersonCheck)} onClick={event => { if (disabled) event.preventDefault(); }} title={`${options.aspectRatio} · ${resolutionLabel(options.resolution)}${options.mode === "video" ? ` · ${modelDurationLabel(options.duration)}` : ""} · ${options.count}个任务${needsPersonCheck ? " · 请先检查视频人物情况" : ""}`}><SlidersHorizontal size={15} /></summary><div className="ai-quick-menu">
          <label>画面比例<select aria-label="快捷画面比例" disabled={profile?.parameterSupport?.aspect === false} value={options.aspectRatio} onChange={event => update({ aspectRatio: event.target.value })}>{!ratios?.includes(options.aspectRatio) && <option value={options.aspectRatio} disabled>{options.aspectRatio} · 原参数保留</option>}{ratios?.map(ratio => <option key={ratio}>{ratio}</option>)}</select></label>
          {options.mode === "video" && <label>视频时长<select aria-label="快捷视频时长" disabled={profile?.parameterSupport?.duration === false} value={options.duration} onChange={event => update({ duration: Number(event.target.value) })}>{!durations.includes(options.duration) && <option value={options.duration} disabled>{modelDurationLabel(options.duration)} · 原参数保留</option>}{durations.map(seconds => <option key={seconds} value={seconds}>{modelDurationLabel(seconds)}</option>)}</select></label>}
          <label>分辨率<select aria-label="快捷分辨率" disabled={profile?.parameterSupport?.resolution === false || options.mode === "video" && options.draftMode} value={options.resolution} onChange={event => update({ resolution: event.target.value })}>{!profile?.resolutions.includes(options.resolution) && <option value={options.resolution} disabled>{options.resolution} · 原参数保留</option>}{profile?.resolutions.map(resolution => <option key={resolution} value={resolution}>{resolutionLabel(resolution)}</option>)}</select></label>
          <label>任务数量<select aria-label="快捷生成数量" value={options.count} onChange={event => update({ count: Number(event.target.value) })}>{[1, 2, 3, 4, 5, 6, 8, 10, 20].map(count => <option key={count} value={count}>{count} 个独立任务</option>)}</select></label>
          {options.mode === "video" ? <>
            <label>声音<input type="checkbox" disabled={profile?.controlSupport?.audioEnabled === false} checked={options.audioEnabled} onChange={event => update({ audioEnabled: event.target.checked })} /></label>
            <label title="开启后使用 480P、MP4；关闭后可重新选择清晰度">样片 · 480P MP4<input type="checkbox" checked={options.draftMode} onChange={event => update(event.target.checked ? { draftMode: true, resolution: "480p", videoFormat: "mp4" } : { draftMode: false })} /></label>
            <label>视频格式<select aria-label="快捷视频格式" value={options.videoFormat} disabled={options.draftMode || profile?.parameterSupport?.videoFormat === false && options.videoFormat === "mp4"} onChange={event => update({ videoFormat: event.target.value as "mp4" | "mov" })}>{profile?.parameterSupport?.videoFormat === false ? <>{options.videoFormat !== "mp4" && <option value={options.videoFormat} disabled>{options.videoFormat.toUpperCase()} · 原参数保留，需核对</option>}<option value="mp4">模型默认输出</option></> : profile?.videoFormats.map(format => <option key={format} value={format}>{format.toUpperCase()}</option>)}</select></label>
          </> : <><label>图片背景<select aria-label="快捷图片背景" value={options.imageBackground} onChange={event => update({ imageBackground: event.target.value as "default" | "opaque" | "transparent" })}><option value="default">模型默认</option>{profile?.imageBackgrounds?.map(background => <option key={background} value={background}>{background === "transparent" ? "透明" : "不透明"}</option>)}</select></label><ImageOutputFormatControl modelName={options.modelName} value={options.imageOutputFormat} label="快捷图片格式" onChange={imageOutputFormat => update({ imageOutputFormat })} /></>}
          <label>联网搜索<input type="checkbox" checked={options.networkEnabled} disabled={!profile?.networkSearchSupported} onChange={event => update({ networkEnabled: event.target.checked })} /></label>
          {issue && <p className="ai-quick-issue">{issue}</p>}
          <p>仅官方 MCP · 原文提交 · 确认后生成<br />数量为独立任务数，单任务出图规则以模型为准；参数提交前重查官方能力。</p>
        </div></details>
      </>}
    </fieldset>
  </div>;
}
