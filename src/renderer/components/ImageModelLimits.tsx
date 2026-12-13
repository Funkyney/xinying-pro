import type { GenerationCapabilities } from "../../shared/contracts";
import { imageConstraints } from "../../shared/image-generation-constraints";
import { modelProfile } from "../../shared/model-profiles";

export function ImageModelLimits({ modelName, count, capabilities }: { modelName: string; count?: number; capabilities?: GenerationCapabilities | null }) {
  const limits = imageConstraints(modelName, capabilities);
  if (!limits) return null;
  const range = (value: [number | null, number | null]) => value[0] === null ? `≤${value[1]}` : value[1] === null ? `≥${value[0]}` : `${value[0]}–${value[1]}`;
  return <small className="muted-text image-model-limits" aria-label="图片模型参考限制">
    {count === undefined ? `最多 ${limits.maxReferences} 张参考图` : `已选 ${count}／最多 ${limits.maxReferences} 张`}
    {limits.maxFileSizeMB === null ? " · 本地上传大小未声明，暂不可用" : ` · 单张 ≤${limits.maxFileSizeMB} MB`}
    {` · ${limits.formats.filter(item => item !== "jpeg").join(" / ").toUpperCase()}`}
    {limits.longSide && ` · 长边 ${range(limits.longSide)} px`}
    {limits.shortSide && ` · 短边 ${range(limits.shortSide)} px`}
    {limits.minAspectRatio !== undefined && limits.maxAspectRatio !== undefined && ` · 宽高比 ${limits.minAspectRatio}–${limits.maxAspectRatio}`}
    {!capabilities?.models.find(item => item.name === modelName)?.imageConstraints && !modelProfile(modelName)?.imageConstraints && " · 本地预设，提交前核对官方目录"}
  </small>;
}
