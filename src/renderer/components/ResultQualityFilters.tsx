import type { PlatformResult } from "../../shared/contracts";
import { countResultQualities, VIDEO_RESOLUTIONS, videoResolutionLabel, type ResultQualityFilter } from "../../shared/result-quality";

export function ResultQualityFilters({ results, value, onChange }: { results: PlatformResult[]; value: ResultQualityFilter; onChange: (value: ResultQualityFilter) => void }) {
  const counts = countResultQualities(results);
  const options: Array<{ key: ResultQualityFilter; label: string }> = [
    { key: "all", label: "全部画质" }, { key: "draft", label: "样片" },
    ...VIDEO_RESOLUTIONS.filter(key => ["720p", "1080p", "4k"].includes(key) || value === key || counts[key] > 0)
      .map(key => ({ key, label: videoResolutionLabel(key) })),
    { key: "unknown", label: "未标注" },
  ];
  return <div className="result-quality-filter-row" role="group" aria-label="视频画质筛选">
    <span className="result-quality-filter-label">视频画质</span>
    <div className="result-filter-chips">{options.map(item => <button key={item.key} type="button" aria-pressed={value === item.key}
      className={value === item.key ? "active" : ""} onClick={() => onChange(item.key)}>
      <span>{item.label}</span><b>{counts[item.key]}</b>
    </button>)}</div>
  </div>;
}
