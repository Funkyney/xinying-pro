import type { GenerationBatch, ManualGenerationRequest, ManualSubmissionState } from "../shared/contracts";
import { MANUAL_REQUEST_UUID, validGenerationCount, validManualRequest } from "../shared/manual-generation";
import { AppError } from "./errors";
import type { XinyingDatabase } from "./database";

const prefix = "manual_generation_request_v1:";
interface Receipt extends ManualGenerationRequest {
  version: 1; projectId: string; count: number; state: "queued" | "abandoned";
  batchId?: string; jobIds?: string[];
}
const invalid = () => new AppError("MANUAL_SUBMISSION_INVALID", "提交批次标识或方案校验无效，未创建任务；请重新预览");
const conflict = () => new AppError("MANUAL_SUBMISSION_CONFLICT", "该提交标识已用于不同方案或条数，未创建新任务；请先核对原批次");
const unavailable = () => new AppError("MANUAL_SUBMISSION_UNAVAILABLE", "原提交记录已损坏或任务已被删除，不能确认回执；已停止新增，未重复提交");

/** Durable non-secret tombstones survive deletion of jobs/projects. Never infer
 * that a missing job means a paid request is safe to create again. */
export class ManualGenerationRequests {
  constructor(private readonly database: XinyingDatabase) {}
  validate(projectId: string, count: number, request: ManualGenerationRequest): void {
    if (typeof projectId !== "string" || !MANUAL_REQUEST_UUID.test(projectId) || !validGenerationCount(count) || !validManualRequest(request)) throw invalid();
  }
  private read(projectId: string, count: number, request: ManualGenerationRequest): Receipt | null {
    this.validate(projectId, count, request);
    const row = this.database.db.prepare("SELECT value_json FROM settings WHERE key = ?").get(prefix + request.requestId) as { value_json: string } | undefined;
    if (!row) return null;
    let saved: Receipt;
    try { saved = JSON.parse(row.value_json); } catch { throw unavailable(); }
    if (!saved || saved.version !== 1 || saved.requestId !== request.requestId || typeof saved.projectId !== "string" || !MANUAL_REQUEST_UUID.test(saved.projectId)
      || !validGenerationCount(saved.count) || typeof saved.snapshotDigest !== "string" || !/^[a-f0-9]{64}$/.test(saved.snapshotDigest)
      || !["queued", "abandoned"].includes(saved.state)) throw unavailable();
    if (saved.projectId !== projectId || saved.count !== count || saved.snapshotDigest !== request.snapshotDigest) throw conflict();
    return saved;
  }
  state(projectId: string, count: number, request: ManualGenerationRequest): ManualSubmissionState {
    return this.database.transaction(() => {
      const saved = this.read(projectId, count, request);
      if (!saved) return { state: "not-found" };
      if (saved.state === "abandoned") return { state: "abandoned" };
      if (typeof saved.batchId !== "string" || !MANUAL_REQUEST_UUID.test(saved.batchId) || !Array.isArray(saved.jobIds)
        || saved.jobIds.length !== count || new Set(saved.jobIds).size !== count || saved.jobIds.some(id => typeof id !== "string" || !MANUAL_REQUEST_UUID.test(id))) throw unavailable();
      const jobs = this.database.rows.generationJobsByBatch(saved.batchId).map(row => this.database.mapJob(row));
      if (jobs.length !== count || jobs.some((job, index) => job.id !== saved.jobIds![index] || job.projectId !== projectId
        || job.parameters.manualSubmissionRequestId !== request.requestId || job.parameters.manualSnapshotDigest !== request.snapshotDigest
        || job.parameters.takeNumber !== index + 1 || job.parameters.takeCount !== count)) throw unavailable();
      return { state: "queued", batch: { batchId: saved.batchId, count, jobs, deduplicated: true } };
    });
  }
  commit(projectId: string, count: number, request: ManualGenerationRequest, batch: GenerationBatch): void {
    this.validate(projectId, count, request);
    if (!this.database.db.inTransaction || batch.count !== count || batch.jobs.length !== count) throw invalid();
    this.insert({ version: 1, projectId, count, ...request, state: "queued", batchId: batch.batchId, jobIds: batch.jobs.map(job => job.id) });
  }
  abandon(projectId: string, count: number, request: ManualGenerationRequest): ManualSubmissionState {
    // This is a tombstone, not cancellation of an accepted/cloud task. A late
    // submit using this key can no longer pass the same atomic queue check.
    return this.database.transaction(() => {
      const state = this.state(projectId, count, request);
      if (state.state !== "not-found") return state;
      this.insert({ version: 1, projectId, count, ...request, state: "abandoned" });
      return { state: "abandoned" };
    });
  }
  private insert(receipt: Receipt): void {
    this.database.db.prepare("INSERT INTO settings (key,value_json,updated_at) VALUES (?,?,?)")
      .run(prefix + receipt.requestId, JSON.stringify(receipt), new Date().toISOString());
  }
}
