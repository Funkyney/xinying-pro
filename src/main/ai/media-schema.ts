import { z } from "zod";

export const aiVideoStoryboardOptionsSchema = z.object({
  count: z.number().int().min(2).max(8).optional(),
  startSeconds: z.number().min(0).max(86_400).optional(),
  endSeconds: z.number().positive().max(86_400).optional(),
}).strict();

export const aiArchivedVideoReadOptionsSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("frame"), seconds: z.number().min(0).max(86_400) }).strict(),
  z.object({ kind: z.literal("endpoint"), endpoint: z.enum(["first", "last"]) }).strict(),
  aiVideoStoryboardOptionsSchema.extend({ kind: z.literal("storyboard") }).strict(),
]);
