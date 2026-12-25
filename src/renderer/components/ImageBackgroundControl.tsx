import { useId } from "react";
import type { ImageBackground, GenerationCapabilities } from "../../shared/contracts";
import { imageBackgroundLabel } from "../../shared/image-background";
import { modelProfile } from "../../shared/model-profiles";
import { imageConstraints } from "../../shared/image-generation-constraints";

/** Same image-only choice in workbench, AI proposal and result re-edit.
 * Keep incompatible retained settings visible; never silently reset them. */
export function ImageBackgroundControl({ modelName, value, onChange, capabilities }: {
  modelName: string; value?: ImageBackground; onChange(value: ImageBackground): void; capabilities?: GenerationCapabilities | null;
}) {
  const id = useId(), selected = value ?? "default";
  const options: ImageBackground[] = ["default", ...((imageConstraints(modelName, capabilities)?.backgrounds ?? modelProfile(modelName)?.imageBackgrounds ?? []).filter(item => item === "auto" || item === "opaque" || item === "transparent") as ImageBackground[])];
  const unsupported = !options.includes(selected);
  if (options.length === 1 && !unsupported) return null;
  return <label className="image-background-control">图片背景
    <select aria-label="图片背景" aria-describedby={`${id}-note`} value={selected} onChange={event => onChange(event.target.value as ImageBackground)}>
      {unsupported && <option value={selected} disabled>{imageBackgroundLabel(selected)}（当前模型不支持）</option>}
      {options.map(option => <option key={option} value={option}>{imageBackgroundLabel(option)}</option>)}
    </select>
    <small id={`${id}-note`} className={!unsupported && selected !== "transparent" ? "sr-only" : undefined}>{unsupported ? "已保留原设置，请明确选择；不会自动关闭透明背景。" : selected === "transparent" ? "请求带透明通道的原图；不是白底预览或仅在提示词中描述透明。" : "提交时复核官方模型契约；模型默认不额外传背景参数。"}</small>
  </label>;
}
