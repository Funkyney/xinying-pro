import { createHash } from "node:crypto";
import type Sqlite from "better-sqlite3";
import { parseSeedanceEvaluationReport, seedanceEvaluationSignature } from "./ai/seedance-evaluation-record";
import { officialReceiptContextSession } from "../shared/official-receipt";

/** Local evidence only. Equality is NOT permission to activate a backup, renew
 * grants, resume an engine, or replay a paid request. No provider is queried. */
const SOURCES = [
  { table: "jobs", columns: ["id", "kind", "project_id", "status", "platform_task_id", "platform_execution_id", "parameters_json", "prompt_snapshot", "references_json", "error_code", "submitted_at", "completed_at", "updated_at", "automation_stage", "recovery_state", "next_retry_at", "last_recovery_code", "retry_count"] },
  { table: "ai_generation_submissions", columns: ["id", "conversation_id", "plan_id", "plan_revision", "project_id", "status", "data_json", "plan_json"] },
  { table: "ai_generation_submission_jobs", columns: ["submission_id", "job_id"] },
  { table: "ai_audio_transcriptions", columns: ["request_id", "conversation_id", "data_json"] },
  { table: "ai_executions", columns: ["id", "conversation_id", "data_json"] },
  { table: "ai_seedance_evaluations", columns: ["id", "signature", "data_json", "created_at"] },
] as const;
export type ManagedReceiptSource = typeof SOURCES[number]["table"];
export const MANAGED_RECEIPT_LIMITS = { records: 50_000, recordBytes: 4 * 1024 ** 2, totalBytes: 64 * 1024 ** 2 } as const;
export interface ManagedReceiptEvidence {
  status: string; updatedAt: string | null; dispatchEvidence: boolean; unresolved: boolean; fingerprint: string;
}
export interface ManagedReceiptDifference {
  source: ManagedReceiptSource; recordId: string; relatedRecordId?: string;
  kind: "current-only" | "backup-only" | "changed";
  backup: ManagedReceiptEvidence | null; current: ManagedReceiptEvidence | null;
  chronology: "current-timestamp-later" | "backup-timestamp-later" | "same-timestamp" | "not-comparable";
}
export interface ManagedReceiptComparison {
  scope: "known-local-paid-records-not-complete-restore";
  activation: "review-required-no-replay"; permitsActivation: false;
  backupLedgerToken: string; currentLedgerToken: string;
  coverage: Array<{ source: ManagedReceiptSource; backup: "present" | "absent"; current: "present" | "absent" }>;
  counts: { backup: number; current: number; unchanged: number; currentOnly: number; backupOnly: number; changed: number; unresolvedBackup: number; unresolvedCurrent: number };
  requiresReceiptReview: boolean;
  differences: ManagedReceiptDifference[];
}
type Row = Record<string, unknown>;
type RecordEvidence = { source: ManagedReceiptSource; recordId: string; relatedRecordId?: string; evidence: ManagedReceiptEvidence };
type Ledger = { records: Map<string, RecordEvidence>; coverage: Map<ManagedReceiptSource, "present" | "absent">; token: string };
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const invalid = () => Error("本地回执结构或登记不一致，不能完成恢复核对；未修改资料或重发任务");
const object = (value: unknown): value is Row => value !== null && typeof value === "object" && !Array.isArray(value);
function json(value: unknown): Row | unknown[] {
  if (typeof value !== "string") throw invalid();
  try { const parsed: unknown = JSON.parse(value); if (object(parsed) || Array.isArray(parsed)) return parsed; } catch { /* Never echo private JSON in errors. */ }
  throw invalid();
}
function jsonObject(value: unknown): Row { const parsed = json(value); if (!object(parsed)) throw invalid(); return parsed; }
function identifier(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$/.test(value)) throw invalid();
  return value;
}
function date(value: unknown): string {
  if (typeof value !== "string" || value.length > 64 || !/^\d{4}-\d{2}-\d{2}T/.test(value) || !Number.isFinite(Date.parse(value))) throw invalid();
  return value;
}
function state(value: unknown, allowed: readonly string[]): string { if (typeof value !== "string" || !allowed.includes(value)) throw invalid(); return value; }
function same(a: unknown, b: unknown): void { if (a !== b) throw invalid(); }
function integer(value: unknown): number { if (!Number.isSafeInteger(value) || (value as number) < 0) throw invalid(); return value as number; }

/** Includes writes on this connection and commits on other connections. These
 * are stability witnesses, NOT portable database identities or approval tokens. */
export function managedReceiptDatabaseRevision(database: Sqlite.Database): string {
  if (!database.open) throw Error("回执核对需要仍然打开的数据库");
  // Table-valued read-only pragmas also work while a bounded row iterator is
  // active. Database.pragma() itself is disallowed by better-sqlite3 then.
  const revision = database.prepare("SELECT total_changes() AS count, data_version AS dataVersion, schema_version AS schemaVersion FROM pragma_data_version, pragma_schema_version").get() as { count: number; dataVersion: number; schemaVersion: number };
  return JSON.stringify([revision.dataVersion, revision.schemaVersion, revision.count]);
}

function project(source: ManagedReceiptSource, row: Row): RecordEvidence {
  let recordId: string, relatedRecordId: string | undefined, status: string, updatedAt: string | null = null, dispatchEvidence = false, unresolved = false;
  if (source === "jobs") {
    recordId = identifier(row.id);
    state(row.kind, ["generation", "portrait-review"]);
    status = state(row.status, ["draft", "queued", "submitting", "running", "completed", "failed", "needs-login", "needs-human", "cancelled"]);
    updatedAt = date(row.updated_at);
    const parameters = jsonObject(row.parameters_json);
    if (!Array.isArray(json(row.references_json))) throw invalid();
    const attempt = parameters.officialAttempt, receipt = parameters.officialReceipt;
    if (attempt != null && !object(attempt) || receipt != null && !object(receipt)) throw invalid();
    if (object(receipt) && !officialReceiptContextSession(receipt)) throw invalid();
    const pending = typeof row.platform_task_id === "string" && row.platform_task_id.startsWith("official-pending:");
    const identityMissing = !row.platform_task_id && !row.platform_execution_id && !receipt;
    const identityConflict = object(receipt) && (row.platform_task_id != null && !pending && row.platform_task_id !== `official:${receipt.taskId}`
      || row.platform_execution_id != null && row.platform_execution_id !== String(receipt.taskId));
    dispatchEvidence = Boolean(attempt || receipt || row.platform_task_id || row.platform_execution_id || row.submitted_at || ["running", "completed"].includes(status));
    unresolved = status === "submitting" || pending || Boolean(attempt && !receipt) || Boolean(identityConflict)
      || identityMissing && (["running", "completed"].includes(status) || Boolean(row.submitted_at)) || row.error_code === "OFFICIAL_SUBMISSION_UNKNOWN";
  } else if (source === "ai_generation_submissions") {
    recordId = identifier(row.id); const data = jsonObject(row.data_json); jsonObject(row.plan_json);
    same(data.id, row.id); same(data.conversationId, row.conversation_id); same(data.planId, row.plan_id); same(data.planRevision, row.plan_revision); same(data.status, row.status);
    if (!object(data.target)) throw invalid(); same(data.target.localProjectId, row.project_id); identifier(data.requestId);
    status = state(row.status, ["running", "submitted", "attention", "failed"]); updatedAt = date(data.updatedAt);
    if (!Array.isArray(data.generationJobIds) || !Array.isArray(data.authorizationJobIds) || !Array.isArray(data.jobs)) throw invalid();
    data.generationJobIds.forEach(identifier); data.authorizationJobIds.forEach(identifier);
    dispatchEvidence = data.generationJobIds.length > 0 || data.jobs.length > 0 || status === "submitted" || data.stage === "submitting";
    unresolved = status === "running" || status === "attention";
  } else if (source === "ai_generation_submission_jobs") {
    recordId = identifier(row.submission_id); relatedRecordId = identifier(row.job_id); status = "recorded";
  } else if (source === "ai_audio_transcriptions") {
    recordId = identifier(row.request_id); const data = jsonObject(row.data_json), receipt = data.receipt;
    if (!object(receipt)) throw invalid(); same(receipt.requestId, row.request_id); same(receipt.conversationId, row.conversation_id);
    status = state(receipt.status, ["preparing", "awaiting-confirmation", "transcribing", "completed", "cancelled", "failed", "partial", "unknown"]); updatedAt = date(receipt.updatedAt);
    if (!Array.isArray(receipt.segments)) throw invalid();
    const indexes = new Set<number>();
    for (const segment of receipt.segments) {
      if (!object(segment)) throw invalid();
      const index = integer(segment.index); if (indexes.has(index)) throw invalid(); indexes.add(index);
      const segmentStatus = state(segment.status, ["pending", "sending", "completed", "unknown", "rejected"]);
      if (segmentStatus !== "pending") dispatchEvidence = true;
      if (segmentStatus === "sending" || segmentStatus === "unknown") unresolved = true;
    }
    unresolved ||= status === "transcribing" || status === "unknown";
  } else if (source === "ai_seedance_evaluations") {
    recordId = identifier(row.id); const data = parseSeedanceEvaluationReport(jsonObject(row.data_json));
    same(data.id, row.id); same(data.startedAt, row.created_at); same(seedanceEvaluationSignature(data), row.signature);
    status = data.status; updatedAt = date(data.recoveredAt ?? data.finishedAt ?? data.startedAt);
    dispatchEvidence = data.requests > 0;
    unresolved = status === "running" || status === "awaiting-confirmation" || status !== "completed" && dispatchEvidence || data.usageRequests < data.requests;
  } else {
    recordId = identifier(row.id); const data = jsonObject(row.data_json);
    same(data.id, row.id); same(data.conversationId, row.conversation_id);
    status = state(data.status, ["running", "completed", "failed", "interrupted"]); updatedAt = date(data.updatedAt);
    if (!object(data.modelRequests)) throw invalid();
    dispatchEvidence = integer(data.modelRequests.attempted) > 0;
    unresolved = status === "running" || integer(data.modelRequests.unknown) > 0 || integer(data.modelRequests.pending) > 0;
  }
  // Raw private fields are only hashed locally. No prompt, transcript, path,
  // official context/actor, connection key, or credentials enter the report.
  const fingerprint = digest(Object.keys(row).sort().map(key => [key, row[key]]));
  return { source, recordId, ...(relatedRecordId ? { relatedRecordId } : {}), evidence: { status, updatedAt, dispatchEvidence, unresolved, fingerprint } };
}

function read(database: Sqlite.Database, check: () => void): Ledger {
  check(); if (!database.open || database.inTransaction) throw Error("回执核对需要独立、空闲的数据库读取事务");
  const revision = managedReceiptDatabaseRevision(database);
  const records = new Map<string, RecordEvidence>(), coverage = new Map<ManagedReceiptSource, "present" | "absent">();
  let bytes = 0;
  database.transaction(() => {
    for (const source of SOURCES) {
      check();
      const table = database.prepare("SELECT type, sql FROM sqlite_schema WHERE name = ? COLLATE NOCASE").all(source.table) as Array<{ type: string; sql: string }>;
      if (table.length === 0) {
        if (source.table === "jobs") throw invalid();
        coverage.set(source.table, "absent"); continue;
      }
      if (table.length !== 1 || table[0].type !== "table" || !/^CREATE\s+TABLE\s/i.test(table[0].sql)) throw invalid();
      const columns = database.prepare(`PRAGMA table_info("${source.table}")`).all() as Array<{ name: string }>;
      if (source.columns.some(name => !columns.some(column => column.name === name))) throw invalid();
      coverage.set(source.table, "present");
      const names = source.columns.map(name => `"${name}"`), length = names.map(name => `COALESCE(length(CAST(${name} AS BLOB)), 0)`).join(" + ");
      // Fetch byte lengths before private payloads, so an oversized record is
      // refused rather than materialized, truncated, or silently skipped.
      const sizes = database.prepare(`SELECT rowid AS ordinal, ${length} AS bytes FROM "${source.table}" ORDER BY rowid`).safeIntegers(true);
      const values = database.prepare(`SELECT ${names.join(", ")} FROM "${source.table}" WHERE rowid = ?`);
      for (const size of sizes.iterate() as Iterable<{ ordinal: bigint; bytes: bigint }>) {
        check();
        if (records.size >= MANAGED_RECEIPT_LIMITS.records || size.bytes > BigInt(MANAGED_RECEIPT_LIMITS.recordBytes) || size.bytes < 0n
          || size.bytes > BigInt(MANAGED_RECEIPT_LIMITS.totalBytes - bytes)) throw Error("本地回执超过核对数量或大小限制，未截断、未允许恢复");
        bytes += Number(size.bytes);
        const row = values.get(size.ordinal) as Row | undefined; if (!row) throw invalid();
        const value = project(source.table, row), key = JSON.stringify([value.source, value.recordId, value.relatedRecordId ?? null]);
        if (records.has(key)) throw invalid(); records.set(key, value);
      }
    }
    check(); if (managedReceiptDatabaseRevision(database) !== revision) throw Error("数据库在回执核对期间变化，请重新核对");
  })();
  check(); if (managedReceiptDatabaseRevision(database) !== revision) throw Error("数据库在回执核对期间变化，请重新核对");
  const ordered = [...records].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  return { records: new Map(ordered), coverage, token: digest({ coverage: [...coverage], records: ordered }) };
}

export function compareManagedReceiptDatabases(backupDatabase: Sqlite.Database, currentDatabase: Sqlite.Database, check: () => void): ManagedReceiptComparison {
  check();
  const backupRevision = managedReceiptDatabaseRevision(backupDatabase), currentRevision = managedReceiptDatabaseRevision(currentDatabase);
  const backup = read(backupDatabase, check), current = read(currentDatabase, check);
  const coverage = SOURCES.map(({ table: source }) => ({ source, backup: backup.coverage.get(source)!, current: current.coverage.get(source)! }));
  const counts = { backup: backup.records.size, current: current.records.size, unchanged: 0, currentOnly: 0, backupOnly: 0, changed: 0,
    unresolvedBackup: [...backup.records.values()].filter(value => value.evidence.unresolved).length,
    unresolvedCurrent: [...current.records.values()].filter(value => value.evidence.unresolved).length };
  const differences: ManagedReceiptDifference[] = [];
  for (const key of [...new Set([...backup.records.keys(), ...current.records.keys()])].sort()) {
    check(); const before = backup.records.get(key), after = current.records.get(key), value = after ?? before!;
    if (before && after && before.evidence.fingerprint === after.evidence.fingerprint) { counts.unchanged++; continue; }
    const kind = !before ? "current-only" : !after ? "backup-only" : "changed";
    if (kind === "current-only") counts.currentOnly++; else if (kind === "backup-only") counts.backupOnly++; else counts.changed++;
    const a = before?.evidence.updatedAt, b = after?.evidence.updatedAt;
    const chronology = !a || !b ? "not-comparable" : Date.parse(b) > Date.parse(a) ? "current-timestamp-later" : Date.parse(b) < Date.parse(a) ? "backup-timestamp-later" : "same-timestamp";
    differences.push({ source: value.source, recordId: value.recordId, ...(value.relatedRecordId ? { relatedRecordId: value.relatedRecordId } : {}), kind,
      backup: before?.evidence ?? null, current: after?.evidence ?? null, chronology });
  }
  check();
  if (managedReceiptDatabaseRevision(backupDatabase) !== backupRevision || managedReceiptDatabaseRevision(currentDatabase) !== currentRevision) throw Error("数据库在回执核对期间变化，请重新核对");
  return { scope: "known-local-paid-records-not-complete-restore", activation: "review-required-no-replay", permitsActivation: false,
    backupLedgerToken: backup.token, currentLedgerToken: current.token, coverage, counts, differences,
    requiresReceiptReview: differences.length > 0 || counts.unresolvedBackup > 0 || counts.unresolvedCurrent > 0 || coverage.some(value => value.backup !== value.current) };
}
