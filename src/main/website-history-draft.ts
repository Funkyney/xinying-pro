import type { ConversationHistoryPage, ProjectInput } from "../shared/contracts";
import { generationOptions } from "../shared/generation-options";

/** Only the legacy missing-switch case is recoverable. Material identity,
 * unsupported models/tools and incomplete video specs still fail closed.
 * These are NEW draft choices, never evidence about the historical request. */
export function editableWebsiteHistory(page: ConversationHistoryPage): ConversationHistoryPage {
  return { ...page, entries: page.entries.map(entry => {
    if (entry.editUnavailableReason !== "原记录的高级选项回显不完整，未将缺失开关视为关闭") return entry;
    const defaults = { ...generationOptions({ modelName: entry.settings.modelName }), networkEnabled: true };
    const labels = { networkEnabled: "联网搜索", autoPortraitAudit: "自动图片人像审核", promptOptimizer: "提示词优化", draftMode: "样片模式", smartBalance: "智能均衡模式" } as const;
    const settings: Partial<ProjectInput> = { ...entry.settings }, warnings: string[] = [];
    for (const key of Object.keys(labels) as Array<keyof typeof labels>) {
      if (typeof settings[key] === "boolean") continue;
      settings[key] = defaults[key];
      warnings.push(`旧记录未保存${labels[key]}；本次草稿设为${defaults[key] ? "开启" : "关闭"}（可修改）`);
    }
    return { ...entry, settings, editUnavailableReason: "", editWarnings: warnings };
  }) };
}
