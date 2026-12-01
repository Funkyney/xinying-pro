import type { XinyingDatabase } from "../../core/database";
import type { SeedanceEvaluationReport } from "../../shared/seedance-evaluation";
import { MAX_SEEDANCE_EVALUATION_RECORD_BYTES, parseSeedanceEvaluationReport, seedanceEvaluationSignature } from "./seedance-evaluation-record";

export interface SeedanceEvaluationRecord { signature: string; report: SeedanceEvaluationReport }
/** The existing application database owns these private paid-operation records.
 * No key, engine config, authorization, source folder or restart action is stored. */
export class SeedanceEvaluationJournal {
  constructor(private readonly database: XinyingDatabase) {
    database.migrateSchema("ai-seedance-evaluations", () => database.db.exec(`CREATE TABLE IF NOT EXISTS ai_seedance_evaluations (
      id TEXT PRIMARY KEY, signature TEXT NOT NULL, data_json TEXT NOT NULL, created_at TEXT NOT NULL)`));
  }
  private read(id?: string): SeedanceEvaluationRecord | null {
    const where = id === undefined ? "ORDER BY rowid DESC LIMIT 1" : "WHERE id = ?";
    const args = id === undefined ? [] : [id];
    const size = this.database.db.prepare(`SELECT length(CAST(data_json AS BLOB)) AS bytes FROM ai_seedance_evaluations ${where}`).get(...args) as { bytes: number } | undefined;
    if (!size) return null;
    if (!Number.isSafeInteger(size.bytes) || size.bytes <= 0 || size.bytes > MAX_SEEDANCE_EVALUATION_RECORD_BYTES) throw Error("本地评测记录超过读取上限，未忽略旧请求");
    const row = this.database.db.prepare(`SELECT id, signature, data_json, created_at FROM ai_seedance_evaluations ${where}`).get(...args) as { id: string; signature: string; data_json: string; created_at: string } | undefined;
    if (!row || Buffer.byteLength(row.data_json) !== size.bytes || size.bytes > MAX_SEEDANCE_EVALUATION_RECORD_BYTES) throw Error("本地评测记录在读取期间变化，未忽略旧请求");
    let value: unknown;
    try { value = JSON.parse(row.data_json); } catch { throw Error("本地评测记录损坏，未忽略旧请求"); }
    const report = parseSeedanceEvaluationReport(value);
    if (report.id !== row.id || report.startedAt !== row.created_at || row.signature !== seedanceEvaluationSignature(report)) throw Error("本地评测身份不一致，未重放请求");
    return { report, signature: row.signature };
  }
  get(id: string): SeedanceEvaluationRecord | null { return this.read(id); }
  latest(): SeedanceEvaluationRecord | null { return this.read(); }
  private serialize(report: SeedanceEvaluationReport): string {
    parseSeedanceEvaluationReport(report);
    const raw = JSON.stringify(report);
    if (Buffer.byteLength(raw) > MAX_SEEDANCE_EVALUATION_RECORD_BYTES) throw Error("评测记录超过32MiB保存上限，已停止后续请求，未截断结果");
    if (this.database.db.inTransaction) throw Error("评测请求必须先独立提交本地记录，不能借用未提交事务");
    return raw;
  }
  create(report: SeedanceEvaluationReport): void {
    const raw = this.serialize(report);
    this.database.db.prepare("INSERT INTO ai_seedance_evaluations (id, signature, data_json, created_at) VALUES (?, ?, ?, ?)")
      .run(report.id, seedanceEvaluationSignature(report), raw, report.startedAt);
  }
  save(report: SeedanceEvaluationReport): void {
    const raw = this.serialize(report);
    const result = this.database.db.prepare(`UPDATE ai_seedance_evaluations SET data_json = ? WHERE id = ? AND signature = ? AND created_at = ?
      AND json_extract(data_json, '$.revision') < ?`).run(raw, report.id, seedanceEvaluationSignature(report), report.startedAt, report.revision);
    if (result.changes !== 1) throw Error("评测记录版本或身份已变化，已停止后续请求，未覆盖记录");
  }
  recoverInterrupted(): SeedanceEvaluationReport | null {
    if (this.database.db.inTransaction) throw Error("评测恢复需要独立事务");
    // First validate every unfinished record. A malformed one must not become
    // an absent request or cause a partial rewrite of the other records.
    const ids = this.database.db.prepare(`SELECT id FROM ai_seedance_evaluations
      WHERE json_extract(data_json, '$.status') IN ('awaiting-confirmation', 'running') ORDER BY rowid`).all() as Array<{ id: string }>;
    if (ids.length > 256) throw Error("未完成评测记录超过恢复上限，未自动处理");
    const records = ids.map(({ id }) => this.get(id)!);
    const values = records.map(({ report }) => {
      report.revision++; report.recoveredAt = new Date().toISOString(); report.status = "interrupted"; report.aggregate = null;
      report.note = "上次评测因程序结束而中断；已保留请求登记、用量和已完成结果。已登记请求不保证已送达，费用和缺失回执需人工核对；不会自动续跑或重发旧请求。";
      for (const item of report.results) {
        if (item.status === "pending") { item.status = "skipped"; item.note = "上次未进入此例，不会自动补跑"; }
        else if (item.status === "responding" || item.status === "judging") { item.status = "interrupted"; item.note = "上次此步骤未完整取得回执；保留已有正文，不自动重试"; }
      }
      return { report, raw: this.serialize(report) };
    });
    this.database.transaction(() => {
      for (const { report, raw } of values) {
        const result = this.database.db.prepare(`UPDATE ai_seedance_evaluations SET data_json = ? WHERE id = ? AND signature = ?
          AND json_extract(data_json, '$.revision') = ?`).run(raw, report.id, seedanceEvaluationSignature(report), report.revision - 1);
        if (result.changes !== 1) throw Error("评测恢复记录已变化，未部分更新");
      }
    });
    return this.latest()?.report ?? null;
  }
}
