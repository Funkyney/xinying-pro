import { useEffect, useRef } from "react";
import { SlidersHorizontal } from "lucide-react";
import type { AiAttachment } from "../shared/ai-contracts";
import { AI_COMPOSER_MODES, defaultQuickOptions, quickAttachmentsIssue, quickOptionsIssue, type AiComposerMode, type AiQuickGenerationOptions } from "../shared/ai-quick-generation";
import { modelProfile, resolutionLabel, SEEDANCE_25_EDITIONS, XINYING_IMAGE_PROFILES } from "../shared/model-profiles";

export interface AiComposerModeState {
  mode: AiComposerMode;
  image: Extract<AiQuickGenerationOptions, { mode: "text-image" | "reference-image" }>;
  video: Extract<AiQuickGenerationOptions, { mode: "video" }>;
  personChecks: Record<string, boolean>;
}
const defaults = (): AiComposerModeState => ({ mode: "agent", image: defaultQuickOptions("text-image") as AiComposerModeState["image"], video: defaultQuickOptions("video") as AiComposerModeState["video"], personChecks: {} });
export function readComposerMode(id?: string): AiComposerModeState {
  const fallback = defaults();
  if (!id) return fallback;
  try {
    const saved = JSON.parse(localStorage.getItem(`xinying:ai-composer-mode:${id}`) ?? "null") as AiComposerModeState | null;
    if (!saved || !AI_COMPOSER_MODES.some(item => item.value === saved.mode)) return fallback;
    return { mode: saved.mode, image: saved.image && !quickOptionsIssue(saved.image) && saved.image.mode === "text-image" ? saved.image : fallback.image,
      video: saved.video && !quickOptionsIssue(saved.video) && saved.video.mode === "video" ? saved.video : fallback.video, personChecks: {} };
  } catch { return fallback; }
}
export function saveComposerMode(id: string, value: AiComposerModeState): void {
  try { localStorage.setItem(`xinying:ai-composer-mode:${id}`, JSON.stringify({ ...value, personChecks: {} })); } catch { /* A full UI cache must not lose the user's prompt. */ }
}
export function composerQuickOptions(value: AiComposerModeState): AiQuickGenerationOptions | null {
  return value.mode === "agent" ? null : value.mode === "video" ? value.video : { ...value.image, mode: value.mode };
}

export function AiComposerModes({ value, attachments, disabled, onChange }: { value: AiComposerModeState; attachments: AiAttachment[]; disabled: boolean; onChange(value: AiComposerModeState): void }) {
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const outside = (event: PointerEvent) => { if (event.target instanceof Node && menu.current && !menu.current.contains(event.target)) menu.current.open = false; };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape" && menu.current?.open) { event.preventDefault(); menu.current.open = false; menu.current.querySelector("summary")?.focus(); } };
    document.addEventListener("pointerdown", outside); document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, []);
  useEffect(() => { if (disabled && menu.current) menu.current.open = false; }, [disabled]);
  const options = composerQuickOptions(value), profile = options && modelProfile(options.modelName);
  const update = (patch: Partial<AiQuickGenerationOptions>) => {
    if (!options) return;
    if (options.mode === "video") onChange({ ...value, video: { ...options, ...patch } as AiComposerModeState["video"] });
    else onChange({ ...value, image: { ...options, ...patch, mode: "text-image" } as AiComposerModeState["image"] });
  };
  const issue = quickAttachmentsIssue(value.mode, attachments);
  const videos = value.mode === "video" ? attachments.filter(item => item.kind === "video") : [];
  const needsPersonCheck = videos.some(item => value.personChecks[item.id] === undefined);
  return <div className="ai-quick-composer">
    <fieldset className="ai-quick-controls" disabled={disabled} aria-label="聊天创作模式与参数">
      <label className="ai-quick-mode"><span className="sr-only">创作模式</span><select aria-label="创作模式" title={options ? "快捷模式：原提示词直接提交官方 MCP" : "Agent：分析素材、调用 Skill、整理生成方案"} value={value.mode} onChange={event => { if (menu.current) menu.current.open = false; onChange({ ...value, mode: event.target.value as AiComposerMode }); }}>{AI_COMPOSER_MODES.map(mode => <option key={mode.value} value={mode.value}>{mode.label}</option>)}</select></label>
      {options && <>
        <label className="ai-quick-model"><span className="sr-only">生成模型</span><select aria-label="快捷生成模型" title={options.modelName} value={options.modelName} onChange={event => {
          const next = modelProfile(event.target.value)!;
          update({ modelName: next.name, aspectRatio: next.aspectRatios.includes(options.aspectRatio) ? options.aspectRatio : next.aspectRatios[0], resolution: next.resolutions.includes(options.resolution) ? options.resolution : next.resolutions.at(-1)!, networkEnabled: options.networkEnabled && next.networkSearchSupported,
            ...(options.mode !== "video" ? { imageBackground: options.imageBackground === "default" || next.imageBackgrounds?.includes(options.imageBackground) ? options.imageBackground : "default" } : {}) });
        }}>{(options.mode === "video" ? SEEDANCE_25_EDITIONS.map(item => ({ name: item.modelName, label: `SEEDANCE 2.5 · ${item.label}` })) : XINYING_IMAGE_PROFILES.map(item => ({ name: item.name, label: item.name }))).map(item => <option key={item.name} value={item.name}>{item.label}</option>)}</select></label>
        <details ref={menu} className="ai-quick-more"><summary aria-label="更多快捷生成参数" aria-disabled={disabled} data-needs-review={Boolean(issue || needsPersonCheck)} onClick={event => { if (disabled) event.preventDefault(); }} title={`${options.aspectRatio} · ${resolutionLabel(options.resolution)}${options.mode === "video" ? ` · ${options.duration}秒` : ""} · ${options.count}个任务${needsPersonCheck ? " · 请先检查视频人物情况" : ""}`}><SlidersHorizontal size={15} /></summary><div className="ai-quick-menu">
          <label>画面比例<select aria-label="快捷画面比例" value={options.aspectRatio} onChange={event => update({ aspectRatio: event.target.value })}>{profile?.aspectRatios.map(ratio => <option key={ratio}>{ratio}</option>)}</select></label>
          {options.mode === "video" && <label>视频时长<select aria-label="快捷视频时长" value={options.duration} onChange={event => update({ duration: Number(event.target.value) })}>{Array.from({ length: (profile?.maxDuration ?? 30) - 3 }, (_, index) => index + 4).map(seconds => <option key={seconds} value={seconds}>{seconds} 秒</option>)}</select></label>}
          <label>分辨率<select aria-label="快捷分辨率" disabled={options.mode === "video" && options.draftMode} value={options.resolution} onChange={event => update({ resolution: event.target.value })}>{profile?.resolutions.map(resolution => <option key={resolution} value={resolution}>{resolutionLabel(resolution)}</option>)}</select></label>
          <label>任务数量<select aria-label="快捷生成数量" value={options.count} onChange={event => update({ count: Number(event.target.value) })}>{[1, 2, 3, 4, 5, 6, 8, 10, 20].map(count => <option key={count} value={count}>{count} 个独立任务</option>)}</select></label>
          {options.mode === "video" ? <>
            <label>声音<input type="checkbox" checked={options.audioEnabled} onChange={event => update({ audioEnabled: event.target.checked })} /></label>
            <label title="开启后使用 480P、MP4；关闭后可重新选择清晰度">样片 · 480P MP4<input type="checkbox" checked={options.draftMode} onChange={event => update(event.target.checked ? { draftMode: true, resolution: "480p", videoFormat: "mp4" } : { draftMode: false })} /></label>
            <label>视频格式<select aria-label="快捷视频格式" value={options.videoFormat} disabled={options.draftMode} onChange={event => update({ videoFormat: event.target.value as "mp4" | "mov" })}>{profile?.videoFormats.map(format => <option key={format} value={format}>{format.toUpperCase()}</option>)}</select></label>
          </> : <label>图片背景<select aria-label="快捷图片背景" value={options.imageBackground} onChange={event => update({ imageBackground: event.target.value as "default" | "opaque" | "transparent" })}><option value="default">模型默认</option>{profile?.imageBackgrounds?.map(background => <option key={background} value={background}>{background === "transparent" ? "透明" : "不透明"}</option>)}</select></label>}
          <label>联网搜索<input type="checkbox" checked={options.networkEnabled} disabled={!profile?.networkSearchSupported} onChange={event => update({ networkEnabled: event.target.checked })} /></label>
          {videos.map(item => <label className="ai-quick-person" key={item.id}><span title={item.name}>{item.name}</span><select aria-label={`视频人物检查：${item.name}`} disabled={disabled} value={value.personChecks[item.id] === undefined ? "unknown" : value.personChecks[item.id] ? "person" : "none"} onChange={event => {
            const personChecks = { ...value.personChecks }; if (event.target.value === "unknown") delete personChecks[item.id]; else personChecks[item.id] = event.target.value === "person";
            onChange({ ...value, personChecks });
          }}><option value="unknown">请先检查人物情况</option><option value="person">已检查：有人 · 独立授权</option><option value="none">已检查：完全无人</option></select></label>)}
          {issue && <p className="ai-quick-issue">{issue}</p>}
          <p>仅官方 MCP · 原文提交 · 确认后生成<br />数量为独立任务数，单任务出图规则以模型为准；参数提交前重查官方能力。</p>
        </div></details>
      </>}
    </fieldset>
  </div>;
}
