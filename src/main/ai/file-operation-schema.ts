import { z } from "zod";

const filePath = z.string().min(1).max(2048);
const requestId = z.string().uuid();
const expectedVersion = z.string().regex(/^[a-f0-9]{64}$/);
export const aiFileOperationSchema = z.discriminatedUnion("action", [
  z.object({ requestId, action: z.enum(["copy", "move", "rename"]), path: filePath, destination: filePath, expectedVersion, directory: z.literal(true).optional() }).strict(),
  z.object({ requestId, action: z.literal("trash"), path: filePath, expectedVersion, directory: z.literal(true).optional() }).strict(),
  z.object({ requestId, action: z.literal("mkdir"), path: filePath }).strict(),
]);
