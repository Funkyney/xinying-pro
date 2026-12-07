import { z } from "zod";

/** Fixed-size pages; no caller SQL, paths, arbitrary limits or private metadata. */
export const aiConversationHistoryInputSchema = z.object({
  query: z.string().max(200).optional(),
  deleted: z.boolean().optional(),
  groupId: z.string().uuid().nullable().optional(),
  cursor: z.object({ updatedAt: z.string().datetime(), id: z.string().uuid(), query: z.string().max(200), deleted: z.literal(true).optional(), pinned: z.boolean().optional(), groupId: z.string().uuid().nullable().optional() }).strict().optional(),
}).strict();

export const aiConversationOrganizationSchema = z.object({
  groupId: z.string().uuid().nullable().optional(), pinned: z.boolean().optional(),
  status: z.enum(["none", "working", "done"]).optional(), color: z.enum(["none", "blue", "green", "amber", "purple", "red"]).optional(),
}).strict().refine(value => Object.keys(value).length > 0, "请选择要修改的标记");
export const aiConversationGroupChangeSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), name: z.string().trim().min(1).max(60) }).strict(),
  z.object({ action: z.literal("update"), id: z.string().uuid(), name: z.string().trim().min(1).max(60).optional(), pinned: z.boolean().optional() }).strict(),
  z.object({ action: z.literal("remove"), id: z.string().uuid(), confirm: z.literal(true) }).strict(),
]);

/** Bounded, explicit local-only management; never accepts paths or remote IDs. */
export const aiConversationRemovalInputSchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(200).refine(ids => new Set(ids).size === ids.length, "不能重复选择对话"),
  confirm: z.literal(true),
}).strict();
