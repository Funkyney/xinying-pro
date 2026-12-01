import Sqlite from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { compareManagedReceiptDatabases, managedReceiptDatabaseRevision, MANAGED_RECEIPT_LIMITS } from "../src/main/managed-receipt-comparison";

const early = "2026-11-27T00:00:00.000Z", later = "2026-11-28T00:00:00.000Z";
describe("bounded local receipt comparison is evidence, never restore approval", () => {
  const connections: Sqlite.Database[] = [];
  function database(ai = false) {
    const value = new Sqlite(":memory:"); connections.push(value);
    value.exec(`CREATE TABLE jobs (id TEXT PRIMARY KEY, kind TEXT, project_id TEXT, status TEXT, platform_task_id TEXT, platform_execution_id TEXT,
      parameters_json TEXT, prompt_snapshot TEXT, references_json TEXT, error_code TEXT, submitted_at TEXT, completed_at TEXT, updated_at TEXT,
      automation_stage TEXT, recovery_state TEXT, next_retry_at TEXT, last_recovery_code TEXT, retry_count INTEGER)`);
    if (ai) value.exec(`
      CREATE TABLE ai_generation_submissions (id TEXT PRIMARY KEY, conversation_id TEXT, plan_id TEXT, plan_revision INTEGER, project_id TEXT, status TEXT, data_json TEXT, plan_json TEXT);
      CREATE TABLE ai_generation_submission_jobs (submission_id TEXT, job_id TEXT, PRIMARY KEY(submission_id, job_id));
      CREATE TABLE ai_audio_transcriptions (request_id TEXT PRIMARY KEY, conversation_id TEXT, data_json TEXT);
      CREATE TABLE ai_executions (id TEXT PRIMARY KEY, conversation_id TEXT, data_json TEXT);
    `);
    return value;
  }
  afterEach(() => { for (const value of connections.splice(0)) if (value.open) value.close(); });
  function job(db: Sqlite.Database, id: string, patch: Record<string, unknown> = {}) {
    const value = { id, kind: "generation", project_id: null, status: "queued", platform_task_id: null, platform_execution_id: null,
      parameters_json: "{}", prompt_snapshot: "private prompt must not escape", references_json: "[]", error_code: null, submitted_at: null, completed_at: null, updated_at: early,
      automation_stage: "queued", recovery_state: "none", next_retry_at: null, last_recovery_code: null, retry_count: 0, ...patch };
    const keys = Object.keys(value); db.prepare(`INSERT INTO jobs (${keys.join(",")}) VALUES (${keys.map(key => `@${key}`).join(",")})`).run(value);
  }
  function submission(db: Sqlite.Database, patch: Record<string, unknown> = {}) {
    const data = { id: "submission-1", conversationId: "conversation-1", planId: "plan-1", planRevision: 1, requestId: "paid-request-1", target: { localProjectId: "project-1" },
      count: 1, status: "attention", stage: "submitting", generationJobIds: ["job-1"], authorizationJobIds: [], jobs: [], updatedAt: early, ...patch };
    db.prepare("INSERT INTO ai_generation_submissions VALUES (?,?,?,?,?,?,?,?)").run(data.id, data.conversationId, data.planId, data.planRevision, "project-1", data.status, JSON.stringify(data), JSON.stringify({ prompt: "secret saved plan" }));
  }
  function audio(db: Sqlite.Database, status = "unknown", segmentStatus = "unknown", text = "private transcript") {
    db.prepare("INSERT INTO ai_audio_transcriptions VALUES (?,?,?)").run("audio-1", "conversation-1", JSON.stringify({ inputKey: "private input hash", connectionKey: "private connection hash",
      receipt: { requestId: "audio-1", conversationId: "conversation-1", path: "C:/private/voice.wav", baseUrl: "https://private.example.invalid", status, updatedAt: early,
        segments: [{ index: 0, status: segmentStatus, text }] } }));
  }
  function execution(db: Sqlite.Database, unknown = 1) {
    db.prepare("INSERT INTO ai_executions VALUES (?,?,?)").run("execution-1", "conversation-1", JSON.stringify({ id: "execution-1", conversationId: "conversation-1", status: "interrupted", updatedAt: early,
      modelRequests: { attempted: 1, unknown, pending: 0 } }));
  }
  const compare = (backup: Sqlite.Database, current: Sqlite.Database) => compareManagedReceiptDatabases(backup, current, () => undefined);

  it("identical known records never permit activation and optional absent tables are explicit", () => {
    const backup = database(), current = database(); job(backup, "job-1"); job(current, "job-1");
    const before = [managedReceiptDatabaseRevision(backup), managedReceiptDatabaseRevision(current)];
    current.pragma("query_only = ON"); backup.pragma("query_only = ON");
    const report = compare(backup, current);
    expect(report).toMatchObject({ permitsActivation: false, activation: "review-required-no-replay", requiresReceiptReview: false, differences: [], counts: { backup: 1, current: 1, unchanged: 1 } });
    expect(report.coverage).toEqual(expect.arrayContaining([{ source: "jobs", backup: "present", current: "present" }, { source: "ai_audio_transcriptions", backup: "absent", current: "absent" }]));
    expect(report.backupLedgerToken).toBe(report.currentLedgerToken);
    expect([managedReceiptDatabaseRevision(backup), managedReceiptDatabaseRevision(current)]).toEqual(before);
    expect(current.pragma("query_only", { simple: true })).toBe(1);
  });

  it("detects accepted newer receipts, missing jobs and backup-only records without choosing a winner", () => {
    const backup = database(), current = database();
    job(backup, "job-1", { status: "needs-human", platform_task_id: "official-pending:job-1", parameters_json: JSON.stringify({ officialAttempt: { state: "sending", actor: "private actor", contextRef: "private context", body: { prompt: "private body" } } }) });
    job(current, "job-1", { status: "running", updated_at: later, platform_task_id: "official:91", platform_execution_id: "91", parameters_json: JSON.stringify({ officialReceipt: { taskId: 91, eventId: 92, projectId: "official-project", sessionId: "official-session" } }) });
    job(backup, "backup-only"); job(current, "current-only", { status: "completed" });
    const report = compare(backup, current);
    expect(report.counts).toMatchObject({ changed: 1, currentOnly: 1, backupOnly: 1, unresolvedBackup: 1 });
    expect(report.differences.find(value => value.recordId === "job-1")).toMatchObject({ kind: "changed", chronology: "current-timestamp-later", backup: { unresolved: true }, current: { dispatchEvidence: true, unresolved: false } });
    expect(report.requiresReceiptReview).toBe(true); expect(report.permitsActivation).toBe(false);
    for (const secret of ["private prompt", "private actor", "private context", "private body", "official-project", "official-session"]) expect(JSON.stringify(report)).not.toContain(secret);
    expect(current.prepare("SELECT platform_task_id FROM jobs WHERE id = 'job-1'").get()).toEqual({ platform_task_id: "official:91" });
  });

  it("detects changed request identities even when timestamps and statuses are identical", () => {
    const backup = database(), current = database();
    job(backup, "job-1", { parameters_json: JSON.stringify({ batchId: "batch-1", directorRunKey: "original-request", takeNumber: 1 }) });
    job(current, "job-1", { parameters_json: JSON.stringify({ batchId: "batch-1", directorRunKey: "different-request", takeNumber: 1 }) });
    expect(compare(backup, current).differences[0]).toMatchObject({ kind: "changed", chronology: "same-timestamp" });
  });

  it("does not treat backup timestamps as evidence that the backup should overwrite current state", () => {
    const backup = database(), current = database(); job(backup, "job-1", { updated_at: later }); job(current, "job-1");
    expect(compare(backup, current)).toMatchObject({ permitsActivation: false, requiresReceiptReview: true, differences: [{ chronology: "backup-timestamp-later" }] });
  });

  it("compares scheduled retries even when the visible status did not change", () => {
    const backup = database(), current = database(); job(backup, "job-1"); job(current, "job-1", { recovery_state: "scheduled", next_retry_at: later, retry_count: 1 });
    expect(compare(backup, current)).toMatchObject({ requiresReceiptReview: true, counts: { changed: 1 } });
  });

  it("does not call missing or conflicting task identities resolved", () => {
    const backup = database(), current = database();
    for (const db of [backup, current]) {
      job(db, "missing-task", { status: "running" });
      job(db, "conflicting-task", { status: "running", platform_task_id: "official:999", parameters_json: JSON.stringify({ officialReceipt: { taskId: 1, eventId: 2, projectId: "p", sessionId: "s" } }) });
    }
    expect(compare(backup, current)).toMatchObject({ differences: [], requiresReceiptReview: true, counts: { unresolvedBackup: 2, unresolvedCurrent: 2 } });
  });

  it("flags unchanged unknown dispatches and incomplete model receipts for explicit review", () => {
    const backup = database(true), current = database(true);
    for (const db of [backup, current]) { job(db, "job-1", { status: "submitting" }); audio(db); execution(db); }
    const report = compare(backup, current);
    expect(report).toMatchObject({ requiresReceiptReview: true, differences: [], counts: { unchanged: 3, unresolvedBackup: 3, unresolvedCurrent: 3 } });
    for (const secret of ["private transcript", "private input hash", "private connection hash", "C:/private", "private.example"]) expect(JSON.stringify(report)).not.toContain(secret);
  });

  it("compares submission journals and exact job links, not only platform task IDs", () => {
    const backup = database(true), current = database(true); submission(backup); submission(current, { status: "submitted", updatedAt: later });
    backup.prepare("INSERT INTO ai_generation_submission_jobs VALUES (?,?)").run("submission-1", "old-job");
    current.prepare("INSERT INTO ai_generation_submission_jobs VALUES (?,?)").run("submission-1", "new-job");
    const report = compare(backup, current);
    expect(report.counts).toMatchObject({ changed: 1, currentOnly: 1, backupOnly: 1 });
    expect(report.differences.find(value => value.relatedRecordId === "new-job")).toMatchObject({ source: "ai_generation_submission_jobs", recordId: "submission-1", kind: "current-only", chronology: "not-comparable" });
    expect(JSON.stringify(report)).not.toContain("secret saved plan");
  });

  it("compares transcript clearing without exporting its text or restoring it", () => {
    const backup = database(true), current = database(true); audio(backup, "completed", "completed"); audio(current, "completed", "completed", "");
    current.prepare("UPDATE ai_audio_transcriptions SET data_json = json_set(data_json, '$.receipt.textClearedAt', ?)").run(later);
    const report = compare(backup, current);
    expect(report).toMatchObject({ requiresReceiptReview: true, counts: { changed: 1, unresolvedCurrent: 0 } });
    expect(JSON.stringify(report)).not.toContain("private transcript");
    expect((current.prepare("SELECT json_extract(data_json, '$.receipt.segments[0].text') AS text FROM ai_audio_transcriptions").get() as { text: string }).text).toBe("");
  });

  it("does not infer successful audio dispatch from a misleading top-level status", () => {
    const backup = database(true), current = database(true); audio(backup, "failed", "unknown"); audio(current, "failed", "unknown");
    expect(compare(backup, current)).toMatchObject({ requiresReceiptReview: true, counts: { unresolvedBackup: 1, unresolvedCurrent: 1 } });
  });

  it("reports schema presence differences even for empty optional tables", () => {
    const backup = database(), current = database(true); const report = compare(backup, current);
    expect(report).toMatchObject({ requiresReceiptReview: true, differences: [], counts: { backup: 0, current: 0 } });
    expect(report.backupLedgerToken).not.toBe(report.currentLedgerToken);
  });

  it("refuses malformed JSON without quoting private contents in diagnostics", () => {
    const backup = database(), current = database(); job(backup, "job-1", { parameters_json: '{"private credential" malformed}' });
    expect(() => compare(backup, current)).toThrow(/回执结构/);
    try { compare(backup, current); } catch (error) { expect(String(error)).not.toContain("private credential"); }
  });

  it.each(["row-binding", "receipt-binding", "execution-binding", "bad-state", "bad-receipt", "duplicate-segment", "unsafe-id"])("refuses inconsistent or invalid evidence: %s", scenario => {
    const backup = database(true), current = database(true);
    if (scenario === "row-binding") { submission(backup); backup.exec("UPDATE ai_generation_submissions SET status = 'failed'"); }
    if (scenario === "receipt-binding") { audio(backup); backup.exec("UPDATE ai_audio_transcriptions SET conversation_id = 'other'"); }
    if (scenario === "execution-binding") { execution(backup); backup.exec("UPDATE ai_executions SET id = 'other'"); }
    if (scenario === "bad-state") job(backup, "job-1", { status: "magically-paid" });
    if (scenario === "bad-receipt") job(backup, "job-1", { parameters_json: JSON.stringify({ officialReceipt: { taskId: -1 } }) });
    if (scenario === "duplicate-segment") { audio(backup); backup.exec("UPDATE ai_audio_transcriptions SET data_json = json_set(data_json, '$.receipt.segments[1]', json_extract(data_json, '$.receipt.segments[0]'))"); }
    if (scenario === "unsafe-id") job(backup, "private\npath/key");
    expect(() => compare(backup, current)).toThrow(/回执结构/);
  });

  it("refuses missing mandatory tables, spoofed views and unsupported schemas rather than returning zero", () => {
    const backup = database(), current = database(); backup.exec("DROP TABLE jobs");
    expect(() => compare(backup, current)).toThrow(/回执结构/);
    backup.exec("CREATE VIEW jobs AS SELECT 1 AS id"); expect(() => compare(backup, current)).toThrow(/回执结构/);
    backup.exec("DROP VIEW jobs; CREATE TABLE jobs (id TEXT)"); expect(() => compare(backup, current)).toThrow(/回执结构/);
  });

  it("rejects oversized records before reading their private JSON into JavaScript", () => {
    const backup = database(), current = database(); job(backup, "job-1", { parameters_json: "s".repeat(MANAGED_RECEIPT_LIMITS.recordBytes + 1) });
    expect(() => compare(backup, current)).toThrow(/大小限制/);
    expect(backup.inTransaction).toBe(false); expect(current.open).toBe(true);
  });

  it("rejects too many records instead of silently producing an incomplete comparison", () => {
    const backup = database(), current = database();
    backup.prepare(`WITH RECURSIVE counter(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM counter WHERE x < ?)
      INSERT INTO jobs (id,kind,project_id,status,platform_task_id,platform_execution_id,parameters_json,prompt_snapshot,references_json,error_code,submitted_at,completed_at,updated_at)
      SELECT 'job-'||x, 'generation', NULL, 'queued', NULL, NULL, '{}', '', '[]', NULL, NULL, NULL, ? FROM counter`).run(MANAGED_RECEIPT_LIMITS.records + 1, early);
    expect(() => compare(backup, current)).toThrow(/数量或大小限制/);
  }, 20_000);

  it("stops cancelled or invalidated leases and rolls back its own read transaction", () => {
    const backup = database(), current = database(); job(backup, "job-1"); let checks = 0;
    expect(() => compareManagedReceiptDatabases(backup, current, () => { if (++checks === 6) throw Error("fixture lease revoked"); })).toThrow(/lease revoked/);
    expect(backup.inTransaction).toBe(false); expect(current.inTransaction).toBe(false);
  });

  it("does not borrow, commit or roll back a caller's existing transaction", () => {
    const backup = database(), current = database(); current.exec("BEGIN");
    expect(() => compare(backup, current)).toThrow(/独立、空闲/); expect(current.inTransaction).toBe(true); current.exec("ROLLBACK");
  });

  it("detects same-connection writes during a read instead of reporting a stable comparison", () => {
    const backup = database(), current = database(); job(backup, "job-1"); job(current, "job-1"); let changed = false;
    expect(() => compareManagedReceiptDatabases(backup, current, () => {
      if (current.inTransaction && !changed) { changed = true; current.exec("UPDATE jobs SET status = 'completed'"); }
    })).toThrow(/数据库在回执核对期间变化/);
    expect(current.prepare("SELECT status FROM jobs").get()).toEqual({ status: "queued" });
  });

  it("tokens are deterministic across row insertion order and unrelated secret settings are never queried", () => {
    const backup = database(), current = database(); job(backup, "job-1"); job(backup, "job-2"); job(current, "job-2"); job(current, "job-1");
    current.exec("CREATE TABLE settings (secret TEXT); INSERT INTO settings VALUES ('not receipt evidence')");
    expect(compare(backup, current)).toMatchObject({ differences: [], counts: { unchanged: 2 } });
    expect(compare(backup, current).backupLedgerToken).toBe(compare(backup, current).currentLedgerToken);
  });
});
