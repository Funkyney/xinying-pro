import { z } from "zod";

/** Fixed-size pages; no caller SQL, paths, arbitrary limits or private metadata. */
export const aiConversationHistoryInputSchema = z.object({
  query: z.string().max(200).optional(),
  cursor: z.object({ updatedAt: z.string().datetime(), id: z.string().uuid(), query: z.string().max(200) }).strict().optional(),
}).strict();
