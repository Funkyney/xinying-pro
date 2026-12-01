/** Small, explicit creative continuity record, not an authorization or task. */
export const AI_CREATIVE_FIELDS = [
  ["decisions", "创作决策"], ["characters", "角色设定"],
  ["shots", "镜头连续性"], ["materials", "素材编号与用途"],
] as const;
export const AI_CREATIVE_FIELD_LIMIT = 2000;
export type AiCreativeContent = Record<typeof AI_CREATIVE_FIELDS[number][0], string>;
export const emptyAiCreativeContent = (): AiCreativeContent => ({ decisions: "", characters: "", shots: "", materials: "" });
export interface AiCreativeContext {
  conversationId: string;
  revision: number;
  enabled: boolean;
  confirmed: { content: AiCreativeContent; updatedAt: string } | null;
  proposal: { content: AiCreativeContent; updatedAt: string } | null;
  updatedAt: string | null;
}
export type AiCreativeContextChange =
  | { action: "confirm"; expectedRevision: number; content: AiCreativeContent; enabled: boolean }
  | { action: "configure"; expectedRevision: number; enabled: boolean }
  | { action: "dismiss"; expectedRevision: number };
