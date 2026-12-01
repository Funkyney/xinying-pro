import { z } from "zod";

const token = z.string().regex(/^[a-f0-9]{64}$/);
const id = z.string().min(1).max(256);
export const aiProjectMediaSelectionSchema = z.array(z.object({ kind: z.enum(["workbench", "result"]), id, token }).strict()).min(1).max(50);
export const aiProjectResultDownloadSchema = z.object({ id, token }).strict();
/** Model input contains no URL, destination, project override or approval. */
export const aiProjectMediaRequestSchema = z.discriminatedUnion("action", [
  z.object({ requestId: z.string().uuid(), action: z.literal("copy"), selection: aiProjectMediaSelectionSchema }).strict(),
  z.object({ requestId: z.string().uuid(), action: z.literal("download"), selection: aiProjectResultDownloadSchema }).strict(),
]);
export type AiProjectMediaRequestInput = z.infer<typeof aiProjectMediaRequestSchema>;
