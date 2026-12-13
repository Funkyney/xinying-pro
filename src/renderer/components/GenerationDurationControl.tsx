import { modelDurationLabel, modelDurationValues, type XinyingModelProfile } from "../../shared/model-profiles";
import { ProductInput } from "../liqui/ProductControls";
import { ProductSelect } from "../liqui/ProductSelect";

/** Preserve old numeric controls; new sparse declarations are not ranges. */
export function GenerationDurationControl({ profile, value, onChange }: { profile?: XinyingModelProfile; value: number; onChange(value: number): void }) {
  const values = modelDurationValues(profile);
  return profile?.durations || profile?.specialDurations || profile?.adaptiveDuration || profile?.parameterSupport?.duration === false ? <ProductSelect aria-label="时长（秒）" disabled={profile.parameterSupport?.duration === false} value={value} onChange={event => onChange(Number(event.target.value))}>
    {!values.includes(value) && <option value={value} disabled>{modelDurationLabel(value)} · 原参数保留</option>}
    {values.map(seconds => <option key={seconds} value={seconds}>{modelDurationLabel(seconds)}</option>)}
  </ProductSelect> : <ProductInput aria-label="时长（秒）" type="number" min={profile?.minDuration ?? 4} max={profile?.maxDuration ?? 30} value={value} onChange={event => onChange(Number(event.target.value))} />;
}
