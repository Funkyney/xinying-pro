import { z } from "zod";
import type { DirectorManifest, GenerationBatch } from "../shared/contracts";
import { generationDigest } from "./generation-snapshot";
import { AppError } from "./errors";

const count = z.number().int().nonnegative();
const summarySchema = z.object({
  materialRouting: z.object({ nonAudio: count, officialImages: count, explicit: count, cacheHits: count, deterministic: count, typesafe: count, unresolved: count }).strict().nullable(),
  authorization: z.object({ required: count, reused: count, jobs: z.array(z.object({ id: z.string().uuid(), status: z.literal("completed") }).strict()) }).strict(),
  mapping: z.object({ materialCount: count, orderedLabels: z.array(z.string()) }).strict(),
}).strict();
export const directorBatchApprovalSchema = z.object({
  inputDigest: z.string().regex(/^[a-f0-9]{64}$/), snapshotDigest: z.string().regex(/^[a-f0-9]{64}$/), summary: summarySchema,
}).strict();
export type DirectorBatchApproval = z.infer<typeof directorBatchApprovalSchema>;
export const directorManifestDigest = (manifest: DirectorManifest, count: number): string => generationDigest({ ...manifest, count });
export const directorBatchConflict = () => new AppError("DIRECTOR_RUN_KEY_CONFLICT", "此请求已关联不同方案或缺少原方案凭据；已停止准备、授权和新增任务，不能用同一编号重投");
export function directorBatchApproval(batch: GenerationBatch, manifest: DirectorManifest, count: number): DirectorBatchApproval {
  const inputDigest = directorManifestDigest(manifest, count);
  const values = batch.jobs.map(job => directorBatchApprovalSchema.safeParse(job.parameters.directorRequest));
  const first = values[0];
  if (!first?.success || batch.count !== count || batch.jobs.some(job => job.projectId !== manifest.projectId
    || generationDigest(job.parameters.generationExecution) !== generationDigest(manifest.execution))
    || values.some(value => !value.success || value.data.inputDigest !== inputDigest || generationDigest(value.data) !== generationDigest(first.data))) throw directorBatchConflict();
  return first.data;
}
