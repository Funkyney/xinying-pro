import type { AiGenerationTarget } from "./ai-contracts";

/** Names belong to local drafts. Only the bound IDs identify the official
 * destination; never infer or switch a destination from a draft's title. */
export function generationTargetDescription(target: AiGenerationTarget): string {
  return `本地草稿：${target.name}\n心影项目 ID：${target.remoteProjectId}\n心影会话：${target.sessionId || "尚未选择"}`;
}

export function generationTargetShortId(id: string): string {
  return id.length > 10 ? `${id.slice(0, 10)}…` : id;
}
