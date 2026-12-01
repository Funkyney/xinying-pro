import type Sqlite from "better-sqlite3";
import { compareManagedReceiptDatabases, managedReceiptDatabaseRevision, MANAGED_RECEIPT_LIMITS, type ManagedReceiptComparison, type ManagedReceiptSource } from "./managed-receipt-comparison";
import { prepareManagedReceiptParents, type ManagedReceiptParentPreview } from "./managed-receipt-parents";

export interface ManagedReceiptMergeSelection { backupLedgerToken: string; currentLedgerToken: string; parentToken?: string }
export interface ManagedReceiptMergeResult {
  policy: "explicit-current-overlap-keep-backup-only";
  activation: "review-required-no-replay"; permitsActivation: false;
  before: ManagedReceiptComparison; after: ManagedReceiptComparison;
  copied: Array<{ source: ManagedReceiptSource; records: number }>;
  removedObsoleteLinks: number;
  parentPreservation?: ManagedReceiptParentPreview;
}
type Cell = string | number | bigint | Buffer | null;
type Row = Record<string, Cell>;
interface Table { source: ManagedReceiptSource; columns: string[]; rows: Row[] }
const quote = (value: string) => { if (!/^[a-z][a-z0-9_]{0,79}$/.test(value)) throw Error("回执表结构不支持，未允许恢复"); return `"${value}"`; };
const keyColumns = (source: ManagedReceiptSource) => source === "ai_generation_submission_jobs" ? ["submission_id", "job_id"] : [source === "ai_audio_transcriptions" ? "request_id" : "id"];
const absent = () => Error("回执的项目、对话或任务关联不完整，保留待核对恢复区；没有启用或重放任务");

function ordinaryTable(database: Sqlite.Database, name: string): string {
  const value = database.prepare("SELECT type,sql FROM sqlite_schema WHERE name = ? COLLATE NOCASE").get(name) as { type: string; sql: string } | undefined;
  if (value?.type !== "table" || !/^CREATE\s+TABLE\s/i.test(value.sql)) throw absent();
  return value.sql;
}

function sameParent(staged: Sqlite.Database, current: Sqlite.Database, name: "projects" | "portrait_assets" | "ai_conversations", id: Cell | undefined, countBytes: (bytes: number) => void): boolean {
  if (typeof id !== "string" || !id) return false;
  ordinaryTable(staged, name); ordinaryTable(current, name);
  // Identity only, not settings, grants, drafts or a replacement parent row.
  // Missing/new parents and changed bindings require a separate reconciliation.
  const columns = name === "projects" ? ["id", "created_at", "platform_workspace_id", "platform_project_id"]
    : name === "portrait_assets" ? ["id", "created_at", "file_path", "mime_type", "source_reference_id"] : ["id", "data_json"];
  const query = `SELECT ${columns.map(quote).join(",")} FROM ${quote(name)} WHERE id = ?`;
  const read = (database: Sqlite.Database) => {
    const size = database.prepare(`SELECT ${columns.map(name => `COALESCE(length(CAST(${quote(name)} AS BLOB)),0)`).join("+")} AS bytes FROM ${quote(name)} WHERE id = ?`).get(id) as { bytes: number } | undefined;
    if (!size) return undefined; countBytes(size.bytes);
    return database.prepare(query).get(id) as Row | undefined;
  };
  const before = read(staged), after = read(current);
  if (!before || !after) return false;
  if (name !== "ai_conversations") return JSON.stringify(before) === JSON.stringify(after);
  const identity = (row: Row) => {
    try {
      const data = JSON.parse(String(row.data_json)) as Record<string, unknown>;
      if (data.id !== id || typeof data.createdAt !== "string" || !data.createdAt || !Object.hasOwn(data, "projectId") || !Object.hasOwn(data, "engineThreadId")) throw absent();
      if (data.projectId !== null && typeof data.projectId !== "string" || data.engineThreadId !== null && typeof data.engineThreadId !== "string") throw absent();
      return JSON.stringify([data.id, data.createdAt, data.projectId, data.engineThreadId]);
    } catch { throw absent(); }
  };
  return identity(before) === identity(after);
}

/** INTERNAL ONLY: the filesystem host must supply its newly created held copy,
 * never a live database. No IPC/model tool exposes this writer. Caller-selected
 * ledger tokens bind the explicit current-overlap policy, NOT user approval. */
export function overlayManagedReceiptDatabases(staged: Sqlite.Database, current: Sqlite.Database, selection: ManagedReceiptMergeSelection, check: () => void): ManagedReceiptMergeResult {
  try { return overlay(staged, current, selection, check); }
  catch (error) {
    if (error instanceof SyntaxError || error instanceof TypeError || error instanceof RangeError || error && typeof error === "object" && "code" in error && /^SQLITE_/.test(String(error.code))) {
      throw Error("回执保全未完整完成，保留待核对恢复区；没有启用、重试或重放任务");
    }
    throw error;
  }
}

function overlay(staged: Sqlite.Database, current: Sqlite.Database, selection: ManagedReceiptMergeSelection, check: () => void): ManagedReceiptMergeResult {
  check();
  if (staged === current || staged.name !== ":memory:" && staged.name === current.name || !staged.open || !current.open || staged.inTransaction || current.inTransaction) throw Error("回执保全需要独立空闲的恢复副本与现用数据库");
  if (!/^[a-f0-9]{64}$/.test(selection.backupLedgerToken) || !/^[a-f0-9]{64}$/.test(selection.currentLedgerToken)) throw Error("请先核对并明确选择回执版本");
  if (selection.parentToken !== undefined && !/^[a-f0-9]{64}$/.test(selection.parentToken)) throw Error("请先预览并明确选择关联对象版本");
  const currentRevision = managedReceiptDatabaseRevision(current), stagedRevision = managedReceiptDatabaseRevision(staged);
  const stableCurrent = () => { check(); if (managedReceiptDatabaseRevision(current) !== currentRevision) throw Error("现用数据库在回执保全期间变化，请重新核对"); };
  const before = compareManagedReceiptDatabases(staged, current, stableCurrent);
  if (before.backupLedgerToken !== selection.backupLedgerToken || before.currentLedgerToken !== selection.currentLedgerToken) throw Error("回执版本已变化，请重新核对；未合并");
  if (before.coverage.some(item => item.backup !== item.current)) throw Error("回执表覆盖不一致，需要独立迁移核对；未合并");
  if (staged.pragma("foreign_keys", { simple: true }) !== 1) throw Error("恢复副本必须启用关联完整性检查；未合并");
  // No trigger, view, virtual table, generated/hidden column or schema copying.
  // These are data rows only; never run schema/config/permission migration.
  const triggers = staged.prepare("SELECT count(*) AS count FROM sqlite_schema WHERE type = 'trigger'").get() as { count: number };
  if (triggers.count) throw Error("恢复副本含触发器，不能安全保全回执；未合并");
  const tables: Table[] = []; let records = 0, bytes = 0;
  current.transaction(() => {
    for (const coverage of before.coverage) {
      stableCurrent(); if (coverage.current === "absent") continue;
      const source = coverage.source, columns = current.prepare(`PRAGMA table_xinfo(${quote(source)})`).all() as Array<{ name: string; type: string; notnull: number; dflt_value: unknown; pk: number; hidden: number }>;
      const targetColumns = staged.prepare(`PRAGMA table_xinfo(${quote(source)})`).all();
      if (columns.length > 100 || columns.some(column => column.hidden !== 0) || JSON.stringify(columns) !== JSON.stringify(targetColumns)
        || ordinaryTable(current, source) !== ordinaryTable(staged, source)) throw Error("回执表结构不一致，未合并或自动迁移");
      for (const column of columns) quote(column.name);
      const primary = columns.filter(column => column.pk > 0).sort((a, b) => a.pk - b.pk).map(column => column.name);
      if (JSON.stringify(primary) !== JSON.stringify(keyColumns(source))) throw Error("回执表身份约束不一致，未合并");
      const names = columns.map(column => column.name), sizeSql = names.map(name => `COALESCE(length(CAST(${quote(name)} AS BLOB)),0)`).join("+");
      const sizes = current.prepare(`SELECT rowid AS ordinal, ${sizeSql} AS bytes FROM ${quote(source)} ORDER BY rowid`).safeIntegers(true);
      const read = current.prepare(`SELECT ${names.map(quote).join(",")} FROM ${quote(source)} WHERE rowid = ?`).safeIntegers(true);
      const rows: Row[] = [];
      for (const size of sizes.iterate() as Iterable<{ ordinal: bigint; bytes: bigint }>) {
        stableCurrent();
        if (++records > MANAGED_RECEIPT_LIMITS.records || size.bytes < 0n || size.bytes > BigInt(MANAGED_RECEIPT_LIMITS.recordBytes) || size.bytes > BigInt(MANAGED_RECEIPT_LIMITS.totalBytes - bytes)) throw Error("完整回执行超过保全数量或大小限制，未截断或合并");
        bytes += Number(size.bytes);
        const row = read.get(size.ordinal) as Row | undefined; if (!row) throw absent();
        for (const name of names) if (typeof row[name] === "bigint") {
          const value = Number(row[name]); if (!Number.isSafeInteger(value)) throw Error("回执包含无法无损保全的整数，未合并"); row[name] = value;
        }
        rows.push(row);
      }
      tables.push({ source, columns: names, rows });
    }
    stableCurrent();
  })();
  stableCurrent();
  if (managedReceiptDatabaseRevision(staged) !== stagedRevision) throw Error("恢复副本在回执保全前变化，未合并");
  const parentPlan = selection.parentToken === undefined ? undefined : prepareManagedReceiptParents(staged, current, stableCurrent);
  if (parentPlan && parentPlan.report.token !== selection.parentToken) throw Error("恢复关联对象与选定版本不一致，请重新预览；未保全");
  const table = (source: ManagedReceiptSource) => tables.find(item => item.source === source);
  const parents = new Map<string, boolean>(); let parentBytes = 0;
  const parentMatches = (name: "projects" | "portrait_assets" | "ai_conversations", id: Cell | undefined) => {
    const key = JSON.stringify([name, id]); if (parents.has(key)) return parents.get(key)!;
    const matches = sameParent(staged, current, name, id, size => {
      if (!Number.isSafeInteger(size) || size < 0 || size > MANAGED_RECEIPT_LIMITS.recordBytes || size > MANAGED_RECEIPT_LIMITS.totalBytes - parentBytes) throw Error("回执关联资料超过保全大小限制，未合并");
      parentBytes += size;
    });
    parents.set(key, matches); return matches;
  };
  const present = (name: "projects" | "portrait_assets" | "ai_conversations" | ManagedReceiptSource, id: Cell | undefined) => {
    if (typeof id !== "string" || !id) return false;
    ordinaryTable(staged, name);
    return Boolean(staged.prepare(`SELECT 1 FROM ${quote(name)} WHERE ${name === "ai_audio_transcriptions" ? '"request_id"' : '"id"'} = ?`).get(id));
  };
  let removedObsoleteLinks = 0;
  let after!: ManagedReceiptComparison;
  try {
    staged.transaction(() => {
      parentPlan?.beforeReceipts();
      for (const source of ["jobs", "ai_generation_submissions", "ai_audio_transcriptions", "ai_executions", "ai_seedance_evaluations"] as const) {
        const entry = table(source); if (!entry) continue;
        const keys = keyColumns(source), assignments = entry.columns.filter(name => !keys.includes(name)).map(name => `${quote(name)}=excluded.${quote(name)}`).join(",");
        const write = staged.prepare(`INSERT INTO ${quote(source)} (${entry.columns.map(quote).join(",")}) VALUES (${entry.columns.map(() => "?").join(",")}) ON CONFLICT (${keys.map(quote).join(",")}) DO UPDATE SET ${assignments}`);
        for (const row of entry.rows) {
          stableCurrent();
          if (source === "jobs") {
            if (row.project_id != null && !parentMatches("projects", row.project_id) || row.portrait_id != null && !parentMatches("portrait_assets", row.portrait_id)) throw absent();
          } else if (source !== "ai_seedance_evaluations") {
            if (!parentMatches("ai_conversations", row.conversation_id) || source === "ai_generation_submissions" && !parentMatches("projects", row.project_id)) throw absent();
          }
          write.run(...entry.columns.map(name => row[name]));
        }
      }
      const links = table("ai_generation_submission_jobs"), submissions = table("ai_generation_submissions");
      if (links && submissions) {
        const currentLinks = new Set(links.rows.map(row => JSON.stringify([row.submission_id, row.job_id])));
        const currentJobs = new Set(table("jobs")!.rows.map(row => row.id)), currentSubmissions = new Set(submissions.rows.map(row => row.id));
        const existing = staged.prepare("SELECT job_id FROM ai_generation_submission_jobs WHERE submission_id = ?");
        const remove = staged.prepare("DELETE FROM ai_generation_submission_jobs WHERE submission_id = ? AND job_id = ?");
        for (const row of submissions.rows) {
          for (const link of existing.all(row.id) as Array<{ job_id: string }>) {
            stableCurrent();
            if (!currentLinks.has(JSON.stringify([row.id, link.job_id]))) removedObsoleteLinks += remove.run(row.id, link.job_id).changes;
          }
          const data = JSON.parse(String(row.data_json)) as { generationJobIds: string[]; authorizationJobIds: string[] };
          for (const jobId of [...data.generationJobIds, ...data.authorizationJobIds]) {
            if (!currentJobs.has(jobId) || !present("jobs", jobId) || !currentLinks.has(JSON.stringify([row.id, jobId]))) throw absent();
          }
        }
        const write = staged.prepare("INSERT INTO ai_generation_submission_jobs (submission_id,job_id) VALUES (?,?) ON CONFLICT DO NOTHING");
        for (const row of links.rows) {
          stableCurrent(); if (!currentSubmissions.has(row.submission_id) || !currentJobs.has(row.job_id) || !present("ai_generation_submissions", row.submission_id) || !present("jobs", row.job_id)) throw absent();
          write.run(row.submission_id, row.job_id);
        }
      }
      parentPlan?.afterReceipts();
      parentPlan?.verify();
      stableCurrent();
      if (staged.prepare("PRAGMA foreign_key_check").get()) throw absent();
      // Compare while the write transaction is open using an independent
      // in-memory projection would hide write ownership. Instead verify exact
      // copied bytes here; the public ledger comparison follows after commit.
      for (const entry of tables.filter(item => item.source !== "ai_generation_submission_jobs")) {
        const keys = keyColumns(entry.source), read = staged.prepare(`SELECT ${entry.columns.map(quote).join(",")} FROM ${quote(entry.source)} WHERE ${keys.map(name => `${quote(name)}=?`).join(" AND ")}`);
        for (const row of entry.rows) {
          stableCurrent(); const stored = read.get(...keys.map(name => row[name]));
          if (JSON.stringify(stored) !== JSON.stringify(row)) throw Error("恢复副本回执写入核对失败，事务已回滚");
        }
      }
      stableCurrent();
    }).immediate();
    after = compareManagedReceiptDatabases(staged, current, stableCurrent);
    if (after.counts.currentOnly || after.counts.changed || after.coverage.some(item => item.backup !== item.current)) throw Error("合并后回执仍不一致，恢复区继续禁止启动");
  } catch (error) {
    // SQL errors can contain schema details; never leak private row payloads.
    if (error instanceof Error && /^(?:回执|现用数据库|恢复副本|完整回执行)/.test(error.message)) throw error;
    throw Error("回执保全未完整完成，保留待核对恢复区；没有启用、重试或重放任务");
  }
  stableCurrent();
  return { policy: "explicit-current-overlap-keep-backup-only", activation: "review-required-no-replay", permitsActivation: false, before, after,
    copied: tables.map(item => ({ source: item.source, records: item.rows.length })), removedObsoleteLinks, ...(parentPlan ? { parentPreservation: parentPlan.report } : {}) };
}
