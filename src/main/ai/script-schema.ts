import { z } from "zod";

export const aiScriptSchema = z.object({
  requestId: z.string().uuid(), path: z.string().min(1).max(2048),
  expectedVersion: z.string().regex(/^[a-f0-9]{64}$/),
  args: z.array(z.string().max(2048).refine(value => !value.includes("\0"), "参数不能包含空字节")).max(32),
  cwd: z.string().min(1).max(2048).optional(),
  timeoutMs: z.number().int().min(1000).max(600_000),
}).strict().refine(value => value.args.reduce((sum, arg) => sum + arg.length, 0) <= 16_384, "参数总长度不能超过16384字符");
