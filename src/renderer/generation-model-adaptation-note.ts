/** Presentation only; compatibility rules belong to the shared adapter. */
export function generationModelAdaptationNote(value: { changes: readonly { field: string; from: unknown }[]; blockers: readonly string[] }): string {
  const labels: Record<string, string> = { mode: "生成模式", aspectRatio: "比例", resolution: "分辨率", duration: "时长", videoFormat: "视频格式",
    audioEnabled: "声音", draftMode: "样片", smartBalance: "均衡", promptOptimizer: "提示词优化", networkEnabled: "联网",
    autoPortraitAudit: "审核设置", imageBackground: "图片背景", imageOutputFormat: "图片格式", inspiration: "灵感选项" };
  const changed = [...new Set(value.changes.filter(change => change.field !== "modelName" && change.from !== undefined).map(change => labels[change.field] ?? "模型参数"))];
  const note = changed.length ? `已按新模型适配${changed.join("、")}。` : "模型已切换，兼容参数保持不变。";
  return `${note}${value.blockers.length ? `素材全部保留：${value.blockers.join("；")}。` : ""}未提交生成。`;
}
