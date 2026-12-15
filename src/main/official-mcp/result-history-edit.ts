import crypto from "node:crypto";
import type { XinyingService } from "../../core/service";
import { AppError } from "../../core/errors";
import { OfficialHistoryBindings } from "../../core/official-history-bindings";
import type { ConversationHistoryEntry, PlatformResult, Project, ResultHistoryEditPreview } from "../../shared/contracts";
import { editableWebsiteHistory } from "../website-history-draft";

export interface ResultHistoryEvidence {
  entry: ConversationHistoryEntry;
  actor: string;
  personFreeIds?: number[];
  assertCurrent(): void;
}

/** Ignore local annotations/downloads, not the identity of the selected asset. */
export function resultHistoryIdentity(result: PlatformResult): string {
  return JSON.stringify([result.id, result.projectId, result.platformProjectId, result.platformTaskId, result.jobId,
    result.mediaKind, result.available, result.outputUrl, result.officialMaterial?.materialId, result.officialMaterial?.remoteProjectId]);
}

/** The client supplies only an opaque selection. Neither renderer snapshots,
 * paths, material IDs nor an old website session become execution authority.
 * Opening an editor creates an independent local draft, never a paid task. */
export class ResultHistoryEdits {
  private readonly choices = new Map<string, { at: number; resultId: string; identity: string; project: Project;
    evidence: ResultHistoryEvidence; copiedId?: string }>();
  constructor(private readonly core: XinyingService, private readonly read: (result: PlatformResult) => Promise<ResultHistoryEvidence>) {}

  async prepare(resultId: string): Promise<ResultHistoryEditPreview> {
    if (typeof resultId !== "string" || !resultId || resultId.length > 512) throw new AppError("RESULT_HISTORY_INPUT", "请选择结果库中的原素材");
    const result = this.core.getResult(resultId), identity = resultHistoryIdentity(result), project = structuredClone(this.core.getProject(result.projectId));
    if (!result.available || !result.officialMaterial) throw new AppError("RESULT_HISTORY_UNAVAILABLE", "此结果没有已核实的官方素材编号，请先同步结果库");
    const evidence = await this.read(result);
    evidence.assertCurrent();
    if (resultHistoryIdentity(this.core.getResult(resultId)) !== identity) throw new AppError("RESULT_HISTORY_CHANGED", "读取期间原素材已变化，请重新打开；未创建草稿");
    const entry = editableWebsiteHistory({ sessionId: evidence.entry.source.sessionId, entries: [evidence.entry], hasMore: false, beforeEventId: null }).entries[0];
    if (entry.editUnavailableReason) throw new AppError("RESULT_HISTORY_UNAVAILABLE", entry.editUnavailableReason);
    evidence.entry = entry;
    const selectionId = crypto.randomUUID();
    for (const [key, choice] of this.choices) if (Date.now() - choice.at > 10 * 60_000) this.choices.delete(key);
    if (this.choices.size >= 20) this.choices.delete(this.choices.keys().next().value!);
    this.choices.set(selectionId, { at: Date.now(), resultId, identity, project, evidence });
    return { selectionId, entry: structuredClone(entry) };
  }

  copy(selectionId: string, acceptDefaults?: true): Project {
    if (typeof selectionId !== "string" || acceptDefaults !== undefined && acceptDefaults !== true) throw new AppError("RESULT_HISTORY_INPUT", "重新编辑请求无效");
    const choice = this.choices.get(selectionId);
    if (!choice || Date.now() < choice.at || Date.now() - choice.at > 10 * 60_000) throw new AppError("RESULT_HISTORY_EXPIRED", "原素材的编辑预览已过期，请重新点击重新编辑");
    choice.evidence.assertCurrent();
    if (choice.copiedId) return this.core.getProject(choice.copiedId);
    if (resultHistoryIdentity(this.core.getResult(choice.resultId)) !== choice.identity) throw new AppError("RESULT_HISTORY_CHANGED", "原素材已变化，请重新打开；未创建草稿");
    const { entry, actor, personFreeIds } = choice.evidence, original = choice.project;
    if (entry.editWarnings?.length && !acceptDefaults) throw new AppError("RESULT_HISTORY_DEFAULTS_REQUIRED", "旧记录缺少部分开关，请确认本次草稿设置；原记录未改变");
    const project = this.core.database.transaction(() => {
      choice.evidence.assertCurrent();
      const draft = this.core.createProject({ ...entry.settings, name: `${original.name} · 重新编辑`,
        platformWorkspaceId: original.platformWorkspaceId, platformProjectId: original.platformProjectId,
        platformUrl: `https://blueaivideo.com/agentlab?tab=generation&projectId=${encodeURIComponent(entry.source.remoteProjectId)}` });
      const { bindingId: _binding, materialOrder: _order, reuseTarget: _target, ...source } = entry.source;
      const bound = new OfficialHistoryBindings(this.core.database).register(draft.id, actor,
        { ...source, needsTargetSelection: true }, personFreeIds);
      return this.core.updateProject(draft.id, { ...entry.settings, inspiration: {}, imageBackground: entry.settings.imageBackground ?? "default", imageOutputFormat: entry.settings.imageOutputFormat ?? "default", historySource: bound });
    });
    choice.copiedId = project.id;
    return project;
  }
}
