import { ProductSelect } from "./liqui/ProductSelect";
import type { AiGenerationModels } from "../shared/ai-generation-models";
import { generationModelDisabled, generationModelSuffix, useGenerationModelProfiles, useGenerationModels } from "./generation-model-store";
import { useEffect, useState } from "react";
import type { GenerationCapabilities } from "../shared/contracts";
import { imageConstraints } from "../shared/image-generation-constraints";

export function AiGenerationModelPicker({ value, disabled, onChange }: {
  value: AiGenerationModels; disabled: boolean; onChange(value: AiGenerationModels): void;
}) {
  const { images, videos } = useGenerationModelProfiles();
  const directory = useGenerationModels();
  const [catalog, setCatalog] = useState<GenerationCapabilities | null>(null);
  useEffect(() => {
    let live = true;
    if (window.xinying?.generationCapabilities) void window.xinying.generationCapabilities("image-generation").then(result => { if (live) setCatalog(result); }).catch(() => {});
    return () => { live = false; };
  }, [directory.scopeKey, directory.checkedAt]);
  const selected = catalog?.models.find(item => item.name === value.imageModel);
  const issue = selected?.unavailableReason ?? selected?.localReferenceIssue;
  const limits = imageConstraints(value.imageModel, catalog);
  return <fieldset className="ai-agent-models" disabled={disabled} aria-label="Agent 生成模型">
    <label><span>图</span><ProductSelect aria-label="生图模型" title={`生图：${value.imageModel}；不会自动更换`} value={value.imageModel} onChange={event => onChange({ ...value, imageModel: event.target.value })}>
      {!images.some(item => item.name === value.imageModel) && <option value={value.imageModel} disabled>{value.imageModel} · 原选择保留</option>}
      {images.map(item => { const live = catalog?.models.find(model => model.name === item.name); return <option key={item.name} value={item.name} disabled={generationModelDisabled(item.name) || Boolean(live?.unavailableReason)}>{item.name.replace("Nanobanana", "Banana")}{generationModelSuffix(item.name) || (catalog && !live ? " · 能力待核对" : live?.unavailableReason ? " · 暂不可用" : live?.localReferenceIssue ? " · 本地参考图受限" : "")}</option>; })}
    </ProductSelect></label>
    {limits && <span className="ai-caption ai-agent-limit" title={`参考图最多 ${limits.maxReferences} 张；${limits.maxFileSizeMB === null ? "本地上传契约未确认" : `单张不超过 ${limits.maxFileSizeMB} MB`}；${limits.formats.join(" / ")}`}>≤{limits.maxReferences}图</span>}
    {issue && <span className="ai-caption ai-agent-limit" aria-label="模型限制" title={`${issue}。不自动替换模型；有效历史云素材不等于本地上传。`}>ⓘ</span>}
    <label><span>视频</span><ProductSelect aria-label="视频模型" title={`视频：${value.videoModel}；不会自动更换`} value={value.videoModel} onChange={event => onChange({ ...value, videoModel: event.target.value })}>
      {!videos.some(item => item.name === value.videoModel) && <option value={value.videoModel} disabled>{value.videoModel} · 原选择保留</option>}
      {videos.map(item => <option key={item.name} value={item.name} disabled={generationModelDisabled(item.name)}>{item.shortName}{item.name.includes("海外") ? "" : item.name.includes("2.5") ? " · 国内" : ""}{generationModelSuffix(item.name)}</option>)}
    </ProductSelect></label>
  </fieldset>;
}
