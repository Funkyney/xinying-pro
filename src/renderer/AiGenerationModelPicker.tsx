import type { AiGenerationModels } from "../shared/ai-generation-models";
import { AI_VIDEO_MODEL_CHOICES } from "../shared/ai-generation-models";
import { XINYING_IMAGE_PROFILES } from "../shared/model-profiles";
import { useEffect, useState } from "react";
import type { GenerationCapabilities } from "../shared/contracts";
import { imageConstraints } from "../shared/image-generation-constraints";

export function AiGenerationModelPicker({ value, disabled, onChange }: {
  value: AiGenerationModels; disabled: boolean; onChange(value: AiGenerationModels): void;
}) {
  const [catalog, setCatalog] = useState<GenerationCapabilities | null>(null);
  useEffect(() => {
    let live = true;
    if (window.xinying?.generationCapabilities) void window.xinying.generationCapabilities("image-generation").then(result => { if (live) setCatalog(result); }).catch(() => {});
    return () => { live = false; };
  }, []);
  const selected = catalog?.models.find(item => item.name === value.imageModel);
  const issue = selected?.unavailableReason ?? selected?.localReferenceIssue;
  const limits = imageConstraints(value.imageModel, catalog);
  return <fieldset className="ai-agent-models" disabled={disabled} aria-label="Agent 生成模型">
    <span className="ai-agent-badge" title="统一 Agent：分析素材、调用 Skill、准备方案和生成">Agent</span>
    <label><span>图</span><select aria-label="生图模型" title={`生图：${value.imageModel}；不会自动更换`} value={value.imageModel} onChange={event => onChange({ ...value, imageModel: event.target.value })}>
      {XINYING_IMAGE_PROFILES.map(item => { const live = catalog?.models.find(model => model.name === item.name); return <option key={item.name} value={item.name} disabled={Boolean(catalog && (!live || live.unavailableReason))}>{item.name.replace("Nanobanana", "Banana")}{catalog && !live ? " · 当前目录未提供" : live?.unavailableReason ? " · 暂不可用" : live?.localReferenceIssue ? " · 本地参考图受限" : ""}</option>; })}
    </select></label>
    {limits && <span className="ai-caption ai-agent-limit" title={`参考图最多 ${limits.maxReferences} 张；${limits.maxFileSizeMB === null ? "本地上传契约未确认" : `单张不超过 ${limits.maxFileSizeMB} MB`}；${limits.formats.join(" / ")}`}>≤{limits.maxReferences}图</span>}
    {issue && <span className="ai-caption ai-agent-limit" aria-label="模型限制" title={`${issue}。不自动替换模型；有效历史云素材不等于本地上传。`}>ⓘ</span>}
    <label><span>视频</span><select aria-label="视频模型" title={`视频：${value.videoModel}；不会自动更换`} value={value.videoModel} onChange={event => onChange({ ...value, videoModel: event.target.value })}>
      {AI_VIDEO_MODEL_CHOICES.map(item => <option key={item.name} value={item.name}>{item.shortName}{item.name.includes("海外") ? "" : item.name.includes("2.5") ? " · 国内" : ""}</option>)}
    </select></label>
  </fieldset>;
}
