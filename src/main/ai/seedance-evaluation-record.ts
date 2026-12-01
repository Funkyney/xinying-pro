import { z } from "zod";
import { AI_MODEL } from "../../shared/ai-contracts";
import type { SeedanceEvaluationReport } from "../../shared/seedance-evaluation";

export const MAX_SEEDANCE_EVALUATION_RECORD_BYTES = 32 * 1024 ** 2;
const count = z.number().int().nonnegative().safe();
const checks = z.array(z.object({ name: z.string().max(24_000), met: z.boolean() }).strict()).max(64);
const verdict = z.object({ score: z.number().int().min(0).max(4), judgePassed: z.boolean(), passed: z.boolean(), notes: z.string().max(4000),
  assertions: checks, forbidden: checks, sections: checks,
  dimensions: z.array(z.object({ name: z.string().max(100), score: z.number().int().min(0).max(4) }).strict()).max(11),
}).strict();
const reportSchema = z.object({
  id: z.string().uuid(), revision: count, token: z.string().regex(/^[a-f0-9]{64}$/), version: z.string().min(1).max(80),
  baseUrl: z.string().min(1).max(8192), model: z.literal(AI_MODEL), startedAt: z.string().datetime(), finishedAt: z.string().datetime().optional(), recoveredAt: z.string().datetime().optional(),
  status: z.enum(["awaiting-confirmation", "running", "completed", "failed", "cancelled", "interrupted"]),
  scope: z.enum(["all-cases", "selection"]), totalCases: count.min(1).max(200), maxRequests: count.min(2).max(400), requests: count.max(400),
  inputTokens: count.nullable(), outputTokens: count.nullable(), usageRequests: count.max(400),
  results: z.array(z.object({ id: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,119}$/), sequence: z.boolean(), critical: z.boolean(),
    status: z.enum(["pending", "responding", "judging", "completed", "failed", "cancelled", "skipped", "interrupted"]),
    response: z.string().max(24_000).optional(), verdict: verdict.optional(), note: z.string().max(2000),
  }).strict()).min(1).max(200),
  aggregate: z.object({ passed: z.boolean(), legacyAverage: z.number().min(0).max(3).nullable(), sequenceAverage: z.number().min(0).max(4).nullable() }).strict().nullable(),
  note: z.string().max(2000),
}).strict().superRefine((value, context) => {
  const ids = value.results.map(item => item.id);
  if (new Set(ids).size !== ids.length || ids.length > value.totalCases || value.maxRequests !== ids.length * 2 || value.requests > value.maxRequests
    || value.usageRequests > value.requests || value.scope === "all-cases" && ids.length !== value.totalCases
    || value.results.some(item => item.status === "completed" && (!item.verdict || item.response === undefined))
    || value.status === "completed" && (!value.aggregate || value.results.some(item => item.status !== "completed"))) {
    context.addIssue({ code: "custom", message: "评测记录不一致" });
  }
});
export function parseSeedanceEvaluationReport(value: unknown): SeedanceEvaluationReport {
  const parsed = reportSchema.safeParse(value);
  if (!parsed.success) throw Error("本地Seedance20评测记录无效，未重放请求或忽略记录");
  return parsed.data;
}
export function seedanceEvaluationSignature(report: Pick<SeedanceEvaluationReport, "token" | "results">): string {
  return JSON.stringify([report.token, report.results.map(item => item.id)]);
}
