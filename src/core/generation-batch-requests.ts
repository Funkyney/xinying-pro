import { createHash } from "node:crypto";
import type { GenerationBatch, Job } from "../shared/contracts";
import type { XinyingDatabase } from "./database";
import { AppError } from "./errors";

const prefix = "generation_batch_request_v1:";
const intentPrefix = "generation_director_intent_v1:";
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const digest = (key: string) => createHash("sha256").update(key).digest("hex");
const unavailable = () => new AppError("GENERATION_BATCH_UNAVAILABLE", "原生成批次记录不完整或已删除，无法确认全部回执；未新建、上传或重复提交，请保留原批次核对");
interface Receipt {
  version: 1; requestKeyDigest: string; state: "queued" | "unavailable";
  projectId?: string; batchId?: string; count?: number; jobIds?: string[];
}
interface DirectorIntent { version: 1; requestKeyDigest: string; projectId: string; count: number; inputDigest: string }

export function requireGenerationRequestId(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 200 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new AppError("GENERATION_REQUEST_ID_REQUIRED", "必须提供本次生成的固定 requestId（1–200 字符）；中断重试沿用原编号，只有明确新增一批才使用新编号，未创建任务");
  }
  return value.trim();
}

/** A non-secret receipt independent of deletable jobs. Queue + receipt commit
 * atomically. Missing/corrupt members must NEVER mean a request is new. */
export class GenerationBatchRequests {
  constructor(private readonly database: XinyingDatabase) {}
  /** Bind content before any asynchronous readiness/routing/preparation work.
   * This is an immutable identity, NOT a lease or proof of platform acceptance. */
  bindDirectorIntent(requestId: string, input: Pick<DirectorIntent, "projectId" | "count" | "inputDigest">): void {
    const keyDigest = digest(requireGenerationRequestId(requestId));
    if (!Number.isInteger(input.count) || input.count < 1 || input.count > 20) {
      throw new AppError("INVALID_GENERATION_COUNT", "单次批量生成数量必须是 1 到 20 的整数");
    }
    const conflict = () => new AppError("DIRECTOR_RUN_KEY_CONFLICT", "此请求已绑定原始生成方案或原凭据损坏；未重新准备、授权或新增任务，请沿用原方案核对原编号");
    if (!uuid.test(input.projectId) || !/^[a-f0-9]{64}$/.test(input.inputDigest)) throw conflict();
    const expected: DirectorIntent = { version: 1, requestKeyDigest: keyDigest, projectId: input.projectId, count: input.count, inputDigest: input.inputDigest };
    this.database.transaction(() => {
      // Obtain the write lock before reading, including across CLI processes.
      // An existing identity is never replaced, even after pre-queue failure.
      this.database.db.prepare("INSERT INTO settings (key,value_json,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO NOTHING")
        .run(intentPrefix + keyDigest, JSON.stringify(expected), new Date().toISOString());
      const row = this.database.db.prepare("SELECT value_json FROM settings WHERE key=?").get(intentPrefix + keyDigest) as { value_json: string };
      let saved: DirectorIntent;
      try { saved = JSON.parse(row.value_json); } catch { throw conflict(); }
      if (!saved || Object.keys(saved).length !== Object.keys(expected).length
        || Object.entries(expected).some(([field, value]) => saved[field as keyof DirectorIntent] !== value)) throw conflict();
    });
  }
  private valid(receipt: Receipt, jobs: Job[]): boolean {
    return typeof receipt.projectId === "string" && uuid.test(receipt.projectId)
      && typeof receipt.batchId === "string" && uuid.test(receipt.batchId)
      && Number.isInteger(receipt.count) && receipt.count! >= 1 && receipt.count! <= 20
      && Array.isArray(receipt.jobIds) && receipt.jobIds.length === receipt.count && new Set(receipt.jobIds).size === receipt.count
      && receipt.jobIds.every(id => typeof id === "string" && uuid.test(id)) && jobs.length === receipt.count
      && jobs.every((job, index) => job.id === receipt.jobIds![index] && job.projectId === receipt.projectId
        && job.parameters.batchId === receipt.batchId && job.parameters.takeCount === receipt.count && job.parameters.takeNumber === index + 1);
  }
  read(requestId: string): GenerationBatch | null {
    const key = requireGenerationRequestId(requestId), keyDigest = digest(key);
    const outcome = this.database.transaction(() => {
      let row = this.database.db.prepare("SELECT value_json FROM settings WHERE key=?").get(prefix + keyDigest) as { value_json: string } | undefined;
      const jobs = this.database.rows.generationJobsByDirectorRun(key).map(row => this.database.mapJob(row));
      // Compatibility for an older process that wrote rows after this handle
      // opened. Adopt only a provably complete batch; otherwise tombstone it.
      if (!row && jobs.length) {
        this.capture(key, jobs);
        row = this.database.db.prepare("SELECT value_json FROM settings WHERE key=?").get(prefix + keyDigest) as { value_json: string };
      }
      if (!row) return null;
      let receipt: Receipt;
      try { receipt = JSON.parse(row.value_json); } catch { return "unavailable" as const; }
      if (!receipt || receipt.version !== 1 || receipt.requestKeyDigest !== keyDigest || receipt.state !== "queued"
        || !this.valid(receipt, jobs)) return "unavailable" as const;
      const members = this.database.rows.generationJobsByBatch(receipt.batchId!).map(row => this.database.mapJob(row));
      if (!this.valid(receipt, members) || members.some(job => job.parameters.directorRunKey !== key)) return "unavailable" as const;
      return { batchId: receipt.batchId!, count: receipt.count!, jobs, deduplicated: true };
    });
    // Commit a newly captured legacy tombstone before reporting its failure.
    if (outcome === "unavailable") throw unavailable();
    return outcome;
  }
  commit(requestId: string, batch: GenerationBatch): void {
    const key = requireGenerationRequestId(requestId);
    if (!this.database.db.inTransaction || batch.count !== batch.jobs.length) throw unavailable();
    const receipt = this.receipt(key, batch.jobs);
    if (receipt.state !== "queued" || receipt.batchId !== batch.batchId || receipt.count !== batch.count || batch.jobs.some(job => job.parameters.directorRunKey !== key)) throw unavailable();
    this.insert(receipt);
  }
  /** Called in a migration transaction before the worker/UI can delete rows.
   * Already-deleted pre-upgrade requests cannot be reconstructed. */
  captureLegacy(): void {
    const keys = this.database.db.prepare(`SELECT DISTINCT json_extract(parameters_json,'$.directorRunKey') AS key
      FROM jobs WHERE kind='generation' AND json_valid(parameters_json)
      AND json_type(parameters_json,'$.directorRunKey')='text'
      AND length(json_extract(parameters_json,'$.directorRunKey')) > 0`).all() as { key: string }[];
    for (const { key } of keys) {
      if (!this.database.db.prepare("SELECT 1 FROM settings WHERE key=?").get(prefix + digest(key))) {
        this.capture(key, this.database.rows.generationJobsByDirectorRun(key).map(row => this.database.mapJob(row)));
      }
    }
  }
  private receipt(key: string, jobs: Job[]): Receipt {
    const receipt: Receipt = { version: 1, requestKeyDigest: digest(key), state: "queued", projectId: jobs[0]?.projectId ?? undefined,
      batchId: jobs[0]?.parameters.batchId as string, count: jobs[0]?.parameters.takeCount as number, jobIds: jobs.map(job => job.id) };
    return this.valid(receipt, jobs) ? receipt : { version: 1, requestKeyDigest: digest(key), state: "unavailable" };
  }
  private capture(key: string, jobs: Job[]): void { this.insert(this.receipt(key, jobs)); }
  private insert(receipt: Receipt): void {
    if (!this.database.db.inTransaction) throw unavailable();
    this.database.db.prepare("INSERT INTO settings (key,value_json,updated_at) VALUES (?,?,?)")
      .run(prefix + receipt.requestKeyDigest, JSON.stringify(receipt), new Date().toISOString());
  }
}
