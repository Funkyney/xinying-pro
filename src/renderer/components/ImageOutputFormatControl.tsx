import type { ImageOutputFormat } from "../../shared/contracts";
import { imageOutputFormatLabel } from "../../shared/image-output-format";
import { modelProfile } from "../../shared/model-profiles";

/** Preserve an incompatible saved choice until the user explicitly changes it. */
export function ImageOutputFormatControl({ modelName, value, onChange, label = "图片格式", disabled = false }: {
  modelName: string; value?: ImageOutputFormat; onChange(value: ImageOutputFormat): void; label?: string; disabled?: boolean;
}) {
  const selected = value ?? "default";
  const formats = ["default", ...(modelProfile(modelName)?.imageOutputFormats ?? [])];
  const unsupported = !formats.includes(selected);
  if (formats.length === 1 && !unsupported) return null;
  return <label className="image-background-control">{label}
    <select aria-label={label} value={selected} disabled={disabled} onChange={event => onChange(event.target.value as ImageOutputFormat)}>
      {unsupported && <option value={selected} disabled>{imageOutputFormatLabel(selected)}（原格式保留，需核对）</option>}
      {formats.map(format => <option key={format} value={format}>{imageOutputFormatLabel(format)}</option>)}
    </select>
    {selected === "gif" && <small>GIF 不支持此模型的透明背景；生成的 GIF 不等于所有模型均可接受的参考图。</small>}
  </label>;
}
