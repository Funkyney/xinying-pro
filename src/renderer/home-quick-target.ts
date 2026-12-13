import type { AiGenerationTarget } from "../shared/ai-contracts";

/** A local readiness projection only; this never creates or changes a target. */
export function homeQuickProjectBinding(projectId?: string, projectBinding?: string, sharedTargetActive?: boolean): {
  platformUrl: string; workspaceId: string; catalogProjectId: string; sessionId: string;
} | null {
  if (!projectId?.trim() || sharedTargetActive !== true || !projectBinding) return null;
  try {
    const tuple: unknown = JSON.parse(projectBinding);
    if (!Array.isArray(tuple) || tuple.length !== 3 || !tuple.every(value => typeof value === "string" && value.trim().length > 0)) return null;
    const [platformUrl, workspaceId, catalogProjectId] = tuple as [string, string, string];
    const url = new URL(platformUrl);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    const sessions = url.searchParams.getAll("sessionId");
    if (sessions.length !== 1 || !sessions[0].trim()) return null;
    return { platformUrl, workspaceId, catalogProjectId, sessionId: sessions[0] };
  } catch {
    return null;
  }
}

export function homeQuickTargetReady(input: {
  projectId?: string; projectBinding?: string; sharedTargetActive?: boolean;
  target?: AiGenerationTarget | null; syncing?: boolean; outOfSync?: boolean;
}): boolean {
  if (input.syncing || input.outOfSync) return false;
  const binding = homeQuickProjectBinding(input.projectId, input.projectBinding, input.sharedTargetActive);
  const target = input.target;
  return Boolean(binding && target && target.localProjectId === input.projectId
    && target.platformUrl === binding.platformUrl && target.workspaceId === binding.workspaceId
    && target.catalogProjectId === binding.catalogProjectId && target.sessionId === binding.sessionId);
}
