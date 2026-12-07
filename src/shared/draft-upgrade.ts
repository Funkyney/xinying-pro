import type { ConversationHistoryEntry, Job, PlatformResult } from "./contracts";
import { jobPresentation } from "./job-presentation";

export type DraftUpgradeResolution = "1080p" | "4k";
export interface DraftUpgradeInput { projectId: string; taskId: number; resolution: DraftUpgradeResolution }
export interface DraftUpgradeSource { projectId: string; taskId: number; remoteProjectId?: string }

export const validDraftTaskId = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;
export const validDraftResolution = (value: unknown): value is DraftUpgradeResolution => value === "1080p" || value === "4k";

export const activeDraftUpgrade = (job: Job): boolean => Boolean(jobPresentation(job).draftUpgrade)
  && ["queued", "submitting", "running"].includes(job.status);

/** Exact source identity only; never infer an upgrade from titles, preview URLs
 * or resolution. Remote identity lets the same project's other local views
 * display the same original upgrade without submitting another operation. */
export function draftUpgradeMatches(job: Job, source: DraftUpgradeSource): boolean {
  const upgrade = jobPresentation(job).draftUpgrade;
  return Boolean(upgrade && upgrade.sourceTaskId === source.taskId
    && (source.remoteProjectId ? upgrade.remoteProjectId === source.remoteProjectId : job.projectId === source.projectId));
}

export function draftUpgradeProgress(job: Job): number | null {
  return job.status === "running" && typeof job.progress === "number" && Number.isFinite(job.progress)
    && job.progress >= 0 && job.progress <= 100 ? Math.round(job.progress) : null;
}

/** Visibility hints only. The main process must re-read the exact task before
 * enqueue/dispatch; resolution, URLs or a renderer flag never prove a draft. */
export function resultDraftSource(result: PlatformResult): DraftUpgradeSource | null {
  const p = result.parameters, receipt = p?.officialReceipt as Record<string, unknown> | undefined;
  return result.mediaKind === "video" && p?.draftMode === true && p.executionEngine === "official-mcp"
    && validDraftTaskId(receipt?.taskId) ? { projectId: result.projectId, taskId: receipt.taskId,
      ...(typeof receipt.projectId === "string" && receipt.projectId ? { remoteProjectId: receipt.projectId } : {}) } : null;
}

export function historyDraftSource(projectId: string, entry: ConversationHistoryEntry): DraftUpgradeSource | null {
  return entry.mediaKind !== "image" && entry.status === "completed" && entry.settings.draftMode === true
    && validDraftTaskId(entry.officialTaskId) ? { projectId, taskId: entry.officialTaskId } : null;
}
